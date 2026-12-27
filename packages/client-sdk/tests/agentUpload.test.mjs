import assert from 'node:assert/strict'
import test from 'node:test'

import { TeamchatClient } from '../dist/index.js'

test('agent login stores current user and allows attachment upload', async () => {
  const requests = []
  const fetchFactory = async (url, init) => {
    requests.push({ url, init })
    if (url.endsWith('/api/auth/me')) {
      return Response.json({ id: 'agent-1', name: 'Agent', kind: 'agent', avatar: null })
    }
    return Response.json({
      id: 'attachment-1',
      sourceRef: 'file:///workspace/report.txt',
      url: 'https://sabio.example/uploads/attachments/session/report.txt',
      name: 'report.txt',
      kind: 'file',
      mimeType: 'text/plain',
      size: 6,
    })
  }
  const client = new TeamchatClient({ serverUrl: 'https://sabio.example', fetchFactory })

  await client.loginAsAgent('agent-token')
  const attachment = await client.uploadMessageAttachment({
    file: new Blob(['report']),
    fileName: 'report.txt',
    sourceRef: 'file:///workspace/report.txt',
    kind: 'direct',
    to: 'person-1',
  })

  assert.equal(client.currentUser?.id, 'agent-1')
  assert.equal(attachment.id, 'attachment-1')
  assert.equal(requests[1].init.headers['x-api-token'], 'agent-token')
  assert.ok(requests[1].init.body instanceof FormData)
})
