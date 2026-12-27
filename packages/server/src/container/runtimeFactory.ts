import db from '../db/index.js'
import { systemConfigs } from '../db/schema.js'
import { configError, K8S_KEYS, resolveSystemConfigValue, validateConfigValue } from '../routes/configs.js'
import { DockerRuntime } from './DockerRuntime.js'
import { K8sRuntime } from './K8sRuntime.js'
import type { ContainerRuntime } from './types.js'
import type { K8sRuntimeConfig } from './K8sManifestBuilder.js'

class RuntimeUnavailableError extends Error {
  /**
   * @param message 面向 API 调用方和日志的错误信息。
   * @param errorCode 前端 i18n 使用的稳定 error_code。
   */
  constructor(message: string, readonly errorCode: string) {
    super(message)
  }
}

/** 创建环境变量指定的容器运行时。 */
export function createContainerRuntime(): ContainerRuntime {
  const mode = getContainerRuntimeMode()
  if (mode === 'k8s') return new K8sRuntime(loadK8sRuntimeConfig)

  const docker = DockerRuntime.create()
  if (!docker) {
    throw new RuntimeUnavailableError('Docker is not available on this server', 'containerDockerNotAvailable')
  }
  return docker
}

/**
 * 判断错误是否为运行时不可用错误。
 *
 * @param err 任意捕获到的错误。
 * @returns true 表示可以向前端返回 503 和稳定 error_code。
 */
export function isRuntimeUnavailableError(err: unknown): err is RuntimeUnavailableError {
  return err instanceof RuntimeUnavailableError
}

/** 解析容器运行时模式；只接受 SABIO_CONTAINER_RUNTIME，缺失或非法时直接报错。 */
export function getContainerRuntimeMode(): 'docker' | 'k8s' {
  const fromEnv = process.env.SABIO_CONTAINER_RUNTIME?.trim().toLowerCase()
  if (fromEnv === 'docker' || fromEnv === 'k8s') return fromEnv
  if (!fromEnv) throw new RuntimeUnavailableError('SABIO_CONTAINER_RUNTIME is required', 'containerRuntimeMissing')
  throw new RuntimeUnavailableError('SABIO_CONTAINER_RUNTIME must be docker or k8s', 'containerRuntimeInvalid')
}

/**
 * 从系统配置加载 K8s runtime 配置。
 *
 * @returns 完整 K8sRuntimeConfig；必填配置缺失或非法时抛出业务错误。
 */
async function loadK8sRuntimeConfig(): Promise<K8sRuntimeConfig> {
  // agentNamespace 控制被管理的 Deployment/Secret/Pod；controlNamespace 保留给跨 namespace RBAC。
  const map = await getSystemConfigMap()
  return {
    controlNamespace: required(map, K8S_KEYS.controlNamespace),
    agentNamespace: required(map, K8S_KEYS.agentNamespace),
    imagePullSecret: optional(map, K8S_KEYS.imagePullSecret),
    storagePvc: required(map, K8S_KEYS.storagePvc),
    tasksPvc: required(map, K8S_KEYS.tasksPvc),
    workspacePvc: required(map, K8S_KEYS.workspacePvc),
    workspaceMountPath: required(map, K8S_KEYS.workspaceMountPath),
    defaultCpuRequest: required(map, K8S_KEYS.defaultCpuRequest),
    defaultMemoryRequest: required(map, K8S_KEYS.defaultMemoryRequest),
    defaultCpuLimit: required(map, K8S_KEYS.defaultCpuLimit),
    defaultMemoryLimit: required(map, K8S_KEYS.defaultMemoryLimit),
    nodeSelector: parseNodeSelector(required(map, K8S_KEYS.nodeSelector), K8S_KEYS.nodeSelector),
    imagePullPolicy: required(map, K8S_KEYS.imagePullPolicy),
    initContainerImage: required(map, K8S_KEYS.initContainerImage),
    fsGroup: optionalInt(optional(map, K8S_KEYS.fsGroup), K8S_KEYS.fsGroup),
    runAsUser: optionalInt(optional(map, K8S_KEYS.runAsUser), K8S_KEYS.runAsUser),
    runAsGroup: optionalInt(optional(map, K8S_KEYS.runAsGroup), K8S_KEYS.runAsGroup),
  }
}

/**
 * 读取全部系统配置。
 *
 * @returns Map<configKey, configValue>。
 */
async function getSystemConfigMap(): Promise<Map<string, string>> {
  const rows = await db.select({ key: systemConfigs.key, value: systemConfigs.value }).from(systemConfigs)
  return new Map(rows.map(r => [r.key, r.value]))
}

/**
 * 将可选整数配置转换为 number。
 *
 * @param value 系统配置中的字符串值；空字符串表示不配置。
 * @returns 合法整数或 undefined。
 */
function required(map: Map<string, string>, key: string): string {
  const value = resolveSystemConfigValue(map, key).trim()
  if (!value) throw configError(`${key} is not configured`)
  const errCode = validateConfigValue(key, value)
  if (errCode) throw configError(`${key} is invalid: ${errCode}`)
  return value
}

function optional(map: Map<string, string>, key: string): string {
  const value = resolveSystemConfigValue(map, key).trim()
  if (!value) return ''
  const errCode = validateConfigValue(key, value)
  if (errCode) throw configError(`${key} is invalid: ${errCode}`)
  return value
}

function optionalInt(value: string, key: string): number | undefined {
  if (!value.trim()) return undefined
  const n = Number(value)
  if (Number.isInteger(n) && n >= 0) return n
  throw configError(`${key} must be a non-negative integer`)
}

function parseNodeSelector(value: string, key: string): Record<string, string> | undefined {
  const raw = value.trim()
  if (!raw) return undefined
  const selector: Record<string, string> = {}
  for (const item of raw.split(',')) {
    const pair = item.trim()
    if (!pair) continue
    const idx = pair.indexOf('=')
    if (idx <= 0 || idx === pair.length - 1) throw configError(`${key} must use key=value pairs`)
    const k = pair.slice(0, idx).trim()
    const v = pair.slice(idx + 1).trim()
    selector[k] = v
  }
  return Object.keys(selector).length > 0 ? selector : undefined
}
