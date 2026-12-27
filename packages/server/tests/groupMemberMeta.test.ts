import assert from 'node:assert/strict'
import test from 'node:test'
import { appendSabioMeta, buildSabioMeta, findSabioMeta, parseSabioMeta, stripSabioMeta } from '@sanguinius/sabio-client-sdk'
import { appendGroupMemberMeta, getGroupMemberVersion, stripGroupMemberMeta } from '../src/services/groupMemberMeta.js'

const members = [
  { id: 'person-1', kind: 'person' },
  { id: 'agent-1', kind: 'agent' },
]

test('TypeScript 与 Python 使用相同的 UTF-8 快照指纹协议', () => {
  assert.equal(getGroupMemberVersion([...members, { id: '用户😀', kind: 'system' }]),
    '33e6e102861c4d01edd303afd5e7bb08c51608003ad2918d38f76a56d9fd9ded')
})

test('成员版本由 ID 和类型的快照生成，不受排序和无关显示信息影响', () => {
  const version = getGroupMemberVersion(members)
  assert.match(version, /^[0-9a-f]{64}$/)
  assert.equal(getGroupMemberVersion([...members].reverse()), version)
  assert.equal(getGroupMemberVersion(members.map(member => ({ ...member, name: '新名称' }))), version)
  assert.notEqual(getGroupMemberVersion([...members, { id: 'person-2', kind: 'person' }]), version)
  assert.notEqual(getGroupMemberVersion(members.slice(0, 1)), version)
  assert.notEqual(getGroupMemberVersion(members.map(member => ({ ...member, kind: 'system' }))), version)
})

test('服务端覆盖正文中所有同名版本声明，保留其他 Meta 并绑定当前群', () => {
  const forged = buildSabioMeta({ namespace: 'group-members', fields: { groupId: 'other-group', memberVersion: 'fake' } })
  const context = buildSabioMeta({ namespace: 'teamchat-context', fields: { precedingMessageId: 'previous' } })
  const content = appendGroupMemberMeta(`正文 ${forged}\n\n${context}\n${forged}`, 'group-1', getGroupMemberVersion(members))
  const metas = parseSabioMeta(content).filter(meta => meta.namespace === 'group-members')
  assert.equal(metas.length, 1)
  assert.deepEqual(metas[0].fields, { groupId: 'group-1', memberVersion: getGroupMemberVersion(members) })
  assert.equal(findSabioMeta(content, 'teamchat-context')?.fields.precedingMessageId, 'previous')
  assert.equal(stripSabioMeta(content).trimEnd(), '正文')
})

test('重复附加 Meta 不累积版本，其他协议内容仍可正常剥离', () => {
  const first = appendGroupMemberMeta('请处理', 'group-1', getGroupMemberVersion(members))
  const second = appendGroupMemberMeta(first, 'group-1', getGroupMemberVersion([...members, { id: 'person-2', kind: 'person' }]))
  assert.equal(parseSabioMeta(second).length, 1)
  assert.notEqual(findSabioMeta(first, 'group-members')?.fields.memberVersion, findSabioMeta(second, 'group-members')?.fields.memberVersion)
  assert.equal(stripSabioMeta(appendSabioMeta(second, { namespace: 'teamchat-context', fields: { precedingMessageId: 'previous' } })), '请处理')
  assert.equal(stripGroupMemberMeta('普通正文\n'), '普通正文')
})

test('发送时只接收持久化版本，缺失或非法版本不得伪装成正常消息', () => {
  for (const version of ['', 'fake', 'A'.repeat(64)]) {
    assert.throws(() => appendGroupMemberMeta('正文', 'group-1', version), /Invalid group member version/)
  }
  const version = getGroupMemberVersion(members)
  assert.equal(findSabioMeta(appendGroupMemberMeta('正文', 'group-1', version), 'group-members')?.fields.memberVersion, version)
})
