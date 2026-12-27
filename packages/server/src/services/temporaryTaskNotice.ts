import { appendSabioMeta, buildSabioMeta, findSabioMeta } from '@sanguinius/sabio-client-sdk'

/** 临时成员轻量任务消息使用的 Sabio Meta 命名空间。 */
export const TEMPORARY_TASK_NOTICE_META_NAMESPACE = 'temporary-task'

/** 临时成员轻量任务消息携带的结构化上下文。 */
export interface TemporaryTaskNoticeMeta {
  workflowInstanceId: string
  stepId: string
  taskGroupId: string
  temporaryAgentId: string
  taskGroupName?: string
  temporaryAgentName?: string
}

/** 为轻量任务正文追加可供各渠道识别的隐藏 metadata。 */
export function appendTemporaryTaskNoticeMeta(
  content: string,
  metadata: TemporaryTaskNoticeMeta,
): string {
  return appendSabioMeta(content, buildSabioMeta({
    namespace: TEMPORARY_TASK_NOTICE_META_NAMESPACE,
    version: 1,
    fields: {
      workflowInstanceId: metadata.workflowInstanceId,
      stepId: metadata.stepId,
      taskGroupId: metadata.taskGroupId,
      temporaryAgentId: metadata.temporaryAgentId,
      taskGroupName: metadata.taskGroupName,
      temporaryAgentName: metadata.temporaryAgentName,
    },
  }))
}

/** 从消息正文解析轻量任务 metadata；关键字段缺失时返回 null。 */
export function parseTemporaryTaskNoticeMeta(content: string): TemporaryTaskNoticeMeta | null {
  const meta = findSabioMeta(content, TEMPORARY_TASK_NOTICE_META_NAMESPACE, 1)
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
