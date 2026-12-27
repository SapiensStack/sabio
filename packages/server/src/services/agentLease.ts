/**
 * 临时 Agent 租约服务。
 *
 * REST API 和 MCP temporary-agent 工具共用这里的业务逻辑，避免创建/查询规则分叉。
 */
import { nanoid } from 'nanoid'
import { and, asc, eq, inArray } from 'drizzle-orm'
import type { Db } from '../db/index.js'
import { lockUserMembershipGroups, refreshGroupMemberVersions } from '../db/repositories/groupRepository.js'
import { agentLeases, agentTemplates, temporaryAgentGroups, systemConfigs, userConfigs, users } from '../db/schema.js'
import type { AgentLeaseRow } from '../db/schema.js'
import { getContainerService } from '../container/ContainerService.js'
import { resolveTemporaryAgentModel } from '../config/temporaryAgentModels.js'
import { AGENT_KEYS, PASEO_KEYS } from '../configKeys.js'

const TEMPORARY_AGENT_RUNTIME = 'agno' as const

export type LeaseStatus = 'creating' | 'ready' | 'error' | 'released'

export type CreateAgentLeaseInput = {
  name?: string
  templateId?: string
  purpose?: string | null
  createdByAgentId: string
}

export type ListAgentLeasesInput = {
  workflowInstanceId?: string
  createdByAgentId?: string
  status?: LeaseStatus
  viewerUserId: string
  viewerKind: string
}

export type AgentLeaseResponse = {
  leaseId: string
  userId: string
  agentId: string
  name?: string
  runtime?: string
  modelId?: string
  status: LeaseStatus
  workflowInstanceId: string | null
  createdByAgentId: string
  purpose: string | null
  createdAt: number
  readyAt: number | null
  releasedAt: number | null
  releaseReason: string | null
  error: string | null
}

export type TemporaryAgentTemplateResponse = {
  templateId: string
  name: string
  description: string | null
  toolkits: { function_id: string }[]
  skills: string[]
  createdBy: string | null
  createdAt: number
  updatedAt: number
}

export class AgentLeaseServiceError extends Error {
  constructor(
    message: string,
    public readonly statusCode: number,
    public readonly errorCode: string,
    public readonly extra: Record<string, unknown> = {},
  ) {
    super(message)
    this.name = 'AgentLeaseServiceError'
  }
}

/** 临时 Agent 租约服务依赖。 */
export interface AgentLeaseServiceDependencies {
  database: Db
}

/** 创建临时 Agent 租约服务。 */
export function createAgentLeaseService(dependencies: AgentLeaseServiceDependencies) {
  const db = dependencies.database

  /**
   * 创建一个临时 agent 租约。
   *
   * 创建者可以是 agno 或 paseo；临时成员固定使用 agno，并继承创建者的组织、语言和适用的 LLM 凭据。
   */
  async function createAgentLease(input: CreateAgentLeaseInput): Promise<AgentLeaseResponse> {
    const name = input.name?.trim() ?? ''
    const templateId = input.templateId?.trim() ?? ''
    const purpose = input.purpose?.trim() || null
    if (!name) throw leaseError(400, 'AGENT_LEASE_NAME_REQUIRED', 'name is required')
    if (!templateId) throw leaseError(400, 'AGENT_LEASE_TEMPLATE_REQUIRED', 'templateId is required')
    const creator = await requireLeaseCreator(input.createdByAgentId)

    // 先校验 template 存在，再创建账号，避免产生没有可用 persona/toolkits/skills 来源的孤儿 users。
    const template = (await db
      .select({ id: agentTemplates.id })
      .from(agentTemplates)
      .where(eq(agentTemplates.id, templateId))
      .limit(1))[0]
    if (!template) throw leaseError(400, 'AGENT_LEASE_TEMPLATE_NOT_FOUND', 'template not found')

    const selectedModel = await getCreatorModel(creator)

    const now = Date.now()
    const userId = `agent_tmp_${nanoid(10)}`
    const leaseId = `lease_${nanoid(16)}`
    const token = nanoid(32)
    const targetRuntimeVersion = creator.runtime === TEMPORARY_AGENT_RUNTIME ? creator.runtime_version : null
    // spec_json 是创建请求快照，后续排查“这个临时成员为何被创建、带了哪些能力”只依赖 lease 审计记录。
    const spec = {
      name,
      templateId,
      modelId: selectedModel.modelId,
      modelProvider: selectedModel.provider,
      purpose,
      inherited: {
        creatorRuntime: creator.runtime,
        targetRuntime: TEMPORARY_AGENT_RUNTIME,
        targetRuntimeVersion,
        companyId: creator.company_id,
        lang: creator.lang,
        configKeys: ['agent.env.override'],
      },
    }

    // 账号和租约必须一起落库：WFE 只认识 userId，Server 通过 lease 追踪这个 userId 的临时生命周期。
    await db.transaction(async (tx) => {
      // users 记录让临时成员对 WFE 和消息系统表现为普通 agent；临时身份只由 agent_leases 判定。
      await tx.insert(users).values({
        id: userId,
        name,
        kind: 'agent',
        api_token: token,
        runtime: TEMPORARY_AGENT_RUNTIME,
        // 跨运行时时由新启动的 Agno 登记真实版本；同运行时保持现有版本继承逻辑。
        runtime_version: targetRuntimeVersion,
        launch_mode: 'container',
        template_id: templateId,
        company_id: creator.company_id,
        lang: creator.lang,
        created_at: now,
      })
      await tx.insert(userConfigs).values({
        user_id: userId,
        key: 'agent.env.override',
        value: JSON.stringify(selectedModel.overrides),
        updated_at: now,
      })
      // lease 记录是生命周期、审计和回收的唯一入口；不要用 user_configs 额外标记临时身份。
      await tx.insert(agentLeases).values({
        lease_id: leaseId,
        user_id: userId,
        created_by_agent_id: input.createdByAgentId,
        purpose,
        spec_json: JSON.stringify(spec),
        created_at: now,
      })
    })

    // 创建接口始终同步尝试启动运行时：成功才 ready，失败写 error 并返回错误，避免调用方拿到不可绑定的 lease。
    const svc = getContainerService()
    if (!svc) {
      await markLeaseError(leaseId, 'container runtime is not available')
      throw leaseError(503, 'CONTAINER_RUNTIME_UNAVAILABLE', 'Container runtime is not available on this server', { leaseId, userId })
    }

    try {
      // runtime 启动成功才标记 ready；WFE 启动绑定会拒绝 ready_at 为空的 lease。
      await svc.start(userId, TEMPORARY_AGENT_RUNTIME)
      const readyAt = Date.now()
      await db.update(agentLeases)
        .set({ ready_at: readyAt, error: null })
        .where(eq(agentLeases.lease_id, leaseId))
      return toLeaseResponse({
        lease_id: leaseId,
        user_id: userId,
        created_by_agent_id: input.createdByAgentId,
        workflow_instance_id: null,
        purpose,
        spec_json: JSON.stringify(spec),
        created_at: now,
        ready_at: readyAt,
        released_at: null,
        release_reason: null,
        error: null,
      }, { name, runtime: TEMPORARY_AGENT_RUNTIME })
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      // 账号和 lease 保留用于审计；error 状态阻止 WFE 绑定这个临时成员。
      await markLeaseError(leaseId, message)
      throw leaseError(500, 'AGENT_LEASE_RUNTIME_START_FAILED', message, { leaseId, userId })
    }
  }

  /**
   * 查询单个租约并检查读取权限。
   */
  async function getAgentLease(leaseId: string, viewerUserId: string, viewerKind: string): Promise<AgentLeaseResponse | null> {
    const row = await getLeaseWithUser(leaseId)
    if (!row) return null
    if (!canReadLease(viewerUserId, viewerKind, row)) {
      throw leaseError(403, 'AGENT_LEASE_FORBIDDEN', 'forbidden')
    }
    return toLeaseResponse(row)
  }

  /**
   * 按条件列出租约，并基于调用者过滤可见范围。
   */
  async function listAgentLeases(input: ListAgentLeasesInput): Promise<AgentLeaseResponse[]> {
    const filters = []
    if (input.workflowInstanceId) filters.push(eq(agentLeases.workflow_instance_id, input.workflowInstanceId))
    if (input.createdByAgentId) filters.push(eq(agentLeases.created_by_agent_id, input.createdByAgentId))
    const where = filters.length > 0 ? and(...filters) : undefined

    const rows = await db
      .select({
        lease_id: agentLeases.lease_id,
        user_id: agentLeases.user_id,
        created_by_agent_id: agentLeases.created_by_agent_id,
        workflow_instance_id: agentLeases.workflow_instance_id,
        purpose: agentLeases.purpose,
        spec_json: agentLeases.spec_json,
        created_at: agentLeases.created_at,
        ready_at: agentLeases.ready_at,
        released_at: agentLeases.released_at,
        release_reason: agentLeases.release_reason,
        error: agentLeases.error,
        name: users.name,
        runtime: users.runtime,
      })
      .from(agentLeases)
      .leftJoin(users, eq(users.id, agentLeases.user_id))
      .where(where)

    return rows
      .filter(row => canReadLease(input.viewerUserId, input.viewerKind, row))
      .map(row => toLeaseResponse(row))
      .filter(row => !input.status || row.status === input.status)
  }

  /**
   * 列出当前可用于创建临时 agno agent 的模版。
   *
   * 现阶段 agent_templates 没有 runtime/临时可用范围字段；临时 agent MVP 统一继承创建者 agno runtime，
   * 因此返回所有现有模版，供主控 agent 避免编造 templateId。
   */
  async function listTemporaryAgentTemplates(): Promise<TemporaryAgentTemplateResponse[]> {
    const rows = await db
      .select({
        id: agentTemplates.id,
        name: agentTemplates.name,
        description: agentTemplates.description,
        toolkits: agentTemplates.toolkits,
        skills: agentTemplates.skills,
        created_by: agentTemplates.created_by,
        created_at: agentTemplates.created_at,
        updated_at: agentTemplates.updated_at,
      })
      .from(agentTemplates)
      .orderBy(asc(agentTemplates.created_at))

    return rows.map(row => ({
      templateId: row.id,
      name: row.name,
      description: row.description,
      toolkits: row.toolkits ?? [],
      skills: row.skills ?? [],
      createdBy: row.created_by,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    }))
  }

  async function listTemporaryAgentModels(userId: string) {
    const { modelId, provider } = await getCreatorModel(await requireLeaseCreator(userId))
    return [{ modelId, provider }]
  }

  /**
   * 由创建者释放自己创建且尚未绑定 workflow 的临时 agent。
   *
   * 该能力只用于规划取消、创建后未启动工作流等孤儿租约清理；已绑定 workflow 的租约只能由 WFE 终态或管理员释放。
   */
  async function releaseOwnUnboundAgentLease(
    leaseId: string,
    requesterAgentId: string,
    reason = 'creator_cancelled',
  ): Promise<{ leaseId: string; userId: string; ok: boolean; error?: string; releasedAt?: number }> {
    const normalizedLeaseId = leaseId.trim()
    const normalizedReason = reason.trim() || 'creator_cancelled'
    if (!normalizedLeaseId) throw leaseError(400, 'AGENT_LEASE_ID_REQUIRED', 'leaseId is required')

    const row = (await db.select().from(agentLeases).where(eq(agentLeases.lease_id, normalizedLeaseId)).limit(1))[0]
    if (!row) throw leaseError(404, 'AGENT_LEASE_NOT_FOUND', 'lease not found')
    if (row.created_by_agent_id !== requesterAgentId) {
      throw leaseError(403, 'AGENT_LEASE_FORBIDDEN', 'only the lease creator can release this temporary agent')
    }
    if (row.workflow_instance_id) {
      throw leaseError(409, 'AGENT_LEASE_BOUND_TO_WORKFLOW', 'bound workflow leases can only be released by WFE or admin', {
        workflowInstanceId: row.workflow_instance_id,
      })
    }

    return releaseAgentLeaseByRow(row, normalizedReason)
  }

  /**
   * 批量查询 lease 行。
   */
  async function getAgentLeaseRows(leaseIds: string[]): Promise<AgentLeaseRow[]> {
    if (leaseIds.length === 0) return []
    return db.select().from(agentLeases).where(inArray(agentLeases.lease_id, leaseIds))
  }

  /**
   * 释放单个临时 agent lease。
   *
   * 操作是幂等的：已释放租约直接返回成功；释放失败会保留 released_at 为空并写入 error。
   */
  async function releaseAgentLeaseByRow(row: AgentLeaseRow, reason: string): Promise<{ leaseId: string; userId: string; ok: boolean; error?: string; releasedAt?: number }> {
    if (row.released_at != null) {
      return { leaseId: row.lease_id, userId: row.user_id, ok: true, releasedAt: row.released_at }
    }

    const svc = getContainerService()
    try {
      // 释放顺序先停运行时，再禁 token/软删账号并清理临时成员路由；历史消息仍通过 userId 可追溯。
      if (svc) {
        await svc.stop(row.user_id)
        await svc.deleteRuntimeResources(row.user_id)
      }
      const now = Date.now()
      // 释放会软删除 Agent；同步更新关联群版本，让运行时及时失效成员缓存。
      await db.transaction(async (tx) => {
        const affectedGroups = await lockUserMembershipGroups(tx, row.user_id)
        await tx.delete(temporaryAgentGroups)
          .where(eq(temporaryAgentGroups.temporary_agent_id, row.user_id))
        await tx.update(users)
          .set({
            api_token: null,
            template_id: null,
            runtime: null,
            runtime_version: null,
            deleted_at: now,
          })
          .where(eq(users.id, row.user_id))
        await tx.update(agentLeases)
          .set({ released_at: now, release_reason: reason, error: null })
          .where(eq(agentLeases.lease_id, row.lease_id))
        await refreshGroupMemberVersions(tx, affectedGroups)
      }, { isolationLevel: 'read committed' })
      return { leaseId: row.lease_id, userId: row.user_id, ok: true, releasedAt: now }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      await markLeaseError(row.lease_id, message)
      return { leaseId: row.lease_id, userId: row.user_id, ok: false, error: message }
    }
  }

  /**
   * 根据租约字段派生业务状态。
   *
   * 状态不落独立列，避免 ready/error/released 三类生命周期字段出现双写不一致。
   */
  function deriveStatus(row: Pick<AgentLeaseRow, 'released_at' | 'error' | 'ready_at'>): LeaseStatus {
    if (row.released_at != null) return 'released'
    if (row.error != null) return 'error'
    if (row.ready_at != null) return 'ready'
    return 'creating'
  }

  /**
   * 将数据库行转换为对外 API 响应。
   *
   * agentId 与 userId 保持同值，兼容调用方以 agent 语义消费临时成员。
   */
  function toLeaseResponse(row: AgentLeaseRow & { name?: string | null; runtime?: string | null }, fallback?: { name?: string; runtime?: string }): AgentLeaseResponse {
    const spec = parseLeaseSpec(row.spec_json)
    return {
      leaseId: row.lease_id,
      userId: row.user_id,
      agentId: row.user_id,
      name: fallback?.name ?? row.name ?? undefined,
      runtime: fallback?.runtime ?? row.runtime ?? undefined,
      modelId: spec?.modelId,
      status: deriveStatus(row),
      workflowInstanceId: row.workflow_instance_id,
      createdByAgentId: row.created_by_agent_id,
      purpose: row.purpose,
      createdAt: row.created_at,
      readyAt: row.ready_at,
      releasedAt: row.released_at,
      releaseReason: row.release_reason,
      error: row.error,
    }
  }

  /** 从租约审计快照中读取可公开返回的创建参数。 */
  function parseLeaseSpec(raw: string | null): { modelId?: string } | null {
    if (!raw) return null
    try {
      const value = JSON.parse(raw) as unknown
      if (!value || typeof value !== 'object' || Array.isArray(value)) return null
      const modelId = 'modelId' in value && typeof value.modelId === 'string' ? value.modelId : undefined
      return { modelId }
    } catch {
      return null
    }
  }

  /**
   * 查询单条 lease 并带出 users 上的展示字段。
   *
   * 查询接口使用该函数，避免调用方再根据 userId 额外查 agent 名称和 runtime。
   */
  async function getLeaseWithUser(leaseId: string) {
    return (await db
      .select({
        lease_id: agentLeases.lease_id,
        user_id: agentLeases.user_id,
        created_by_agent_id: agentLeases.created_by_agent_id,
        workflow_instance_id: agentLeases.workflow_instance_id,
        purpose: agentLeases.purpose,
        spec_json: agentLeases.spec_json,
        created_at: agentLeases.created_at,
        ready_at: agentLeases.ready_at,
        released_at: agentLeases.released_at,
        release_reason: agentLeases.release_reason,
        error: agentLeases.error,
        name: users.name,
        runtime: users.runtime,
      })
      .from(agentLeases)
      .leftJoin(users, eq(users.id, agentLeases.user_id))
      .where(eq(agentLeases.lease_id, leaseId))
      .limit(1))[0]
  }

  /**
   * 查询创建临时成员所需的创建者基础属性。
   *
   * 临时成员继承这些字段，避免主控 agent 在请求体里伪造 runtime/company/lang/image 相关参数。
   */
  async function requireLeaseCreator(userId: string) {
    const creator = (await db
      .select({
        id: users.id,
        runtime: users.runtime,
        launch_mode: users.launch_mode,
        runtime_version: users.runtime_version,
        company_id: users.company_id,
        lang: users.lang,
        deleted_at: users.deleted_at,
      })
      .from(users)
      .where(eq(users.id, userId))
      .limit(1))[0]
    if (!creator || creator.deleted_at != null) throw leaseError(403, 'AGENT_LEASE_CREATOR_NOT_FOUND', 'creator agent not found')
    const runtime = creator.runtime
    if (runtime !== 'agno' && runtime !== 'paseo') {
      throw leaseError(403, 'AGENT_LEASE_CREATOR_RUNTIME_UNSUPPORTED', 'temporary agents can only be created by agno or paseo agents')
    }
    return { ...creator, runtime } as const
  }

  async function getCreatorModel(creator: Awaited<ReturnType<typeof requireLeaseCreator>>) {
    const [member] = await db.select({ value: userConfigs.value }).from(userConfigs)
      .where(and(eq(userConfigs.user_id, creator.id), eq(userConfigs.key, 'agent.env.override')))
    const envKey = creator.runtime === 'agno' ? AGENT_KEYS.env : PASEO_KEYS.env
    const [config] = creator.launch_mode === 'container'
      ? await db.select({ value: systemConfigs.value }).from(systemConfigs).where(eq(systemConfigs.key, envKey))
      : []
    const model = resolveTemporaryAgentModel(creator.runtime, parseEnvOverride(member?.value), JSON.parse(config?.value ?? '[]'))
    if ('error' in model) throw leaseError(400, 'AGENT_LEASE_MODEL_UNAVAILABLE', model.error)
    return model
  }

  function parseEnvOverride(raw: string | null | undefined): Record<string, string> {
    if (!raw) return {}
    try {
      const value = JSON.parse(raw) as unknown
      if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('invalid override')
      return Object.fromEntries(
        Object.entries(value).filter((entry): entry is [string, string] => typeof entry[1] === 'string'),
      )
    } catch {
      throw leaseError(400, 'AGENT_LEASE_INVALID_CONFIG', 'Invalid creator agent.env.override')
    }
  }

  /**
   * 判断当前认证主体是否可以读取 lease。
   *
   * MVP 阶段 agent 只能读自己创建的租约；person 保持管理后台可见能力。
   */
  function canReadLease(userId: string, kind: string, row: Pick<AgentLeaseRow, 'created_by_agent_id'>): boolean {
    if (kind === 'person') return true
    return row.created_by_agent_id === userId
  }

  /**
   * 记录租约最近一次生命周期错误。
   *
   * error 非空时状态派生为 error，便于管理员定位创建或释放失败的租约。
   */
  async function markLeaseError(leaseId: string, error: string): Promise<void> {
    await db.update(agentLeases).set({ error }).where(eq(agentLeases.lease_id, leaseId))
  }

  /**
   * 构造带 HTTP 语义的服务错误。
   */
  function leaseError(statusCode: number, errorCode: string, message: string, extra: Record<string, unknown> = {}): AgentLeaseServiceError {
    return new AgentLeaseServiceError(message, statusCode, errorCode, extra)
  }

  return {
    createAgentLease,
    getAgentLease,
    listAgentLeases,
    listTemporaryAgentTemplates,
    listTemporaryAgentModels,
    releaseOwnUnboundAgentLease,
    getAgentLeaseRows,
    releaseAgentLeaseByRow,
  }
}

/** 临时 Agent 租约服务公开 API。 */
export type AgentLeaseService = ReturnType<typeof createAgentLeaseService>
