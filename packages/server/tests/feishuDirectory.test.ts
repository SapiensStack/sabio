import assert from 'node:assert/strict'
import test from 'node:test'
import { asValue, createContainer } from 'awilix'
import type { AppCradle } from '../src/di/types.js'
import { registerExternalPlugins } from '../src/plugin/index.js'
import { createFeishuIdentityService, type FeishuIdentityServiceDependencies } from '../src/services/feishuIdentity.js'
import { users, channelBindings } from '../src/db/schema.js'

test('主应用配置完整时仅为同租户用户注册，同一身份并发只开户一次', async context => {
  const previous = process.env
  process.env = { ...previous, SABIO_FEISHU_APP_ID: 'test', SABIO_FEISHU_APP_SECRET: '' }
  context.after(() => { process.env = previous })
  const getMainTenantKey = context.mock.fn(async () => 'tenant-b')
  const lookup = context.mock.fn(async () => ({ name: 'Test', email: 'test@example.org' }))
  const provision = context.mock.fn(async () => ({ id: 'person-a' }))
  const container = createContainer<AppCradle>()
  container.register({
    presetEnvVars: asValue({}),
    mcpService: asValue({}),
    feishuIdentity: asValue({
      getMainTenantKey,
      findSabioUserIdByFeishuUnionId: async () => null,
      fetchFeishuDirectoryUserByUnionId: lookup,
      resolveSabioUserByFeishuUnionId: provision,
    }),
  })
  await registerExternalPlugins(container, { reservedMcpToolNames: [] })
  assert.equal(container.hasRegistration('feishuExternalIdentity'), false)
  process.env.SABIO_FEISHU_APP_SECRET = 'test'
  await registerExternalPlugins(container, { reservedMcpToolNames: [] })
  const service = container.resolve('feishuExternalIdentity')
  getMainTenantKey.mock.mockImplementationOnce(async () => { throw new Error('tenant unavailable') })
  await assert.rejects(service.tryAutoRegister('member', 'tenant-b'), /tenant unavailable/)
  for (const tenant of ['', 'other']) {
    assert.equal((await service.tryAutoRegister('member', tenant)).sabioUserId, null)
  }
  assert.equal(lookup.mock.callCount(), 0)
  const results = await Promise.all([
    service.tryAutoRegister('member', 'tenant-b'),
    service.tryAutoRegister('member', 'tenant-b'),
    service.tryAutoRegister('member', 'other'),
  ])
  assert.deepEqual(results.map(result => result.sabioUserId), ['person-a', 'person-a', null])
  assert.equal(lookup.mock.callCount(), 1)
  assert.equal(provision.mock.callCount(), 1)
  lookup.mock.mockImplementationOnce(async () => { throw new Error('directory unavailable') })
  await assert.rejects(service.tryAutoRegister('another', 'tenant-b'), /directory unavailable/)
  assert.equal(provision.mock.callCount(), 1)
  assert.equal((await service.tryAutoRegister('another', 'tenant-b')).sabioUserId, 'person-a')
})

test('主应用租户查询失败后可重试，并发和后续查询共享成功结果', async context => {
  const identity = createFeishuIdentityService({
    feishuTenantToken: { getFeishuTenantAccessToken: async () => 'test' },
  } as FeishuIdentityServiceDependencies)
  const request = context.mock.method(globalThis, 'fetch', async () =>
    Response.json({ code: 0, data: { tenant: { tenant_key: 'tenant-b' } } }))
  for (const response of [
    new Response(null, { status: 503 }),
    Response.json({ code: 1, data: { tenant: { tenant_key: 'tenant-b' } } }),
    Response.json({ code: 0, data: { tenant: { tenant_key: ' ' } } }),
  ]) {
    request.mock.mockImplementationOnce(async () => response)
    await assert.rejects(identity.getMainTenantKey())
  }
  assert.deepEqual(await Promise.all([identity.getMainTenantKey(), identity.getMainTenantKey()]), ['tenant-b', 'tenant-b'])
  assert.equal(await identity.getMainTenantKey(), 'tenant-b')
  assert.equal(request.mock.callCount(), 4)
})

test('通讯录拒绝不匹配、状态缺失和停用用户，接口异常不会当作成功', async context => {
  const identity = createFeishuIdentityService({
    feishuTenantToken: { getFeishuTenantAccessToken: async () => 'test' },
  } as FeishuIdentityServiceDependencies)
  const user = { name: 'Test', union_id: 'member', status: { is_activated: true } }
  const request = context.mock.method(globalThis, 'fetch', async () => Response.json({ code: 0, data: { user } }))
  assert.equal((await identity.fetchFeishuDirectoryUserByUnionId('member'))?.name, 'Test')
  assert.equal(await identity.fetchFeishuDirectoryUserByUnionId('other'), null)
  for (const status of [undefined, { is_activated: false }, { is_activated: true, is_frozen: true }, { is_activated: true, is_resigned: true }]) {
    request.mock.mockImplementationOnce(async () => Response.json({ code: 0, data: { user: { ...user, status } } }))
    assert.equal(await identity.fetchFeishuDirectoryUserByUnionId('member'), null)
  }
  request.mock.mockImplementationOnce(async () => new Response(null, { status: 503 }))
  await assert.rejects(identity.fetchFeishuDirectoryUserByUnionId('member'), /HTTP 503/)
})

test('创建用户和飞书绑定共用事务，绑定失败时事务向外抛错', async () => {
  const writes: unknown[] = []
  const select = () => ({ from: () => ({ where: () => ({ limit: async () => [] }) }) })
  const transaction = {
    select,
    insert(table: unknown) {
      return {
        async values() {
          writes.push(table)
          if (table === channelBindings) throw new Error('binding failed')
        },
      }
    },
  }
  const identity = createFeishuIdentityService({
    database: { select, transaction: async (callback: (tx: typeof transaction) => Promise<void>) => callback(transaction) },
  } as unknown as FeishuIdentityServiceDependencies)
  await assert.rejects(identity.resolveSabioUserByFeishuUnionId({ unionId: 'member', name: 'Test' }), /binding failed/)
  assert.deepEqual(writes, [users, channelBindings])
})
