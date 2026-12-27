import assert from 'node:assert/strict'
import test from 'node:test'
import { resolveMentionedUserIds } from '../src/db/repositories/messageMentionRepository.js'

const members = [
  { id: 'agent-1', name: '助手一号' },
  { id: 'person-1', name: '张三' },
  { id: 'person-2', name: '张三' },
]

test('resolves mentions from user id and display name', () => {
  assert.deepEqual(resolveMentionedUserIds('@agent-1 请处理，@张三 请确认', members), [
    'agent-1',
    'person-1',
    'person-2',
  ])
})

test('ignores text without member mentions', () => {
  assert.deepEqual(resolveMentionedUserIds('普通群消息 @unknown', members), [])
})
