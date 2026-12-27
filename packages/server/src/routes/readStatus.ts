/**
 * 会话已读状态接口（需认证）
 *
 * GET  /read-status
 *   查询当前用户所有会话的已读状态。
 *   Query: lightweight=1 时跳过 mention 计算，供 Agent 全量同步使用。
 *   返回：Record<`kind:peerId`, ReadStatusItem>
 *   其中群会话附带 firstMentionMsgId（lastReadAt 之后首条 @我 的消息 id，实时计算）
 *
 * GET  /read-status/:kind/:peerId
 *   查询单个会话的已读状态与未读数。
 *   Query: lightweight=1 时跳过群 mention 计算。
 *
 * POST /read-status
 *   批量更新（UPSERT）已读时间戳，lastReadAt 取 GREATEST 防回退。
 *   Body: { updates: Array<{ kind, peerId, lastReadAt }> }
 *   单次上限 100 条。
 */
import type { FastifyInstance } from 'fastify'
import {
  getReadStatusByUser,
  getReadStatus,
  batchUpsertReadStatus,
  findFirstMentionMsgId,
  findFirstMentionMsgIdsByUser,
  getUnreadCountsByUser,
} from '../db/repository.js'

// ── 类型 ──────────────────────────────────────────────────

interface ReadStatusParams {
  kind: string
  peerId: string
}

interface ReadStatusQuery {
  lightweight?: string
}

interface UpdateItem {
  kind: 'direct' | 'group'
  peerId: string
  lastReadAt: number
}

interface BatchUpdateBody {
  updates?: UpdateItem[]
}

export interface ReadStatusItem {
  lastReadAt: number
  unreadCount: number
  /** 群会话专属：lastReadAt 之后首条 @我 的消息 id，null 表示无未读 mention */
  firstMentionMsgId?: string | null
  /** 群会话专属：firstMentionMsgId 对应的发送者名称 */
  firstMentionFromName?: string | null
}

const VALID_KINDS = new Set(['direct', 'group'])
const MAX_BATCH = 100

export default async function readStatusRoutes(fastify: FastifyInstance): Promise<void> {
  // ── GET /read-status ─────────────────────────────────────────────────────
  // 查询当前用户所有会话的已读状态；轻量模式不计算群 mention。
  fastify.get<{ Querystring: ReadStatusQuery }>(
    '/read-status',
    { preHandler: [fastify.authenticate] },
    async (req) => {
      const userId = (req.user as { sub: string }).sub
      const lightweight = req.query.lightweight === '1'

      // 拉取所有会话的 lastReadAt
      const rawStatus = await getReadStatusByUser(userId)
      const unreadCounts = await getUnreadCountsByUser(userId, rawStatus)
      let firstMentions: Record<string, { id: string; fromName: string }> = {}

      if (!lightweight) {
        // mention 已在消息落库时结构化；批量索引查询避免按群 N+1。
        firstMentions = await findFirstMentionMsgIdsByUser(userId, rawStatus)
      }

      const result: Record<string, ReadStatusItem> = {}

      for (const [key, lastReadAt] of Object.entries(rawStatus)) {
        const unreadCount = unreadCounts[key] ?? 0
        if (key.startsWith('group:') && !lightweight) {
          const mention = firstMentions[key]
          result[key] = {
            lastReadAt,
            unreadCount,
            firstMentionMsgId: mention?.id ?? null,
            firstMentionFromName: mention?.fromName ?? null,
          }
        } else {
          result[key] = { lastReadAt, unreadCount }
        }
      }

      return result
    }
  )

  // ── GET /read-status/:kind/:peerId ───────────────────────────────────────
  // 查询单个会话的 lastReadAt，返回 { lastReadAt }
  // 群会话同时返回 firstMentionMsgId
  fastify.get<{ Params: ReadStatusParams; Querystring: ReadStatusQuery }>(
    '/read-status/:kind/:peerId',
    { preHandler: [fastify.authenticate] },
    async (req, reply) => {
      const userId = (req.user as { sub: string }).sub
      const { kind, peerId } = req.params
      const lightweight = req.query.lightweight === '1'

      if (!VALID_KINDS.has(kind)) {
        return reply.status(400).send({ error: 'kind must be direct or group' })
      }

      const lastReadAt = await getReadStatus(userId, kind as 'direct' | 'group', peerId)
      const key = `${kind}:${peerId}`
      const unreadCounts = await getUnreadCountsByUser(userId, { [key]: lastReadAt })
      const unreadCount = unreadCounts[key] ?? 0
      const item: ReadStatusItem = { lastReadAt, unreadCount }

      if (kind === 'group' && !lightweight) {
        if (unreadCount === 0) {
          item.firstMentionMsgId = null
          item.firstMentionFromName = null
          return item
        }
        const mention = await findFirstMentionMsgId(peerId, userId, lastReadAt)
        item.firstMentionMsgId = mention?.id ?? null
        item.firstMentionFromName = mention?.fromName ?? null
      }

      return item
    }
  )

  // ── POST /read-status ────────────────────────────────────────────────────
  // 批量 UPSERT 已读时间戳（GREATEST 防回退）
  fastify.post<{ Body: BatchUpdateBody }>(
    '/read-status',
    { preHandler: [fastify.authenticate] },
    async (req, reply) => {
      const userId = (req.user as { sub: string }).sub
      const { updates } = req.body ?? {}

      if (!Array.isArray(updates) || updates.length === 0) {
        return reply.status(400).send({ error: 'updates must be a non-empty array' })
      }
      if (updates.length > MAX_BATCH) {
        return reply.status(400).send({ error: `batch size exceeds limit (max ${MAX_BATCH})` })
      }

      for (const item of updates) {
        if (!VALID_KINDS.has(item.kind)) {
          return reply.status(400).send({ error: `invalid kind: ${item.kind}` })
        }
        if (!item.peerId || typeof item.peerId !== 'string') {
          return reply.status(400).send({ error: 'peerId is required' })
        }
        if (typeof item.lastReadAt !== 'number' || item.lastReadAt < 0) {
          return reply.status(400).send({ error: 'lastReadAt must be a non-negative number' })
        }
      }

      await batchUpsertReadStatus(userId, updates)
      return { ok: true, updated: updates.length }
    }
  )
}
