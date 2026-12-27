import { PassThrough } from 'stream'
import * as k8s from '@kubernetes/client-node'
import type {
  ContainerRuntime,
  ContainerInfo,
  StartContainerOptions,
  LogsOptions,
} from './types.js'
import {
  buildDeployment,
  buildSecret,
  K8S_LABELS,
  k8sNames,
  managedLabelSelector,
  selectorLabels,
  type K8sRuntimeConfig,
} from './K8sManifestBuilder.js'

interface K8sClients {
  /** Kubernetes 客户端配置，Log API 需要直接持有 KubeConfig */
  kc: k8s.KubeConfig
  /** CoreV1 API，用于 Pod/Secret/Log 等资源 */
  core: k8s.CoreV1Api
  /** AppsV1 API，用于 Deployment 资源 */
  apps: k8s.AppsV1Api
}

export class K8sRuntime implements ContainerRuntime {
  private clients: Promise<K8sClients> | null = null

  /**
   * @param configProvider 延迟读取 K8s runtime 配置的函数；每次操作前读取，允许配置热更新。
   */
  constructor(private readonly configProvider: () => Promise<K8sRuntimeConfig>) {}

  /**
   * 查询单个成员运行时状态。
   *
   * @param containerName 上层兼容 Docker 的 sabio-agent-{userId} 名称。
   * @returns Deployment/Pod 合并后的 ContainerInfo；Deployment 不存在时返回 not_found。
   */
  async getStatus(containerName: string): Promise<ContainerInfo> {
    const { apps, core } = await this.ensureClients()
    const config = await this.configProvider()
    const deploymentName = this.deploymentNameFromContainerName(containerName)
    const deployment = await this.readDeployment(apps, deploymentName, config)
    if (!deployment) return { status: 'not_found', deploymentName }

    // K8s stop 语义是保留 Deployment 并缩容到 0；Pod 删除完成前仍展示 stopping。
    const replicas = deployment.spec?.replicas ?? 0
    const pod = await this.findLatestPod(core, deployment, config)
    if (replicas === 0) {
      if (pod) return this.stoppingInfo(deployment, pod)
      return {
        status: 'stopped',
        deploymentName,
        image: findAgentImage(deployment),
      }
    }

    return this.infoFromDeploymentAndPod(deployment, pod)
  }

  /**
   * 批量查询多个成员运行时状态。
   *
   * @param containerNames 上层兼容 Docker 的容器名列表。
   * @returns Map<containerName, ContainerInfo>；未找到的成员预填 not_found。
   */
  async batchGetStatus(containerNames: string[]): Promise<Map<string, ContainerInfo>> {
    const result = new Map<string, ContainerInfo>()
    // 先按请求名填充 not_found，后续只覆盖实际查到的 Deployment，避免逐个请求 K8s API。
    for (const name of containerNames) {
      result.set(name, { status: 'not_found', deploymentName: this.deploymentNameFromContainerName(name) })
    }
    if (containerNames.length === 0) return result

    const { apps, core } = await this.ensureClients()
    const config = await this.configProvider()
    // 请求仍使用旧容器名，内部转换为 Deployment 名称后和批量查询结果匹配。
    const wanted = new Map(containerNames.map(n => [this.deploymentNameFromContainerName(n), n]))
    const [deployments, pods] = await Promise.all([
      this.listDeployments(apps, config),
      this.listPods(core, config),
    ])
    const podsByResource = groupPodsByResourceName(pods)

    for (const dep of deployments) {
      const depName = dep.metadata?.name
      if (!depName || !wanted.has(depName)) continue
      const containerName = wanted.get(depName)!
      const resourceName = dep.spec?.selector?.matchLabels?.[K8S_LABELS.resourceName]
        ?? dep.metadata?.labels?.[K8S_LABELS.resourceName]
      const candidates = resourceName ? (podsByResource.get(resourceName) ?? []) : []
      const pod = newestPod(candidates)
      const info = (dep.spec?.replicas ?? 0) === 0
        ? pod
          ? this.stoppingInfo(dep, pod)
          : {
            status: 'stopped' as const,
            deploymentName: depName,
            image: findAgentImage(dep),
          }
        : this.infoFromDeploymentAndPod(dep, pod)
      result.set(containerName, info)
    }

    return result
  }

  /**
   * 启动或更新单个 agent Deployment。
   *
   * @param options 标准启动参数，包含镜像、环境变量、volume 和原始 userId。
   * @returns 更新 Secret/Deployment 后立即读取到的运行时状态。
   */
  async start(options: StartContainerOptions): Promise<ContainerInfo> {
    const { apps, core } = await this.ensureClients()
    const config = await this.configProvider()
    const secret = buildSecret(options, config)
    const deployment = buildDeployment(options, config)

    // 先更新 Secret，再替换 Deployment；Deployment template annotation checksum 会触发 rollout。
    await this.upsertSecret(core, secret, config)
    await this.upsertDeployment(apps, deployment, config)

    return this.getStatus(options.name)
  }

  /**
   * 停止单个 agent 运行时。
   *
   * @param containerName 上层兼容 Docker 的 sabio-agent-{userId} 名称。
   * @remarks K8s 下不删除 Deployment/Secret，只把 replicas 缩到 0。
   */
  async stop(containerName: string): Promise<void> {
    const { apps } = await this.ensureClients()
    const config = await this.configProvider()
    const deploymentName = this.deploymentNameFromContainerName(containerName)
    const deployment = await this.readDeployment(apps, deploymentName, config)
    if (!deployment) return
    if (!deployment.spec) return
    // 不删除 Deployment/Secret，保留 stopped 和 not_found 的可观测差异。
    deployment.spec.replicas = 0
    await this.replaceDeployment(apps, deploymentName, deployment, config)
  }

  /**
   * 获取最近 N 行日志。
   *
   * @param containerName 上层兼容 Docker 的 sabio-agent-{userId} 名称。
   * @param options tail 控制返回的日志行数，默认 200。
   * @returns 日志行数组；Deployment/Pod 不存在时返回空数组。
   */
  async getLogs(containerName: string, options: LogsOptions = {}): Promise<string[]> {
    const { core } = await this.ensureClients()
    const config = await this.configProvider()
    const pod = await this.resolveLogPod(core, containerName, config)
    if (!pod?.metadata?.name) return []

    const tailLines = options.tail ?? 200
    // CrashLoop 场景优先读当前日志；当前日志为空且有重启记录时再读 previous 日志。
    const current = await this.readPodLog(core, pod.metadata.name, tailLines, false, config)
    const restartCount = pod.status?.containerStatuses?.find((s: k8s.V1ContainerStatus) => s.name === 'agent')?.restartCount ?? 0
    if (current.length > 0 || restartCount <= 0) return current

    return this.readPodLog(core, pod.metadata.name, tailLines, true, config)
  }

  /**
   * 订阅实时日志流。
   *
   * @param containerName 上层兼容 Docker 的 sabio-agent-{userId} 名称。
   * @returns 可被 SSE 路由消费的 AsyncIterable，每次 yield 一行日志。
   */
  async *streamLogs(containerName: string): AsyncIterable<string> {
    const { kc, core } = await this.ensureClients()
    const config = await this.configProvider()
    const pod = await this.resolveLogPod(core, containerName, config)
    if (!pod?.metadata?.name) return

    // @kubernetes/client-node 的 Log API 写入 Node stream，这里转成路由层需要的 AsyncIterable。
    const stream = new PassThrough()
    const log = new k8s.Log(kc)
    let done = false
    let remainder = ''
    const queue: string[] = []
    let resolve: ((value: string | null) => void) | null = null

    const push = (line: string): void => {
      if (resolve) {
        const r = resolve
        resolve = null
        r(line)
      } else {
        queue.push(line)
      }
    }

    stream.on('data', (chunk: Buffer) => {
      const text = remainder + chunk.toString('utf8')
      const parts = text.split('\n')
      remainder = parts.pop() ?? ''
      for (const line of parts) {
        if (line.trim()) push(line)
      }
    })
    stream.on('end', () => {
      done = true
      if (remainder.trim()) push(remainder)
      if (resolve) resolve(null)
    })
    stream.on('error', () => {
      done = true
      if (resolve) resolve(null)
    })

    try {
      try {
        await log.log(config.agentNamespace, pod.metadata.name, 'agent', stream, {
          follow: true,
          // 历史日志由 /logs 接口加载，实时流只推送连接建立后的新日志，避免重复展示。
          tailLines: 0,
          timestamps: true,
        })
      } catch {
        await log.log(config.agentNamespace, pod.metadata.name, 'agent', stream, () => undefined, {
          follow: true,
          // 兼容旧版 client-node API 的回退调用同样不回放历史日志。
          tailLines: 0,
          timestamps: true,
        })
      }

      while (!done || queue.length > 0) {
        if (queue.length > 0) {
          yield queue.shift()!
        } else if (!done) {
          const line = await new Promise<string | null>(r => { resolve = r })
          if (line == null) break
          yield line
        }
      }
    } finally {
      stream.destroy()
    }
  }

  /**
   * 懒加载并缓存 Kubernetes API clients。
   *
   * @returns CoreV1/AppsV1/Log 所需客户端集合。
   */
  private async ensureClients(): Promise<K8sClients> {
    if (!this.clients) {
      this.clients = (async () => {
        const kc = new k8s.KubeConfig()
        const inCluster = process.env.SABIO_K8S_IN_CLUSTER?.trim().toLowerCase()
        if (inCluster === 'false') {
          kc.loadFromDefault()
        } else {
          // Production default: Sabio server runs inside the cluster and uses its ServiceAccount.
          kc.loadFromCluster()
        }
        return {
          kc,
          core: kc.makeApiClient(k8s.CoreV1Api),
          apps: kc.makeApiClient(k8s.AppsV1Api),
        }
      })()
    }
    return this.clients
  }

  /**
   * 将兼容 Docker 的容器名转换为 K8s Deployment 名。
   *
   * @param containerName sabio-agent-{userId} 形式的运行时实例名。
   * @returns DNS-1123 合法的 Deployment 名称。
   */
  private deploymentNameFromContainerName(containerName: string): string {
    // 兼容旧 API 的 sabio-agent-{userId} 名称，再按 K8s DNS-1123 规则生成资源名。
    const userId = containerName.replace(/^sabio-agent-/, '')
    return k8sNames(userId).deploymentName
  }

  /**
   * 读取单个 Deployment。
   *
   * @param apps AppsV1 API client。
   * @param name Deployment 名称。
   * @param config K8s runtime 配置，提供 agentNamespace。
   * @returns Deployment 存在时返回对象，404 时返回 null。
   */
  private async readDeployment(apps: k8s.AppsV1Api, name: string, config: K8sRuntimeConfig): Promise<k8s.V1Deployment | null> {
    try {
      return await apps.readNamespacedDeployment({ name, namespace: config.agentNamespace })
    } catch (err) {
      if (statusCode(err) === 404) return null
      throw err
    }
  }

  /**
   * 列出 Sabio 托管的所有 agent Deployment。
   *
   * @param apps AppsV1 API client。
   * @param config K8s runtime 配置，提供 agentNamespace。
   * @returns 带 Sabio managed labels 的 Deployment 列表。
   */
  private async listDeployments(apps: k8s.AppsV1Api, config: K8sRuntimeConfig): Promise<k8s.V1Deployment[]> {
    const res = await apps.listNamespacedDeployment({
      namespace: config.agentNamespace,
      labelSelector: managedLabelSelector(),
    })
    return res.items ?? []
  }

  /**
   * 列出 Sabio 托管的所有 agent Pod。
   *
   * @param core CoreV1 API client。
   * @param config K8s runtime 配置，提供 agentNamespace。
   * @returns 带 Sabio managed labels 的 Pod 列表。
   */
  private async listPods(core: k8s.CoreV1Api, config: K8sRuntimeConfig): Promise<k8s.V1Pod[]> {
    const res = await core.listNamespacedPod({
      namespace: config.agentNamespace,
      labelSelector: managedLabelSelector(),
    })
    return res.items ?? []
  }

  /**
   * 创建或替换 per-agent Secret。
   *
   * @param core CoreV1 API client。
   * @param secret buildSecret 生成的 Secret manifest。
   * @param config K8s runtime 配置，提供 agentNamespace。
   */
  private async upsertSecret(core: k8s.CoreV1Api, secret: k8s.V1Secret, config: K8sRuntimeConfig): Promise<void> {
    const name = secret.metadata?.name
    if (!name) throw new Error('K8s Secret name is required')
    try {
      // 使用 replace 保持 Secret 内容与最新启动参数一致。
      const existing = await core.readNamespacedSecret({ name, namespace: config.agentNamespace })
      secret.metadata = secret.metadata ?? {}
      secret.metadata.resourceVersion = existing.metadata?.resourceVersion
      await core.replaceNamespacedSecret({ name, namespace: config.agentNamespace, body: secret })
    } catch (err) {
      if (statusCode(err) !== 404) throw err
      await core.createNamespacedSecret({ namespace: config.agentNamespace, body: secret })
    }
  }

  /**
   * 删除 agent 运行时资源。
   *
   * @param containerName 上层兼容 Docker 的 sabio-agent-{userId} 名称。
   * @remarks 仅删除 Deployment 和 per-agent Secret；PVC/subPath 数据默认保留。
   */
  async deleteRuntimeResources(containerName: string): Promise<void> {
    const { apps, core } = await this.ensureClients()
    const config = await this.configProvider()
    const userId = containerName.replace(/^sabio-agent-/, '')
    const names = k8sNames(userId)
    await Promise.all([
      deleteIgnoring404(() => apps.deleteNamespacedDeployment({
        name: names.deploymentName,
        namespace: config.agentNamespace,
      })),
      deleteIgnoring404(() => core.deleteNamespacedSecret({
        name: names.secretName,
        namespace: config.agentNamespace,
      })),
    ])
  }

  /**
   * 创建或替换 agent Deployment。
   *
   * @param apps AppsV1 API client。
   * @param deployment buildDeployment 生成的 Deployment manifest。
   * @param config K8s runtime 配置，提供 agentNamespace。
   */
  private async upsertDeployment(apps: k8s.AppsV1Api, deployment: k8s.V1Deployment, config: K8sRuntimeConfig): Promise<void> {
    const name = deployment.metadata?.name
    if (!name) throw new Error('K8s Deployment name is required')
    try {
      const existing = await this.readDeployment(apps, name, config)
      if (!existing) {
        await apps.createNamespacedDeployment({ namespace: config.agentNamespace, body: deployment })
        return
      }
      // replace 需要携带 resourceVersion；selector 固定为稳定 label，避免 immutable field 错误。
      deployment.metadata = deployment.metadata ?? {}
      deployment.metadata.resourceVersion = existing.metadata?.resourceVersion
      await this.replaceDeployment(apps, name, deployment, config)
    } catch (err) {
      if (statusCode(err) === 422 && String((err as any)?.body?.message ?? '').includes('field is immutable')) {
        throw new Error(`Deployment selector is immutable for ${name}; cleanup and recreate runtime resources`)
      }
      throw err
    }
  }

  /**
   * 替换已有 Deployment。
   *
   * @param apps AppsV1 API client。
   * @param name Deployment 名称。
   * @param deployment 携带 resourceVersion 的 Deployment manifest。
   * @param config K8s runtime 配置，提供 agentNamespace。
   */
  private async replaceDeployment(apps: k8s.AppsV1Api, name: string, deployment: k8s.V1Deployment, config: K8sRuntimeConfig): Promise<void> {
    await apps.replaceNamespacedDeployment({
      name,
      namespace: config.agentNamespace,
      body: deployment,
    })
  }

  /**
   * 根据 Deployment 稳定 selector 查找最新 Pod。
   *
   * @param core CoreV1 API client。
   * @param deployment 目标 Deployment。
   * @param config K8s runtime 配置，提供 agentNamespace。
   * @returns 最新创建的 Pod；无匹配 Pod 时返回 null。
   */
  private async findLatestPod(core: k8s.CoreV1Api, deployment: k8s.V1Deployment, config: K8sRuntimeConfig): Promise<k8s.V1Pod | null> {
    const resourceName = deployment.spec?.selector?.matchLabels?.[K8S_LABELS.resourceName]
      ?? deployment.metadata?.labels?.[K8S_LABELS.resourceName]
    if (!resourceName) return null
    // 只用 selector 稳定 label 查 Pod，不把 runtime/image 等可变字段放进查询条件。
    const labels = selectorLabels(resourceName)
    const res = await core.listNamespacedPod({
      namespace: config.agentNamespace,
      labelSelector: Object.entries(labels).map(([k, v]) => `${k}=${v}`).join(','),
    })
    return newestPod(res.items ?? [])
  }

  /**
   * 解析日志读取目标 Pod。
   *
   * @param core CoreV1 API client。
   * @param containerName 上层兼容 Docker 的 sabio-agent-{userId} 名称。
   * @param config K8s runtime 配置，提供 agentNamespace。
   * @returns 可读取日志的最新 Pod；Deployment 不存在时返回 null。
   */
  private async resolveLogPod(core: k8s.CoreV1Api, containerName: string, config: K8sRuntimeConfig): Promise<k8s.V1Pod | null> {
    const deploymentName = this.deploymentNameFromContainerName(containerName)
    const deployment = await this.readDeployment((await this.ensureClients()).apps, deploymentName, config)
    if (!deployment) return null
    return this.findLatestPod(core, deployment, config)
  }

  /**
   * 读取 Pod 中 agent 容器日志。
   *
   * @param core CoreV1 API client。
   * @param podName Pod 名称。
   * @param tailLines 最多返回的日志行数。
   * @param previous 是否读取上一次崩溃容器实例的日志。
   * @param config K8s runtime 配置，提供 agentNamespace。
   * @returns 非空日志行数组；常见的 previous/404 空日志场景返回空数组。
   */
  private async readPodLog(core: k8s.CoreV1Api, podName: string, tailLines: number, previous: boolean, config: K8sRuntimeConfig): Promise<string[]> {
    try {
      const res = await core.readNamespacedPodLog({
        name: podName,
        namespace: config.agentNamespace,
        container: 'agent',
        tailLines,
        timestamps: true,
        previous,
      })
      return String(res ?? '').split('\n').filter(l => l.trim())
    } catch (err) {
      if (previous && statusCode(err) === 400) return []
      if (statusCode(err) === 404) return []
      throw err
    }
  }

  /**
   * 将 Deployment 和最新 Pod 状态归一化为前端容器状态模型。
   *
   * @param deployment 目标 Deployment。
   * @param pod Deployment 最新 Pod；尚未创建 Pod 时为 null。
   * @returns 压缩后的 ContainerInfo，并保留 K8s reason/message 等排障字段。
   */
  private infoFromDeploymentAndPod(deployment: k8s.V1Deployment, pod: k8s.V1Pod | null): ContainerInfo {
    const deploymentName = deployment.metadata?.name
    const image = findAgentImage(deployment)
    if (!pod) {
      return {
        status: 'pending',
        deploymentName,
        image,
        reason: 'PodNotCreated',
        message: 'Deployment has replicas but no pod is available yet',
      }
    }

    const agentStatus = pod.status?.containerStatuses?.find((s: k8s.V1ContainerStatus) => s.name === 'agent')
    const waiting = agentStatus?.state?.waiting
    const terminated = agentStatus?.state?.terminated
    const ready = pod.status?.conditions?.some((c: k8s.V1PodCondition) => c.type === 'Ready' && c.status === 'True') ?? false
    const scheduled = pod.status?.conditions?.find((c: k8s.V1PodCondition) => c.type === 'PodScheduled')

    // K8s Pod 状态压缩成前端已有的容器状态枚举，同时保留 reason/message 供排障。
    let status: ContainerInfo['status'] = 'pending'
    let reason = waiting?.reason ?? terminated?.reason ?? pod.status?.reason ?? pod.status?.phase
    let message = waiting?.message ?? terminated?.message ?? pod.status?.message

    if (ready) {
      status = 'running'
    } else if (waiting?.reason === 'ImagePullBackOff' || waiting?.reason === 'ErrImagePull') {
      status = 'image_pull_error'
    } else if (waiting?.reason === 'CrashLoopBackOff') {
      status = 'crash_loop'
    } else if (waiting?.reason === 'CreateContainerConfigError' || waiting?.reason === 'CreateContainerError') {
      status = 'error'
    } else if (terminated?.reason === 'OOMKilled' || (terminated?.exitCode != null && terminated.exitCode !== 0)) {
      status = 'error'
    } else if (scheduled?.reason === 'Unschedulable') {
      status = 'pending'
      reason = scheduled.reason
      message = scheduled.message
    } else if (pod.status?.phase === 'Failed') {
      status = 'error'
    }

    return {
      status,
      containerId: agentStatus?.containerID ?? pod.metadata?.uid,
      startedAt: pod.status?.startTime ? timeValue(pod.status.startTime) : undefined,
      reason,
      message,
      podName: pod.metadata?.name,
      deploymentName,
      ready,
      restartCount: agentStatus?.restartCount ?? 0,
      image,
    }
  }

  /**
   * Deployment 已缩容到 0，但 Pod 仍在被 K8s 删除时的状态。
   *
   * @param deployment 目标 Deployment。
   * @param pod 尚未完全删除的最新 Pod。
   * @returns 前端可展示的 stopping 状态详情。
   */
  private stoppingInfo(deployment: k8s.V1Deployment, pod: k8s.V1Pod): ContainerInfo {
    const agentStatus = pod.status?.containerStatuses?.find((s: k8s.V1ContainerStatus) => s.name === 'agent')
    return {
      status: 'stopping',
      containerId: agentStatus?.containerID ?? pod.metadata?.uid,
      startedAt: pod.status?.startTime ? timeValue(pod.status.startTime) : undefined,
      reason: pod.metadata?.deletionTimestamp ? 'Terminating' : (pod.status?.reason ?? pod.status?.phase),
      message: pod.metadata?.deletionTimestamp ? 'Pod is terminating' : pod.status?.message,
      podName: pod.metadata?.name,
      deploymentName: deployment.metadata?.name,
      ready: false,
      restartCount: agentStatus?.restartCount ?? 0,
      image: findAgentImage(deployment),
    }
  }
}

/**
 * 从 Pod 列表中选择创建时间最新的 Pod。
 *
 * @param pods 候选 Pod 列表。
 * @returns 最新 Pod；列表为空时返回 null。
 */
function newestPod(pods: k8s.V1Pod[]): k8s.V1Pod | null {
  if (pods.length === 0) return null
  return [...pods].sort((a, b) => {
    const at = timeValue(a.metadata?.creationTimestamp)
    const bt = timeValue(b.metadata?.creationTimestamp)
    return bt - at
  })[0]
}

/**
 * 按 Sabio resourceName label 对 Pod 分组。
 *
 * @param pods 从 K8s API 批量列出的 Pod。
 * @returns Map<resourceName, Pod[]>，缺少 resourceName label 的 Pod 会被忽略。
 */
function groupPodsByResourceName(pods: k8s.V1Pod[]): Map<string, k8s.V1Pod[]> {
  const result = new Map<string, k8s.V1Pod[]>()
  for (const pod of pods) {
    const resourceName = pod.metadata?.labels?.[K8S_LABELS.resourceName]
    if (!resourceName) continue
    const list = result.get(resourceName) ?? []
    list.push(pod)
    result.set(resourceName, list)
  }
  return result
}

/**
 * 从 Deployment template 中读取 agent 容器镜像。
 *
 * @param deployment 目标 Deployment。
 * @returns agent 容器镜像；未找到 agent 容器时返回 undefined。
 */
function findAgentImage(deployment: k8s.V1Deployment): string | undefined {
  return deployment.spec?.template?.spec?.containers?.find((c: k8s.V1Container) => c.name === 'agent')?.image
}

/**
 * 将 K8s 返回的时间值转换为 Unix ms。
 *
 * @param value Date 对象、ISO 时间字符串或 undefined。
 * @returns 毫秒时间戳；空值解析为 0。
 */
function timeValue(value: string | Date | undefined): number {
  if (value instanceof Date) return value.getTime()
  return value ? Date.parse(value) : 0
}

/**
 * 兼容不同 @kubernetes/client-node 错误形态提取 HTTP status code。
 *
 * @param err K8s client 抛出的错误对象。
 * @returns HTTP status code 或 Kubernetes body.code；无法解析时返回 undefined。
 */
function statusCode(err: unknown): number | undefined {
  const e = err as any
  return e?.statusCode ?? e?.response?.statusCode ?? e?.code ?? e?.body?.code
}

async function deleteIgnoring404(operation: () => Promise<unknown>): Promise<void> {
  try {
    await operation()
  } catch (err) {
    if (statusCode(err) !== 404) throw err
  }
}
