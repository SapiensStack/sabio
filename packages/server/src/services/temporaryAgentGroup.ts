import { and, eq, isNull } from 'drizzle-orm'
import type { Db } from '../db/index.js'
import { temporaryAgentGroups, users } from '../db/schema.js'
import type { ParsedWfeMessageContext } from './wfeMessageContext.js'
import type { WfeStepTeamchatContext } from './wfeWorkflowInfo.js'
import { TemporaryAgentGroupConflictError, type TemporaryAgentGroupRegistryService } from './temporaryAgentGroupRegistry.js'

export { TemporaryAgentGroupConflictError }

/** 临时 Agent 群组服务依赖。 */
export interface TemporaryAgentGroupServiceDependencies {
  database: Db
  group: Pick<import('./group.js').GroupService, 'createGroup'>
  wfeWorkflowInfo: Pick<import('./wfeWorkflowInfo.js').WfeWorkflowInfoService, 'fetchWfeStepTeamchatContext'>
  temporaryAgentGroupRegistry: Pick<TemporaryAgentGroupRegistryService, 'isTemporaryAgent'>
}

export type TemporaryAgentWorkflowContext = ParsedWfeMessageContext & {
  ownerId: string
}

/** 生成本期约定的 workflow source_key：workflowInstanceId:stepId。 */
function temporaryAgentSourceKey(ctx: TemporaryAgentWorkflowContext): string {
  return `${ctx.workflowInstanceId}:${ctx.stepId}`
}

export function createTemporaryAgentGroupService(dependencies: TemporaryAgentGroupServiceDependencies) {
  const db = dependencies.database
  /**
   * 为临时 agent workflow 消息解析最终任务小群。
   *
   * 当前没有可靠的 WFE group 策略输入，因此只按 source_key + temporary_agent_id
   * 创建或复用临时任务小群，并把完整消息重定向过去。
   */
  async function resolveTemporaryAgentTaskGroup(params: {
    originalGroupId: string
    context: TemporaryAgentWorkflowContext
    createdBy: string
    wfeContext?: WfeStepTeamchatContext | null
  }): Promise<{ taskGroupId: string; originalGroupId: string; created: boolean; redirected: boolean; context: TemporaryAgentWorkflowContext }> {
    const { originalGroupId, context } = params

    const originalTemporaryGroup = (await db
      .select()
      .from(temporaryAgentGroups)
      .where(and(
        eq(temporaryAgentGroups.group_id, originalGroupId),
        eq(temporaryAgentGroups.temporary_agent_id, context.ownerId),
      ))
      .limit(1))[0]
    if (originalTemporaryGroup) return { taskGroupId: originalGroupId, originalGroupId, created: false, redirected: false, context }

    const sourceKey = temporaryAgentSourceKey(context)

    const existing = (await db
      .select()
      .from(temporaryAgentGroups)
      .where(and(
        eq(temporaryAgentGroups.source_key, sourceKey),
        eq(temporaryAgentGroups.temporary_agent_id, context.ownerId),
      ))
      .limit(1))[0]
    if (existing) return { taskGroupId: existing.group_id, originalGroupId, created: false, redirected: existing.group_id !== originalGroupId, context }

    const wfeContext = params.wfeContext ?? await dependencies.wfeWorkflowInfo.fetchWfeStepTeamchatContext({
      workflowInstanceId: context.workflowInstanceId,
      stepId: context.stepId,
      ownerId: context.ownerId,
    })
    const taskGroupName = await buildTaskGroupName(context, wfeContext)
    const memberIds = await buildTaskGroupMembers(context, params.createdBy, wfeContext)
    const { groupId } = await dependencies.group.createGroup({
      name: taskGroupName,
      createdBy: params.createdBy,
      memberIds,
      workflowContext: {
        workflowInstanceId: context.workflowInstanceId,
        stepId: context.stepId,
        ownerId: context.ownerId,
        parentGroupId: originalGroupId,
      },
    })
    return { taskGroupId: groupId, originalGroupId, created: true, redirected: groupId !== originalGroupId, context }
  }

  /**
   * 构造临时任务小群成员。
   *
   * 优先复用 WFE 自动小群成员规则；WFE 查询失败时降级为最小成员集：WFE/发送者 + 临时 owner。
   */
  async function buildTaskGroupMembers(
    ctx: TemporaryAgentWorkflowContext,
    fallbackCreatedBy: string,
    wfeContext: WfeStepTeamchatContext | null,
  ): Promise<string[]> {
    const ids = new Set<string>()
    ids.add(ctx.ownerId)
    ids.add(fallbackCreatedBy)
    if (wfeContext?.createdBy) ids.add(wfeContext.createdBy)
    if (wfeContext?.requirementFrom) ids.add(wfeContext.requirementFrom)
    for (const id of wfeContext?.memberIds ?? []) ids.add(id)

    const existingIds = await db
      .select({ id: users.id })
      .from(users)
      .where(isNull(users.deleted_at))
      .catch(async () => [])
    const existing = new Set(existingIds.map(row => row.id))
    return [...ids].filter(id => existing.has(id))
  }

  async function buildTaskGroupName(
    ctx: TemporaryAgentWorkflowContext,
    wfeContext: WfeStepTeamchatContext | null,
  ): Promise<string> {
    const workflowName = wfeContext?.workflowName?.trim() || ctx.workflowInstanceId
    const stepName = wfeContext?.stepName?.trim() || ctx.stepId
    return `${workflowName} / ${stepName} / ${await getUserName(ctx.ownerId)}`
  }

  /** 读取用户展示名，群名组装失败时回退到 userId。 */
  async function getUserName(userId: string): Promise<string> {
    const row = (await db.select({ name: users.name }).from(users).where(eq(users.id, userId)).limit(1))[0]
    return row?.name || userId
  }

  return {
    isTemporaryAgent: dependencies.temporaryAgentGroupRegistry.isTemporaryAgent,
    TemporaryAgentGroupConflictError,
    resolveTemporaryAgentTaskGroup,
  }
}

/** 临时 Agent 群组服务类型。 */
export type TemporaryAgentGroupService = ReturnType<typeof createTemporaryAgentGroupService>
