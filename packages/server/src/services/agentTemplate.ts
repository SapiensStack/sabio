/**
 * Agent 模版领域服务。
 */
import { eq, inArray } from 'drizzle-orm'
import type { Db } from '../db/index.js'
import { agentTemplates, agentToolkitFunctions, users } from '../db/schema.js'

/** Agent 模版服务依赖。 */
export interface AgentTemplateServiceDependencies {
  database: Db
}

/** 注册流程需要的默认模版摘要。 */
export interface DefaultAgentTemplate {
  id: string
}

/** 创建 Agent 模版服务。 */
export function createAgentTemplateService(dependencies: AgentTemplateServiceDependencies) {
  const db = dependencies.database

  /** 判断指定模版是否启用了目标工具包。 */
  async function hasToolkitInTemplate(templateId: string | null, toolkitId: string): Promise<boolean> {
    if (!templateId || !toolkitId) return false

    const template = (await db
      .select({ toolkits: agentTemplates.toolkits })
      .from(agentTemplates)
      .where(eq(agentTemplates.id, templateId))
      .limit(1))[0]
    const functionIds = (template?.toolkits ?? []).map(item => item.function_id).filter(Boolean)
    if (functionIds.length === 0) return false

    const rows = await db
      .select({ id: agentToolkitFunctions.id })
      .from(agentToolkitFunctions)
      .where(inArray(agentToolkitFunctions.id, functionIds))
    const selectedIds = new Set(rows.map(row => row.id))
    const target = await db
      .select({ id: agentToolkitFunctions.id })
      .from(agentToolkitFunctions)
      .where(eq(agentToolkitFunctions.toolkit_id, toolkitId))
    return target.some(row => selectedIds.has(row.id))
  }

  /** 判断引导选择的模板或 Agent 当前模板是否启用了目标工具包。 */
  async function hasToolkitForAgent(
    agentId: string,
    toolkitId: string,
    preferredTemplateId?: string | null,
  ): Promise<boolean> {
    let templateId = preferredTemplateId?.trim() || null
    if (!templateId) {
      const user = (await db.select({ template_id: users.template_id })
        .from(users)
        .where(eq(users.id, agentId))
        .limit(1))[0]
      templateId = user?.template_id ?? null
    }
    return hasToolkitInTemplate(templateId, toolkitId)
  }

  /** 获取当前默认模版及其自动集成信息。 */
  async function getDefaultAgentTemplate(): Promise<DefaultAgentTemplate | null> {
    const row = (await db
      .select({ id: agentTemplates.id })
      .from(agentTemplates)
      .where(eq(agentTemplates.isDefault, true))
      .limit(1))[0]
    if (!row) return null
    return { id: row.id }
  }

  /**
   * 获取当前全局默认 Agent 模版 ID；未配置默认模版时返回 null。
   */
  async function getDefaultAgentTemplateId(): Promise<string | null> {
    const row = (await db
      .select({ id: agentTemplates.id })
      .from(agentTemplates)
      .where(eq(agentTemplates.isDefault, true))
      .limit(1))[0]
    return row?.id ?? null
  }

  return {
    hasToolkitInTemplate,
    hasToolkitForAgent,
    getDefaultAgentTemplate,
    getDefaultAgentTemplateId,
  }
}

/** Agent 模版服务公开 API。 */
export type AgentTemplateService = ReturnType<typeof createAgentTemplateService>
