/** 飞书渠道身份绑定的幂等与冲突保护测试。 */
import assert from 'node:assert/strict'
import test from 'node:test'
import {
  createFeishuIdentityService,
  type FeishuIdentityServiceDependencies,
} from '../src/services/feishuIdentity.js'

interface BindingRow {
  id: string
  owner_id: string
  external_id: string
  config: Record<string, unknown> | null
}

/** 创建只实现绑定方法所需查询链的内存数据库。 */
function createBindingDatabase(initialRows: BindingRow[] = []) {
  const rows = [...initialRows]
  let selectCount = 0
  let insertCount = 0
  let updateCount = 0

  const database = {
    select() {
      const queryIndex = selectCount++
      return {
        from() {
          return {
            where() {
              return {
                async limit() {
                  const isOwnerQuery = queryIndex % 2 === 0
                  const row = rows.find(binding => isOwnerQuery
                    ? binding.owner_id === 'oidc-user'
                    : binding.external_id === 'on_example_user')
                  return row ? [row] : []
                },
              }
            },
          }
        },
      }
    },
    insert() {
      return {
        async values(value: Record<string, unknown>) {
          insertCount += 1
          rows.push({
            id: String(value.id),
            owner_id: String(value.owner_id),
            external_id: String(value.external_id),
            config: value.config as Record<string, unknown>,
          })
        },
      }
    },
    update() {
      return {
        set(value: { config: Record<string, unknown> }) {
          return {
            async where() {
              updateCount += 1
              const row = rows.find(binding => binding.owner_id === 'oidc-user')
              if (row) row.config = value.config
            },
          }
        },
      }
    },
  }

  return {
    database,
    rows,
    get insertCount() { return insertCount },
    get updateCount() { return updateCount },
  }
}

/** 创建仅用于测试渠道绑定方法的飞书身份服务。 */
function createBindingService(database: ReturnType<typeof createBindingDatabase>['database']) {
  return createFeishuIdentityService({
    database,
    feishuTenantToken: { async getFeishuTenantAccessToken() { return '' } },
  } as unknown as FeishuIdentityServiceDependencies)
}

const bindingInput = {
  userId: 'oidc-user',
  unionId: 'on_example_user',
  name: '飞书用户',
  email: 'directory@example.com',
  bindingConfig: {
    source: 'directory_sso',
    directory: { userId: '1' },
  },
}

test('示例飞书绑定重复执行时复用记录并保持 目录 配置格式', async () => {
  const state = createBindingDatabase()
  const service = createBindingService(state.database)

  await service.bindSabioUserToFeishuIdentity(bindingInput)
  await service.bindSabioUserToFeishuIdentity(bindingInput)

  assert.equal(state.insertCount, 1)
  assert.equal(state.updateCount, 1)
  assert.equal(state.rows.length, 1)
  assert.deepEqual(state.rows[0]?.config, {
    name: bindingInput.name,
    email: bindingInput.email,
    source: 'directory_sso',
    directory: { userId: '1' },
  })
})

test('示例飞书绑定不会覆盖其他 Sabio 用户占用的 unionId', async () => {
  const state = createBindingDatabase([{
    id: 'existing-binding',
    owner_id: 'another-user',
    external_id: bindingInput.unionId,
    config: { source: 'directory_sso' },
  }])
  const service = createBindingService(state.database)

  await assert.rejects(
    service.bindSabioUserToFeishuIdentity(bindingInput),
    /already belongs to another Sabio user/,
  )
  assert.equal(state.insertCount, 0)
  assert.equal(state.updateCount, 0)
})

test('查询现有飞书身份只返回绑定用户 ID，不产生写入', async () => {
  const state = createBindingDatabase([{
    id: 'existing-binding', owner_id: 'oidc-user', external_id: bindingInput.unionId, config: null,
  }])
  const service = createBindingService(state.database)
  assert.equal(await service.findSabioUserIdByFeishuUnionId(bindingInput.unionId), 'oidc-user')
  assert.equal(state.insertCount, 0)
  assert.equal(state.updateCount, 0)
})

test('查询未绑定飞书身份时返回空，不创建占位成员', async () => {
  const state = createBindingDatabase()
  const service = createBindingService(state.database)
  assert.equal(await service.findSabioUserIdByFeishuUnionId(bindingInput.unionId), null)
  assert.equal(state.insertCount, 0)
})
