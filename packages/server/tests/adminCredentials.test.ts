/** Agent 凭据统一路由、Sample 插件及管理可见范围回归测试。 */
import assert from 'node:assert/strict'
import { mock, test } from 'node:test'
import Fastify from 'fastify'
import type { AppCradle } from '../src/di/types.js'
import type { CredentialProvider } from '../src/plugin/core/types.js'
import type { AdminViewer } from '../src/types.js'
import { createCredentialService, CredentialError } from '../src/plugin/core/credentials.js'
import { userConfigs } from '../src/db/schema.js'

/** 按查询顺序提供结果，避免测试建立真实 MySQL 连接。 */
const queryResults: unknown[][] = []
const memorySettings = new Map<string, string>()
const database = {
  select() {
    let configQuery = false
    const query = {
      from(table: unknown) { configQuery = table === userConfigs; return query },
      innerJoin() { return query },
      async where() {
        if (configQuery) return [...memorySettings].map(([key, value]) => ({ key, value }))
        assert.ok(queryResults.length > 0, '数据库查询超出预期')
        return queryResults.shift()!
      },
    }
    return query
  },
  insert() {
    return { values(row: { key: string; value: string }) {
      return { async onDuplicateKeyUpdate() { memorySettings.set(row.key, row.value) } }
    } }
  },
}

mock.module('../src/db/index.js', { defaultExport: database })

const { default: adminCredentialRoutes } = await import('../src/routes/adminCredentials.js')
const { canViewerAccessUserToken } = await import('../src/utils/companyVisibility.js')
const { createMcpService } = await import('../src/services/mcpService.js')

const agent = {
  id: 'agent-1', name: 'Agent', kind: 'agent', avatar: null,
  company_id: 'company-1', deleted_at: null,
}
const provisionAgent = { id: agent.id, name: agent.name, avatar: agent.avatar }
const baseUrl = '/api/admin/users/agent-1/credentials'

async function createRouteFixture(options: {
  viewer?: AdminViewer
  error?: Error
  saveError?: Error
  queryError?: Error
} = {}) {
  const calls: unknown[][] = []
  const restarts: unknown[] = []
  memorySettings.clear()
  let configured = false
  const dependencies = {
    database,
    agentRestartImpact: { async requestAffectedAgentRestart(changes: unknown) { restarts.push(changes) } },
  } as unknown as AppCradle
  const provider: CredentialProvider = {
    id: 'sample', name: 'Sample', description: 'Example credentials',
    async query() {
      if (options.queryError) throw options.queryError
      return { configured, content: configured ? 'sample-secret' : undefined }
    },
    async provision({ id, name, avatar }) {
      calls.push(['provision', { id, name, avatar }])
      if (options.error) throw options.error
      calls.push(['save', id, 'sample-secret'])
      if (options.saveError) throw options.saveError
      configured = true
    },
  }
  dependencies.credentials = createCredentialService([provider], dependencies)
  const app = Fastify()
  app.decorate('authenticateAdminOrUser', async (request, reply) => {
    if (!options.viewer) return reply.code(401).send({ error: 'Unauthorized' })
    request.viewer = options.viewer
  })
  await app.register(adminCredentialRoutes, { prefix: '/api', dependencies })
  return { app, calls, restarts }
}

test('MCP 注册可用 null 清除已入库的旧按钮，未传入时不改动其他工具按钮', async () => {
  for (const extraAction of [null, undefined]) {
    const updates: Array<Record<string, unknown>> = []
    const rows = [[{ id: 'toolkit-1' }], [{ id: 'server-1' }]]
    const stubDatabase = {
      select() {
        const query = {
          from() { return query },
          where() { return query },
          async limit() { return rows.shift()! },
        }
        return query
      },
      update() {
        return {
          set(values: Record<string, unknown>) {
            updates.push(values)
            return { async where() {} }
          },
        }
      },
      insert() {
        return { values() { return { async onDuplicateKeyUpdate() {} } } }
      },
    }
    const service = createMcpService({
      database: stubDatabase,
      presetEnvVars: {},
    } as unknown as Parameters<typeof createMcpService>[0])
    await service.registerMcpServer({
      toolkitId: 'toolkit-1', transport: 'streamable-http', url: 'https://sample.example/mcp',
      extraAction, triggerScan: false,
    })
    assert.equal(Object.hasOwn(updates[0], 'extra_action'), extraAction === null)
    if (extraAction === null) assert.equal(updates[0].extra_action, null)
    assert.equal(rows.length, 0)
  }
})

test('管理员查询、开户、再次查询只返回配置状态，不泄露 PAT', async context => {
  const { app, calls } = await createRouteFixture({ viewer: { id: 'admin', kind: 'admin' } })
  context.after(() => app.close())
  for (const expectedConfigured of [false, true]) {
    queryResults.push([agent])
    const response = await app.inject({ method: 'GET', url: baseUrl })
    assert.equal(response.statusCode, 200)
    assert.equal(response.headers['cache-control'], 'no-store')
    assert.deepEqual(response.json(), { credentials: [{
      id: 'sample', name: 'Sample', description: 'Example credentials',
      configured: expectedConfigured, injectMemory: true, error: null,
    }] })
    assert.equal(response.body.includes('sample-secret'), false)
    if (!expectedConfigured) {
      queryResults.push([agent])
      const provisioned = await app.inject({ method: 'POST', url: `${baseUrl}/sample/provision` })
      assert.equal(provisioned.statusCode, 200)
      assert.equal(provisioned.headers['cache-control'], 'no-store')
      assert.deepEqual(provisioned.json(), { ok: true })
    }
  }
  assert.deepEqual(calls, [['provision', provisionAgent], ['save', agent.id, 'sample-secret']])
  assert.equal(queryResults.length, 0)
})

test('查询和开户均必须通过管理端认证', async context => {
  const { app, calls } = await createRouteFixture()
  context.after(() => app.close())
  for (const method of ['GET', 'POST'] as const) {
    const response = await app.inject({ method, url: method === 'GET' ? baseUrl : `${baseUrl}/sample/provision` })
    assert.equal(response.statusCode, 401)
  }
  assert.deepEqual(calls, [])
})

test('不存在、已删除和非 Agent 用户不能查询或开户', async context => {
  for (const scenario of [
    { rows: [], status: 404, errorCode: 'USER_NOT_FOUND' },
    { rows: [{ ...agent, deleted_at: '2026-11-01' }], status: 404, errorCode: 'USER_NOT_FOUND' },
    { rows: [{ ...agent, kind: 'person' }], status: 400, errorCode: 'AGENT_REQUIRED' },
  ]) {
    const { app, calls } = await createRouteFixture({ viewer: { id: 'admin', kind: 'admin' } })
    context.after(() => app.close())
    for (const method of ['GET', 'POST'] as const) {
      queryResults.push(scenario.rows)
      const response = await app.inject({ method, url: method === 'GET' ? baseUrl : `${baseUrl}/sample/provision` })
      assert.equal(response.statusCode, scenario.status)
      assert.equal(response.json().error_code, scenario.errorCode)
    }
    assert.deepEqual(calls, [])
  }
})

test('Person 不能查询或开通管理范围外 Agent 的凭据', async context => {
  const { app, calls } = await createRouteFixture({ viewer: { id: 'person-1', kind: 'person' } })
  context.after(() => app.close())
  for (const method of ['GET', 'POST'] as const) {
    queryResults.push([agent], [], [], [])
    const response = await app.inject({ method, url: method === 'GET' ? baseUrl : `${baseUrl}/sample/provision` })
    assert.equal(response.statusCode, 403)
    assert.equal(response.json().error_code, 'USER_NOT_VISIBLE')
  }
  assert.deepEqual(calls, [])
  assert.equal(queryResults.length, 0)
})

test('Person 可管理全局 Agent 以及所属公司范围内的 Agent', async context => {
  for (const global of [true, false]) {
    const { app, calls } = await createRouteFixture({ viewer: { id: 'person-1', kind: 'person' } })
    context.after(() => app.close())
    for (const method of ['GET', 'POST'] as const) {
      queryResults.push([{ ...agent, company_id: global ? null : agent.company_id }])
      if (!global) queryResults.push([{ id: agent.company_id }], [], [], [], [], [])
      const response = await app.inject({ method, url: method === 'GET' ? baseUrl : `${baseUrl}/sample/provision` })
      assert.equal(response.statusCode, 200)
    }
    assert.deepEqual(calls, [['provision', provisionAgent], ['save', agent.id, 'sample-secret']])
  }
  assert.equal(queryResults.length, 0)
})

test('未知 Provider 返回 404，旧 Sample 专用开户 URL 不再注册', async context => {
  const { app, calls } = await createRouteFixture({ viewer: { id: 'admin', kind: 'admin' } })
  context.after(() => app.close())
  queryResults.push([agent])
  const response = await app.inject({ method: 'POST', url: `${baseUrl}/missing/provision` })
  assert.equal(response.statusCode, 404)
  assert.equal(response.json().error_code, 'CREDENTIAL_PROVIDER_NOT_FOUND')
  const oldResponse = await app.inject({ method: 'POST', url: '/api/admin/users/agent-1/sample/provision' })
  assert.equal(oldResponse.statusCode, 404)
  assert.deepEqual(calls, [])
})

test('Sample 业务错误保持状态码，未知异常及保存失败返回 500', async context => {
  for (const scenario of [
    { error: new CredentialError('Sample unavailable', 503, 'SAMPLE_UNAVAILABLE'), status: 503 },
    { error: new Error('sample-secret'), status: 500 },
    { saveError: new Error('sample-secret'), status: 500 },
  ]) {
    const { app, calls } = await createRouteFixture({ viewer: { id: 'admin', kind: 'admin' }, ...scenario })
    context.after(() => app.close())
    queryResults.push([agent])
    const response = await app.inject({ method: 'POST', url: `${baseUrl}/sample/provision` })
    assert.equal(response.statusCode, scenario.status)
    assert.equal(response.body.includes('sample-secret'), false)
    if (scenario.error instanceof CredentialError) {
      assert.deepEqual(response.json(), { error: 'Sample unavailable', error_code: 'SAMPLE_UNAVAILABLE' })
    }
    assert.equal(calls.length, scenario.saveError ? 2 : 1)
  }
})

test('插件查询失败返回单项错误，不暴露未知异常中的凭据', async context => {
  const { app } = await createRouteFixture({ viewer: { id: 'admin', kind: 'admin' }, queryError: new Error('sample-secret') })
  context.after(() => app.close())
  queryResults.push([agent])
  const response = await app.inject({ method: 'GET', url: baseUrl })
  assert.equal(response.statusCode, 200)
  assert.equal(response.json().credentials[0].configured, null)
  assert.equal(response.json().credentials[0].error, 'Credential query failed')
  assert.equal(response.body.includes('sample-secret'), false)
})

test('记忆开关默认开启，按 Agent 与 Provider 保存，关闭和重新开启均请求更新运行时', async context => {
  const { app, restarts } = await createRouteFixture({ viewer: { id: 'admin', kind: 'admin' } })
  context.after(() => app.close())
  for (const injectMemory of [false, true]) {
    queryResults.push([agent])
    const saved = await app.inject({ method: 'PATCH', url: `${baseUrl}/sample`, payload: { injectMemory } })
    assert.equal(saved.statusCode, 200)
    assert.equal(saved.headers['cache-control'], 'no-store')
    assert.deepEqual(saved.json(), { ok: true })
    assert.equal(memorySettings.get('credentials.sample.inject_memory'), String(injectMemory))
    queryResults.push([agent])
    const queried = await app.inject({ method: 'GET', url: baseUrl })
    assert.equal(queried.json().credentials[0].injectMemory, injectMemory)
    assert.equal(queried.body.includes('sample-secret'), false)
  }
  assert.deepEqual(restarts, [
    [{ type: 'member', userId: agent.id, changedFields: ['initial_memory'] }],
    [{ type: 'member', userId: agent.id, changedFields: ['initial_memory'] }],
  ])
})

test('记忆开关拒绝未认证、无效用户、未知 Provider 和无效参数', async context => {
  const unauthenticated = await createRouteFixture()
  context.after(() => unauthenticated.app.close())
  assert.equal((await unauthenticated.app.inject({ method: 'PATCH', url: `${baseUrl}/sample`, payload: { injectMemory: false } })).statusCode, 401)
  const { app, restarts } = await createRouteFixture({ viewer: { id: 'admin', kind: 'admin' } })
  context.after(() => app.close())
  queryResults.push([])
  assert.equal((await app.inject({ method: 'PATCH', url: `${baseUrl}/sample`, payload: { injectMemory: false } })).statusCode, 404)
  queryResults.push([{ ...agent, kind: 'person' }])
  assert.equal((await app.inject({ method: 'PATCH', url: `${baseUrl}/sample`, payload: { injectMemory: false } })).statusCode, 400)
  queryResults.push([agent])
  assert.equal((await app.inject({ method: 'PATCH', url: `${baseUrl}/unknown`, payload: { injectMemory: false } })).statusCode, 404)
  for (const payload of [{}, { injectMemory: 'bad' }]) {
    assert.equal((await app.inject({ method: 'PATCH', url: `${baseUrl}/sample`, payload })).statusCode, 400)
  }
  assert.equal(memorySettings.size, 0)
  assert.deepEqual(restarts, [])
  assert.equal(queryResults.length, 0)
})

test('Person 无权修改管理范围外 Agent 的记忆开关', async context => {
  const { app, restarts } = await createRouteFixture({ viewer: { id: 'person-1', kind: 'person' } })
  context.after(() => app.close())
  queryResults.push([agent], [], [], [])
  const response = await app.inject({ method: 'PATCH', url: `${baseUrl}/sample`, payload: { injectMemory: false } })
  assert.equal(response.statusCode, 403)
  assert.equal(memorySettings.size, 0)
  assert.deepEqual(restarts, [])
  assert.equal(queryResults.length, 0)
})

test('共享可见性校验保留管理员、自身、全局、公司和部门成员范围规则', async () => {
  assert.equal(await canViewerAccessUserToken({ id: 'admin', kind: 'admin' }, agent), true)
  assert.equal(await canViewerAccessUserToken({ id: agent.id, kind: 'person' }, agent), true)
  assert.equal(await canViewerAccessUserToken({ id: 'person-1', kind: 'person' }, { ...agent, company_id: null }), true)

  // 公司 owner、部门成员及部门负责人均可获得公司管理范围。
  for (const companySource of [0, 1, 2]) {
    const companyRows = [[], [], []] as unknown[][]
    companyRows[companySource] = [companySource === 0 ? { id: 'company-1' } : { company_id: 'company-1' }]
    queryResults.push(...companyRows, [], [], [])
    assert.equal(await canViewerAccessUserToken({ id: 'person-1', kind: 'person' }, agent), true)
  }

  // 目标 Agent 也可以通过公司下的部门关系被纳入管理范围。
  queryResults.push([{ id: 'company-2' }], [], [], [], [{ id: agent.id }], [])
  assert.equal(await canViewerAccessUserToken({ id: 'person-1', kind: 'person' }, agent), true)
  queryResults.push([], [], [])
  assert.equal(await canViewerAccessUserToken({ id: 'person-1', kind: 'person' }, agent), false)
  assert.equal(queryResults.length, 0)
})
