/**
 * 临时 Agent 租约接口。
 *
 * 临时成员在 WFE 中仍然表现为普通 users.id；是否临时只由 agent_leases.user_id 判断。
 */
import type { FastifyInstance, FastifyReply } from 'fastify'
import { and, eq, inArray, isNull } from 'drizzle-orm'
import db from '../db/index.js'
import { agentLeases, users } from '../db/schema.js'
import { AgentLeaseServiceError, type LeaseStatus } from '../services/agentLease.js'
import type { AppCradle } from '../di/container.js'


interface CreateLeaseBody {
  /** 临时 agent 显示名称；必填，会写入 users.name。 */
  name?: string
  /** 绑定的 Agent 模版 ID；必填，用于决定 persona/toolkits/skills 等运行时配置来源。 */
  templateId?: string
  /** 创建目的；可选，写入 agent_leases.purpose 供审计和排查。 */
  purpose?: string | null
}

interface BindWorkflowBody {
  leaseIds?: string[]
  workflowInstanceId?: string
  workflowCreatedBy?: string
  ownerUserIds?: string[]
}

interface ReleaseByWorkflowBody {
  workflowInstanceId?: string
  reason?: string
}

interface AdminReleaseLeasesBody {
  leaseIds?: string[]
  reason?: string
}

/**
 * 注册临时 Agent 租约相关 REST API。
 *
 * 这里集中处理租约的创建、查询、WFE 绑定和回收，避免 WFE 或主控 agent 直接操作 users/token/container。
 */
export default async function agentLeaseRoutes(
  fastify: FastifyInstance,
  options: { dependencies: Pick<AppCradle, 'agentLease'> },
): Promise<void> {
  const {
    createAgentLease,
    getAgentLease,
    getAgentLeaseRows,
    listAgentLeases,
    listTemporaryAgentModels,
    releaseAgentLeaseByRow,
  } = options.dependencies.agentLease

  /** 管理员批量释放 lease，并将领域结果转换为 HTTP 响应。 */
  async function releaseLeases(leaseIds: string[], reason: string, reply: FastifyReply) {
    const rows = await getAgentLeaseRows(leaseIds)
    const found = new Set(rows.map(row => row.lease_id))
    const missing = leaseIds.filter(leaseId => !found.has(leaseId))
    if (missing.length > 0) {
      return apiError(reply, 404, 'AGENT_LEASE_NOT_FOUND', `leases not found: ${missing.join(', ')}`, { leaseIds: missing })
    }

    const results = []
    for (const row of rows) results.push(await releaseAgentLeaseByRow(row, reason))

    return reply.code(results.every(result => result.ok) ? 200 : 500).send({
      ok: results.every(result => result.ok),
      leaseIds,
      results,
    })
  }
  /**
   * POST /api/agent-leases
   *
   * 主控 agent 创建一个临时 agent 租约。接口会同时创建 users 账号和 agent_leases 记录，
   * 临时成员固定使用 agno，继承创建者的 company/lang；同运行时完整继承成员环境覆盖，
   * Paseo 创建者映射其模型配置和对应的成员级 API Key，
   * 返回的 userId 可直接写入 WFE workflow owner。
   */
  fastify.post<{ Body: CreateLeaseBody }>(
    '/agent-leases',
    { onRequest: [fastify.authenticate] },
    async (req, reply) => {
      // 临时成员只能由 agent 申请；person/admin 走管理员释放等治理接口，不参与自动编排。
      if (req.user.kind !== 'agent') return apiError(reply, 403, 'AGENT_ONLY', 'agent only')

      const body = req.body ?? {}
      try {
        const result = await createAgentLease({
          name: body.name,
          templateId: body.templateId,
          purpose: body.purpose,
          createdByAgentId: req.user.sub,
        })
        return reply.code(201).send(result)
      } catch (err) {
        if (err instanceof AgentLeaseServiceError) return sendServiceError(reply, err)
        throw err
      }
    }
  )

  /** GET /api/agent-leases/models：返回当前创建者可继承的模型。 */
  fastify.get(
    '/agent-leases/models',
    { onRequest: [fastify.authenticate] },
    async (req, reply) => {
      if (req.user.kind !== 'agent') return apiError(reply, 403, 'AGENT_ONLY', 'agent only')
      try {
        return await listTemporaryAgentModels(req.user.sub)
      } catch (err) {
        if (err instanceof AgentLeaseServiceError) return sendServiceError(reply, err)
        throw err
      }
    },
  )

  /**
   * GET /api/agent-leases/:leaseId
   *
   * 查询单个租约的派生状态和对应 agent 展示信息。agent 只能查询自己创建的租约，
   * person 管理入口可查询所有租约。
   */
  fastify.get<{ Params: { leaseId: string } }>(
    '/agent-leases/:leaseId',
    { onRequest: [fastify.authenticate] },
    async (req, reply) => {
      try {
        const row = await getAgentLease(req.params.leaseId, req.user.sub, req.user.kind)
        if (!row) return apiError(reply, 404, 'AGENT_LEASE_NOT_FOUND', 'lease not found')
        return row
      } catch (err) {
        if (err instanceof AgentLeaseServiceError) return sendServiceError(reply, err)
        throw err
      }
    }
  )

  /**
   * GET /api/agent-leases
   *
   * 按 workflowInstanceId、createdByAgentId、status 列出租约。status 是由 ready_at/error/released_at
   * 派生出的运行态，不是数据库独立字段。
   */
  fastify.get<{ Querystring: { workflowInstanceId?: string; createdByAgentId?: string; status?: LeaseStatus } }>(
    '/agent-leases',
    { onRequest: [fastify.authenticate] },
    async (req) => {
      return listAgentLeases({
        workflowInstanceId: req.query.workflowInstanceId,
        createdByAgentId: req.query.createdByAgentId,
        status: req.query.status,
        viewerUserId: req.user.sub,
        viewerKind: req.user.kind,
      })
    }
  )

  /**
   * POST /api/agent-leases/bind-workflow
   *
   * WFE 启动阶段的内部绑定接口。调用成功前 WFE 不应派发任何节点；任一 lease 不存在、
   * 未 ready、已释放、已绑定其他实例或未被 workflow owner 使用时，整个启动应失败。
   */
  fastify.post<{ Body: BindWorkflowBody }>(
    '/agent-leases/bind-workflow',
    { onRequest: [fastify.authenticate] },
    async (req, reply) => {
      const leaseIds = uniqueStrings(req.body?.leaseIds)
      const workflowInstanceId = req.body?.workflowInstanceId?.trim()
      const workflowCreatedBy = req.body?.workflowCreatedBy?.trim()
      const ownerUserIds = new Set(uniqueStrings(req.body?.ownerUserIds))

      if (leaseIds.length === 0) return apiError(reply, 400, 'AGENT_LEASE_IDS_REQUIRED', 'leaseIds must be a non-empty array')
      if (!workflowInstanceId) return apiError(reply, 400, 'WORKFLOW_INSTANCE_ID_REQUIRED', 'workflowInstanceId is required')
      if (!workflowCreatedBy) return apiError(reply, 400, 'WORKFLOW_CREATED_BY_REQUIRED', 'workflowCreatedBy is required')

      const requester = await getRequester(req.user.sub)
      const requesterIsWfe = requester?.runtime === 'wfe'
      if (!requesterIsWfe && req.user.sub !== workflowCreatedBy) {
        return apiError(reply, 403, 'AGENT_LEASE_BIND_FORBIDDEN', 'only WFE or workflow creator can bind leases')
      }

      // 绑定是 WFE 启动的调度闸门：所有 lease 必须存在、ready、未释放，且 owner 与 workflow 定义一致。
      const rows = await db.select().from(agentLeases).where(inArray(agentLeases.lease_id, leaseIds))
      const found = new Set(rows.map(r => r.lease_id))
      const missing = leaseIds.filter(id => !found.has(id))
      if (missing.length > 0) return apiError(reply, 404, 'AGENT_LEASE_NOT_FOUND', `leases not found: ${missing.join(', ')}`, { leaseIds: missing })

      for (const row of rows) {
        if (!requesterIsWfe && row.created_by_agent_id !== workflowCreatedBy) {
          return apiError(reply, 403, 'AGENT_LEASE_CREATOR_MISMATCH', `lease ${row.lease_id} was not created by workflow creator`, { leaseId: row.lease_id })
        }
        if (row.released_at != null) return apiError(reply, 400, 'AGENT_LEASE_RELEASED', `lease ${row.lease_id} is released`, { leaseId: row.lease_id })
        if (row.error != null) return apiError(reply, 400, 'AGENT_LEASE_ERROR', `lease ${row.lease_id} is in error state: ${row.error}`, { leaseId: row.lease_id })
        if (row.ready_at == null) return apiError(reply, 400, 'AGENT_LEASE_NOT_READY', `lease ${row.lease_id} is not ready`, { leaseId: row.lease_id })
        if (row.workflow_instance_id && row.workflow_instance_id !== workflowInstanceId) {
          return apiError(reply, 409, 'AGENT_LEASE_ALREADY_BOUND', `lease ${row.lease_id} is already bound to ${row.workflow_instance_id}`, {
            leaseId: row.lease_id,
            workflowInstanceId: row.workflow_instance_id,
          })
        }
        if (ownerUserIds.size > 0 && !ownerUserIds.has(row.user_id)) {
          return apiError(reply, 400, 'AGENT_LEASE_OWNER_MISMATCH', `lease ${row.lease_id} user ${row.user_id} is not used as workflow owner`, {
            leaseId: row.lease_id,
            userId: row.user_id,
          })
        }
      }

      await db.update(agentLeases)
        .set({ workflow_instance_id: workflowInstanceId })
        .where(and(
          inArray(agentLeases.lease_id, leaseIds),
          isNull(agentLeases.workflow_instance_id),
          isNull(agentLeases.released_at),
        ))

      return { ok: true, workflowInstanceId, leaseIds }
    }
  )

  /**
   * POST /api/admin/agent-leases/release
   *
   * 管理员批量释放临时 agent。用于清理孤儿租约、异常残留租约或人工介入场景；
   * 单个 lease 的释放操作幂等，已释放租约再次释放仍返回成功。
   */
  fastify.post<{ Body: AdminReleaseLeasesBody }>(
    '/admin/agent-leases/release',
    { onRequest: [fastify.authenticateAdminOrUser] },
    async (req, reply) => {
      const leaseIds = uniqueStrings(req.body?.leaseIds)
      if (leaseIds.length === 0) return apiError(reply, 400, 'AGENT_LEASE_IDS_REQUIRED', 'leaseIds must be a non-empty array')
      return releaseLeases(leaseIds, req.body?.reason || 'admin_cleanup', reply)
    }
  )

  /**
   * POST /api/agent-leases/release-by-workflow
   *
   * WFE 在 workflow completed/failed/terminated 后调用，释放绑定到该 instance 的所有临时 agent。
   * 单个租约释放失败会写入 error 并体现在 results 中，调用方负责记录和通知。
   */
  fastify.post<{ Body: ReleaseByWorkflowBody }>(
    '/agent-leases/release-by-workflow',
    { onRequest: [fastify.authenticate] },
    async (req, reply) => {
      const workflowInstanceId = req.body?.workflowInstanceId?.trim()
      const reason = req.body?.reason?.trim() || 'workflow_completed'
      if (!workflowInstanceId) return apiError(reply, 400, 'WORKFLOW_INSTANCE_ID_REQUIRED', 'workflowInstanceId is required')

      const requester = await getRequester(req.user.sub)
      if (requester?.runtime !== 'wfe') return apiError(reply, 403, 'WFE_ONLY', 'wfe only')

      const rows = await db.select().from(agentLeases).where(eq(agentLeases.workflow_instance_id, workflowInstanceId))
      const results = []
      for (const row of rows) {
        results.push(await releaseAgentLeaseByRow(row, reason))
      }
      return { ok: results.every(r => r.ok), workflowInstanceId, results }
    }
  )
}

/**
 * 查询当前认证主体对应的用户信息。
 *
 * WFE 内部接口用 runtime=wfe 判断调用者是否是工作流引擎。
 */
async function getRequester(userId: string) {
  return (await db
    .select({ id: users.id, runtime: users.runtime, kind: users.kind })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1))[0]
}

/**
 * 将未知输入规整为去重后的非空字符串数组。
 *
 * 用于 leaseIds/ownerUserIds 这类来自外部请求的列表字段。
 */
function uniqueStrings(values: unknown): string[] {
  if (!Array.isArray(values)) return []
  return [...new Set(values.filter((v): v is string => typeof v === 'string').map(v => v.trim()).filter(Boolean))]
}

/**
 * 发送统一的 REST API 错误响应。
 *
 * 新增接口保留项目通用的 error 文案字段，同时提供稳定 error_code 便于前端和调用方分支处理。
 */
function apiError(
  reply: FastifyReply,
  statusCode: number,
  errorCode: string,
  error: string,
  extra: Record<string, unknown> = {},
) {
  return reply.code(statusCode).send({ error, error_code: errorCode, ...extra })
}

/**
 * 将 agentLease service 的错误映射为 REST API 错误响应。
 */
function sendServiceError(reply: FastifyReply, err: AgentLeaseServiceError) {
  return apiError(reply, err.statusCode, err.errorCode, err.message, err.extra)
}
