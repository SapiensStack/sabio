import { and, asc, eq, inArray, isNull } from 'drizzle-orm'
import type { Db } from '../index.js'
import { groups, groupMembers, users } from '../schema.js'
import { getGroupMemberVersion } from '../../services/groupMemberMeta.js'

export type GroupTransaction = Parameters<Parameters<Db['transaction']>[0]>[0]

/** 先按用户 ID 加锁，再锁群；与用户软删除互斥，避免扫描关联群时遗漏并发入群。 */
export async function lockGroupMemberUsers(transaction: GroupTransaction, userIds: string[]): Promise<void> {
  if (userIds.length === 0) return
  await transaction.select({ id: users.id }).from(users)
    .where(inArray(users.id, [...new Set(userIds)]))
    .orderBy(asc(users.id)).for('update')
}

/** 按固定顺序锁群，串行化同群成员变更，降低多群操作交叉加锁的死锁风险。 */
export async function lockGroupVersions(transaction: GroupTransaction, groupIds: string[]): Promise<void> {
  for (const groupId of [...new Set(groupIds)].sort()) {
    const [group] = await transaction.select({ id: groups.id }).from(groups)
      .where(eq(groups.id, groupId)).for('update')
    if (!group) throw new Error(`Group not found: ${groupId}`)
  }
}

/**
 * 成员变更后，在同一事务内按有效成员重算版本，关系与版本必须一起提交或回滚。
 * 调用方须持有群行锁（新建群由 INSERT 持有），并使用 READ COMMITTED，
 * 确保等待锁后读取的是最新已提交成员，而非等待前的旧快照。
 */
export async function refreshGroupMemberVersions(transaction: GroupTransaction, groupIds: string[]): Promise<void> {
  for (const groupId of [...new Set(groupIds)].sort()) {
    const members = await transaction.select({ id: users.id, kind: users.kind })
      .from(groupMembers).innerJoin(users, eq(users.id, groupMembers.user_id))
      .where(and(eq(groupMembers.group_id, groupId), isNull(users.deleted_at)))
    const version = getGroupMemberVersion(members)
    await transaction.update(groups).set({ member_version: version })
      .where(eq(groups.id, groupId))
  }
}

/** 软删除前锁用户及其关联群；删除后仍需刷新版本，即使成员关系记录未物理删除。 */
export async function lockUserMembershipGroups(transaction: GroupTransaction, userId: string): Promise<string[]> {
  await lockGroupMemberUsers(transaction, [userId])
  const memberships = await transaction.select({ groupId: groupMembers.group_id }).from(groupMembers)
    .where(eq(groupMembers.user_id, userId))
  const groupIds = memberships.map(row => row.groupId)
  await lockGroupVersions(transaction, groupIds)
  return groupIds
}
