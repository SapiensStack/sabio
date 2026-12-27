import assert from 'node:assert/strict'
import { mock, test, type TestContext } from 'node:test'
import { setImmediate as nextTurn } from 'node:timers/promises'
import { asValue, createContainer } from 'awilix'
import type { Client, EventDispatcher } from '@larksuiteoapi/node-sdk'
import { setServiceContainer } from '../src/di/serviceContainer.js'
import type { AppCradle } from '../src/di/types.js'
import type { SendMessageResult } from '../src/services/message.js'
import { buildFeishuCardActionStatusCard } from '../src/channel/providers/feishu/ui/feishuCardActionDispatch.js'

mock.module('../src/db/index.js', {
  defaultExport: {},
  namedExports: { upsert: () => { assert.fail('测试不得访问数据库') } },
})

const { FeishuChannelAdapter } = await import('../src/channel/providers/feishu/feishuChannelAdapter.js')
const container = createContainer<AppCradle>()
setServiceContainer(container)

function createEvent() {
  return {
    schema: '2.0',
    header: { event_type: 'card.action.trigger', event_id: 'event-test' },
    event: {
      token: 'test-callback-token',
      operator: { open_id: 'ou_operator', union_id: 'on_operator' },
      context: { open_message_id: 'om_card', open_chat_id: 'oc_chat' },
      action: {
        value: {
          protocol: 'paseo_permission', requestId: 'request-test',
          action: 'submit_action', behavior: 'allow', label: '允许',
        },
      },
    },
  }
}

async function createFixture(context: TestContext, options: {
  send: (params: Record<string, unknown>) => Promise<SendMessageResult>
  patchCode?: number
}) {
  const patches: Array<{ path: { message_id: string }; data: { content: string } }> = []
  const notifications: string[] = []
  const client = {
    im: { v1: { message: {
      patch: async (request: typeof patches[number]) => {
        patches.push(request)
        return { code: options.patchCode ?? 0, msg: 'test patch response' }
      },
      create: async (request: { data: { content: string } }) => {
        notifications.push(JSON.parse(request.data.content).text)
        return { code: 0 }
      },
    } } },
  } as unknown as Client
  container.register({ messageService: asValue({ sendMessage: options.send }) })
  const adapter = FeishuChannelAdapter.getInstance()
  const internals = adapter as unknown as {
    mapper: { externalToPersonId: (externalId: string) => Promise<string | null> }
    resolveCardActionRoute: () => Promise<{ kind: 'direct'; to: string }>
  }
  context.mock.method(internals.mapper, 'externalToPersonId', async () => 'person-test')
  context.mock.method(internals, 'resolveCardActionRoute', async () => ({ kind: 'direct', to: 'agent-test' }))
  let dispatcher!: EventDispatcher
  context.mock.method(adapter.botManager, 'register', async (
    _agentId: string,
    _appId: string,
    _secret: string,
    eventDispatcher: EventDispatcher,
  ) => {
    dispatcher = eventDispatcher
  })
  context.mock.method(adapter.botManager, 'getEntry', async () => ({ httpClient: client }) as never)
  await adapter.registerBot('agent-test', 'app-test', 'not-a-secret')
  return {
    patches,
    notifications,
    invoke: (event: Record<string, unknown> = createEvent()) => dispatcher.invoke(event, { needCheck: false }),
  }
}

test('真实 SDK 回调立即 ACK，慢业务完成后才更新原卡，重复点击不会重复入站', async context => {
  let finish!: (result: SendMessageResult) => void
  const pending = new Promise<SendMessageResult>(resolve => { finish = resolve })
  const submissions: Record<string, unknown>[] = []
  const fixture = await createFixture(context, { send: async params => { submissions.push(params); return pending } })
  let watchdog: ReturnType<typeof setTimeout> | undefined
  try {
    const ack = await Promise.race([
      fixture.invoke(),
      new Promise((_, reject) => { watchdog = setTimeout(() => reject(new Error('ACK 等待了业务处理')), 500) }),
    ])
    assert.deepEqual(ack, {
      toast: { type: 'info', content: '已收到，正在处理' },
      card: { type: 'raw', data: buildFeishuCardActionStatusCard('processing') },
    })
    assert.equal(submissions.length, 0)
    await nextTurn()
    assert.equal(submissions.length, 1)
    assert.equal(submissions[0].fromId, 'person-test')
    assert.equal(submissions[0].to, 'agent-test')
    assert.deepEqual(JSON.parse(submissions[0].content as string), {
      requestId: 'request-test', response: { behavior: 'allow' },
    })
    assert.equal(fixture.patches.length, 0)
    await fixture.invoke()
    await nextTurn()
    assert.equal(submissions.length, 1)
  } finally {
    clearTimeout(watchdog)
    finish({ ok: true } as SendMessageResult)
    await nextTurn()
  }
  assert.equal(fixture.patches.length, 1)
  assert.equal(fixture.patches[0].path.message_id, 'om_card')
  assert.match(fixture.patches[0].data.content, /已选择/)
  assert.deepEqual(fixture.notifications, [])
})

test('入站业务拒绝切换为不可交互失败卡片，并发送原有具体错误提示', async context => {
  const fixture = await createFixture(context, {
    send: async () => ({ ok: false, error: 'NOT_VISIBLE', message: '无权回复' }) as SendMessageResult,
  })
  await fixture.invoke()
  await nextTurn()
  assert.equal(fixture.patches.length, 1)
  assert.deepEqual(JSON.parse(fixture.patches[0].data.content), buildFeishuCardActionStatusCard('failed'))
  assert.equal(fixture.notifications.length, 1)
  assert.match(fixture.notifications[0], /无权回复/)
})

test('多字段问答表单沿用结构化回复，成功后异步更新为只读回答', async context => {
  const submissions: Record<string, unknown>[] = []
  const fixture = await createFixture(context, {
    send: async params => { submissions.push(params); return { ok: true } as SendMessageResult },
  })
  const event = createEvent()
  const ack = await fixture.invoke({
    ...event,
    event: {
      ...event.event,
      action: {
        value: {
          protocol: 'paseo_permission', requestId: 'request-test', action: 'submit_questions',
          questions: [{ fieldKey: 'q_0', header: '部署环境' }],
        },
        form_value: { custom_q_0: '测试环境' },
      },
    },
  })
  assert.deepEqual(ack, {
    toast: { type: 'info', content: '已收到，正在处理' },
    card: { type: 'raw', data: buildFeishuCardActionStatusCard('processing') },
  })
  await nextTurn()
  assert.deepEqual(JSON.parse(submissions[0].content as string), {
    requestId: 'request-test',
    response: { behavior: 'allow', updatedInput: { answers: { 部署环境: '测试环境' } } },
  })
  assert.equal(fixture.patches.length, 1)
  assert.match(fixture.patches[0].data.content, /已提交回答/)
})

test('入站异常通知失败或结果未确认，不把失败显示成已提交', async context => {
  const fixture = await createFixture(context, { send: async () => { throw new Error('service unavailable') } })
  await fixture.invoke()
  await nextTurn()
  assert.equal(fixture.patches.length, 1)
  assert.deepEqual(JSON.parse(fixture.patches[0].data.content), buildFeishuCardActionStatusCard('failed'))
  assert.equal(fixture.notifications.length, 1)
  assert.match(fixture.notifications[0], /结果未确认/)
})

test('飞书更新 API 返回失败时，提示已接收但更新失败，不重发业务', async context => {
  let calls = 0
  const fixture = await createFixture(context, {
    send: async () => { calls += 1; return { ok: true } as SendMessageResult },
    patchCode: 999,
  })
  await fixture.invoke()
  await nextTurn()
  assert.equal(calls, 1)
  assert.equal(fixture.notifications.length, 1)
  assert.match(fixture.notifications[0], /提交已接收.*请勿重复提交/)
})

test('缺少卡片上下文时同步报错，不进入业务处理', async context => {
  const fixture = await createFixture(context, { send: async () => { assert.fail('不应入站') } })
  const event = createEvent()
  event.event.context.open_message_id = ''
  const ack = await fixture.invoke(event)
  assert.deepEqual(ack, { toast: { type: 'error', content: '无法识别表单或操作用户，请重新打开后提交' } })
  await nextTurn()
  assert.deepEqual(fixture.patches, [])
})
