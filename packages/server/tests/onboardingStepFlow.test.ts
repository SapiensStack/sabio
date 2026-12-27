/** Onboarding 可选能力步骤流转测试。 */
import assert from 'node:assert/strict'
import test from 'node:test'
import { resolveNextOnboardingStep } from '../src/services/onboarding/stepFlow.js'

test('已绑定飞书时从模板选择进入管理权限申请', () => {
  assert.equal(resolveNextOnboardingStep('select_template', {
    feishuBound: true,
  }), 'feishu_manage_permission')
})

test('未绑定飞书时从模板选择进入确认步骤', () => {
  assert.equal(resolveNextOnboardingStep('select_template', {
    feishuBound: false,
  }), 'confirm')
})
