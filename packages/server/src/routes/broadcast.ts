/**
 * 系统广播接口
 * - 普通广播：admin 专属
 * - sabio://agent/v1?command=restart：允许管理后台 person 发送给其可见 agent
 *
 * POST /api/admin/broadcast          — 发送广播
 * GET  /api/admin/broadcasts         — 广播历史列表
 * GET  /api/admin/broadcasts/:id/replies — 某次广播的回执详情
 */
import type { FastifyInstance } from 'fastify'
import { eq, desc, and, isNull, inArray } from 'drizzle-orm'
import { findSabioMeta } from '@sanguinius/sabio-client-sdk'
import db from '../db/index.js'
import { users, groups, groupMembers, messages, broadcasts, broadcastRecipients, companies } from '../db/schema.js'
import type { AppCradle } from '../di/container.js'
import { getPersonVisibleMemberUserIds } from '../utils/companyVisibility.js'

interface BroadcastBody {
  target?: string
  content?: string
}

interface BroadcastParams {
  id: string
}

interface BroadcastListQuery {
  page?: string
  pageSize?: string
}

export default async function broadcastRoutes(
  fastify: FastifyInstance,
  options: { dependencies: Pick<AppCradle, 'systemNotification' | 'agentWorkStatus'> },
): Promise<void> {
  const { sendSystemBroadcast } = options.dependencies.systemNotification
  const { agentWorkStatus } = options.dependencies

  // ── POST /admin/broadcast ────────────────────────────────────────────────
  fastify.post<{ Body: BroadcastBody }>(
    '/admin/broadcast',
    { onRequest: [fastify.authenticateAdminOrUser] },
    async (req, reply) => {
      const { target, content } = req.body ?? {}
      const viewer = req.viewer

      if (!target || !content?.trim()) {
        return reply.code(400).send({ error: 'target and content are required' })
      }
      if (!viewer) {
        return reply.code(401).send({ error: 'Unauthorized' })
      }

      const trimmed = content.trim()
      // person 权限只允许发结构化重启控制命令，避免普通正文伪装成控制协议。
      const isRestartCommand = findSabioMeta(trimmed, 'agent', 1)?.fields.command === 'restart'
      if (viewer.kind === 'person' && !isRestartCommand) {
        return reply.code(403).send({ error: 'Permission denied: person can only send restart command' })
      }

      // ── 解析收件人列表 ───────────────────────────────────────────────────
      let recipientIds: string[] = []

      if (target === 'all_agents') {
        const rows = await db.select({ id: users.id }).from(users).where(and(eq(users.kind, 'agent'), isNull(users.deleted_at)))
        recipientIds = rows.map(r => r.id)

      } else if (target.startsWith('group:')) {
        const groupId = target.slice('group:'.length)
        const group = (await db.select({ id: groups.id }).from(groups).where(and(eq(groups.id, groupId), isNull(groups.deleted_at))))[0]
        if (!group) return reply.code(404).send({ error: `Group not found: ${groupId}` })
        const rows = await db.select({ user_id: groupMembers.user_id }).from(groupMembers).where(eq(groupMembers.group_id, groupId))
        recipientIds = rows.map(r => r.user_id)

      } else if (target.startsWith('company:')) {
        const companyId = target.slice('company:'.length)
        const company = (await db.select({ id: companies.id }).from(companies).where(eq(companies.id, companyId)))[0]
        if (!company) return reply.code(404).send({ error: `Company not found: ${companyId}` })
        const rows = await db.select({ id: users.id }).from(users).where(
          and(eq(users.company_id, companyId), eq(users.kind, 'agent'), isNull(users.deleted_at))
        )
        recipientIds = rows.map(r => r.id)

      } else if (target.startsWith('user:')) {
        const userIds = target.slice('user:'.length).split(',').map(s => s.trim()).filter(Boolean)
        if (userIds.length === 0) return reply.code(400).send({ error: 'No user ids provided' })
        const foundUsers = await db.select({ id: users.id, kind: users.kind }).from(users).where(and(inArray(users.id, userIds), isNull(users.deleted_at)))
        const foundMap = Object.fromEntries(foundUsers.map(u => [u.id, u.kind]))
        for (const uid of userIds) {
          if (!foundMap[uid]) return reply.code(404).send({ error: `User not found: ${uid}` })
          if (foundMap[uid] === 'system') return reply.code(400).send({ error: `Cannot send to system account: ${uid}` })
        }
        recipientIds = userIds

      } else {
        return reply.code(400).send({ error: 'Invalid target format. Use: all_agents | group:<id> | company:<id> | user:<id>' })
      }

      if (recipientIds.length === 0) {
        return reply.code(200).send({ broadcastId: null, sent: 0, ids: [] })
      }

      if (viewer.kind === 'person') {
        const visibleIds = new Set(await getPersonVisibleMemberUserIds(viewer.id))
        const recipientRows = await db
          .select({ id: users.id, kind: users.kind })
          .from(users)
          .where(and(inArray(users.id, recipientIds), isNull(users.deleted_at)))

        const recipientMap = new Map(recipientRows.map(u => [u.id, u.kind]))
        for (const uid of recipientIds) {
          if (!visibleIds.has(uid) || recipientMap.get(uid) !== 'agent') {
            return reply.code(403).send({ error: `Permission denied: cannot send restart command to ${uid}` })
          }
        }
      }

      if (isRestartCommand) {
        const busyStatuses = agentWorkStatus.getAgentWorkStatusSnapshot()
        const busyIds = recipientIds.filter(id => busyStatuses[id] === 'busy')
        if (busyIds.length > 0) {
          return reply.code(409).send({ error: 'Cannot restart busy agents', error_code: 'AGENT_BUSY', busyIds })
        }
      }

      const result = await sendSystemBroadcast({
        target,
        recipientIds,
        content: trimmed,
        persistMessage: !isRestartCommand,
      })
      return reply.code(201).send(result)
    }
  )

  // ── GET /admin/broadcasts ────────────────────────────────────────────────
  fastify.get<{ Querystring: BroadcastListQuery }>(
    '/admin/broadcasts',
    { onRequest: [fastify.authenticateAdmin] },
    async (req) => {
      const page     = Math.max(1, parseInt(req.query.page     ?? '1')  || 1)
      const pageSize = Math.min(50, Math.max(1, parseInt(req.query.pageSize ?? '20') || 20))
      const offset   = (page - 1) * pageSize

      const rows = await db
        .select()
        .from(broadcasts)
        .orderBy(desc(broadcasts.created_at))
        .limit(pageSize)
        .offset(offset)

      // 每条广播附带回复进度（已回复数 / 总收件人数）
      const result = await Promise.all(rows.map(async (b) => {
        const recipients = await db
          .select({ user_id: broadcastRecipients.user_id, reply_msg_id: broadcastRecipients.reply_msg_id })
          .from(broadcastRecipients)
          .where(eq(broadcastRecipients.broadcast_id, b.id))
        const total   = recipients.length
        const replied = recipients.filter(r => r.reply_msg_id != null).length
        return { ...b, total, replied }
      }))

      return result
    }
  )

  // ── GET /admin/broadcasts/:id/replies ────────────────────────────────────
  fastify.get<{ Params: BroadcastParams }>(
    '/admin/broadcasts/:id/replies',
    { onRequest: [fastify.authenticateAdmin] },
    async (req, reply) => {
      const { id } = req.params

      const broadcast = (await db.select().from(broadcasts).where(eq(broadcasts.id, id)))[0]
      if (!broadcast) return reply.code(404).send({ error: 'Broadcast not found' })

      // 查收件人列表，left join 回执消息
      const recipients = await db
        .select({
          user_id:      broadcastRecipients.user_id,
          msg_id:       broadcastRecipients.msg_id,
          reply_msg_id: broadcastRecipients.reply_msg_id,
        })
        .from(broadcastRecipients)
        .where(eq(broadcastRecipients.broadcast_id, id))

      // 批量查回执消息内容
      const replyMsgIds = recipients.map(r => r.reply_msg_id).filter((id): id is string => id != null)
      const replyMessages = replyMsgIds.length > 0
        ? await db.select({ id: messages.id, content: messages.content, created_at: messages.created_at })
            .from(messages)
            .where(eq(messages.id, replyMsgIds[0])) // drizzle inArray workaround: 逐条 or 用 raw
        : []

      // 批量查（drizzle mysql inArray）
      let replyMsgMap: Record<string, { content: string; created_at: number }> = {}
      if (replyMsgIds.length > 0) {
        const rows = await db
          .select({ id: messages.id, content: messages.content, created_at: messages.created_at })
          .from(messages)
          .where(inArray(messages.id, replyMsgIds))
        replyMsgMap = Object.fromEntries(rows.map(r => [r.id, { content: r.content, created_at: r.created_at }]))
      }

      // 查收件人名称
      const userIds = recipients.map(r => r.user_id)
      let userMap: Record<string, string> = {}
      if (userIds.length > 0) {
        const userRows = await db.select({ id: users.id, name: users.name }).from(users).where(inArray(users.id, userIds))
        userMap = Object.fromEntries(userRows.map(u => [u.id, u.name]))
      }

      const result = recipients.map(r => {
        const replyMsg = r.reply_msg_id ? replyMsgMap[r.reply_msg_id] : null
        return {
          userId:       r.user_id,
          userName:     userMap[r.user_id] ?? r.user_id,
          msgId:        r.msg_id,
          replyMsgId:   r.reply_msg_id ?? null,
          replyContent: replyMsg?.content ?? null,
          replyAt:      replyMsg?.created_at ?? null,
        }
      })

      return { broadcast, recipients: result }
    }
  )
}
