import assert from 'node:assert/strict'
import test from 'node:test'

import { SessionManager } from '../dist/index.js'


test('flushReadStatus sends every pending update in server-sized batches', async () => {
  const batches = []
  const http = {
    async post(_path, body) {
      batches.push(body.updates)
      return { ok: true }
    },
  }
  const manager = new SessionManager(http)
  for (let index = 0; index < 201; index++) {
    manager.markRead('direct', `peer-${index}`, index + 1)
  }

  await manager.flushReadStatus()

  assert.deepEqual(batches.map(batch => batch.length), [100, 100, 1])
})


test('failed read-status batches retain the newest timestamp', async () => {
  let requestCount = 0
  const requests = []
  const http = {
    async post(_path, body) {
      requestCount++
      requests.push(body.updates)
      if (requestCount === 1) throw new Error('temporary failure')
      return { ok: true }
    },
  }
  const manager = new SessionManager(http)
  manager.markRead('direct', 'peer', 10)
  await manager.flushReadStatus()
  manager.markRead('direct', 'peer', 20)
  await manager.flushReadStatus()

  assert.equal(requestCount, 2)
  assert.equal(requests[1][0].lastReadAt, 20)
})


test('API Call temporary groups skip full read-status synchronization', async () => {
  let readStatusRequests = 0
  const http = {
    async get(path) {
      if (path === '/api/read-status') {
        readStatusRequests++
        return {}
      }
      if (path === '/api/groups/api-fallback') {
        return { id: 'api-fallback', name: 'api-call-fallback', created_at: 1, lastMsgAt: null }
      }
      throw new Error(`unexpected GET ${path}`)
    },
  }
  const manager = new SessionManager(http)

  manager.handleMemberJoined({ id: 'api-joined', name: 'api-call-request-id', created_at: 1, lastMsgAt: null })
  manager.handleIncomingMessage({
    id: 'message-1',
    kind: 'group',
    from: 'agent',
    fromName: 'Agent',
    to: 'api-fallback',
    content: 'response',
    ts: 2,
  })
  await new Promise(resolve => setImmediate(resolve))

  assert.equal(readStatusRequests, 0)
  assert.deepEqual(manager.getGroupSessions().map(group => group.id).sort(), ['api-fallback', 'api-joined'])
})


test('regular joined groups synchronize only their own read status', async () => {
  const requestedPaths = []
  const http = {
    async get(path) {
      requestedPaths.push(path)
      return { lastReadAt: 12, unreadCount: 3, firstMentionMsgId: 'm-1', firstMentionFromName: 'Alice' }
    },
  }
  const manager = new SessionManager(http)

  manager.handleMemberJoined({ id: 'group-1', name: '业务群', created_at: 1, lastMsgAt: null })
  await new Promise(resolve => setImmediate(resolve))

  assert.deepEqual(requestedPaths, ['/api/read-status/group/group-1'])
  assert.equal(manager.getLastReadAt('group', 'group-1'), 12)
  assert.equal(manager.getServerUnreadCount('group', 'group-1'), 3)
  assert.equal(manager.getFirstMentionMsgId('group-1'), 'm-1')
})


test('unknown regular groups synchronize only the discovered group', async () => {
  const requestedPaths = []
  const http = {
    async get(path) {
      requestedPaths.push(path)
      if (path === '/api/groups/group-fallback') {
        return { id: 'group-fallback', name: '业务群', created_at: 1, lastMsgAt: null }
      }
      if (path === '/api/read-status/group/group-fallback') {
        return { lastReadAt: 8, unreadCount: 2, firstMentionMsgId: null, firstMentionFromName: null }
      }
      throw new Error(`unexpected GET ${path}`)
    },
  }
  const manager = new SessionManager(http)

  manager.handleIncomingMessage({
    id: 'message-2', kind: 'group', from: 'agent', fromName: 'Agent',
    to: 'group-fallback', content: 'response', ts: 2,
  })
  await new Promise(resolve => setImmediate(resolve))

  assert.deepEqual(requestedPaths, [
    '/api/groups/group-fallback',
    '/api/read-status/group/group-fallback',
  ])
  assert.equal(manager.getServerUnreadCount('group', 'group-fallback'), 2)
})


test('concurrent full read-status syncs share one request', async () => {
  let requestCount = 0
  let releaseRequest
  const response = new Promise(resolve => { releaseRequest = resolve })
  const http = {
    async get(path) {
      assert.equal(path, '/api/read-status')
      requestCount++
      return response
    },
  }
  const manager = new SessionManager(http)

  const first = manager.syncReadStatus()
  const second = manager.syncReadStatus()
  assert.equal(requestCount, 1)
  releaseRequest({})
  await Promise.all([first, second])

  assert.equal(requestCount, 1)
})


test('lightweight read-status sync requests server light mode', async () => {
  let requestedPath = ''
  const http = {
    async get(path) {
      requestedPath = path
      return {}
    },
  }
  const manager = new SessionManager(http)

  await manager.syncReadStatus({ lightweight: true })

  assert.equal(requestedPath, '/api/read-status?lightweight=1')
})
