import assert from 'node:assert/strict'
import test from 'node:test'
import { setImmediate } from 'node:timers/promises'
import { asValue, createContainer } from 'awilix'
import { FeishuGroupMemberSync } from '../src/channel/providers/feishu/feishuGroupMemberSync.js'
import { setServiceContainer } from '../src/di/serviceContainer.js'
import type { AppCradle } from '../src/di/types.js'

const container = createContainer<AppCradle>()
setServiceContainer(container)

function createSyncState(boundIds: string[] = []) {
  const bindings = new Map(boundIds.map(id => [id, `user_${id}`]))
  const members = new Map<string, Set<string>>()
  const joins: unknown[][] = []
  const bindingQueries: string[][] = []
  const groupReads: string[] = []
  let bindingError: Error | undefined
  let groupReadError: Error | undefined
  let joinError: Error | undefined

  container.register({
    group: asValue({
      async getGroupMembers(groupId: string) {
        groupReads.push(groupId)
        if (groupReadError) throw groupReadError
        return [...(members.get(groupId) ?? [])].map(id => ({ id }))
      },
      async addGroupMembers(...args: unknown[]) {
        joins.push(args)
        await setImmediate()
        if (joinError) throw joinError
        const [groupId, userIds] = args as [string, string[]]
        const groupMembers = members.get(groupId) ?? new Set<string>()
        for (const userId of userIds) groupMembers.add(userId)
        members.set(groupId, groupMembers)
      },
    }),
  })

  return {
    sync: new FeishuGroupMemberSync({
      async batchExternalToPersonId(unionIds: string[]) {
        bindingQueries.push(unionIds)
        if (bindingError) throw bindingError
        return new Map(unionIds.filter(unionId => bindings.has(unionId)).map(unionId => [unionId, bindings.get(unionId)!]))
      },
    }), bindings, members, joins, bindingQueries, groupReads,
    throwBinding(error?: Error) { bindingError = error },
    throwGroupRead(error?: Error) { groupReadError = error },
    throwJoin(error?: Error) { joinError = error },
  }
}

test('多个机器人同时收到相同或重叠的入群事件时，每人只加入一次', async () => {
  const state = createSyncState(['on_new', 'on_other'])
  await Promise.all([
    state.sync.syncMembers('oc_group', 'sabio_group', ['on_new', 'on_other', 'on_new']),
    state.sync.syncMembers('oc_group', 'sabio_group', ['on_other', 'on_new']),
    state.sync.syncMembers('oc_group', 'sabio_group', ['on_new']),
  ])

  assert.equal(state.joins.length, 1)
  assert.equal(state.bindingQueries.length, 1)
  assert.equal(state.groupReads.length, 1)
  assert.equal(state.members.get('sabio_group')?.size, 2)
})

test('已有绑定重复送达不重复加入或重置入群状态', async () => {
  const state = createSyncState()
  state.bindings.set('on_existing', 'existing_user')
  await state.sync.syncMembers('oc_group', 'sabio_group', ['on_existing'])
  await state.sync.syncMembers('oc_group', 'sabio_group', ['on_existing'])

  assert.equal(state.joins.length, 1)
})

test('不同群的成员同步不会因同一用户的去重键而互相丢失', async () => {
  const state = createSyncState()
  state.bindings.set('on_existing', 'existing_user')
  await Promise.all([
    state.sync.syncMembers('oc_first', 'first_group', ['on_existing']),
    state.sync.syncMembers('oc_second', 'second_group', ['on_existing']),
  ])

  assert.equal(state.joins.length, 2)
  assert.ok(state.members.get('first_group')?.has('existing_user'))
  assert.ok(state.members.get('second_group')?.has('existing_user'))
})

test('没有有效新增用户时不执行注册和群写入', async () => {
  const state = createSyncState()
  await state.sync.syncMembers('oc_group', 'sabio_group', [])
  assert.deepEqual(state.joins, [])
  assert.deepEqual(state.bindingQueries, [])
  assert.deepEqual(state.groupReads, [])
})

test('已有绑定的群同步失败后可重试', async () => {
  const state = createSyncState(['on_new'])
  const failure = new Error('group write failed')
  state.throwJoin(failure)
  await assert.rejects(state.sync.syncMembers('oc_group', 'sabio_group', ['on_new']), error => error === failure)
  state.throwJoin()
  await state.sync.syncMembers('oc_group', 'sabio_group', ['on_new'])
  assert.equal(state.joins.length, 2)
  assert.ok(state.members.get('sabio_group')?.has('user_on_new'))
})

test('100个已有身份仅批量查询一次、读取群一次、批量写入一次', async () => {
  const state = createSyncState()
  const unionIds = Array.from({ length: 100 }, (_, index) => `on_${index}`)
  for (const unionId of unionIds) state.bindings.set(unionId, `user_${unionId}`)
  state.members.set('sabio_group', new Set(['user_on_0']))
  state.bindings.set('on_alias', 'user_on_1')
  const requestedIds = [...unionIds, 'on_alias']
  await state.sync.syncMembers('oc_group', 'sabio_group', [...requestedIds, 'on_1'])

  assert.deepEqual(state.bindingQueries, [requestedIds])
  assert.deepEqual(state.groupReads, ['sabio_group'])
  assert.equal(state.joins.length, 1)
  assert.deepEqual(state.joins[0][1], unionIds.slice(1).map(unionId => `user_${unionId}`))
})

test('重叠批次只认领尚未处理的用户，不漏掉额外成员', async () => {
  const state = createSyncState(['on_first', 'on_shared', 'on_last'])
  await Promise.all([
    state.sync.syncMembers('oc_group', 'sabio_group', ['on_first', 'on_shared']),
    state.sync.syncMembers('oc_group', 'sabio_group', ['on_shared', 'on_last']),
  ])

  assert.deepEqual(state.bindingQueries, [['on_first', 'on_shared'], ['on_last']])
  assert.equal(state.joins.length, 2)
  assert.equal(state.members.get('sabio_group')?.size, 3)
})

test('批量身份查询失败向上传播，释放所有占位后可以重试', async () => {
  const state = createSyncState(['on_first', 'on_second'])
  const failure = new Error('binding query failed')
  state.throwBinding(failure)
  const results = await Promise.allSettled([
    state.sync.syncMembers('oc_group', 'sabio_group', ['on_first', 'on_second']),
    state.sync.syncMembers('oc_group', 'sabio_group', ['on_second']),
  ])
  for (const result of results) {
    assert.equal(result.status, 'rejected')
    if (result.status === 'rejected') assert.equal(result.reason, failure)
  }
  assert.equal(state.bindingQueries.length, 1)
  assert.deepEqual(state.groupReads, [])
  state.throwBinding()
  await state.sync.syncMembers('oc_group', 'sabio_group', ['on_first', 'on_second'])
  assert.equal(state.members.get('sabio_group')?.size, 2)
})

test('未获授权的用户不阻止同批已有身份入群', async () => {
  const state = createSyncState()
  state.bindings.set('on_existing', 'existing_user')
  await state.sync.syncMembers('oc_group', 'sabio_group', ['on_unknown', 'on_existing'])
  assert.deepEqual(state.joins[0][1], ['existing_user'])
  assert.equal(state.bindings.has('on_unknown'), false)
})

test('群成员读取失败不伪装成空群，下次复用身份补齐群关系', async () => {
  const state = createSyncState(['on_new'])
  const failure = new Error('group read failed')
  state.throwGroupRead(failure)
  await assert.rejects(state.sync.syncMembers('oc_group', 'sabio_group', ['on_new']), error => error === failure)
  assert.deepEqual(state.joins, [])
  state.throwGroupRead()
  await state.sync.syncMembers('oc_group', 'sabio_group', ['on_new'])
  assert.equal(state.joins.length, 1)
})

test('混合入群只注册未绑定者，单人失败不阻断其他成员并允许重试', async () => {
  const state = createSyncState(['known'])
  const attempts: string[] = []
  container.register({
    feishuExternalIdentity: asValue({
      async tryAutoRegister(unionId: string, tenantKey: string) {
        attempts.push(unionId + ':' + tenantKey)
        if (unionId === 'failed') throw new Error('directory unavailable')
        return { sabioUserId: tenantKey === 'allowed' ? 'created' : null }
      },
    }),
  })
  const tenants = new Map([['new', 'allowed'], ['denied', 'other'], ['failed', 'allowed']])
  await assert.rejects(state.sync.syncMembers('chat', 'group', ['known', 'new', 'denied', 'failed'], tenants), /directory unavailable/)
  assert.deepEqual(state.joins[0][1], ['user_known', 'created'])
  assert.deepEqual(attempts, ['new:allowed', 'denied:other', 'failed:allowed'])
  await assert.rejects(state.sync.syncMembers('chat', 'group', ['failed'], tenants), /directory unavailable/)
  assert.equal(attempts.length, 4)
})
