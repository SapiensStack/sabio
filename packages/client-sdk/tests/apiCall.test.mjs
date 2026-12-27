import assert from 'node:assert/strict'
import test from 'node:test'

import { ApiCallFormatError, ApiCallManager, appendSabioMeta } from '../dist/index.js'

/** 构造调用方 API manager 和使用普通消息处理器的远端。 */
function createHarness(remoteHandler) {
  let sequence = 0
  let groupSequence = 0
  const createdGroups = []
  const dismissedGroups = []
  let manager

  const createGroup = async options => {
    const group = { id: `group-${++groupSequence}`, name: options.name, created_by: 'person-1', created_at: Date.now() }
    createdGroups.push({ group, options })
    return group
  }
  const dismissGroup = async groupId => {
    dismissedGroups.push(groupId)
  }
  const sendMessage = async options => {
    const requestId = `msg-${++sequence}`
    const request = {
      id: requestId,
      kind: 'group',
      from: 'person-1',
      fromName: 'Person 1',
      to: options.to,
      content: options.content,
      ts: Date.now(),
    }
    queueMicrotask(async () => {
      const response = await remoteHandler(request)
      if (response === undefined) return
      manager.handleIncomingMessage({
        id: `msg-${++sequence}`,
        kind: 'group',
        from: 'agent-1',
        fromName: 'Agent 1',
        to: options.to,
        content: typeof response === 'string' ? response : JSON.stringify(response),
        ts: Date.now(),
      })
    })
    return requestId
  }

  manager = new ApiCallManager(sendMessage, createGroup, dismissGroup)
  return { manager, createdGroups, dismissedGroups }
}

test('API call uses a temporary group and returns a valid response', async () => {
  const harness = createHarness(message => ({ summary: message.content.includes('总结今天的告警') ? '完成' : '' }))

  const result = await harness.manager.call({
    to: 'agent-1',
    prompt: '总结今天的告警',
    responseFormat: 'JSON，必须包含字符串字段 summary',
    parser: JSON.parse,
    validator: value => typeof value.summary === 'string' || 'summary 必须是字符串',
  })

  assert.deepEqual(result, { summary: '完成' })
  assert.deepEqual(harness.createdGroups[0].options.memberIds, ['agent-1'])
  assert.deepEqual(harness.dismissedGroups, [harness.createdGroups[0].group.id])
})

test('API call sends validation feedback through the ordinary message handler', async () => {
  const received = []
  const harness = createHarness(message => {
    received.push(message)
    return received.length === 1 ? { summary: 42 } : { summary: '已修正' }
  })

  const result = await harness.manager.call({
    to: 'agent-1',
    prompt: '总结',
    responseFormat: 'JSON，summary 必须是字符串',
    parser: JSON.parse,
    validator: value => typeof value.summary === 'string' || 'summary 必须是字符串',
  })

  assert.deepEqual(result, { summary: '已修正' })
  assert.equal(received.length, 2)
  assert.equal(received[0].to, received[1].to)
  assert.ok(received.every(message => message.content.startsWith('@agent-1\n\n')))
  assert.match(received[1].content, /summary 必须是字符串/)
  assert.deepEqual(harness.dismissedGroups, [received[0].to])
})

test('API call concatenates stream deltas carried by ordinary messages', async () => {
  let manager
  let sequence = 0
  const harness = createHarness(message => {
    for (const [event, content] of [
      ['content_delta', '{"summary":'],
      ['content_delta', '"消息流完成"}'],
      ['run_completed', ''],
    ]) {
      assert.equal(manager.handleIncomingMessage({
        id: `stream-msg-${++sequence}`,
        kind: 'group',
        from: 'agent-1',
        fromName: 'Agent 1',
        to: message.to,
        content: appendSabioMeta(content, {
          namespace: 'stream',
          fields: { event, runId: 'message-run-1' },
        }),
        ts: Date.now(),
      }), true)
    }
  })
  manager = harness.manager

  const result = await manager.call({
    to: 'agent-1',
    prompt: '通过普通消息流式返回总结',
    responseFormat: 'JSON，summary 必须是字符串',
    parser: JSON.parse,
  })

  assert.deepEqual(result, { summary: '消息流完成' })
})

test('API call rejects and dismisses the group after retries are exhausted', async () => {
  const harness = createHarness(() => 'not-json')

  await assert.rejects(
    harness.manager.call({
      to: 'agent-1',
      prompt: '返回 JSON',
      responseFormat: '合法 JSON',
      parser: JSON.parse,
      maxAttempts: 2,
    }),
    error => error instanceof ApiCallFormatError && error.attempts === 2,
  )
  assert.deepEqual(harness.dismissedGroups, [harness.createdGroups[0].group.id])
})

test('API call times out and dismisses the group', async () => {
  const harness = createHarness(() => undefined)

  await assert.rejects(harness.manager.call({
    to: 'agent-1',
    prompt: '等待响应',
    responseFormat: '文本',
    timeoutMs: 10,
  }), /API call timeout/)
  assert.deepEqual(harness.dismissedGroups, [harness.createdGroups[0].group.id])
})
