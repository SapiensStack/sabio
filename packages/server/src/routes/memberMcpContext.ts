import type { FastifyInstance } from 'fastify'
import { and, eq, isNull } from 'drizzle-orm'
import { channelBindings, users } from '../db/schema.js'
import type { AppCradle } from '../di/types.js'

export default async function memberMcpContextRoutes(
  fastify: FastifyInstance,
  options: { dependencies: Pick<AppCradle, 'database' | 'credentials'> },
) {
  const { database, credentials } = options.dependencies
  fastify.get<{ Params: { id: string } }>('/users/:id/mcp-context', {
    onRequest: async (request, reply) => {
      reply.header('Cache-Control', 'no-store')
      const token = request.headers['x-api-token']
      if (typeof token !== 'string' || !token.trim()) {
        return reply.code(401).send({ error: 'API_TOKEN_REQUIRED' })
      }
      try {
        const [caller] = await database.select({ id: users.id }).from(users).where(and(
          eq(users.api_token, token), eq(users.kind, 'agent'), isNull(users.deleted_at),
        )).limit(1)
        if (!caller) return reply.code(401).send({ error: 'INVALID_API_TOKEN' })
        request.user = { sub: caller.id, kind: 'agent' }
      } catch {
        fastify.log.error('Member MCP context authentication query failed')
        return reply.code(500).send({ error: 'MCP_CONTEXT_QUERY_FAILED' })
      }
    },
  }, async (request, reply) => {
    try {
      const [member] = await database.select({
        id: users.id, name: users.name, kind: users.kind, avatar: users.avatar,
      }).from(users).where(and(eq(users.id, request.params.id), isNull(users.deleted_at))).limit(1)
      if (!member || member.kind === 'system') return reply.code(404).send({ error: 'USER_NOT_FOUND' })
      const user = { id: member.id, name: member.name, kind: member.kind }
      if (member.kind === 'agent') {
        return { user, credentials: await credentials.getMcpContext(member), channelBindings: [] }
      }
      const bindings = await database.select({
        channel: channelBindings.channel, externalId: channelBindings.external_id, config: channelBindings.config,
      }).from(channelBindings).where(and(
        eq(channelBindings.owner_type, 'person'), eq(channelBindings.owner_id, member.id),
      ))
      return { user, credentials: {}, channelBindings: bindings }
    } catch {
      fastify.log.error('Member MCP context query failed')
      return reply.code(500).send({ error: 'MCP_CONTEXT_QUERY_FAILED' })
    }
  })
}
