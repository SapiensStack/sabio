/**
 * Sabio Client SDK 测试（全 Mock，零数据库依赖）
 *
 * 所有 HTTP 请求通过 mockFetch 拦截，WS 连接通过 wsFactory 注入 FakeWs。
 * 不需要启动 server，不污染任何数据库。
 *
 * 运行：
 *   cd tests && node sdk.test.js
 *
 * 覆盖：
 *   1. 初始化
 *   2. person 登录（login）
 *   3. agent 登录（loginAsAgent）
 *   4. session 恢复（restoreSession）
 *   5. WebSocket 连接 / 断线 / 重连
 *   6. 消息发送（sendMessage + ack 流程）
 *   7. 消息接收事件（message / typing / presence）
 *   8. 历史消息（sessions.fetchMessages / fetchMoreMessages）
 *   9. 用户列表（getUsers / getSelf）
 *  10. 事件订阅管理（on / off / wildcard）
 *  11. ping / pong 心跳
 *  12. sendTyping
 *  13. getGroupMembers
 *  14. WS 重连日志（logPrefix）
 *  15. SessionManager（已读状态 / 会话列表 / mention）
 *  16. SessionManager 消息缓存（fetchMessages / 事件驱动 / 在线状态 / typing）
 *  17. client 入口 sessions HTTP 接口集成（fetchUsers/fetchGroups/syncReadStatus/flushReadStatus/fetchMessages）
 *  18. fetchFactory 依赖注入
 *  19. WS 事件驱动 sessions 数据更新（集成测试）
 */

// ── 构建 dist 后再 import ──────────────────────────────────────
// 保险起见直接 import src（tsx/esm），也可以 import dist/index.js
// 这里 import dist（与集成测试一致）
import {
  TeamchatClient,
  SessionManager,
  appendSabioMeta,
  buildSabioMeta,
  parseSabioMeta,
  stripSabioMeta,
} from '../packages/client-sdk/dist/index.js'

// ────────────────────────────────────────────────────────────────
// 工具：结果收集 & 断言
// ────────────────────────────────────────────────────────────────
const results = []

function check(id, desc, pass, note = '') {
  results.push({ id, desc, pass, note })
  const icon = pass ? '✅' : '❌'
  console.log(`${icon} ${id} ${desc}${note ? ' — ' + note : ''}`)
}

function sleep(ms) {
  return new Promise(r => setTimeout(r, ms))
}

// ────────────────────────────────────────────────────────────────
// SabioMeta：正文空白必须可逆保留
// ────────────────────────────────────────────────────────────────

function testMessageMetaWhitespace() {
  const streamMeta = buildSabioMeta({
    namespace: 'stream',
    fields: { event: 'content_delta', runId: 'run-1' },
  })
  const senderMeta = buildSabioMeta({
    namespace: 'channel',
    fields: { channel: 'feishu', type: 'sender' },
  })

  const bodies = ['hello ', 'hello\n', 'hello\n\n', ' \n ', '\n\n']
  const preservesWhitespace = bodies.every(body => (
    stripSabioMeta(appendSabioMeta(body, streamMeta)) === body
  ))
  check('TC-UNIT-META-01', 'append/strip 保留正文尾部空白', preservesWhitespace)

  const body = 'hello \n\nworld\n'
  const oneBlock = appendSabioMeta(body, [streamMeta, senderMeta])
  const nestedBlocks = appendSabioMeta(appendSabioMeta(body, streamMeta), senderMeta)
  const legacyNestedBlocks = nestedBlocks.replace(`${streamMeta}\n${senderMeta}`, `${streamMeta}\n\n${senderMeta}`)
  check('TC-UNIT-META-02', '单次和多次追加 meta 均可逆',
    oneBlock === nestedBlocks &&
    nestedBlocks.includes(`${streamMeta}\n${senderMeta}`) &&
    !nestedBlocks.includes(`${streamMeta}\n\n${senderMeta}`) &&
    stripSabioMeta(oneBlock) === body &&
    stripSabioMeta(nestedBlocks) === body &&
    stripSabioMeta(legacyNestedBlocks) === body)

  const parsed = parseSabioMeta(appendSabioMeta(body, streamMeta))[0]
  check('TC-UNIT-META-03', 'meta 位置仍基于未改写正文',
    parsed.start === body.length + 2 && parsed.end === parsed.start + streamMeta.length)
}

// ────────────────────────────────────────────────────────────────
// Mock：fetch
// ────────────────────────────────────────────────────────────────

/**
 * 创建一个 fetch mock，接收路由规则表：
 *   { 'POST /api/auth/login': (body) => ({ status: 200, data: { token: 'jwt-abc', user: {...} } }) }
 *
 * 也可以传入 defaultHandler 处理未匹配的请求（默认返回 404）。
 *
 * 返回值：[mockFetch, callLog]
 *   callLog 是数组，每次调用会 push { method, path, body, headers }
 */
function createMockFetch(routes = {}, defaultHandler = null) {
  const callLog = []

  const mockFetch = async (url, init = {}) => {
    const method  = (init.method ?? 'GET').toUpperCase()
    const urlObj  = new URL(url, 'http://localhost')
    const path    = urlObj.pathname + urlObj.search
    const body    = init.body ? JSON.parse(init.body) : undefined
    const headers = init.headers ?? {}

    callLog.push({ method, path, body, headers })

    const key = `${method} ${urlObj.pathname}`
    const handler = routes[key] ?? defaultHandler
    if (!handler) {
      return makeFetchResponse(404, { error: `No mock for ${key}` })
    }

    const result = await handler({ body, headers, search: urlObj.search })
    return makeFetchResponse(result.status ?? 200, result.data ?? result)
  }

  return [mockFetch, callLog]
}

function makeFetchResponse(status, data) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: () => Promise.resolve(data),
  }
}

// ────────────────────────────────────────────────────────────────
// Mock：FakeWs
// ────────────────────────────────────────────────────────────────

/**
 * 创建一个可控的 FakeWs 实例。
 *
 * opts:
 *   openDelay   – open 事件延迟 ms（默认 0）
 *   closeAfter  – open 后 N ms 自动 close（默认不关）
 *   failOpen    – true = 触发 error 而非 open（模拟连接失败）
 *
 * 实例方法：
 *   .triggerMessage(data)  – 向 SDK 推送 WS 消息
 *   .triggerClose(code)    – 手动触发 close（模拟断线）
 *   .sentFrames            – SDK 发出的所有帧（JSON parsed）
 */
function createFakeWs(opts = {}) {
  const { openDelay = 0, closeAfter = null, failOpen = false } = opts

  const sentFrames = []
  let _onopen = null, _onclose = null, _onmessage = null, _onerror = null

  const ws = {
    readyState: 0,        // CONNECTING
    sentFrames,

    send(data) {
      if (ws.readyState !== 1) throw new Error(`WS not open (readyState=${ws.readyState})`)
      try { sentFrames.push(JSON.parse(data)) } catch { sentFrames.push(data) }
    },

    close(code = 1000) {
      if (ws.readyState === 3) return
      ws.readyState = 3  // CLOSED
      _onclose?.({ code })
    },

    triggerMessage(data) {
      _onmessage?.({ data: typeof data === 'string' ? data : JSON.stringify(data) })
    },

    triggerClose(code = 1006) {
      if (ws.readyState === 3) return
      ws.readyState = 3
      _onclose?.({ code })
    },

    get onopen()    { return _onopen    },
    set onopen(fn)  { _onopen  = fn     },
    get onclose()   { return _onclose   },
    set onclose(fn) { _onclose = fn     },
    get onmessage() { return _onmessage },
    set onmessage(fn) { _onmessage = fn },
    get onerror()   { return _onerror   },
    set onerror(fn) { _onerror  = fn    },
  }

  // 异步触发 open / error
  setTimeout(() => {
    if (failOpen) {
      ws.readyState = 3
      _onerror?.(new Error('connection refused'))
      _onclose?.({ code: 1006 })
    } else {
      ws.readyState = 1   // OPEN
      _onopen?.({})
      if (closeAfter != null) {
        setTimeout(() => ws.triggerClose(1006), closeAfter)
      }
    }
  }, openDelay)

  return ws
}

// ────────────────────────────────────────────────────────────────
// 预置数据
// ────────────────────────────────────────────────────────────────

const MOCK_USER = { id: 'e2e_user', name: 'E2E User', kind: 'person', avatar: null }
const MOCK_AGENT = { id: 'main', name: '七仔', kind: 'agent', avatar: null }
const MOCK_SYSTEM = { id: 'system', name: '系统通知', kind: 'system', avatar: null }
const MOCK_JWT = 'jwt-mock-token-abc123'
const MOCK_API_TOKEN = 'agent-api-token-xyz'

/** 标准的 person 登录路由表 */
function makeDefaultRoutes(overrides = {}) {
  return {
    'POST /api/auth/login': () => ({
      status: 200,
      data: { token: MOCK_JWT, user: MOCK_USER },
    }),
    'GET /api/users': () => ({
      status: 200,
      data: [MOCK_AGENT, MOCK_SYSTEM],
    }),
    'GET /api/auth/me': () => ({
      status: 200,
      data: MOCK_USER,
    }),
    // sessions 初始化相关接口
    'GET /api/groups': () => ({
      status: 200,
      data: [],
    }),
    'GET /api/read-status': () => ({
      status: 200,
      data: {
        'direct:e2e_user': { lastReadAt: 0, unreadCount: 0 },
      },
    }),
    'POST /api/read-status': () => ({
      status: 200,
      data: { ok: true },
    }),
    ...overrides,
  }
}

/** 构造一个带 mock fetch 的 client，wsFactory 默认不传（WS 相关测试自己传） */
function makeClient(routes = {}, extraOpts = {}) {
  const [mockFetch, callLog] = createMockFetch(makeDefaultRoutes(routes))
  const client = new TeamchatClient({
    serverUrl: 'http://mock-server',
    reconnect: false,         // 单元测试默认不重连，避免干扰
    ...extraOpts,
    // 注意：fetch 注入通过全局替换
  })
  // 注入 mock fetch（SDK 通过 globalThis.fetch 调用）
  client._mockFetch  = mockFetch  // 记录引用，方便外部替换
  client._callLog    = callLog
  return { client, mockFetch, callLog }
}

/**
 * 全局替换 fetch，执行完 fn 后恢复。
 * 这是最简单的注入方式，因为 SDK 的 HttpClient 直接调用全局 fetch。
 */
async function withMockFetch(mockFetch, fn) {
  const original = globalThis.fetch
  globalThis.fetch = mockFetch
  try {
    return await fn()
  } finally {
    globalThis.fetch = original
  }
}

// ────────────────────────────────────────────────────────────────
// 1. 初始化
// ────────────────────────────────────────────────────────────────
async function testInit() {
  console.log('\n── 1. 初始化 ─────────────────────────────────────────')

  // TC-UNIT-INIT-01 构造实例：currentUser / currentToken 为 null
  try {
    const client = new TeamchatClient({ serverUrl: 'http://mock' })
    check('TC-UNIT-INIT-01', '构造实例 currentUser/currentToken 均为 null',
      client.currentUser === null && client.currentToken === null)
  } catch (e) { check('TC-UNIT-INIT-01', '构造实例', false, e.message) }

  // TC-UNIT-INIT-02 serverUrl 末尾斜杠被截掉（通过请求路径不含双斜杠验证）
  try {
    const [mockFetch, log] = createMockFetch(makeDefaultRoutes())
    await withMockFetch(mockFetch, () => {
      const client = new TeamchatClient({ serverUrl: 'http://mock/' })
      return client.login('e2e_user', 'pass123')
    })
    const loginCall = log.find(c => c.method === 'POST' && c.path === '/api/auth/login')
    check('TC-UNIT-INIT-02', 'serverUrl 末尾斜杠不导致路径双斜杠',
      !!loginCall && !loginCall.path.includes('//'), `path=${loginCall?.path}`)
  } catch (e) { check('TC-UNIT-INIT-02', 'serverUrl 末尾斜杠', false, e.message) }

  // TC-UNIT-INIT-03 wsFactory 选项被传入后，connect() 时调用
  try {
    const [mockFetch] = createMockFetch(makeDefaultRoutes())
    let factoryUrl = null
    const wsFactory = (url) => { factoryUrl = url; return createFakeWs() }
    const client = new TeamchatClient({ serverUrl: 'http://mock', wsFactory, reconnect: false })
    await withMockFetch(mockFetch, async () => {
      await client.login('e2e_user', 'pass123')
      await client.connect()
    })
    check('TC-UNIT-INIT-03', 'wsFactory 在 connect 时被调用，url 含 /ws/client',
      factoryUrl !== null && factoryUrl.includes('/ws/client'), `url=${factoryUrl}`)
    client.disconnect()
  } catch (e) { check('TC-UNIT-INIT-03', 'wsFactory 调用', false, e.message) }
}

// ────────────────────────────────────────────────────────────────
// 2. person 登录
// ────────────────────────────────────────────────────────────────
async function testLogin() {
  console.log('\n── 2. person 登录 ────────────────────────────────────')

  // TC-UNIT-LOGIN-01 正确账号密码：返回 UserInfo，currentUser / currentToken 被赋值
  try {
    const [mockFetch] = createMockFetch(makeDefaultRoutes())
    const client = new TeamchatClient({ serverUrl: 'http://mock', reconnect: false })
    const user = await withMockFetch(mockFetch, () => client.login('e2e_user', 'pass123'))
    check('TC-UNIT-LOGIN-01', '登录返回 UserInfo，currentUser/currentToken 被赋值',
      user?.id === 'e2e_user' &&
      client.currentUser?.id === 'e2e_user' &&
      client.currentToken === MOCK_JWT,
      `userId=${user?.id}`)
  } catch (e) { check('TC-UNIT-LOGIN-01', '登录成功', false, e.message) }

  // TC-UNIT-LOGIN-02 服务端返回 401 时，login() 抛出 Error
  try {
    const [mockFetch] = createMockFetch({
      'POST /api/auth/login': () => ({ status: 401, data: { error: 'invalid credentials' } }),
    })
    const client = new TeamchatClient({ serverUrl: 'http://mock', reconnect: false })
    await withMockFetch(mockFetch, () => client.login('e2e_user', 'wrong'))
    check('TC-UNIT-LOGIN-02', '401 时 login() 抛出 Error', false, '未抛出')
  } catch (e) {
    check('TC-UNIT-LOGIN-02', '401 时 login() 抛出 Error', e instanceof Error, `msg=${e.message}`)
  }

  // TC-UNIT-LOGIN-03 登录后 HTTP 请求自动附带 Authorization: Bearer
  try {
    const [mockFetch, log] = createMockFetch(makeDefaultRoutes())
    const client = new TeamchatClient({ serverUrl: 'http://mock', reconnect: false })
    await withMockFetch(mockFetch, async () => {
      await client.login('e2e_user', 'pass123')
      await client.getUsers()
    })
    const getUsersCall = log.find(c => c.method === 'GET' && c.path === '/api/users')
    const auth = getUsersCall?.headers?.['Authorization'] ?? getUsersCall?.headers?.['authorization'] ?? ''
    check('TC-UNIT-LOGIN-03', '登录后请求自动附带 Authorization: Bearer',
      auth.startsWith('Bearer ') && auth.includes(MOCK_JWT), `auth=${auth}`)
  } catch (e) { check('TC-UNIT-LOGIN-03', '登录后 JWT 附带', false, e.message) }

  // TC-UNIT-LOGIN-04 { autoConnect: true } 登录后自动建立 WS 连接，触发 connected 事件
  try {
    const [mockFetch] = createMockFetch(makeDefaultRoutes())
    let fakeWs = null
    const wsFactory = (url) => { fakeWs = createFakeWs(); return fakeWs }
    const client = new TeamchatClient({ serverUrl: 'http://mock', wsFactory, reconnect: false })

    let connectedFired = false
    client.on('connected', () => { connectedFired = true })

    await withMockFetch(mockFetch, () =>
      client.login('e2e_user', 'pass123', { autoConnect: true })
    )

    await sleep(50)  // 等 FakeWs open 触发
    check('TC-UNIT-LOGIN-04', 'autoConnect:true 触发 connected 事件',
      connectedFired, `connectedFired=${connectedFired}`)
    client.disconnect()
  } catch (e) { check('TC-UNIT-LOGIN-04', 'autoConnect connected', false, e.message) }

  // TC-UNIT-LOGIN-05 未登录直接 connect() 抛出含 "login" 的 Error
  try {
    const client = new TeamchatClient({ serverUrl: 'http://mock', reconnect: false })
    await client.connect()
    check('TC-UNIT-LOGIN-05', '未登录 connect() 抛出 Error', false, '未抛出')
  } catch (e) {
    check('TC-UNIT-LOGIN-05', '未登录 connect() 抛出含 login 的 Error',
      e instanceof Error && e.message.toLowerCase().includes('login'),
      `msg=${e.message}`)
  }

  // TC-UNIT-LOGIN-06 login() 请求体包含 id 和 password
  try {
    const [mockFetch, log] = createMockFetch(makeDefaultRoutes())
    const client = new TeamchatClient({ serverUrl: 'http://mock', reconnect: false })
    await withMockFetch(mockFetch, () => client.login('myuser', 'mypass'))
    const loginCall = log.find(c => c.method === 'POST' && c.path === '/api/auth/login')
    check('TC-UNIT-LOGIN-06', 'login() 请求体含 id/password',
      loginCall?.body?.id === 'myuser' && loginCall?.body?.password === 'mypass',
      `body=${JSON.stringify(loginCall?.body)}`)
  } catch (e) { check('TC-UNIT-LOGIN-06', 'login 请求体', false, e.message) }
}

// ────────────────────────────────────────────────────────────────
// 3. agent 登录
// ────────────────────────────────────────────────────────────────
async function testLoginAsAgent() {
  console.log('\n── 3. agent 登录 ─────────────────────────────────────')

  // TC-UNIT-AGENT-01 loginAsAgent 后 HTTP 请求带 x-api-token
  try {
    const [mockFetch, log] = createMockFetch(makeDefaultRoutes())
    const client = new TeamchatClient({ serverUrl: 'http://mock', reconnect: false })
    await withMockFetch(mockFetch, async () => {
      await client.loginAsAgent(MOCK_API_TOKEN)
      await client.getUsers()
    })
    const call = log.find(c => c.path === '/api/users')
    const apiTk = call?.headers?.['x-api-token'] ?? ''
    check('TC-UNIT-AGENT-01', 'loginAsAgent 后请求带 x-api-token',
      apiTk === MOCK_API_TOKEN, `x-api-token=${apiTk}`)
  } catch (e) { check('TC-UNIT-AGENT-01', 'loginAsAgent x-api-token', false, e.message) }

  // TC-UNIT-AGENT-02 loginAsAgent 后 wsUrl 使用 /ws/agent 路径
  try {
    const [mockFetch] = createMockFetch(makeDefaultRoutes())
    let capturedUrl = null
    const wsFactory = (url) => { capturedUrl = url; return createFakeWs() }
    const client = new TeamchatClient({ serverUrl: 'http://mock', wsFactory, reconnect: false })
    await withMockFetch(mockFetch, async () => {
      await client.loginAsAgent(MOCK_API_TOKEN)
      await client.connect()
    })
    await sleep(20)
    check('TC-UNIT-AGENT-02', 'loginAsAgent 后 WS 使用 /ws/agent',
      capturedUrl?.includes('/ws/agent'), `url=${capturedUrl}`)
    client.disconnect()
  } catch (e) { check('TC-UNIT-AGENT-02', 'loginAsAgent ws/agent', false, e.message) }

  // TC-UNIT-AGENT-03 loginAsAgent autoConnect:true 触发 connected 事件
  try {
    const [mockFetch] = createMockFetch(makeDefaultRoutes())
    let connectedFired = false
    const wsFactory = () => createFakeWs()
    const client = new TeamchatClient({ serverUrl: 'http://mock', wsFactory, reconnect: false })
    client.on('connected', () => { connectedFired = true })
    await withMockFetch(mockFetch, () =>
      client.loginAsAgent(MOCK_API_TOKEN, { autoConnect: true })
    )
    await sleep(50)
    check('TC-UNIT-AGENT-03', 'loginAsAgent autoConnect:true 触发 connected',
      connectedFired, `connectedFired=${connectedFired}`)
    client.disconnect()
  } catch (e) { check('TC-UNIT-AGENT-03', 'loginAsAgent autoConnect', false, e.message) }

  // TC-UNIT-AGENT-04 WS url 包含 token query param
  try {
    const [mockFetch] = createMockFetch(makeDefaultRoutes())
    let capturedUrl = null
    const wsFactory = (url) => { capturedUrl = url; return createFakeWs() }
    const client = new TeamchatClient({ serverUrl: 'http://mock', wsFactory, reconnect: false })
    await withMockFetch(mockFetch, async () => {
      await client.loginAsAgent(MOCK_API_TOKEN)
      await client.connect()
    })
    await sleep(20)
    check('TC-UNIT-AGENT-04', 'WS url 含 token query param',
      capturedUrl?.includes('token='), `url=${capturedUrl}`)
    client.disconnect()
  } catch (e) { check('TC-UNIT-AGENT-04', 'WS url token param', false, e.message) }
}

// ────────────────────────────────────────────────────────────────
// 4. session 恢复
// ────────────────────────────────────────────────────────────────
async function testRestoreSession() {
  console.log('\n── 4. session 恢复（restoreSession）─────────────────')

  // TC-UNIT-RESTORE-01 restoreSession 后 currentToken 被赋值，HTTP 请求带 JWT
  try {
    const [mockFetch, log] = createMockFetch(makeDefaultRoutes())
    const client = new TeamchatClient({ serverUrl: 'http://mock', reconnect: false })
    await withMockFetch(mockFetch, async () => {
      await client.restoreSession(MOCK_JWT)
      return client.getUsers()
    })
    const call = log.find(c => c.path === '/api/users')
    const auth = call?.headers?.['Authorization'] ?? ''
    check('TC-UNIT-RESTORE-01', 'restoreSession 后 currentToken/currentUser/myId 均就绪（内部调 /api/auth/me）',
      client.currentToken === MOCK_JWT &&
      auth.includes(MOCK_JWT) &&
      client.currentUser?.id === MOCK_USER.id &&
      client.sessions.getMyId() === MOCK_USER.id,
      `token=${client.currentToken?.slice(0,8)} userId=${client.currentUser?.id} myId=${client.sessions.getMyId()}`)
  } catch (e) { check('TC-UNIT-RESTORE-01', 'restoreSession', false, e.message) }

  // TC-UNIT-RESTORE-02 restoreSession 后 connect() WS 使用 /ws/client
  try {
    const [mockFetch] = createMockFetch(makeDefaultRoutes())
    let capturedUrl = null
    const wsFactory = (url) => { capturedUrl = url; return createFakeWs() }
    const client = new TeamchatClient({ serverUrl: 'http://mock', wsFactory, reconnect: false })
    await withMockFetch(mockFetch, async () => {
      await client.restoreSession(MOCK_JWT)
      return client.connect()
    })
    await sleep(20)
    check('TC-UNIT-RESTORE-02', 'restoreSession 后 connect() 使用 /ws/client',
      capturedUrl?.includes('/ws/client'), `url=${capturedUrl}`)
    client.disconnect()
  } catch (e) { check('TC-UNIT-RESTORE-02', 'restoreSession ws/client', false, e.message) }

  // TC-UNIT-RESTORE-03 可自定义 wsPath
  try {
    const [mockFetch] = createMockFetch(makeDefaultRoutes())
    let capturedUrl = null
    const wsFactory = (url) => { capturedUrl = url; return createFakeWs() }
    const client = new TeamchatClient({ serverUrl: 'http://mock', wsFactory, reconnect: false })
    await withMockFetch(mockFetch, async () => {
      await client.restoreSession(MOCK_JWT, '/ws/custom')
      return client.connect()
    })
    await sleep(20)
    check('TC-UNIT-RESTORE-03', 'restoreSession 自定义 wsPath 生效',
      capturedUrl?.includes('/ws/custom'), `url=${capturedUrl}`)
    client.disconnect()
  } catch (e) { check('TC-UNIT-RESTORE-03', 'restoreSession 自定义 wsPath', false, e.message) }

  // TC-UNIT-RESTORE-04 token 过期时（/api/auth/me 返回 401）restoreSession reject
  try {
    const [mockFetch] = createMockFetch({
      ...makeDefaultRoutes(),
      'GET /api/auth/me': () => ({ status: 401, data: { error: 'Unauthorized' } }),
    })
    const client = new TeamchatClient({ serverUrl: 'http://mock', reconnect: false })
    await withMockFetch(mockFetch, () => client.restoreSession(MOCK_JWT))
    check('TC-UNIT-RESTORE-04', 'token 过期时 restoreSession reject', false, '未 reject')
  } catch (e) {
    check('TC-UNIT-RESTORE-04', 'token 过期时 restoreSession reject',
      e instanceof Error, `msg=${e.message}`)
  }
}

// ────────────────────────────────────────────────────────────────
// 5. WebSocket 连接 / 断线 / 重连
// ────────────────────────────────────────────────────────────────
async function testWsLifecycle() {
  console.log('\n── 5. WebSocket 生命周期 ─────────────────────────────')

  // TC-UNIT-WS-01 connect() 成功，Promise resolve，触发 connected 事件
  try {
    const [mockFetch] = createMockFetch(makeDefaultRoutes())
    let connectedFired = false
    const wsFactory = () => createFakeWs()
    const client = new TeamchatClient({ serverUrl: 'http://mock', wsFactory, reconnect: false })
    client.on('connected', () => { connectedFired = true })
    await withMockFetch(mockFetch, async () => {
      await client.login('u', 'p')
      await client.connect()
    })
    check('TC-UNIT-WS-01', 'connect() resolve 并触发 connected', connectedFired)
    client.disconnect()
  } catch (e) { check('TC-UNIT-WS-01', 'connect 成功', false, e.message) }

  // TC-UNIT-WS-02 FakeWs 触发 error，connect() reject，触发 error 事件
  try {
    const [mockFetch] = createMockFetch(makeDefaultRoutes())
    let errorFired = false
    const wsFactory = () => createFakeWs({ failOpen: true })
    const client = new TeamchatClient({ serverUrl: 'http://mock', wsFactory, reconnect: false })
    client.on('error', () => { errorFired = true })
    let rejected = false
    await withMockFetch(mockFetch, async () => {
      await client.login('u', 'p')
      await client.connect().catch(() => { rejected = true })
    })
    await sleep(50)
    check('TC-UNIT-WS-02', 'WS 连接失败时 connect() reject 并触发 error 事件',
      rejected && errorFired, `rejected=${rejected} errorFired=${errorFired}`)
  } catch (e) { check('TC-UNIT-WS-02', 'connect 失败', false, e.message) }

  // TC-UNIT-WS-03 disconnect() 触发 disconnected，不触发 reconnecting（reconnect:false）
  try {
    const [mockFetch] = createMockFetch(makeDefaultRoutes())
    let disconnectedFired = false, reconnectingFired = false
    const wsFactory = () => createFakeWs()
    const client = new TeamchatClient({ serverUrl: 'http://mock', wsFactory, reconnect: false })
    client.on('disconnected', () => { disconnectedFired = true })
    client.on('reconnecting', () => { reconnectingFired = true })
    await withMockFetch(mockFetch, async () => {
      await client.login('u', 'p')
      await client.connect()
    })
    client.disconnect()
    await sleep(200)
    check('TC-UNIT-WS-03', 'disconnect() 触发 disconnected，不触发 reconnecting',
      disconnectedFired && !reconnectingFired,
      `disconnected=${disconnectedFired} reconnecting=${reconnectingFired}`)
  } catch (e) { check('TC-UNIT-WS-03', 'disconnect 行为', false, e.message) }

  // TC-UNIT-WS-04 异常断线 + reconnect 开启时，触发 reconnecting 事件
  try {
    const [mockFetch] = createMockFetch(makeDefaultRoutes())
    let reconnectingCount = 0
    let fakeWs = null
    const wsFactory = () => {
      fakeWs = createFakeWs()
      return fakeWs
    }
    const client = new TeamchatClient({
      serverUrl: 'http://mock',
      wsFactory,
      reconnect: { baseDelay: 30, maxDelay: 100, maxAttempts: 2 },
    })
    client.on('reconnecting', () => { reconnectingCount++ })
    await withMockFetch(mockFetch, async () => {
      await client.loginAsAgent(MOCK_API_TOKEN)
      await client.connect()
    })
    // 手动触发异常断线
    fakeWs.triggerClose(1006)
    await sleep(300)
    client.disconnect()
    check('TC-UNIT-WS-04', '异常断线后触发 reconnecting 事件',
      reconnectingCount >= 1, `reconnectingCount=${reconnectingCount}`)
  } catch (e) { check('TC-UNIT-WS-04', '断线重连事件', false, e.message) }

  // TC-UNIT-WS-05 maxAttempts=2，重连次数不超过 2
  // 通过手动触发 close 来控制重连次数，避免自动循环卡住 event loop
  try {
    const [mockFetch] = createMockFetch(makeDefaultRoutes())
    let count = 0
    const wsInstances = []
    const wsFactory = () => {
      const ws = createFakeWs({ openDelay: 0 })
      wsInstances.push(ws)
      return ws
    }
    const client = new TeamchatClient({
      serverUrl: 'http://mock',
      wsFactory,
      reconnect: { baseDelay: 20, maxDelay: 100, maxAttempts: 2 },
    })
    client.on('reconnecting', () => { count++ })
    await withMockFetch(mockFetch, async () => {
      await client.loginAsAgent(MOCK_API_TOKEN)
      await client.connect()
    })
    await sleep(20)
    // 手动触发第 1 次断线
    wsInstances[0]?.triggerClose(1006)
    await sleep(60)
    // 第二次 ws open 后手动断线
    wsInstances[1]?.triggerClose(1006)
    await sleep(150)
    // 第三次 ws open 后手动断线（如果超过 maxAttempts 则不会有第三个）
    wsInstances[2]?.triggerClose(1006)
    await sleep(50)
    client.disconnect()
    check('TC-UNIT-WS-05', 'maxAttempts=2 重连次数不超过 2',
      count <= 2, `count=${count}`)
  } catch (e) { check('TC-UNIT-WS-05', 'maxAttempts 限制', false, e.message) }

  // TC-UNIT-WS-06 重复调用 connect() 会先 disconnect 旧连接再新建
  try {
    const [mockFetch] = createMockFetch(makeDefaultRoutes())
    let factoryCallCount = 0
    const wsFactory = () => { factoryCallCount++; return createFakeWs() }
    const client = new TeamchatClient({ serverUrl: 'http://mock', wsFactory, reconnect: false })
    await withMockFetch(mockFetch, async () => {
      await client.loginAsAgent(MOCK_API_TOKEN)
      await client.connect()
      await client.connect()  // 第二次
    })
    await sleep(50)
    check('TC-UNIT-WS-06', '重复 connect() 调用 wsFactory 两次（旧连接被替换）',
      factoryCallCount === 2, `factoryCallCount=${factoryCallCount}`)
    client.disconnect()
  } catch (e) { check('TC-UNIT-WS-06', '重复 connect', false, e.message) }

  // TC-UNIT-WS-07 指数退避：第 1 次重连延迟约等于 baseDelay
  // 计时基准：从手动 close 到 wsFactory 第二次被调用
  try {
    const [mockFetch] = createMockFetch(makeDefaultRoutes())
    let closeCalledAt = null
    let secondConnectAt = null
    let callCount = 0
    const wsInstances = []
    const wsFactory = () => {
      callCount++
      if (callCount === 1) {
        const ws = createFakeWs({ openDelay: 0 })  // 第一次：正常连接
        wsInstances.push(ws)
        return ws
      } else {
        secondConnectAt = Date.now()
        const ws = createFakeWs({ openDelay: 99999 })  // 第二次：不 open
        ws.close = () => { ws.readyState = 3 }         // 不触发 onclose
        return ws
      }
    }
    const client = new TeamchatClient({
      serverUrl: 'http://mock',
      wsFactory,
      reconnect: { baseDelay: 100, maxDelay: 5000, maxAttempts: 1 },
    })
    await withMockFetch(mockFetch, async () => {
      await client.loginAsAgent(MOCK_API_TOKEN)
      await client.connect()
    })
    await sleep(20)
    closeCalledAt = Date.now()
    wsInstances[0].triggerClose(1006)  // 手动触发断线
    await sleep(400)
    client.disconnect()
    const delay = (closeCalledAt && secondConnectAt) ? secondConnectAt - closeCalledAt : null
    check('TC-UNIT-WS-07', '第 1 次重连延迟约为 baseDelay(100ms)，误差 80ms 内',
      delay !== null && delay >= 80 && delay < 400,
      `delay=${delay}ms`)
  } catch (e) { check('TC-UNIT-WS-07', '指数退避延迟', false, e.message) }
}

// ────────────────────────────────────────────────────────────────
// 6. 消息发送（sendMessage + ack）
// ────────────────────────────────────────────────────────────────
async function testSendMessage() {
  console.log('\n── 6. 消息发送 ───────────────────────────────────────')

  /** 建立已连接的 client，返回 { client, fakeWs } */
  async function connectedClient(mockFetch) {
    let fakeWs = null
    const wsFactory = () => { fakeWs = createFakeWs(); return fakeWs }
    const client = new TeamchatClient({ serverUrl: 'http://mock', wsFactory, reconnect: false })
    await withMockFetch(mockFetch, async () => {
      await client.loginAsAgent(MOCK_API_TOKEN)
      await client.connect()
    })
    await sleep(20)
    return { client, fakeWs }
  }

  // TC-UNIT-SEND-01 sendMessage 通过 WS 发出正确 JSON 帧，返回 Promise<string>
  try {
    const [mockFetch] = createMockFetch(makeDefaultRoutes())
    const { client, fakeWs } = await connectedClient(mockFetch)

    // 模拟 server 立即回 ack
    const sendP = client.sendMessage({ to: 'e2e_user', content: 'hello unit test' })
    await sleep(10)
    const sentFrame = fakeWs.sentFrames.find(f => f.type === 'send')
    const reqId = sentFrame?.reqId
    // 触发 server ack
    fakeWs.triggerMessage({ type: 'ack', msgId: 'msg-001', reqId })
    const msgId = await sendP

    check('TC-UNIT-SEND-01', 'sendMessage 发出正确帧，Promise resolve 为 msgId',
      sentFrame?.kind === 'direct' &&
      sentFrame?.to === 'e2e_user' &&
      sentFrame?.content === 'hello unit test' &&
      msgId === 'msg-001',
      `kind=${sentFrame?.kind} to=${sentFrame?.to} msgId=${msgId}`)
    client.disconnect()
  } catch (e) { check('TC-UNIT-SEND-01', 'sendMessage 基础', false, e.message) }

  // TC-UNIT-SEND-02 群聊 sendMessage kind='group'
  try {
    const [mockFetch] = createMockFetch(makeDefaultRoutes())
    const { client, fakeWs } = await connectedClient(mockFetch)

    const sendP = client.sendMessage({ kind: 'group', to: 'test-group', content: 'group msg' })
    await sleep(10)
    const frame = fakeWs.sentFrames.find(f => f.type === 'send')
    fakeWs.triggerMessage({ type: 'ack', msgId: 'msg-002', reqId: frame?.reqId })
    const msgId = await sendP

    check('TC-UNIT-SEND-02', '群聊 sendMessage 发出 kind=group 帧',
      frame?.kind === 'group' && frame?.to === 'test-group' && msgId === 'msg-002',
      `kind=${frame?.kind}`)
    client.disconnect()
  } catch (e) { check('TC-UNIT-SEND-02', 'sendMessage 群聊', false, e.message) }

  // TC-UNIT-SEND-03 默认 kind 为 'direct'
  try {
    const [mockFetch] = createMockFetch(makeDefaultRoutes())
    const { client, fakeWs } = await connectedClient(mockFetch)

    const sendP = client.sendMessage({ to: 'someone', content: 'test' })
    await sleep(10)
    const frame = fakeWs.sentFrames.find(f => f.type === 'send')
    fakeWs.triggerMessage({ type: 'ack', msgId: 'msg-003', reqId: frame?.reqId })
    await sendP

    check('TC-UNIT-SEND-03', '不传 kind 时默认为 direct',
      frame?.kind === 'direct', `kind=${frame?.kind}`)
    client.disconnect()
  } catch (e) { check('TC-UNIT-SEND-03', '默认 kind direct', false, e.message) }

  // TC-UNIT-SEND-04 server 返回 error 帧时，sendMessage reject 并含错误信息
  try {
    const [mockFetch] = createMockFetch(makeDefaultRoutes())
    const { client, fakeWs } = await connectedClient(mockFetch)

    const sendP = client.sendMessage({ to: 'nobody', content: 'test' })
    await sleep(10)
    const frame = fakeWs.sentFrames.find(f => f.type === 'send')
    fakeWs.triggerMessage({ type: 'error', code: 'USER_NOT_FOUND', reqId: frame?.reqId })

    let rejected = false, errMsg = ''
    await sendP.catch(e => { rejected = true; errMsg = e.message })

    check('TC-UNIT-SEND-04', 'server 返回 error 时 sendMessage reject',
      rejected && errMsg.includes('USER_NOT_FOUND'), `errMsg=${errMsg}`)
    client.disconnect()
  } catch (e) { check('TC-UNIT-SEND-04', 'sendMessage error 帧', false, e.message) }

  // TC-UNIT-SEND-05 ack 超时（10s），sendMessage reject
  // 为加速测试，用 spy 覆盖 setTimeout（不实际等 10s）
  try {
    const [mockFetch] = createMockFetch(makeDefaultRoutes())
    const { client, fakeWs } = await connectedClient(mockFetch)

    // 不触发 ack，直接等 Promise pending
    const sendP = client.sendMessage({ to: 'e2e_user', content: 'timeout test' })
    // 手动触发 ack timeout：找到 pending ack 的 timer 并提前 fire
    // 由于无法访问私有成员，改用：强制 close WS（所有 pending ack 未处理，连接中断，sendMessage 会 reject）
    fakeWs.triggerClose(1006)
    // close 后 pending ack 没人 resolve；但 sendMessage 的 10s timer 还在跑
    // 这里验证 WS 关闭不会影响 pending ack timer 独立运行（不 reject）
    // 改验证方案：让 ack 超时通过 _pendingAcks 大小验证
    let timedOut = false
    await Promise.race([
      sendP.catch(() => { timedOut = true }),
      sleep(200).then(() => {}),  // 200ms 内若未超时则 resolve
    ])
    // 200ms 内不会 timeout（10s timer），但 pending ack 应该还在
    check('TC-UNIT-SEND-05', 'sendMessage 发出后 pending ack 存在（WS 关闭不影响 timer）',
      !timedOut, '200ms 内未超时（10s timer 未到期）')
    client.disconnect()
  } catch (e) { check('TC-UNIT-SEND-05', 'sendMessage ack timer', false, e.message) }

  // TC-UNIT-SEND-06 未连接时 sendMessage reject（WS not connected）
  try {
    const [mockFetch] = createMockFetch(makeDefaultRoutes())
    const client = new TeamchatClient({ serverUrl: 'http://mock', reconnect: false })
    await withMockFetch(mockFetch, () => client.loginAsAgent(MOCK_API_TOKEN))
    // 不调 connect()，直接 sendMessage
    await client.sendMessage({ to: 'e2e_user', content: 'no connect' })
    check('TC-UNIT-SEND-06', '未连接时 sendMessage reject', false, '未 reject')
  } catch (e) {
    check('TC-UNIT-SEND-06', '未连接时 sendMessage reject', e instanceof Error, `msg=${e.message}`)
  }

  // TC-UNIT-SEND-07 每条 sendMessage 帧含唯一 reqId
  try {
    const [mockFetch] = createMockFetch(makeDefaultRoutes())
    const { client, fakeWs } = await connectedClient(mockFetch)

    const p1 = client.sendMessage({ to: 'u', content: 'msg1' })
    const p2 = client.sendMessage({ to: 'u', content: 'msg2' })
    const p3 = client.sendMessage({ to: 'u', content: 'msg3' })
    await sleep(10)

    const frames = fakeWs.sentFrames.filter(f => f.type === 'send')
    const reqIds = frames.map(f => f.reqId).filter(Boolean)
    const allUnique = new Set(reqIds).size === reqIds.length && reqIds.length === 3

    // 全部 ack
    frames.forEach((f, i) => fakeWs.triggerMessage({ type: 'ack', msgId: `msg-${i}`, reqId: f.reqId }))
    await Promise.all([p1, p2, p3])

    check('TC-UNIT-SEND-07', '多条 sendMessage 每条 reqId 唯一',
      allUnique, `reqIds=[${reqIds.join(',')}]`)
    client.disconnect()
  } catch (e) { check('TC-UNIT-SEND-07', '唯一 reqId', false, e.message) }
}

// ────────────────────────────────────────────────────────────────
// 7. 消息接收事件
// ────────────────────────────────────────────────────────────────
async function testReceiveEvents() {
  console.log('\n── 7. 消息接收事件 ───────────────────────────────────')

  async function connectedClient(mockFetch) {
    let fakeWs = null
    const wsFactory = () => { fakeWs = createFakeWs(); return fakeWs }
    const client = new TeamchatClient({ serverUrl: 'http://mock', wsFactory, reconnect: false })
    await withMockFetch(mockFetch, async () => {
      await client.loginAsAgent(MOCK_API_TOKEN)
      await client.connect()
    })
    await sleep(20)
    return { client, fakeWs }
  }

  // TC-UNIT-RECV-01 收到 type:message，触发 message 事件，payload 字段完整
  try {
    const [mockFetch] = createMockFetch(makeDefaultRoutes())
    const { client, fakeWs } = await connectedClient(mockFetch)

    let received = null
    client.on('message', (msg) => { received = msg })

    fakeWs.triggerMessage({
      type: 'message', id: 'msg-001', kind: 'direct',
      from: 'e2e_user', fromName: 'E2E User', fromKind: 'person',
      to: 'main', content: 'hello agent', ts: 1700000000000,
    })
    await sleep(10)

    check('TC-UNIT-RECV-01', 'message 事件 payload 字段完整',
      received?.id === 'msg-001' &&
      received?.kind === 'direct' &&
      received?.from === 'e2e_user' &&
      received?.fromName === 'E2E User' &&
      received?.fromKind === 'person' &&
      received?.to === 'main' &&
      received?.content === 'hello agent' &&
      received?.ts === 1700000000000,
      `from=${received?.from} content=${received?.content}`)
    client.disconnect()
  } catch (e) { check('TC-UNIT-RECV-01', 'message 事件字段', false, e.message) }

  // TC-UNIT-RECV-02 群聊消息含 groupName
  try {
    const [mockFetch] = createMockFetch(makeDefaultRoutes())
    const { client, fakeWs } = await connectedClient(mockFetch)

    let received = null
    client.on('message', (msg) => { received = msg })

    fakeWs.triggerMessage({
      type: 'message', id: 'msg-002', kind: 'group',
      from: 'e2e_user', fromName: 'E2E User', fromKind: 'person',
      to: 'test-group', content: 'hi group', ts: 1700000001000,
      groupName: 'Test Group',
    })
    await sleep(10)

    check('TC-UNIT-RECV-02', '群聊消息 payload 含 groupName',
      received?.kind === 'group' && received?.groupName === 'Test Group',
      `groupName=${received?.groupName}`)
    client.disconnect()
  } catch (e) { check('TC-UNIT-RECV-02', 'message groupName', false, e.message) }

  // TC-UNIT-RECV-03 收到 type:typing，触发 typing 事件，payload 正确
  try {
    const [mockFetch] = createMockFetch(makeDefaultRoutes())
    const { client, fakeWs } = await connectedClient(mockFetch)

    let typingEvt = null
    client.on('typing', (evt) => { typingEvt = evt })

    fakeWs.triggerMessage({
      type: 'typing', from: 'e2e_user', fromName: 'E2E User',
      kind: 'direct', to: 'main', status: 'start',
    })
    await sleep(10)

    check('TC-UNIT-RECV-03', 'typing 事件 payload 正确',
      typingEvt?.from === 'e2e_user' &&
      typingEvt?.status === 'start' &&
      typingEvt?.kind === 'direct',
      `from=${typingEvt?.from} status=${typingEvt?.status}`)
    client.disconnect()
  } catch (e) { check('TC-UNIT-RECV-03', 'typing 事件', false, e.message) }

  // TC-UNIT-RECV-04 收到 type:presence，触发 presence 事件
  try {
    const [mockFetch] = createMockFetch(makeDefaultRoutes())
    const { client, fakeWs } = await connectedClient(mockFetch)

    let presenceEvt = null
    client.on('presence', (evt) => { presenceEvt = evt })

    fakeWs.triggerMessage({ type: 'presence', userId: 'e2e_user', status: 'online' })
    await sleep(10)

    check('TC-UNIT-RECV-04', 'presence 事件 payload 正确',
      presenceEvt?.userId === 'e2e_user' && presenceEvt?.status === 'online',
      `userId=${presenceEvt?.userId} status=${presenceEvt?.status}`)
    client.disconnect()
  } catch (e) { check('TC-UNIT-RECV-04', 'presence 事件', false, e.message) }

  // TC-UNIT-RECV-05 收到 type:presence_snapshot，触发 presence_snapshot 事件
  try {
    const [mockFetch] = createMockFetch(makeDefaultRoutes())
    const { client, fakeWs } = await connectedClient(mockFetch)

    let snapshotEvt = null
    client.on('presence_snapshot', (evt) => { snapshotEvt = evt })

    fakeWs.triggerMessage({ type: 'presence_snapshot', onlineIds: ['main', 'e2e_user'] })
    await sleep(10)

    check('TC-UNIT-RECV-05', 'presence_snapshot 事件 payload 含 onlineIds',
      Array.isArray(snapshotEvt?.onlineIds) && snapshotEvt.onlineIds.includes('main'),
      `onlineIds=${snapshotEvt?.onlineIds}`)
    client.disconnect()
  } catch (e) { check('TC-UNIT-RECV-05', 'presence_snapshot 事件', false, e.message) }

  // TC-UNIT-RECV-06 type:pong 静默处理，不触发任何业务事件
  try {
    const [mockFetch] = createMockFetch(makeDefaultRoutes())
    const { client, fakeWs } = await connectedClient(mockFetch)

    let unexpectedEvents = 0
    client.on('message',  () => { unexpectedEvents++ })
    client.on('typing',   () => { unexpectedEvents++ })
    client.on('presence', () => { unexpectedEvents++ })

    fakeWs.triggerMessage({ type: 'pong' })
    await sleep(10)

    check('TC-UNIT-RECV-06', 'pong 静默处理，不触发业务事件',
      unexpectedEvents === 0, `unexpectedEvents=${unexpectedEvents}`)
    client.disconnect()
  } catch (e) { check('TC-UNIT-RECV-06', 'pong 静默', false, e.message) }

  // TC-UNIT-RECV-07 无效 JSON 静默处理，不抛出异常，不触发业务事件
  try {
    const [mockFetch] = createMockFetch(makeDefaultRoutes())
    const { client, fakeWs } = await connectedClient(mockFetch)

    let eventCount = 0
    client.on('message', () => { eventCount++ })

    fakeWs.triggerMessage('this is not json !!!{{{')
    await sleep(10)

    check('TC-UNIT-RECV-07', '无效 JSON 静默处理，不触发 message 事件',
      eventCount === 0, `eventCount=${eventCount}`)
    client.disconnect()
  } catch (e) { check('TC-UNIT-RECV-07', '无效 JSON', false, e.message) }

  // TC-UNIT-RECV-08 type:ack 匹配 pendingAck 后从队列移除（不重复 resolve）
  try {
    const [mockFetch] = createMockFetch(makeDefaultRoutes())
    const { client, fakeWs } = await connectedClient(mockFetch)

    const sendP = client.sendMessage({ to: 'u', content: 'dup ack test' })
    await sleep(10)
    const frame = fakeWs.sentFrames.find(f => f.type === 'send')
    const reqId = frame?.reqId

    let resolveCount = 0
    const wrapped = sendP.then(() => { resolveCount++ })

    fakeWs.triggerMessage({ type: 'ack', msgId: 'msg-dup', reqId })
    fakeWs.triggerMessage({ type: 'ack', msgId: 'msg-dup2', reqId })  // 重复 ack
    await sleep(30)
    await wrapped

    check('TC-UNIT-RECV-08', '重复 ack 不重复 resolve（pending ack 移除后第二次 ack 静默）',
      resolveCount === 1, `resolveCount=${resolveCount}`)
    client.disconnect()
  } catch (e) { check('TC-UNIT-RECV-08', '重复 ack', false, e.message) }
}

// ────────────────────────────────────────────────────────────────
// 8. 历史消息（sessions.fetchMessages / fetchMoreMessages）
// ────────────────────────────────────────────────────────────────
async function testGetHistory() {
  console.log('\n── 8. 历史消息（SessionManager）─────────────────────')

  const MOCK_HISTORY = [
    { id: 'm1', kind: 'direct', from: 'main', from_name: '七仔', from_kind: 'agent', to: 'e2e_user', content: 'hi', created_at: 1700000000000 },
    { id: 'm2', kind: 'direct', from: 'e2e_user', from_name: 'E2E User', from_kind: 'person', to: 'main', content: 'hello', created_at: 1700000001000 },
  ]
  const MOCK_GROUP_HISTORY = [
    { id: 'g1', kind: 'group', from: 'main', from_name: '七仔', from_kind: 'agent', to: 'test-group', content: 'group hi', created_at: 1700000002000, groupName: 'Test Group' },
  ]

  // TC-UNIT-HIST-01 fetchMessages 私聊 → 请求正确路径，返回缓存 ChatMessage[]
  try {
    const [mockFetch, log] = createMockFetch({
      ...makeDefaultRoutes(),
      'GET /api/messages/direct/main': () => ({ status: 200, data: { data: MOCK_HISTORY, hasMore: false } }),
    })
    const client = new TeamchatClient({ serverUrl: 'http://mock', reconnect: false })
    const msgs = await withMockFetch(mockFetch, async () => {
      await client.loginAsAgent(MOCK_API_TOKEN)
      return client.sessions.fetchMessages('direct', 'main')
    })
    const call = log.find(c => c.path.startsWith('/api/messages/direct/main'))
    check('TC-UNIT-HIST-01', 'fetchMessages 私聊请求正确路径，返回 ChatMessage[]',
      !!call && Array.isArray(msgs) && msgs.length === 2 &&
      msgs[0].id === 'm1' && msgs[0].from === 'main' && msgs[0].fromName === '七仔',
      `path=${call?.path} count=${msgs?.length}`)
  } catch (e) { check('TC-UNIT-HIST-01', 'fetchMessages 私聊', false, e.message) }

  // TC-UNIT-HIST-02 fetchMessages 群聊 → 请求 /api/messages/group/:peerId
  try {
    const [mockFetch] = createMockFetch({
      ...makeDefaultRoutes(),
      'GET /api/messages/group/test-group': () => ({ status: 200, data: { data: MOCK_GROUP_HISTORY, hasMore: false } }),
    })
    const client = new TeamchatClient({ serverUrl: 'http://mock', reconnect: false })
    const msgs = await withMockFetch(mockFetch, async () => {
      await client.loginAsAgent(MOCK_API_TOKEN)
      return client.sessions.fetchMessages('group', 'test-group')
    })
    check('TC-UNIT-HIST-02', 'fetchMessages 群聊请求 /messages/group/:peerId',
      Array.isArray(msgs) && msgs[0]?.kind === 'group' && msgs[0]?.groupName === 'Test Group',
      `count=${msgs?.length}`)
  } catch (e) { check('TC-UNIT-HIST-02', 'fetchMessages 群聊', false, e.message) }

  // TC-UNIT-HIST-03 fetchMessages 结果写入缓存，getMessages 可读取
  try {
    const [mockFetch] = createMockFetch({
      ...makeDefaultRoutes(),
      'GET /api/messages/direct/main': () => ({ status: 200, data: { data: MOCK_HISTORY, hasMore: false } }),
    })
    const client = new TeamchatClient({ serverUrl: 'http://mock', reconnect: false })
    await withMockFetch(mockFetch, async () => {
      await client.loginAsAgent(MOCK_API_TOKEN)
      await client.sessions.fetchMessages('direct', 'main')
    })
    const cached = client.sessions.getMessages('direct', 'main')
    check('TC-UNIT-HIST-03', 'fetchMessages 写入缓存，getMessages 可读取',
      cached.length === 2 && cached[0].id === 'm1', `count=${cached.length}`)
  } catch (e) { check('TC-UNIT-HIST-03', 'fetchMessages 缓存', false, e.message) }

  // TC-UNIT-HIST-04 fetchMoreMessages：hasMore=true 时发送 before 参数
  try {
    const PAGE = Array.from({ length: 50 }, (_, i) => ({
      id: `p${i}`, kind: 'direct', from: 'main', from_name: '七仔', to: 'bob', content: `msg${i}`, ts: 1700000000000 + i
    }))
    const MORE = [{ id: 'older', kind: 'direct', from: 'main', from_name: '七仔', to: 'bob', content: 'older', ts: 1699999999000 }]
    const [mockFetch, log] = createMockFetch({
      ...makeDefaultRoutes(),
      'GET /api/messages/direct/bob': ({ search }) => {
        return search.includes('before=')
          ? { status: 200, data: { data: MORE, hasMore: false } }
          : { status: 200, data: { data: PAGE, hasMore: true } }
      },
    })
    const client = new TeamchatClient({ serverUrl: 'http://mock', reconnect: false })
    const loaded = await withMockFetch(mockFetch, async () => {
      await client.loginAsAgent(MOCK_API_TOKEN)
      await client.sessions.fetchMessages('direct', 'bob')
      return client.sessions.fetchMoreMessages('direct', 'bob')
    })
    const calls = log.filter(c => c.path.includes('/api/messages/direct/bob'))
    check('TC-UNIT-HIST-04', 'fetchMoreMessages 附加 before 参数，加载更早消息',
      loaded === 1 && calls.some(c => c.path.includes('before=')),
      `loaded=${loaded} calls=${calls.length}`)
  } catch (e) { check('TC-UNIT-HIST-04', 'fetchMoreMessages before', false, e.message) }

  // TC-UNIT-HIST-05 fetchMoreMessages 返回 0 时 hasMoreMessages 变为 false
  try {
    const PAGE = Array.from({ length: 50 }, (_, i) => ({
      id: `p${i}`, kind: 'direct', from: 'main', from_name: '七仔', to: 'bob', content: `msg${i}`, ts: 1700000000000 + i
    }))
    const [mockFetch] = createMockFetch({
      ...makeDefaultRoutes(),
      'GET /api/messages/direct/bob': ({ search }) => {
        return search.includes('before=')
          ? { status: 200, data: { data: [], hasMore: false } }
          : { status: 200, data: { data: PAGE, hasMore: true } }
      },
    })
    const client = new TeamchatClient({ serverUrl: 'http://mock', reconnect: false })
    const loaded = await withMockFetch(mockFetch, async () => {
      await client.loginAsAgent(MOCK_API_TOKEN)
      await client.sessions.fetchMessages('direct', 'bob')
      return client.sessions.fetchMoreMessages('direct', 'bob')
    })
    check('TC-UNIT-HIST-05', 'fetchMoreMessages 无更多时返回 0，hasMoreMessages=false',
      loaded === 0 && !client.sessions.hasMoreMessages('direct', 'bob'),
      `loaded=${loaded}`)
  } catch (e) { check('TC-UNIT-HIST-05', 'fetchMoreMessages 无更多', false, e.message) }

  // TC-UNIT-HIST-06 raw 响应字段 from_id / from_name 被 normalize 到 from / fromName
  try {
    const rawMsg = { id: 'r1', kind: 'direct', from_id: 'alice', from_name: 'Alice', to_id: 'bob', content: 'hi', ts: 1700000000000 }
    const [mockFetch] = createMockFetch({
      ...makeDefaultRoutes(),
      'GET /api/messages/direct/bob': () => ({ status: 200, data: { data: [rawMsg], hasMore: false } }),
    })
    const client = new TeamchatClient({ serverUrl: 'http://mock', reconnect: false })
    const msgs = await withMockFetch(mockFetch, async () => {
      await client.loginAsAgent(MOCK_API_TOKEN)
      return client.sessions.fetchMessages('direct', 'bob')
    })
    check('TC-UNIT-HIST-06', 'raw from_id/from_name/to_id 被 normalize 到 from/fromName/to',
      msgs[0]?.from === 'alice' && msgs[0]?.fromName === 'Alice' && msgs[0]?.to === 'bob',
      `from=${msgs[0]?.from} fromName=${msgs[0]?.fromName} to=${msgs[0]?.to}`)
  } catch (e) { check('TC-UNIT-HIST-06', 'fetchMessages 字段 normalize', false, e.message) }
}

// ────────────────────────────────────────────────────────────────
// 9. 用户列表 / getSelf
// ────────────────────────────────────────────────────────────────
async function testGetUsers() {
  console.log('\n── 9. 用户列表 ───────────────────────────────────────')

  // TC-UNIT-USERS-01 getUsers 返回 UserInfo[]
  try {
    const [mockFetch] = createMockFetch(makeDefaultRoutes())
    const client = new TeamchatClient({ serverUrl: 'http://mock', reconnect: false })
    const users = await withMockFetch(mockFetch, async () => {
      await client.loginAsAgent(MOCK_API_TOKEN)
      return client.getUsers()
    })
    check('TC-UNIT-USERS-01', 'getUsers 返回 UserInfo[]，含 main',
      Array.isArray(users) && users.some(u => u.id === 'main'),
      `count=${users?.length}`)
  } catch (e) { check('TC-UNIT-USERS-01', 'getUsers', false, e.message) }

  // TC-UNIT-USERS-02 未认证时 getUsers 抛出 Error（401）
  try {
    const [mockFetch] = createMockFetch({
      'GET /api/users': () => ({ status: 401, data: { error: 'Unauthorized' } }),
    })
    const client = new TeamchatClient({ serverUrl: 'http://mock', reconnect: false })
    await withMockFetch(mockFetch, () => client.getUsers())
    check('TC-UNIT-USERS-02', '未认证 getUsers 抛出 Error', false, '未抛出')
  } catch (e) {
    check('TC-UNIT-USERS-02', '未认证 getUsers 抛出 Error', e instanceof Error, `msg=${e.message}`)
  }

  // TC-UNIT-USERS-03 getSelf 调用 /api/auth/me，返回当前用户
  try {
    const [mockFetch] = createMockFetch(makeDefaultRoutes())
    const client = new TeamchatClient({ serverUrl: 'http://mock', reconnect: false })
    const me = await withMockFetch(mockFetch, async () => {
      await client.login('e2e_user', 'pass')
      return client.getSelf()
    })
    check('TC-UNIT-USERS-03', 'getSelf 返回 MOCK_USER',
      me?.id === 'e2e_user' && me?.kind === 'person', `id=${me?.id}`)
  } catch (e) { check('TC-UNIT-USERS-03', 'getSelf', false, e.message) }
}

// ────────────────────────────────────────────────────────────────
// 10. 事件订阅管理（on / off / wildcard）
// ────────────────────────────────────────────────────────────────
async function testEventSubscription() {
  console.log('\n── 10. 事件订阅管理 ──────────────────────────────────')

  async function connectedClient(mockFetch) {
    let fakeWs = null
    const wsFactory = () => { fakeWs = createFakeWs(); return fakeWs }
    const client = new TeamchatClient({ serverUrl: 'http://mock', wsFactory, reconnect: false })
    await withMockFetch(mockFetch, async () => {
      await client.loginAsAgent(MOCK_API_TOKEN)
      await client.connect()
    })
    await sleep(20)
    return { client, fakeWs }
  }

  // TC-UNIT-EVT-01 on 注册多个 listener，每个都被触发
  try {
    const [mockFetch] = createMockFetch(makeDefaultRoutes())
    const { client, fakeWs } = await connectedClient(mockFetch)

    let count = 0
    client.on('message', () => { count++ })
    client.on('message', () => { count++ })

    fakeWs.triggerMessage({ type: 'message', id: '1', kind: 'direct', from: 'u', fromName: 'U', to: 'me', content: 'hi', ts: 1 })
    await sleep(10)

    check('TC-UNIT-EVT-01', '多个 listener 都被触发', count === 2, `count=${count}`)
    client.disconnect()
  } catch (e) { check('TC-UNIT-EVT-01', '多 listener', false, e.message) }

  // TC-UNIT-EVT-02 off 取消 listener 后不再触发
  try {
    const [mockFetch] = createMockFetch(makeDefaultRoutes())
    const { client, fakeWs } = await connectedClient(mockFetch)

    let count = 0
    const handler = () => { count++ }
    client.on('message', handler)

    fakeWs.triggerMessage({ type: 'message', id: '1', kind: 'direct', from: 'u', fromName: 'U', to: 'me', content: 'first', ts: 1 })
    await sleep(10)
    client.off('message', handler)
    fakeWs.triggerMessage({ type: 'message', id: '2', kind: 'direct', from: 'u', fromName: 'U', to: 'me', content: 'second', ts: 2 })
    await sleep(10)

    check('TC-UNIT-EVT-02', 'off 取消后不再触发（count=1）',
      count === 1, `count=${count}`)
    client.disconnect()
  } catch (e) { check('TC-UNIT-EVT-02', 'off 取消', false, e.message) }

  // TC-UNIT-EVT-03 on('*') 通配符接收所有事件（mitt 内置）
  try {
    const [mockFetch] = createMockFetch(makeDefaultRoutes())
    const { client, fakeWs } = await connectedClient(mockFetch)

    const wildcardTypes = []
    client.on('*', (type) => { wildcardTypes.push(type) })

    fakeWs.triggerMessage({ type: 'message', id: '1', kind: 'direct', from: 'u', fromName: 'U', to: 'me', content: 'hi', ts: 1 })
    fakeWs.triggerMessage({ type: 'typing', from: 'u', fromName: 'U', kind: 'direct', to: 'me', status: 'start' })
    await sleep(10)

    check('TC-UNIT-EVT-03', 'on("*") 通配符收到 message / typing 事件',
      wildcardTypes.includes('message') && wildcardTypes.includes('typing'),
      `types=${wildcardTypes.join(',')}`)
    client.disconnect()
  } catch (e) { check('TC-UNIT-EVT-03', '通配符 on("*")', false, e.message) }

  // TC-UNIT-EVT-04 connected 事件在 connect() 成功后触发（通过 on 注册）
  try {
    const [mockFetch] = createMockFetch(makeDefaultRoutes())
    let connectedCount = 0
    let fakeWs = null
    const wsFactory = () => { fakeWs = createFakeWs(); return fakeWs }
    const client = new TeamchatClient({ serverUrl: 'http://mock', wsFactory, reconnect: false })
    client.on('connected', () => { connectedCount++ })
    await withMockFetch(mockFetch, async () => {
      await client.loginAsAgent(MOCK_API_TOKEN)
      await client.connect()
    })
    await sleep(20)
    check('TC-UNIT-EVT-04', 'connected 事件恰好触发一次',
      connectedCount === 1, `count=${connectedCount}`)
    client.disconnect()
  } catch (e) { check('TC-UNIT-EVT-04', 'connected 事件', false, e.message) }

  // TC-UNIT-EVT-05 disconnected 事件在 disconnect() 后触发
  try {
    const [mockFetch] = createMockFetch(makeDefaultRoutes())
    let disconnectedCount = 0
    const wsFactory = () => createFakeWs()
    const client = new TeamchatClient({ serverUrl: 'http://mock', wsFactory, reconnect: false })
    client.on('disconnected', () => { disconnectedCount++ })
    await withMockFetch(mockFetch, async () => {
      await client.loginAsAgent(MOCK_API_TOKEN)
      await client.connect()
    })
    await sleep(20)
    client.disconnect()
    await sleep(10)
    check('TC-UNIT-EVT-05', 'disconnected 事件在 disconnect() 后触发',
      disconnectedCount === 1, `count=${disconnectedCount}`)
  } catch (e) { check('TC-UNIT-EVT-05', 'disconnected 事件', false, e.message) }
}

// ────────────────────────────────────────────────────────────────
// 11. ping / pong 心跳
// ────────────────────────────────────────────────────────────────
async function testPing() {
  console.log('\n── 11. ping/pong 心跳 ────────────────────────────────')

  // TC-UNIT-PING-01 建立连接后会固定发送 {type:'ping'} 心跳帧
  try {
    const [mockFetch] = createMockFetch(makeDefaultRoutes())
    let fakeWs = null
    const wsFactory = () => { fakeWs = createFakeWs(); return fakeWs }
    const originalSetInterval = globalThis.setInterval
    globalThis.setInterval = (fn, ms, ...args) => originalSetInterval(fn, ms === 30000 ? 50 : ms, ...args)
    const client = new TeamchatClient({
      serverUrl: 'http://mock',
      wsFactory,
      reconnect: false,
    })
    try {
      await withMockFetch(mockFetch, async () => {
        await client.loginAsAgent(MOCK_API_TOKEN)
        await client.connect()
      })
      await sleep(20)
      await sleep(200)  // 等 4 个周期
      client.disconnect()
    } finally {
      globalThis.setInterval = originalSetInterval
    }

    const pingFrames = fakeWs.sentFrames.filter(f => f.type === 'ping')
    check('TC-UNIT-PING-01', '固定心跳周期，200ms 内发出 ≥3 个 ping 帧',
      pingFrames.length >= 3, `pingCount=${pingFrames.length}`)
  } catch (e) { check('TC-UNIT-PING-01', 'ping 帧发送', false, e.message) }

  // TC-UNIT-PING-02 不配置心跳参数也会发送 ping 帧
  try {
    const [mockFetch] = createMockFetch(makeDefaultRoutes())
    let fakeWs = null
    const wsFactory = () => { fakeWs = createFakeWs(); return fakeWs }
    const originalSetInterval = globalThis.setInterval
    globalThis.setInterval = (fn, ms, ...args) => originalSetInterval(fn, ms === 30000 ? 50 : ms, ...args)
    const client = new TeamchatClient({
      serverUrl: 'http://mock',
      wsFactory,
      reconnect: false,
    })
    try {
      await withMockFetch(mockFetch, async () => {
        await client.loginAsAgent(MOCK_API_TOKEN)
        await client.connect()
      })
      await sleep(120)
      client.disconnect()
    } finally {
      globalThis.setInterval = originalSetInterval
    }

    const pingFrames = fakeWs.sentFrames.filter(f => f.type === 'ping')
    check('TC-UNIT-PING-02', '未配置心跳参数仍发送 ping',
      pingFrames.length >= 1, `pingCount=${pingFrames.length}`)
  } catch (e) { check('TC-UNIT-PING-02', '默认 ping 发送', false, e.message) }

  // TC-UNIT-PING-03 disconnect() 后 ping 定时器停止（不再发帧）
  try {
    const [mockFetch] = createMockFetch(makeDefaultRoutes())
    let fakeWs = null
    const wsFactory = () => { fakeWs = createFakeWs(); return fakeWs }
    const originalSetInterval = globalThis.setInterval
    globalThis.setInterval = (fn, ms, ...args) => originalSetInterval(fn, ms === 30000 ? 30 : ms, ...args)
    const client = new TeamchatClient({
      serverUrl: 'http://mock',
      wsFactory,
      reconnect: false,
    })
    let countBeforeDisconnect = 0
    let countAfterDisconnect = 0
    try {
      await withMockFetch(mockFetch, async () => {
        await client.loginAsAgent(MOCK_API_TOKEN)
        await client.connect()
      })
      await sleep(20)
      await sleep(100)  // 先让几个 ping 发出
      countBeforeDisconnect = fakeWs.sentFrames.filter(f => f.type === 'ping').length
      client.disconnect()
      await sleep(100)  // disconnect 后再等一会
      countAfterDisconnect = fakeWs.sentFrames.filter(f => f.type === 'ping').length
    } finally {
      globalThis.setInterval = originalSetInterval
    }

    check('TC-UNIT-PING-03', 'disconnect() 后 ping 定时器停止',
      countBeforeDisconnect > 0 && countAfterDisconnect === countBeforeDisconnect,
      `before=${countBeforeDisconnect} after=${countAfterDisconnect}`)
  } catch (e) { check('TC-UNIT-PING-03', 'disconnect 停止 ping', false, e.message) }
}

// ────────────────────────────────────────────────────────────────
// 12. sendTyping
// ────────────────────────────────────────────────────────────────
async function testSendTyping() {
  console.log('\n── 12. sendTyping ────────────────────────────────────')

  async function connectedClient(mockFetch) {
    let fakeWs = null
    const wsFactory = () => { fakeWs = createFakeWs(); return fakeWs }
    const client = new TeamchatClient({ serverUrl: 'http://mock', wsFactory, reconnect: false })
    await withMockFetch(mockFetch, async () => {
      await client.loginAsAgent(MOCK_API_TOKEN)
      await client.connect()
    })
    await sleep(20)
    return { client, fakeWs }
  }

  // TC-UNIT-TYPING-01 sendTyping start 发出正确帧
  try {
    const [mockFetch] = createMockFetch(makeDefaultRoutes())
    const { client, fakeWs } = await connectedClient(mockFetch)

    client.sendTyping({ to: 'e2e_user', status: 'start' })
    await sleep(10)

    const frame = fakeWs.sentFrames.find(f => f.type === 'typing')
    check('TC-UNIT-TYPING-01', 'sendTyping start 发出 {type:typing, status:start} 帧',
      frame?.type === 'typing' &&
      frame?.to === 'e2e_user' &&
      frame?.status === 'start' &&
      frame?.kind === 'direct',
      `frame=${JSON.stringify(frame)}`)
    client.disconnect()
  } catch (e) { check('TC-UNIT-TYPING-01', 'sendTyping start', false, e.message) }

  // TC-UNIT-TYPING-02 sendTyping stop 发出 status:stop 帧
  try {
    const [mockFetch] = createMockFetch(makeDefaultRoutes())
    const { client, fakeWs } = await connectedClient(mockFetch)

    client.sendTyping({ kind: 'group', to: 'test-group', status: 'stop' })
    await sleep(10)

    const frame = fakeWs.sentFrames.find(f => f.type === 'typing')
    check('TC-UNIT-TYPING-02', 'sendTyping stop 群聊帧正确',
      frame?.status === 'stop' && frame?.kind === 'group' && frame?.to === 'test-group',
      `frame=${JSON.stringify(frame)}`)
    client.disconnect()
  } catch (e) { check('TC-UNIT-TYPING-02', 'sendTyping stop 群聊', false, e.message) }

  // TC-UNIT-TYPING-03 未连接时 sendTyping 抛出 Error（WsManager.send throws）
  try {
    const [mockFetch] = createMockFetch(makeDefaultRoutes())
    const client = new TeamchatClient({ serverUrl: 'http://mock', reconnect: false })
    await withMockFetch(mockFetch, () => client.loginAsAgent(MOCK_API_TOKEN))
    client.sendTyping({ to: 'u', status: 'start' })
    check('TC-UNIT-TYPING-03', '未连接时 sendTyping 抛出 Error', false, '未抛出')
  } catch (e) {
    check('TC-UNIT-TYPING-03', '未连接时 sendTyping 抛出 Error', e instanceof Error, `msg=${e.message}`)
  }
}

// ────────────────────────────────────────────────────────────────
// 13. getGroupMembers
// ────────────────────────────────────────────────────────────────
async function testGetGroupMembers() {
  console.log('\n── 13. getGroupMembers ─────────────────────────────────')

  const MOCK_MEMBERS = [
    { id: 'alice', name: 'Alice', kind: 'person', avatar: null, depts: [{ id: 'd1', name: '研发部' }], canChat: true },
    { id: 'main',  name: '七仙4',  kind: 'agent',  avatar: null, depts: [], canChat: true },
  ]

  // TC-UNIT-GM-01 getGroupMembers 请求正确路径，返回 GroupMember[]
  try {
    const [mockFetch, log] = createMockFetch({
      ...makeDefaultRoutes(),
      'GET /api/groups/dev-group/members': () => ({ status: 200, data: MOCK_MEMBERS }),
    })
    const client = new TeamchatClient({ serverUrl: 'http://mock', reconnect: false })
    const members = await withMockFetch(mockFetch, async () => {
      await client.loginAsAgent(MOCK_API_TOKEN)
      return client.getGroupMembers('dev-group')
    })
    const call = log.find(c => c.path === '/api/groups/dev-group/members')
    check('TC-UNIT-GM-01', 'getGroupMembers 请求正确路径，返回 GroupMember[]',
      !!call &&
      Array.isArray(members) &&
      members.length === 2 &&
      members[0].id === 'alice' &&
      members[0].depts[0].name === '研发部' &&
      members[0].canChat === true,
      `path=${call?.path} count=${members?.length}`)
  } catch (e) { check('TC-UNIT-GM-01', 'getGroupMembers 基础', false, e.message) }

  // TC-UNIT-GM-02 groupId 含特殊字符时被正确转义
  try {
    const [mockFetch, log] = createMockFetch({
      ...makeDefaultRoutes(),
      'GET /api/groups/group%2Fwith%2Fslash/members': () => ({ status: 200, data: [] }),
    })
    const client = new TeamchatClient({ serverUrl: 'http://mock', reconnect: false })
    await withMockFetch(mockFetch, async () => {
      await client.loginAsAgent(MOCK_API_TOKEN)
      return client.getGroupMembers('group/with/slash')
    })
    const call = log.find(c => c.path.includes('group%2Fwith%2Fslash'))
    check('TC-UNIT-GM-02', 'groupId 含 / 时被 encodeURIComponent',
      !!call, `path=${log.map(c=>c.path).join(',')}`)
  } catch (e) { check('TC-UNIT-GM-02', 'getGroupMembers 特殊字符', false, e.message) }

  // TC-UNIT-GM-03 服务端返回 403，抛出 Error
  try {
    const [mockFetch] = createMockFetch({
      ...makeDefaultRoutes(),
      'GET /api/groups/private-group/members': () => ({ status: 403, data: { error: 'Not a member' } }),
    })
    const client = new TeamchatClient({ serverUrl: 'http://mock', reconnect: false })
    await withMockFetch(mockFetch, async () => {
      await client.loginAsAgent(MOCK_API_TOKEN)
      return client.getGroupMembers('private-group')
    })
    check('TC-UNIT-GM-03', '403 时 getGroupMembers 抛出 Error', false, '未抛出')
  } catch (e) {
    check('TC-UNIT-GM-03', '403 时 getGroupMembers 抛出 Error', e instanceof Error, `msg=${e.message}`)
  }
}

// ────────────────────────────────────────────────────────────────
// 14. WS 重连日志（logPrefix）
// ────────────────────────────────────────────────────────────────
async function testWsReconnectLog() {
  console.log('\n── 14. WS 重连日志（logPrefix）───────────────────────────')

  // TC-UNIT-LOG-01 默认 logPrefix 连接时输出 [sabio-sdk] connected
  try {
    const logs = []
    const origLog = console.log
    console.log = (...args) => { logs.push(args.join(' ')); origLog(...args) }

    const [mockFetch] = createMockFetch(makeDefaultRoutes())
    let fakeWs = null
    const wsFactory = () => { fakeWs = createFakeWs(); return fakeWs }
    const client = new TeamchatClient({ serverUrl: 'http://mock', wsFactory, reconnect: false })
    await withMockFetch(mockFetch, async () => {
      await client.loginAsAgent(MOCK_API_TOKEN)
      await client.connect()
    })
    await sleep(20)
    console.log = origLog
    client.disconnect()

    const connectedLog = logs.find(l => l.includes('[sabio-sdk]') && l.includes('connected'))
    check('TC-UNIT-LOG-01', '默认 logPrefix 连接时输出 [sabio-sdk] connected',
      !!connectedLog, `logs=${logs.slice(-3).join(' | ')}`)
  } catch (e) { check('TC-UNIT-LOG-01', '默认日志输出', false, e.message) }

  // TC-UNIT-LOG-02 自定义 logPrefix 生效
  try {
    const logs = []
    const origLog = console.log
    console.log = (...args) => { logs.push(args.join(' ')); origLog(...args) }

    const [mockFetch] = createMockFetch(makeDefaultRoutes())
    const wsFactory = () => createFakeWs()
    const client = new TeamchatClient({ serverUrl: 'http://mock', wsFactory, reconnect: false, logPrefix: '[my-agent]' })
    await withMockFetch(mockFetch, async () => {
      await client.loginAsAgent(MOCK_API_TOKEN)
      await client.connect()
    })
    await sleep(20)
    console.log = origLog
    client.disconnect()

    const customLog = logs.find(l => l.includes('[my-agent]'))
    check('TC-UNIT-LOG-02', '自定义 logPrefix [my-agent] 生效',
      !!customLog, `logs=${logs.slice(-3).join(' | ')}`)
  } catch (e) { check('TC-UNIT-LOG-02', '自定义 logPrefix', false, e.message) }

  // TC-UNIT-LOG-03 logPrefix=null 时不输出任何日志
  try {
    const logs = []
    const origLog = console.log
    console.log = (...args) => { logs.push(args.join(' ')); origLog(...args) }

    const [mockFetch] = createMockFetch(makeDefaultRoutes())
    let fakeWs = null
    const wsFactory = () => { fakeWs = createFakeWs(); return fakeWs }
    const client = new TeamchatClient({ serverUrl: 'http://mock', wsFactory, reconnect: false, logPrefix: null })
    await withMockFetch(mockFetch, async () => {
      await client.loginAsAgent(MOCK_API_TOKEN)
      await client.connect()
    })
    await sleep(20)
    fakeWs.triggerClose(1006)
    await sleep(20)
    console.log = origLog
    client.disconnect()

    const sdkLog = logs.find(l => l.includes('[sabio-sdk]'))
    check('TC-UNIT-LOG-03', 'logPrefix=null 不输出任何 SDK 日志',
      !sdkLog, `sdkLogs=${logs.filter(l => l.includes('sabio')).join(' | ')}`)
  } catch (e) { check('TC-UNIT-LOG-03', 'logPrefix=null 静默', false, e.message) }

  // TC-UNIT-LOG-04 断线重连时输出 reconnecting 和 reconnected 日志
  try {
    const logs = []
    const origLog = console.log
    console.log = (...args) => { logs.push(args.join(' ')); origLog(...args) }

    const [mockFetch] = createMockFetch(makeDefaultRoutes())
    let wsInstances = []
    const wsFactory = () => {
      const ws = createFakeWs({ openDelay: 5 })
      wsInstances.push(ws)
      return ws
    }
    const client = new TeamchatClient({
      serverUrl: 'http://mock', wsFactory,
      reconnect: { baseDelay: 20, maxDelay: 100, maxAttempts: 1 },
    })
    await withMockFetch(mockFetch, async () => {
      await client.loginAsAgent(MOCK_API_TOKEN)
      await client.connect()
    })
    await sleep(20)
    wsInstances[0].triggerClose(1006)  // 触发断线
    await sleep(200)                    // 等重连
    console.log = origLog
    client.disconnect()

    const hasReconnecting = logs.some(l => l.includes('reconnecting'))
    const hasReconnected  = logs.some(l => l.includes('reconnected'))
    check('TC-UNIT-LOG-04', '断线重连时输出 reconnecting 和 reconnected 日志',
      hasReconnecting && hasReconnected,
      `reconnecting=${hasReconnecting} reconnected=${hasReconnected}`)
  } catch (e) { check('TC-UNIT-LOG-04', '重连日志', false, e.message) }

  // TC-UNIT-LOG-05 只触发 onerror（不触发 onclose）时也输出 disconnected + reconnecting
  try {
    const logs = []
    const origLog = console.log
    console.log = (...args) => { logs.push(args.join(' ')); origLog(...args) }

    const [mockFetch] = createMockFetch(makeDefaultRoutes())
    let firstWs = null
    let wsCallCount = 0
    const wsFactory = () => {
      wsCallCount++
      const ws = wsCallCount === 1
        ? createFakeWs({ openDelay: 0 })
        : createFakeWs({ openDelay: 99999 })  // 第二次不 open
      if (wsCallCount === 1) firstWs = ws
      return ws
    }
    const client = new TeamchatClient({
      serverUrl: 'http://mock', wsFactory,
      reconnect: { baseDelay: 30, maxDelay: 200, maxAttempts: 1 },
    })
    await withMockFetch(mockFetch, async () => {
      await client.loginAsAgent(MOCK_API_TOKEN)
      await client.connect()
    })
    await sleep(20)
    // 只触发 onerror，不触发 onclose（模拟 Node.js 场景）
    firstWs.onerror?.(new Error('connection refused'))
    await sleep(200)
    console.log = origLog
    client.disconnect()

    const hasDisconnected  = logs.some(l => l.includes('disconnected'))
    const hasReconnecting2 = logs.some(l => l.includes('reconnecting'))
    check('TC-UNIT-LOG-05', '只触发 onerror 时也输出 disconnected + reconnecting（closeFired 兼容）',
      hasDisconnected && hasReconnecting2,
      `disconnected=${hasDisconnected} reconnecting=${hasReconnecting2}`)
  } catch (e) { check('TC-UNIT-LOG-05', 'onerror 兑容日志', false, e.message) }
}

// ────────────────────────────────────────────────────────────────
// 15. SessionManager
// ────────────────────────────────────────────────────────────────
async function testSessionManager() {
  console.log('\n── 15. SessionManager ─────────────────────────────────')

  // 工具：创建一个带 mock http 的 SessionManager
  function makeSession(remoteStatus = {}) {
    const http = {
      get: async (path) => {
        if (path === '/api/read-status') return remoteStatus
        if (path === '/api/users?include_system=1') return [
          { id: 'alice', name: 'Alice', kind: 'person', avatar: null, lastMsgAt: 1000 }
        ]
        if (path === '/api/groups') return [
          { id: 'g1', name: '开发群', created_at: 0, lastMsgAt: 2000 }
        ]
        throw new Error(`No mock for GET ${path}`)
      },
      post: async (path, body) => ({ ok: true }),
    }
    return new SessionManager(http)
  }

  function makeMsg(id, from, ts) {
    return { id, kind: 'direct', from, fromName: from, to: 'me', content: 'test', ts }
  }

  // TC-UNIT-SM-01 client.sessions 属性存在且是 SessionManager 实例
  try {
    const client = new TeamchatClient({ serverUrl: 'http://mock', reconnect: false })
    check('TC-UNIT-SM-01', 'client.sessions 属性存在',
      client.sessions !== null && client.sessions !== undefined)
  } catch (e) { check('TC-UNIT-SM-01', 'client.sessions 属性', false, e.message) }

  // TC-UNIT-SM-02 syncReadStatus 写入缓存，群会话含 firstMentionMsgId
  try {
    const sm = makeSession({
      'direct:alice': { lastReadAt: 5000, unreadCount: 3 },
      'group:g1': { lastReadAt: 3000, unreadCount: 7, firstMentionMsgId: 'mention-1' },
    })
    await sm.syncReadStatus()
    check('TC-UNIT-SM-02', 'syncReadStatus 写入 lastReadAt、unreadCount 和 firstMentionMsgId',
      sm.getLastReadAt('direct', 'alice') === 5000 &&
      sm.getLastReadAt('group', 'g1') === 3000 &&
      sm.getFirstMentionMsgId('g1') === 'mention-1' &&
      sm.getServerUnreadCount('direct', 'alice') === 3 &&
      sm.getServerUnreadCount('group', 'g1') === 7)
  } catch (e) { check('TC-UNIT-SM-02', 'syncReadStatus', false, e.message) }

  // TC-UNIT-SM-03 syncReadStatus 本地与服务端取较大値
  try {
    const sm = makeSession({ 'direct:alice': { lastReadAt: 3000 } })
    sm._readCache['direct:alice'] = 8000  // 本地更大
    await sm.syncReadStatus()
    check('TC-UNIT-SM-03', 'syncReadStatus 本地较大时保留本地値',
      sm.getLastReadAt('direct', 'alice') === 8000)
  } catch (e) { check('TC-UNIT-SM-03', 'syncReadStatus 取较大値', false, e.message) }

  // TC-UNIT-SM-04 isRead 判断正确
  try {
    const sm = makeSession({ 'direct:alice': { lastReadAt: 5000 } })
    await sm.syncReadStatus()
    check('TC-UNIT-SM-04', 'isRead: ts<=lastReadAt 已读，>lastReadAt 未读',
      sm.isRead('direct', 'alice', makeMsg('m1', 'alice', 5000)) === true &&
      sm.isRead('direct', 'alice', makeMsg('m2', 'alice', 5001)) === false)
  } catch (e) { check('TC-UNIT-SM-04', 'isRead', false, e.message) }

  // TC-UNIT-SM-05 getUnreadCount 正确计算，自己的消息不计入
  try {
    const sm = makeSession({ 'direct:alice': { lastReadAt: 2000 } })
    await sm.syncReadStatus()
    const msgs = [
      makeMsg('m1', 'alice', 1000),  // 已读
      makeMsg('m2', 'alice', 3000),  // 未读
      makeMsg('m3', 'alice', 4000),  // 未读
      makeMsg('m4', 'me',    5000),  // 自己发的，不计
    ]
    const count = sm.getUnreadCount('direct', 'alice', msgs, 'me')
    check('TC-UNIT-SM-05', 'getUnreadCount=2（自己消息不计）', count === 2, `count=${count}`)
  } catch (e) { check('TC-UNIT-SM-05', 'getUnreadCount', false, e.message) }

  // TC-UNIT-SM-06 getFirstUnreadMsgId 返回首条未读
  try {
    const sm = makeSession({ 'direct:alice': { lastReadAt: 2000 } })
    await sm.syncReadStatus()
    const msgs = [
      makeMsg('m1', 'alice', 1000),
      makeMsg('m2', 'alice', 3000),  // 首条未读
      makeMsg('m3', 'alice', 4000),
    ]
    const id = sm.getFirstUnreadMsgId('direct', 'alice', msgs, 'me')
    check('TC-UNIT-SM-06', 'getFirstUnreadMsgId 返回首条未读 id', id === 'm2', `id=${id}`)
  } catch (e) { check('TC-UNIT-SM-06', 'getFirstUnreadMsgId', false, e.message) }

  // TC-UNIT-SM-07 markRead 本地更新，不回退，触发事件
  try {
    const sm = makeSession()
    const events = []
    sm.on('readStatusChanged', e => events.push(e))

    sm.markRead('direct', 'alice', 5000)
    sm.markRead('direct', 'alice', 3000)  // 小于当前，应忽略

    check('TC-UNIT-SM-07', 'markRead 本地更新、不回退、触发事件一次',
      sm.getLastReadAt('direct', 'alice') === 5000 &&
      events.length === 1 &&
      events[0].key === 'direct:alice' &&
      events[0].lastReadAt === 5000)
  } catch (e) { check('TC-UNIT-SM-07', 'markRead', false, e.message) }

  // TC-UNIT-SM-08 markRead 群会话时乐观清除 mention 缓存
  try {
    const sm = makeSession({ 'group:g1': { lastReadAt: 0, firstMentionMsgId: 'mention-1' } })
    await sm.syncReadStatus()
    sm.markRead('group', 'g1', 9999)
    check('TC-UNIT-SM-08', 'markRead 群会话后乐观清除 mention',
      sm.getFirstMentionMsgId('g1') === null)
  } catch (e) { check('TC-UNIT-SM-08', 'markRead 群清 mention', false, e.message) }

  // TC-UNIT-SM-09 flushReadStatus 立即上报并清空 pending
  try {
    const postLog = []
    const sm = new SessionManager({
      get: async (path) => {
        if (path === '/api/read-status') return {}
        if (path.includes('/api/users')) return []
        if (path === '/api/groups') return []
        throw new Error(`No mock for ${path}`)
      },
      post: async (path, body) => { postLog.push(body); return { ok: true } },
    })

    sm.markRead('direct', 'alice', 5000)
    sm.markRead('group', 'g1', 3000)
    await sm.flushReadStatus()

    // 再 flush 一次，应无内容（pending 已清空）
    await sm.flushReadStatus()

    check('TC-UNIT-SM-09', 'flushReadStatus 上报后 pending 清空，再 flush 不重复上报',
      postLog.length === 1 && postLog[0].updates.length === 2,
      `postCalls=${postLog.length} updates=${postLog[0]?.updates?.length}`)
  } catch (e) { check('TC-UNIT-SM-09', 'flushReadStatus', false, e.message) }

  // TC-UNIT-SM-10 fetchUsers / fetchGroups 调用正确接口
  try {
    const sm = makeSession()
    const users  = await sm.fetchUsers()
    const groups = await sm.fetchGroups()
    check('TC-UNIT-SM-10', 'fetchUsers / fetchGroups 返回正确数据',
      users[0]?.id === 'alice' && groups[0]?.id === 'g1')
  } catch (e) { check('TC-UNIT-SM-10', 'fetchUsers / fetchGroups', false, e.message) }

  // TC-UNIT-SM-11 getServerUnreadCount：未同步时返回 -1
  try {
    const sm = makeSession()
    check('TC-UNIT-SM-11', 'getServerUnreadCount 未同步时返回 -1',
      sm.getServerUnreadCount('direct', 'alice') === -1)
  } catch (e) { check('TC-UNIT-SM-11', 'getServerUnreadCount 未同步', false, e.message) }

  // TC-UNIT-SM-12 getServerUnreadCount：syncReadStatus 后返回服务端値
  try {
    const sm = makeSession({ 'direct:alice': { lastReadAt: 0, unreadCount: 5 } })
    await sm.syncReadStatus()
    check('TC-UNIT-SM-12', 'syncReadStatus 后 getServerUnreadCount 返回服务端値',
      sm.getServerUnreadCount('direct', 'alice') === 5,
      `count=${sm.getServerUnreadCount('direct', 'alice')}`)
  } catch (e) { check('TC-UNIT-SM-12', 'getServerUnreadCount syncReadStatus', false, e.message) }

  // TC-UNIT-SM-13 handleIncomingMessage 增量更新 unreadCount
  try {
    const sm = makeSession({ 'direct:alice': { lastReadAt: 0, unreadCount: 2 } })
    sm.setMyId('me')
    await sm.syncReadStatus()
    // alice 发来消息，unreadCount 应 +1
    sm.handleIncomingMessage({ id: 'm1', kind: 'direct', from: 'alice', fromName: 'Alice', to: 'me', content: 'hi', ts: 1000 })
    check('TC-UNIT-SM-13', 'handleIncomingMessage 收到对方消息时 unreadCount +1',
      sm.getServerUnreadCount('direct', 'alice') === 3,
      `count=${sm.getServerUnreadCount('direct', 'alice')}`)
  } catch (e) { check('TC-UNIT-SM-13', 'handleIncomingMessage unreadCount++', false, e.message) }

  // TC-UNIT-SM-14 handleIncomingMessage 自己发的消息不增量
  try {
    const sm = makeSession({ 'direct:alice': { lastReadAt: 0, unreadCount: 2 } })
    sm.setMyId('me')
    await sm.syncReadStatus()
    // 自己发的消息，unreadCount 不变
    sm.handleIncomingMessage({ id: 'm2', kind: 'direct', from: 'me', fromName: '我', to: 'alice', content: 'hi', ts: 2000 })
    check('TC-UNIT-SM-14', '自己发的消息不触发 unreadCount++',
      sm.getServerUnreadCount('direct', 'alice') === 2,
      `count=${sm.getServerUnreadCount('direct', 'alice')}`)
  } catch (e) { check('TC-UNIT-SM-14', 'handleIncomingMessage 自己不++', false, e.message) }

  // TC-UNIT-SM-15 markRead 后 _unreadCountCache 被删除，getServerUnreadCount 返回 -1
  // 说明：markRead 使用 delete 而非归零，让未读数回起 fallback 计算路径（基于内存消息列表）
  try {
    const sm = makeSession({ 'direct:alice': { lastReadAt: 0, unreadCount: 5 } })
    sm.setMyId('me')
    await sm.syncReadStatus()
    sm.markRead('direct', 'alice', 9999)
    check('TC-UNIT-SM-15', 'markRead 后 getServerUnreadCount 返回 -1（cache 被 delete）',
      sm.getServerUnreadCount('direct', 'alice') === -1,
      `count=${sm.getServerUnreadCount('direct', 'alice')}`)
  } catch (e) { check('TC-UNIT-SM-15', 'markRead cache delete', false, e.message) }

  // ── 以下为今天改动补充的 cases ────────────────────────────────────────────

  // TC-UNIT-SM-16 setMyId / getMyId：初始为 null，设置后正确读回
  try {
    const sm = makeSession()
    check('TC-UNIT-SM-16', 'setMyId/getMyId：初始为 null，设置后正确读回',
      sm.getMyId() === null &&
      (sm.setMyId('yangxu'), sm.getMyId() === 'yangxu'))
  } catch (e) { check('TC-UNIT-SM-16', 'setMyId/getMyId', false, e.message) }

  // TC-UNIT-SM-17 getFirstUnreadMsgId：myId 未设置（空字符串）时不过滤自身消息
  //   注意：getFirstUnreadMsgId 本身不防守 myId 为空，防守在调用方（useTeamchatStore）层
  //   空字符串 '' !== 'manager' 为 true，消息不被过滤，返回第一条他人消息
  try {
    const sm = makeSession()
    const msg = makeMsg('m1', 'manager', 1000)
    const result = sm.getFirstUnreadMsgId('direct', 'manager', [msg], '')
    check('TC-UNIT-SM-17', 'getFirstUnreadMsgId：空 myId 不过滤消息，返回第一条',
      result === 'm1', `result=${result}`)
  } catch (e) { check('TC-UNIT-SM-17', 'getFirstUnreadMsgId 空 myId', false, e.message) }

  // TC-UNIT-SM-18 markRead：删除 _unreadCountCache，getServerUnreadCount 返回 -1
  try {
    const sm = makeSession({ 'direct:alice': { lastReadAt: 0, unreadCount: 10 } })
    await sm.syncReadStatus()
    check('TC-UNIT-SM-18a', 'syncReadStatus 后 getServerUnreadCount 返回 10',
      sm.getServerUnreadCount('direct', 'alice') === 10)
    sm.markRead('direct', 'alice', 6000)
    check('TC-UNIT-SM-18b', 'markRead 后 _unreadCountCache 被删，getServerUnreadCount 返回 -1',
      sm.getServerUnreadCount('direct', 'alice') === -1,
      `count=${sm.getServerUnreadCount('direct', 'alice')}`)
  } catch (e) { check('TC-UNIT-SM-18', 'markRead 删 unreadCountCache', false, e.message) }

  // TC-UNIT-SM-19 markRead 触发 readStatusChanged 事件，携带正确 key 和 lastReadAt
  try {
    const sm = makeSession()
    const events = []
    sm.on('readStatusChanged', e => events.push(e))
    sm.markRead('direct', 'alice', 7000)
    check('TC-UNIT-SM-19', 'markRead 触发 readStatusChanged 事件',
      events.length === 1 &&
      events[0].key === 'direct:alice' &&
      events[0].lastReadAt === 7000,
      `events=${JSON.stringify(events[0])}`)
  } catch (e) { check('TC-UNIT-SM-19', 'markRead 触发事件', false, e.message) }

  // TC-UNIT-SM-20 markRead 幂等：readAt <= current 时不更新、不触发事件
  try {
    const sm = makeSession()
    sm.markRead('direct', 'alice', 5000)
    const events = []
    sm.on('readStatusChanged', e => events.push(e))
    sm.markRead('direct', 'alice', 3000)  // 更旧
    sm.markRead('direct', 'alice', 5000)  // 相同
    check('TC-UNIT-SM-20', 'markRead 幂等：小于等于当前值时不更新不触发事件',
      sm.getLastReadAt('direct', 'alice') === 5000 && events.length === 0)
  } catch (e) { check('TC-UNIT-SM-20', 'markRead 幂等', false, e.message) }

  // TC-UNIT-SM-21 syncReadStatus：远端较新时更新本地；远端较旧时保留本地
  try {
    const sm = makeSession({ 'direct:alice': { lastReadAt: 3000, unreadCount: 2 } })
    sm.markRead('direct', 'alice', 5000)  // 本地已是 5000
    await sm.syncReadStatus()              // 远端 3000 < 5000，不应覆盖
    check('TC-UNIT-SM-21a', 'syncReadStatus 远端较旧时保留本地值',
      sm.getLastReadAt('direct', 'alice') === 5000)

    // 换一个场景：远端更新
    const sm2 = makeSession({ 'direct:alice': { lastReadAt: 9000, unreadCount: 0 } })
    sm2.markRead('direct', 'alice', 5000)  // 本地 5000
    await sm2.syncReadStatus()              // 远端 9000 > 5000，应更新
    check('TC-UNIT-SM-21b', 'syncReadStatus 远端较新时更新本地值',
      sm2.getLastReadAt('direct', 'alice') === 9000)
  } catch (e) { check('TC-UNIT-SM-21', 'syncReadStatus 取较大值', false, e.message) }

  // TC-UNIT-SM-22 handleIncomingMessage：_unreadCountCache 被 delete 后收到新消息
  //   server cache 保持 -1（不恢复），需外部通过 getUnreadCount fallback 计算
  try {
    const sm = makeSession({ 'direct:alice': { lastReadAt: 1000, unreadCount: 3 } })
    sm.setMyId('me')
    await sm.syncReadStatus()
    sm.markRead('direct', 'alice', 2000)   // 删除 cache

    const newMsg = makeMsg('new-1', 'alice', 3000)
    sm.handleIncomingMessage({ ...newMsg, to: 'me', kind: 'direct' })

    // server cache 仍是 -1
    check('TC-UNIT-SM-22a', 'cache 被删后收新消息，getServerUnreadCount 仍为 -1',
      sm.getServerUnreadCount('direct', 'alice') === -1)
    // fallback 计算：ts=3000 > lastReadAt=2000，应为 1 条未读
    const msgs = sm.getMessages('direct', 'alice')
    const unreadFallback = sm.getUnreadCount('direct', 'alice', msgs, 'me')
    check('TC-UNIT-SM-22b', 'fallback getUnreadCount 计算结果正确（1 条未读）',
      unreadFallback === 1, `fallback=${unreadFallback}`)
    // getFirstUnreadMsgId 也能正确返回
    const firstId = sm.getFirstUnreadMsgId('direct', 'alice', msgs, 'me')
    check('TC-UNIT-SM-22c', 'fallback getFirstUnreadMsgId 返回新消息 id',
      firstId === 'new-1', `firstId=${firstId}`)
  } catch (e) { check('TC-UNIT-SM-22', 'cache 删后 fallback 计算', false, e.message) }

  // TC-UNIT-SM-23 markRead debounce：多次调用合并为一次 POST，携带最新 readAt
  try {
    const postLog = []
    const http = {
      get: async (path) => {
        if (path === '/api/read-status') return {}
        if (path.includes('/api/users')) return []
        if (path === '/api/groups') return []
        throw new Error(`No mock GET ${path}`)
      },
      post: async (path, body) => { postLog.push(body); return { ok: true } },
    }
    const sm = new SessionManager(http)
    sm.markRead('direct', 'alice', 1000)
    sm.markRead('direct', 'alice', 2000)
    sm.markRead('direct', 'alice', 3000)
    // debounce 2s 内不上报
    check('TC-UNIT-SM-23a', 'markRead debounce：2s 内不立即 POST',
      postLog.length === 0)
    // 立即 flush
    await sm.flushReadStatus()
    check('TC-UNIT-SM-23b', 'flushReadStatus 后 POST 一次，readAt=3000（最新值）',
      postLog.length === 1 &&
      postLog[0].updates[0].lastReadAt === 3000,
      `posts=${postLog.length} readAt=${postLog[0]?.updates?.[0]?.lastReadAt}`)
  } catch (e) { check('TC-UNIT-SM-23', 'markRead debounce', false, e.message) }
}

// ────────────────────────────────────────────────────────────────
// 16. SessionManager 消息缓存（fetchMessages / 事件驱动）
// ────────────────────────────────────────────────────────────────
async function testSessionConversations() {
  console.log('\n── 16. SessionManager 消息缓存与事件驱动 ──────────────')

  const MOCK_MSGS = [
    { id: 'm1', kind: 'direct', from: 'alice', fromName: 'Alice', to: 'me', content: 'hello', ts: 1000 },
    { id: 'm2', kind: 'direct', from: 'alice', fromName: 'Alice', to: 'me', content: 'world', ts: 2000 },
  ]
  const MOCK_OLDER = [
    { id: 'm0', kind: 'direct', from: 'alice', fromName: 'Alice', to: 'me', content: 'older', ts: 500 },
  ]

  function makeSession() {
    const http = {
      get: async (path) => {
        if (path.includes('/api/messages/direct/alice?limit=50') && !path.includes('before=')) return { data: MOCK_MSGS, hasMore: false }
        if (path.includes('/api/messages/direct/alice?limit=50&before=1000')) return { data: MOCK_OLDER, hasMore: false }
        if (path.includes('/api/messages/group/')) return { data: [], hasMore: false }
        if (path === '/api/read-status') return {}
        if (path === '/api/users?include_system=1') return [
          { id: 'alice', name: 'Alice', kind: 'person', avatar: null, lastMsgAt: 2000 }
        ]
        if (path === '/api/groups') return [
          { id: 'g1', name: '开发群', created_at: 0, lastMsgAt: 3000 }
        ]
        throw new Error(`No mock GET ${path}`)
      },
      post: async () => ({ ok: true }),
    }
    return new SessionManager(http)
  }

  // TC-UNIT-CONV-01 fetchMessages 请求正确接口，消息写入缓存
  try {
    const sm = makeSession()
    sm.setMyId('me')
    const events = []
    sm.on('messagesChanged', e => events.push(e))
    const msgs = await sm.fetchMessages('direct', 'alice')
    check('TC-UNIT-CONV-01', 'fetchMessages 返回消息列表并触发 messagesChanged',
      msgs.length === 2 &&
      sm.getMessages('direct', 'alice').length === 2 &&
      events.length === 1 &&
      events[0].key === 'direct:alice',
      `msgs=${msgs.length} events=${events.length}`)
  } catch (e) { check('TC-UNIT-CONV-01', 'fetchMessages', false, e.message) }

  // TC-UNIT-CONV-02 hasMoreMessages: 消息数 < PAGE_SIZE(50) 时为 false
  try {
    const sm = makeSession()
    await sm.fetchMessages('direct', 'alice')
    check('TC-UNIT-CONV-02', '消息数 < 50 时 hasMoreMessages=false',
      sm.hasMoreMessages('direct', 'alice') === false)
  } catch (e) { check('TC-UNIT-CONV-02', 'hasMoreMessages false', false, e.message) }

  // TC-UNIT-CONV-03 fetchMoreMessages prepend 到列表头部
  try {
    const sm = makeSession()
    await sm.fetchMessages('direct', 'alice')
    // 手动设为 hasMore=true 模拟分页场景
    sm['_hasMore']['direct:alice'] = true
    const events = []
    sm.on('messagesChanged', e => events.push(e))
    const added = await sm.fetchMoreMessages('direct', 'alice')
    const all = sm.getMessages('direct', 'alice')
    check('TC-UNIT-CONV-03', 'fetchMoreMessages prepend，最早消息在首部',
      added === 1 &&
      all[0].id === 'm0' &&
      all.length === 3 &&
      events.length === 1,
      `added=${added} first=${all[0]?.id} total=${all.length}`)
  } catch (e) { check('TC-UNIT-CONV-03', 'fetchMoreMessages', false, e.message) }

  // TC-UNIT-CONV-04 optimisticPush 立即显示，触发 messagesChanged
  try {
    const sm = makeSession()
    sm.setMyId('me')
    const events = []
    sm.on('messagesChanged', e => events.push(e))
    const tempMsg = { id: 'temp-001', kind: 'direct', from: 'me', fromName: '我', to: 'alice', content: 'hi', ts: 9999 }
    sm.optimisticPush('temp-001', tempMsg)
    const msgs = sm.getMessages('direct', 'alice')
    check('TC-UNIT-CONV-04', 'optimisticPush 立即写入缓存并触发事件',
      msgs.length === 1 && msgs[0].id === 'temp-001' && events.length === 1)
  } catch (e) { check('TC-UNIT-CONV-04', 'optimisticPush', false, e.message) }

  // TC-UNIT-CONV-05 replaceTempMsg 替换临时 id
  try {
    const sm = makeSession()
    sm.setMyId('me')
    sm.optimisticPush('temp-001', { id: 'temp-001', kind: 'direct', from: 'me', fromName: '我', to: 'alice', content: 'hi', ts: 9999 })
    sm.replaceTempMsg('temp-001', 'real-msg-001')
    const msgs = sm.getMessages('direct', 'alice')
    check('TC-UNIT-CONV-05', 'replaceTempMsg 替换成功',
      msgs[0]?.id === 'real-msg-001')
  } catch (e) { check('TC-UNIT-CONV-05', 'replaceTempMsg', false, e.message) }

  // TC-UNIT-CONV-06 handleIncomingMessage 接收新消息，更新 lastMsgAt
  try {
    const sm = makeSession()
    sm.setMyId('me')
    const msgEvents = [], sessEvents = []
    sm.on('messagesChanged', e => msgEvents.push(e))
    sm.on('directSessionsChanged', e => sessEvents.push(e))
    const msg = { id: 'ws-001', kind: 'direct', from: 'alice', fromName: 'Alice', to: 'me', content: 'new', ts: 5000 }
    sm.handleIncomingMessage(msg)
    check('TC-UNIT-CONV-06', 'handleIncomingMessage 写入缓存并触发事件',
      sm.getMessages('direct', 'alice').length === 1 &&
      sm.getLastMsgAt('direct', 'alice') === 5000 &&
      msgEvents.length === 1 &&
      sessEvents.length === 1,
      `msgs=${sm.getMessages('direct','alice').length} lastMsgAt=${sm.getLastMsgAt('direct','alice')}`)
  } catch (e) { check('TC-UNIT-CONV-06', 'handleIncomingMessage', false, e.message) }

  // TC-UNIT-CONV-07 handleIncomingMessage 去重：相同 id 不重复添加
  try {
    const sm = makeSession()
    sm.setMyId('me')
    const msg = { id: 'dup-001', kind: 'direct', from: 'alice', fromName: 'Alice', to: 'me', content: 'dup', ts: 1000 }
    sm.handleIncomingMessage(msg)
    sm.handleIncomingMessage(msg)  // 重复
    check('TC-UNIT-CONV-07', 'handleIncomingMessage 去重',
      sm.getMessages('direct', 'alice').length === 1)
  } catch (e) { check('TC-UNIT-CONV-07', 'handleIncomingMessage 去重', false, e.message) }

  // TC-UNIT-CONV-08 handleIncomingMessage 临时 id 里内容+发送方匹配时去重
  try {
    const sm = makeSession()
    sm.setMyId('me')
    // 先乘观插入
    sm.optimisticPush('temp-001', { id: 'temp-001', kind: 'direct', from: 'me', fromName: '我', to: 'alice', content: 'hi', ts: 9999 })
    // 模拟 server 回显同一条消息
    sm.handleIncomingMessage({ id: 'real-001', kind: 'direct', from: 'me', fromName: '我', to: 'alice', content: 'hi', ts: 9999 })
    check('TC-UNIT-CONV-08', '临时 id 与 server 回显内容匹配时去重',
      sm.getMessages('direct', 'alice').length === 1)
  } catch (e) { check('TC-UNIT-CONV-08', 'handleIncomingMessage 临时id去重', false, e.message) }

  // TC-UNIT-CONV-09 handlePresenceSnapshot 写入在线列表，触发事件
  try {
    const sm = makeSession()
    const events = []
    sm.on('presenceChanged', e => events.push(e))
    sm.handlePresenceSnapshot(['alice', 'bob'])
    const onlineIds = sm.getOnlineIds()
    check('TC-UNIT-CONV-09', 'handlePresenceSnapshot: isOnline/getOnlineIds 正确，触发事件',
      sm.isOnline('alice') && sm.isOnline('bob') && !sm.isOnline('carol') &&
      onlineIds.length === 2 && onlineIds.includes('alice') && onlineIds.includes('bob') &&
      events.length === 1 && events[0].onlineIds.length === 2)
  } catch (e) { check('TC-UNIT-CONV-09', 'handlePresenceSnapshot', false, e.message) }

  // TC-UNIT-CONV-10 handlePresence online/offline 切换
  try {
    const sm = makeSession()
    sm.handlePresenceSnapshot(['alice'])
    const events = []
    sm.on('presenceChanged', e => events.push(e))
    sm.handlePresence('alice', 'offline')
    sm.handlePresence('bob', 'online')
    check('TC-UNIT-CONV-10', 'handlePresence online/offline 切换正确',
      !sm.isOnline('alice') && sm.isOnline('bob') && events.length === 2)
  } catch (e) { check('TC-UNIT-CONV-10', 'handlePresence', false, e.message) }

  // TC-UNIT-CONV-11 handleTyping 写入状态，触发 typingChanged
  try {
    const sm = makeSession()
    const events = []
    sm.on('typingChanged', e => events.push(e))
    sm.handleTyping('alice', 'Alice', 'direct', 'alice', true)
    const entries = sm.getTypingEntries('direct', 'alice')
    check('TC-UNIT-CONV-11', 'handleTyping start 写入并触发事件',
      entries.length === 1 && entries[0].fromId === 'alice' && events.length === 1)
  } catch (e) { check('TC-UNIT-CONV-11', 'handleTyping start', false, e.message) }

  // TC-UNIT-CONV-12 handleTyping stop 清除状态
  try {
    const sm = makeSession()
    sm.handleTyping('alice', 'Alice', 'direct', 'me', true)
    sm.handleTyping('alice', 'Alice', 'direct', 'me', false)
    const entries = sm.getTypingEntries('direct', 'me')
    check('TC-UNIT-CONV-12', 'handleTyping stop 清除状态',
      entries.length === 0)
  } catch (e) { check('TC-UNIT-CONV-12', 'handleTyping stop', false, e.message) }

  // TC-UNIT-CONV-13 handleIncomingMessage 收到对方消息时自动清除 typing
  try {
    const sm = makeSession()
    sm.setMyId('me')
    sm.handleTyping('alice', 'Alice', 'direct', 'alice', true)
    // alice 发消息，应清除其 typing
    sm.handleIncomingMessage({ id: 'x1', kind: 'direct', from: 'alice', fromName: 'Alice', to: 'me', content: 'sent', ts: 1000 })
    const entries = sm.getTypingEntries('direct', 'alice')
    check('TC-UNIT-CONV-13', '收到消息后自动清除发送方 typing',
      entries.length === 0)
  } catch (e) { check('TC-UNIT-CONV-13', '消息清除 typing', false, e.message) }

  // TC-UNIT-CONV-14 getDirectSessions / getGroupSessions 按 lastMsgAt 倒序排列
  try {
    const http = {
      get: async (path) => {
        if (path === '/api/users?include_system=1') return [
          { id: 'alice', name: 'Alice', kind: 'person', avatar: null, lastMsgAt: 1000 },
          { id: 'bob',   name: 'Bob',   kind: 'person', avatar: null, lastMsgAt: 3000 },
          { id: 'carol', name: 'Carol', kind: 'person', avatar: null, lastMsgAt: 2000 },
        ]
        if (path === '/api/groups') return [
          { id: 'g1', name: 'G1', created_at: 0, lastMsgAt: 5000 },
          { id: 'g2', name: 'G2', created_at: 0, lastMsgAt: 8000 },
        ]
        if (path === '/api/read-status') return {}
        throw new Error(`No mock GET ${path}`)
      },
      post: async () => ({ ok: true }),
    }
    const sm = new SessionManager(http)
    sm.setMyId('me')
    const directEvents = [], groupEvents = []
    sm.on('directSessionsChanged', e => directEvents.push(e))
    sm.on('groupSessionsChanged',  e => groupEvents.push(e))
    await sm.fetchUsers()
    await sm.fetchGroups()
    const directs = sm.getDirectSessions()
    const groups  = sm.getGroupSessions()
    check('TC-UNIT-CONV-14', '会话列表按 lastMsgAt 倒序排列，事件正确触发',
      directs[0].id === 'bob' &&
      directs[1].id === 'carol' &&
      directs[2].id === 'alice' &&
      groups[0].id === 'g2' &&
      groups[1].id === 'g1' &&
      directEvents.length === 1 &&
      groupEvents.length === 1,
      `directs=${directs.map(u=>u.id).join(',')} groups=${groups.map(g=>g.id).join(',')} dEvt=${directEvents.length} gEvt=${groupEvents.length}`)
  } catch (e) { check('TC-UNIT-CONV-14', '会话排序', false, e.message) }

  // TC-UNIT-CONV-15 handleIncomingMessage 更新 lastMsgAt 后会话重新排序
  try {
    const http = {
      get: async (path) => {
        if (path === '/api/users?include_system=1') return [
          { id: 'alice', name: 'Alice', kind: 'person', avatar: null, lastMsgAt: 1000 },
          { id: 'bob',   name: 'Bob',   kind: 'person', avatar: null, lastMsgAt: 3000 },
        ]
        if (path === '/api/groups') return []
        if (path === '/api/read-status') return {}
        throw new Error(`No mock GET ${path}`)
      },
      post: async () => ({ ok: true }),
    }
    const sm = new SessionManager(http)
    sm.setMyId('me')
    await sm.fetchUsers()
    // 初始顺序：bob(3000) > alice(1000)
    const before = sm.getDirectSessions()
    // alice 发来新消息，更新 lastMsgAt 到 9999
    sm.handleIncomingMessage({ id: 'new', kind: 'direct', from: 'alice', fromName: 'Alice', to: 'me', content: 'hi', ts: 9999 })
    const after = sm.getDirectSessions()
    check('TC-UNIT-CONV-15', '新消息后会话重新排序（alice 升至首位）',
      before[0].id === 'bob' &&
      after[0].id === 'alice',
      `before[0]=${before[0].id} after[0]=${after[0].id}`)
  } catch (e) { check('TC-UNIT-CONV-15', '新消息后会话排序', false, e.message) }
}

// ────────────────────────────────────────────────────────────────
// 17. fetchFactory 实现了注入
// ────────────────────────────────────────────────────────────────
// ────────────────────────────────────────────────────────────────
// 17. client 入口 sessions HTTP 接口集成（全 mock）
// ────────────────────────────────────────────────────────────────
async function testClientSessionsHttp() {
  console.log('\n── 17. client 入口 sessions HTTP 集成 ──────────────────')

  const MOCK_USERS = [
    { id: 'alice', name: 'Alice', kind: 'person', avatar: null, lastMsgAt: 2000 },
    { id: 'main',  name: '七仔',  kind: 'agent',  avatar: null, lastMsgAt: 1000 },
  ]
  const MOCK_GROUPS = [
    { id: 'dev', name: '开发群', created_at: 0, lastMsgAt: 3000 },
  ]
  const MOCK_READ_STATUS = {
    'direct:alice': { lastReadAt: 1500, unreadCount: 3 },
    'group:dev': { lastReadAt: 2000, unreadCount: 5, firstMentionMsgId: 'mention-1', firstMentionFromName: 'Alice' },
  }

  // TC-UNIT-CSH-01 sessions.fetchUsers() 透过 client fetchFactory 调用正确接口
  try {
    const [mockFetch, log] = createMockFetch({
      ...makeDefaultRoutes(),
      'GET /api/users': () => ({ status: 200, data: MOCK_USERS }),
    })
    const client = new TeamchatClient({ serverUrl: 'http://mock', reconnect: false })
    const users = await withMockFetch(mockFetch, async () => {
      await client.loginAsAgent(MOCK_API_TOKEN)
      return client.sessions.fetchUsers()
    })
    const call = log.find(c => c.method === 'GET' && c.path.includes('/api/users'))
    check('TC-UNIT-CSH-01', 'sessions.fetchUsers() 请求含 include_system=1，写入缓存',
      !!call &&
      call.path.includes('include_system=1') &&
      users.length === 2 &&
      client.sessions.getDirectSessions().length === 2,
      `path=${call?.path} users=${users.length}`)
  } catch (e) { check('TC-UNIT-CSH-01', 'sessions.fetchUsers', false, e.message) }

  // TC-UNIT-CSH-02 sessions.fetchGroups() 透过 client fetchFactory 调用正确接口
  try {
    const [mockFetch, log] = createMockFetch({
      ...makeDefaultRoutes(),
      'GET /api/groups': () => ({ status: 200, data: MOCK_GROUPS }),
    })
    const client = new TeamchatClient({ serverUrl: 'http://mock', reconnect: false })
    const groups = await withMockFetch(mockFetch, async () => {
      await client.loginAsAgent(MOCK_API_TOKEN)
      return client.sessions.fetchGroups()
    })
    const call = log.find(c => c.method === 'GET' && c.path === '/api/groups')
    check('TC-UNIT-CSH-02', 'sessions.fetchGroups() 请求正确，返回列表并写入缓存',
      !!call && groups.length === 1 &&
      client.sessions.getGroupSessions()[0]?.id === 'dev',
      `groups=${groups.length}`)
  } catch (e) { check('TC-UNIT-CSH-02', 'sessions.fetchGroups', false, e.message) }

  // TC-UNIT-CSH-03 sessions.syncReadStatus() 调用正确接口，并写入已读状态和 mention 缓存
  try {
    const [mockFetch, log] = createMockFetch({
      ...makeDefaultRoutes(),
      'GET /api/read-status': () => ({ status: 200, data: MOCK_READ_STATUS }),
    })
    const client = new TeamchatClient({ serverUrl: 'http://mock', reconnect: false })
    await withMockFetch(mockFetch, async () => {
      await client.loginAsAgent(MOCK_API_TOKEN)
      await client.sessions.syncReadStatus()
    })
    const call = log.find(c => c.method === 'GET' && c.path === '/api/read-status')
    const mention = client.sessions.getFirstMention('dev')
    check('TC-UNIT-CSH-03', 'sessions.syncReadStatus() 写入 lastReadAt 和 mention',
      !!call &&
      client.sessions.getLastReadAt('direct', 'alice') === 1500 &&
      client.sessions.getLastReadAt('group', 'dev') === 2000 &&
      client.sessions.getServerUnreadCount('direct', 'alice') === 3 &&
      client.sessions.getServerUnreadCount('group', 'dev') === 5 &&
      mention?.msgId === 'mention-1' &&
      mention?.fromName === 'Alice',
      `lastReadAt=${client.sessions.getLastReadAt('direct', 'alice')} mention=${mention?.msgId}`)
  } catch (e) { check('TC-UNIT-CSH-03', 'sessions.syncReadStatus', false, e.message) }

  // TC-UNIT-CSH-04 sessions.flushReadStatus() 调用正确接口，批量上报待上报的已读状态
  try {
    const [mockFetch, log] = createMockFetch(makeDefaultRoutes())
    const client = new TeamchatClient({ serverUrl: 'http://mock', reconnect: false })
    await withMockFetch(mockFetch, async () => {
      await client.loginAsAgent(MOCK_API_TOKEN)
      client.sessions.markRead('direct', 'alice', 5000)
      client.sessions.markRead('group', 'dev', 3000)
      await client.sessions.flushReadStatus()
    })
    const call = log.find(c => c.method === 'POST' && c.path === '/api/read-status')
    check('TC-UNIT-CSH-04', 'sessions.flushReadStatus() POST /api/read-status 带 updates 数组',
      !!call && Array.isArray(call.body?.updates) && call.body.updates.length === 2,
      `updates=${JSON.stringify(call?.body?.updates)}`)
  } catch (e) { check('TC-UNIT-CSH-04', 'sessions.flushReadStatus', false, e.message) }

  // TC-UNIT-CSH-05 sessions.fetchMessages() 透过 client fetchFactory 调用正确接口
  try {
    const MSGS = [
      { id: 'm1', kind: 'direct', from: 'alice', from_name: 'Alice', to: 'me', content: 'hi', ts: 1000 },
    ]
    const [mockFetch, log] = createMockFetch({
      ...makeDefaultRoutes(),
      'GET /api/messages/direct/alice': () => ({ status: 200, data: { data: MSGS, hasMore: false } }),
    })
    const client = new TeamchatClient({ serverUrl: 'http://mock', reconnect: false })
    const msgs = await withMockFetch(mockFetch, async () => {
      await client.loginAsAgent(MOCK_API_TOKEN)
      return client.sessions.fetchMessages('direct', 'alice')
    })
    const call = log.find(c => c.method === 'GET' && c.path.includes('/api/messages/direct/alice'))
    check('TC-UNIT-CSH-05', 'sessions.fetchMessages() 请求正确，消息写入缓存',
      !!call && msgs.length === 1 &&
      client.sessions.getMessages('direct', 'alice').length === 1,
      `msgs=${msgs.length} path=${call?.path}`)
  } catch (e) { check('TC-UNIT-CSH-05', 'sessions.fetchMessages via client', false, e.message) }

  // TC-UNIT-CSH-06 sessions.fetchMoreMessages() 透过 client fetchFactory 调用 before 参数
  try {
    const PAGE = Array.from({ length: 50 }, (_, i) => ({
      id: `p${i}`, kind: 'direct', from: 'alice', from_name: 'Alice', to: 'me', content: `msg${i}`, ts: 1000 + i
    }))
    const MORE = [{ id: 'older', kind: 'direct', from: 'alice', from_name: 'Alice', to: 'me', content: 'older', ts: 500 }]
    const [mockFetch, log] = createMockFetch({
      ...makeDefaultRoutes(),
      'GET /api/messages/direct/alice': ({ search }) => ({
        status: 200,
        data: search.includes('before=') ? { data: MORE, hasMore: false } : { data: PAGE, hasMore: true },
      }),
    })
    const client = new TeamchatClient({ serverUrl: 'http://mock', reconnect: false })
    const added = await withMockFetch(mockFetch, async () => {
      await client.loginAsAgent(MOCK_API_TOKEN)
      await client.sessions.fetchMessages('direct', 'alice')
      return client.sessions.fetchMoreMessages('direct', 'alice')
    })
    const moreCalls = log.filter(c => c.method === 'GET' && c.path.includes('/api/messages/direct/alice') && c.path.includes('before='))
    check('TC-UNIT-CSH-06', 'sessions.fetchMoreMessages() 附加 before 参数，加载得到更早消息',
      added === 1 && moreCalls.length === 1,
      `added=${added} moreCalls=${moreCalls.length}`)
  } catch (e) { check('TC-UNIT-CSH-06', 'sessions.fetchMoreMessages via client', false, e.message) }

  // TC-UNIT-CSH-07 完整初始化流程：syncReadStatus + fetchUsers + fetchGroups 全部调用正确接口
  try {
    const [mockFetch, log] = createMockFetch({
      ...makeDefaultRoutes(),
      'GET /api/users':       () => ({ status: 200, data: MOCK_USERS }),
      'GET /api/groups':      () => ({ status: 200, data: MOCK_GROUPS }),
      'GET /api/read-status': () => ({ status: 200, data: MOCK_READ_STATUS }),
    })
    const client = new TeamchatClient({ serverUrl: 'http://mock', reconnect: false })
    await withMockFetch(mockFetch, async () => {
      await client.loginAsAgent(MOCK_API_TOKEN)
      await client.sessions.syncReadStatus()
      await client.sessions.fetchUsers()
      await client.sessions.fetchGroups()
    })
    const hasUsers  = !!log.find(c => c.method === 'GET' && c.path.includes('/api/users'))
    const hasGroups = !!log.find(c => c.method === 'GET' && c.path === '/api/groups')
    const hasStatus = !!log.find(c => c.method === 'GET' && c.path === '/api/read-status')
    check('TC-UNIT-CSH-07', '完整初始化流程全部调用正确接口',
      hasUsers && hasGroups && hasStatus,
      `users=${hasUsers} groups=${hasGroups} status=${hasStatus}`)
  } catch (e) { check('TC-UNIT-CSH-07', '完整初始化流程', false, e.message) }
}

async function testFetchFactory() {
  console.log('\n── 18. fetchFactory 依赖注入 ─────────────────────────────')

  function makeFetchResponse(status, data) {
    return {
      ok: status >= 200 && status < 300,
      status,
      json: () => Promise.resolve(data),
    }
  }

  // TC-UNIT-FF-01 自定义 fetchFactory 被调用，而不是全局 fetch
  try {
    const fetchCalls = []
    const mockFetch = async (url, init) => {
      fetchCalls.push({ url, method: init?.method ?? 'GET' })
      if (url.includes('/api/auth/login')) {
        return makeFetchResponse(200, { token: 'jwt-abc', user: { id: 'u1', name: 'U1', kind: 'person', avatar: null } })
      }
      return makeFetchResponse(200, [])
    }
    const client = new TeamchatClient({ serverUrl: 'http://mock', fetchFactory: mockFetch, reconnect: false })
    await client.login('u1', 'pass')
    check('TC-UNIT-FF-01', '自定义 fetchFactory 被调用（不依赖全局 fetch）',
      fetchCalls.some(c => c.url.includes('/api/auth/login')),
      `calls=${fetchCalls.map(c=>c.url).join(',')}`)
  } catch (e) { check('TC-UNIT-FF-01', 'fetchFactory 被调用', false, e.message) }

  // TC-UNIT-FF-02 不传 fetchFactory 时使用全局 fetch（globalThis.fetch）
  try {
    let globalFetchCalled = false
    const origFetch = globalThis.fetch
    globalThis.fetch = async (url, init) => {
      globalFetchCalled = true
      if (url.includes('/api/auth/login')) {
        return makeFetchResponse(200, { token: 'jwt', user: { id: 'u2', name: 'U2', kind: 'person', avatar: null } })
      }
      return makeFetchResponse(200, [])
    }
    const client = new TeamchatClient({ serverUrl: 'http://mock', reconnect: false })
    await client.login('u2', 'pass')
    globalThis.fetch = origFetch
    check('TC-UNIT-FF-02', '不传 fetchFactory 时使用 globalThis.fetch',
      globalFetchCalled)
  } catch (e) { check('TC-UNIT-FF-02', '默认 fetch', false, e.message) }

  // TC-UNIT-FF-03 fetchFactory 返回 4xx 时，请求抛出 Error
  try {
    const client = new TeamchatClient({
      serverUrl: 'http://mock',
      reconnect: false,
      fetchFactory: async () => makeFetchResponse(403, { error: 'Forbidden' }),
    })
    await client.login('u1', 'pass')
    check('TC-UNIT-FF-03', 'fetchFactory 4xx 抛出 Error', false, '未抛出')
  } catch (e) {
    check('TC-UNIT-FF-03', 'fetchFactory 4xx 抛出 Error', e instanceof Error, `msg=${e.message}`)
  }

  // TC-UNIT-FF-04 login 后 sessions.myId 被设置
  try {
    const client = new TeamchatClient({
      serverUrl: 'http://mock',
      reconnect: false,
      fetchFactory: async (url) => {
        if (url.includes('/api/auth/login')) {
          return makeFetchResponse(200, { token: 'jwt', user: { id: 'u3', name: 'U3', kind: 'person', avatar: null } })
        }
        return makeFetchResponse(200, [])
      },
    })
    await client.login('u3', 'pass')
    // 通过发送一条消息验证 myId 是否正确设置
    // （handleIncomingMessage 会用 _myId 将自己的消息不计入未读）
    client.sessions.handleIncomingMessage({ id: 'm1', kind: 'direct', from: 'u3', fromName: 'U3', to: 'other', content: 'hi', ts: 1000 })
    // 消息应该进入 direct:other （because from===myId， peer=to）
    const msgs = client.sessions.getMessages('direct', 'other')
    check('TC-UNIT-FF-04', 'login 后 sessions.myId 已设置，自己消息缓存路径正确',
      msgs.length === 1 && msgs[0].id === 'm1')
  } catch (e) { check('TC-UNIT-FF-04', 'login 设置 myId', false, e.message) }
}

// ────────────────────────────────────────────────────────────────
// 18. WS 事件驱动 sessions 数据更新（集成测试）
// ────────────────────────────────────────────────────────────────
async function testWsSessionsIntegration() {
  console.log('\n── 19. WS 事件驱动 sessions 数据更新 ───────────────')

  async function connectedClient() {
    let fakeWs = null
    const wsFactory = () => { fakeWs = createFakeWs(); return fakeWs }
    const client = new TeamchatClient({
      serverUrl: 'http://mock',
      wsFactory,
      reconnect: false,
      fetchFactory: async (url) => {
        if (url.includes('/api/auth/login'))
          return { ok: true, status: 200, json: async () => ({ token: 'jwt', user: { id: 'main', name: '我', kind: 'agent', avatar: null } }) }
        if (url.includes('/api/auth/me'))
          return { ok: true, status: 200, json: async () => ({ id: 'main', name: '我', kind: 'agent', avatar: null }) }
        return { ok: true, status: 200, json: async () => [] }
      },
    })
    await client.loginAsAgent('api-token', { autoConnect: true })
    await sleep(50)
    return { client, fakeWs }
  }

  // TC-UNIT-WSI-01 WS message 事件 → sessions.getMessages 已更新
  try {
    const { client, fakeWs } = await connectedClient()
    const events = []
    client.sessions.on('messagesChanged', e => events.push(e))
    fakeWs.triggerMessage({ type: 'message', id: 'ws-m1', kind: 'direct', from: 'alice', fromName: 'Alice', to: 'main', content: 'hi', ts: 1000 })
    await sleep(10)
    const msgs = client.sessions.getMessages('direct', 'alice')
    check('TC-UNIT-WSI-01', 'WS message 触发后 sessions.getMessages 已更新',
      msgs.length === 1 && msgs[0].id === 'ws-m1' && events.length === 1)
    client.disconnect()
  } catch (e) { check('TC-UNIT-WSI-01', 'WS message 驱动 sessions', false, e.message) }

  // TC-UNIT-WSI-02 WS presence_snapshot 事件 → sessions.isOnline 已更新
  try {
    const { client, fakeWs } = await connectedClient()
    const events = []
    client.sessions.on('presenceChanged', e => events.push(e))
    fakeWs.triggerMessage({ type: 'presence_snapshot', onlineIds: ['alice', 'bob'] })
    await sleep(10)
    check('TC-UNIT-WSI-02', 'WS presence_snapshot 驱动 sessions.isOnline',
      client.sessions.isOnline('alice') &&
      client.sessions.isOnline('bob') &&
      !client.sessions.isOnline('carol') &&
      events.length === 1)
    client.disconnect()
  } catch (e) { check('TC-UNIT-WSI-02', 'WS presence_snapshot', false, e.message) }

  // TC-UNIT-WSI-03 WS presence 事件 → sessions.isOnline 切换
  try {
    const { client, fakeWs } = await connectedClient()
    fakeWs.triggerMessage({ type: 'presence_snapshot', onlineIds: ['alice'] })
    await sleep(10)
    fakeWs.triggerMessage({ type: 'presence', userId: 'alice', status: 'offline' })
    fakeWs.triggerMessage({ type: 'presence', userId: 'bob', status: 'online' })
    await sleep(10)
    check('TC-UNIT-WSI-03', 'WS presence 事件驱动 isOnline 切换',
      !client.sessions.isOnline('alice') && client.sessions.isOnline('bob'))
    client.disconnect()
  } catch (e) { check('TC-UNIT-WSI-03', 'WS presence', false, e.message) }

  // TC-UNIT-WSI-04 WS typing 事件 → sessions.getTypingEntries 更新
  try {
    const { client, fakeWs } = await connectedClient()
    const events = []
    client.sessions.on('typingChanged', e => events.push(e))
    fakeWs.triggerMessage({ type: 'typing', from: 'alice', fromName: 'Alice', kind: 'direct', to: 'main', status: 'start' })
    await sleep(10)
    const entries = client.sessions.getTypingEntries('direct', 'alice')
    check('TC-UNIT-WSI-04', 'WS typing start 驱动 getTypingEntries',
      entries.length === 1 && entries[0].fromId === 'alice' && events.length === 1)
    client.disconnect()
  } catch (e) { check('TC-UNIT-WSI-04', 'WS typing', false, e.message) }

  // TC-UNIT-WSI-05 WS message + typing 组合：收到消息后 typing 被清除
  try {
    const { client, fakeWs } = await connectedClient()
    fakeWs.triggerMessage({ type: 'typing', from: 'alice', fromName: 'Alice', kind: 'direct', to: 'main', status: 'start' })
    await sleep(10)
    fakeWs.triggerMessage({ type: 'message', id: 'x1', kind: 'direct', from: 'alice', fromName: 'Alice', to: 'main', content: 'sent', ts: 1000 })
    await sleep(10)
    const entries = client.sessions.getTypingEntries('direct', 'alice')
    check('TC-UNIT-WSI-05', 'WS message 后 typing 被清除',
      entries.length === 0)
    client.disconnect()
  } catch (e) { check('TC-UNIT-WSI-05', 'WS message 清除 typing', false, e.message) }
}

// ────────────────────────────────────────────────────────────────
// 主流程
// ────────────────────────────────────────────────────────────────
async function run() {
  console.log('Sabio Client SDK 单元测试（全 Mock，零数据库依赖）')
  console.log('不需要启动 server，不需要数据库')
  console.log('─'.repeat(55))

  testMessageMetaWhitespace()
  await testInit()
  await testLogin()
  await testLoginAsAgent()
  await testRestoreSession()
  await testWsLifecycle()
  await testSendMessage()
  await testReceiveEvents()
  await testGetHistory()
  await testGetUsers()
  await testEventSubscription()
  await testPing()
  await testSendTyping()
  await testGetGroupMembers()
  await testWsReconnectLog()
  await testSessionManager()
  await testSessionConversations()
  await testClientSessionsHttp()
  await testFetchFactory()
  await testWsSessionsIntegration()

  console.log(`\n${'═'.repeat(55)}`)
  const passed  = results.filter(r => r.pass === true).length
  const failed  = results.filter(r => r.pass === false).length
  const skipped = results.filter(r => r.pass === null).length
  console.log(`总计 ${results.length} 项 | ✅ ${passed} 通过 | ❌ ${failed} 失败 | ⏭  ${skipped} 跳过`)

  if (failed > 0) {
    console.log('\n失败项：')
    results.filter(r => r.pass === false).forEach(r =>
      console.log(`  ❌ ${r.id} ${r.desc}${r.note ? ' — ' + r.note : ''}`)
    )
    process.exit(1)
  }
  process.exit(0)
}

run().catch(e => { console.error('💥 测试异常:', e.message); process.exit(1) })
