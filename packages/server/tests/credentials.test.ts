/** 凭据契约执行器的 Provider 隔离与注册快照测试。 */
import assert from 'node:assert/strict'
import test from 'node:test'
import type { AppCradle } from '../src/di/types.js'
import type { CredentialProvider } from '../src/plugin/core/types.js'
import { createCredentialService, CredentialError, credentialMemoryKey } from '../src/plugin/core/credentials.js'

const agent = { id: 'agent-1', name: 'Agent', avatar: null }

/** 构造仅包含五项契约的最小 Provider。 */
function createProvider(id: string): CredentialProvider {
  return {
    id, name: id, description: `${id} credentials`,
    async query() { return { configured: false } },
    async provision() {},
  }
}

test('空 Provider 列表可正常查询，未知 Provider 无法开户', async () => {
  const service = createCredentialService([], {} as AppCradle)
  assert.deepEqual(await service.query(agent), [])
  await assert.rejects(service.provision('unknown', agent), { statusCode: 404 })
})

test('Provider 元数据不能为空，稳定 ID 不允许重复', () => {
  assert.throws(() => createCredentialService([createProvider('')], {} as AppCradle), /must not be empty/)
  assert.throws(() => createCredentialService([createProvider('sample'), createProvider('sample')], {} as AppCradle), /already registered/)
})

test('注册快照不受调用方后续修改影响，Provider 接收目标 Agent 及注入依赖', async () => {
  const dependencies = { marker: 'injected' } as unknown as AppCradle
  let provisioned = false
  const provider = createProvider('sample')
  provider.query = async (target, injected) => {
    assert.equal(target, agent)
    assert.equal(injected, dependencies)
    return { configured: true, content: 'secret' }
  }
  provider.provision = async (target, injected) => {
    assert.equal(target, agent)
    assert.equal(injected, dependencies)
    provisioned = true
  }
  const providers = [provider]
  const service = createCredentialService(providers, dependencies)
  providers.push(createProvider('late'))
  provider.query = async () => { throw new Error('mutated') }
  const entries = await service.query(agent)
  assert.deepEqual(entries, [{ id: 'sample', name: 'sample', description: 'sample credentials', configured: true, injectMemory: true, error: null }])
  await service.provision('sample', agent)
  assert.equal(provisioned, true)
})

test('默认将说明和原文注入初始记忆，保留人工记忆、不泄露到管理查询或其他 Agent', async () => {
  const provider = createProvider('example')
  const content = ' { "password": " secret " }\n'
  provider.query = async target => target.id === agent.id
    ? { configured: true, content }
    : { configured: false }
  const service = createCredentialService([provider], {} as AppCradle)
  const memory = await service.buildInitialMemory(agent, '人工记忆', new Map())
  assert.equal(memory, `人工记忆\n\n## example凭据\n\nexample credentials\n\n${content}`)
  assert.equal(JSON.stringify(await service.query(agent)).includes('secret'), false)
  assert.equal(await service.buildInitialMemory({ ...agent, id: 'other-agent' }, '', new Map()), '')
  const disabled = new Map([[credentialMemoryKey('example'), 'false']])
  assert.equal(await service.buildInitialMemory(agent, '人工记忆', disabled), '人工记忆')
  assert.equal((await service.query(agent, disabled))[0].injectMemory, false)
})

test('关闭时不读取凭据，未配置或查询失败不注入且不阻断其他凭据', async () => {
  const disabled = createProvider('disabled')
  disabled.query = async () => { assert.fail('关闭时不得读取凭据') }
  const broken = createProvider('broken')
  broken.query = async () => { throw new Error('secret') }
  const missing = createProvider('missing')
  missing.query = async () => ({ configured: false, content: 'unconfigured-secret' })
  const healthy = createProvider('healthy')
  healthy.query = async () => ({ configured: true, content: 'healthy-secret' })
  const service = createCredentialService([disabled, broken, missing, healthy], {} as AppCradle)
  const memory = await service.buildInitialMemory(agent, '', new Map([[credentialMemoryKey('disabled'), 'false']]))
  assert.equal(memory, '## healthy凭据\n\nhealthy credentials\n\nhealthy-secret')
})

test('单项查询错误不影响其他 Provider，未知错误内容不外泄', async () => {
  const broken = createProvider('broken')
  broken.query = async () => { throw new Error('secret token') }
  const known = createProvider('known')
  known.query = async () => { throw new CredentialError('Service unavailable', 503, 'UNAVAILABLE') }
  const service = createCredentialService([broken, known, createProvider('healthy')], {} as AppCradle)
  const entries = await service.query(agent)
  assert.deepEqual(entries.map(entry => [entry.id, entry.configured, entry.error]), [
    ['broken', null, 'Credential query failed'],
    ['known', null, 'Service unavailable'],
    ['healthy', false, null],
  ])
})
