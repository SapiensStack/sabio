/** 运行时配置凭据记忆下发回归；隔离数据库，不连接真实服务或模型。 */
import assert from 'node:assert/strict'
import { mock, test } from 'node:test'
import Fastify from 'fastify'
import type { SQL } from 'drizzle-orm'
import { MySqlDialect } from 'drizzle-orm/mysql-core'
import { userConfigs, users } from '../src/db/schema.js'
import type { AppCradle } from '../src/di/types.js'
import { createCredentialService } from '../src/plugin/core/credentials.js'
import type { CredentialProvider } from '../src/plugin/core/types.js'

const agent = { id: 'agent-1', name: 'Agent', kind: 'agent', company_id: 'company-1', runtime: null, template_id: null, lang: 'zh' }
const configs = new Map<string, string>([['initial_memory', '人工记忆']])
const database = {
  select() {
    let table: unknown
    let condition: SQL | undefined
    /** 无关组织、群组、工具数据为空，仅模拟当前 Agent 与配置读取。 */
    function rows() {
      if (table === users) return [agent]
      if (table === userConfigs) {
        const parameters = condition ? new MySqlDialect().sqlToQuery(condition).params : []
        return [...configs].filter(([key]) => parameters.length <= 1 || parameters.includes(key))
          .map(([key, value]) => ({ key, value }))
      }
      return []
    }
    const query = {
      from(value: unknown) { table = value; return query },
      where(value: SQL) { condition = value; return query },
      innerJoin() { return query },
      leftJoin() { return query },
      orderBy() { return query },
      then(resolve: (value: unknown[]) => unknown) { return Promise.resolve(rows()).then(resolve) },
    }
    return query
  },
}
mock.module('../src/db/index.js', { defaultExport: database, namedExports: { async upsert() { assert.fail('不应更新数据库') } } })
mock.module('../src/utils/orgVisibility.js', { namedExports: {
  async getVisibleUserIds() { return new Set([agent.id]) },
  getVisibleDeptIds() { return new Set() },
} })
const { default: runtimeRoutes } = await import('../src/routes/runtime.js')

test('通用运行时 additional_context 按开关下发说明和原文', async context => {
  const provider: CredentialProvider = {
    id: 'test', name: '测试凭据', description: '凭据使用说明',
    async query(target) {
      assert.equal(target.id, agent.id)
      return { configured: true, content: '{"password":"raw-secret"}' }
    },
    async provision() {},
  }
  const dependencies = {
    upload: { async getSkillsDir() { return '/tmp' } },
    presetEnvVars: { async resolveAgentPresets() { return {} } },
    skillService: { async resolveEnabledSkillIdsWithDependencies() { return [] } },
  } as unknown as AppCradle
  dependencies.credentials = createCredentialService([provider], dependencies)
  const app = Fastify()
  context.after(() => app.close())
  app.decorate('authenticate', async request => { request.user = { sub: agent.id } as typeof request.user })
  await app.register(runtimeRoutes, { prefix: '/api', dependencies })
  for (const enabled of [true, false]) {
    configs.set('credentials.test.inject_memory', String(enabled))
    const response = await app.inject({ method: 'GET', url: '/api/agent/runtime-config' })
    assert.equal(response.statusCode, 200, response.body)
    assert.equal(response.headers['cache-control'], 'no-store')
    const memory = response.json().additional_context
    assert.ok(memory.includes('人工记忆'))
    assert.equal(memory.includes('凭据使用说明'), enabled)
    assert.equal(memory.includes('{"password":"raw-secret"}'), enabled)
  }
  const rejected = await app.inject({ method: 'GET', url: '/api/agent/runtime-config?runtime=unsupported' })
  assert.equal(rejected.statusCode, 400)
  assert.equal(rejected.body.includes('raw-secret'), false)
})
