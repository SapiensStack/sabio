import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { mock, test } from 'node:test'
import mysql from 'mysql2/promise'
import { drizzle } from 'drizzle-orm/mysql2'
import { and, eq, getTableName } from 'drizzle-orm'
import * as schema from '../src/db/schema.js'
import {
  lockUserMembershipGroups,
  refreshGroupMemberVersions,
} from '../src/db/repositories/groupRepository.js'
import { getGroupMemberVersion } from '../src/services/groupMemberMeta.js'
import { findSabioMeta } from '@sanguinius/sabio-client-sdk'
import type { PersistedMessage } from '../src/db/repositories/messageMentionRepository.js'

const savedMessages: PersistedMessage[] = []
mock.module('../src/db/repositories/messageMentionRepository.js', { namedExports: {
  getMessageByChannelEventKey: async () => undefined,
  persistMessageWithMentions: async (_database: unknown, message: PersistedMessage) => { savedMessages.push(message) },
  persistChannelMessageWithMentions: async (_database: unknown, message: PersistedMessage) => {
    savedMessages.push(message)
    return { message, created: true }
  },
} })
mock.module('../src/utils/orgVisibility.js', { namedExports: { getVisibleUserIds: async () => new Set() } })
mock.module('../src/engine/trigger.js', { namedExports: { onMessageSaved: () => {} } })

mock.module('../src/db/repository.js', {
  namedExports: {
    deleteGroupReadStatusByGroupIds: async () => {},
    deleteGroupReadStatusForUsers: async () => {},
    upsertReadStatusForJoin: async () => {},
  },
})
mock.module('../src/ws/index.js', { namedExports: { broadcast: () => {}, send: () => {}, isOnline: () => true } })
const { createGroupService } = await import('../src/services/group.js')
const { createMessageService } = await import('../src/services/message.js')
const databaseUrl = process.env.GROUP_MEMBER_VERSION_TEST_DATABASE_URL

test('持久化成员版本：变更事务、并发和回滚', { skip: !databaseUrl }, async (context) => {
  const target = new URL(databaseUrl!)
  assert.ok(['127.0.0.1', 'localhost'].includes(target.hostname))
  assert.equal(target.pathname, '/group_member_version_test')
  const pool = mysql.createPool({ uri: databaseUrl!, connectionLimit: 10 })
  const queries: string[] = []
  const database = drizzle(pool, { schema, mode: 'default', logger: { logQuery(query) { queries.push(query) } } })
  context.after(async () => { await pool.end() })
  const initialSchema = await readFile(new URL('../sql/01_schema.sql', import.meta.url), 'utf8')
  for (const table of ['users', 'groups', 'group_members']) {
    const statement = initialSchema.match(new RegExp('CREATE TABLE IF NOT EXISTS `' + table + '`[\\s\\S]*?;'))?.[0]
    assert.ok(statement)
    await pool.query(statement)
  }
  await database.insert(schema.users).values([
    { id: 'user-a', name: '甲', kind: 'person' },
    { id: 'user-b', name: '乙', kind: 'person' },
    { id: 'user-c', name: '丙', kind: 'person' },
    { id: 'agent-1', name: 'Agent', kind: 'agent' },
    { id: '用户😀', name: '系统', kind: 'system' },
    { id: 'deleted-user', name: '已删除', kind: 'person', deleted_at: 1 },
  ])
  await pool.query("INSERT INTO `groups` (id, name) VALUES ('legacy', '旧群'), ('legacy-empty', '空群')")
  await database.insert(schema.groupMembers).values(
    ['user-a', 'agent-1', '用户😀', 'deleted-user'].map(userId => ({ group_id: 'legacy', user_id: userId })),
  )
  const service = createGroupService({ database,
    channelRouter: { resolve: async () => null } as never,
    temporaryAgentGroupRegistry: {
      excludeActiveTemporaryAgents: async ids => ids,
      registerTemporaryAgentWorkflowGroup: async () => {},
      listChildGroupIds: async () => [],
      deleteByGroupIds: async () => {},
    } as never,
  })
  async function assertSnapshot(groupId: string) {
    const group = await service.getGroup(groupId)
    assert.ok(group)
    const members = await service.getGroupMembers(groupId)
    assert.equal(group.member_version, getGroupMemberVersion(members))
    return group.member_version
  }
  async function create(groupId: string, memberIds = ['user-a', 'agent-1']) {
    await service.createGroup({ id: groupId, name: groupId, memberIds, inboundEvent: { channel: 'feishu' } })
    return assertSnapshot(groupId)
  }
  async function removeUser(userId: string) {
    await database.transaction(async transaction => {
      const groupIds = await lockUserMembershipGroups(transaction, userId)
      await transaction.update(schema.users).set({ deleted_at: Date.now() }).where(eq(schema.users.id, userId))
      await refreshGroupMemberVersions(transaction, groupIds)
    }, { isolationLevel: 'read committed' })
  }

  await context.test('已有群版本默认为空，新建空群生成版本', async () => {
    assert.equal((await service.getGroup('legacy'))?.member_version, null)
    assert.equal((await service.getGroup('legacy-empty'))?.member_version, null)
    await create('new-empty', [])
  })
  await context.test('建群、加人、幂等加人和移除同步维护版本', async () => {
    const initial = await create('changes')
    await service.addGroupMembers('changes', ['user-b'], undefined, undefined, { channel: 'feishu' })
    const joined = await assertSnapshot('changes')
    assert.notEqual(joined, initial)
    await service.addGroupMembers('changes', ['user-b'], undefined, undefined, { channel: 'feishu' })
    assert.equal(await assertSnapshot('changes'), joined)
    await service.removeGroupMembers('changes', ['user-b'], undefined, { channel: 'feishu' })
    assert.equal(await assertSnapshot('changes'), initial)
    await service.removeGroupMembers('changes', ['user-b'], undefined, { channel: 'feishu' })
    assert.equal(await assertSnapshot('changes'), initial)
  })
  await context.test('并发修改同群不同成员，最终版本包含全部已提交变更', async () => {
    await create('parallel')
    await Promise.all(['user-b', 'user-c'].map(userId =>
      service.addGroupMembers('parallel', [userId], undefined, undefined, { channel: 'feishu' })))
    assert.equal((await service.getGroupMembers('parallel')).length, 4)
    await assertSnapshot('parallel')
    await Promise.all(['user-b', 'user-c'].map(userId =>
      service.removeGroupMembers('parallel', [userId], undefined, { channel: 'feishu' })))
    assert.equal((await service.getGroupMembers('parallel')).length, 2)
    await assertSnapshot('parallel')
  })
  await context.test('版本写入失败，成员关系和版本一起回滚', async () => {
    const initial = await create('rollback')
    const original = database.transaction.bind(database)
    const failing = new Proxy(database, { get(target, property, receiver) {
      if (property !== 'transaction') return Reflect.get(target, property, receiver)
      return (callback: Parameters<typeof database.transaction>[0], config: Parameters<typeof database.transaction>[1]) =>
        original(transaction => callback(new Proxy(transaction, { get(inner, key, innerReceiver) {
          if (key === 'update') return (table: typeof schema.groups) => {
            if (getTableName(table) === 'groups') throw new Error('version persistence failed')
            return inner.update(table)
          }
          return Reflect.get(inner, key, innerReceiver)
        } })), config)
    } })
    const failingService = createGroupService({ database: failing,
      channelRouter: {} as never, temporaryAgentGroupRegistry: {} as never })
    await assert.rejects(failingService.addGroupMembers('rollback', ['user-b'], undefined, undefined, { channel: 'feishu' }), /version persistence failed/)
    assert.equal(await assertSnapshot('rollback'), initial)
    assert.equal(await service.isGroupMember('rollback', 'user-b'), false)
  })
  await context.test('用户软删除更新全部关联群，和并发入群不漏失效', async () => {
    await create('delete-one', ['user-a', 'agent-1', 'user-b'])
    await create('delete-two', ['user-a', 'agent-1', 'user-b'])
    await create('delete-race')
    await Promise.all([
      removeUser('user-b'),
      service.addGroupMembers('delete-race', ['user-b'], undefined, undefined, { channel: 'feishu' }),
    ])
    for (const groupId of ['delete-one', 'delete-two', 'delete-race']) {
      await assertSnapshot(groupId)
      assert.equal((await service.getGroupMembers(groupId)).some(member => member.id === 'user-b'), false)
    }
  })
  await context.test('事务提交前读者看不到未提交的成员或版本', async () => {
    const initial = await create('visibility', ['user-a', 'agent-1', 'user-c'])
    let release!: () => void
    let ready!: () => void
    const barrier = new Promise<void>(resolve => { release = resolve })
    const started = new Promise<void>(resolve => { ready = resolve })
    const pending = database.transaction(async transaction => {
      const groupIds = await lockUserMembershipGroups(transaction, 'user-c')
      await transaction.update(schema.users).set({ deleted_at: 1 }).where(eq(schema.users.id, 'user-c'))
      await refreshGroupMemberVersions(transaction, groupIds)
      ready()
      await barrier
    }, { isolationLevel: 'read committed' })
    await started
    try {
      assert.equal(await assertSnapshot('visibility'), initial)
    } finally {
      release()
      await pending
    }
    assert.notEqual(await assertSnapshot('visibility'), initial)
  })
  await context.test('物理清理已软删用户，不改变有效成员快照', async () => {
    const initial = getGroupMemberVersion(await service.getGroupMembers('legacy'))
    await database.delete(schema.groupMembers).where(and(eq(schema.groupMembers.group_id, 'legacy'), eq(schema.groupMembers.user_id, 'deleted-user')))
    await database.delete(schema.users).where(eq(schema.users.id, 'deleted-user'))
    assert.equal(getGroupMemberVersion(await service.getGroupMembers('legacy')), initial)
    assert.equal((await service.getGroup('legacy'))?.member_version, null)
  })
  const messageService = createMessageService({ database, group: service,
    onboarding: { tryInterceptOnboarding: async () => null },
    groupResponseRouter: { resolve: async () => ({ responderAgentIds: [] }) },
    temporaryAgentGroup: {
      isTemporaryAgent: async () => true,
      resolveTemporaryAgentTaskGroup: async () => ({ redirected: true, created: false, taskGroupId: 'task-target' }),
    },
    wfeMessageContext: { parseWfeMessageContext: (content: string) => content.includes('task-body')
      ? { workflowInstanceId: 'workflow-1', stepId: 'step-1', stepType: 'task' } : null },
    messageAttachment: {
      resolvePendingMessageAttachments: async () => [],
      bindMessageAttachments: async () => {},
      getMessageAttachmentsByMessageIds: async () => new Map(),
    },
    teamchatMessageContext: {
      appendPrecedingMessageMeta: async ({ content }: { content: string }) => content,
      getPrecedingMessageSender: async () => null,
    },
  } as never)
  for (const inbound of [false, true]) {
    await context.test(`${inbound ? '飞书入站' : '原生消息'}复用群记录版本，不新增成员快照查询`, async () => {
      const expected = await assertSnapshot('changes')
      queries.length = 0
      const result = await messageService.sendMessage({ fromId: 'user-a', fromKind: 'person', kind: 'group',
        to: 'changes', content: '测试消息', ...(inbound ? { inboundChannel: 'feishu', channelMsgId: 'feishu-event-1' } : {}) })
      assert.ok(result.ok)
      const meta = findSabioMeta(result.payload.content, 'group-members')
      assert.equal(meta?.fields.memberVersion, expected)
      assert.equal(meta?.fields.groupId, 'changes')
      assert.equal(savedMessages.at(-1)?.content, result.payload.content)
      assert.equal(queries.filter(query => query.includes('`member_version`')).length, 1)
      assert.equal(queries.some(query => /inner join `users`/.test(query) && /`kind`/.test(query)), false)
    })
  }
  await context.test('任务群重定向使用目标群版本，不复用原群版本', async () => {
    const original = await assertSnapshot('changes')
    const expected = await create('task-target', ['user-a', 'agent-1', '用户😀'])
    assert.notEqual(original, expected)
    queries.length = 0
    const result = await messageService.sendMessage({ fromId: 'user-a', fromKind: 'person', kind: 'group',
      to: 'changes', content: '@agent-1 task-body' })
    assert.ok(result.ok)
    assert.equal(result.payload.to, 'task-target')
    assert.equal(findSabioMeta(result.payload.content, 'group-members')?.fields.memberVersion, expected)
    assert.equal(findSabioMeta(result.payload.content, 'group-members')?.fields.groupId, 'task-target')
  })
  await context.test('非法非空版本拒绝发送', async () => {
    const original = await assertSnapshot('changes')
    const savedCount = savedMessages.length
    await database.update(schema.groups).set({ member_version: '' }).where(eq(schema.groups.id, 'changes'))
    try {
      await assert.rejects(messageService.sendMessage({ fromId: 'user-a', fromKind: 'person', kind: 'group',
        to: 'changes', content: '不得发送' }), /Invalid group member version/)
      assert.equal(savedMessages.length, savedCount)
    } finally {
      await database.update(schema.groups).set({ member_version: original }).where(eq(schema.groups.id, 'changes'))
    }
  })
  await context.test('空版本正常发送且不初始化，成员变更后才携带版本', async () => {
    await pool.query("INSERT INTO `groups` (id, name) VALUES ('unversioned', '空版本群')")
    await database.insert(schema.groupMembers).values(
      ['user-a', 'agent-1'].map(userId => ({ group_id: 'unversioned', user_id: userId })),
    )
    for (const inbound of [false, true]) {
      queries.length = 0
      const result = await messageService.sendMessage({ fromId: 'user-a', fromKind: 'person', kind: 'group',
        to: 'unversioned', content: '正常发送',
        ...(inbound ? { inboundChannel: 'feishu', channelMsgId: 'unversioned-event' } : {}) })
      assert.ok(result.ok)
      assert.equal(findSabioMeta(result.payload.content, 'group-members'), null)
      assert.equal(queries.some(query => query.startsWith('update `groups`')), false)
      assert.equal(queries.some(query => /inner join `users`/.test(query) && /`kind`/.test(query)), false)
      assert.equal((await service.getGroup('unversioned'))?.member_version, null)
    }
    await service.addGroupMembers('unversioned', ['用户😀'], undefined, undefined, { channel: 'feishu' })
    const expected = await assertSnapshot('unversioned')
    const result = await messageService.sendMessage({ fromId: 'user-a', fromKind: 'person', kind: 'group',
      to: 'unversioned', content: '成员变更后发送' })
    assert.ok(result.ok)
    assert.equal(findSabioMeta(result.payload.content, 'group-members')?.fields.memberVersion, expected)
  })
})
