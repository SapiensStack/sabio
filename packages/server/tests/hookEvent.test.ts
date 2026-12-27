import assert from 'node:assert/strict'
import { test } from 'node:test'
import Fastify from 'fastify'
import { MySqlDialect } from 'drizzle-orm/mysql-core'
import type { SQL } from 'drizzle-orm'
import type { WebSocket } from 'ws'
import type { AppCradle } from '../src/di/types.js'
import type { SendMessageErrorCode, SendMessageResult } from '../src/services/message.js'
import hookEventRoutes from '../src/routes/hookEvent.js'
import { isOnline, register, send, unregisterAndCheck } from '../src/ws/index.js'

const body = { kind: 'direct', to: 'recipient', content: '通知内容' }
const headers = { 'x-api-token': 'test-agent-token' }

async function fixture(options: { result?: SendMessageResult; throws?: boolean } = {}) {
  const calls: unknown[] = []
  const queries: { sql: string; params: unknown[] }[] = []
  const database = {
    select() {
      return { from() {
        return { where(condition: SQL) {
          const query = new MySqlDialect().sqlToQuery(condition)
          queries.push(query)
          return { async limit() {
            return query.params.includes('test-agent-token') ? [{ id: 'sender-agent' }] : []
          } }
        } }
      } }
    },
  }
  const dependencies = {
    database,
    messageService: { async sendMessage(input: unknown) {
      calls.push(input)
      if (options.throws) throw new Error('send failed')
      return options.result ?? { ok: true, msgId: 'message-1', payload: {} }
    } },
  } as unknown as AppCradle
  const app = Fastify()
  await app.register(hookEventRoutes, { prefix: '/api', dependencies })
  return { app, calls, queries }
}

for (const kind of ['direct', 'group']) {
  test(`Token-only ${kind} 发送使用认证身份且不依赖运行时参数`, async context => {
    const { app, calls, queries } = await fixture()
    context.after(() => app.close())
    const response = await app.inject({ method: 'POST', url: '/api/hook/event', headers,
      payload: { ...body, kind, to: ' recipient ', content: ' 通知内容 ' } })
    assert.equal(response.statusCode, 201)
    assert.deepEqual(response.json(), { ok: true, msgId: 'message-1' })
    assert.deepEqual(calls, [{ kind, to: 'recipient', content: '通知内容', fromId: 'sender-agent', fromKind: 'agent' }])
    assert.match(queries[0].sql, /`users`\.`api_token` = \?/)
    assert.match(queries[0].sql, /`users`\.`kind` = \?/)
    assert.match(queries[0].sql, /`users`\.`deleted_at` is null/)
    assert.deepEqual(queries[0].params, ['test-agent-token', 'agent'])
    assert.doesNotMatch(queries[0].sql, /runtime/)
  })
}

for (const authHeaders of [{}, { authorization: 'Bearer jwt' }, { 'x-api-token': '' }, { 'x-api-token': 'invalid' }]) {
  test(`拒绝缺失或无效 Agent Token: ${JSON.stringify(authHeaders)}`, async context => {
    const { app, calls } = await fixture()
    context.after(() => app.close())
    const response = await app.inject({ method: 'POST', url: '/api/hook/event', headers: authHeaders, payload: body })
    assert.equal(response.statusCode, 401)
    assert.equal(calls.length, 0)
  })
}

for (const payload of [
  {}, null, [], { ...body, kind: 'invalid' }, { ...body, to: ' ' },
  { ...body, content: ' ' }, { ...body, content: 123 },
  { ...body, from: 'other-agent' }, { ...body, fromId: 'other-agent' },
]) {
  test(`拒绝无效参数和发送者冒用: ${JSON.stringify(payload)}`, async context => {
    const { app, calls } = await fixture()
    context.after(() => app.close())
    const response = await app.inject({ method: 'POST', url: '/api/hook/event',
      headers: { ...headers, 'content-type': 'application/json' }, payload: JSON.stringify(payload) })
    assert.equal(response.statusCode, 400)
    assert.equal(calls.length, 0)
  })
}

const failures: [SendMessageErrorCode, number][] = [
  ['NOT_VISIBLE', 403], ['NOT_GROUP_MEMBER', 403], ['USER_NOT_FOUND', 404], ['GROUP_NOT_FOUND', 404],
  ['ONBOARDING_IN_PROGRESS', 409], ['TEMPORARY_AGENT_GROUP_CONFLICT', 409],
  ['RECIPIENT_OFFLINE', 503], ['CHANNEL_UNAVAILABLE', 503], ['INTERNAL_ERROR', 500],
]

for (const [error, status] of failures) {
  test(`保留消息服务失败语义: ${error}`, async context => {
    const { app } = await fixture({ result: { ok: false, error, message: '发送失败' } })
    context.after(() => app.close())
    const response = await app.inject({ method: 'POST', url: '/api/hook/event', headers, payload: body })
    assert.equal(response.statusCode, status)
    assert.deepEqual(response.json(), { error, message: '发送失败' })
  })
}

test('消息服务异常不伪装为发送成功', async context => {
  const { app } = await fixture({ throws: true })
  context.after(() => app.close())
  const response = await app.inject({ method: 'POST', url: '/api/hook/event', headers, payload: body })
  assert.equal(response.statusCode, 500)
})

test('HTTP 发送保留已有 Agent 连接及后续接收能力', async context => {
  const frames: string[] = []
  let closed = false
  const socket = {
    readyState: 1,
    close() { closed = true },
    send(frame: string) { frames.push(frame) },
  } as unknown as WebSocket
  register('sender-agent', socket)
  const { app } = await fixture()
  context.after(async () => {
    unregisterAndCheck('sender-agent', socket)
    await app.close()
  })
  const response = await app.inject({ method: 'POST', url: '/api/hook/event', headers, payload: body })
  assert.equal(response.statusCode, 201)
  assert.equal(closed, false)
  assert.equal(isOnline('sender-agent'), true)
  const reply = { type: 'message' as const, id: 'reply-1', kind: 'direct' as const,
    from: 'recipient', fromName: '接收方', to: 'sender-agent', content: '收到', ts: Date.now() }
  assert.equal(send('sender-agent', reply), true)
  assert.deepEqual(frames.map(frame => JSON.parse(frame)), [reply])
  assert.equal(unregisterAndCheck('sender-agent', socket), true)
})
