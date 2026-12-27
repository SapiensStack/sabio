/**
 * 飞书卡片动作分发规则。
 *
 * 识别 onboarding 动作，并将需要 IO 的卡片提交移出 ACK 路径，不依赖渠道或数据库运行时。
 */
import {
  FEISHU_ONBOARDING_CARD_PROTOCOL,
  feishuCardActionToReply,
} from './feishuOnboardingCard.js'

export interface FeishuCardActionBackgroundOptions {
  actionKey: string
  inFlight: Set<string>
  process: () => Promise<Record<string, unknown> | null>
  updateCard: (card: Record<string, unknown>) => Promise<void>
  notifyFailure: (accepted: boolean) => Promise<void>
  logFailure: (stage: 'process' | 'update' | 'notify', error: unknown) => void
}

export function buildFeishuCardActionStatusCard(state: 'processing' | 'failed'): Record<string, unknown> {
  const processing = state === 'processing'
  return {
    schema: '2.0',
    config: { update_multi: true },
    header: {
      title: { tag: 'plain_text', content: processing ? '表单处理中' : '表单处理未完成' },
      template: processing ? 'blue' : 'red',
    },
    body: {
      elements: [{
        tag: 'markdown',
        content: processing
          ? '已收到，正在处理，请勿重复提交。'
          : '处理失败或结果未确认，请查看会话中的提示，确认结果后联系 Agent 重新发起交互。',
      }],
    },
  }
}

export function dispatchFeishuCardActionInBackground(options: FeishuCardActionBackgroundOptions) {
  if (options.inFlight.has(options.actionKey)) {
    return { toast: { type: 'info', content: '正在处理，请勿重复提交' } }
  }

  options.inFlight.add(options.actionKey)
  setImmediate(() => {
    void (async () => {
      let accepted = false
      let stage: 'process' | 'update' = 'process'
      try {
        const card = await options.process()
        accepted = card !== null
        stage = 'update'
        await options.updateCard(card ?? buildFeishuCardActionStatusCard('failed'))
      } catch (error) {
        options.logFailure(stage, error)
        if (stage === 'process') {
          try {
            await options.updateCard(buildFeishuCardActionStatusCard('failed'))
          } catch (updateError) {
            options.logFailure('update', updateError)
          }
        }
        try {
          await options.notifyFailure(accepted)
        } catch (notificationError) {
          options.logFailure('notify', notificationError)
        }
      } finally {
        options.inFlight.delete(options.actionKey)
      }
    })()
  })
  return {
    toast: { type: 'info', content: '已收到，正在处理' },
    card: { type: 'raw', data: buildFeishuCardActionStatusCard('processing') },
  }
}

/** 可快速 ACK 并转入后台处理的 onboarding 卡片动作。 */
export interface FeishuOnboardingCardActionDispatch {
  parsed: NonNullable<ReturnType<typeof feishuCardActionToReply>>
  sessionId: string
  step: string
  actionName: string
  actionKey: string
}

/** 识别 onboarding 卡片动作，并生成同一会话步骤的并发去重键。 */
export function parseFeishuOnboardingCardActionDispatch(
  agentId: string,
  data: Record<string, unknown>,
): FeishuOnboardingCardActionDispatch | null {
  const action = data.action as Record<string, unknown> | undefined
  const value = action?.value as Record<string, unknown> | undefined
  const protocol = typeof value?.protocol === 'string' ? value.protocol : undefined
  if (!action || (protocol !== FEISHU_ONBOARDING_CARD_PROTOCOL && protocol !== undefined)) return null

  const parsed = feishuCardActionToReply(action)
  if (!parsed) return null

  const sessionId = typeof value?.session_id === 'string' ? value.session_id : 'unknown'
  const step = typeof value?.step === 'string' ? value.step : 'unknown'
  const actionName = typeof value?.action === 'string' ? value.action : 'unknown'
  return {
    parsed,
    sessionId,
    step,
    actionName,
    actionKey: `${agentId}:${sessionId}:${step}`,
  }
}
