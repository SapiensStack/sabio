/**
 * 影响成员计算服务
 *
 * 根据配置变更描述，计算需要重启的 Agent ID 和重启类型（service / container）。
 * 业务路由只需要描述"变了什么"，本模块负责反查"谁需要重启"。
 */
import { eq, and, isNull, inArray } from 'drizzle-orm'
import type { Db } from '../db/index.js'
import { users, userConfigs, agentTemplates, agentSkills, agentToolkitFunctions, mcpToolReports } from '../db/schema.js'
import {
  AGENT_KEYS, PASEO_KEYS, STORAGE_KEYS, WORKSPACE_KEYS,
  WFE_KEYS, K8S_KEYS, SYSTEM_KEYS,
} from '../configKeys.js'
import { getVisibleUserIds } from '../utils/orgVisibility.js'
import {
  getManagedContainerRuntime,
  listManagedContainerRuntimeIds,
  listRuntimesByManagedContainerRuntime,
} from '../config/agent.js'
import type { EnqueueResult } from './AgentRestartCoordinator.js'
/** Agent 重启影响分析服务依赖。 */
export interface AgentRestartImpactServiceDependencies {
  database: Db
  agentRestartCoordinator: Pick<import('./AgentRestartCoordinator.js').AgentRestartCoordinatorService, 'enqueue'>
}

// ── 变更描述类型 ──────────────────────────────────────────────────────────────

export type AgentConfigChange =
  | { type: 'system-config'; key: string }
  | { type: 'template'; templateId: string }
  | { type: 'member'; userId: string; changedFields: string[] }
  | { type: 'skill'; skillIds: string[] }
  | { type: 'toolkit'; toolkitIds: string[] }
  | { type: 'mcp-server'; serverId: string }
  | { type: 'organization'; deptId: string; companyId: string }

export interface RestartTarget {
  agentId: string
  restartType: 'service' | 'container'
}

// ── 内部常量：需要容器重启的系统配置 key ──────────────────────────────────────

const CONTAINER_RESTART_KEYS_AGNO = new Set<string>([
  AGENT_KEYS.image,
  AGENT_KEYS.env,
])

const CONTAINER_RESTART_KEYS_PASEO = new Set<string>([
  PASEO_KEYS.image,
  PASEO_KEYS.env,
])

const CONTAINER_RESTART_KEYS_ALL = new Set<string>([
  STORAGE_KEYS.basePath,
  WORKSPACE_KEYS.basePath,
  WFE_KEYS.tasksDir,
  // K8s 相关
  K8S_KEYS.agentNamespace,
  K8S_KEYS.imagePullSecret,
  K8S_KEYS.storagePvc,
  K8S_KEYS.tasksPvc,
  K8S_KEYS.workspacePvc,
  K8S_KEYS.workspaceMountPath,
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
])

// 成员编辑中需要 service 重启的字段
const SERVICE_RESTART_MEMBER_FIELDS = new Set([
  'name', 'template_id', 'persona', 'rules_override',
  'lang', 'initial_memory', 'toolkit_configs', 'visibility_mode',
])

// 成员编辑中影响其他 Agent 可见上下文的字段
const VISIBLE_CONTEXT_MEMBER_FIELDS = new Set(['name', 'visibility_mode'])

// ── 公共接口 ──────────────────────────────────────────────────────────────────

export function createAgentRestartImpactService(dependencies: AgentRestartImpactServiceDependencies) {
  const db = dependencies.database

  /**
   * 根据变更列表，计算需要重启的 Agent 集合。
   * 结果按 agent_id 去重，同一 Agent 的 container 和 service 需求归并为 container。
   */
  async function computeAffectedAgents(changes: AgentConfigChange[]): Promise<RestartTarget[]> {
    // 以 agent_id 为 key 收集最终重启类型
    const targetMap = new Map<string, 'service' | 'container'>()

    const mergeTarget = (agentId: string, type: 'service' | 'container') => {
      const existing = targetMap.get(agentId)
      if (existing === 'container') return
      targetMap.set(agentId, type)
    }

    for (const change of changes) {
      switch (change.type) {
        case 'system-config':
          await handleSystemConfigChange(change.key, mergeTarget)
          break
        case 'template':
          await handleTemplateChange(change.templateId, mergeTarget)
          break
        case 'member':
          await handleMemberChange(change.userId, change.changedFields, mergeTarget)
          break
        case 'skill':
          await handleSkillChange(change.skillIds, mergeTarget)
          break
        case 'toolkit':
          await handleToolkitChange(change.toolkitIds, mergeTarget)
          break
        case 'mcp-server':
          await handleMcpServerChange(change.serverId, mergeTarget)
          break
        case 'organization':
          await handleOrganizationChange(change.companyId, mergeTarget)
          break
      }
    }

    return Array.from(targetMap, ([agentId, restartType]) => ({ agentId, restartType }))
  }

  // ── 内部处理函数 ──────────────────────────────────────────────────────────────

  const MANAGED_RUNTIME_IDS = listManagedContainerRuntimeIds()
  const AGNO_PROFILE_RUNTIME_IDS = listRuntimesByManagedContainerRuntime('agno')
  const PASEO_PROFILE_RUNTIME_IDS = listRuntimesByManagedContainerRuntime('paseo')

  /** 查询所有由 Sabio 托管运行环境的有效 Agent 成员。 */
  async function queryActiveAgents(extraConditions?: any[]) {
    const conditions = [
      eq(users.kind, 'agent'),
      isNull(users.deleted_at),
      inArray(users.runtime, MANAGED_RUNTIME_IDS),
      ...(extraConditions ?? []),
    ]
    return db
      .select({ id: users.id, launch_mode: users.launch_mode, runtime: users.runtime, template_id: users.template_id })
      .from(users)
      .where(and(...conditions))
  }

  async function handleSystemConfigChange(
    key: string,
    mergeTarget: (agentId: string, type: 'service' | 'container') => void,
  ) {
    // Agno 容器配置变更
    if (CONTAINER_RESTART_KEYS_AGNO.has(key)) {
      const agents = await queryActiveAgents([
        eq(users.launch_mode, 'container'),
        inArray(users.runtime, AGNO_PROFILE_RUNTIME_IDS),
      ])
      for (const a of agents) mergeTarget(a.id, 'container')
      return
    }

    // Paseo 容器配置变更
    if (CONTAINER_RESTART_KEYS_PASEO.has(key)) {
      const agents = await queryActiveAgents([
        eq(users.launch_mode, 'container'),
        inArray(users.runtime, PASEO_PROFILE_RUNTIME_IDS),
      ])
      for (const a of agents) mergeTarget(a.id, 'container')
      return
    }

    // 所有容器模式 Agent 的通用容器配置变更
    if (CONTAINER_RESTART_KEYS_ALL.has(key)) {
      const agents = await queryActiveAgents([eq(users.launch_mode, 'container')])
      for (const a of agents) mergeTarget(a.id, 'container')
      return
    }

    // rules.default → 所有有效 Agent 的 service 重启
    if (key === SYSTEM_KEYS.rules) {
      const agents = await queryActiveAgents()
      for (const a of agents) mergeTarget(a.id, 'service')
      return
    }

    // persona.default → 未配置成员人设且模版未配置 persona 的 Agent
    if (key === SYSTEM_KEYS.persona) {
      await handleDefaultPersonaChange(mergeTarget)
      return
    }

    // storage.dir.skills → 绑定了至少一个启用技能的 Agent
    if (key === STORAGE_KEYS.skills) {
      await handleSkillsStorageChange(mergeTarget)
      return
    }
  }

  /** persona.default 变更：只影响"回退到默认人设"的 Agent */
  async function handleDefaultPersonaChange(
    mergeTarget: (agentId: string, type: 'service' | 'container') => void,
  ) {
    const agents = await queryActiveAgents()
    if (agents.length === 0) return

    // 查询有 persona 覆盖的 agent id
    const agentIds = agents.map(a => a.id)
    const personaCfgs = await db
      .select({ user_id: userConfigs.user_id })
      .from(userConfigs)
      .where(and(inArray(userConfigs.user_id, agentIds), eq(userConfigs.key, 'persona')))
    const hasPersonaOverride = new Set(personaCfgs.map(r => r.user_id))

    // 查询模版有 persona 的模版 id
    const templateIds = [...new Set(agents.filter(a => a.template_id).map(a => a.template_id!))]
    const templatesWithPersona = new Set<string>()
    if (templateIds.length > 0) {
      const tpls = await db
        .select({ id: agentTemplates.id, persona: agentTemplates.persona })
        .from(agentTemplates)
        .where(inArray(agentTemplates.id, templateIds))
      for (const t of tpls) {
        if (t.persona) templatesWithPersona.add(t.id)
      }
    }

    for (const a of agents) {
      // 有成员级 persona → 不受影响
      if (hasPersonaOverride.has(a.id)) continue
      // 模版有 persona → 不受影响
      if (a.template_id && templatesWithPersona.has(a.template_id)) continue
      mergeTarget(a.id, 'service')
    }
  }

  /** storage.dir.skills 变更：影响绑定了启用技能的 Agent */
  async function handleSkillsStorageChange(
    mergeTarget: (agentId: string, type: 'service' | 'container') => void,
  ) {
    // 查询所有启用技能的 id
    const enabledSkills = await db
      .select({ id: agentSkills.id })
      .from(agentSkills)
      .where(eq(agentSkills.enabled, 1))
    if (enabledSkills.length === 0) return
    const enabledSkillIds = new Set(enabledSkills.map(s => s.id))

    // 查找绑定了启用技能的模版
    const allTemplates = await db
      .select({ id: agentTemplates.id, skills: agentTemplates.skills })
      .from(agentTemplates)
    const affectedTemplateIds = new Set<string>()
    for (const t of allTemplates) {
      const skills = (t.skills ?? []) as string[]
      if (skills.some(sid => enabledSkillIds.has(sid))) {
        affectedTemplateIds.add(t.id)
      }
    }
    if (affectedTemplateIds.size === 0) return

    // 查找绑定这些模版的有效 Agent
    const agents = await queryActiveAgents([inArray(users.template_id, [...affectedTemplateIds])])
    for (const a of agents) mergeTarget(a.id, 'service')
  }

  async function handleTemplateChange(
    templateId: string,
    mergeTarget: (agentId: string, type: 'service' | 'container') => void,
  ) {
    const agents = await queryActiveAgents([eq(users.template_id, templateId)])
    for (const a of agents) mergeTarget(a.id, 'service')
  }

  async function handleMemberChange(
    userId: string,
    changedFields: string[],
    mergeTarget: (agentId: string, type: 'service' | 'container') => void,
  ) {
    // 查询该成员的基本信息
    const [user] = await db
      .select({ id: users.id, kind: users.kind, launch_mode: users.launch_mode, runtime: users.runtime, company_id: users.company_id, deleted_at: users.deleted_at })
      .from(users)
      .where(eq(users.id, userId))
    if (!user || user.kind !== 'agent' || user.deleted_at) return
    // 未声明容器托管能力的运行时不纳入重启管理。
    if (!getManagedContainerRuntime(user.runtime)) return

    // agent_env_override 变更 + 容器模式 → 容器重启
    if (changedFields.includes('agent_env_override') && user.launch_mode === 'container') {
      mergeTarget(userId, 'container')
    }

    // 其他服务级字段 → service 重启
    const hasServiceFields = changedFields.some(f => SERVICE_RESTART_MEMBER_FIELDS.has(f))
    if (hasServiceFields) {
      mergeTarget(userId, 'service')
    }

    // 影响其他 Agent 可见上下文的字段 → 当前 Agent + 可见到该成员的 Agent
    const hasVisibleContextFields = changedFields.some(f => VISIBLE_CONTEXT_MEMBER_FIELDS.has(f))
    if (hasVisibleContextFields) {
      mergeTarget(userId, 'service')

      // 可见性模式切换可能同时移除旧的公司可见关系，需覆盖公司内全部 Agent。
      if (changedFields.includes('visibility_mode') && user.company_id) {
        const companyAgents = await queryActiveAgents([eq(users.company_id, user.company_id)])
        for (const agent of companyAgents) mergeTarget(agent.id, 'service')
      }

      // 查找所有可见到该成员的有效 Agent
      const allAgents = await queryActiveAgents()
      for (const agent of allAgents) {
        if (agent.id === userId) continue
        try {
          const visibleIds = await getVisibleUserIds(agent.id)
          if (visibleIds.has(userId)) {
            mergeTarget(agent.id, 'service')
          }
        } catch {
          // 可见性计算失败不阻塞，跳过该 Agent
        }
      }
    }
  }

  /** 技能变更：查找绑定了变更技能的模版 → 反查使用该模版的 Agent */
  async function handleSkillChange(
    skillIds: string[],
    mergeTarget: (agentId: string, type: 'service' | 'container') => void,
  ) {
    if (skillIds.length === 0) return
    const skillIdSet = new Set(skillIds)

    // 查找所有模版，检查 skills JSON 数组是否包含任一变更 skillId
    const allTemplates = await db
      .select({ id: agentTemplates.id, skills: agentTemplates.skills })
      .from(agentTemplates)
    const affectedTemplateIds: string[] = []
    for (const t of allTemplates) {
      const skills = (t.skills ?? []) as string[]
      if (skills.some(sid => skillIdSet.has(sid))) {
        affectedTemplateIds.push(t.id)
      }
    }
    if (affectedTemplateIds.length === 0) return

    const agents = await queryActiveAgents([inArray(users.template_id, affectedTemplateIds)])
    for (const a of agents) mergeTarget(a.id, 'service')
  }

  /** 工具变更：toolkit → function → 模版 toolkits JSON → Agent */
  async function handleToolkitChange(
    toolkitIds: string[],
    mergeTarget: (agentId: string, type: 'service' | 'container') => void,
  ) {
    if (toolkitIds.length === 0) return

    // 查该 toolkit 下的所有 function_id
    const fns = await db
      .select({ id: agentToolkitFunctions.id })
      .from(agentToolkitFunctions)
      .where(inArray(agentToolkitFunctions.toolkit_id, toolkitIds))
    if (fns.length === 0) return
    const fnIdSet = new Set(fns.map(f => f.id))

    // 查找模版的 toolkits JSON 中包含这些 function_id 的模版
    const allTemplates = await db
      .select({ id: agentTemplates.id, toolkits: agentTemplates.toolkits })
      .from(agentTemplates)
    const affectedTemplateIds: string[] = []
    for (const t of allTemplates) {
      const toolkits = (t.toolkits ?? []) as { function_id: string }[]
      if (toolkits.some(tk => fnIdSet.has(tk.function_id))) {
        affectedTemplateIds.push(t.id)
      }
    }
    if (affectedTemplateIds.length === 0) return

    const agents = await queryActiveAgents([inArray(users.template_id, affectedTemplateIds)])
    for (const a of agents) mergeTarget(a.id, 'service')
  }

  /** MCP Server 变更：server → toolkit（通过 mcp_tool_reports）→ 复用 handleToolkitChange */
  async function handleMcpServerChange(
    serverId: string,
    mergeTarget: (agentId: string, type: 'service' | 'container') => void,
  ) {
    // 查该 server 关联的所有 toolkit_id
    const reports = await db
      .select({ toolkit_id: mcpToolReports.toolkit_id })
      .from(mcpToolReports)
      .where(eq(mcpToolReports.server_id, serverId))
    const toolkitIds = [...new Set(reports.map(r => r.toolkit_id))]
    if (toolkitIds.length === 0) return

    await handleToolkitChange(toolkitIds, mergeTarget)
  }

  /** 组织架构变更：保守方案，重启该公司下所有有效 Agent */
  async function handleOrganizationChange(
    companyId: string,
    mergeTarget: (agentId: string, type: 'service' | 'container') => void,
  ) {
    const agents = await queryActiveAgents([eq(users.company_id, companyId)])
    for (const a of agents) mergeTarget(a.id, 'service')
  }

  // ── 统一后置调用入口 ──────────────────────────────────────────────────────────

  /**
   * 业务变更成功后的统一调用入口。
   * 计算受影响 Agent 并入队重启任务。调用方不需要关心 busy/idle 判断。
   * 失败时只记录日志，不抛出异常，不影响业务变更结果。
   */
  async function requestAffectedAgentRestart(changes: AgentConfigChange[]): Promise<EnqueueResult | null> {
    try {
      const targets = await computeAffectedAgents(changes)
      if (targets.length === 0) return null

      const reason = {
        changes: changes.map(c => {
          switch (c.type) {
            case 'system-config': return { type: c.type, key: c.key }
            case 'template': return { type: c.type, templateId: c.templateId }
            case 'member': return { type: c.type, userId: c.userId, changedFields: c.changedFields }
            case 'skill': return { type: c.type, skillIds: c.skillIds }
            case 'toolkit': return { type: c.type, toolkitIds: c.toolkitIds }
            case 'mcp-server': return { type: c.type, serverId: c.serverId }
            case 'organization': return { type: c.type, deptId: c.deptId, companyId: c.companyId }
          }
        }),
        ts: Date.now(),
      }
      return await dependencies.agentRestartCoordinator.enqueue(targets, reason)
    } catch (err) {
      console.error('[agentRestartImpact] requestAffectedAgentRestart failed:', err)
      return null
    }
  }

  return {
    computeAffectedAgents,
    requestAffectedAgentRestart,
  }
}

/** Agent 重启影响分析服务类型。 */
export type AgentRestartImpactService = ReturnType<typeof createAgentRestartImpactService>
