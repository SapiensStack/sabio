/**
 * Group Service — 群组业务逻辑层
 *
 * admin 路由和 MCP 工具共用的群组操作，统一在此维护。
 * 调用方只需处理各自的认证/权限层差异。
 */

import { eq, inArray, isNull, and, asc } from 'drizzle-orm'
import { nanoid } from 'nanoid'
import { lockGroupMemberUsers, lockGroupVersions, refreshGroupMemberVersions } from '../db/repositories/groupRepository.js'
import type { Db } from '../db/index.js'
import {
  deleteGroupReadStatusByGroupIds,
  deleteGroupReadStatusForUsers,
  upsertReadStatusForJoin,
} from '../db/repository.js'
import { groups, groupMembers, users, departments, departmentMembers, channelBindings } from '../db/schema.js'
import type { GroupRow } from '../db/schema.js'
import { broadcast } from '../ws/index.js'
import type { Channel } from '../channel/core/types.js'
import type { ChannelRouter } from '../channel/core/channelRouter.js'
import type { TemporaryAgentGroupRegistryService } from './temporaryAgentGroupRegistry.js'

/** 群组服务依赖。 */
export interface GroupServiceDependencies {
  database: Db
  channelRouter: ChannelRouter
  temporaryAgentGroupRegistry: Pick<
    TemporaryAgentGroupRegistryService,
    'registerTemporaryAgentWorkflowGroup' | 'excludeActiveTemporaryAgents' | 'listChildGroupIds' | 'deleteByGroupIds'
  >
}

// ── 类型定义 ──────────────────────────────────────────────

export type GroupSummary = {
  id: string
  name: string
  created_by: string | null
  created_at: number
  memberCount: number
}

export type GroupMember = {
  id: string
  name: string
  kind: string
  avatar: string | null
}

/** 含部门信息和可见性的群成员（聊天平台用） */
export type GroupMemberDetail = GroupMember & {
  depts: { id: string; name: string }[]
  canChat: boolean
}

export type InboundGroupEvent = {
  channel: Channel
  externalId?: string
}

export type CreateGroupWorkflowContext = {
  workflowInstanceId?: string
  stepId?: string
  ownerId?: string
  parentGroupId?: string
}

export function createGroupService(dependencies: GroupServiceDependencies) {
  const db = dependencies.database

  // ── 查询 ──────────────────────────────────────────────────

  /**
   * 查单个群组（未删除）。找不到返回 null。
   */
  async function getGroup(groupId: string): Promise<GroupRow | null> {
    const row = (await db
      .select()
      .from(groups)
      .where(and(eq(groups.id, groupId), isNull(groups.deleted_at))))[0]
    return row ?? null
  }

  /**
   * 查全部未删除群组列表，附带成员数，按创建时间升序。
   */
  async function listGroups(): Promise<GroupSummary[]> {
    const allGroups = await db
      .select()
      .from(groups)
      .where(isNull(groups.deleted_at))
      .orderBy(asc(groups.created_at))

    if (allGroups.length === 0) return []

    const groupIds = allGroups.map(g => g.id)
    const memberRows = await db
      .select({ group_id: groupMembers.group_id })
      .from(groupMembers)
      .where(inArray(groupMembers.group_id, groupIds))

    const countMap = new Map<string, number>()
    for (const row of memberRows) {
      countMap.set(row.group_id, (countMap.get(row.group_id) ?? 0) + 1)
    }

    return allGroups.map(g => ({
      id: g.id,
      name: g.name,
      created_by: g.created_by,
      created_at: g.created_at,
      memberCount: countMap.get(g.id) ?? 0,
    }))
  }

  /**
   * 查群组成员列表（过滤已软删除用户）。
   */
  async function getGroupMembers(groupId: string): Promise<GroupMember[]> {
    return db
      .select({ id: users.id, name: users.name, kind: users.kind, avatar: users.avatar })
      .from(users)
      .innerJoin(groupMembers, eq(groupMembers.user_id, users.id))
      .where(and(eq(groupMembers.group_id, groupId), isNull(users.deleted_at)))
  }

  /**
   * 判断某用户是否是群成员。
   */
  async function isGroupMember(groupId: string, userId: string): Promise<boolean> {
    const row = (await db
      .select({ user_id: groupMembers.user_id })
      .from(groupMembers)
      .where(and(eq(groupMembers.group_id, groupId), eq(groupMembers.user_id, userId)))
    )[0]
    return !!row
  }

  /**
   * 获取群组成员列表，含部门归属和对 viewerId 的可见性标记。
   * 内部复用 getGroupMembers，在其结果上叠加部门和可见性信息。
   */
  async function getGroupMembersWithDepts(
    groupId: string,
    viewerId: string,
    visibleIds: Set<string>,
  ): Promise<GroupMemberDetail[]> {
    const members = await getGroupMembers(groupId)
    if (members.length === 0) return []

    const memberIds = members.map(m => m.id)

    // 成员的部门归属（普通成员 + 部门负责人两种关系合并）
    const memberDeptRows = await db
      .select({ user_id: departmentMembers.user_id, dept_id: departments.id, dept_name: departments.name })
      .from(departmentMembers)
      .innerJoin(departments, eq(departments.id, departmentMembers.dept_id))
      .where(inArray(departmentMembers.user_id, memberIds))

    const leaderDeptRows = await db
      .select({ user_id: departments.leader_id, dept_id: departments.id, dept_name: departments.name })
      .from(departments)
      .where(inArray(departments.leader_id, memberIds))

    const deptMap = new Map<string, { id: string; name: string }[]>()
    for (const row of [...memberDeptRows, ...leaderDeptRows]) {
      if (!row.user_id) continue
      if (!deptMap.has(row.user_id)) deptMap.set(row.user_id, [])
      const list = deptMap.get(row.user_id)!
      if (!list.some(d => d.id === row.dept_id)) {
        list.push({ id: row.dept_id, name: row.dept_name })
      }
    }

    return members.map(m => ({
      ...m,
      depts: deptMap.get(m.id) ?? [],
      canChat: m.id === viewerId || m.kind === 'system' || visibleIds.has(m.id),
    }))
  }

  // ── 校验 ──────────────────────────────────────────────────

  /**
   * 校验 user_id 列表中所有用户存在且未软删除。
   * 返回缺失的 user_id 列表，为空则全部合法。
   */
  async function getMissingUsers(userIds: string[]): Promise<string[]> {
    if (userIds.length === 0) return []
    const existing = await db
      .select({ id: users.id })
      .from(users)
      .where(and(inArray(users.id, userIds), isNull(users.deleted_at)))
    const existingSet = new Set(existing.map(u => u.id))
    return userIds.filter(id => !existingSet.has(id))
  }

  // ── 写操作 ────────────────────────────────────────────────

  /**
   * 创建群组并写入初始成员。
   * - id：可选，不传则自动生成（nanoid）；admin 接口允许指定自定义 id
   * - memberIds：已去重；调用方负责将创建人放入列表（如需自动入群）
   */
  async function createGroup(params: {
    id?: string
    name: string
    createdBy: string | null
    memberIds: string[]
    inboundEvent?: InboundGroupEvent
    workflowContext?: CreateGroupWorkflowContext
  }): Promise<{ groupId: string; memberCount: number; channelGroupId: string | null }> {
    const { name, createdBy } = params
    const workflowContext = params.workflowContext
    // 只有实例级父群没有 step/owner/parent，其成员需要排除临时 Agent。
    const isWorkflowParent = Boolean(
      workflowContext?.workflowInstanceId?.trim()
      && !workflowContext.stepId?.trim()
      && !workflowContext.ownerId?.trim()
      && !workflowContext.parentGroupId?.trim(),
    )
    const memberIds = isWorkflowParent
      ? await dependencies.temporaryAgentGroupRegistry.excludeActiveTemporaryAgents(params.memberIds)
      : params.memberIds

    // 入站事件（外部渠道 → sabio）已经在渠道侧发生过，服务层只做 sabio 本地同步；
    // 非入站且创建人是 agent 时，才按渠道优先级先调用外部渠道。
    // 群成员中没有 person 时跳过外部渠道（纯内部群无需同步到飞书等外部平台）。
    const hasPersonMember = memberIds.length > 0 && (
      await db
        .select({ id: users.id })
        .from(users)
        .where(and(inArray(users.id, memberIds), eq(users.kind, 'person'), isNull(users.deleted_at)))
        .limit(1)
    ).length > 0
    const agentId = (params.inboundEvent || !hasPersonMember) ? null : await resolveAgentForChannelRoute(createdBy)
    let adapter = null as Awaited<ReturnType<typeof resolveGroupAdapter>>
    let channelGroupId: string | null = null
    if (agentId) {
      adapter = await resolveGroupAdapter()
      if (adapter) {
        try {
          channelGroupId = await adapter.createGroup({ agentId, name, memberIds })
        } catch (err) {
          console.warn('[group.createGroup] external channel createGroup failed, fallback to sabio group', {
            channel: adapter.channel,
            agentId,
            name,
            err,
          })
          adapter = null
        }
      }
    }

    const bindingChannel = adapter?.channel ?? params.inboundEvent?.channel ?? null
    const bindingExternalId = channelGroupId ?? params.inboundEvent?.externalId ?? null
    if (bindingChannel && bindingExternalId) {
      // channel_bindings 是双向一对一映射：
      //   sabio owner -> channel external_id 由唯一键保护；
      //   channel external_id -> sabio owner 也必须先查重，避免重复入站事件创建多个 sabio 群。
      const existingBinding = (
        await db
          .select({ owner_id: channelBindings.owner_id })
          .from(channelBindings)
          .where(and(
            eq(channelBindings.owner_type, 'group'),
            eq(channelBindings.channel, bindingChannel),
            eq(channelBindings.external_id, bindingExternalId),
          ))
          .limit(1)
      )[0]
      if (existingBinding) {
        await maybeRegisterTemporaryAgentWorkflowGroup(existingBinding.owner_id, params.workflowContext)
        return {
          groupId: existingBinding.owner_id,
          memberCount: await getGroupMemberCount(existingBinding.owner_id),
          channelGroupId: bindingExternalId,
        }
      }
    }

    const groupId = params.id ?? nanoid()
    const createdAt = Date.now()
    // 建群、初始成员与版本原子写入；新群行由 INSERT 加锁，包括空群也生成版本。
    await db.transaction(async (transaction) => {
      await lockGroupMemberUsers(transaction, memberIds)
      await transaction.insert(groups).values({ id: groupId, name, created_by: createdBy, created_at: createdAt })
      if (memberIds.length > 0) {
        await transaction.insert(groupMembers).values(
          memberIds.map(uid => ({ group_id: groupId, user_id: uid }))
        )
      }
      await refreshGroupMemberVersions(transaction, [groupId])
    }, { isolationLevel: 'read committed' })
    // 写入入群时间作为初始已读时间点（避免历史消息被算作未读）。
    // 出站走外部渠道时，外部渠道已经完成触达，这里只落 sabio 库，不走 sabio WS 推送链路；
    // 入站事件需要模拟 sabio 群事件，仍然广播给成员，让 agent 通过 SDK 收到变更。
    for (const uid of memberIds) {
      await upsertReadStatusForJoin(uid, groupId, createdAt)
      if (!channelGroupId) {
        broadcast([uid], { type: 'member_joined', groupId, groupName: name, userId: uid })
      }
    }

    if (bindingChannel && bindingExternalId) {
      await db.insert(channelBindings).values({
        id: nanoid(),
        owner_type: 'group',
        owner_id: groupId,
        channel: bindingChannel,
        external_id: bindingExternalId,
        config: { name },
        created_at: createdAt,
        updated_at: createdAt,
      }).onDuplicateKeyUpdate({
        set: { config: { name }, updated_at: createdAt },
      })
    }

    await maybeRegisterTemporaryAgentWorkflowGroup(groupId, params.workflowContext)

    return { groupId, memberCount: memberIds.length, channelGroupId }
  }

  /**
   * WFE 创建 per-step 自动小群时可随 createGroup 传入 workflowContext。
   *
   * 这里不改变普通建群语义：缺少任一上下文字段时直接跳过；owner 不是临时 agent
   * 时 registerTemporaryAgentWorkflowGroup 也会返回 false，不写 temporary_agent_groups。
   * 成功登记后，后续 WFE 派发/提醒消息可按 source_key + temporary_agent_id 复用该自动小群。
   */
  async function maybeRegisterTemporaryAgentWorkflowGroup(
    groupId: string,
    workflowContext?: CreateGroupWorkflowContext,
  ): Promise<void> {
    const workflowInstanceId = workflowContext?.workflowInstanceId?.trim()
    const stepId = workflowContext?.stepId?.trim()
    const ownerId = workflowContext?.ownerId?.trim()
    if (!workflowInstanceId || !stepId || !ownerId) return

    await dependencies.temporaryAgentGroupRegistry.registerTemporaryAgentWorkflowGroup({
      groupId,
      workflowInstanceId,
      stepId,
      ownerId,
      parentGroupId: workflowContext?.parentGroupId,
    })
  }

  /**
   * 更新群组名称。
   */
  async function updateGroupName(groupId: string, name: string, updatedBy?: string | null, inboundEvent?: InboundGroupEvent): Promise<void> {
    // 入站事件只同步 sabio 本地数据；非入站且操作者是 agent 时，先同步外部渠道。
    const agentId = inboundEvent ? null : await resolveAgentForChannelRoute(updatedBy)
    if (agentId) {
      const adapter = await resolveGroupAdapter()
      if (adapter) {
        try {
          await adapter.updateGroup({ agentId, sabioGroupId: groupId, name })
        } catch (err) {
          console.warn('[group.updateGroupName] external channel updateGroup failed, fallback to sabio group', {
            channel: adapter.channel,
            agentId,
            groupId,
            name,
            err,
          })
        }
      }
    }
    await db.update(groups).set({ name }).where(eq(groups.id, groupId))
  }

  /**
   * 批量添加群组成员（幂等，重复加入不报错）。
   * 写入后广播 member_joined 给每个新成员。
   */
  async function addGroupMembers(groupId: string, userIds: string[], groupName?: string, updatedBy?: string | null, inboundEvent?: InboundGroupEvent): Promise<void> {
    if (userIds.length === 0) return
    // 入站事件跳过外部渠道调用，但保留 sabio WS 推送；出站外部渠道成功则只落库不推送。
    const agentId = inboundEvent ? null : await resolveAgentForChannelRoute(updatedBy)
    let routedToExternalChannel = false
    if (agentId) {
      const adapter = await resolveGroupAdapter()
      if (adapter) {
        try {
          await adapter.addMembers({ agentId, sabioGroupId: groupId, memberIds: userIds })
          routedToExternalChannel = true
        } catch (err) {
          console.warn('[group.addGroupMembers] external channel addMembers failed, fallback to sabio group', {
            channel: adapter.channel,
            agentId,
            groupId,
            memberIds: userIds,
            err,
          })
        }
      }
    }
    const joinedAt = Date.now()
    // 成员关系与版本同事务更新；READ COMMITTED 确保等锁后重算不会使用旧成员快照。
    await db.transaction(async (transaction) => {
      await lockGroupMemberUsers(transaction, userIds)
      await lockGroupVersions(transaction, [groupId])
      await transaction.insert(groupMembers)
        .values(userIds.map(uid => ({ group_id: groupId, user_id: uid })))
        .onDuplicateKeyUpdate({ set: { joined_at: joinedAt } })
      await refreshGroupMemberVersions(transaction, [groupId])
    }, { isolationLevel: 'read committed' })
    // 写入入群时间作为初始已读时间点（避免历史消息被算作未读）+ 广播入群事件
    const name = groupName ?? (await getGroup(groupId))?.name ?? ''
    for (const uid of userIds) {
      await upsertReadStatusForJoin(uid, groupId, joinedAt)
      if (!routedToExternalChannel) {
        broadcast([uid], { type: 'member_joined', groupId, groupName: name, userId: uid })
      }
    }
  }

  /**
   * 批量移除群组成员。
   * 写入后广播 member_left 给每个被移除成员。
   */
  async function removeGroupMembers(groupId: string, userIds: string[], updatedBy?: string | null, inboundEvent?: InboundGroupEvent): Promise<void> {
    if (userIds.length === 0) return
    // 入站事件跳过外部渠道调用，但保留 sabio WS 推送；出站外部渠道成功则只落库不推送。
    const agentId = inboundEvent ? null : await resolveAgentForChannelRoute(updatedBy)
    let routedToExternalChannel = false
    if (agentId) {
      const adapter = await resolveGroupAdapter()
      if (adapter) {
        try {
          await adapter.removeMembers({ agentId, sabioGroupId: groupId, memberIds: userIds })
          routedToExternalChannel = true
        } catch (err) {
          console.warn('[group.removeGroupMembers] external channel removeMembers failed, fallback to sabio group', {
            channel: adapter.channel,
            agentId,
            groupId,
            memberIds: userIds,
            err,
          })
        }
      }
    }
    // 退群同样需要串行更新版本，避免并发加人/退群后版本与实际成员不一致。
    await db.transaction(async (transaction) => {
      await lockGroupMemberUsers(transaction, userIds)
      await lockGroupVersions(transaction, [groupId])
      await transaction.delete(groupMembers).where(
        and(eq(groupMembers.group_id, groupId), inArray(groupMembers.user_id, userIds))
      )
      await refreshGroupMemberVersions(transaction, [groupId])
    }, { isolationLevel: 'read committed' })
    await deleteGroupReadStatusForUsers(groupId, userIds)
    // 广播出群事件
    if (!routedToExternalChannel) {
      for (const uid of userIds) {
        broadcast([uid], { type: 'member_left', groupId, userId: uid })
      }
    }
  }

  /**
   * 移除单个群组成员。
   * 写入后广播 member_left 给被移除成员。
   */
  async function removeGroupMember(groupId: string, userId: string, updatedBy?: string | null, inboundEvent?: InboundGroupEvent): Promise<void> {
    await removeGroupMembers(groupId, [userId], updatedBy, inboundEvent)
  }

  /**
   * 软删除群组（批量）。
   * 解散前先查各群成员，解散后广播 member_left 事件。
   */
  async function softDeleteGroups(groupIds: string[], updatedBy?: string | null, inboundEvent?: InboundGroupEvent): Promise<void> {
    if (groupIds.length === 0) return

    // 临时任务小群属于触发它的父级沟通群；删除父群时必须先将所有子群纳入同一批清理。
    const rootGroupIds = new Set(groupIds)
    const targetGroupIds = new Set(rootGroupIds)
    const descendantLevels: string[][] = []
    let parentGroupIds = [...rootGroupIds]
    while (parentGroupIds.length > 0) {
      const nextParentGroupIds = (await dependencies.temporaryAgentGroupRegistry.listChildGroupIds(parentGroupIds))
        .filter(groupId => !targetGroupIds.has(groupId))
      for (const groupId of nextParentGroupIds) targetGroupIds.add(groupId)
      if (nextParentGroupIds.length > 0) descendantLevels.push(nextParentGroupIds)
      parentGroupIds = nextParentGroupIds
    }
    const resolvedGroupIds = [
      ...descendantLevels.reverse().flat(),
      ...rootGroupIds,
    ]

    // 入站事件跳过外部渠道调用，但保留 sabio WS 推送；出站外部渠道成功则只软删不推送。
    const agentId = inboundEvent ? null : await resolveAgentForChannelRoute(updatedBy)
    const routedGroupIds = new Set<string>()
    if (agentId) {
      const adapter = await resolveGroupAdapter()
      if (adapter) {
        for (const groupId of resolvedGroupIds) {
          try {
            await adapter.dissolveGroup({ agentId, sabioGroupId: groupId })
            routedGroupIds.add(groupId)
          } catch (err) {
            console.warn('[group.softDeleteGroups] external channel dissolveGroup failed, fallback to sabio group', {
              channel: adapter.channel,
              agentId,
              groupId,
              err,
            })
          }
        }
      }
    }

    // 解散前记录各群成员（用于解散后广播）
    const memberRows = await db
      .select({ group_id: groupMembers.group_id, user_id: groupMembers.user_id })
      .from(groupMembers)
      .where(inArray(groupMembers.group_id, resolvedGroupIds))

    // 按群 id 建立成员 map
    const membersMap = new Map<string, string[]>()
    for (const row of memberRows) {
      if (!membersMap.has(row.group_id)) membersMap.set(row.group_id, [])
      membersMap.get(row.group_id)!.push(row.user_id)
    }

    await db.update(groups)
      .set({ deleted_at: Date.now() })
      .where(and(inArray(groups.id, resolvedGroupIds), isNull(groups.deleted_at)))

    await deleteGroupReadStatusByGroupIds(resolvedGroupIds)
    await dependencies.temporaryAgentGroupRegistry.deleteByGroupIds(resolvedGroupIds)

    // 解散后逐成员广播 member_left
    for (const groupId of resolvedGroupIds) {
      if (routedGroupIds.has(groupId)) continue
      const members = membersMap.get(groupId) ?? []
      for (const uid of members) {
        broadcast([uid], { type: 'member_left', groupId, userId: uid })
      }
    }
  }

  // ── 渠道路由辅助 ─────────────────────────────────────────────────────────────
  //
  // 注意：群操作不依赖 ChannelRouter.route()（那个是消息路由），
  //       而是通过 ChannelRouter.routeGroupOperation() 复用渠道优先级选择逻辑。

  /** 按优先级找第一个有注册的 adapter（群操作不需要消息路由的 isAvailable 检查） */
  async function resolveGroupAdapter() {
    try {
      return await dependencies.channelRouter.routeGroupOperation()
    } catch {
      return null
    }
  }

  /** 仅 Agent 主动发起的群操作参与渠道路由。 */
  async function resolveAgentForChannelRoute(userId?: string | null): Promise<string | null> {
    if (!userId) return null
    const row = (
      await db
        .select({ kind: users.kind })
        .from(users)
        .where(and(eq(users.id, userId), isNull(users.deleted_at)))
        .limit(1)
    )[0]
    return row?.kind === 'agent' ? userId : null
  }

  /** 查询指定群组的成员数量。 */
  async function getGroupMemberCount(groupId: string): Promise<number> {
    const rows = await db
      .select({ user_id: groupMembers.user_id })
      .from(groupMembers)
      .where(eq(groupMembers.group_id, groupId))
    return rows.length
  }

  return {
    getGroup,
    listGroups,
    getGroupMembers,
    isGroupMember,
    getGroupMembersWithDepts,
    getMissingUsers,
    createGroup,
    updateGroupName,
    addGroupMembers,
    removeGroupMembers,
    removeGroupMember,
    softDeleteGroups,
  }
}

/** 群组服务类型。 */
export type GroupService = ReturnType<typeof createGroupService>
