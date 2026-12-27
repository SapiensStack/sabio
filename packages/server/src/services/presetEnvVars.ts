/**
 * 预设系统变量服务
 *
 * 定义四个预设变量 key，提供运行时取值逻辑和注入工具函数。
 * 凡需要动态注入预设变量的地方（MCP、AgentRuntime 等）统一从此模块调用。
 *
 * 预设变量说明：
 *   AGENT_ID     — 调用方 agent 的 id
 *   AGENT_NAME   — 调用方 agent 的 name
 *   AGENT_TOKEN  — 调用方 agent 的 api_token
 *   ADMIN_TOKEN  — 管理后台 JWT token（来自请求 Authorization header）
 */
import { and, eq } from 'drizzle-orm'
import type { Db } from '../db/index.js'
import { userConfigs, users } from '../db/schema.js'

// ── 预设变量定义 ──────────────────────────────────────────

const PRESET_VAR_KEYS = ['AGENT_ID', 'AGENT_NAME', 'AGENT_TOKEN', 'ADMIN_TOKEN'] as const
type PresetVarKey = typeof PRESET_VAR_KEYS[number]

export type PresetVarContext = Record<string, string | undefined>

/** 根据 agentId 异步解析扩展预设变量。 */
export type AgentPresetResolver = (agentId: string) => Promise<string | undefined>

export interface EnvVarItem {
  key: string
  value: string
  secret: boolean
  /** 动态注入的预设变量 key，空字符串或 undefined 表示不注入 */
  dynamic?: string
}

/** 预设环境变量服务依赖。 */
interface PresetEnvVarsServiceDependencies {
  database: Db
}

/** 创建预设环境变量服务。 */
export function createPresetEnvVarsService(dependencies: PresetEnvVarsServiceDependencies) {
  const db = dependencies.database
  const agentPresetResolvers = new Map<string, AgentPresetResolver>()

  /** 注册 Agent 预设变量；未提供 resolver 时默认从 user_configs 同名 key 取值。 */
  function registerAgentPreset(key: string, resolver?: AgentPresetResolver): void {
    if (!/^[A-Z][A-Z0-9_.]*$/.test(key)) {
      throw new Error(`invalid agent preset key: ${key}`)
    }
    if ((PRESET_VAR_KEYS as readonly string[]).includes(key)) {
      throw new Error(`cannot override built-in preset key: ${key}`)
    }
    if (agentPresetResolvers.has(key)) {
      throw new Error(`agent preset key already registered: ${key}`)
    }

    const userConfigKey = key.toLowerCase()
    const registeredResolver = resolver ?? (async (agentId: string): Promise<string | undefined> => {
      const rows = await db
        .select({ value: userConfigs.value })
        .from(userConfigs)
        .where(and(eq(userConfigs.user_id, agentId), eq(userConfigs.key, userConfigKey)))
        .limit(1)
      return rows[0]?.value
    })
    agentPresetResolvers.set(key, registeredResolver)
  }

  /** 判断输入值是否为系统支持的预设变量 key。 */
  function isPresetVarKey(value: unknown): value is string {
    return typeof value === 'string'
      && ((PRESET_VAR_KEYS as readonly string[]).includes(value) || agentPresetResolvers.has(value))
  }

  /** 返回当前已注册的全部预设变量 key，供管理端动态渲染配置项。 */
  function listPresetKeys(): string[] {
    return [...PRESET_VAR_KEYS, ...agentPresetResolvers.keys()]
  }

  /**
   * 根据 agentId 从数据库解析 AGENT_* 系列预设变量。
   * agentId 为空（如 admin 调用）时，AGENT_* 系列返回空对象。
   */
  async function resolveAgentPresets(agentId: string | null | undefined): Promise<PresetVarContext> {
    if (!agentId) return {}

    const rows = await db
      .select({ id: users.id, name: users.name, api_token: users.api_token })
      .from(users)
      .where(eq(users.id, agentId))
      .limit(1)

    const user = rows[0]
    if (!user) return {}

    const context: PresetVarContext = {
      AGENT_ID:    user.id,
      AGENT_NAME:  user.name,
      AGENT_TOKEN: user.api_token ?? undefined,
    }

    for (const [key, resolver] of agentPresetResolvers) {
      const value = await resolver(agentId)
      if (value != null) context[key] = value
    }

    return context
  }

  /**
   * 从 HTTP Authorization header 提取 ADMIN_TOKEN。
   * 保留完整的 "Bearer xxx" 格式，方便直接作为 authorization header 值使用。
   */
  function resolveAdminToken(authHeader: string | undefined): string | undefined {
    if (!authHeader?.startsWith('Bearer ')) return undefined
    return authHeader.trim() || undefined
  }

  /** 构建包含 Agent 信息和管理员令牌的完整预设变量上下文。 */
  async function buildPresetContext(
    agentId: string | null | undefined,
    authHeader: string | undefined,
  ): Promise<PresetVarContext> {
    const agentPresets = await resolveAgentPresets(agentId)
    const adminToken = resolveAdminToken(authHeader)
    return {
      ...agentPresets,
      ...(adminToken ? { ADMIN_TOKEN: adminToken } : {}),
    }
  }

  /**
   * 解析 env_vars 列表，将动态变量替换为实际值，返回 key→value map。
   * 有 dynamic 但 context 中无对应值时，该条目跳过（不注入）。
   */
  function resolveEnvVars(
    envVars: EnvVarItem[] | null | undefined,
    context: PresetVarContext,
  ): Record<string, string> {
    const result: Record<string, string> = {}
    if (!envVars?.length) return result

    for (const item of envVars) {
      if (!item.key.trim()) continue
      if (item.dynamic) {
        if (!isPresetVarKey(item.dynamic)) continue
        const value = context[item.dynamic]
        if (value != null) result[item.key] = value
      } else if (item.value) {
        result[item.key] = item.value
      }
    }
    return result
  }

  return {
    registerAgentPreset,
    isPresetVarKey,
    listPresetKeys,
    resolveAgentPresets,
    buildPresetContext,
    resolveEnvVars,
  }
}

/** 预设环境变量服务公开 API。 */
export type PresetEnvVarsService = ReturnType<typeof createPresetEnvVarsService>
