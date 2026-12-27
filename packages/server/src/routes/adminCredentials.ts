/** 管理端 Agent 第三方凭据统一查询及开户接口。 */
import type { FastifyInstance, FastifyReply } from 'fastify'
import { eq } from 'drizzle-orm'
import { userConfigs, users } from '../db/schema.js'
import type { AppCradle } from '../di/types.js'
import type { AdminViewer } from '../types.js'
import { canViewerAccessUserToken } from '../utils/companyVisibility.js'
import { CredentialError } from '../plugin/core/credentials.js'

/** 注册核心凭据入口，插件不自行处理目标用户鉴权或管理端 URL。 */
export default async function adminCredentialRoutes(
  fastify: FastifyInstance,
  options: { dependencies: Pick<AppCradle, 'database' | 'credentials' | 'agentRestartImpact'> },
): Promise<void> {
  const { database, credentials } = options.dependencies

  /** 查询有效 Agent，并沿用管理端凭据访问范围。 */
  async function resolveAgent(id: string, viewer: AdminViewer) {
    const user = (await database
      .select({ id: users.id, name: users.name, kind: users.kind, avatar: users.avatar, company_id: users.company_id, deleted_at: users.deleted_at })
      .from(users)
      .where(eq(users.id, id)))[0]
    if (!user || user.deleted_at !== null) throw new CredentialError('User not found', 404, 'USER_NOT_FOUND')
    if (user.kind !== 'agent') throw new CredentialError('Only agent users can manage credentials', 400, 'AGENT_REQUIRED')
    if (!(await canViewerAccessUserToken(viewer, user))) throw new CredentialError('User is not visible to you', 403, 'USER_NOT_VISIBLE')
    return { id: user.id, name: user.name, avatar: user.avatar }
  }

  /** 仅展示明确声明的业务错误，未知异常不暴露可能包含凭据的原始信息。 */
  function sendError(reply: FastifyReply, error: unknown) {
    if (error instanceof CredentialError) {
      return reply.code(error.statusCode).send({ error: error.message, error_code: error.errorCode })
    }
    fastify.log.error('Credential operation failed')
    return reply.code(500).send({ error: 'Credential operation failed', error_code: 'CREDENTIAL_OPERATION_FAILED' })
  }

  fastify.get<{ Params: { id: string } }>(
    '/admin/users/:id/credentials',
    { onRequest: [fastify.authenticateAdminOrUser] },
    async (request, reply) => {
      reply.header('Cache-Control', 'no-store')
      try {
        const agent = await resolveAgent(request.params.id, request.viewer!)
        const rows = await database.select({ key: userConfigs.key, value: userConfigs.value })
          .from(userConfigs).where(eq(userConfigs.user_id, agent.id))
        return { credentials: await credentials.query(agent, new Map(rows.map(row => [row.key, row.value]))) }
      } catch (error) {
        return sendError(reply, error)
      }
    },
  )

  fastify.post<{ Params: { id: string; providerId: string } }>(
    '/admin/users/:id/credentials/:providerId/provision',
    { onRequest: [fastify.authenticateAdminOrUser] },
    async (request, reply) => {
      reply.header('Cache-Control', 'no-store')
      try {
        const agent = await resolveAgent(request.params.id, request.viewer!)
        await credentials.provision(request.params.providerId, agent)
        await options.dependencies.agentRestartImpact.requestAffectedAgentRestart([
          { type: 'member', userId: agent.id, changedFields: ['initial_memory'] },
        ])
        return { ok: true }
      } catch (error) {
        return sendError(reply, error)
      }
    },
  )

  fastify.patch<{ Params: { id: string; providerId: string }; Body: { injectMemory: boolean } }>(
    '/admin/users/:id/credentials/:providerId',
    {
      onRequest: [fastify.authenticateAdminOrUser],
      schema: { body: { type: 'object', required: ['injectMemory'], additionalProperties: false, properties: { injectMemory: { type: 'boolean' } } } },
    },
    async (request, reply) => {
      reply.header('Cache-Control', 'no-store')
      try {
        const agent = await resolveAgent(request.params.id, request.viewer!)
        if (typeof request.body?.injectMemory !== 'boolean') {
          throw new CredentialError('injectMemory must be a boolean', 400, 'INVALID_MEMORY_SETTING')
        }
        await credentials.setMemoryInjection(request.params.providerId, agent, request.body.injectMemory)
        await options.dependencies.agentRestartImpact.requestAffectedAgentRestart([
          { type: 'member', userId: agent.id, changedFields: ['initial_memory'] },
        ])
        return { ok: true }
      } catch (error) {
        return sendError(reply, error)
      }
    },
  )
}
