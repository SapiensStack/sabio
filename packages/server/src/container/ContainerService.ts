/**
 * ContainerService — 容器业务逻辑层
 *
 * 职责：
 *  1. 从系统配置读取 agent 镜像、全局环境变量、存储路径
 *  2. 从用户配置读取成员级环境变量覆盖
 *  3. 合并后调用 ContainerRuntime 执行实际操作
 *
 * 对上层 API 仍暴露旧容器名 sabio-agent-{userId}。
 * Docker 直接使用该名称；K8sRuntime 会把原始 userId 转换成 DNS-1123 合法资源名。
 */
import db from '../db/index.js'
import { eq } from 'drizzle-orm'
import { userConfigs, systemConfigs } from '../db/schema.js'
import { getServiceContainer } from '../di/serviceContainer.js'
import type { ContainerRuntime, ContainerInfo, LogsOptions, RuntimeEnv, RuntimeVolume } from './types.js'
import { createContainerRuntime, getContainerRuntimeMode, isRuntimeUnavailableError } from './runtimeFactory.js'
import type { EnvVarItem } from '../services/presetEnvVars.js'
import { AGENT_KEYS, configError, K8S_KEYS, PASEO_KEYS, resolveSystemConfigValue, STORAGE_KEYS, validateConfigValue, WFE_KEYS, WORKSPACE_KEYS } from '../routes/configs.js'
import { toK8sResourceName } from './K8sManifestBuilder.js'
import type { ManagedContainerRuntime } from '../config/agent.js'

export class ContainerService {
  private runtime: ContainerRuntime

  constructor(runtime: ContainerRuntime) {
    this.runtime = runtime
  }

  /**
   * 生成运行时实例名称，保持现有 API/Docker 兼容。
   *
   * @param userId 原始成员 ID。
   * @returns sabio-agent-{userId} 形式的运行时实例名。
   */
  static containerName(userId: string): string {
    return `sabio-agent-${userId}`
  }

  /**
   * 读取系统配置 Map。
   *
   * @returns Map<configKey, configValue>，不存在的默认值由调用方按场景处理。
   */
  private async getSystemConfigMap(): Promise<Map<string, string>> {
    const rows = await db.select({ key: systemConfigs.key, value: systemConfigs.value }).from(systemConfigs)
    return new Map(rows.map(r => [r.key, r.value]))
  }

  /**
   * 合并环境变量
   *  - 全局 env（agent.runtime.env / paseo.runtime.env）：静态变量直接注入，动态变量通过 presetEnvVars 统一解析
   *  - 成员覆盖（agent.env.override）：优先级最高
   *
   * 动态注入类型由 presetEnvVars.ts 统一维护，兼容所有预设变量（AGENT_ID/AGENT_NAME/AGENT_TOKEN/ADMIN_TOKEN 等）
   *
   * @param userId 原始成员 ID，用于解析动态预设变量和成员覆盖配置。
   * @param sysMap 系统配置 Map，提供全局 env JSON 和 runtime 相关配置。
   * @param runtime agent 业务运行时类型；决定读取 agent.runtime.env 还是 paseo.runtime.env。
   * @returns RuntimeEnv，plain/secret 已按敏感变量规则拆分。
   */
  private async buildRuntimeEnv(userId: string, sysMap: Map<string, string>, runtime: ManagedContainerRuntime = 'agno'): Promise<RuntimeEnv> {
    // 1. 全局环境变量定义（根据 runtime 选择对应 key）
    const envKey = runtime === 'paseo' ? PASEO_KEYS.env : AGENT_KEYS.env
    const globalEnvRaw = sysMap.get(envKey) ?? '[]'
    let globalEntries: EnvVarItem[] = []
    try { globalEntries = JSON.parse(globalEnvRaw) } catch { globalEntries = [] }

    // 2. 解析所有预设动态变量（AGENT_ID/AGENT_NAME/AGENT_TOKEN 等），统一由 presetEnvVars 处理
    const presetEnvVars = getServiceContainer().resolve('presetEnvVars')
    const presetContext = await presetEnvVars.resolveAgentPresets(userId)

    // 3. 合并全局变量（静态 + 动态），动态变量无对应值时跳过
    const plain = new Map<string, string>()
    const secret = new Map<string, string>()
    // K8s 需要把敏感变量落到 Secret；Docker 仍会在 Runtime 层合并回普通 Env 列表。
    const setEnv = (key: string, value: string, item?: EnvVarItem): void => {
      if (isSecretEnv(item) || key === 'AGNO_API_KEY' || key === 'ANTHROPIC_API_KEY' || key === 'OPENAI_API_KEY') {
        secret.set(key, value)
        plain.delete(key)
      } else if (!secret.has(key)) {
        plain.set(key, value)
      }
    }
    for (const item of globalEntries) {
      const key = item.key?.trim()
      if (!key) continue
      if (item.dynamic) {
        if (!presetEnvVars.isPresetVarKey(item.dynamic)) continue
        const val = presetContext[item.dynamic]
        if (val != null) setEnv(key, val, item)
      } else if (item.value) {
        setEnv(key, item.value, item)
      }
    }

    // 4. 成员级覆盖（优先级最高）
    const overrideCfgRows = await db
      .select({ key: userConfigs.key, value: userConfigs.value })
      .from(userConfigs)
      .where(eq(userConfigs.user_id, userId))

    const overrideRaw = overrideCfgRows.find(r => r.key === 'agent.env.override')?.value
    if (overrideRaw) {
      try {
        const overrideObj: Record<string, string> = JSON.parse(overrideRaw)
        for (const [k, v] of Object.entries(overrideObj)) {
          if (v != null) setEnv(k, v)
        }
      } catch { /* 忽略格式异常 */ }
    }

    return { plain: Object.fromEntries(plain), secret: Object.fromEntries(secret) }
  }

  // ── 公共接口 ──────────────────────────────────────────

  /**
   * 查询单个成员运行时状态。
   *
   * @param userId 原始成员 ID。
   * @returns 当前运行时返回的统一状态信息。
   */
  async getStatus(userId: string): Promise<ContainerInfo> {
    return this.runtime.getStatus(ContainerService.containerName(userId))
  }

  /**
   * 批量查询多个用户的运行时状态。
   * Runtime 实现应尽量合并底层调用：Docker 一次 listContainers；K8s 一次 list Deployments/Pods。
   *
   * @param userIds 原始成员 ID 列表。
   * 返回 Map<userId, ContainerInfo>
   */
  async batchGetStatus(userIds: string[]): Promise<Map<string, ContainerInfo>> {
    if (userIds.length === 0) return new Map()
    const nameToUserId = new Map<string, string>()
    const containerNames = userIds.map(id => {
      const name = ContainerService.containerName(id)
      nameToUserId.set(name, id)
      return name
    })
    const byName = await this.runtime.batchGetStatus(containerNames)
    const result = new Map<string, ContainerInfo>()
    for (const [name, info] of byName) {
      const uid = nameToUserId.get(name)
      if (uid) result.set(uid, info)
    }
    return result
  }

  /**
   * 启动或更新单个成员运行时。
   *
   * @param userId 原始成员 ID。
   * @param runtime agent 业务运行时类型；决定镜像/env 配置来源。
   * @returns 启动后的统一状态信息，可能携带非致命 warnings。
   */
  async start(userId: string, runtime: ManagedContainerRuntime = 'agno'): Promise<ContainerInfo> {
    const sysMap = await this.getSystemConfigMap()
    const config = (key: string): string => resolveSystemConfigValue(sysMap, key)
    const requiredConfig = (key: string): string => {
      const value = config(key).trim()
      if (!value) throw configError(`${key} is not configured`)
      const errCode = validateConfigValue(key, value)
      if (errCode) throw configError(`${key} is invalid: ${errCode}`)
      return value
    }
    const warnings: string[] = []

    // 镜像（根据 runtime 选择对应 key）
    const imageKey = runtime === 'paseo' ? PASEO_KEYS.image : AGENT_KEYS.image
    const image = sysMap.get(imageKey)
    if (!image) throw new Error(`${imageKey} is not configured`)

    // 环境变量
    const env = await this.buildRuntimeEnv(userId, sysMap, runtime)

    // Volume：K8s 下 storage.base_path 表示 storage PVC 在容器内的挂载路径；
    // Docker 下它同时表示宿主机目录和容器内挂载路径。
    const basePath = requiredConfig(STORAGE_KEYS.basePath)
    if (!basePath) {
      throw new Error(`${STORAGE_KEYS.basePath} is not configured`)
    }
    const runtimeMode = getContainerRuntimeMode()
    const volumes: RuntimeVolume[] = runtimeMode === 'k8s'
      ? [{
          name: 'storage',
          pvcName: requiredConfig(K8S_KEYS.storagePvc),
          mountPath: basePath,
        }]
      : [{ name: 'storage', hostPath: basePath, mountPath: basePath }]

    // Volume：K8s 下 wfe.dir.tasks 表示 tasks PVC 在容器内的挂载路径；
    // Docker 下它同时表示宿主机目录和容器内挂载路径。
    const tasksDir = requiredConfig(WFE_KEYS.tasksDir).replace(/\/+$/, '')
    if (!tasksDir) {
      throw new Error(`${WFE_KEYS.tasksDir} is not configured`)
    }
    if (runtimeMode === 'k8s') {
      const tasksPvc = requiredConfig(K8S_KEYS.tasksPvc)
      volumes.push({
        name: 'tasks',
        pvcName: tasksPvc,
        mountPath: tasksDir,
      })
    } else {
      volumes.push({ name: 'tasks', hostPath: tasksDir, mountPath: tasksDir })
    }

    // Docker 使用 agent.workspace.base_path/{userId} 挂载到 /workspace。
    // K8s 使用 workspace PVC + {resourceName} subPath，避免非法 userId 进入资源路径。
    const workspaceBasePath = config(WORKSPACE_KEYS.basePath).trim()
    if (runtimeMode === 'k8s') {
      volumes.push({
        name: 'workspace',
        pvcName: requiredConfig(K8S_KEYS.workspacePvc),
        mountPath: requiredConfig(K8S_KEYS.workspaceMountPath),
        subPath: toK8sResourceName(userId),
      })
    } else if (workspaceBasePath) {
      const hostWorkspacePath = `${workspaceBasePath.replace(/\/$/, '')}/${userId}`
      volumes.push({ name: 'workspace', hostPath: hostWorkspacePath, mountPath: '/workspace' })
    } else {
      warnings.push('WORKSPACE_NOT_CONFIGURED')
    }

    const info = await this.runtime.start({
      name: ContainerService.containerName(userId),
      image,
      env,
      volumes,
      runtime,
      userId,
    })
    if (warnings.length > 0) info.warnings = warnings
    return info
  }

  /**
   * 停止单个成员运行时。
   *
   * @param userId 原始成员 ID。
   */
  async stop(userId: string): Promise<void> {
    return this.runtime.stop(ContainerService.containerName(userId))
  }

  /**
   * 获取单个成员运行时日志。
   *
   * @param userId 原始成员 ID。
   * @param options 日志读取选项，例如 tail 行数。
   * @returns 日志行数组。
   */
  async getLogs(userId: string, options?: LogsOptions): Promise<string[]> {
    return this.runtime.getLogs(ContainerService.containerName(userId), options)
  }

  /**
   * 订阅单个成员实时日志。
   *
   * @param userId 原始成员 ID。
   * @returns 可被 SSE 路由消费的日志 AsyncIterable。
   */
  streamLogs(userId: string): AsyncIterable<string> {
    return this.runtime.streamLogs(ContainerService.containerName(userId))
  }

  /**
   * 清理单个成员的运行时资源，不删除工作区/PVC 数据。
   *
   * @param userId 原始成员 ID。
   */
  async deleteRuntimeResources(userId: string): Promise<void> {
    return this.runtime.deleteRuntimeResources(ContainerService.containerName(userId))
  }
}

/** 懒初始化单例：运行时类型由 SABIO_CONTAINER_RUNTIME 环境变量决定 */
let _containerService: ContainerService | null | undefined = undefined

/**
 * 获取容器业务服务单例。
 *
 * @returns ContainerService；运行时不可用时返回 null，让容器相关接口报 503。
 */
export function getContainerService(): ContainerService | null {
  if (_containerService === undefined) {
    try {
      _containerService = new ContainerService(createContainerRuntime())
    } catch (err) {
      if (!isRuntimeUnavailableError(err)) throw err
      _containerService = null
    }
  }
  return _containerService
}

/**
 * 判断环境变量是否应作为敏感变量处理。
 *
 * @param item 全局 env 配置项；成员覆盖没有 EnvVarItem 时按普通变量处理。
 * @returns true 表示写入 RuntimeEnv.secret；false 表示写入 RuntimeEnv.plain。
 */
function isSecretEnv(item?: EnvVarItem): boolean {
  // 动态 token 在前端可能不能勾选 secret，后端必须强制保护。
  return item?.secret === true || item?.dynamic === 'AGENT_TOKEN' || item?.dynamic === 'ADMIN_TOKEN'
}
