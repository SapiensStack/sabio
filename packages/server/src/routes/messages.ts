/**
 * 消息历史接口（需认证）
 */
import type { FastifyInstance } from 'fastify'
import { eq, and, lt, gt, asc, desc, isNull, sql } from 'drizzle-orm'
import db from '../db/index.js'
import { users, groups, groupMembers, messages } from '../db/schema.js'
import type { AppCradle } from '../di/container.js'

interface SendBody {
  kind?: 'direct' | 'group'
  to?: string
  content?: string
  topic_id?: string
}

interface DirectParams {
  peerId: string
}

interface GroupParams {
  groupId: string
}

interface HistoryQuery {
  limit?: string
  before?: string
  after?: string
  /** 传入时返回围绕首条未读消息的固定大小窗口。 */
  include_unread?: string
  /** 最后已读时间戳，配合 include_unread 使用 */
  last_read_at?: string
}

/**
 * 首次定位首条未读消息时，最多在锚点前附带的已读消息数。
 * 例如 limit=50 时，窗口最多由 20 条锚点前消息、1 条首条未读消息和 29 条锚点后消息组成，
 * 既为用户保留阅读上下文，也确保首次加载总量不超过 limit。
 */
const UNREAD_ANCHOR_OLDER_COUNT = 20

/** 历史接口统一返回的消息字段。 */
const historySelection = {
  id:         messages.id,
  kind:       messages.kind,
  from_id:    messages.from_id,
  from_name:  users.name,
  from_kind:  users.kind,
  to_id:      messages.to_id,
  content:    messages.content,
  created_at: messages.created_at,
  topic_id:   messages.topic_id,
}

/** 历史查询连接用户表后的单行结果。 */
interface HistoryRow {
  id: string
  kind: 'direct' | 'group'
  from_id: string
  from_name: string | null
  from_kind: 'agent' | 'person' | 'system' | null
  to_id: string
  content: string
  created_at: number
  topic_id: string | null
}

/** 私聊历史窗口的时间边界。 */
interface DirectHistoryBoundary {
  direction: 'before' | 'after'
  createdAt: number
}

/**
 * 分别按收发方向查询私聊历史，再合并成全局时间窗口。
 *
 * 双向条件写成 OR 时，MySQL 会为 ORDER BY 选择全局 created_at 索引并扫描大量无关消息。
 * 拆成两个方向后，每个查询都能命中 (kind, from_id, to_id, created_at) 复合索引。
 */
async function listDirectHistoryWindow(options: {
  viewerId: string
  peerId: string
  boundary: DirectHistoryBoundary | null
  order: 'asc' | 'desc'
  limit: number
}): Promise<HistoryRow[]> {
  const { viewerId, peerId, boundary, order, limit } = options
  if (limit <= 0) return []

  const queryDirection = async (fromId: string, toId: string): Promise<HistoryRow[]> => {
    const timeCondition = boundary === null
      ? undefined
      : boundary.direction === 'before'
        ? lt(messages.created_at, boundary.createdAt)
        : gt(messages.created_at, boundary.createdAt)

    return db
      .select(historySelection)
      .from(messages)
      .leftJoin(users, eq(users.id, messages.from_id))
      .where(and(
        eq(messages.kind, 'direct'),
        eq(messages.from_id, fromId),
        eq(messages.to_id, toId),
        timeCondition,
      ))
      .orderBy(order === 'asc' ? asc(messages.created_at) : desc(messages.created_at))
      .limit(limit)
  }

  // 顺序执行两个轻量索引查询，避免在连接池较小时放大并发占用。
  const outboundRows = await queryDirection(viewerId, peerId)
  const inboundRows = viewerId === peerId ? [] : await queryDirection(peerId, viewerId)
  const directionFactor = order === 'asc' ? 1 : -1

  return [...outboundRows, ...inboundRows]
    .sort((left, right) => {
      const timeDifference = left.created_at - right.created_at
      if (timeDifference !== 0) return timeDifference * directionFactor
      return left.id.localeCompare(right.id) * directionFactor
    })
    .slice(0, limit)
}

export default async function messageRoutes(
  fastify: FastifyInstance,
  options: { dependencies: Pick<AppCradle, 'teamchatMessageContext' | 'messageAttachment'> },
): Promise<void> {
  const { buildViewerMessageContents } = options.dependencies.teamchatMessageContext
  const { getMessageAttachmentsByMessageIds } = options.dependencies.messageAttachment
  // GET /messages/direct/:peerId?limit=50&before=<ts>
  // GET /messages/direct/:peerId?limit=50&after=<ts>
  // GET /messages/direct/:peerId?limit=50&include_unread=1&last_read_at=<ts>
  fastify.get<{ Params: DirectParams; Querystring: HistoryQuery }>(
    '/messages/direct/:peerId',
    { onRequest: [fastify.authenticate] },
    async (req, reply) => {
      const { peerId } = req.params
      const limit        = Math.min(parseInt(req.query.limit ?? '50') || 50, 200)
      const before       = req.query.before ? parseInt(req.query.before) : null
      const after        = req.query.after ? parseInt(req.query.after) : null
      const includeUnread = req.query.include_unread === '1'
      const lastReadAt   = req.query.last_read_at ? parseInt(req.query.last_read_at) : null
      const myId         = req.user.sub

      const peer = (await db.select({ id: users.id }).from(users).where(eq(users.id, peerId)))[0]
      if (!peer) return reply.code(404).send({ error: 'User not found' })

      let anchorMessageId: string | null = null
      let hasOlder = false
      let hasNewer = false
      let pageRows: HistoryRow[] = []

      if (after !== null) {
        const rows = await listDirectHistoryWindow({
          viewerId: myId,
          peerId,
          boundary: { direction: 'after', createdAt: after },
          order: 'asc',
          limit: limit + 1,
        })
        hasNewer = rows.length > limit
        pageRows = rows.slice(0, limit)
        hasOlder = true
      } else if (includeUnread && lastReadAt !== null) {
        const anchor = (await db
          .select(historySelection)
          .from(messages)
          .leftJoin(users, eq(users.id, messages.from_id))
          .where(and(
            eq(messages.kind, 'direct'),
            eq(messages.from_id, peerId),
            eq(messages.to_id, myId),
            gt(messages.created_at, lastReadAt),
          ))
          .orderBy(asc(messages.created_at))
          .limit(1))[0]

        if (anchor) {
          anchorMessageId = anchor.id
          const olderLimit = Math.min(UNREAD_ANCHOR_OLDER_COUNT, Math.max(0, limit - 1))
          const newerLimit = limit - olderLimit - 1
          const [olderRows, newerRows] = await Promise.all([
            listDirectHistoryWindow({
              viewerId: myId,
              peerId,
              boundary: { direction: 'before', createdAt: anchor.created_at },
              order: 'desc',
              limit: olderLimit + 1,
            }),
            listDirectHistoryWindow({
              viewerId: myId,
              peerId,
              boundary: { direction: 'after', createdAt: anchor.created_at },
              order: 'asc',
              limit: newerLimit + 1,
            }),
          ])
          hasOlder = olderRows.length > olderLimit
          hasNewer = newerRows.length > newerLimit
          pageRows = [
            ...olderRows.slice(0, olderLimit).reverse(),
            anchor,
            ...newerRows.slice(0, newerLimit),
          ]
        }
      }

      if (after === null && pageRows.length === 0 && anchorMessageId === null) {
        const rows = await listDirectHistoryWindow({
          viewerId: myId,
          peerId,
          boundary: before === null ? null : { direction: 'before', createdAt: before },
          order: 'desc',
          limit: limit + 1,
        })
        hasOlder = rows.length > limit
        pageRows = rows.slice(0, limit).reverse()
      }
      const contents = await buildViewerMessageContents(pageRows.map(row => ({
        kind: 'direct',
        fromId: row.from_id,
        toId: row.to_id,
        content: row.content,
        viewerId: myId,
      })))
      const attachmentsByMessageId = await getMessageAttachmentsByMessageIds(pageRows.map(row => row.id))
      const data = pageRows.map((row, index) => ({
        ...row,
        content: contents[index],
        attachments: attachmentsByMessageId.get(row.id) ?? [],
      }))
      return { data, hasMore: hasOlder, hasOlder, hasNewer, anchorMessageId }
    }
  )

  // GET /messages/group/:groupId?limit=50&before=<ts>
  // GET /messages/group/:groupId?limit=50&after=<ts>
  // GET /messages/group/:groupId?limit=50&include_unread=1&last_read_at=<ts>
  fastify.get<{ Params: GroupParams; Querystring: HistoryQuery }>(
    '/messages/group/:groupId',
    { onRequest: [fastify.authenticate] },
    async (req, reply) => {
      const { groupId } = req.params
      const limit         = Math.min(parseInt(req.query.limit ?? '50') || 50, 200)
      const before        = req.query.before ? parseInt(req.query.before) : null
      const after         = req.query.after ? parseInt(req.query.after) : null
      const includeUnread = req.query.include_unread === '1'
      const lastReadAt    = req.query.last_read_at ? parseInt(req.query.last_read_at) : null
      const myId          = req.user.sub

      const group = (await db.select({ id: groups.id }).from(groups).where(and(eq(groups.id, groupId), isNull(groups.deleted_at))))[0]
      if (!group) return reply.code(404).send({ error: 'Group not found' })

      const member = (await db
        .select({ group_id: groupMembers.group_id })
        .from(groupMembers)
        .where(and(eq(groupMembers.group_id, groupId), eq(groupMembers.user_id, myId))))[0]
      if (!member) return reply.code(403).send({ error: 'Not a group member' })

      const conversationCondition = and(eq(messages.kind, 'group'), eq(messages.to_id, groupId))
      let anchorMessageId: string | null = null
      let hasOlder = false
      let hasNewer = false
      let pageRows: HistoryRow[] = []

      if (after !== null) {
        const rows = await db
          .select(historySelection)
          .from(messages)
          .leftJoin(users, eq(users.id, messages.from_id))
          .where(and(conversationCondition, gt(messages.created_at, after)))
          .orderBy(asc(messages.created_at))
          .limit(limit + 1)
        hasNewer = rows.length > limit
        pageRows = rows.slice(0, limit)
        hasOlder = true
      } else if (includeUnread && lastReadAt !== null) {
        const anchor = (await db
          .select(historySelection)
          .from(messages)
          .leftJoin(users, eq(users.id, messages.from_id))
          .where(and(
            conversationCondition,
            sql`${messages.from_id} != ${myId}`,
            gt(messages.created_at, lastReadAt),
          ))
          .orderBy(asc(messages.created_at))
          .limit(1))[0]

        if (anchor) {
          anchorMessageId = anchor.id
          const olderLimit = Math.min(UNREAD_ANCHOR_OLDER_COUNT, Math.max(0, limit - 1))
          const newerLimit = limit - olderLimit - 1
          const [olderRows, newerRows] = await Promise.all([
            db.select(historySelection)
              .from(messages)
              .leftJoin(users, eq(users.id, messages.from_id))
              .where(and(conversationCondition, lt(messages.created_at, anchor.created_at)))
              .orderBy(desc(messages.created_at))
              .limit(olderLimit + 1),
            db.select(historySelection)
              .from(messages)
              .leftJoin(users, eq(users.id, messages.from_id))
              .where(and(conversationCondition, gt(messages.created_at, anchor.created_at)))
              .orderBy(asc(messages.created_at))
              .limit(newerLimit + 1),
          ])
          hasOlder = olderRows.length > olderLimit
          hasNewer = newerRows.length > newerLimit
          pageRows = [
            ...olderRows.slice(0, olderLimit).reverse(),
            anchor,
            ...newerRows.slice(0, newerLimit),
          ]
        }
      }

      if (after === null && pageRows.length === 0 && anchorMessageId === null) {
        const rows = await db
          .select(historySelection)
          .from(messages)
          .leftJoin(users, eq(users.id, messages.from_id))
          .where(before !== null
            ? and(conversationCondition, lt(messages.created_at, before))
            : conversationCondition)
          .orderBy(desc(messages.created_at))
          .limit(limit + 1)
        hasOlder = rows.length > limit
        pageRows = rows.slice(0, limit).reverse()
      }
      const contents = await buildViewerMessageContents(pageRows.map(row => ({
        kind: 'group',
        fromId: row.from_id,
        toId: row.to_id,
        content: row.content,
        viewerId: myId,
      })))
      const attachmentsByMessageId = await getMessageAttachmentsByMessageIds(pageRows.map(row => row.id))
      const data = pageRows.map((row, index) => ({
        ...row,
        content: contents[index],
        attachments: attachmentsByMessageId.get(row.id) ?? [],
      }))
      return { data, hasMore: hasOlder, hasOlder, hasNewer, anchorMessageId }
    }
  )
}
