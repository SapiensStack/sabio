import assert from 'node:assert/strict'
import test from 'node:test'

import { TeamchatClient } from '../dist/index.js'


class FakeWebSocket {
  constructor() {
    this.readyState = 0
    this.frames = []
    this.onopen = null
    this.onclose = null
    this.onmessage = null
    this.onerror = null
  }

  send(data) {
    this.frames.push(data)
  }

  close() {
    this.readyState = 3
  }
}


test('disconnect immediately rejects pending message ACKs', async () => {
  const socket = new FakeWebSocket()
  const client = new TeamchatClient({
    serverUrl: 'https://sabio.example',
    reconnect: false,
    logPrefix: null,
    wsFactory: () => socket,
    fetchFactory: async () => Response.json({ id: 'agent-1', name: 'Agent', kind: 'agent', avatar: null }),
  })
  await client.loginAsAgent('agent-token')
  const connecting = client.connect()
  socket.readyState = 1
  socket.onopen?.({})
  await connecting

  const sending = client.sendMessage({ to: 'person-1', content: 'hello' })
  client.disconnect()

  await assert.rejects(sending, /WebSocket disconnected/)
})
