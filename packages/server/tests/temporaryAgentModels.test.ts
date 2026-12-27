import assert from 'node:assert/strict'
import test from 'node:test'
import { resolveTemporaryAgentModel } from '../src/config/temporaryAgentModels.js'

const defaults = [
  { key: 'AGNO_MODEL', value: 'custom:demo:latest', secret: false },
  { key: 'AGNO_LLM_BASE_URL', value: 'https://example.org/v1', secret: false },
  { key: 'AGNO_API_KEY', value: 'global-test-value', secret: true },
  { key: 'PASEO_PROVIDER', value: 'codex', secret: false },
  { key: 'PASEO_MODEL', value: 'demo-code', secret: false },
]

test('Agno 使用全局模型时不复制全局密钥', () => {
  assert.deepEqual(resolveTemporaryAgentModel('agno', {}, defaults), {
    modelId: 'demo:latest',
    provider: 'custom',
    overrides: { AGNO_MODEL: 'custom:demo:latest' },
  })
})

test('Agno 成员级模型优先，保留自定义服务地址与其他覆盖项', () => {
  const overrides = {
    AGNO_MODEL: 'custom:member-model',
    AGNO_LLM_BASE_URL: 'https://member.example.org/v1',
    AGNO_API_KEY: 'member-test-value',
    AGNO_LOG_LEVEL: 'INFO',
  }
  assert.deepEqual(resolveTemporaryAgentModel('agno', overrides, defaults), {
    modelId: 'member-model', provider: 'custom', overrides,
  })
})

test('Paseo Claude 只映射对应提供方的配置', () => {
  assert.deepEqual(resolveTemporaryAgentModel('paseo', {
    PASEO_PROVIDER: 'claude',
    PASEO_MODEL: 'demo-chat',
    ANTHROPIC_API_KEY: 'test-claude',
    OPENAI_API_KEY: 'test-codex',
    PASEO_DAEMON_URL: 'ws://localhost',
  }, defaults), {
    modelId: 'demo-chat',
    provider: 'anthropic',
    overrides: { AGNO_MODEL: 'anthropic:demo-chat', AGNO_API_KEY: 'test-claude' },
  })
})

test('Paseo Codex 使用创建者的默认模型及自定义网关', () => {
  const overrides = { OPENAI_API_KEY: 'test-codex' }
  assert.deepEqual(resolveTemporaryAgentModel('paseo', overrides, defaults), {
    modelId: 'demo-code',
    provider: 'openai',
    overrides: { AGNO_MODEL: 'openai:demo-code', AGNO_API_KEY: 'test-codex' },
  })
  const baseUrl = 'https://example.org/v1'
  assert.deepEqual(resolveTemporaryAgentModel('paseo', { ...overrides, OPENAI_BASE_URL: baseUrl }, defaults), {
    modelId: 'demo-code',
    provider: 'custom',
    overrides: { AGNO_MODEL: 'custom:demo-code', AGNO_API_KEY: 'test-codex', AGNO_LLM_BASE_URL: baseUrl },
  })
})

test('缺少模型、服务地址或对应成员密钥时不猜测配置', () => {
  assert.ok('error' in resolveTemporaryAgentModel('agno', {}, []))
  assert.ok('error' in resolveTemporaryAgentModel('agno', { AGNO_MODEL: 'custom:demo' }, []))
  assert.ok('error' in resolveTemporaryAgentModel('paseo', { OPENAI_API_KEY: 'test' }, []))
  assert.ok('error' in resolveTemporaryAgentModel('paseo', { ANTHROPIC_API_KEY: 'test' }, defaults))
  assert.ok('error' in resolveTemporaryAgentModel('paseo', { PASEO_PROVIDER: 'unknown' }, defaults))
})
