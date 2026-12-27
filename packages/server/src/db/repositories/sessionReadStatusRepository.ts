/**
 * session_read_status 数据访问层。
 */

import { and, asc, eq, gt, inArray, isNull, or, sql } from 'drizzle-orm'
import db from '../index.js'
import { groupMembers, groups, messageMentions, messages, sessionReadStatus, users } from '../schema.js'

/**
 * 获取指定用户的所有会话已读状态。
 *
 * 方案 A：主动查询用户实际参与的所有会话，左展汇 session_read_status。
 * - 私聊：有消息往来的对象（`from_id=userId` 或 `to_id=userId`）
 * - 群聊：用户是成员的群（`group_members.user_id=userId`）
 * 没有已读记录的会话 last_read_at 默认为 0（全部未读）。
 *
 * @returns 以 `kind:peerId` 为 key、last_read_at 为 value 的 Map
 */
export async function getReadStatusByUser(
  userId: string
): Promise<Record<string, number>> {
  const result: Record<string, number> = {}

  // ① 私聊：发送和接收方向分别命中对应复合索引，再由 UNION 去重。
  // 避免 `from_id = userId OR to_id = userId` 只能使用 kind 索引前缀并扫描全部私聊消息。
  const [directPeerIds] = await db.execute(sql`
    SELECT ${messages.to_id} AS peer_id
    FROM ${messages}
    WHERE ${messages.kind} = 'direct'
      AND ${messages.from_id} = ${userId}
    UNION
    SELECT ${messages.from_id} AS peer_id
    FROM ${messages}
    WHERE ${messages.kind} = 'direct'
      AND ${messages.to_id} = ${userId}
  `) as unknown as [{ peer_id: string }[]]

  for (const { peer_id } of directPeerIds) {
    result[`direct:${peer_id}`] = 0  // 默认全部未读
  }

  // ② 群聊：查出用户是成员的所有群（排除已删除/解散的群）
  const groupRows = await db
    .select({ group_id: groupMembers.group_id })
    .from(groupMembers)
    .innerJoin(groups, eq(groups.id, groupMembers.group_id))
    .where(and(
      eq(groupMembers.user_id, userId),
      isNull(groups.deleted_at),
    ))

  for (const { group_id } of groupRows) {
    result[`group:${group_id}`] = 0  // 默认全部未读
  }

  // ③ 左展汇 session_read_status，用实际已读的 last_read_at 覆盖默认就 0
  const srsRows = await db
    .select({
      kind:         sessionReadStatus.kind,
      peer_id:      sessionReadStatus.peer_id,
      last_read_at: sessionReadStatus.last_read_at,
    })
    .from(sessionReadStatus)
    .where(eq(sessionReadStatus.user_id, userId))

  for (const r of srsRows) {
    const key = `${r.kind}:${r.peer_id}`
    if (key in result) {
      result[key] = r.last_read_at
    }
  }

  return result
}

/**
 * 获取指定用户在单个会话的已读时间戳
 */
export async function getReadStatus(
  userId: string,
  kind: 'direct' | 'group',
  peerId: string
): Promise<number> {
  const rows = await db
    .select({ last_read_at: sessionReadStatus.last_read_at })
    .from(sessionReadStatus)
    .where(
      and(
        eq(sessionReadStatus.user_id, userId),
        eq(sessionReadStatus.kind,    kind),
        eq(sessionReadStatus.peer_id, peerId),
      )
    )
    .limit(1)
  return rows[0]?.last_read_at ?? 0
}

/**
 * 查询某群某用户在 lastReadAt 之后的第一条结构化 @提及消息 id。
 *
 * @param groupId    群组 id
 * @param userId     被提及的用户 id
 * @param lastReadAt 已读时间戳，只找更新的消息
 */
export async function findFirstMentionMsgId(
  groupId: string,
  userId: string,
  lastReadAt: number
): Promise<{ id: string; fromName: string } | null> {
  // 结构化 mention 直接按用户、群和未读时间范围查询，不读取消息正文。
  const rows = await db
    .select({ id: messageMentions.message_id, from_id: messageMentions.from_user_id })
    .from(messageMentions)
    .where(
      and(
        eq(messageMentions.mentioned_user_id, userId),
        eq(messageMentions.group_id, groupId),
        gt(messageMentions.created_at, lastReadAt),
        // 发送方不是自己（自己发的消息不展示 @自己）
        sql`${messageMentions.from_user_id} != ${userId}`,
      )
    )
    .orderBy(asc(messageMentions.created_at), asc(messageMentions.message_id))
    .limit(1)
  if (!rows[0]) return null

  // 查询发送方名称
  const fromRow = (await db
    .select({ name: users.name })
    .from(users)
    .where(eq(users.id, rows[0].from_id))
    .limit(1))[0]

  return {
    id:       rows[0].id,
    fromName: fromRow?.name ?? rows[0].from_id,
  }
}

/**
 * 批量查询指定用户各群会话的首条未读 mention。
 *
 * 使用结构化 mention 索引和窗口函数按群取第一条，避免正文扫描和按群 N+1。
 */
export async function findFirstMentionMsgIdsByUser(
  userId: string,
  readStatus: Record<string, number>,
): Promise<Record<string, { id: string; fromName: string }>> {
  const groupConditions = Object.entries(readStatus)
    .filter(([key]) => key.startsWith('group:'))
    .map(([key, lastReadAt]) => and(
      eq(messageMentions.group_id, key.slice('group:'.length)),
      gt(messageMentions.created_at, lastReadAt),
    ))

  if (groupConditions.length === 0) return {}

  const rankedMentions = db
    .select({
      peer_id: messageMentions.group_id,
      id: messageMentions.message_id,
      from_id: messageMentions.from_user_id,
      from_name: users.name,
      mention_rank: sql<number>`ROW_NUMBER() OVER (PARTITION BY ${messageMentions.group_id} ORDER BY ${messageMentions.created_at}, ${messageMentions.message_id})`.as('mention_rank'),
    })
    .from(messageMentions)
    .leftJoin(users, eq(users.id, messageMentions.from_user_id))
    .where(and(
      eq(messageMentions.mentioned_user_id, userId),
      sql`${messageMentions.from_user_id} != ${userId}`,
      or(...groupConditions),
    ))
    .as('ranked_mentions')

  const rows = await db
    .select({
      peer_id: rankedMentions.peer_id,
      id: rankedMentions.id,
      from_id: rankedMentions.from_id,
      from_name: rankedMentions.from_name,
    })
    .from(rankedMentions)
    .where(eq(rankedMentions.mention_rank, 1))

  return Object.fromEntries(rows.map(row => [
    `group:${row.peer_id}`,
    { id: row.id, fromName: row.from_name ?? row.from_id },
  ]))
}

/**
 * 批量查询指定用户所有会话的未读消息数
 * 返回 Map：`kind:peerId` → unreadCount
 */
export async function getUnreadCountsByUser(
  userId: string,
  readStatus: Record<string, number>  // key: 'kind:peerId', value: lastReadAt
): Promise<Record<string, number>> {
  const result: Record<string, number> = {}
  if (Object.keys(readStatus).length === 0) return result

  const sessionConditions = Object.entries(readStatus).flatMap(([key, lastReadAt]) => {
    const separator = key.indexOf(':')
    const kind = key.slice(0, separator)
    const peerId = key.slice(separator + 1)

    if (kind === 'direct') {
      return [and(
        eq(messages.kind, 'direct'),
        eq(messages.from_id, peerId),
        eq(messages.to_id, userId),
        gt(messages.created_at, lastReadAt),
      )]
    }
    if (kind === 'group') {
      return [and(
        eq(messages.kind, 'group'),
        eq(messages.to_id, peerId),
        gt(messages.created_at, lastReadAt),
        sql`${messages.from_id} != ${userId}`,
      )]
    }
    return []
  })

  if (sessionConditions.length === 0) return result

  // 一次聚合所有会话；direct 的 peer 是发送方，group 的 peer 是群 id。
  const peerId = sql<string>`CASE WHEN ${messages.kind} = 'direct' THEN ${messages.from_id} ELSE ${messages.to_id} END`
  const rows = await db
    .select({
      kind: messages.kind,
      peer_id: peerId,
      cnt: sql<number>`COUNT(*)`,
    })
    .from(messages)
    .where(or(...sessionConditions))
    .groupBy(messages.kind, peerId)

  for (const row of rows) {
    result[`${row.kind}:${row.peer_id}`] = Number(row.cnt)
  }

  return result
}

/**
 * 成员入群时写入已读状态（强制覆盖 last_read_at 为入群时间点）
 *
 * 目的：避免入群前的历史消息被算作未读。
 * 被踢后重新加入同样强制覆盖为最新入群时间，历史已读记录不保留。
 *
 * @param userId   入群用户 id
 * @param groupId  群 id
 * @param joinedAt 入群时间戳（毫秒）
 */
export async function upsertReadStatusForJoin(
  userId:   string,
  groupId:  string,
  joinedAt: number,
): Promise<void> {
  await db
    .insert(sessionReadStatus)
    .values({
      user_id:      userId,
      kind:         'group',
      peer_id:      groupId,
      last_read_at: joinedAt,
    })
    .onDuplicateKeyUpdate({
      set: { last_read_at: joinedAt },
    })
}

/** 删除指定成员离开群组后不再需要的已读状态。 */
export async function deleteGroupReadStatusForUsers(
  groupId: string,
  userIds: string[],
): Promise<void> {
  if (userIds.length === 0) return
  await db.delete(sessionReadStatus).where(and(
    eq(sessionReadStatus.kind, 'group'),
    eq(sessionReadStatus.peer_id, groupId),
    inArray(sessionReadStatus.user_id, userIds),
  ))
}

/** 删除群组解散后所有成员遗留的已读状态。 */
export async function deleteGroupReadStatusByGroupIds(groupIds: string[]): Promise<void> {
  if (groupIds.length === 0) return
  await db.delete(sessionReadStatus).where(and(
    eq(sessionReadStatus.kind, 'group'),
    inArray(sessionReadStatus.peer_id, groupIds),
  ))
}

/**
 * 批量 UPSERT 已读状态
 * 每条取 last_read_at 的最大値（不允许回擤）
 *
 * @param userId 请求用户
 * @param updates 数组，每项为 { kind, peerId, lastReadAt }
 */
export async function batchUpsertReadStatus(
  userId: string,
  updates: { kind: 'direct' | 'group'; peerId: string; lastReadAt: number }[]
): Promise<void> {
  if (!updates.length) return

  // 单条多值 INSERT 完成整批 UPSERT，避免占用连接串行执行最多 100 条 SQL。
  await db
    .insert(sessionReadStatus)
    .values(updates.map(({ kind, peerId, lastReadAt }) => ({
      user_id:      userId,
      kind,
      peer_id:      peerId,
      last_read_at: lastReadAt,
    })))
    .onDuplicateKeyUpdate({
      set: {
        last_read_at: sql`GREATEST(${sessionReadStatus.last_read_at}, VALUES(last_read_at))`,
      },
    })
}
