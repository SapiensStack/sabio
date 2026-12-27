import { findSabioMeta } from '@sanguinius/sabio-client-sdk'

/** 临时成员轻量任务消息携带的结构化上下文。 */
export interface TemporaryTaskNoticeMeta {
  workflowInstanceId: string
  stepId: string
  taskGroupId: string
  temporaryAgentId: string
  taskGroupName?: string
  temporaryAgentName?: string
}

/** 从消息正文解析轻量任务 metadata；关键字段缺失时返回 null。 */
export function parseTemporaryTaskNoticeMeta(content: string): TemporaryTaskNoticeMeta | null {
  const meta = findSabioMeta(content, 'temporary-task', 1)
  if (!meta) return null

  const workflowInstanceId = meta.fields.workflowInstanceId?.trim()
  const stepId = meta.fields.stepId?.trim()
  const taskGroupId = meta.fields.taskGroupId?.trim()
  const temporaryAgentId = meta.fields.temporaryAgentId?.trim()
  if (!workflowInstanceId || !stepId || !taskGroupId || !temporaryAgentId) return null

  const taskGroupName = meta.fields.taskGroupName?.trim()
  const temporaryAgentName = meta.fields.temporaryAgentName?.trim()
  return {
    workflowInstanceId,
    stepId,
    taskGroupId,
    temporaryAgentId,
    ...(taskGroupName ? { taskGroupName } : {}),
    ...(temporaryAgentName ? { temporaryAgentName } : {}),
  }
}
