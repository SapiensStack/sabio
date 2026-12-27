/** 插件凭据注册点的唯一性和冻结边界测试。 */
import assert from 'node:assert/strict'
import { mock, test } from 'node:test'
import { asValue, createContainer } from 'awilix'
import type { AppCradle } from '../src/di/types.js'
import type { CredentialProvider, ExternalPlugin, ExternalPluginContext } from '../src/plugin/core/types.js'

const plugins: ExternalPlugin[] = []
mock.module('../src/plugin/providers/index.js', { namedExports: { externalPlugins: plugins } })
const { registerExternalPlugins } = await import('../src/plugin/index.js')

/** 提供注册阶段所需的核心容器依赖，不连接第三方服务。 */
function createTestContainer() {
  const container = createContainer<AppCradle>()
  container.register({
    presetEnvVars: asValue({}),
    mcpService: asValue({}),
  })
  return container
}

/** 构造最小五项契约。 */
function createProvider(): CredentialProvider {
  return {
    id: 'test', name: 'Test', description: 'Test credentials',
    async query() { return { configured: false } },
    async provision() {},
  }
}

test('插件凭据贡献被注册到核心服务，声明阶段完成后禁止追加', async () => {
  let captured: ExternalPluginContext | undefined
  plugins.splice(0, plugins.length, {
    id: 'test-plugin',
    register(context) {
      captured = context
      context.registerCredentialProvider(createProvider())
    },
  })
  const container = createTestContainer()
  await registerExternalPlugins(container, { reservedMcpToolNames: [] })
  const credentials = await container.cradle.credentials.query({ id: 'agent', name: 'Agent', avatar: null })
  assert.equal(credentials[0].id, 'test')
  assert.throws(() => captured!.registerCredentialProvider(createProvider()), /frozen/)
})

test('不同插件不能注册相同的凭据 Provider ID', async () => {
  plugins.splice(0, plugins.length, ...['first', 'second'].map(id => ({
    id,
    register(context: ExternalPluginContext) { context.registerCredentialProvider(createProvider()) },
  })))
  await assert.rejects(registerExternalPlugins(createTestContainer(), { reservedMcpToolNames: [] }), /already registered/)
})
