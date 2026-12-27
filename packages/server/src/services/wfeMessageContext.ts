import { findSabioMeta } from '@sanguinius/sabio-client-sdk'

const WFE_INSTANCE_RE = /"instanceId"\s*:\s*"([^"]+)"/
const WFE_STEP_RE = /"stepId"\s*:\s*"([^"]+)"/
const WFE_TYPE_RE = /"type"\s*:\s*"(task|review)"/
const WFE_SELF_RE = /@(\S+)\s+\{/

export type ParsedWfeMessageContext = {
  workflowInstanceId: string
  stepId: string
  stepType: 'task' | 'review'
  selfName: string
}

/**
 * 先解析 Sabio meta，失败后再按旧正文规则解析 instanceId / stepId / type / selfName。
 *
 * 新协议只要能拿到 sabio://wfe/v1? 的 meta，就优先使用；
 * 旧消息继续兼容 [wfe] + JSON 示例行的正则解析。
 */
export function parseWfeMessageContext(content: string): ParsedWfeMessageContext | null {
  const meta = findSabioMeta(content, 'wfe', 1)
  if (meta) {
    const stepType = meta.fields.type === 'review' ? 'review' : meta.fields.type === 'task' ? 'task' : null
    const instanceId = meta.fields.instanceId
    const stepId = meta.fields.stepId
    if (stepType && instanceId && stepId) {
      return {
        workflowInstanceId: instanceId,
        stepId,
        stepType,
        selfName: meta.fields.selfName ?? '',
      }
    }
  }

  if (!content.includes('[wfe]')) return null

  const instance = WFE_INSTANCE_RE.exec(content)
  const step = WFE_STEP_RE.exec(content)
  if (!instance || !step) return null

  const type = WFE_TYPE_RE.exec(content)
  const self = WFE_SELF_RE.exec(content)
  return {
    workflowInstanceId: instance[1],
    stepId: step[1],
    stepType: type?.[1] === 'review' ? 'review' : 'task',
    selfName: self?.[1] ?? '',
  }
}
