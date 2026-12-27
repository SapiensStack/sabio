import { createHash } from 'crypto'
import type * as k8s from '@kubernetes/client-node'
import type { RuntimeEnv, RuntimeVolume, StartContainerOptions } from './types.js'
import type { ManagedContainerRuntime } from '../config/agent.js'

const MANAGED_BY = 'sabio'
const APP_NAME = 'sabio-agent'

/**
 * Kubernetes label/annotation key 命名空间前缀。
 *
 * TODO: 这里的 `sabio.cn` 不是业务访问域名，只是 K8s 推荐的 DNS 子域名前缀格式，
 * 用于避免自定义 label/annotation key 和其他控制器冲突。后续如需替换成公司
 * 真实归属域名，只需要改下面这些常量。
 */
const SABIO_K8S_KEY_PREFIX = 'sabio.cn'

export const K8S_LABELS = {
  resourceName: `${SABIO_K8S_KEY_PREFIX}/resource-name`,
  runtime: `${SABIO_K8S_KEY_PREFIX}/runtime`,
} as const

export const K8S_ANNOTATIONS = {
  userId: `${SABIO_K8S_KEY_PREFIX}/user-id`,
  image: `${SABIO_K8S_KEY_PREFIX}/image`,
  envSecretChecksum: `${SABIO_K8S_KEY_PREFIX}/env-secret-checksum`,
  runtimeSpecChecksum: `${SABIO_K8S_KEY_PREFIX}/runtime-spec-checksum`,
} as const

// Deployment/Secret 名称都必须不超过 63 个字符，resourceName 预先按最长前后缀收窄，
// 避免后续拼接时截掉 hash，导致不同 userId 转换后发生资源名冲突。
const DEPLOYMENT_PREFIX = 'sabio-agent-'
const SECRET_PREFIX = 'sabio-agent-'
const SECRET_SUFFIX = '-env'
const RESOURCE_HASH_LENGTH = 8
const MAX_RESOURCE_NAME_LENGTH = Math.min(
  63,
  63 - DEPLOYMENT_PREFIX.length,
  63 - SECRET_PREFIX.length - SECRET_SUFFIX.length,
)

export interface K8sRuntimeConfig {
  /** Sabio server 所在 namespace，用于生成/校验跨 namespace RBAC 信息 */
  controlNamespace: string
  /** agent Deployment/Secret/Pod 所在 namespace，所有 runtime 资源操作只使用该 namespace */
  agentNamespace: string
  /** 拉取私有镜像时使用的 imagePullSecret；为空时不写入 Pod spec */
  imagePullSecret: string
  /** 共享存储 PVC 名称，对应 storage volume */
  storagePvc: string
  /** 工作流任务目录 PVC 名称；可与 storagePvc 相同 */
  tasksPvc: string
  /** agent 工作区 PVC 名称 */
  workspacePvc: string
  /** agent 工作区在容器内的挂载路径，默认 /mnt/agent/workspace */
  workspaceMountPath: string
  /** agent 容器默认 CPU request */
  defaultCpuRequest: string
  /** agent 容器默认内存 request */
  defaultMemoryRequest: string
  /** agent 容器默认 CPU limit */
  defaultCpuLimit: string
  /** agent 容器默认内存 limit */
  defaultMemoryLimit: string
  /** agent Pod nodeSelector；为空时不写入 Pod spec */
  nodeSelector?: Record<string, string>
  /** 镜像拉取策略，例如 IfNotPresent / Always */
  imagePullPolicy: string
  /** initContainer 镜像，用于创建 PVC subPath 目录和修正权限 */
  initContainerImage: string
  /** Pod 级 fsGroup；为空时不写入 securityContext */
  fsGroup?: number
  /** agent 容器运行 uid；为空时沿用镜像默认用户 */
  runAsUser?: number
  /** agent 容器运行 gid；为空时沿用镜像默认用户组 */
  runAsGroup?: number
}

export interface K8sResourceNames {
  /** 由原始 userId 转换得到的 DNS-1123 合法短名 */
  resourceName: string
  /** Deployment 资源名 */
  deploymentName: string
  /** per-agent Secret 资源名 */
  secretName: string
}

/**
 * 将任意业务 userId 转换成 Kubernetes DNS-1123 label。
 *
 * @param userId 原始成员 ID，可能包含大写、下划线、点号、中文或其他非法字符。
 * @returns 带短 hash 后缀的稳定资源名，用于 Deployment/Secret/label/subPath。
 */
export function toK8sResourceName(userId: string): string {
  const hash = createHash('sha256').update(userId).digest('hex').slice(0, RESOURCE_HASH_LENGTH)
  // 原始 userId 可能包含大写、下划线、点号或中文，统一归一化为 DNS-1123 label 可接受字符。
  const normalized = userId
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-+|-+$/g, '')
  const maxBaseLength = MAX_RESOURCE_NAME_LENGTH - hash.length - 1
  const base = (normalized || 'user').slice(0, maxBaseLength).replace(/-+$/g, '') || 'user'
  return `${base}-${hash}`
}

/**
 * 生成 K8s runtime 资源名集合。
 *
 * @param userId 原始成员 ID；函数内部会调用 toK8sResourceName 做合法化。
 * @returns resourceName、Deployment 名称和 Secret 名称。
 */
export function k8sNames(userId: string): K8sResourceNames {
  const resourceName = toK8sResourceName(userId)
  return {
    resourceName,
    deploymentName: `${DEPLOYMENT_PREFIX}${resourceName}`,
    secretName: `${SECRET_PREFIX}${resourceName}${SECRET_SUFFIX}`,
  }
}

/**
 * 生成运行时资源通用 labels。
 *
 * @param resourceName 已合法化的成员资源名。
 * @param runtime agent 业务运行时类型，例如 agno 或 paseo。
 * @returns 可写入 Deployment/Pod/Secret metadata.labels 的 label map。
 */
export function runtimeLabels(resourceName: string, runtime: string): Record<string, string> {
  return {
    'app.kubernetes.io/name': APP_NAME,
    'app.kubernetes.io/managed-by': MANAGED_BY,
    [K8S_LABELS.resourceName]: resourceName,
    [K8S_LABELS.runtime]: runtime,
  }
}

/**
 * 生成 Deployment selector 使用的稳定 labels。
 *
 * @param resourceName 已合法化的成员资源名。
 * @returns 只包含不会随镜像/runtime 变化的 selector labels，避免 immutable selector 错误。
 */
export function selectorLabels(resourceName: string): Record<string, string> {
  return {
    'app.kubernetes.io/name': APP_NAME,
    'app.kubernetes.io/managed-by': MANAGED_BY,
    [K8S_LABELS.resourceName]: resourceName,
  }
}

/**
 * 生成批量查询 Sabio 托管资源的 labelSelector。
 *
 * @returns Kubernetes list API 可直接使用的 labelSelector 字符串。
 */
export function managedLabelSelector(): string {
  return 'app.kubernetes.io/managed-by=sabio,app.kubernetes.io/name=sabio-agent'
}

/**
 * 对对象计算稳定 sha256 checksum。
 *
 * @param value 任意可 JSON 序列化的配置对象。
 * @returns 稳定 JSON 序列化后的 sha256 hex，用于 Deployment annotation 触发 rollout。
 */
export function checksum(value: unknown): string {
  // checksum 使用稳定 JSON，避免对象 key 顺序变化导致无意义 rollout。
  return createHash('sha256').update(stableJson(value)).digest('hex')
}

/**
 * 构造 per-agent Secret manifest。
 *
 * @param options 启动参数，其中 env.secret 会写入 Secret.stringData。
 * @param config K8s runtime 配置，提供 namespace 等集群参数。
 * @returns Kubernetes V1Secret manifest，不直接调用 API。
 */
export function buildSecret(options: StartContainerOptions, config: K8sRuntimeConfig): k8s.V1Secret {
  const userId = options.userId ?? options.name
  const names = k8sNames(userId)
  const runtime = requiredRuntime(options)
  return {
    apiVersion: 'v1',
    kind: 'Secret',
    metadata: {
      name: names.secretName,
      namespace: config.agentNamespace,
      labels: runtimeLabels(names.resourceName, runtime),
      annotations: {
        [K8S_ANNOTATIONS.userId]: userId,
      },
    },
    type: 'Opaque',
    // stringData 由 API server 编码为 data，避免业务代码手动 base64 处理。
    stringData: options.env.secret,
  }
}

/**
 * 构造 agent Deployment manifest。
 *
 * @param options 启动参数，包含镜像、环境变量、volume 和原始 userId。
 * @param config K8s runtime 配置，包含 namespace、资源限制、安全上下文等。
 * @returns Kubernetes V1Deployment manifest，不直接调用 API。
 */
export function buildDeployment(options: StartContainerOptions, config: K8sRuntimeConfig): k8s.V1Deployment {
  const userId = options.userId ?? options.name
  const runtime = requiredRuntime(options)
  const names = k8sNames(userId)
  const labels = runtimeLabels(names.resourceName, runtime)
  const selectLabels = selectorLabels(names.resourceName)
  // Secret data 变化不会自动刷新已运行 Pod，把 checksum 写进 template annotation 触发 rollout。
  const secretChecksum = checksum(options.env.secret)
  const specChecksum = checksum({
    image: options.image,
    runtime,
    envPlain: options.env.plain,
    envSecretChecksum: secretChecksum,
    volumes: options.volumes,
    resources: {
      cpuRequest: config.defaultCpuRequest,
      memoryRequest: config.defaultMemoryRequest,
      cpuLimit: config.defaultCpuLimit,
      memoryLimit: config.defaultMemoryLimit,
    },
    nodeSelector: config.nodeSelector ?? {},
  })
  const volumeSpec = buildVolumes(options.volumes)
  const volumeMounts = buildVolumeMounts(options.volumes)
  const init = buildInitContainer(names.resourceName, options.volumes, config)
  const podSecurityContext: Record<string, number> = {}
  if (config.fsGroup != null) podSecurityContext.fsGroup = config.fsGroup

  const containerSecurityContext: Record<string, number> = {}
  if (config.runAsUser != null) containerSecurityContext.runAsUser = config.runAsUser
  if (config.runAsGroup != null) containerSecurityContext.runAsGroup = config.runAsGroup

  return {
    apiVersion: 'apps/v1',
    kind: 'Deployment',
    metadata: {
      name: names.deploymentName,
      namespace: config.agentNamespace,
      labels,
      annotations: {
        [K8S_ANNOTATIONS.userId]: userId,
        [K8S_ANNOTATIONS.image]: options.image,
      },
    },
    spec: {
      replicas: 1,
      selector: { matchLabels: selectLabels },
      template: {
        metadata: {
          labels,
          annotations: {
            [K8S_ANNOTATIONS.userId]: userId,
            [K8S_ANNOTATIONS.image]: options.image,
            [K8S_ANNOTATIONS.envSecretChecksum]: secretChecksum,
            [K8S_ANNOTATIONS.runtimeSpecChecksum]: specChecksum,
          },
        },
        spec: {
          ...(config.imagePullSecret ? { imagePullSecrets: [{ name: config.imagePullSecret }] } : {}),
          ...(config.nodeSelector && Object.keys(config.nodeSelector).length > 0 ? { nodeSelector: config.nodeSelector } : {}),
          terminationGracePeriodSeconds: 30,
          ...(Object.keys(podSecurityContext).length > 0 ? { securityContext: podSecurityContext } : {}),
          // initContainer 负责创建 PVC subPath 目录并修正权限，避免 Pod 因目录不存在启动失败。
          initContainers: init ? [init] : undefined,
          containers: [
            {
              name: 'agent',
              image: options.image,
              imagePullPolicy: config.imagePullPolicy,
              env: [
                ...Object.entries(options.env.plain).map(([name, value]) => ({ name, value })),
                ...Object.keys(options.env.secret).map(name => ({
                  name,
                  valueFrom: { secretKeyRef: { name: names.secretName, key: name } },
                })),
              ],
              volumeMounts,
              ...(Object.keys(containerSecurityContext).length > 0 ? { securityContext: containerSecurityContext } : {}),
              resources: {
                requests: {
                  cpu: config.defaultCpuRequest,
                  memory: config.defaultMemoryRequest,
                },
                limits: {
                  cpu: config.defaultCpuLimit,
                  memory: config.defaultMemoryLimit,
                },
              },
            },
          ],
          volumes: volumeSpec,
        },
      },
    },
  }
}

/**
 * 将运行时统一 volume 定义转换为 K8s volume spec。
 *
 * @param volumes RuntimeVolume 列表；必须显式提供 pvcName 或 hostPath。
 * @returns 可写入 Pod spec.volumes 的 K8s volume 列表。
 */
function buildVolumes(volumes: RuntimeVolume[]): k8s.V1Volume[] {
  return volumes.map(v => {
    if (v.pvcName) {
      return { name: v.name, persistentVolumeClaim: { claimName: v.pvcName } }
    }
    if (v.hostPath) {
      return { name: v.name, hostPath: { path: v.hostPath, type: 'DirectoryOrCreate' } }
    }
    const err = new Error(`K8s volume ${v.name} must configure pvcName or hostPath`)
    ;(err as any).error_code = 'containerConfigMissing'
    throw err
  })
}

/**
 * 将运行时统一 volume 定义转换为 K8s volumeMount。
 *
 * @param volumes RuntimeVolume 列表，mountPath/subPath/readOnly 会映射到容器挂载。
 * @returns 可写入 container.volumeMounts 的 K8s volumeMount 列表。
 */
function buildVolumeMounts(volumes: RuntimeVolume[]): k8s.V1VolumeMount[] {
  return volumes.map(v => ({
    name: v.name,
    mountPath: v.mountPath,
    ...(v.subPath ? { subPath: v.subPath } : {}),
    ...(v.readOnly ? { readOnly: true } : {}),
  }))
}

/**
 * 构造初始化 PVC subPath 的 initContainer。
 *
 * @param resourceName 已合法化的成员资源名，用于 workspace 默认 subPath。
 * @param volumes 启动时需要挂载的 volume 列表。
 * @param config K8s runtime 配置，提供默认 subPath 和 initContainer 镜像。
 * @returns 需要初始化目录时返回 V1Container；没有相关 volume 时返回 null。
 */
function buildInitContainer(resourceName: string, volumes: RuntimeVolume[], config: K8sRuntimeConfig): k8s.V1Container | null {
  const workspace = volumes.find(v => v.name === 'workspace')
  if (!workspace) return null

  const commands: string[] = []
  const mounts: k8s.V1VolumeMount[] = []
  const mounted = new Set<string>()

  // initContainer 挂载 PVC 根目录来创建 subPath 目录；agent 容器再按 subPath 挂载目标目录。
  // 同一个 PVC 可能同时承担 storage/tasks，按 volume name 去重，避免重复 volumeMount。
  const mountRoot = (volume: RuntimeVolume, mountPath: string): void => {
    if (mounted.has(volume.name)) return
    mounted.add(volume.name)
    mounts.push({ name: volume.name, mountPath })
  }

  mountRoot(workspace, '/workspace-root')
  const workspaceSubPath = shellEscape(workspace.subPath || resourceName)
  commands.push(`mkdir -p /workspace-root/${workspaceSubPath}`)
  commands.push(`chmod -R 0775 /workspace-root/${workspaceSubPath}`)

  return {
    name: 'init-workspace',
    image: config.initContainerImage,
    command: ['sh', '-c', commands.join(' && ')],
    volumeMounts: mounts,
  }
}

/**
 * 稳定序列化 JSON，保证对象 key 顺序不会影响 checksum。
 *
 * @param value 任意 JSON-like 值。
 * @returns key 排序后的 JSON 字符串。
 */
function stableJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value)
  if (Array.isArray(value)) return `[${value.map(stableJson).join(',')}]`
  const obj = value as Record<string, unknown>
  return `{${Object.keys(obj).sort().map(k => `${JSON.stringify(k)}:${stableJson(obj[k])}`).join(',')}}`
}

/**
 * 将 subPath 片段收窄到 shell 命令里可安全使用的字符集合。
 *
 * @param value 原始 subPath 片段。
 * @returns 非白名单字符替换为 "-" 后的字符串。
 */
function shellEscape(value: string): string {
  return value.replace(/[^a-zA-Z0-9._/-]/g, '-')
}

function requiredRuntime(options: StartContainerOptions): ManagedContainerRuntime {
  if (options.runtime === 'agno' || options.runtime === 'paseo') return options.runtime
  const err = new Error('runtime is required and must be agno or paseo')
  ;(err as any).error_code = 'containerConfigMissing'
  throw err
}
