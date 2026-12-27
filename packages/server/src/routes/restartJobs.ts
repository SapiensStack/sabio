/**
 * Agent 重启任务管理接口（admin JWT 认证）
 *
 * GET  /admin/restart-jobs          — 查询重启任务列表
 * DELETE /admin/restart-jobs/history — 清理已结束的历史任务
 * POST /admin/restart-jobs/:id/cancel — 取消活动状态的任务
 * POST /admin/restart-jobs/:id/retry  — 重试失败的任务
 */
import type { FastifyInstance } from 'fastify'
import { eq, and, inArray, desc, count as drizzleCount } from 'drizzle-orm'
import db from '../db/index.js'
import { agentRestartJobs } from '../db/schema.js'

interface RestartJobsQuery {
  status?: string
  agent_id?: string
  page?: string
  pageSize?: string
  limit?: string
}

const VALID_STATUSES = new Set(['pending', 'waiting_busy', 'executing', 'succeeded', 'failed', 'cancelled', 'skipped'])

/** 可被取消的活动状态 */
const CANCELLABLE_STATUSES = ['pending', 'waiting_busy', 'executing']
/** 可安全清理的终态任务状态。 */
const HISTORY_STATUSES = ['succeeded', 'failed', 'cancelled', 'skipped']

export default async function restartJobRoutes(fastify: FastifyInstance): Promise<void> {
  const auth = { onRequest: [fastify.authenticateAdmin] }

  // GET /admin/restart-jobs
  fastify.get<{ Querystring: RestartJobsQuery }>(
    '/admin/restart-jobs',
    auth,
    async (req) => {
      const { status, agent_id, page: pageStr, pageSize: pageSizeStr, limit: limitStr } = req.query
      const conditions = []

      if (status) {
        const statuses = status.split(',').map(s => s.trim()).filter(s => VALID_STATUSES.has(s))
        if (statuses.length > 0) {
          conditions.push(inArray(agentRestartJobs.status, statuses))
        }
      }

      if (agent_id) {
        conditions.push(eq(agentRestartJobs.agent_id, agent_id))
      }

      const page = Math.max(parseInt(pageStr || '1', 10) || 1, 1)
      // 保留 limit 兼容旧调用方；新分页查询统一使用 pageSize。
      const pageSize = Math.min(Math.max(parseInt(pageSizeStr || limitStr || '50', 10) || 50, 1), 200)
      const where = conditions.length > 0 ? and(...conditions) : undefined

      const [{ total }] = await db
        .select({ total: drizzleCount() })
        .from(agentRestartJobs)
        .where(where)

      const rows = await db
        .select()
        .from(agentRestartJobs)
        .where(where)
        .orderBy(desc(agentRestartJobs.updated_at))
        .limit(pageSize)
        .offset((page - 1) * pageSize)

      return { items: rows, total, page, pageSize }
    }
  )

  // DELETE /admin/restart-jobs/history — 清理所有终态历史，不影响待执行和执行中的任务
  fastify.delete(
    '/admin/restart-jobs/history',
    auth,
    async () => {
      const result = await db.delete(agentRestartJobs)
        .where(inArray(agentRestartJobs.status, HISTORY_STATUSES))

      return { ok: true, deletedCount: result[0].affectedRows }
    },
  )

  // POST /admin/restart-jobs/:id/cancel — 取消 pending/waiting_busy/executing 状态的任务
  fastify.post<{ Params: { id: string } }>(
    '/admin/restart-jobs/:id/cancel',
    auth,
    async (req, reply) => {
      const { id } = req.params
      const now = Date.now()

      const result = await db.update(agentRestartJobs)
        .set({ status: 'cancelled', active_agent_id: null, updated_at: now })
        .where(and(
          eq(agentRestartJobs.id, id),
          inArray(agentRestartJobs.status, CANCELLABLE_STATUSES),
        ))

      if (result[0].affectedRows === 0) {
        // 检查任务是否存在
        const [job] = await db.select({ id: agentRestartJobs.id, status: agentRestartJobs.status })
          .from(agentRestartJobs).where(eq(agentRestartJobs.id, id))
        if (!job) return reply.code(404).send({ error: 'Restart job not found' })
        return reply.code(400).send({ error: `Cannot cancel job in status: ${job.status}` })
      }

      return { ok: true }
    }
  )

  // POST /admin/restart-jobs/:id/retry — 重试 failed 状态的任务
  fastify.post<{ Params: { id: string } }>(
    '/admin/restart-jobs/:id/retry',
    auth,
    async (req, reply) => {
      const { id } = req.params
      const now = Date.now()

      // 查询任务详情
      const [job] = await db.select()
        .from(agentRestartJobs)
        .where(eq(agentRestartJobs.id, id))
      if (!job) return reply.code(404).send({ error: 'Restart job not found' })
      if (job.status !== 'failed') {
        return reply.code(400).send({ error: `Cannot retry job in status: ${job.status}, only failed jobs can be retried` })
      }

      // 重置为 pending 状态，恢复 active_agent_id 以便协调器领取
      await db.update(agentRestartJobs)
        .set({
          status: 'pending',
          active_agent_id: job.agent_id,
          next_run_at: now,
          last_error: null,
          updated_at: now,
        })
        .where(eq(agentRestartJobs.id, id))

      return { ok: true }
    }
  )
}
