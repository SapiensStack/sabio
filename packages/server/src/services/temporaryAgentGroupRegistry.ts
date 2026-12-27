import { and, eq, inArray, isNull } from 'drizzle-orm'
import { nanoid } from 'nanoid'
import type { Db } from '../db/index.js'
import { agentLeases, temporaryAgentGroups } from '../db/schema.js'

/** 临时 Agent 群组注册服务依赖。 */
export interface TemporaryAgentGroupRegistryServiceDependencies {
  database: Db
}

export class TemporaryAgentGroupConflictError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'TemporaryAgentGroupConflictError'
  }
}

/** 创建临时 Agent 群组注册服务。 */
export function createTemporaryAgentGroupRegistryService(
  dependencies: TemporaryAgentGroupRegistryServiceDependencies,
) {
  const db = dependencies.database

  /**
   * 判断 userId 是否为临时 agent。
   *
   * 临时身份只看 agent_leases.user_id；activeOnly=true 时额外要求 released_at 为空。
   */
  async function isTemporaryAgent(userId: string, opts: { activeOnly?: boolean } = {}): Promise<boolean> {
    const conditions = [eq(agentLeases.user_id, userId)]
    if (opts.activeOnly) conditions.push(isNull(agentLeases.released_at))
    const row = (await db
      .select({ user_id: agentLeases.user_id })
      .from(agentLeases)
      .where(and(...conditions))
      .limit(1))[0]
    return !!row
  }

  /** 从候选群成员中移除尚未释放的临时 Agent，并保持原有成员顺序。 */
  async function excludeActiveTemporaryAgents(userIds: string[]): Promise<string[]> {
    if (userIds.length === 0) return []
    const rows = await db
      .select({ userId: agentLeases.user_id })
      .from(agentLeases)
      .where(and(
        inArray(agentLeases.user_id, userIds),
        isNull(agentLeases.released_at),
      ))
    const temporaryAgentIds = new Set(rows.map(row => row.userId))
    return userIds.filter(userId => !temporaryAgentIds.has(userId))
  }

  /**
   * 登记临时 agent 与沟通群的映射。
   *
   * 幂等规则：
   * - 同一个 groupId 已映射到同一个 source/agent：直接返回；
   * - 同一个 groupId 或 source/agent 指向不同对象：拒绝覆盖，避免消息误投。
   */
  async function registerTemporaryAgentGroup(params: {
    groupId: string
    temporaryAgentId: string
    sourceKey: string
    parentGroupId?: string | null
  }): Promise<void> {
    const existingByGroup = (await db
      .select()
      .from(temporaryAgentGroups)
      .where(eq(temporaryAgentGroups.group_id, params.groupId))
      .limit(1))[0]
    if (existingByGroup) {
      if (
        existingByGroup.temporary_agent_id !== params.temporaryAgentId
        || existingByGroup.source_key !== params.sourceKey
        || existingByGroup.parent_group_id !== (params.parentGroupId ?? null)
      ) {
        throw new TemporaryAgentGroupConflictError(
          `temporary group ${params.groupId} already maps to ${existingByGroup.temporary_agent_id}/${existingByGroup.source_key}`
        )
      }
      return
    }

    const existingBySource = (await db
      .select()
      .from(temporaryAgentGroups)
      .where(and(
        eq(temporaryAgentGroups.source_key, params.sourceKey),
        eq(temporaryAgentGroups.temporary_agent_id, params.temporaryAgentId),
      ))
      .limit(1))[0]
    if (existingBySource) {
      if (
        existingBySource.group_id !== params.groupId
        || existingBySource.parent_group_id !== (params.parentGroupId ?? null)
      ) {
        throw new TemporaryAgentGroupConflictError(
          `temporary source ${params.sourceKey}/${params.temporaryAgentId} already maps to ${existingBySource.group_id}`
        )
      }
      return
    }

    await db.insert(temporaryAgentGroups).values({
      id: `tag_${nanoid(16)}`,
      temporary_agent_id: params.temporaryAgentId,
      group_id: params.groupId,
      parent_group_id: params.parentGroupId ?? null,
      source_key: params.sourceKey,
      created_at: Date.now(),
    })
  }

  /** 查询指定父群直接派生出的临时任务小群。 */
  async function listChildGroupIds(parentGroupIds: string[]): Promise<string[]> {
    if (parentGroupIds.length === 0) return []
    const rows = await db
      .select({ groupId: temporaryAgentGroups.group_id })
      .from(temporaryAgentGroups)
      .where(inArray(temporaryAgentGroups.parent_group_id, parentGroupIds))
    return [...new Set(rows.map(row => row.groupId))]
  }

  /** 删除已解散群对应的临时成员路由映射。 */
  async function deleteByGroupIds(groupIds: string[]): Promise<void> {
    if (groupIds.length === 0) return
    await db.delete(temporaryAgentGroups)
      .where(inArray(temporaryAgentGroups.group_id, groupIds))
  }

  async function registerTemporaryAgentWorkflowGroup(params: {
    groupId: string
    workflowInstanceId: string
    stepId: string
    ownerId: string
    parentGroupId?: string
  }): Promise<boolean> {
    if (!await isTemporaryAgent(params.ownerId, { activeOnly: true })) return false
    await registerTemporaryAgentGroup({
      groupId: params.groupId,
      temporaryAgentId: params.ownerId,
      parentGroupId: params.parentGroupId,
      sourceKey: `${params.workflowInstanceId}:${params.stepId}`,
    })
    return true
  }

  return {
    isTemporaryAgent,
    excludeActiveTemporaryAgents,
    listChildGroupIds,
    deleteByGroupIds,
    registerTemporaryAgentGroup,
    registerTemporaryAgentWorkflowGroup,
  }
}

/** 临时 Agent 群组注册服务公开 API。 */
export type TemporaryAgentGroupRegistryService = ReturnType<typeof createTemporaryAgentGroupRegistryService>
