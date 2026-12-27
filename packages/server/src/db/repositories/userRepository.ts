/**
 * users 数据访问层。
 */

import { and, eq, inArray, isNull } from 'drizzle-orm'
import db from '../index.js'
import { users } from '../schema.js'

/** 用户类型查询结果。 */
export interface UserKindRecord {
  id: string
  kind: string
}

/** 查询指定用户的 ID 与类型。 */
export async function findUserKindById(userId: string): Promise<UserKindRecord | undefined> {
  return (await db
    .select({ id: users.id, kind: users.kind })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1))[0]
}

/** 查询飞书消息发送方的有效用户类型。 */
export async function findActiveFeishuSenderKind(userId: string) {
  return db
    .select({ kind: users.kind })
    .from(users)
    .where(and(eq(users.id, userId), isNull(users.deleted_at)))
    .then(rows => rows[0])
}

/** 查询飞书私聊接收方的有效用户类型。 */
export async function findActiveFeishuRecipientKind(userId: string) {
  return db
    .select({ kind: users.kind })
    .from(users)
    .where(and(eq(users.id, userId), isNull(users.deleted_at)))
    .then(rows => rows[0])
}

/** 查询飞书群全量提及成员的有效用户类型。 */
export async function listActiveFeishuGroupMentionUserKinds(userIds: string[]) {
  return db
    .select({ id: users.id, kind: users.kind })
    .from(users)
    .where(and(
      userIds.length === 1 ? eq(users.id, userIds[0]) : inArray(users.id, userIds),
      isNull(users.deleted_at),
    ))
}

/** 查询飞书消息明确提及成员的有效用户类型。 */
export async function listActiveFeishuExplicitMentionUserKinds(userIds: string[]) {
  return db
    .select({ id: users.id, kind: users.kind })
    .from(users)
    .where(and(
      userIds.length === 1 ? eq(users.id, userIds[0]) : inArray(users.id, userIds),
      isNull(users.deleted_at),
    ))
}
