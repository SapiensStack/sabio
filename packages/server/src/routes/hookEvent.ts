import type { FastifyInstance } from 'fastify'
import { and, eq, isNull } from 'drizzle-orm'
import { z } from 'zod'
import { users } from '../db/schema.js'
import type { AppCradle } from '../di/types.js'
import type { SendMessageErrorCode } from '../services/message.js'
import type { AuthUser } from '../types.js'

const eventSchema = z.object({
  kind: z.enum(['direct', 'group']),
  to: z.string().trim().min(1),
  content: z.string().trim().min(1),
}).strict()

const errorStatuses: Record<SendMessageErrorCode, number> = {
  MISSING_FIELDS: 400,
  INVALID_KIND: 400,
  USER_NOT_FOUND: 404,
  GROUP_NOT_FOUND: 404,
  NOT_VISIBLE: 403,
  RECIPIENT_OFFLINE: 503,
  NOT_GROUP_MEMBER: 403,
  CHANNEL_UNAVAILABLE: 503,
  ONBOARDING_IN_PROGRESS: 409,
  TEMPORARY_AGENT_GROUP_CONFLICT: 409,
  INVALID_ATTACHMENTS: 400,
  INTERNAL_ERROR: 500,
}

export default async function hookEventRoutes(
  fastify: FastifyInstance,
  options: { dependencies: Pick<AppCradle, 'database' | 'messageService'> },
): Promise<void> {
  const { database, messageService: { sendMessage } } = options.dependencies

  fastify.post('/hook/event', {
    onRequest: async (request, reply) => {
      const token = request.headers['x-api-token']
      if (typeof token !== 'string' || !token.trim()) {
        return reply.code(401).send({ error: 'API_TOKEN_REQUIRED' })
      }
      const [agent] = await database.select({ id: users.id }).from(users).where(and(
        eq(users.api_token, token),
        eq(users.kind, 'agent'),
        isNull(users.deleted_at),
      )).limit(1)
      if (!agent) return reply.code(401).send({ error: 'INVALID_API_TOKEN' })
      request.user = { sub: agent.id, kind: 'agent' } satisfies AuthUser
    },
  }, async (request, reply) => {
    const parsed = eventSchema.safeParse(request.body)
    if (!parsed.success) {
      return reply.code(400).send({ error: 'INVALID_EVENT', message: 'Expected kind, to and non-empty content only.' })
    }
    const result = await sendMessage({
      ...parsed.data,
      fromId: request.user.sub,
      fromKind: 'agent',
    })
    if (!result.ok) {
      return reply.code(errorStatuses[result.error]).send({ error: result.error, message: result.message })
    }
    return reply.code(201).send({ ok: true, msgId: result.msgId })
  })
}
