import assert from 'node:assert/strict'
import test from 'node:test'
import {
  buildChannelEventKey,
  isDuplicateEntryError,
} from '../src/services/channelEventIdempotency.js'

test('uses one idempotency key for repeated external channel callbacks', () => {
  const first = buildChannelEventKey('feishu', 'om_external')
  const repeated = buildChannelEventKey('feishu', 'om_external')

  assert.equal(first, repeated)
  assert.match(first, /^[a-f0-9]{64}$/)
})

test('allows stream deltas to share a channel message while keeping distinct events', () => {
  const firstDelta = buildChannelEventKey('feishu', 'om_stream', 'sabio-msg-1')
  const secondDelta = buildChannelEventKey('feishu', 'om_stream', 'sabio-msg-2')

  assert.notEqual(firstDelta, secondDelta)
  assert.match(firstDelta, /^[a-f0-9]{64}$/)
  assert.match(secondDelta, /^[a-f0-9]{64}$/)
})

test('recognizes mysql duplicate entry errors only', () => {
  assert.equal(isDuplicateEntryError({ code: 'ER_DUP_ENTRY' }), true)
  assert.equal(isDuplicateEntryError({ errno: 1062 }), true)
  assert.equal(isDuplicateEntryError({ code: 'ER_NO_REFERENCED_ROW_2', errno: 1452 }), false)
  assert.equal(isDuplicateEntryError(new Error('duplicate')), false)
})
