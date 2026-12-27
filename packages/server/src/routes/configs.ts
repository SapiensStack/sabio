/**
 * 系统配置接口（admin JWT 认证）
 * 管理工作守则、agent 人设、agent 镜像、存储空间等配置
 */
import type { FastifyInstance } from 'fastify'
import { eq } from 'drizzle-orm'
import db from '../db/index.js'
import { systemConfigs } from '../db/schema.js'
import { feishuAdapter } from '../channel/index.js'
import type { AppCradle } from '../di/container.js'
import { parseTemporaryAgentFeishuConfig, TEMPORARY_AGENT_FEISHU_KEY } from '../services/temporaryAgentFeishu.js'
export {
  STORAGE_KEYS, WORKSPACE_KEYS, AGENT_KEYS, PASEO_KEYS,
  SYSTEM_KEYS, WFE_KEYS, K8S_KEYS, CHANNEL_KEYS,
} from '../configKeys.js'

import {
  STORAGE_KEYS, WORKSPACE_KEYS, AGENT_KEYS, PASEO_KEYS,
  SYSTEM_KEYS, WFE_KEYS, K8S_KEYS, CHANNEL_KEYS,
} from '../configKeys.js'

/** 系统配置默认值；数据库未写入时，服务端运行时读取使用这里的值。 */
export const SYSTEM_CONFIG_DEFAULTS: Record<string, string> = {
  [STORAGE_KEYS.basePath]: '/mnt/agent/share',
  [STORAGE_KEYS.avatar]: 'avatar',
  [STORAGE_KEYS.attachments]: 'session/attachments',
  [STORAGE_KEYS.skills]: 'skills',
  [WFE_KEYS.tasksDir]: '/mnt/agent/workflow',
  [AGENT_KEYS.skipVersionCheckRuntimes]: '[]',
  [K8S_KEYS.controlNamespace]: 'sabio-agents',
  [K8S_KEYS.agentNamespace]: 'sabio-agents',
  [K8S_KEYS.serverServiceAccountName]: 'sabio-server',
  [K8S_KEYS.imagePullSecret]: 'harbor-ops',
  [K8S_KEYS.imagePullPolicy]: 'IfNotPresent',
  [K8S_KEYS.initContainerImage]: 'busybox:1.36',
  [K8S_KEYS.storagePvc]: 'sabio-storage',
  [K8S_KEYS.tasksPvc]: 'sabio-tasks',
  [K8S_KEYS.workspacePvc]: 'sabio-workspace',
  [K8S_KEYS.workspaceMountPath]: '/mnt/agent/workspace',
  [K8S_KEYS.defaultCpuRequest]: '250m',
  [K8S_KEYS.defaultMemoryRequest]: '512Mi',
  [K8S_KEYS.defaultCpuLimit]: '2',
  [K8S_KEYS.defaultMemoryLimit]: '4Gi',
  [K8S_KEYS.nodeSelector]: 'kd.io/node-pool=app',
  [K8S_KEYS.fsGroup]: '1000',
  [K8S_KEYS.runAsUser]: '',
  [K8S_KEYS.runAsGroup]: '',
  [K8S_KEYS.operationConcurrency]: '5',
  [K8S_KEYS.operationTimeoutMs]: '60000',
  [TEMPORARY_AGENT_FEISHU_KEY]: JSON.stringify({
    enabled: false,
    appId: '',
    appSecret: '',
    botName: '临时成员',
  }),
}

export const STORAGE_DEFAULTS = SYSTEM_CONFIG_DEFAULTS

export function resolveSystemConfigRawValue(value: string | null | undefined, _key: string): string {
  return value ?? ''
}

export function resolveSystemConfigValue(map: Map<string, string>, key: string): string {
  return map.get(key) ?? SYSTEM_CONFIG_DEFAULTS[key] ?? ''
}

export function resolvePositiveIntSystemConfig(value: string | null | undefined, key: string): number {
  const raw = (value ?? SYSTEM_CONFIG_DEFAULTS[key] ?? '').trim()
  if (!raw) throw configError(`${key} is not configured`)
  const configured = Number(raw)
  if (Number.isInteger(configured) && configured > 0) return configured
  throw configError(`${key} must be a positive integer`)
}

const ALLOWED_KEYS = [
  // ── 系统默认 ──
  SYSTEM_KEYS.rules,
  SYSTEM_KEYS.persona,
  // ── Agent 运行时 ──
  AGENT_KEYS.image,
  AGENT_KEYS.env,
  AGENT_KEYS.skipVersionCheckRuntimes,
  // ── Paseo 运行时 ──
  PASEO_KEYS.image,
  PASEO_KEYS.env,
  // ── 存储空间 ──
  STORAGE_KEYS.basePath,
  STORAGE_KEYS.avatar,
  STORAGE_KEYS.attachments,
  STORAGE_KEYS.skills,
  // ── Agent 工作区 ──
  WORKSPACE_KEYS.basePath,
  // ── WFE ──
  WFE_KEYS.url,
  WFE_KEYS.publicUrl,
  WFE_KEYS.tasksDir,
  // ── Container / K8s ──
  K8S_KEYS.controlNamespace,
  K8S_KEYS.agentNamespace,
  K8S_KEYS.imagePullSecret,
  K8S_KEYS.storagePvc,
  K8S_KEYS.tasksPvc,
  K8S_KEYS.workspacePvc,
  K8S_KEYS.workspaceMountPath,
  K8S_KEYS.serverServiceAccountName,
  K8S_KEYS.defaultCpuRequest,
  K8S_KEYS.defaultMemoryRequest,
  K8S_KEYS.defaultCpuLimit,
  K8S_KEYS.defaultMemoryLimit,
  K8S_KEYS.nodeSelector,
  K8S_KEYS.imagePullPolicy,
  K8S_KEYS.initContainerImage,
  K8S_KEYS.fsGroup,
  K8S_KEYS.runAsUser,
  K8S_KEYS.runAsGroup,
  K8S_KEYS.operationConcurrency,
  K8S_KEYS.operationTimeoutMs,
  // ── 消息渠道 ──
  CHANNEL_KEYS.priority,
  TEMPORARY_AGENT_FEISHU_KEY,
] as const
type ConfigKey = typeof ALLOWED_KEYS[number]

interface ConfigParams { key: string }
interface SetConfigBody { value?: string }

/** 校验 base_path */
function isValidBasePath(v: string): boolean {
  if (!v || v.trim() === '') return false
  const s = v.trim()
  if (!s.startsWith('/')) return false
  if (s.includes('..')) return false
  return true
}

/** 校验子目录相对路径 */
function isValidSubDir(v: string): boolean {
  if (!v || v.trim() === '') return false
  const s = v.trim()
  if (s.startsWith('/')) return false
  if (s.includes('..')) return false
  return true
}

function isValidDns1123Name(v: string): boolean {
  const s = v.trim()
  return /^[a-z0-9]([-a-z0-9]*[a-z0-9])?$/.test(s) && s.length <= 253
}

function isValidK8sResourceQuantity(v: string): boolean {
  const s = v.trim()
  return /^([0-9]+(\.[0-9]+)?m?|[0-9]+(\.[0-9]+)?[EPTGMK]i?)$/.test(s)
}

export function configError(message: string): Error {
  const err = new Error(message)
  ;(err as any).error_code = 'containerConfigMissing'
  return err
}

/** 校验配置 key 的值 */
export function validateConfigValue(key: string, value: string): string | null {
  if (key === STORAGE_KEYS.basePath) {
    // storage.base_path 必须合法（必填）
    if (!isValidBasePath(value)) return 'STORAGE_INVALID_BASE_PATH'
  } else if (key === WORKSPACE_KEYS.basePath) {
    // agent.workspace.base_path 允许空（代表不挂载）；非空时校验合法性
    if (value.trim() !== '' && !isValidBasePath(value)) return 'STORAGE_INVALID_BASE_PATH'
  } else if (key === WFE_KEYS.tasksDir) {
    // wfe.dir.tasks 是独立于 storage.base_path 的完整绝对路径
    if (!isValidBasePath(value)) return 'WFE_INVALID_TASKS_DIR'
  } else if (
    key === K8S_KEYS.controlNamespace
    || key === K8S_KEYS.agentNamespace
    || key === K8S_KEYS.storagePvc
    || key === K8S_KEYS.tasksPvc
    || key === K8S_KEYS.workspacePvc
    || key === K8S_KEYS.serverServiceAccountName
  ) {
    if (!isValidDns1123Name(value)) return 'K8S_DNS1123_INVALID'
  } else if (key === K8S_KEYS.imagePullSecret) {
    if (value.trim() !== '' && !isValidDns1123Name(value)) return 'K8S_DNS1123_INVALID'
  } else if (key === K8S_KEYS.workspaceMountPath) {
    // K8s 容器内挂载点必须是绝对路径，和宿主机 storage.dir.* 的相对目录规则不同。
    if (!isValidBasePath(value)) return 'STORAGE_INVALID_BASE_PATH'
  } else if (
    key === K8S_KEYS.defaultCpuRequest
    || key === K8S_KEYS.defaultMemoryRequest
    || key === K8S_KEYS.defaultCpuLimit
    || key === K8S_KEYS.defaultMemoryLimit
  ) {
    if (!isValidK8sResourceQuantity(value)) return 'K8S_RESOURCE_QUANTITY_INVALID'
  } else if (key === K8S_KEYS.nodeSelector) {
    if (!isValidNodeSelector(value)) return 'K8S_NODE_SELECTOR_INVALID'
  } else if (key === K8S_KEYS.imagePullPolicy) {
    if (!['Always', 'IfNotPresent', 'Never'].includes(value.trim())) return 'K8S_IMAGE_PULL_POLICY_INVALID'
  } else if (key === K8S_KEYS.initContainerImage) {
    if (value.trim() === '') return 'K8S_REQUIRED'
  } else if (
    key === K8S_KEYS.operationConcurrency
    || key === K8S_KEYS.operationTimeoutMs
  ) {
    // 批量操作参数用于保护 K8s API 和镜像仓库，不能配置为 0 或负数。
    const n = Number(value)
    if (!Number.isInteger(n) || n <= 0) return 'K8S_NUMBER_INVALID'
  } else if (
    key === K8S_KEYS.fsGroup
    || key === K8S_KEYS.runAsUser
    || key === K8S_KEYS.runAsGroup
  ) {
    // securityContext 的 uid/gid 允许留空；配置时必须是非负整数。
    if (value.trim() !== '') {
      const n = Number(value)
      if (!Number.isInteger(n) || n < 0) return 'K8S_NUMBER_INVALID'
    }
  } else if (key.startsWith('storage.dir.')) {
    if (!isValidSubDir(value)) return 'STORAGE_INVALID_SUBDIR'
  } else if (key === AGENT_KEYS.skipVersionCheckRuntimes) {
    if (value.trim() === '') return null
    try {
      const parsed = JSON.parse(value)
      const validArray = Array.isArray(parsed) && parsed.every(v => typeof v === 'string')
      const validObject = parsed
        && typeof parsed === 'object'
        && !Array.isArray(parsed)
        && Object.values(parsed as Record<string, unknown>).every(v => typeof v === 'boolean')
      if (!validArray && !validObject) return 'RUNTIME_SKIP_VERSION_CHECK_AGENTS_INVALID'
    } catch {
      return 'RUNTIME_SKIP_VERSION_CHECK_AGENTS_INVALID'
    }
  } else if (key === TEMPORARY_AGENT_FEISHU_KEY) {
    const parsed = parseTemporaryAgentFeishuConfig(value)
    if (!parsed) return 'TEMPORARY_AGENT_FEISHU_INVALID'
    if (parsed.enabled && (!parsed.appId || !parsed.appSecret)) return 'TEMPORARY_AGENT_FEISHU_REQUIRED'
  }
  return null
}

function isValidNodeSelector(value: string): boolean {
  return value.split(',').every(item => {
    const pair = item.trim()
    if (!pair) return true
    const idx = pair.indexOf('=')
    if (idx <= 0 || idx === pair.length - 1) return false
    return isValidK8sLabelKey(pair.slice(0, idx).trim())
      && isValidK8sLabelValue(pair.slice(idx + 1).trim())
  })
}

function isValidK8sLabelKey(value: string): boolean {
  const parts = value.split('/')
  if (parts.length > 2) return false
  const name = parts.length === 2 ? parts[1] : parts[0]
  if (!name || name.length > 63 || !/^[A-Za-z0-9]([A-Za-z0-9_.-]*[A-Za-z0-9])?$/.test(name)) return false
  if (parts.length === 1) return true
  const prefix = parts[0]
  return prefix.length <= 253 && prefix.split('.').every(isValidDns1123Name)
}

function isValidK8sLabelValue(value: string): boolean {
  return value.length <= 63 && /^[A-Za-z0-9]([A-Za-z0-9_.-]*[A-Za-z0-9])?$/.test(value)
}

export default async function configRoutes(
  fastify: FastifyInstance,
  options: { dependencies: Pick<AppCradle, 'agentRestartImpact' | 'presetEnvVars'> },
): Promise<void> {
  const { requestAffectedAgentRestart } = options.dependencies.agentRestartImpact
  const { listPresetKeys } = options.dependencies.presetEnvVars
  const auth = { onRequest: [fastify.authenticateAdminOrUser] }

  /** 返回插件注册完成后的完整预设变量列表。 */
  fastify.get('/admin/configs/preset-env-vars', auth, async () => ({ keys: listPresetKeys() }))

  // ── GET /admin/configs/runtime-mode ───────────────────
  // 运行时类型来自部署环境变量，不写入 system_configs。
  fastify.get('/admin/configs/runtime-mode', auth, async () => {
    const mode = process.env.SABIO_CONTAINER_RUNTIME?.trim().toLowerCase()
    return { mode: mode === 'k8s' ? 'k8s' : mode === 'docker' ? 'docker' : '' }
  })

  // ── GET /admin/configs ────────────────────────────────
  // 返回实际保存的配置 key-value；未设置的返回空字符串，运行时另行使用服务端默认值。
  fastify.get('/admin/configs', auth, async () => {
    const rows = await db.select().from(systemConfigs)
    const map = new Map(rows.map(r => [r.key, r.value]))
    return ALLOWED_KEYS.map(key => ({
      key,
      value: resolveSystemConfigRawValue(map.get(key), key),
    }))
  })

  // ── GET /admin/configs/:key ───────────────────────────
  fastify.get<{ Params: ConfigParams }>(
    '/admin/configs/:key', auth,
    async (req, reply) => {
      const { key } = req.params
      if (!ALLOWED_KEYS.includes(key as ConfigKey)) {
        return reply.code(400).send({ error: 'Invalid config key' })
      }
      const row = (await db.select().from(systemConfigs).where(eq(systemConfigs.key, key)))[0]
      return { key, value: resolveSystemConfigRawValue(row?.value, key) }
    }
  )

  // ── PUT /admin/configs/:key ───────────────────────────
  fastify.put<{ Params: ConfigParams; Body: SetConfigBody }>(
    '/admin/configs/:key', auth,
    async (req, reply) => {
      const { key }   = req.params
      const { value } = req.body ?? {}
      if (!ALLOWED_KEYS.includes(key as ConfigKey)) {
        return reply.code(400).send({ error: 'Invalid config key' })
      }
      if (value === undefined) {
        return reply.code(400).send({ error: 'value required' })
      }
      const errCode = validateConfigValue(key, value)
      if (errCode) {
        const errMsg = errCode === 'STORAGE_INVALID_SUBDIR'
          ? 'Subdirectory must be a relative path, must not start with /, non-empty, and must not contain ..'
          : errCode === 'RUNTIME_SKIP_VERSION_CHECK_AGENTS_INVALID'
          ? 'Value must be a JSON string array of runtime names or a JSON object of runtime name to boolean'
          : errCode === 'TEMPORARY_AGENT_FEISHU_INVALID'
          ? 'Value must be a JSON object with enabled, appId, appSecret, and botName'
          : errCode === 'TEMPORARY_AGENT_FEISHU_REQUIRED'
          ? 'appId and appSecret are required when temporary Feishu bot is enabled'
          : errCode === 'K8S_NUMBER_INVALID'
          ? 'Value must be a positive integer'
          : errCode === 'K8S_DNS1123_INVALID'
          ? 'Value must be a valid Kubernetes DNS-1123 resource name'
          : errCode === 'K8S_RESOURCE_QUANTITY_INVALID'
          ? 'Value must be a valid Kubernetes resource quantity'
          : errCode === 'K8S_IMAGE_PULL_POLICY_INVALID'
          ? 'Value must be Always, IfNotPresent, or Never'
          : errCode === 'K8S_REQUIRED'
          ? 'Value is required'
          : 'Path must be an absolute path starting with /, non-empty, and must not contain ..'
        return reply.code(400).send({ error: errMsg, error_code: errCode })
      }
      await db.insert(systemConfigs)
        .values({ key, value, updated_at: Date.now() })
        .onDuplicateKeyUpdate({ set: { value, updated_at: Date.now() } })

      if (key === TEMPORARY_AGENT_FEISHU_KEY) {
        await feishuAdapter.refreshTemporaryBotEntry()
      }

      // 配置保存成功后，登记受影响 Agent 的自动重启任务
      void requestAffectedAgentRestart([{ type: 'system-config', key }])

      return { ok: true }
    }
  )
}
