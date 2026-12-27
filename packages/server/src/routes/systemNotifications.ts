/**
 * 系统通知下发接口
 *
 * 当前仅允许 runtime=wfe 的内部 agent token 调用，用于向指定成员发送 Sabio 系统广播通知。
 */
import type { FastifyInstance, FastifyReply } from 'fastify'
import { eq } from 'drizzle-orm'
import db from '../db/index.js'
import { users } from '../db/schema.js'
import type { AppCradle } from '../di/container.js'

interface SystemNotificationBody {
  toUserId?: string
  inGroupId?: string
  content?: string
}

function apiError(reply: FastifyReply, status: number, error: string, message: string) {
  return reply.code(status).send({ error, message })
}

async function isWfeRequester(userId: string): Promise<boolean> {
  const row = (await db.select({ runtime: users.runtime }).from(users).where(eq(users.id, userId)).limit(1))[0]
  return row?.runtime === 'wfe'
}

export default async function systemNotificationRoutes(
  fastify: FastifyInstance,
  options: { dependencies: Pick<AppCradle, 'systemNotification'> },
): Promise<void> {
  const { sendSystemNotification, sendSystemGroupNotification } = options.dependencies.systemNotification
  fastify.post<{ Body: SystemNotificationBody }>(
    '/system-notifications',
    { onRequest: [fastify.authenticate] },
    async (req, reply) => {
      if (req.user.kind !== 'agent' || !await isWfeRequester(req.user.sub)) {
        return apiError(reply, 403, 'WFE_ONLY', 'wfe only')
      }

      const toUserId = req.body?.toUserId?.trim()
      const inGroupId = req.body?.inGroupId?.trim()
      const content = req.body?.content?.trim()
      if (!toUserId) return apiError(reply, 400, 'TO_USER_ID_REQUIRED', 'toUserId is required')
      if (!content) return apiError(reply, 400, 'CONTENT_REQUIRED', 'content is required')

      // inGroupId 存在时走群组通知路径：在群里发消息并 @mention toUserId
      const result = inGroupId
        ? await sendSystemGroupNotification({ inGroupId, toUserId, content })
        : await sendSystemNotification({ toUserId, content })
      if (!result.ok) {
        const status = (result.error === 'USER_NOT_FOUND' || result.error === 'GROUP_NOT_FOUND') ? 404 : 400
        return apiError(reply, status, result.error, result.message)
      }
      return reply.code(201).send({
        ok:          true,
        broadcastId: result.broadcastId,
        sent:        result.sent,
        ids:         result.ids,
      })
    },
  )
}
