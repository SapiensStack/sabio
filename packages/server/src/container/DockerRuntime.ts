/**
 * DockerRuntime — 基于 dockerode 的容器运行时实现
 *
 * 通过 /var/run/docker.sock 访问宿主机 Docker daemon。
 * sabio-server 无论是宿主机进程还是容器部署，代码层面无差异；
 * 容器部署时需挂载 -v /var/run/docker.sock:/var/run/docker.sock。
 */
import fs from 'fs'
import Dockerode from 'dockerode'
import type {
  ContainerRuntime,
  ContainerInfo,
  StartContainerOptions,
  LogsOptions,
} from './types.js'

const DOCKER_SOCK = '/var/run/docker.sock'

export class DockerRuntime implements ContainerRuntime {
  private docker: Dockerode

  private constructor() {
    this.docker = new Dockerode({ socketPath: DOCKER_SOCK })
  }

  /**
   * 工厂方法：检查 docker.sock 是否可用，不可用时返回 null（不抛异常）。
   * 让上层决定如何处理：服务仍可正常启动，只有容器相关接口报 503。
   */
  static create(): DockerRuntime | null {
    if (!fs.existsSync(DOCKER_SOCK)) {
      return null
    }
    const stat = fs.statSync(DOCKER_SOCK)
    if (!stat.isSocket()) {
      return null
    }
    return new DockerRuntime()
  }

  // ── 内部辅助 ──────────────────────────────────────────

  /** 按名称查找容器（含已停止的） */
  private async findContainer(name: string): Promise<Dockerode.Container | null> {
    const containers = await this.docker.listContainers({
      all: true,
      filters: JSON.stringify({ name: [`/${name}`] }),
    })
    const info = containers.find(c => c.Names.includes(`/${name}`))
    if (!info) return null
    return this.docker.getContainer(info.Id)
  }

  // ── 接口实现 ──────────────────────────────────────────

  async getStatus(containerName: string): Promise<ContainerInfo> {
    const containers = await this.docker.listContainers({
      all: true,
      filters: JSON.stringify({ name: [`/${containerName}`] }),
    })
    const info = containers.find(c => c.Names.includes(`/${containerName}`))
    if (!info) return { status: 'not_found' }

    const running = info.State === 'running'
    return {
      status: running ? 'running' : 'stopped',
      containerId: info.Id,
      startedAt: running && info.Created ? info.Created * 1000 : undefined,
    }
  }

  async batchGetStatus(containerNames: string[]): Promise<Map<string, ContainerInfo>> {
    const result = new Map<string, ContainerInfo>()
    if (containerNames.length === 0) return result

    // 初始化：全部标记为 not_found
    for (const name of containerNames) {
      result.set(name, { status: 'not_found' })
    }

    // 一次 listContainers 调用，按 name 过滤（Docker 支持多值 OR 语义）
    const nameFilters = containerNames.map(n => `/${n}`)
    const containers = await this.docker.listContainers({
      all: true,
      filters: JSON.stringify({ name: nameFilters }),
    })

    // 按精确名称匹配（listContainers 的 name filter 是前缀/模糊匹配，需精确过滤）
    const nameSet = new Set(containerNames)
    for (const c of containers) {
      // c.Names 格式为 ["/sabio-agent-xxx"]
      const matched = c.Names.find(n => nameSet.has(n.replace(/^\//, '')))
      if (!matched) continue
      const exactName = matched.replace(/^\//, '')
      const running = c.State === 'running'
      result.set(exactName, {
        status: running ? 'running' : 'stopped',
        containerId: c.Id,
        startedAt: running && c.Created ? c.Created * 1000 : undefined,
      })
    }

    return result
  }

  async start(options: StartContainerOptions): Promise<ContainerInfo> {
    const { name, image, env, volumes, restartPolicy = 'unless-stopped' } = options

    // 1. 检查已有同名容器
    const existing = await this.findContainer(name)
    if (existing) {
      const inspect = await existing.inspect()
      if (inspect.State.Running) {
        return { status: 'running', containerId: inspect.Id }
      }
      // stopped → remove，准备重建（env 等可能更新）
      await existing.remove({ force: true })
    }

    // 2. 解析结构化 volumes：hostPath/mountPath → HostConfig.Binds + Volumes。
    //    Docker 只支持宿主机 bind mount；PVC/subPath 等 K8s 字段在这里忽略。
    const binds = volumes
      // K8s PVC/subPath 字段对 Docker 无意义，Docker 只处理带 hostPath 的挂载。
      .filter(v => v.hostPath)
      .map(v => `${v.hostPath}:${v.mountPath}${v.readOnly ? ':ro' : ''}`)
    const volumesMounts: Record<string, Record<string, never>> = {}
    for (const v of volumes) {
      volumesMounts[v.mountPath] = {}
    }
    // Docker 没有 Secret 注入模型，RuntimeEnv.secret 仅表示业务上的敏感分类；
    // 实际启动容器时仍需要和 plain 一起还原成 dockerode 接受的 KEY=VALUE 列表。
    const envList = [
      ...Object.entries(env.plain).map(([k, v]) => `${k}=${v}`),
      ...Object.entries(env.secret).map(([k, v]) => `${k}=${v}`),
    ]

    // 3. 如果本地没有该镜像，则 pull
    const localImage = this.docker.getImage(image)
    try {
      await localImage.inspect()
    } catch (err: any) {
      if (err.statusCode === 404) {
        const pullStream = await this.docker.pull(image)
        await new Promise<void>((resolve, reject) => {
          this.docker.modem.followProgress(pullStream, (err: Error | null) => {
            if (err) reject(err)
            else resolve()
          })
        })
      } else {
        throw err
      }
    }

    // 4. Create + start
    const container = await this.docker.createContainer({
      name,
      Image: image,
      Env: envList,
      Volumes: volumesMounts,
      HostConfig: {
        Binds: binds,
        RestartPolicy: { Name: restartPolicy },
      },
    })
    await container.start()

    return { status: 'running', containerId: container.id }
  }

  async stop(containerName: string): Promise<void> {
    const container = await this.findContainer(containerName)
    if (!container) return  // 不存在，静默成功

    const inspect = await container.inspect()
    if (inspect.State.Running) {
      await container.stop({ t: 10 })  // 10s 优雅停止
    }
    await container.remove({ force: true })
  }

  async getLogs(containerName: string, options: LogsOptions = {}): Promise<string[]> {
    const container = await this.findContainer(containerName)
    if (!container) return []

    const tail = options.tail ?? 200
    const buf = await container.logs({
      stdout: true,
      stderr: true,
      tail,
      timestamps: true,
    })

    return demuxDockerLogs(buf as unknown as Buffer).filter(l => l.trim())
  }

  async *streamLogs(containerName: string): AsyncIterable<string> {
    const container = await this.findContainer(containerName)
    if (!container) return

    const stream = await container.logs({
      stdout: true,
      stderr: true,
      follow: true,
      // 历史日志由 /logs 接口加载，实时流只推送连接建立后的新日志，避免重复展示。
      tail: 0,
      timestamps: true,
    }) as unknown as NodeJS.ReadableStream

    const lineBuffer: string[] = []
    let resolve: ((v: IteratorResult<string>) => void) | null = null
    let done = false
    let remainder = ''

    const push = (line: string): void => {
      if (resolve) {
        const r = resolve
        resolve = null
        r({ value: line, done: false })
      } else {
        lineBuffer.push(line)
      }
    }

    stream.on('data', (chunk: Buffer) => {
      const lines = demuxDockerLogs(chunk)
      for (const line of lines) {
        if (line.trim()) push(line)
      }
    })

    stream.on('end', () => {
      done = true
      if (remainder.trim()) push(remainder)
      if (resolve) resolve({ value: '', done: true })
    })

    stream.on('error', (err) => {
      done = true
      if (resolve) resolve({ value: '', done: true })
      // 吞掉错误，避免 unhandled，调用方会自然结束
      void err
    })

    while (!done || lineBuffer.length > 0) {
      if (lineBuffer.length > 0) {
        yield lineBuffer.shift()!
      } else if (!done) {
        yield await new Promise<string>((r) => {
          resolve = (result) => r(result.value)
        })
      }
    }
  }

  async deleteRuntimeResources(containerName: string): Promise<void> {
    const container = await this.findContainer(containerName)
    if (!container) return
    await container.remove({ force: true })
  }
}

/**
 * Docker multiplexed stream 解析
 * Docker 日志流格式：每条消息前有 8 字节 header [stream_type(1), padding(3), size(4)]
 * 需要手动 demux，否则会有乱码前缀
 */
function demuxDockerLogs(buf: Buffer): string[] {
  const lines: string[] = []
  let offset = 0

  // 如果 buffer 不含 header（部分场景 docker 返回原始文本），直接按行分
  // 判断依据：前 4 字节 stream_type 只有 0/1/2，padding 应为 0
  const hasHeader = buf.length >= 8 && (buf[0] === 0 || buf[0] === 1 || buf[0] === 2) && buf[1] === 0 && buf[2] === 0 && buf[3] === 0

  if (!hasHeader) {
    return buf.toString('utf8').split('\n')
  }

  while (offset + 8 <= buf.length) {
    const size = buf.readUInt32BE(offset + 4)
    const end = offset + 8 + size
    if (end > buf.length) break
    const text = buf.slice(offset + 8, end).toString('utf8')
    lines.push(...text.split('\n'))
    offset = end
  }

  return lines
}
