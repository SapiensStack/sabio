import assert from 'node:assert/strict'
import { test } from 'node:test'
import Fastify from 'fastify'
import { MySqlDialect } from 'drizzle-orm/mysql-core'
import type { SQL } from 'drizzle-orm'
import type { AppCradle } from '../src/di/types.js'
import memberMcpContextRoutes from '../src/routes/memberMcpContext.js'
import { createCredentialService } from '../src/plugin/core/credentials.js'
import type { CredentialProvider } from '../src/plugin/core/types.js'

async function fixture(kind = 'agent', fail = false, empty = false, authFailure = false) {
  const queries: { sql: string; params: unknown[] }[] = []
  const bindings = empty ? [] : [{ channel: 'feishu', externalId: 'external-person', config: { name: '人', accessToken: 'test-only' } }]
  const credentialData = empty ? {} : { sample: { pat: 'test-pat' }, example: { password: 'test-password' }, 'example-test': { password: 'test-password-2' } }
  const database = {
    select() { return { from() { return { where(condition: SQL) {
      const query = new MySqlDialect().sqlToQuery(condition)
      queries.push(query)
      if (query.sql.includes('channel_bindings')) return Promise.resolve(bindings)
      return { async limit() {
        if (query.sql.includes('api_token') && authFailure) throw new Error('contains-secret-test-only')
        if (query.sql.includes('api_token')) return query.params.includes('agent-token') ? [{ id: 'caller' }] : []
        return query.params.includes('missing') ? [] : [{ id: 'source', name: '来源', kind, avatar: null }]
      } }
    } } } } },
  }
  const dependencies = { database, credentials: { async getMcpContext() {
    if (fail) throw new Error('contains-secret-test-only')
    return credentialData
  } } } as unknown as AppCradle
  const app = Fastify()
  await app.register(memberMcpContextRoutes, { prefix: '/api', dependencies })
  return { app, queries, bindings, credentialData }
}

test('空凭据和空绑定是成功结果', async context => {
  for (const kind of ['agent', 'person']) {
    const { app } = await fixture(kind, false, true)
    context.after(() => app.close())
    const response = await app.inject({ url: '/api/users/source/mcp-context', headers: { 'x-api-token': 'agent-token' } })
    assert.equal(response.statusCode, 200)
    assert.deepEqual(response.json().credentials, {})
    assert.deepEqual(response.json().channelBindings, [])
  }
})

test('认证查询异常不能泄露 Token 或内部错误', async context => {
  const { app } = await fixture('agent', false, false, true)
  context.after(() => app.close())
  const response = await app.inject({ url: '/api/users/source/mcp-context', headers: { 'x-api-token': 'agent-token' } })
  assert.equal(response.statusCode, 500)
  assert.equal(response.headers['cache-control'], 'no-store')
  assert.deepEqual(response.json(), { error: 'MCP_CONTEXT_QUERY_FAILED' })
})

for (const kind of ['agent', 'person']) {
  test(`${kind} 来源返回完整且明确限定的上下文字段`, async context => {
    const { app, queries, bindings, credentialData } = await fixture(kind)
    context.after(() => app.close())
    const response = await app.inject({ url: '/api/users/source/mcp-context', headers: { 'x-api-token': 'agent-token' } })
    assert.equal(response.statusCode, 200)
    assert.equal(response.headers['cache-control'], 'no-store')
    assert.deepEqual(response.json(), {
      user: { id: 'source', name: '来源', kind },
      credentials: kind === 'agent' ? credentialData : {},
      channelBindings: kind === 'person' ? bindings : [],
    })
    assert.deepEqual(queries[0].params, ['agent-token', 'agent'])
    assert.match(queries[0].sql, /deleted_at.*is null/)
    assert.doesNotMatch(queries[0].sql, /runtime/)
    if (kind === 'person') assert.deepEqual(queries[2].params, ['person', 'source'])
  })
}

for (const headers of [{}, { authorization: 'Bearer person-jwt' }, { 'x-api-token': 'invalid' }]) {
  test(`无 Agent Token 不能读取凭据 ${JSON.stringify(headers)}`, async context => {
    const { app } = await fixture()
    context.after(() => app.close())
    assert.equal((await app.inject({ url: '/api/users/source/mcp-context', headers })).statusCode, 401)
  })
}

test('成员不存在、系统来源和查询异常不返回凭据', async context => {
  for (const [kind, fail, id, status] of [['agent', false, 'missing', 404], ['system', false, 'source', 404], ['agent', true, 'source', 500]] as const) {
    const { app } = await fixture(kind, fail)
    context.after(() => app.close())
    const response = await app.inject({ url: `/api/users/${id}/mcp-context`, headers: { 'x-api-token': 'agent-token' } })
    assert.equal(response.statusCode, status)
    assert.doesNotMatch(response.body, /contains-secret|test-pat/)
  }
})

test('凭据导出覆盖全部 Provider，不受记忆注入开关影响且不泄漏到管理查询', async () => {
  const provider = (id: string, configured: boolean): CredentialProvider => ({
    id, name: id, description: id,
    async query() { return { configured, content: 'secret', data: { token: id } } },
    async provision() {},
  })
  const service = createCredentialService([provider('sample', true), provider('example', true), provider('example-test', true), provider('empty', false)], {} as AppCradle)
  const agent = { id: 'agent', name: 'Agent', avatar: null }
  assert.deepEqual(await service.getMcpContext(agent), {
    sample: { token: 'sample' }, example: { token: 'example' }, 'example-test': { token: 'example-test' },
  })
  const result = await service.query(agent, new Map([['credentials.sample.inject_memory', 'false']]))
  assert.equal(result[0].injectMemory, false)
  assert.doesNotMatch(JSON.stringify(result), /secret|token/)
})

test('凭据 Provider 故障不能被伪装为成功的空凭据', async () => {
  const service = createCredentialService([{
    id: 'broken', name: 'Broken', description: 'Broken', async query() { throw new Error('unavailable') }, async provision() {},
  }], {} as AppCradle)
  await assert.rejects(() => service.getMcpContext({ id: 'agent', name: 'Agent', avatar: null }))
  assert.deepEqual(await createCredentialService([], {} as AppCradle).getMcpContext({ id: 'agent', name: 'Agent', avatar: null }), {})
})
