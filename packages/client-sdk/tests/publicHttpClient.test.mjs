import assert from 'node:assert/strict'
import test from 'node:test'
import { HttpClient, TeamchatClient } from '../dist/index.js'

test('public HTTP client reuses SDK instance, authentication, and generic REST methods', async () => {
  const requests = []
  const client = new TeamchatClient({ serverUrl: 'https://sabio.test', fetchFactory: async (url, init) => {
    requests.push({ url, init })
    if (url.endsWith('/api/auth/me')) return Response.json({ id: 'caller', name: 'Caller', kind: 'agent' })
    if (url.endsWith('/api/auth/login')) return Response.json({ token: 'person-token', user: { id: 'person', name: 'Person', kind: 'person' } })
    return Response.json({ value: 'test-only', config: null })
  } })
  const http = client.httpClient
  assert.ok(http instanceof HttpClient)
  await client.loginAsAgent('agent-token')
  assert.equal(client.httpClient, http)
  assert.deepEqual(await http.get('/api/example'), { value: 'test-only', config: null })
  assert.equal(requests.at(-1).init.headers['x-api-token'], 'agent-token')
  await http.post('/api/example', { input: 'value' })
  assert.equal(requests.at(-1).init.method, 'POST')
  assert.equal(requests.at(-1).init.body, '{"input":"value"}')
  await http.delete('/api/example')
  assert.equal(requests.at(-1).init.method, 'DELETE')
  await client.login('person', 'password')
  await http.get('/api/example')
  assert.equal(requests.at(-1).init.headers.Authorization, 'Bearer person-token')
  assert.equal(requests.at(-1).init.headers['x-api-token'], undefined)
})

test('public HTTP client preserves SDK errors', async () => {
  const client = new TeamchatClient({ serverUrl: 'https://sabio.test',
    fetchFactory: async () => Response.json({ error: 'EXPECTED_ERROR' }, { status: 403 }),
  })
  await assert.rejects(client.httpClient.get('/api/example'), /EXPECTED_ERROR/)
})
