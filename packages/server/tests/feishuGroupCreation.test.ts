/** 飞书建群机器人邀请规划与失败补偿测试。 */
import assert from 'node:assert/strict'
import test from 'node:test'
import {
  batchFeishuBotAppIds,
  executeFeishuGroupCreation,
  FeishuGroupRollbackError,
  planFeishuGroupBotInvites,
} from '../src/channel/providers/feishu/feishuGroupCreation.js'

/** 生成指定数量的机器人 App ID。 */
function createBotAppIds(count: number): string[] {
  return Array.from({ length: count }, (_, index) => `cli_bot_${index + 1}`)
}

test('机器人 App ID 去重后按每批五个拆分', () => {
  const appIds = createBotAppIds(11)
  const batches = batchFeishuBotAppIds([...appIds, appIds[0]!])

  assert.deepEqual(batches.map(batch => batch.length), [5, 5, 1])
  assert.deepEqual(batches.flat(), appIds)
})

test('建群计划排除自动入群的操作机器人', () => {
  const operatorAppId = 'cli_wfe'
  const otherBotAppIds = createBotAppIds(5)
  const plan = planFeishuGroupBotInvites(operatorAppId, [operatorAppId, ...otherBotAppIds])

  assert.deepEqual(plan.initialBotAppIds, otherBotAppIds)
  assert.deepEqual(plan.additionalBotAppIdBatches, [])
  assert.equal(plan.totalBotCount, 6)
})

test('建群计划支持十五个机器人并拒绝超过群上限', () => {
  const operatorAppId = 'cli_wfe'
  const maximumPlan = planFeishuGroupBotInvites(operatorAppId, createBotAppIds(14))

  assert.equal(maximumPlan.totalBotCount, 15)
  assert.deepEqual(maximumPlan.initialBotAppIds.length, 5)
  assert.deepEqual(maximumPlan.additionalBotAppIdBatches.map(batch => batch.length), [5, 4])
  assert.throws(
    () => planFeishuGroupBotInvites(operatorAppId, createBotAppIds(15)),
    /最多支持 15 个机器人，当前需要 16 个/,
  )
})

test('建群后按计划顺序追加剩余机器人', async () => {
  const plan = planFeishuGroupBotInvites('cli_wfe', createBotAppIds(12))
  const operations: string[] = []

  const chatId = await executeFeishuGroupCreation({
    plan,
    createGroup: async initialBotAppIds => {
      operations.push(`create:${initialBotAppIds.join(',')}`)
      return 'oc_group'
    },
    addBotBatch: async (createdChatId, botAppIds) => {
      operations.push(`add:${createdChatId}:${botAppIds.join(',')}`)
    },
    rollbackGroup: async createdChatId => {
      operations.push(`rollback:${createdChatId}`)
    },
  })

  assert.equal(chatId, 'oc_group')
  assert.deepEqual(operations, [
    `create:${createBotAppIds(5).join(',')}`,
    `add:oc_group:${createBotAppIds(10).slice(5).join(',')}`,
    `add:oc_group:${createBotAppIds(12).slice(10).join(',')}`,
  ])
})

test('追加机器人失败时删除已创建的飞书群并保留原始错误', async () => {
  const inviteError = new Error('invite failed')
  const operations: string[] = []

  await assert.rejects(
    executeFeishuGroupCreation({
      plan: planFeishuGroupBotInvites('cli_wfe', createBotAppIds(6)),
      createGroup: async () => 'oc_group',
      addBotBatch: async createdChatId => {
        operations.push(`add:${createdChatId}`)
        throw inviteError
      },
      rollbackGroup: async createdChatId => {
        operations.push(`rollback:${createdChatId}`)
      },
    }),
    error => error === inviteError,
  )
  assert.deepEqual(operations, ['add:oc_group', 'rollback:oc_group'])
})

test('追加和回滚均失败时返回包含群 ID 的组合错误', async () => {
  const inviteError = new Error('invite failed')
  const rollbackError = new Error('rollback failed')

  await assert.rejects(
    executeFeishuGroupCreation({
      plan: planFeishuGroupBotInvites('cli_wfe', createBotAppIds(6)),
      createGroup: async () => 'oc_orphan',
      addBotBatch: async () => { throw inviteError },
      rollbackGroup: async () => { throw rollbackError },
    }),
    error => {
      assert.ok(error instanceof FeishuGroupRollbackError)
      assert.equal(error.chatId, 'oc_orphan')
      assert.equal(error.cause, inviteError)
      assert.equal(error.rollbackError, rollbackError)
      return true
    },
  )
})

test('飞书建群本身失败时不执行回滚', async () => {
  let rollbackCalled = false

  await assert.rejects(
    executeFeishuGroupCreation({
      plan: planFeishuGroupBotInvites('cli_wfe', createBotAppIds(1)),
      createGroup: async () => { throw new Error('create failed') },
      addBotBatch: async () => undefined,
      rollbackGroup: async () => { rollbackCalled = true },
    }),
    /create failed/,
  )
  assert.equal(rollbackCalled, false)
})
