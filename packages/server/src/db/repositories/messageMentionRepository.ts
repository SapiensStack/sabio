/**
 * 群消息 mention 的解析与持久化。
 *
 * 发送协议保持纯文本；服务端按消息落库时的群成员 id/name 解析 mention，
 * 并与消息在同一事务写入，避免已读查询再次扫描消息正文。
 */
import { eq } from 'drizzle-orm'
import type { Db } from '../index.js'
import { groupMembers, messageMentions, messages, users } from '../schema.js'
import type { MessageRow } from '../schema.js'
import { isDuplicateEntryError } from '../../services/channelEventIdempotency.js'

export interface MentionCandidate {
  id: string
  name: string
}

export interface PersistedMessage {
  id: string
  kind: 'direct' | 'group'
  from_id: string
  to_id: string
  content: string
  created_at: number
  topic_id?: string | null
  channel?: string | null
  channel_msg_id?: string | null
  channel_event_key?: string | null
}

export interface PersistedMessageResult {
  message: MessageRow
  created: boolean
}

/** 按既有语义识别 `@用户ID` 或 `@用户名称`，同名成员会同时被记录。 */
export function resolveMentionedUserIds(content: string, candidates: MentionCandidate[]): string[] {
  return candidates
    .filter(candidate => content.includes(`@${candidate.id}`) || content.includes(`@${candidate.name}`))
    .map(candidate => candidate.id)
}

/** 消息和解析出的 mention 原子落库；重复消息重试时保持幂等。 */
export async function persistMessageWithMentions(
  database: Db,
  message: PersistedMessage,
  options: { ignoreDuplicate?: boolean } = {},
): Promise<void> {
  await database.transaction(async transaction => {
    const insert = transaction.insert(messages).values(message)
    if (options.ignoreDuplicate) {
      await insert.onDuplicateKeyUpdate({ set: { id: message.id } })
    } else {
      await insert
    }

    if (message.kind !== 'group') return

    const candidates = await transaction
      .select({ id: users.id, name: users.name })
      .from(groupMembers)
      .innerJoin(users, eq(users.id, groupMembers.user_id))
      .where(eq(groupMembers.group_id, message.to_id))
    const mentionedUserIds = resolveMentionedUserIds(message.content, candidates)
    if (mentionedUserIds.length === 0) return

    await transaction
      .insert(messageMentions)
      .values(mentionedUserIds.map(mentionedUserId => ({
        message_id: message.id,
        group_id: message.to_id,
        mentioned_user_id: mentionedUserId,
        from_user_id: message.from_id,
        created_at: message.created_at,
      })))
      .onDuplicateKeyUpdate({ set: { message_id: message.id } })
  })
}

/**
 * 原子写入带渠道事件幂等键的消息。
 *
 * 并发回调由数据库唯一约束裁决；失败方读取并返回已提交的权威消息，
 * 避免“先查后写”在多个飞书 Bot 同时收到事件时产生重复记录。
 */
export async function persistChannelMessageWithMentions(
  database: Db,
  message: PersistedMessage & { channel_event_key: string },
): Promise<PersistedMessageResult> {
  try {
    await persistMessageWithMentions(database, message)
    const created = await getMessageByChannelEventKey(database, message.channel_event_key)
    if (!created) throw new Error(`Persisted channel message not found: ${message.channel_event_key}`)
    return { message: created, created: true }
  } catch (error) {
    if (!isDuplicateEntryError(error)) throw error
    const existing = await getMessageByChannelEventKey(database, message.channel_event_key)
    if (!existing) throw error
    return { message: existing, created: false }
  }
}

/** 根据唯一事件键读取权威消息。 */
export async function getMessageByChannelEventKey(
  database: Db,
  channelEventKey: string,
): Promise<MessageRow | undefined> {
  return (
    await database
      .select()
      .from(messages)
      .where(eq(messages.channel_event_key, channelEventKey))
      .limit(1)
  )[0]
}
