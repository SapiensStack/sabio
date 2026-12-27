import { eq } from 'drizzle-orm'
import type { Db } from '../db/index.js'
import { systemConfigs, temporaryAgentGroups } from '../db/schema.js'

/** 固定“临时成员”飞书机器人配置 key。 */
export const TEMPORARY_AGENT_FEISHU_KEY = 'temporary_agent.feishu'

export type TemporaryAgentFeishuConfig = {
  enabled: boolean
  appId: string
  appSecret: string
  botName: string
}

/** 临时 Agent 飞书配置服务依赖。 */
export interface TemporaryAgentFeishuServiceDependencies {
  database: Db
}

/** 解析 system_configs 中保存的临时 Agent 飞书配置。 */
export function parseTemporaryAgentFeishuConfig(value: string | undefined): TemporaryAgentFeishuConfig | null {
  if (!value?.trim()) return null
  try {
    const parsed = JSON.parse(value) as Partial<Record<keyof TemporaryAgentFeishuConfig, unknown>>
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null
    return {
      enabled: typeof parsed.enabled === 'boolean' ? parsed.enabled : parseBoolean(String(parsed.enabled ?? '')),
      appId: typeof parsed.appId === 'string' ? parsed.appId.trim() : '',
      appSecret: typeof parsed.appSecret === 'string' ? parsed.appSecret.trim() : '',
      botName: (typeof parsed.botName === 'string' ? parsed.botName.trim() : '') || '临时成员',
    }
  } catch {
    return null
  }
}

/** 创建临时 Agent 飞书配置服务。 */
export function createTemporaryAgentFeishuService(dependencies: TemporaryAgentFeishuServiceDependencies) {
  const db = dependencies.database

  /**
   * 从 system_configs 读取共享临时成员飞书机器人配置。
   *
   * 这里不走 channel_bindings，因为共享 bot 是系统级能力，不属于任一普通 agent。
   */
  async function getTemporaryAgentFeishuConfig(): Promise<TemporaryAgentFeishuConfig | null> {
    const row = (await db
      .select({ value: systemConfigs.value })
      .from(systemConfigs)
      .where(eq(systemConfigs.key, TEMPORARY_AGENT_FEISHU_KEY))
      .limit(1))[0]
    const config = parseTemporaryAgentFeishuConfig(row?.value)
    if (!config) return null
    if (!config.enabled || !config.appId || !config.appSecret) return null
    return config
  }

  /**
   * 通过 Sabio taskGroupId 解析对应的临时 agent。
   *
   * 出站时用于确认 groupId 是临时 agent 沟通小群；入站时用于 chatId 先映射到 groupId 后继续定位 agent。
   */
  async function resolveTemporaryAgentForGroup(groupId: string): Promise<string | null> {
    const row = (await db
      .select({ temporary_agent_id: temporaryAgentGroups.temporary_agent_id })
      .from(temporaryAgentGroups)
      .where(eq(temporaryAgentGroups.group_id, groupId))
      .limit(1))[0]
    return row?.temporary_agent_id ?? null
  }

  return {
    getTemporaryAgentFeishuConfig,
    parseTemporaryAgentFeishuConfig,
    resolveTemporaryAgentForGroup,
  }
}

/** 临时 Agent 飞书配置服务公开 API。 */
export type TemporaryAgentFeishuService = ReturnType<typeof createTemporaryAgentFeishuService>

/** system_configs 中布尔值允许几种常见写法，方便手工配置。 */
function parseBoolean(value: string | undefined): boolean {
  const normalized = (value ?? '').trim().toLowerCase()
  return normalized === 'true' || normalized === '1' || normalized === 'yes' || normalized === 'on'
}
