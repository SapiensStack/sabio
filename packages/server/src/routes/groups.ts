/**
 * 群组接口（需认证）
 */
import type { FastifyInstance } from 'fastify'
import { eq, and, isNull, asc, sql } from 'drizzle-orm'
import db from '../db/index.js'
import { groups, groupMembers } from '../db/schema.js'
import { getVisibleUserIds } from '../utils/orgVisibility.js'
import type { AppCradle } from '../di/container.js'
import { getGroupMemberVersion } from '../services/groupMemberMeta.js'

interface GroupParams {
  id: string
}

interface GroupMemberParams {
  id: string
  userId: string
}

interface CreateGroupBody {
  name?: string
  memberIds?: string[]
  workflowContext?: {
    workflowInstanceId?: string
    stepId?: string
    ownerId?: string
    parentGroupId?: string
  }
}

interface AddMembersBody {
  memberIds?: string[]
}

export default async function groupRoutes(
  fastify: FastifyInstance,
  options: { dependencies: Pick<AppCradle, 'group'> },
): Promise<void> {
  const {
    getGroup,
    isGroupMember,
    getGroupMembersWithDepts,
    createGroup,
    addGroupMembers,
    removeGroupMembers,
    softDeleteGroups,
  } = options.dependencies.group
  // GET /groups — 获取当前用户所在的群组，附带最后一条消息时间戳
  fastify.get('/groups', { onRequest: [fastify.authenticate] }, async (req) => {
    const myId = req.user.sub

    const rawRows = await db
      .select({ id: groups.id, name: groups.name, created_at: groups.created_at, created_by: groups.created_by })
      .from(groups)
      .innerJoin(groupMembers, eq(groupMembers.group_id, groups.id))
      .where(and(eq(groupMembers.user_id, myId), isNull(groups.deleted_at)))
      .orderBy(asc(groups.created_at))

    if (rawRows.length === 0) return []

    // 一条 SQL 查出所有群组的最后消息时间戳（GROUP BY 替代 N+1）
    const groupIds = rawRows.map(g => g.id)
    const [lastMsgRows] = await db.execute(sql`
      SELECT to_id AS group_id, MAX(created_at) AS last_msg_at
      FROM messages
      WHERE kind = 'group'
        AND to_id IN (${sql.join(groupIds.map(id => sql`${id}`), sql`, `)})
      GROUP BY to_id
    `) as unknown as [{ group_id: string; last_msg_at: number }[]]
    const lastMsgMap = new Map<string, number>(
      lastMsgRows.map(r => [r.group_id, Number(r.last_msg_at)])
    )

    return rawRows.map(g => ({ ...g, lastMsgAt: lastMsgMap.get(g.id) ?? null }))
  })

  // POST /groups — 创建群聊
  fastify.post<{ Body: CreateGroupBody }>(
    '/groups',
    { onRequest: [fastify.authenticate] },
    async (req, reply) => {
      const myId = req.user.sub
      const { name, memberIds, workflowContext } = req.body ?? {}

      if (!name?.trim()) {
        return reply.code(400).send({ error: 'Group name is required', error_code: 'GROUP_NAME_REQUIRED' })
      }
      if (!Array.isArray(memberIds) || memberIds.length === 0) {
        return reply.code(400).send({ error: 'At least one member is required', error_code: 'GROUP_MEMBER_REQUIRED' })
      }

      // 校验所有 memberIds 都在当前用户可见范围内
      const visibleIds = await getVisibleUserIds(myId)
      const outsiders = memberIds.filter(id => id !== myId && !visibleIds.has(id))
      if (outsiders.length > 0) {
        return reply.code(403).send({ error: `Members not in visible scope: ${outsiders.join(', ')}`, error_code: 'GROUP_MEMBER_NOT_VISIBLE' })
      }

      // 创建者自动入群（去重）
      const allMemberIds = [...new Set([myId, ...memberIds])]
      const { groupId } = await createGroup({
        name: name.trim(),
        createdBy: myId,
        memberIds: allMemberIds,
        workflowContext,
      })

      const created = await getGroup(groupId)
      return reply.code(201).send(created)
    }
  )

  // GET /groups/:id — 获取单个群组信息（当前用户是成员才能查）
  fastify.get<{ Params: GroupParams }>(
    '/groups/:id',
    { onRequest: [fastify.authenticate] },
    async (req, reply) => {
      const { id } = req.params
      const myId   = req.user.sub

      const group = await getGroup(id)
      if (!group) return reply.code(404).send({ error: 'Group not found' })

      if (!(await isGroupMember(id, myId))) {
        return reply.code(403).send({ error: 'You are not a member of this group', error_code: 'GROUP_NOT_MEMBER' })
      }

      // 查最后一条消息时间戳
      const [lastMsgRows] = await db.execute(sql`
        SELECT MAX(created_at) AS last_msg_at
        FROM messages
        WHERE kind = 'group' AND to_id = ${id}
      `) as unknown as [{ last_msg_at: number | null }[]]
      const lastMsgAt = lastMsgRows[0]?.last_msg_at ? Number(lastMsgRows[0].last_msg_at) : null

      return { ...group, lastMsgAt }
    }
  )

  // GET /groups/:id/members — 获取群组成员列表（含部门信息和可见性）
  fastify.get<{ Params: GroupParams }>(
    '/groups/:id/members',
    { onRequest: [fastify.authenticate] },
    async (req, reply) => {
      const { id } = req.params
      const myId   = req.user.sub

      const group = await getGroup(id)
      if (!group) return reply.code(404).send({ error: 'Group not found' })

      const visibleIds = await getVisibleUserIds(myId)
      const members    = await getGroupMembersWithDepts(id, myId, visibleIds)

      // 版本必须对应本次返回的成员列表，避免分开读群记录时遇到并发变更而错配。
      return { created_by: group.created_by, members, memberVersion: getGroupMemberVersion(members) }
    }
  )

  // POST /groups/:id/members — 加人
  fastify.post<{ Params: GroupParams; Body: AddMembersBody }>(
    '/groups/:id/members',
    { onRequest: [fastify.authenticate] },
    async (req, reply) => {
      const { id } = req.params
      const myId   = req.user.sub
      const { memberIds } = req.body ?? {}

      if (!Array.isArray(memberIds) || memberIds.length === 0) {
        return reply.code(400).send({ error: 'At least one member is required', error_code: 'GROUP_MEMBER_REQUIRED' })
      }

      const group = await getGroup(id)
      if (!group) return reply.code(404).send({ error: 'Group not found' })

      if (!(await isGroupMember(id, myId))) {
        return reply.code(403).send({ error: 'You are not a member of this group', error_code: 'GROUP_NOT_MEMBER' })
      }

      const visibleIds = await getVisibleUserIds(myId)
      const outsiders  = memberIds.filter(uid => uid !== myId && !visibleIds.has(uid))
      if (outsiders.length > 0) {
        return reply.code(403).send({ error: `Members not in visible scope: ${outsiders.join(', ')}`, error_code: 'GROUP_MEMBER_NOT_VISIBLE' })
      }

      await addGroupMembers(id, memberIds, undefined, myId)
      return reply.code(200).send({ ok: true })
    }
  )

  // DELETE /groups/:id/members/:userId — 踢人（创建者）或退群（自己）
  fastify.delete<{ Params: GroupMemberParams }>(
    '/groups/:id/members/:userId',
    { onRequest: [fastify.authenticate] },
    async (req, reply) => {
      const { id, userId } = req.params
      const myId = req.user.sub

      const group = await getGroup(id)
      if (!group) return reply.code(404).send({ error: 'Group not found' })

      const isCreator = group.created_by === myId
      const isSelf    = userId === myId

      if (!isSelf && !isCreator) {
        return reply.code(403).send({ error: 'Only the group creator can remove other members', error_code: 'GROUP_KICK_FORBIDDEN' })
      }
      if (isSelf && isCreator) {
        return reply.code(400).send({ error: 'Group creator cannot leave; dismiss the group instead', error_code: 'GROUP_CREATOR_CANNOT_LEAVE' })
      }

      await removeGroupMembers(id, [userId], myId)
      return reply.code(200).send({ ok: true })
    }
  )

  // DELETE /groups/:id — 解散群组（仅创建者）
  fastify.delete<{ Params: GroupParams }>(
    '/groups/:id',
    { onRequest: [fastify.authenticate] },
    async (req, reply) => {
      const { id } = req.params
      const myId   = req.user.sub

      const group = await getGroup(id)
      if (!group) return reply.code(404).send({ error: 'Group not found' })

      if (group.created_by !== myId) {
        return reply.code(403).send({ error: 'Only the group creator can dismiss the group', error_code: 'GROUP_DISMISS_FORBIDDEN' })
      }

      await softDeleteGroups([id], myId)
      return reply.code(200).send({ ok: true })
    }
  )
}
