import assert from 'node:assert/strict'
import { mock, test, type TestContext } from 'node:test'
import { asValue, createContainer } from 'awilix'
import type { EventHandles } from '@larksuiteoapi/node-sdk'
import { setServiceContainer } from '../src/di/serviceContainer.js'
import type { AppCradle } from '../src/di/types.js'

mock.module('../src/db/index.js', {
  defaultExport: {},
  namedExports: { upsert: () => { assert.fail('测试不得访问数据库') } },
})

const { FeishuChannelAdapter } = await import('../src/channel/providers/feishu/feishuChannelAdapter.js')
const container = createContainer<AppCradle>()
setServiceContainer(container)

type InboundEvent = Parameters<NonNullable<EventHandles['im.message.receive_v1']>>[0]

function createFixture(context: TestContext, options: {
  registered?: boolean
  existingMember?: boolean
  chatType?: 'group' | 'p2p'
  mappedGroup?: boolean
  membershipError?: Error
  joinError?: Error
} = {}) {
  const members = new Set(['person-a', 'agent-test'])
  if (options.existingMember) members.add('person-b')
  const operations: string[] = []
  const joins: unknown[][] = []
  const sent: Record<string, unknown>[] = []
  const registered = options.registered ?? false
  container.register({
    group: asValue({
      async isGroupMember(groupId: string, userId: string) {
        assert.equal(groupId, 'group-test')
        operations.push('check-member')
        if (options.membershipError) throw options.membershipError
        return members.has(userId)
      },
      async addGroupMembers(...args: unknown[]) {
        operations.push('join')
        joins.push(args)
        if (options.joinError) throw options.joinError
        const [groupId, userIds] = args as [string, string[]]
        assert.equal(groupId, 'group-test')
        for (const userId of userIds) members.add(userId)
      },
    }),
    messageService: asValue({
      async sendMessage(params: Record<string, unknown>) {
        operations.push('send')
        if (params.kind === 'group') assert.equal(members.size, 3)
        sent.push(params)
        return { ok: true }
      },
    }),
  })
  const adapter = FeishuChannelAdapter.getInstance()
  const internals = adapter as unknown as {
    mapper: { externalToPersonId: (unionId: string) => Promise<string | null>; externalToGroupId: (chatId: string) => Promise<string | null> }
    resolveInboundContent: (...args: unknown[]) => Promise<unknown>
    materializeInboundAttachments: (...args: unknown[]) => Promise<unknown>
    handleInboundMessage: (agentId: string, client: null, event: InboundEvent, route?: { fromId: string; toId: string; kind: 'group' }) => Promise<void>
  }
  context.mock.method(internals.mapper, 'externalToPersonId', async () => registered ? 'person-b' : null)
  context.mock.method(internals.mapper, 'externalToGroupId', async () => options.mappedGroup === false ? null : 'group-test')
  context.mock.method(adapter.botManager, 'getEntry', async () => undefined)
  context.mock.method(internals, 'resolveInboundContent', async () => ({ content: '@person-a 看看这个', senderMeta: null, resources: [] }))
  context.mock.method(internals, 'materializeInboundAttachments', async () => {
    operations.push('attachments')
    return { content: '@person-a 看看这个', attachmentIds: [] }
  })
  const event = {
    sender: { sender_id: { union_id: 'on_person_b' }, sender_type: 'user', tenant_key: 'sender-org' },
    message: { message_id: 'om_test', chat_id: 'oc_test', chat_type: options.chatType ?? 'group' },
  } as InboundEvent
  return {
    operations, joins, sent,
    receive: () => internals.handleInboundMessage('agent-test', null, event),
    replay: () => internals.handleInboundMessage('agent-test', null, event, { fromId: 'person-b', toId: 'group-test', kind: 'group' }),
  }
}

test('已绑定飞书成员首次发言时，先补入 Sabio 群再投递消息', async context => {
  const fixture = createFixture(context, { registered: true })
  await fixture.receive()
  assert.deepEqual(fixture.operations, ['check-member', 'join', 'attachments', 'send'])
  assert.deepEqual(fixture.joins, [['group-test', ['person-b'], undefined, undefined, { channel: 'feishu', externalId: 'oc_test' }]])
  assert.equal(fixture.sent[0].fromId, 'person-b')
  assert.equal(fixture.sent[0].inboundChannel, 'feishu')
})

test('已注册但群关系缺失的历史账号也会补入，重复消息不重复入群', async context => {
  const fixture = createFixture(context, { registered: true })
  await fixture.receive()
  await fixture.receive()
  assert.equal(fixture.joins.length, 1)
  assert.equal(fixture.sent.length, 2)
})

test('已有群成员不会重复入群', async context => {
  const fixture = createFixture(context, { registered: true, existingMember: true })
  await fixture.receive()
  assert.equal(fixture.joins.length, 0)
  assert.equal(fixture.sent.length, 1)
})

test('已绑定用户私聊不增加群成员关系', async context => {
  const fixture = createFixture(context, { registered: true, chatType: 'p2p' })
  await fixture.receive()
  assert.deepEqual(fixture.operations, ['attachments', 'send'])
  assert.equal(fixture.sent[0].kind, 'direct')
})

test('无群映射或身份未绑定时，不入群也不投递', async context => {
  for (const options of [{ registered: true, mappedGroup: false }, { registered: false }, { registered: false, chatType: 'p2p' as const }]) {
    const fixture = createFixture(context, options)
    await fixture.receive()
    assert.equal(fixture.joins.length, 0)
    assert.equal(fixture.sent.length, 0)
    context.mock.restoreAll()
  }
})

test('成员查询或补入失败时阻止消息投递，不以两人群状态继续处理', async context => {
  for (const failure of ['membershipError', 'joinError'] as const) {
    const error = new Error(failure)
    const fixture = createFixture(context, { registered: true, [failure]: error })
    await assert.rejects(fixture.receive(), error)
    assert.equal(fixture.sent.length, 0)
    assert.equal(fixture.operations.includes('attachments'), false)
    context.mock.restoreAll()
  }
})

test('流式编辑的合成入站不会重新加入已离群成员', async context => {
  const fixture = createFixture(context, { registered: true, existingMember: true })
  await fixture.replay()
  assert.deepEqual(fixture.operations, ['attachments', 'send'])
  assert.equal(fixture.joins.length, 0)
})

test('只有已映射群和私聊的未绑定真人才请求注册，传入本人租户', async context => {
  const attempts: string[][] = []
  container.register({
    feishuExternalIdentity: asValue({
      async tryAutoRegister(unionId: string, tenantKey: string) {
        attempts.push([unionId, tenantKey])
        return { sabioUserId: 'person-b' }
      },
    }),
  })
  const unmapped = createFixture(context, { mappedGroup: false })
  await unmapped.receive()
  assert.deepEqual(attempts, [])
  context.mock.restoreAll()
  for (const chatType of ['group', 'p2p'] as const) {
    const fixture = createFixture(context, { chatType })
    await fixture.receive()
    assert.equal(fixture.sent[0]?.fromId, 'person-b')
    assert.equal(fixture.joins.length, chatType === 'group' ? 1 : 0)
    context.mock.restoreAll()
  }
  assert.deepEqual(attempts, [['on_person_b', 'sender-org'], ['on_person_b', 'sender-org']])
})

test('入群事件逐人使用成员租户，缺失时不借用群或操作人租户', async context => {
  const adapter = FeishuChannelAdapter.getInstance() as unknown as {
    mapper: {
      externalToGroupId: (chatId: string) => Promise<string | null>
      batchExternalToPersonId: (ids: string[]) => Promise<Map<string, string>>
    }
    handleChatMemberAdded: NonNullable<EventHandles['im.chat.member.user.added_v1']>
  }
  context.mock.method(adapter.mapper, 'externalToGroupId', async () => 'group')
  context.mock.method(adapter.mapper, 'batchExternalToPersonId', async () => new Map())
  const attempts: string[][] = []
  container.register({
    feishuExternalIdentity: asValue({
      async tryAutoRegister(unionId: string, tenantKey: string) {
        attempts.push([unionId, tenantKey])
        return { sabioUserId: null }
      },
    }),
  })
  await adapter.handleChatMemberAdded({
    chat_id: 'chat', tenant_key: 'chat-org', operator_tenant_key: 'operator-org',
    users: [
      { user_id: { union_id: 'first' }, tenant_key: 'org-a' },
      { user_id: { union_id: 'second' }, tenant_key: 'org-b' },
      { user_id: { union_id: 'unknown' } },
    ],
  })
  assert.deepEqual(attempts, [['first', 'org-a'], ['second', 'org-b']])
})
