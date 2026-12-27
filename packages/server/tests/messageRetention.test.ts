import assert from 'node:assert/strict'
import test from 'node:test'
import {
  calculateMessageRetentionCutoff,
  createMessageRetentionService,
} from '../src/services/messageRetention.js'

const messageRetention = createMessageRetentionService({
  database: {} as never,
  upload: { safeUnlink: () => undefined },
})

test('uses a 30-day retention policy by default', () => {
  assert.deepEqual(messageRetention.resolveConfig({}), {
    enabled: true,
    retentionDays: 30,
    dailyAt: '03:30',
    batchSize: 1000,
  })
})

test('allows the retention job to be configured or disabled', () => {
  assert.deepEqual(messageRetention.resolveConfig({
    SABIO_MESSAGE_RETENTION_ENABLED: 'false',
    SABIO_MESSAGE_RETENTION_DAYS: '45',
    SABIO_MESSAGE_RETENTION_DAILY_AT: '04:15',
    SABIO_MESSAGE_RETENTION_BATCH_SIZE: '250',
  }), {
    enabled: false,
    retentionDays: 45,
    dailyAt: '04:15',
    batchSize: 250,
  })
})

test('rejects invalid retention settings', () => {
  assert.throws(
    () => messageRetention.resolveConfig({ SABIO_MESSAGE_RETENTION_DAYS: '0' }),
    /SABIO_MESSAGE_RETENTION_DAYS/,
  )
  assert.throws(
    () => messageRetention.resolveConfig({ SABIO_MESSAGE_RETENTION_DAILY_AT: '24:00' }),
    /SABIO_MESSAGE_RETENTION_DAILY_AT/,
  )
})

test('calculates the cutoff from one fixed task timestamp', () => {
  const now = Date.UTC(2026, 10, 7, 0, 0, 0)
  assert.equal(calculateMessageRetentionCutoff(now, 30), Date.UTC(2026, 9, 8, 0, 0, 0))
})
