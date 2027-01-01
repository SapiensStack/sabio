import assert from 'node:assert/strict'
import { EventEmitter, once } from 'node:events'
import { createRequire } from 'node:module'
import { test } from 'node:test'
import Fastify from 'fastify'
import jwt from '@fastify/jwt'
import websocket from '@fastify/websocket'
import { createDesktopService, DesktopRelay } from '../src/services/desktop.js'
import routes from '../src/routes/desktop.js'

const require = createRequire(import.meta.url)
const WS = createRequire(require.resolve('@fastify/websocket'))('ws')
function fixture() {
  const state = { visible: new Set(['p', 'member']), active: true, direct: true, agent: 'a' }
  const database = {
    select(fields: Record<string, unknown>) {
      const query = {
        from: () => query,
        where: async () =>
          fields.agent
            ? [{ agent: state.agent }]
            : (fields.person ? state.active : state.direct)
              ? [{ id: 'src' }]
              : [],
      }
      return query
    },
  }
  return { database, state, getVisibleUserIds: async (id: string) =>
    new Set(state.visible.has(id) ? ['a'] : []) }
}
const session = 'desktop-1'
const scope = 'a'

test('desktop checks chat visibility, rotates RFB tickets and revokes on shutdown', { timeout: 18000 }, async (t) => {
  const origin = 'https://demo.invalid'
  process.env.SABIO_DESKTOP_ORIGIN = origin
  process.env.SABIO_DESKTOP_CONTROL = 'true'
  const app = Fastify()
  await app.register(jwt, { secret: 'desktop-test' })
  await app.register(websocket)
  app.decorate('authenticate', async () => {})
  const desktopService = createDesktopService(fixture())
  await app.register(routes, { dependencies: { desktopService } })
  const url = (await app.listen({ port: 0, host: '127.0.0.1' })).replace('http:', 'ws:')
  const sockets: import('ws').WebSocket[] = []
  t.after(async () => {
    for (const sock of sockets) sock.terminate()
    await app.close()
    delete process.env.SABIO_DESKTOP_CONTROL
    delete process.env.SABIO_DESKTOP_ORIGIN
  })
  const connect = (name: string, hello: object, site = origin) => {
    const socket = new WS(url + '/ws/desktop/' + name, { origin: site, headers: { Authorization: 'Bearer demo' } })
    sockets.push(socket)
    socket.on('open', () => socket.send(JSON.stringify(hello)))
    return socket
  }
  const read = async (socket: import('ws').WebSocket) => (await once(socket, 'message'))[0].toString()
  assert.equal((await once(connect('runtime', { run: 'old', source: 'src' }), 'close'))[0], 4003)
  const runtime = connect('runtime', { session, scope })
  assert.equal(await read(runtime), 'ready')
  const hello = (sub: string) => ({ agent: 'a', session, token: app.jwt.sign({ sub, kind: 'person' }) })
  assert.equal((await once(connect('view', hello('other')), 'close'))[0], 4003)
  assert.equal((await once(connect('view', hello('p'), 'https://other.invalid'), 'close'))[0], 4003)
  const viewer = connect('view', hello('p'))
  assert.deepEqual(JSON.parse(await read(runtime)), { op: 'view', epoch: 1 })
  assert.equal((await once(connect('view', hello('p')), 'close'))[0], 4009)
  runtime.send(JSON.stringify({ mode: 'watch', epoch: 1 }))
  const { ticket } = JSON.parse(await read(viewer))
  const start = read(runtime)
  const data = connect('data', { agent: 'a', ticket })
  assert.equal(await read(data), 'ready')
  assert.equal(JSON.parse(await start).op, 'stream')
  assert.equal((await once(connect('data', { agent: 'a', ticket }), 'close'))[0], 4003)
  runtime.send(Buffer.from([0, 0, 0, 1, 65]))
  assert.equal(await read(data), 'A')
  // A static desktop must keep the data socket alive without sending RFB payloads.
  await once(data, 'ping')
  const ended = once(data, 'close')
  viewer.send('paste:只读不能发送')
  viewer.send('take')
  assert.deepEqual(JSON.parse(await read(runtime)), { op: 'take', epoch: 2 })
  await ended
  runtime.send(JSON.stringify({ mode: 'control', epoch: 2 }))
  const writable = JSON.parse(await read(viewer)).ticket
  assert.notEqual(writable, ticket)
  const streaming = read(runtime)
  const input = connect('data', { agent: 'a', ticket: writable })
  assert.equal(await read(input), 'ready')
  await streaming
  viewer.send('paste:' + '长'.repeat(257))
  viewer.send('paste:中文')
  assert.deepEqual(JSON.parse(await read(runtime)), { op: 'paste', epoch: 2, text: '中文' })
  runtime.send(JSON.stringify({ epoch: 2, pasted: true }))
  assert.deepEqual(JSON.parse(await read(viewer)), { pasted: true })
  viewer.send('release')
  assert.deepEqual(JSON.parse(await read(runtime)), { op: 'release', epoch: 3 })
  runtime.send(JSON.stringify({ mode: 'watch', epoch: 3 }))
  const readonly = JSON.parse(await read(viewer))
  const resumeStream = read(runtime)
  const resumed = connect('data', { agent: 'a', ticket: readonly.ticket })
  assert.equal(await read(resumed), 'ready')
  await resumeStream
  runtime.send(JSON.stringify({ assist: true }))
  assert.equal(JSON.parse(await read(viewer)).mode, 'paused')
  runtime.send(JSON.stringify({ assist: false }))
  assert.deepEqual(JSON.parse(await read(viewer)), { mode: 'watch' })
  runtime.send(JSON.stringify({ assist: true }))
  assert.equal(JSON.parse(await read(viewer)).mode, 'paused')
  viewer.send('release')
  assert.deepEqual(JSON.parse(await read(runtime)), { op: 'release', epoch: 4 })
  const closed = once(viewer, 'close')
  desktopService.shutdown()
  await closed
  assert.equal(await desktopService.findVisibleDesktop('a', { sub: 'p', kind: 'person' }), undefined)
})

test('desktop state is isolated and Fastify shutdown releases an active runtime', async (t) => {
  const first = createDesktopService(fixture())
  const second = createDesktopService(fixture())
  t.after(() => second.shutdown())
  const app = Fastify()
  await app.register(websocket)
  app.decorate('authenticate', async () => {})
  await app.register(routes, { dependencies: { desktopService: first } })
  const runtime = Object.assign(new EventEmitter(), {
    readyState: 1,
    terminate() {
      this.readyState = 3
      this.emit('close')
    },
  })
  await first.registerRuntime(runtime, 'demo', session, scope)
  const user = { sub: 'p', kind: 'person' }
  assert.ok(await first.findVisibleDesktop('a', user))
  assert.equal(await second.findVisibleDesktop('a', user), undefined)
  await app.close()
  assert.equal(runtime.readyState, 3)
  await assert.rejects(first.registerRuntime(runtime, 'demo', session, scope))
})

test(
  'chat participant can watch an idle desktop without control, stale session and tickets fail',
  { timeout: 10000 },
  async (t) => {
    const origin = 'https://demo.invalid'
    process.env.SABIO_DESKTOP_ORIGIN = origin
    process.env.SABIO_DESKTOP_CONTROL = 'false'
    const desktopService = createDesktopService(fixture())
    const app = Fastify()
    await app.register(jwt, { secret: 'resident-test' })
    await app.register(websocket)
    app.decorate('authenticate', async (req) => {
      await req.jwtVerify()
    })
    await app.register(routes, { dependencies: { desktopService } })
    const url = (await app.listen({ port: 0, host: '127.0.0.1' })).replace('http:', 'ws:')
    const sockets: import('ws').WebSocket[] = []
    t.after(async () => {
      for (const sock of sockets) sock.terminate()
      await app.close()
      delete process.env.SABIO_DESKTOP_CONTROL
      delete process.env.SABIO_DESKTOP_ORIGIN
    })
    const connect = (name: string, hello: object) => {
      const socket = new WS(url + '/ws/desktop/' + name, { origin, headers: { Authorization: 'Bearer demo' } })
      sockets.push(socket)
      socket.on('open', () => socket.send(JSON.stringify(hello)))
      return socket
    }
    const token = app.jwt.sign({ sub: 'p', kind: 'person' })
    const getViewer = (jwt: string) => app.inject({
      url: '/api/desktop/a?viewer=1', headers: { authorization: 'Bearer ' + jwt },
    })
    assert.deepEqual((await getViewer(token)).json(), { available: false })
    assert.equal((await getViewer(app.jwt.sign({ sub: 'other', kind: 'person' }))).statusCode, 403)
    const session = 'desk-session'
    assert.equal((await once(connect('runtime', { session, scope: 'other' }), 'close'))[0], 4003)
    const runtime = connect('runtime', { session, scope })
    assert.equal((await once(runtime, 'message'))[0].toString(), 'watch-only')
    const info = await app.inject({ url: '/api/desktop/a', headers: { authorization: 'Bearer ' + token } })
    assert.deepEqual(info.json(), { available: true, session, mode: 'watch', control: false })
    for (const invalid of [
      { run: session },
      { session: 'old' },
      { session, token: app.jwt.sign({ sub: 'other', kind: 'person' }) },
    ]) {
      assert.equal((await once(connect('view', { agent: 'a', token, ...invalid }), 'close'))[0], 4003)
    }
    const viewer = connect('view', { agent: 'a', token, session })
    assert.equal(JSON.parse((await once(runtime, 'message'))[0]).op, 'view')
    runtime.send(JSON.stringify({ mode: 'watch', epoch: 1 }))
    const { ticket } = JSON.parse((await once(viewer, 'message'))[0])
    const stream = once(runtime, 'message')
    const data = connect('data', { agent: 'a', ticket })
    assert.equal((await once(data, 'message'))[0].toString(), 'ready')
    await stream
    viewer.send('take')
    viewer.close()
    assert.equal(JSON.parse((await once(runtime, 'message'))[0]).op, 'detach')
    assert.equal(runtime.readyState, 1)
    runtime.close()
    await once(runtime, 'close')
    const next = connect('runtime', { session, scope })
    assert.equal((await once(next, 'message'))[0].toString(), 'watch-only')
    assert.equal((await once(connect('data', { agent: 'a', ticket }), 'close'))[0], 4003)
  },
)

test('authorization works without noVNC and checks chat visibility, person and direct source', async (t) => {
  const deps = fixture()
  const desktopService = createDesktopService(deps)
  const app = Fastify()
  t.after(() => app.close())
  await app.register(routes, { dependencies: { desktopService } })
  const authorize = (payload: object, token = 'demo') =>
    app.inject({
      method: 'POST',
      url: '/api/desktop/runtime/authorize',
      payload,
      headers: token ? { authorization: 'Bearer ' + token } : {},
    })
  assert.equal((await authorize({}, '')).statusCode, 401)
  assert.deepEqual((await authorize({})).json(), { scope })
  assert.equal((await authorize({ person: 'other', source: 'src' })).statusCode, 403)
  assert.equal((await authorize({ person: 'p' })).statusCode, 403)
  assert.equal((await authorize({ person: 'p', source: 'src' })).statusCode, 200)
  deps.state.direct = false
  assert.equal((await authorize({ person: 'p', source: 'src' })).statusCode, 403)
  const socket = Object.assign(new EventEmitter(), {
    readyState: 1,
    terminate() {
      this.emit('close')
    },
  })
  const valid = await desktopService.registerRuntime(socket, 'demo', session, scope)
  assert.ok(await valid())
  const viewer = Object.assign(new EventEmitter(), { readyState: 1 })
  Object.assign(socket, { send() {} })
  const user = (sub: string) => ({ sub, kind: 'person' })
  const lease = await desktopService.attachViewer(viewer, 'a', session, () => user('p'), true)
  assert.ok(await lease())
  deps.state.direct = true
  deps.state.visible.delete('p')
  assert.equal(await lease(), false)
  assert.equal((await authorize({ person: 'p', source: 'src' })).statusCode, 403)
  assert.ok(await valid())
  assert.ok(await desktopService.findVisibleDesktop('a', user('member')))
  assert.equal((await authorize({ person: 'member', source: 'src' })).statusCode, 200)
  deps.state.active = false
  assert.equal(await desktopService.findVisibleDesktop('a', user('member')), undefined)
  deps.state.agent = 'other'
  assert.equal(await valid(), false)
  viewer.emit('close')
  socket.terminate()
  await assert.rejects(desktopService.registerRuntime(socket, 'demo', session, scope))
})

test('only an intentional exit by the controlling viewer releases the desktop', () => {
  function socket() {
    const sent: string[] = []
    return Object.assign(new EventEmitter(), {
      readyState: 1, bufferedAmount: 0, sent,
      send(value: string) { sent.push(value) },
      close() { this.emit('close') },
      terminate() { this.emit('close') },
    })
  }
  for (const exit of ['leave', 'drop', 'watch', 'taking']) {
    const runtime = socket()
    const viewer = socket()
    const relay = new DesktopRelay(runtime, session, async () => true)
    relay.attach(viewer, true)
    runtime.emit('message', Buffer.from(JSON.stringify({ mode: 'paused', epoch: 1 })), false)
    relay.bind(socket(), JSON.parse(viewer.sent[0]).ticket)
    if (exit !== 'watch') {
      viewer.emit('message', 'take')
      if (exit !== 'taking')
        runtime.emit('message', Buffer.from(JSON.stringify({ mode: 'control', epoch: 2 })), false)
    }
    const before = runtime.sent.length
    if (exit !== 'drop') viewer.emit('message', 'leave')
    viewer.close()
    assert.deepEqual(runtime.sent.slice(before).map(v => JSON.parse(v).op),
      [exit === 'leave' || exit === 'taking' ? 'release' : 'detach'])
  }
})
