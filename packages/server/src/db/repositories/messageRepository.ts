/**
 * messages 数据访问层。
 */

import { and, desc, eq, gt, isNotNull, like, or } from 'drizzle-orm'
import db from '../index.js'
import { messages } from '../schema.js'
import type { MessageRow } from '../schema.js'

export async function listDirectMessagesSince(
  userId1: string,
  userId2: string,
  after:   number,
): Promise<MessageRow[]> {
  return db
    .select()
    .from(messages)
    .where(and(
      eq(messages.kind, 'direct'),
      or(
        and(eq(messages.from_id, userId1), eq(messages.to_id, userId2)),
        and(eq(messages.from_id, userId2), eq(messages.to_id, userId1)),
      ),
      gt(messages.created_at, after),
    ))
    .orderBy(messages.created_at) as Promise<MessageRow[]>
}

export async function listGroupMessagesSince(groupId: string, after: number): Promise<MessageRow[]> {
  return db
    .select()
    .from(messages)
    .where(and(
      eq(messages.kind, 'group'),
      eq(messages.to_id, groupId),
      gt(messages.created_at, after),
    ))
    .orderBy(messages.created_at) as Promise<MessageRow[]>
}

export async function listDistinctDirectPairs(): Promise<{ from_id: string; to_id: string }[]> {
  return db
    .selectDistinct({ from_id: messages.from_id, to_id: messages.to_id })
    .from(messages)
    .where(eq(messages.kind, 'direct'))
}

export async function listDistinctGroupIds(): Promise<string[]> {
  const rows = await db
    .selectDistinct({ group_id: messages.to_id })
    .from(messages)
    .where(eq(messages.kind, 'group'))
  return rows.map((r: { group_id: string }) => r.group_id)
}

export async function listRecentTopicMessages(limit: number): Promise<{
  from_id:    string
  created_at: number
  content:    string
  topic_id:   string | null
}[]> {
  return db
    .select({
      from_id:    messages.from_id,
      created_at: messages.created_at,
      content:    messages.content,
      topic_id:   messages.topic_id,
    })
    .from(messages)
    .where(isNotNull(messages.topic_id))
    .orderBy(desc(messages.created_at))
    .limit(limit)
}

export async function getMessageById(
  id: string,
): Promise<{ from_id: string; to_id: string; kind: string } | undefined> {
  const rows = await db
    .select({ from_id: messages.from_id, to_id: messages.to_id, kind: messages.kind })
    .from(messages)
    .where(eq(messages.id, id))
  return rows[0]
}

/** 查询指定请求最近发送的飞书权限卡片候选消息。 */
export async function listRecentFeishuPermissionCardCandidates(
  kind: 'direct' | 'group',
  fromId: string,
  toId: string,
  requestId: string,
) {
  return db
    .select({ content: messages.content, channelMsgId: messages.channel_msg_id })
    .from(messages)
    .where(and(
      eq(messages.kind, kind),
      eq(messages.from_id, fromId),
      eq(messages.to_id, toId),
      eq(messages.channel, 'feishu'),
      like(messages.content, `%${requestId}%`),
    ))
    .orderBy(desc(messages.created_at))
    .limit(10)
}

/** 查询飞书卡片回调对应的原始消息路由。 */
export async function findFeishuMessageRoute(openMessageId: string, agentId: string) {
  return (await db
    .select({ kind: messages.kind, toId: messages.to_id })
    .from(messages)
    .where(and(
      eq(messages.channel, 'feishu'),
      eq(messages.channel_msg_id, openMessageId),
      eq(messages.from_id, agentId),
    ))
    .limit(1))[0]
}
