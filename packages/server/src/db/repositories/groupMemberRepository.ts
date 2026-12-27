/**
 * group_members 数据访问层。
 */

import { eq } from 'drizzle-orm'
import db from '../index.js'
import { groupMembers } from '../schema.js'

export async function listGroupMemberIds(groupId: string): Promise<string[]> {
  const rows = await db
    .select({ user_id: groupMembers.user_id })
    .from(groupMembers)
    .where(eq(groupMembers.group_id, groupId))
  return rows.map((r: { user_id: string }) => r.user_id)
}

/** 查询飞书 @all 路由所需的群成员记录。 */
export async function listFeishuGroupMentionMemberRows(groupId: string) {
  return db
    .select({ userId: groupMembers.user_id })
    .from(groupMembers)
    .where(eq(groupMembers.group_id, groupId))
}
