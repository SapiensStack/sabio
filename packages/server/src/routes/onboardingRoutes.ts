/**
 * Agent OnBoarding 引导流程 — REST API
 */
import type { FastifyInstance, FastifyRequest } from 'fastify'
import { OnboardingCreateError } from '../services/onboarding/index.js'
import type { OnboardingSession } from '../services/onboarding/types.js'
import type { AppCradle } from '../di/container.js'

/** 注册 Agent OnBoarding 引导流程相关的 REST 路由（查询状态、手动触发、跳过）。 */
export default async function onboardingRoutes(
  fastify: FastifyInstance,
  options: { dependencies: Pick<AppCradle, 'onboarding'> },
): Promise<void> {
  const { createOnboarding, getOnboardingStatus, listOnboardingSessions, resetOnboardingSession, skipOnboarding } = options.dependencies.onboarding
  // 查询引导状态。用普通 authenticate,允许 admin 或者普通 person 访问:
  // - admin: 后台管理场景直接放行
  // - person: web 聊天窗口需要拉引导 session 才能渲染交互卡片,普通登录 token
  //   不带 admin scope。为避免任意 person 窥探他人 session,已锁定 person_id 时
  //   仅允许该 person 或 admin 读取。
  fastify.get<{ Params: { id: string } }>(
    '/agents/:id/onboarding',
    { onRequest: [fastify.authenticate] },
    async (req: FastifyRequest<{ Params: { id: string } }>, reply) => {
      const session = await getOnboardingStatus(req.params.id)
      if (!session) {
        return reply.code(404).send({ error: 'No active onboarding session' })
      }
      const payload = req.user as { sub: string; kind: string }
      if (payload.kind !== 'admin' && session.person_id && session.person_id !== payload.sub) {
        return reply.code(403).send({ error: 'Onboarding session is locked to another person' })
      }
      return reply.send({
        id: session.id,
        step: session.step,
        status: session.status,
        person_id: session.person_id,
        state: session.state,
      })
    },
  )

  // 手动触发引导（用于已注册 agent 补充配置）
  fastify.post<{ Params: { id: string } }>(
    '/agents/:id/onboarding/start',
    { onRequest: [fastify.authenticateAdminOrUser] },
    async (req, reply) => {
      try {
        const sessionId = await createOnboarding(req.params.id)
        return reply.code(201).send({ sessionId })
      } catch (error) {
        if (error instanceof OnboardingCreateError) {
          return reply.code(error.statusCode).send({ error: error.message, error_code: error.errorCode })
        }
        throw error
      }
    },
  )

  // 跳过引导
  fastify.post<{ Params: { id: string } }>(
    '/agents/:id/onboarding/skip',
    { onRequest: [fastify.authenticateAdminOrUser] },
    async (req, reply) => {
      await skipOnboarding(req.params.id)
      return reply.send({ ok: true })
    },
  )

  // 管理后台分页查看全部引导会话，仅 admin 可访问。
  fastify.get<{ Querystring: { page?: string; pageSize?: string; status?: string } }>(
    '/admin/diagnostics/onboarding-sessions',
    { onRequest: [fastify.authenticateAdmin] },
    async (req) => {
      const page = Math.max(1, parseInt(req.query.page ?? '1') || 1)
      const pageSize = Math.min(100, Math.max(1, parseInt(req.query.pageSize ?? '20') || 20))
      const allowedStatuses = new Set<OnboardingSession['status']>(['pending', 'active', 'completed', 'skipped'])
      const requestedStatus = req.query.status?.trim() as OnboardingSession['status'] | undefined
      const status = requestedStatus && allowedStatuses.has(requestedStatus) ? requestedStatus : undefined
      const result = await listOnboardingSessions({ page, pageSize, status })
      return { ...result, page, pageSize }
    },
  )

  // 管理后台将指定记录恢复为初始引导状态，仅 admin 可操作。
  fastify.post<{ Params: { id: string } }>(
    '/admin/diagnostics/onboarding-sessions/:id/reset',
    { onRequest: [fastify.authenticateAdmin] },
    async (req, reply) => {
      const reset = await resetOnboardingSession(req.params.id)
      if (!reset) return reply.code(404).send({ error: 'Onboarding session not found' })
      return reply.send({ ok: true })
    },
  )
}
