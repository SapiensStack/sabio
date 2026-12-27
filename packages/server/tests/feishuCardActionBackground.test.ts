import assert from 'node:assert/strict'
import test from 'node:test'
import { setImmediate as nextTurn, setTimeout as delay } from 'node:timers/promises'
import {
  dispatchFeishuCardActionInBackground,
  buildFeishuCardActionStatusCard,
  type FeishuCardActionBackgroundOptions,
} from '../src/channel/providers/feishu/ui/feishuCardActionDispatch.js'

function createOptions(overrides: Partial<FeishuCardActionBackgroundOptions> = {}) {
  const updates: Record<string, unknown>[] = []
  const failures: boolean[] = []
  const errors: string[] = []
  const options: FeishuCardActionBackgroundOptions = {
    actionKey: 'agent:message:request',
    inFlight: new Set(),
    process: async () => ({ schema: '2.0' }),
    updateCard: async card => { updates.push(card) },
    notifyFailure: async accepted => { failures.push(accepted) },
    logFailure: stage => { errors.push(stage) },
    ...overrides,
  }
  return { options, updates, failures, errors }
}

test('ACK 同步返回且不提前显示成功；业务仅在后续事件循环启动', async () => {
  let started = false
  let complete!: (card: Record<string, unknown>) => void
  const pending = new Promise<Record<string, unknown>>(resolve => { complete = resolve })
  const { options, updates } = createOptions({ process: () => { started = true; return pending } })

  const ack = dispatchFeishuCardActionInBackground(options)
  assert.deepEqual(ack, {
    toast: { type: 'info', content: '已收到，正在处理' },
    card: { type: 'raw', data: buildFeishuCardActionStatusCard('processing') },
  })
  assert.equal(started, false)
  await nextTurn()
  assert.equal(started, true)
  assert.deepEqual(updates, [])
  assert.ok(options.inFlight.has(options.actionKey))

  complete({ submitted: true })
  await nextTurn()
  assert.deepEqual(updates, [{ submitted: true }])
  assert.equal(options.inFlight.size, 0)
})

test('处理中重复点击仅执行一次，其他表单不受影响', async () => {
  let calls = 0
  const { options } = createOptions({ process: async () => { calls += 1; return {} } })
  dispatchFeishuCardActionInBackground(options)
  const duplicate = dispatchFeishuCardActionInBackground(options)
  dispatchFeishuCardActionInBackground({ ...options, actionKey: 'another-message' })
  assert.equal(duplicate.toast.content, '正在处理，请勿重复提交')
  await nextTurn()
  assert.equal(calls, 2)
  assert.equal(options.inFlight.size, 0)
})

test('业务处理超过飞书三秒限制时，ACK 仍立即可用', { timeout: 10_000 }, async () => {
  let completed!: () => void
  const completion = new Promise<void>(resolve => { completed = resolve })
  const cards: Record<string, unknown>[] = []
  const { options, updates } = createOptions({
    process: async () => { await delay(3_100); return { submitted: true } },
    updateCard: async card => { cards.push(card); completed() },
  })
  const startedAt = performance.now()
  const ack = dispatchFeishuCardActionInBackground(options)
  assert.equal(ack.toast.type, 'info')
  assert.ok(performance.now() - startedAt < 1_000)
  assert.deepEqual(updates, [])
  await completion
  await nextTurn()
  assert.deepEqual(cards, [{ submitted: true }])
  assert.equal(options.inFlight.size, 0)
})

test('卡片更新及失败通知期间仍拦截重复点击', async () => {
  let calls = 0
  let finishUpdate!: () => void
  let finishNotification!: () => void
  const pendingUpdate = new Promise<void>(resolve => { finishUpdate = resolve })
  const pendingNotification = new Promise<void>(resolve => { finishNotification = resolve })
  const { options } = createOptions({
    process: async () => { calls += 1; return {} },
    updateCard: async () => { await pendingUpdate; throw new Error('patch failed') },
    notifyFailure: () => pendingNotification,
  })
  dispatchFeishuCardActionInBackground(options)
  await nextTurn()
  dispatchFeishuCardActionInBackground(options)
  finishUpdate()
  await nextTurn()
  dispatchFeishuCardActionInBackground(options)
  assert.equal(calls, 1)
  finishNotification()
  await nextTurn()
  assert.equal(options.inFlight.size, 0)
})

test('业务拒绝时更新失败状态，保留已有错误提示路径并释放锁', async () => {
  const { options, updates, failures } = createOptions({ process: async () => null })
  dispatchFeishuCardActionInBackground(options)
  await nextTurn()
  assert.deepEqual(updates, [buildFeishuCardActionStatusCard('failed')])
  assert.deepEqual(failures, [])
  assert.equal(options.inFlight.size, 0)
})

test('处理异常通知用户并将处理中卡片替换为失败状态', async () => {
  let calls = 0
  const { options, updates, failures, errors } = createOptions({
    process: async () => { calls += 1; throw new Error('processing failed') },
  })
  dispatchFeishuCardActionInBackground(options)
  await nextTurn()
  assert.deepEqual(updates, [buildFeishuCardActionStatusCard('failed')])
  assert.deepEqual(failures, [false])
  assert.deepEqual(errors, ['process'])
  assert.equal(options.inFlight.size, 0)
  dispatchFeishuCardActionInBackground(options)
  await nextTurn()
  assert.equal(calls, 2)
})

test('卡片更新失败与提交失败区分，不自动重放业务', async () => {
  let calls = 0
  const { options, failures, errors } = createOptions({
    process: async () => { calls += 1; return {} },
    updateCard: async () => { throw new Error('patch failed') },
  })
  dispatchFeishuCardActionInBackground(options)
  await nextTurn()
  assert.equal(calls, 1)
  assert.deepEqual(failures, [true])
  assert.deepEqual(errors, ['update'])
  assert.equal(options.inFlight.size, 0)
})

test('错误通知发送失败也有诊断并释放锁，不产生未处理 rejection', async () => {
  const { options, errors } = createOptions({
    process: async () => { throw new Error('processing failed') },
    notifyFailure: async () => { throw new Error('notification failed') },
  })
  dispatchFeishuCardActionInBackground(options)
  await nextTurn()
  assert.deepEqual(errors, ['process', 'notify'])
  assert.equal(options.inFlight.size, 0)
})

test('状态卡片只包含只读文本，不保留表单、按钮或其他交互组件', () => {
  for (const state of ['processing', 'failed'] as const) {
    const card = buildFeishuCardActionStatusCard(state)
    assert.equal(card.schema, '2.0')
    assert.deepEqual(card.config, { update_multi: true })
    const body = card.body as { elements: Array<{ tag: string }> }
    assert.deepEqual(body.elements.map(element => element.tag), ['markdown'])
    assert.doesNotMatch(JSON.stringify(card), /已提交|已选择|form_submit/)
  }
})

test('业务异常且失败状态更新失败时仍通知用户并释放锁', async () => {
  const { options, failures, errors } = createOptions({
    process: async () => { throw new Error('processing failed') },
    updateCard: async () => { throw new Error('status failed') },
  })
  dispatchFeishuCardActionInBackground(options)
  await nextTurn()
  assert.deepEqual(errors, ['process', 'update'])
  assert.deepEqual(failures, [false])
  assert.equal(options.inFlight.size, 0)
})
