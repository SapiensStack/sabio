/** 飞书 onboarding 卡片快速 ACK 分发规则测试。 */
import assert from 'node:assert/strict'
import test from 'node:test'
import {
  parseFeishuOnboardingCardActionDispatch,
} from '../src/channel/providers/feishu/ui/feishuCardActionDispatch.js'

/** 构造带协议元数据的飞书卡片回调。 */
function createCardAction(protocol: string | undefined, action = 'confirm_yes'): Record<string, unknown> {
  return {
    action: {
      value: {
        ...(protocol ? { protocol } : {}),
        session_id: 'onboard_test',
        step: 'feishu_group_collaboration',
        action,
      },
    },
  }
}

test('onboarding 卡片生成会话步骤级去重键并返回 ACK 卡片', () => {
  const result = parseFeishuOnboardingCardActionDispatch(
    'agent-1',
    createCardAction('onboarding'),
  )

  assert.ok(result)
  assert.equal(result.actionKey, 'agent-1:onboard_test:feishu_group_collaboration')
  assert.equal(result.sessionId, 'onboard_test')
  assert.equal(result.step, 'feishu_group_collaboration')
  assert.equal(result.actionName, 'confirm_yes')
  assert.ok(result.parsed.ackCard)
})

test('旧 onboarding 卡片仍可快速分发，权限卡片与未知动作不进入该路径', () => {
  assert.ok(parseFeishuOnboardingCardActionDispatch('agent-1', createCardAction(undefined)))
  assert.equal(
    parseFeishuOnboardingCardActionDispatch('agent-1', createCardAction('paseo_permission')),
    null,
  )
  assert.equal(
    parseFeishuOnboardingCardActionDispatch('agent-1', createCardAction('onboarding', 'unknown')),
    null,
  )
})
