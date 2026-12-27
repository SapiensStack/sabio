import assert from 'node:assert/strict'
import test from 'node:test'

import { SessionManager } from '../dist/index.js'

const attachment = {
  id: 'attachment-1',
  sourceRef: 'file:///workspace/screenshot.png',
  url: 'https://sabio.example/uploads/attachments/session/screenshot.png',
  name: 'screenshot.png',
  kind: 'image',
  mimeType: 'image/png',
  size: 128,
}

/** 构造只实现历史消息查询的最小 HTTP 客户端。 */
function createHttp(responses) {
  let index = 0
  const paths = []
  return {
    paths,
    async get(path) {
      paths.push(path)
      return responses[index++]
    },
  }
}

test('fetchMessages preserves attachments returned by history API', async () => {
  const manager = new SessionManager(createHttp([{
    data: [{
      id: 'message-1',
      kind: 'direct',
      from_id: 'agent-1',
      from_name: 'Agent 1',
      from_kind: 'agent',
      to_id: 'person-1',
      content: '![截图](file:///workspace/screenshot.png)',
      attachments: [attachment],
      created_at: 100,
    }],
    hasMore: false,
  }]))

  const messages = await manager.fetchMessages('direct', 'agent-1')

  assert.deepEqual(messages[0].attachments, [attachment])
})

test('fetchMoreMessages preserves attachments returned by history API', async () => {
  const manager = new SessionManager(createHttp([
    {
      data: [{
        id: 'message-2', kind: 'direct', from_id: 'agent-1', to_id: 'person-1',
        content: 'new', created_at: 200,
      }],
      hasMore: true,
    },
    {
      data: [{
        id: 'message-1', kind: 'direct', from_id: 'agent-1', to_id: 'person-1',
        content: '![截图](file:///workspace/screenshot.png)', attachments: [attachment], created_at: 100,
      }],
      hasMore: false,
    },
  ]))

  await manager.fetchMessages('direct', 'agent-1')
  await manager.fetchMoreMessages('direct', 'agent-1')

  assert.deepEqual(manager.getMessages('direct', 'agent-1')[0].attachments, [attachment])
})

test('anchor window tracks older and newer history independently', async () => {
  const http = createHttp([
    {
      data: [
        { id: 'message-2', kind: 'direct', from_id: 'agent-1', to_id: 'person-1', content: 'anchor', created_at: 200 },
        { id: 'message-3', kind: 'direct', from_id: 'agent-1', to_id: 'person-1', content: 'newer', created_at: 300 },
      ],
      hasMore: true,
      hasOlder: true,
      hasNewer: true,
      anchorMessageId: 'message-2',
    },
    {
      data: [{ id: 'message-4', kind: 'direct', from_id: 'agent-1', to_id: 'person-1', content: 'latest', created_at: 400 }],
      hasNewer: false,
    },
  ])
  const manager = new SessionManager(http)

  await manager.fetchMessages('direct', 'agent-1', { includeUnread: true, lastReadAt: 100 })
  const loaded = await manager.fetchNewerMessages('direct', 'agent-1')

  assert.equal(manager.hasMoreMessages('direct', 'agent-1'), true)
  assert.equal(manager.hasNewerMessages('direct', 'agent-1'), false)
  assert.equal(loaded, 1)
  assert.deepEqual(manager.getMessages('direct', 'agent-1').map(message => message.id), [
    'message-2', 'message-3', 'message-4',
  ])
  assert.match(http.paths[1], /after=300$/)
})

test('older history uses timestamp cursor', async () => {
  const http = createHttp([
    {
      data: [{ id: 'message-2', kind: 'direct', from_id: 'agent-1', to_id: 'person-1', content: 'current', created_at: 200 }],
      hasMore: true,
    },
    { data: [], hasMore: false },
  ])
  const manager = new SessionManager(http)

  await manager.fetchMessages('direct', 'agent-1')
  await manager.fetchMoreMessages('direct', 'agent-1')

  assert.match(http.paths[1], /before=200$/)
})
