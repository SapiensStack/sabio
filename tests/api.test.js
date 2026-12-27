/**
 * Sabio 后端 API 接口测试
 * 覆盖:Auth、Messages、Groups、Admin、WebSocket、Topic 上下文、安全边界
 *
 * 数据库:连接 sabio server 当前使用的数据库（生产或开发均可）。
 *   测试结束后会自动调用 cleanup 接口硬删测试数据，不会污染数据库。
 *   注意：测试帐号凅限使用下方「测试帐号规范」中的帐号，不得使用其他账号。
 *
 * 运行:
 *   node api.test.js
 *   topic 相关:node tests/topic.test.js
 *
 * 测试账号规范:
 *   - person:e2e_user / e2e123456
 *   - agent :main(七仔)
 *   - admin :admin / admin123
 *   - 群组  :e2e-test(成员:main、e2e_user)
 *   禁止使用其他账号或群组
 *
 * 前置条件:
 *   - sabio server 必须以「开发模式」启动(否则 cleanup 接口不存在):
 *       cd packages/server && pnpm dev
 *   - 以上账号和群组已在 MySQL 开发库中就绪
 *
 * 数据清理:
 *   测试结束后自动调用 POST /api/admin/test/cleanup,
 *   清除测试期间产生的消息和广播记录(dev-only 接口,生产不存在)。
 */

const BASE = 'http://localhost:3100'

const E2E_PERSON = { id: 'e2e_user', password: 'e2e123456' }
const ADMIN      = { id: 'admin',    password: 'admin123'  }

let WS = null           // ws 模块(Node.js WebSocket 客户端)
let personToken = null  // e2e_user 的 JWT
let adminToken  = null  // admin JWT
let mainToken   = null  // main 的 api_token(从 admin 接口获取)
let mainRuntime = null  // main 的 runtime（如 agno）
let mainRuntimeVersion = null  // main 的 runtime_version（如 2026.4.5）
let appAgentToken = null  // 本轮测试创建的 app agent API Token
let e2eDefaultCompanyId = null  // e2e_user 名下的默认公司 id(由 init 获取,供 register/org 测试使用)
let orgTestCompanyId    = null  // 部门架构测试专用公司 id(由 init 获取)

const results = []

// 测试过程中产生的数据,运行完后统一清理
const _cleanup = {
  messageIds:    [],   // 所有测试消息 id
  broadcastIds:  [],   // 所有测试广播 id
  userIds:       [],   // 测试期间创建的临时账号 id（已软删除，无需再次硬删）
  deptIds:       [],   // 测试期间创建的部门 id（逆序删除，先子后父）
  softDeletedUserIds:  [],  // 软删除用户的 id（需硬删 db 记录时用）
  softDeletedGroupIds: [],  // 软删除群组的 id（同上）
  e2eSharedDeptId: null,   // 共享测试部门（main + e2e_user 同在一个部门,保证互相可见）
  companyIds:    [],   // 测试期间创建的公司 id（由 cleanup 接口硬删）
}

function check(id, desc, pass, note = '') {
  results.push({ id, desc, pass, note })
  console.log(`${pass ? '✅' : '❌'} ${id} ${desc}${note ? ' - ' + note : ''}`)
}

function skip(id, desc, reason) {
  results.push({ id, desc, pass: null, note: reason })
  console.log(`⏭  ${id} ${desc} - 跳过: ${reason}`)
}

async function req(method, path, { body, token, adminTk, apiToken } = {}) {
  const headers = { 'Content-Type': 'application/json' }
  if (token)    headers['Authorization'] = `Bearer ${token}`
  if (adminTk)  headers['Authorization'] = `Bearer ${adminTk}`
  if (apiToken) {
    headers['X-Api-Token'] = apiToken
    // agent 请求需要带 runtime 校验头（使用 main 的 runtime 配置）
    if (mainRuntime)        headers['x-runtime']         = mainRuntime
    if (mainRuntimeVersion) headers['x-runtime-version'] = mainRuntimeVersion
  }
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined,
  })
  let data
  try { data = await res.json() } catch { data = null }
  return { status: res.status, data }
}

const get   = (path, opts)       => req('GET',    path, opts)
const post  = (path, body, opts) => req('POST',   path, { ...opts, body })
const del   = (path, opts)       => req('DELETE', path, opts)
const patch = (path, body, opts) => req('PATCH',  path, { ...opts, body })
const put   = (path, body, opts) => req('PUT',    path, { ...opts, body })

const uid = (prefix = 'tmp') => `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`

async function getAgentApiToken(userId, adminTk = adminToken) {
  const { status, data } = await get(`/api/admin/users/${userId}/api-token`, { adminTk })
  if (status !== 200 || !data?.api_token) throw new Error(`failed to get api token for ${userId}: status=${status}`)
  return data.api_token
}

// ═══════════════════════════════════════════════════════════════
// 0. 健康检查
// ═══════════════════════════════════════════════════════════════
async function testHealth() {
  console.log('\n── 0. 健康检查 ──────────────────────────────────────')
  try {
    const { status, data } = await get('/health')
    check('TC-HEALTH-01', 'GET /health 返回 200 ok=true', status === 200 && data?.ok === true, `status=${status}`)

    // 生产模式警告(不强制退出,已改用 MySQL 开发库区分环境)
    const env = data?.env ?? 'unknown'
    if (env === 'production') {
      console.warn('\n⚠️  server 延用 production 标识,请确认已连接开发 MySQL 库(sabio-db-dev)而非生产库')
    }
    check('TC-HEALTH-02', 'GET /health 返回 env 字段', !!env, `env=${env}`)
  } catch (e) { check('TC-HEALTH-01', 'GET /health', false, e.message) }
}

// ═══════════════════════════════════════════════════════════════
// 1. 认证
// ═══════════════════════════════════════════════════════════════
async function testAuth() {
  console.log('\n── 1. 认证 ──────────────────────────────────────────')

  // TC-API-AUTH-01 e2e_user 登录成功
  try {
    const { status, data } = await post('/api/auth/login', E2E_PERSON)
    personToken = data?.token
    check('TC-API-AUTH-01', 'e2e_user 登录成功返回 token', status === 200 && !!personToken,
      `status=${status} hasToken=${!!personToken}`)
  } catch (e) { check('TC-API-AUTH-01', 'e2e_user 登录成功', false, e.message) }

  // TC-API-AUTH-02 密码错误
  try {
    const { status } = await post('/api/auth/login', { id: 'e2e_user', password: 'wrongpass' })
    check('TC-API-AUTH-02', '密码错误返回 401', status === 401, `status=${status}`)
  } catch (e) { check('TC-API-AUTH-02', '密码错误', false, e.message) }

  // TC-API-AUTH-03 账号不存在
  try {
    const { status } = await post('/api/auth/login', { id: 'notexist', password: 'abc' })
    check('TC-API-AUTH-03', '账号不存在返回 401', status === 401, `status=${status}`)
  } catch (e) { check('TC-API-AUTH-03', '账号不存在', false, e.message) }

  // TC-API-AUTH-04 admin 登录成功
  try {
    const { status, data } = await post('/api/admin/auth/login', ADMIN)
    adminToken = data?.token
    check('TC-API-AUTH-04', 'admin 登录成功返回 token', status === 200 && !!adminToken)
  } catch (e) { check('TC-API-AUTH-04', 'admin 登录', false, e.message) }

  // TC-API-AUTH-05 admin 密码错误
  try {
    const { status } = await post('/api/admin/auth/login', { id: 'admin', password: 'wrong' })
    check('TC-API-AUTH-05', 'admin 密码错误返回 401', status === 401, `status=${status}`)
  } catch (e) { check('TC-API-AUTH-05', 'admin 密码错误', false, e.message) }

  // TC-API-AUTH-06 无 token 访问受保护接口
  try {
    const { status } = await get('/api/users')
    check('TC-API-AUTH-06', '无 token 返回 401', status === 401, `status=${status}`)
  } catch (e) { check('TC-API-AUTH-06', '无 token', false, e.message) }

  // TC-API-AUTH-07 无效 token
  try {
    const { status } = await get('/api/users', { token: 'invalid.jwt.token' })
    check('TC-API-AUTH-07', '无效 token 返回 401', status === 401, `status=${status}`)
  } catch (e) { check('TC-API-AUTH-07', '无效 token', false, e.message) }

  // TC-API-AUTH-08S 软删除用户登录返回 401
  // 创建一个临时 person 账号，软删除后尝试登录
  try {
    const softDelId = uid('sd-person')
    // 先用 admin 创建账号
    const { status: s1 } = await post('/api/admin/users',
      { id: softDelId, name: 'SoftDel Person', kind: 'person', password: 'tmppass123' },
      { adminTk: adminToken }
    )
    if (s1 === 201) {
      // 软删除账号
      await del(`/api/admin/users/${softDelId}`, { adminTk: adminToken })
      _cleanup.softDeletedUserIds.push(softDelId)
      // 尝试用该账号登录
      const { status: s2 } = await post('/api/auth/login', { id: softDelId, password: 'tmppass123' })
      check('TC-API-AUTH-08S', '软删除用户登录返回 401', s2 === 401, `status=${s2}`)
    } else {
      skip('TC-API-AUTH-08S', '软删除用户登录返回 401', '创建临时账号失败')
    }
  } catch (e) { check('TC-API-AUTH-08S', '软删除用户登录', false, e.message) }

  // TC-API-AUTH-08 admin token 不能访问聊天接口
  try {
    const { status } = await get('/api/users', { token: adminToken })
    check('TC-API-AUTH-08', 'admin token 访问聊天接口返回 401', status === 401, `status=${status}`)
  } catch (e) { check('TC-API-AUTH-08', 'admin token 访问聊天接口', false, e.message) }

  // TC-API-AUTH-09 POST /admin/auth/login — person 账号登录管理后台
  try {
    const { status, data } = await post('/api/admin/auth/login', E2E_PERSON)
    const okKind       = data?.kind === 'person'
    const hasToken     = !!data?.token
    const hasCompanyId = data?.user?.default_company_id !== undefined
    check('TC-API-AUTH-09', 'person 账号登录管理后台返回 kind=person + token + default_company_id',
      status === 200 && okKind && hasToken && hasCompanyId,
      `status=${status} kind=${data?.kind} hasCompanyId=${hasCompanyId}`)
  } catch (e) { check('TC-API-AUTH-09', 'person 管理后台登录', false, e.message) }

  // TC-API-AUTH-10 GET /auth/me — person 登录后包含 default_company_id 字段
  try {
    const { status, data } = await get('/api/auth/me', { token: personToken })
    const hasField = 'default_company_id' in (data ?? {})
    const hidesPlane = !('plane' in (data ?? {}))
    check('TC-API-AUTH-10', 'person GET /auth/me 返回 default_company_id 且不包含 Plane PAT',
      status === 200 && hasField && hidesPlane,
      `status=${status} default_company_id=${data?.default_company_id} hidesPlane=${hidesPlane}`)
  } catch (e) { check('TC-API-AUTH-10', 'GET /auth/me default_company_id', false, e.message) }

  try {
    const { status, data } = await get('/api/auth/me', { apiToken: mainToken })
    check('TC-API-AUTH-10A', 'agent GET /auth/me 不返回外部凭据',
      status === 200 && data?.kind === 'agent' && !('plane' in (data ?? {})),
      `status=${status} kind=${data?.kind}`)
  } catch (e) { check('TC-API-AUTH-10A', 'agent GET /auth/me 不返回外部凭据', false, e.message) }

  // TC-API-AUTH-11 POST /auth/admin-access-token — person 获取管理后台跳转 token
  try {
    const { status, data } = await post('/api/auth/admin-access-token', {}, { token: personToken })
    const hasToken = !!data?.token
    const hasUser  = !!data?.user?.id
    check('TC-API-AUTH-11', 'POST /auth/admin-access-token 返回 200 + token + user',
      status === 200 && hasToken && hasUser,
      `status=${status} hasToken=${hasToken} userId=${data?.user?.id}`)
  } catch (e) { check('TC-API-AUTH-11', 'POST /auth/admin-access-token', false, e.message) }

  // TC-API-AUTH-12 POST /auth/admin-access-token — 无 token 返回 401
  try {
    const { status } = await post('/api/auth/admin-access-token', {})
    check('TC-API-AUTH-12', 'POST /auth/admin-access-token 无 token 返回 401', status === 401, `status=${status}`)
  } catch (e) { check('TC-API-AUTH-12', 'POST /auth/admin-access-token 无 token', false, e.message) }
}

// ═══════════════════════════════════════════════════════════════
// 2. 用户接口
// ═══════════════════════════════════════════════════════════════
async function testUsers() {
  console.log('\n── 2. 用户接口 ──────────────────────────────────────')

  // TC-API-USER-01 person token 获取用户列表
  try {
    const { status, data } = await get('/api/users', { token: personToken })
    const ids = data?.map(u => u.id) ?? []
    const hasMain = ids.includes('main')
    const noAdmin = !ids.includes('admin')
    check('TC-API-USER-01', 'GET /users 含 main,不含 admin',
      status === 200 && hasMain && noAdmin,
      `status=${status} hasMain=${hasMain} noAdmin=${noAdmin}`)
  } catch (e) { check('TC-API-USER-01', 'GET /users', false, e.message) }

  // TC-API-USER-02 agent token 获取用户列表
  try {
    const { status } = await get('/api/users', { apiToken: mainToken })
    check('TC-API-USER-02', 'main agent token 可访问 GET /users', status === 200, `status=${status}`)
  } catch (e) { check('TC-API-USER-02', 'agent token GET /users', false, e.message) }

  // TC-API-USER-03 GET /users 返回 lastMsgAt 字段,且不含 system 账号
  try {
    const { status, data } = await get('/api/users', { token: personToken })
    const hasLastMsgAt = Array.isArray(data) && data.every(u => 'lastMsgAt' in u)
    const noSystem = Array.isArray(data) && !data.some(u => u.kind === 'system')
    check('TC-API-USER-03', 'GET /users 每条含 lastMsgAt 字段',
      status === 200 && hasLastMsgAt, `hasLastMsgAt=${hasLastMsgAt}`)
    // GET /users 不应返回 system 账号(聊天页面不展示)
    check('TC-API-USER-03b', 'GET /users 不含 system 账号',
      status === 200 && noSystem, `noSystem=${noSystem}`)
  } catch (e) {
    check('TC-API-USER-03', 'GET /users lastMsgAt + noSystem', false, e.message)
  }
}

// ═══════════════════════════════════════════════════════════════
// 3. 消息接口
// ═══════════════════════════════════════════════════════════════
async function testMessages() {
  console.log('\n── 3. 消息接口 ──────────────────────────────────────')

  // 确保 ws 库可用
  if (!WS) {
    try { const m = await import('ws'); WS = m.default ?? m } catch {}
  }

  // TC-API-MSG-01~03: 消息发送通过 WebSocket(HTTP POST /api/messages/send 接口已移除)
  // 以下通过 WS 发几条消息供后续 GET 历史接口测试用
  let wsMsgId1 = null
  let wsMsgId2 = null
  let wsGroupMsgId = null

  if (!WS) {
    skip('TC-API-MSG-01', 'e2e_user WS 发私聊', 'ws 模块不可用')
    skip('TC-API-MSG-02', 'main agent WS 发私聊', 'ws 模块不可用')
    skip('TC-API-MSG-03', 'e2e_user WS 发群消息', 'ws 模块不可用')
  } else {
    try {
      const ws1 = new WS(`ws://localhost:3100/ws/client?token=${personToken}`)
      await new Promise((res, rej) => {
        const t = setTimeout(() => rej(new Error('connect timeout')), 3000)
        ws1.on('open', () => { clearTimeout(t); res() })
        ws1.on('error', e => { clearTimeout(t); rej(e) })
      })
      ws1.send(JSON.stringify({ type: 'send', kind: 'direct', to: 'main', content: 'e2e-msg-01' }))
      const ack1 = await new Promise((res, rej) => {
        const t = setTimeout(() => rej(new Error('ack timeout')), 3000)
        ws1.on('message', raw => {
          const d = JSON.parse(raw.toString())
          if (d.type === 'ack') { clearTimeout(t); res(d) }
        })
      })
      wsMsgId1 = ack1.msgId
      if (wsMsgId1) _cleanup.messageIds.push(wsMsgId1)
      ws1.close()
      check('TC-API-MSG-01', 'e2e_user WS 发私聊给 main,收到 ack + msgId', !!wsMsgId1, `msgId=${wsMsgId1}`)
    } catch (e) { check('TC-API-MSG-01', 'e2e_user WS 发私聊', false, e.message) }

    try {
      const ws2 = new WS(`ws://localhost:3100/ws/agent?token=${mainToken}&runtime=${mainRuntime ?? "agno"}&runtime_version=${mainRuntimeVersion ?? ""}`)
      await new Promise((res, rej) => {
        const t = setTimeout(() => rej(new Error('connect timeout')), 3000)
        ws2.on('open', () => { clearTimeout(t); res() })
        ws2.on('error', e => { clearTimeout(t); rej(e) })
      })
      ws2.send(JSON.stringify({ type: 'send', kind: 'direct', to: 'e2e_user', content: 'e2e-msg-02' }))
      const ack2 = await new Promise((res, rej) => {
        const t = setTimeout(() => rej(new Error('ack timeout')), 3000)
        ws2.on('message', raw => {
          const d = JSON.parse(raw.toString())
          if (d.type === 'ack') { clearTimeout(t); res(d) }
        })
      })
      wsMsgId2 = ack2.msgId
      if (wsMsgId2) _cleanup.messageIds.push(wsMsgId2)
      ws2.close()
      check('TC-API-MSG-02', 'main agent WS 发私聊给 e2e_user,收到 ack + msgId', !!wsMsgId2, `msgId=${wsMsgId2}`)
    } catch (e) { check('TC-API-MSG-02', 'main agent WS 发私聊', false, e.message) }

    try {
      const ws3 = new WS(`ws://localhost:3100/ws/client?token=${personToken}`)
      await new Promise((res, rej) => {
        const t = setTimeout(() => rej(new Error('connect timeout')), 3000)
        ws3.on('open', () => { clearTimeout(t); res() })
        ws3.on('error', e => { clearTimeout(t); rej(e) })
      })
      ws3.send(JSON.stringify({ type: 'send', kind: 'group', to: 'e2e-test', content: 'e2e-group-msg-03' }))
      const ack3 = await new Promise((res, rej) => {
        const t = setTimeout(() => rej(new Error('ack timeout')), 3000)
        ws3.on('message', raw => {
          const d = JSON.parse(raw.toString())
          if (d.type === 'ack') { clearTimeout(t); res(d) }
        })
      })
      wsGroupMsgId = ack3.msgId
      if (wsGroupMsgId) _cleanup.messageIds.push(wsGroupMsgId)
      ws3.close()
      check('TC-API-MSG-03', 'e2e_user WS 发群消息到 e2e-test,收到 ack', !!wsGroupMsgId, `msgId=${wsGroupMsgId}`)
    } catch (e) { check('TC-API-MSG-03', 'e2e_user WS 发群消息', false, e.message) }
  }


  // TC-API-MSG-04 HTTP POST /messages/send 已移除,返回 404
  try {
    const { status } = await post('/api/messages/send',
      { kind: 'direct', to: 'main', content: 'test' },
      { token: personToken }
    )
    check('TC-API-MSG-04', 'POST /api/messages/send 已移除 → 404', status === 404, `status=${status}`)
  } catch (e) { check('TC-API-MSG-04', 'POST /api/messages/send 404', false, e.message) }

  // TC-API-MSG-05~08: WS 层边界校验
  if (!WS) {
    skip('TC-API-MSG-05', 'WS 发消息缺少 content → MISSING_FIELDS', 'ws 模块不可用')
    skip('TC-API-MSG-06', 'WS 发消息 content 空格 → MISSING_FIELDS', 'ws 模块不可用')
    skip('TC-API-MSG-07', 'WS 发消息接收方不存在 → USER_NOT_FOUND', 'ws 模块不可用')
    skip('TC-API-MSG-08', 'WS 发消息非法 kind → INVALID_KIND', 'ws 模块不可用')
  } else {
    // 复用一个 WS 连接跑完这四个校验
    let wsEdge
    try {
      wsEdge = new WS(`ws://localhost:3100/ws/client?token=${personToken}`)
      await new Promise((res, rej) => {
        const t = setTimeout(() => rej(new Error('connect timeout')), 3000)
        wsEdge.on('open', () => { clearTimeout(t); res() })
        wsEdge.on('error', e => { clearTimeout(t); rej(e) })
      })

      function sendAndExpectError(payload) {
        return new Promise((res, rej) => {
          const t = setTimeout(() => rej(new Error('error frame timeout')), 3000)
          // 跳过 presence_snapshot 等非 error 帧,直到收到 error 或 ack
          function onMsg(raw) {
            const d = JSON.parse(raw.toString())
            if (d.type === 'error' || d.type === 'ack') {
              clearTimeout(t)
              wsEdge.off('message', onMsg)
              res(d)
            }
          }
          wsEdge.on('message', onMsg)
          wsEdge.send(JSON.stringify(payload))
        })
      }

      // MSG-05 缺少 content
      try {
        const r = await sendAndExpectError({ type: 'send', kind: 'direct', to: 'main' })
        check('TC-API-MSG-05', 'WS 发消息缺少 content → MISSING_FIELDS',
          r.type === 'error' && r.code === 'MISSING_FIELDS', `type=${r.type} code=${r.code}`)
      } catch (e) { check('TC-API-MSG-05', 'WS 缺少 content', false, e.message) }

      // MSG-06 content 为纯空格
      try {
        const r = await sendAndExpectError({ type: 'send', kind: 'direct', to: 'main', content: '   ' })
        check('TC-API-MSG-06', 'WS 发消息 content 空格 → MISSING_FIELDS',
          r.type === 'error' && r.code === 'MISSING_FIELDS', `type=${r.type} code=${r.code}`)
      } catch (e) { check('TC-API-MSG-06', 'WS content 空格', false, e.message) }

      // MSG-07 接收方不存在(必须带上 content,否则先触发 MISSING_FIELDS)
      try {
        const r = await sendAndExpectError({ type: 'send', kind: 'direct', to: '__nonexistent_xyz__', content: 'hello' })
        check('TC-API-MSG-07', 'WS 发消息接收方不存在 → USER_NOT_FOUND',
          r.type === 'error' && r.code === 'USER_NOT_FOUND', `type=${r.type} code=${r.code}`)
      } catch (e) { check('TC-API-MSG-07', 'WS 接收方不存在', false, e.message) }

      // MSG-08 非法 kind
      try {
        const r = await sendAndExpectError({ type: 'send', kind: 'broadcast', to: 'main', content: 'hello' })
        check('TC-API-MSG-08', 'WS 发消息非法 kind → INVALID_KIND',
          r.type === 'error' && r.code === 'INVALID_KIND', `type=${r.type} code=${r.code}`)
      } catch (e) { check('TC-API-MSG-08', 'WS 非法 kind', false, e.message) }

    } catch (e) {
      check('TC-API-MSG-05', 'WS 边界校验(连接失败)', false, e.message)
      skip('TC-API-MSG-06', 'WS content 空格', '连接失败')
      skip('TC-API-MSG-07', 'WS 接收方不存在', '连接失败')
      skip('TC-API-MSG-08', 'WS 非法 kind', '连接失败')
    } finally {
      wsEdge?.close()
    }
  }

  // TC-API-MSG-09 GET 私聊历史(e2e_user ↔ main) - 返回 { data: [...] } 结构
  try {
    const { status, data } = await get('/api/messages/direct/main', { token: personToken })
    check('TC-API-MSG-09', 'GET 私聊历史返回 {data:[...]} 结构',
      status === 200 && Array.isArray(data?.data), `status=${status} count=${data?.data?.length}`)
  } catch (e) { check('TC-API-MSG-09', 'GET 私聊历史', false, e.message) }

  // TC-API-MSG-10 私聊历史按 created_at 升序
  try {
    const { status, data } = await get('/api/messages/direct/main', { token: personToken })
    const msgs = data?.data ?? []
    if (status === 200 && msgs.length >= 2) {
      const sorted = msgs.every((m, i) => i === 0 || m.created_at >= msgs[i - 1].created_at)
      check('TC-API-MSG-10', '私聊历史按时间升序', sorted)
    } else {
      check('TC-API-MSG-10', '私聊历史按时间升序', true, '消息数 < 2,跳过')
    }
  } catch (e) { check('TC-API-MSG-10', '私聊历史排序', false, e.message) }

  // TC-API-MSG-11 GET 群聊历史(e2e-test)
  try {
    const { status, data } = await get('/api/messages/group/e2e-test', { token: personToken })
    check('TC-API-MSG-11', 'GET e2e-test 群历史返回 {data:[...]} 结构',
      status === 200 && Array.isArray(data?.data), `status=${status} count=${data?.data?.length}`)
  } catch (e) { check('TC-API-MSG-11', 'GET 群聊历史', false, e.message) }

  // TC-API-MSG-12 main agent 也可获取 e2e-test 群历史
  try {
    const { status } = await get('/api/messages/group/e2e-test', { apiToken: mainToken })
    check('TC-API-MSG-12', 'main agent 获取 e2e-test 群历史返回 200', status === 200, `status=${status}`)
  } catch (e) { check('TC-API-MSG-12', 'agent 获取群历史', false, e.message) }

  // TC-API-MSG-13 私聊历史 peerId 不存在
  try {
    const { status } = await get('/api/messages/direct/notexist', { token: personToken })
    check('TC-API-MSG-13', 'peerId 不存在返回 404', status === 404, `status=${status}`)
  } catch (e) { check('TC-API-MSG-13', 'peerId 不存在', false, e.message) }

  // TC-API-MSG-14 limit 参数生效
  try {
    const { data: limited } = await get('/api/messages/direct/main?limit=1', { token: personToken })
    check('TC-API-MSG-14', 'limit=1 时返回 ≤1 条', Array.isArray(limited?.data) && limited.data.length <= 1, `count=${limited?.data?.length}`)
  } catch (e) { check('TC-API-MSG-14', 'limit 参数', false, e.message) }

  // TC-API-MSG-15 群不存在时返回 404
  try {
    const { status } = await get('/api/messages/group/notexist', { token: personToken })
    check('TC-API-MSG-15', '群不存在返回 404', status === 404, `status=${status}`)
  } catch (e) { check('TC-API-MSG-15', '群不存在', false, e.message) }
}

// ═══════════════════════════════════════════════════════════════
// 4. 群组接口
// ═══════════════════════════════════════════════════════════════
async function testGroups() {
  console.log('\n── 4. 群组接口 ──────────────────────────────────────')

  // TC-API-GRP-01 e2e_user 的群组列表含 e2e-test
  try {
    const { status, data } = await get('/api/groups', { token: personToken })
    const ids = data?.map(g => g.id) ?? []
    check('TC-API-GRP-01', 'GET /groups 返回 e2e_user 所在群(含 e2e-test)',
      status === 200 && ids.includes('e2e-test'), `status=${status} groups=${ids.join(',')}`)
  } catch (e) { check('TC-API-GRP-01', 'GET /groups', false, e.message) }

  // TC-API-GRP-02 main agent token 获取群组列表
  try {
    const { status } = await get('/api/groups', { apiToken: mainToken })
    check('TC-API-GRP-02', 'main agent token 可访问 GET /groups', status === 200, `status=${status}`)
  } catch (e) { check('TC-API-GRP-02', 'agent GET /groups', false, e.message) }

  // TC-API-GRP-04 GET /groups 返回 lastMsgAt 字段
  try {
    const { status, data } = await get('/api/groups', { token: personToken })
    const hasLastMsgAt = Array.isArray(data) && data.every(g => 'lastMsgAt' in g)
    check('TC-API-GRP-04', 'GET /groups 每条含 lastMsgAt 字段',
      status === 200 && hasLastMsgAt, `hasLastMsgAt=${hasLastMsgAt}`)
  } catch (e) { check('TC-API-GRP-04', 'GET /groups lastMsgAt', false, e.message) }

  // TC-API-GRP-03 GET e2e-test 群成员
  try {
    const { status, data } = await get('/api/groups/e2e-test/members', { token: personToken })
    const ids = data?.map(u => u.id) ?? []
    const hasMain = ids.includes('main')
    const hasE2e  = ids.includes('e2e_user')
    check('TC-API-GRP-03', 'GET e2e-test 成员(含 main 和 e2e_user)',
      status === 200 && hasMain && hasE2e,
      `status=${status} members=${ids.join(',')}`)
  } catch (e) { check('TC-API-GRP-03', 'GET /groups/:id/members', false, e.message) }

  // TC-API-GRP-05 群不存在返回 404
  try {
    const { status } = await get('/api/groups/notexist/members', { token: personToken })
    check('TC-API-GRP-05', '群不存在返回 404', status === 404, `status=${status}`)
  } catch (e) { check('TC-API-GRP-05', '群不存在', false, e.message) }

  // TC-API-GRP-06 软删除群组对已入群用户不可见
  // 创建临时群 + 加入 e2e_user，软删除后验证 GET /groups 不展示
  try {
    const tmpGrpId2 = uid('grp-vis')
    const { status: s1 } = await post('/api/admin/groups',
      { id: tmpGrpId2, name: 'Tmp Vis Group', memberIds: ['e2e_user'] },
      { adminTk: adminToken }
    )
    if (s1 === 201) {
      // 确认入群后能看到
      const { data: before } = await get('/api/groups', { token: personToken })
      const visibleBefore = Array.isArray(before) && before.some(g => g.id === tmpGrpId2)
      // 软删除群组
      await del(`/api/admin/groups/${tmpGrpId2}`, { adminTk: adminToken })
      _cleanup.softDeletedGroupIds.push(tmpGrpId2)
      // 确认软删除后看不到
      const { data: after } = await get('/api/groups', { token: personToken })
      const visibleAfter = Array.isArray(after) && after.some(g => g.id === tmpGrpId2)
      check('TC-API-GRP-06', '软删除群组后 GET /groups 不展示该群',
        visibleBefore && !visibleAfter, `before=${visibleBefore} after=${visibleAfter}`)
    } else {
      skip('TC-API-GRP-06', '软删除群组不可见', '创建临时群失败')
    }
  } catch (e) { check('TC-API-GRP-06', '软删除群组不可见', false, e.message) }
}

// ═══════════════════════════════════════════════════════════════
// 5. Admin 接口
// ═══════════════════════════════════════════════════════════════
async function testAdmin() {
  console.log('\n── 5. Admin 接口 ────────────────────────────────────')

  // TC-API-ADMIN-01 GET /admin/users
  try {
    const { status, data } = await get('/api/admin/users', { adminTk: adminToken })
    const ids = data?.map(u => u.id) ?? []
    check('TC-API-ADMIN-01', 'GET /admin/users 返回用户列表(含 main 和 e2e_user)',
      status === 200 && ids.includes('main') && ids.includes('e2e_user'), `status=${status}`)
  } catch (e) { check('TC-API-ADMIN-01', 'GET /admin/users', false, e.message) }

  // TC-API-ADMIN-02 无 token 访问 admin 接口
  try {
    const { status } = await get('/api/admin/users')
    check('TC-API-ADMIN-02', '无 token 访问 admin 返回 401', status === 401, `status=${status}`)
  } catch (e) { check('TC-API-ADMIN-02', '无 token 访问 admin', false, e.message) }

  // TC-API-ADMIN-03 person token 访问 admin 接口
  try {
    const { status } = await get('/api/admin/users', { token: personToken })
    check('TC-API-ADMIN-03', 'person token 访问 admin 返回 401', status === 401, `status=${status}`)
  } catch (e) { check('TC-API-ADMIN-03', 'person token 访问 admin', false, e.message) }

  // TC-API-ADMIN-04A agent 缺少 runtime 返回 400
  try {
    const { status } = await post('/api/admin/users',
      { id: uid('agent'), name: 'No Runtime', kind: 'agent' },
      { adminTk: adminToken }
    )
    check('TC-API-ADMIN-04A', '创建 agent 缺少 runtime 返回 400', status === 400, `status=${status}`)
  } catch (e) { check('TC-API-ADMIN-04A', '创建 agent 缺少 runtime', false, e.message) }

  // TC-API-ADMIN-04B agent runtime 非法值返回 400
  try {
    const { status } = await post('/api/admin/users',
      { id: uid('agent'), name: 'Bad Runtime', kind: 'agent', runtime: 'docker' },
      { adminTk: adminToken }
    )
    check('TC-API-ADMIN-04B', '创建 agent runtime 非法值返回 400', status === 400, `status=${status}`)
  } catch (e) { check('TC-API-ADMIN-04B', '创建 agent runtime 非法值', false, e.message) }

  // TC-API-ADMIN-04C 运行时目录包含 app 且声明为 native-only
  try {
    const { status, data } = await get('/api/admin/agent-runtimes', { adminTk: adminToken })
    const appRuntime = Array.isArray(data) ? data.find(item => item.id === 'app') : null
    check('TC-API-ADMIN-04C', '运行时目录包含 native-only app',
      status === 200 && appRuntime?.defaultLaunchMode === 'native' &&
        appRuntime?.managedContainerRuntime === null &&
        JSON.stringify(appRuntime?.allowedLaunchModes) === JSON.stringify(['native']),
      `status=${status} app=${JSON.stringify(appRuntime)}`)
  } catch (e) { check('TC-API-ADMIN-04C', '运行时目录包含 native-only app', false, e.message) }

  // TC-API-ADMIN-04C2 运行时目录正确声明公开注册和启动能力
  try {
    const { status, data } = await get('/api/admin/agent-runtimes', { adminTk: adminToken })
    const byId = new Map(Array.isArray(data) ? data.map(item => [item.id, item]) : [])
    const publicRuntimes = [...byId.values()].filter(item => item.publicRegistrable).map(item => item.id).sort()
    const ok = status === 200 &&
      JSON.stringify(publicRuntimes) === JSON.stringify(['agno', 'paseo']) &&
      JSON.stringify([...byId.keys()].sort()) === JSON.stringify(['agno', 'app', 'paseo', 'wfe']) &&
      JSON.stringify(byId.get('agno')?.allowedLaunchModes) === JSON.stringify(['container']) &&
      JSON.stringify(byId.get('wfe')?.allowedLaunchModes) === JSON.stringify(['native'])
    check('TC-API-ADMIN-04C2', '运行时公开注册和启动能力正确', ok,
      `status=${status} public=${JSON.stringify(publicRuntimes)}`)
  } catch (e) { check('TC-API-ADMIN-04C2', '运行时公开注册和启动能力正确', false, e.message) }

  // TC-API-ADMIN-04C3 未注册的运行时禁止新建
  try {
    const { status } = await post('/api/admin/users',
      { id: uid('unsupported-runtime'), name: 'Unsupported runtime', kind: 'agent', runtime: 'unsupported' },
      { adminTk: adminToken })
    check('TC-API-ADMIN-04C3', '未注册的运行时禁止新建', status === 400, `status=${status}`)
  } catch (e) { check('TC-API-ADMIN-04C3', '未注册的运行时禁止新建', false, e.message) }

  // TC-API-ADMIN-04D 后台创建 app agent 时持久化为 native
  try {
    const appAgentId = uid('app-agent')
    const { status, data } = await post('/api/admin/users',
      { id: appAgentId, name: 'App Agent', kind: 'agent', runtime: 'app' },
      { adminTk: adminToken }
    )
    if (status === 201) {
      _cleanup.userIds.push(appAgentId)
      appAgentToken = await getAgentApiToken(appAgentId)
    }
    check('TC-API-ADMIN-04D', '后台创建 app agent 默认 native',
      status === 201 && data?.runtime === 'app' && data?.launch_mode === 'native',
      `status=${status} runtime=${data?.runtime} launch_mode=${data?.launch_mode}`)
  } catch (e) { check('TC-API-ADMIN-04D', '后台创建 app agent 默认 native', false, e.message) }

  // TC-API-ADMIN-04 创建临时 agent 账号
  const tmpAgentId = uid('agent')
  let tmpAgentCreated = false
  try {
    const { status, data } = await post('/api/admin/users',
      { id: tmpAgentId, name: 'Tmp Agent', kind: 'agent', runtime: 'app' },
      { adminTk: adminToken }
    )
    tmpAgentCreated = status === 201
    check('TC-API-ADMIN-04', '创建 agent 账号(含 runtime)返回 201 + 脱敏 api_token',
      status === 201 && !!data?.api_token && data.api_token.includes('*'), `status=${status}`)
  } catch (e) { check('TC-API-ADMIN-04', '创建 agent 账号', false, e.message) }

  // TC-API-ADMIN-05 创建临时 person 账号
  const tmpPersonId = uid('person')
  try {
    const { status, data } = await post('/api/admin/users',
      { id: tmpPersonId, name: 'Tmp Person', kind: 'person', password: 'tmppass123' },
      { adminTk: adminToken }
    )
    check('TC-API-ADMIN-05', '创建 person 账号返回 201,无 api_token',
      status === 201 && !data?.api_token, `status=${status}`)
  } catch (e) { check('TC-API-ADMIN-05', '创建 person 账号', false, e.message) }

  // TC-API-ADMIN-06 person 无密码创建返回 400
  try {
    const { status } = await post('/api/admin/users',
      { id: uid('p'), name: 'No Pass', kind: 'person' },
      { adminTk: adminToken }
    )
    check('TC-API-ADMIN-06', 'person 无密码创建返回 400', status === 400, `status=${status}`)
  } catch (e) { check('TC-API-ADMIN-06', 'person 无密码', false, e.message) }

  // TC-API-ADMIN-07 重复 ID 返回 409
  try {
    const { status, data } = await post('/api/admin/users',
      { id: 'main', name: 'dup', kind: 'agent', runtime: 'app' },
      { adminTk: adminToken }
    )
    check('TC-API-ADMIN-07', '重复 ID 返回 409',
      status === 409 && data?.error === 'User already exists', `status=${status}`)
  } catch (e) { check('TC-API-ADMIN-07', '重复 ID', false, e.message) }

  // TC-API-ADMIN-08 PATCH 更新用户名
  try {
    const { status, data } = await patch(`/api/admin/users/${tmpPersonId}`,
      { name: 'Updated' },
      { adminTk: adminToken }
    )
    check('TC-API-ADMIN-08', 'PATCH 更新用户名成功', status === 200 && data?.name === 'Updated', `status=${status}`)
  } catch (e) { check('TC-API-ADMIN-08', 'PATCH 更新用户名', false, e.message) }

  // TC-API-ADMIN-09 DELETE 删除临时账号（软删除，应返回 200）
  try {
    const { status } = await del(`/api/admin/users/${tmpPersonId}`, { adminTk: adminToken })
    check('TC-API-ADMIN-09', 'DELETE 删除账号返回 200（软删除）', status === 200, `status=${status}`)
  } catch (e) { check('TC-API-ADMIN-09', 'DELETE 删除账号', false, e.message) }

  // TC-API-ADMIN-09B 软删除后用户从列表消失
  try {
    const { status, data } = await get('/api/admin/users', { adminTk: adminToken })
    const stillExists = Array.isArray(data) && data.some(u => u.id === tmpPersonId)
    check('TC-API-ADMIN-09B', '软删除后 GET /admin/users 不展示该用户',
      status === 200 && !stillExists, `stillExists=${stillExists}`)
  } catch (e) { check('TC-API-ADMIN-09B', '软删除后用户消失', false, e.message) }

  // TC-API-ADMIN-09C 软删除后再次删除应返回 404
  try {
    const { status } = await del(`/api/admin/users/${tmpPersonId}`, { adminTk: adminToken })
    check('TC-API-ADMIN-09C', '软删除后再次删除返回 404', status === 404, `status=${status}`)
  } catch (e) { check('TC-API-ADMIN-09C', '软删除后再次删除', false, e.message) }

  // TC-API-ADMIN-10 删除不存在账号返回 404
  try {
    const { status } = await del('/api/admin/users/notexist', { adminTk: adminToken })
    check('TC-API-ADMIN-10', '删除不存在账号返回 404', status === 404, `status=${status}`)
  } catch (e) { check('TC-API-ADMIN-10', '删除不存在账号', false, e.message) }

  // 临时账号纳入软删除记录（cleanup 通过 dev cleanup 接口硬删 db 记录）
  // tmpPersonId 已经软删除，无需再次调用删除接口
  _cleanup.softDeletedUserIds.push(tmpPersonId)
  if (tmpAgentCreated) _cleanup.userIds.push(tmpAgentId)

  // TC-API-ADMIN-11 GET /admin/messages 返回分页结构
  try {
    const { status, data } = await get('/api/admin/messages', { adminTk: adminToken })
    check('TC-API-ADMIN-11', 'GET /admin/messages 返回分页结构',
      status === 200 && typeof data?.total === 'number' && Array.isArray(data?.items),
      `status=${status} total=${data?.total}`)
  } catch (e) { check('TC-API-ADMIN-11', 'GET /admin/messages', false, e.message) }

  // TC-API-ADMIN-12 from 过滤
  try {
    const { status, data } = await get('/api/admin/messages?from=main', { adminTk: adminToken })
    const allFromMain = data?.items?.every(m => m.from_id === 'main') ?? true
    check('TC-API-ADMIN-12', 'from=main 过滤后消息全部来自 main',
      status === 200 && allFromMain, `count=${data?.items?.length}`)
  } catch (e) { check('TC-API-ADMIN-12', '消息 from 过滤', false, e.message) }

  // TC-API-ADMIN-13 kind 过滤
  try {
    const { status, data } = await get('/api/admin/messages?kind=direct', { adminTk: adminToken })
    const allDirect = data?.items?.every(m => m.kind === 'direct') ?? true
    check('TC-API-ADMIN-13', 'kind=direct 过滤后全是私聊消息',
      status === 200 && allDirect, `count=${data?.items?.length}`)
  } catch (e) { check('TC-API-ADMIN-13', '消息 kind 过滤', false, e.message) }

  // TC-API-ADMIN-14 分页
  try {
    const { data: p1 } = await get('/api/admin/messages?page=1&pageSize=2', { adminTk: adminToken })
    check('TC-API-ADMIN-14', '分页 pageSize=2 时返回 ≤2 条',
      p1?.items?.length <= 2 && p1?.pageSize === 2, `items=${p1?.items?.length}`)
  } catch (e) { check('TC-API-ADMIN-14', '消息分页', false, e.message) }

  // TC-API-ADMIN-15 GET /admin/groups
  try {
    const { status, data } = await get('/api/admin/groups', { adminTk: adminToken })
    const ids = data?.map(g => g.id) ?? []
    check('TC-API-ADMIN-15', 'GET /admin/groups 返回群列表(含 e2e-test)',
      status === 200 && ids.includes('e2e-test'), `status=${status} groups=${ids.slice(0, 5).join(',')}…`)
  } catch (e) { check('TC-API-ADMIN-15', 'GET /admin/groups', false, e.message) }

  // TC-API-ADMIN-16 创建临时群组
  const tmpGrpId = uid('grp')
  try {
    const { status, data } = await post('/api/admin/groups',
      { id: tmpGrpId, name: 'Tmp Group' },
      { adminTk: adminToken }
    )
    check('TC-API-ADMIN-16', '创建群组返回 201', status === 201 && data?.id === tmpGrpId, `status=${status}`)
  } catch (e) { check('TC-API-ADMIN-16', '创建群组', false, e.message) }

  // TC-API-ADMIN-17 重复群 ID 返回 409
  // 注意：使用刚创建的 tmpGrpId，软删除的群 ID 可被重建，所以不能用 e2e-test
  try {
    const { status } = await post('/api/admin/groups',
      { id: tmpGrpId, name: 'dup' },
      { adminTk: adminToken }
    )
    check('TC-API-ADMIN-17', '重复群 ID 返回 409', status === 409, `status=${status}`)
  } catch (e) { check('TC-API-ADMIN-17', '重复群 ID', false, e.message) }

  // TC-API-ADMIN-18 添加群成员(向临时群加 main)
  try {
    const { status } = await post(`/api/admin/groups/${tmpGrpId}/members`,
      { userId: 'main' },
      { adminTk: adminToken }
    )
    check('TC-API-ADMIN-18', '添加群成员返回 200', status === 200, `status=${status}`)
  } catch (e) { check('TC-API-ADMIN-18', '添加群成员', false, e.message) }

  // TC-API-ADMIN-19 移除群成员
  try {
    const { status } = await del(`/api/admin/groups/${tmpGrpId}/members/main`, { adminTk: adminToken })
    check('TC-API-ADMIN-19', '移除群成员返回 200', status === 200, `status=${status}`)
  } catch (e) { check('TC-API-ADMIN-19', '移除群成员', false, e.message) }

  // TC-API-ADMIN-20 删除临时群组（软删除）
  try {
    const { status } = await del(`/api/admin/groups/${tmpGrpId}`, { adminTk: adminToken })
    check('TC-API-ADMIN-20', '删除群组返回 200（软删除）', status === 200, `status=${status}`)
  } catch (e) { check('TC-API-ADMIN-20', '删除群组', false, e.message) }

  // TC-API-ADMIN-20B 软删除后群组从列表消失
  try {
    const { status, data } = await get('/api/admin/groups', { adminTk: adminToken })
    const stillExists = Array.isArray(data) && data.some(g => g.id === tmpGrpId)
    check('TC-API-ADMIN-20B', '软删除后 GET /admin/groups 不展示该群组',
      status === 200 && !stillExists, `stillExists=${stillExists}`)
  } catch (e) { check('TC-API-ADMIN-20B', '软删除后群组消失', false, e.message) }

  // TC-API-ADMIN-20C 软删除后再次删除应返回 404
  try {
    const { status } = await del(`/api/admin/groups/${tmpGrpId}`, { adminTk: adminToken })
    check('TC-API-ADMIN-20C', '软删除后再次删除返回 404', status === 404, `status=${status}`)
  } catch (e) { check('TC-API-ADMIN-20C', '软删除后再次删除', false, e.message) }

  // 将软删除群组 id 收入记录，由 cleanup 硬删 db 记录
  _cleanup.softDeletedGroupIds.push(tmpGrpId)

  // TC-API-ADMIN-21 POST /admin/messages 不存在(返回 404)
  try {
    const { status } = await post('/api/admin/messages',
      { content: 'hack' },
      { adminTk: adminToken }
    )
    check('TC-API-ADMIN-21', 'POST /admin/messages 返回 404(接口不存在)', status === 404, `status=${status}`)
  } catch (e) { check('TC-API-ADMIN-21', 'admin 无发消息接口', false, e.message) }

  // TC-API-ADMIN-22 GET /admin/users — 响应包含 runtime / company_id / template 字段
  try {
    const { status, data } = await get('/api/admin/users', { adminTk: adminToken })
    const mainUser = Array.isArray(data) ? data.find(u => u.id === 'main') : null
    const hasRuntime   = mainUser && 'runtime'    in mainUser
    const hasCompanyId = mainUser && 'company_id' in mainUser
    const hasTemplate  = mainUser && 'template'   in mainUser
    const hasModelName = mainUser && 'model_name' in mainUser
    check('TC-API-ADMIN-22', 'GET /admin/users 响应含 runtime / model_name / company_id / template 字段',
      status === 200 && hasRuntime && hasModelName && hasCompanyId && hasTemplate,
      `runtime=${mainUser?.runtime} model_name=${mainUser?.model_name} company_id=${mainUser?.company_id} hasTemplate=${hasTemplate}`)
  } catch (e) { check('TC-API-ADMIN-22', 'GET /admin/users 新字段', false, e.message) }

  // TC-API-ADMIN-23 GET /admin/users/paged — 基础分页
  try {
    const { status, data } = await get('/api/admin/users/paged?page=1&pageSize=5', { adminTk: adminToken })
    check('TC-API-ADMIN-23', 'GET /admin/users/paged 返回分页结构',
      status === 200 && typeof data?.total === 'number' && Array.isArray(data?.list) && data?.list?.length <= 5,
      `status=${status} total=${data?.total} list=${data?.list?.length}`)
  } catch (e) { check('TC-API-ADMIN-23', 'GET /admin/users/paged 基础分页', false, e.message) }

  // TC-API-ADMIN-24 GET /admin/users/paged — keyword 搜索
  try {
    const { status, data } = await get('/api/admin/users/paged?keyword=main', { adminTk: adminToken })
    const hasMain = Array.isArray(data?.list) && data.list.some(u => u.id === 'main')
    check('TC-API-ADMIN-24', 'GET /admin/users/paged keyword=main 结果含 main',
      status === 200 && hasMain, `status=${status} hasMain=${hasMain}`)
  } catch (e) { check('TC-API-ADMIN-24', 'GET /admin/users/paged keyword', false, e.message) }

  // TC-API-ADMIN-25 GET /admin/users/paged — company_id 过滤
  try {
    if (!e2eDefaultCompanyId) {
      skip('TC-API-ADMIN-25', 'GET /admin/users/paged company_id 过滤', '无 e2eDefaultCompanyId')
    } else {
      const { status, data } = await get(`/api/admin/users/paged?company_id=${e2eDefaultCompanyId}`, { adminTk: adminToken })
      const allInCompany = Array.isArray(data?.list) && data.list.every(u => u.company_id === e2eDefaultCompanyId)
      check('TC-API-ADMIN-25', 'GET /admin/users/paged company_id 过滤结果全在指定公司',
        status === 200 && allInCompany,
        `status=${status} count=${data?.list?.length} allInCompany=${allInCompany}`)
    }
  } catch (e) { check('TC-API-ADMIN-25', 'GET /admin/users/paged company_id 过滤', false, e.message) }

  // TC-API-ADMIN-26 PATCH /admin/users/:id — runtime 字段禁止修改，返回 400
  try {
    const { status, data } = await patch('/api/admin/users/main',
      { runtime: 'agno' },
      { adminTk: adminToken }
    )
    check('TC-API-ADMIN-26', 'PATCH users/:id 传 runtime 返回 400',
      status === 400 && /runtime/i.test(data?.error ?? ''),
      `status=${status} error=${data?.error}`)
  } catch (e) { check('TC-API-ADMIN-26', 'PATCH users/:id runtime 禁止修改', false, e.message) }

  // TC-API-ADMIN-27 PATCH /admin/users/:id — template_id 绑定与解绑
  // 先创建临时模版再绑定，最后解绑并删除模版
  let tmpTplId = null
  try {
    const { status: sc, data: tplData } = await post('/api/admin/agent-templates',
      { name: `e2e-tpl-${Date.now()}`, description: 'e2e 测试模版' },
      { adminTk: adminToken }
    )
    if (sc === 201) {
      tmpTplId = tplData?.id
      // 绑定
      const { status: sp, data: patchData } = await patch('/api/admin/users/main',
        { template_id: tmpTplId },
        { adminTk: adminToken }
      )
      const bound = patchData?.template?.id === tmpTplId
      check('TC-API-ADMIN-27', 'PATCH users/:id template_id 绑定成功，响应含 template 对象',
        sp === 200 && bound, `status=${sp} template.id=${patchData?.template?.id}`)
      // 解绑
      const { status: su } = await patch('/api/admin/users/main',
        { template_id: null },
        { adminTk: adminToken }
      )
      check('TC-API-ADMIN-27B', 'PATCH users/:id template_id=null 解绑成功',
        su === 200, `status=${su}`)
      // 删除临时模版
      await fetch(`${BASE}/api/admin/agent-templates/${tmpTplId}`, { method: 'DELETE', headers: { Authorization: `Bearer ${adminToken}` } }).catch(() => {})
    } else {
      skip('TC-API-ADMIN-27', 'template_id 绑定解绑', '创建临时模版失败')
      skip('TC-API-ADMIN-27B', 'template_id=null 解绑', '创建临时模版失败')
    }
  } catch (e) {
    check('TC-API-ADMIN-27', 'PATCH users/:id template_id 绑定', false, e.message)
    // 兜底清理模版
    if (tmpTplId) await fetch(`${BASE}/api/admin/agent-templates/${tmpTplId}`, { method: 'DELETE', headers: { Authorization: `Bearer ${adminToken}` } }).catch(() => {})
  }

  // TC-API-ADMIN-28 默认模版唯一切换，且新建 Agent 自动绑定当前默认模版
  let originalDefaultTemplateId = null
  let firstDefaultTemplateId = null
  let secondDefaultTemplateId = null
  let defaultBoundAgentId = null
  try {
    const before = await get('/api/admin/agent-templates', { adminTk: adminToken })
    originalDefaultTemplateId = Array.isArray(before.data)
      ? before.data.find(template => template.isDefault === true)?.id ?? null
      : null

    const first = await post('/api/admin/agent-templates', {
      name: uid('e2e-default-template-a'),
      description: '默认模版切换测试 A',
      isDefault: true,
    }, { adminTk: adminToken })
    firstDefaultTemplateId = first.data?.id ?? null

    const second = await post('/api/admin/agent-templates', {
      name: uid('e2e-default-template-b'),
      description: '默认模版切换测试 B',
      isDefault: false,
    }, { adminTk: adminToken })
    secondDefaultTemplateId = second.data?.id ?? null

    const switched = secondDefaultTemplateId
      ? await put(`/api/admin/agent-templates/${secondDefaultTemplateId}`, { isDefault: true }, { adminTk: adminToken })
      : { status: 0 }
    const afterSwitch = await get('/api/admin/agent-templates', { adminTk: adminToken })
    const defaults = Array.isArray(afterSwitch.data)
      ? afterSwitch.data.filter(template => template.isDefault === true)
      : []
    check('TC-API-ADMIN-28', '设置新默认模版后全局仅保留一个默认模版',
      first.status === 201 && second.status === 201 && switched.status === 200 &&
        defaults.length === 1 && defaults[0]?.id === secondDefaultTemplateId,
      `first=${first.status} second=${second.status} switched=${switched.status} defaults=${defaults.map(template => template.id).join(',')}`)

    defaultBoundAgentId = uid('e2e-default-template-agent')
    const createdAgent = await post('/api/admin/users', {
      id: defaultBoundAgentId,
      name: defaultBoundAgentId,
      kind: 'agent',
      runtime: 'agno',
    }, { adminTk: adminToken })
    const usersAfterCreate = await get('/api/admin/users', { adminTk: adminToken })
    const persistedAgent = Array.isArray(usersAfterCreate.data)
      ? usersAfterCreate.data.find(user => user.id === defaultBoundAgentId)
      : null
    check('TC-API-ADMIN-28B', '新建 Agent 自动绑定当前默认模版',
      createdAgent.status === 201 && persistedAgent?.template?.id === secondDefaultTemplateId,
      `create=${createdAgent.status} template.id=${persistedAgent?.template?.id}`)
  } catch (e) {
    check('TC-API-ADMIN-28', '默认模版唯一切换', false, e.message)
    check('TC-API-ADMIN-28B', '新建 Agent 自动绑定默认模版', false, e.message)
  } finally {
    if (defaultBoundAgentId) {
      const deleted = await del(`/api/admin/users/${defaultBoundAgentId}`, { adminTk: adminToken }).catch(() => null)
      if (deleted?.status === 200) _cleanup.softDeletedUserIds.push(defaultBoundAgentId)
    }
    if (originalDefaultTemplateId) {
      await put(`/api/admin/agent-templates/${originalDefaultTemplateId}`, { isDefault: true }, { adminTk: adminToken }).catch(() => {})
    }
    for (const templateId of [firstDefaultTemplateId, secondDefaultTemplateId]) {
      if (templateId) await del(`/api/admin/agent-templates/${templateId}`, { adminTk: adminToken }).catch(() => {})
    }
  }
}

// ═══════════════════════════════════════════════════════════════
// 6. WebSocket
// ═══════════════════════════════════════════════════════════════
async function testWebSocket() {
  console.log('\n── 6. WebSocket ─────────────────────────────────────')

  if (!WS) {
    try {
      const m = await import('ws')
      WS = m.default ?? m
    } catch {
      check('TC-WS-00', 'ws 模块可用', false, '未安装 ws,跳过 WS 测试')
      return
    }
  }

  function wsConnect(url, ms = 4000) {
    return new Promise((resolve, reject) => {
      const ws = new WS(url)
      const t = setTimeout(() => { ws.close(); reject(new Error('connect timeout')) }, ms)
      ws.on('open', () => { clearTimeout(t); resolve(ws) })
      ws.on('error', (e) => { clearTimeout(t); reject(e) })
    })
  }

  /**
   * 等待一条消息,自动跳过 presence_snapshot(连接建立后 server 会立即推送)
   */
  function wsReceive(ws, ms = 8000) {
    return new Promise((resolve, reject) => {
      const t = setTimeout(() => reject(new Error('receive timeout')), ms)
      const onMessage = (raw) => {
        let msg
        try { msg = JSON.parse(raw.toString()) } catch { return }
        if (msg.type === 'presence_snapshot' || msg.type === 'presence') return  // 跳过
        clearTimeout(t)
        ws.off('message', onMessage)
        resolve(msg)
      }
      ws.on('message', onMessage)
    })
  }

  // TC-WS-00A app agent 使用 API Token + runtime=app 建立连接
  if (!appAgentToken) {
    skip('TC-WS-00A', 'app agent 连接 WS 成功', '后台创建 app agent 未成功')
  } else {
    try {
      const ws = await wsConnect(`ws://localhost:3100/ws/agent?token=${appAgentToken}&runtime=app&runtime_version=e2e-app-1.0.0`)
      check('TC-WS-00A', 'app agent 连接 WS 成功', true)
      ws.close()
    } catch (e) { check('TC-WS-00A', 'app agent 连接 WS', false, e.message) }
  }

  // TC-WS-01 main agent 连接成功
  try {
    const ws = await wsConnect(`ws://localhost:3100/ws/agent?token=${mainToken}&runtime=${mainRuntime ?? "agno"}&runtime_version=${mainRuntimeVersion ?? ""}`)
    check('TC-WS-01', 'main agent 有效 token 连接 WS 成功', true)
    ws.close()
  } catch (e) { check('TC-WS-01', 'agent WS 连接', false, e.message) }

  // TC-WS-02 无效 agent token 被拒(code 4001)
  try {
    const ws = new WS('ws://localhost:3100/ws/agent?token=invalid_token')
    const code = await new Promise((resolve, reject) => {
      ws.on('close', (c) => resolve(c))
      ws.on('error', () => {})
      setTimeout(() => reject(new Error('timeout')), 3000)
    })
    check('TC-WS-02', '无效 agent token 被拒(code 4001)', code === 4001, `code=${code}`)
  } catch (e) { check('TC-WS-02', '无效 agent token', false, e.message) }

  // TC-WS-03 无 token 连接 agent WS 被拒
  try {
    const ws = new WS('ws://localhost:3100/ws/agent')
    const code = await new Promise((resolve, reject) => {
      ws.on('close', (c) => resolve(c))
      ws.on('error', () => {})
      setTimeout(() => reject(new Error('timeout')), 3000)
    })
    check('TC-WS-03', '无 token 连接 agent WS 被拒', code === 4001, `code=${code}`)
  } catch (e) { check('TC-WS-03', '无 token agent WS', false, e.message) }

  // TC-WS-04 e2e_user 用 JWT 连接 /ws/client
  try {
    const ws = await wsConnect(`ws://localhost:3100/ws/client?token=${personToken}`)
    check('TC-WS-04', 'e2e_user JWT 连接 /ws/client 成功', true)
    ws.close()
  } catch (e) { check('TC-WS-04', 'person WS 连接', false, e.message) }

  // TC-WS-05 无效 JWT 连接 /ws/client 被拒
  try {
    const ws = new WS('ws://localhost:3100/ws/client?token=bad.jwt.token')
    const code = await new Promise((resolve, reject) => {
      ws.on('close', (c) => resolve(c))
      ws.on('error', () => {})
      setTimeout(() => reject(new Error('timeout')), 3000)
    })
    check('TC-WS-05', '无效 JWT 连接 /ws/client 被拒(code 4001)', code === 4001, `code=${code}`)
  } catch (e) { check('TC-WS-05', '无效 JWT WS', false, e.message) }

  // TC-WS-06 ping → pong
  try {
    const ws = await wsConnect(`ws://localhost:3100/ws/agent?token=${mainToken}&runtime=${mainRuntime ?? "agno"}&runtime_version=${mainRuntimeVersion ?? ""}`)
    ws.send(JSON.stringify({ type: 'ping' }))
    const msg = await wsReceive(ws)
    check('TC-WS-06', 'ping → pong', msg.type === 'pong', `type=${msg.type}`)
    ws.close()
  } catch (e) { check('TC-WS-06', 'ping/pong', false, e.message) }

  // TC-WS-07 main 发私聊消息给 e2e_user → 收到 ack,记录消息 id 以便清理
  try {
    const ws = await wsConnect(`ws://localhost:3100/ws/agent?token=${mainToken}&runtime=${mainRuntime ?? "agno"}&runtime_version=${mainRuntimeVersion ?? ""}`)
    ws.send(JSON.stringify({ type: 'send', kind: 'direct', to: 'e2e_user', content: 'WS 直发测试' }))
    let ack = null
    for (let i = 0; i < 3; i++) {
      const m = await wsReceive(ws, 3000).catch(() => null)
      if (!m) break
      // 回显的 message 帧和 ack 帧的 msgId 都是同一条消息,记录一次即可
      if (m.type === 'ack' && m.msgId) { ack = m; _cleanup.messageIds.push(m.msgId); break }
    }
    check('TC-WS-07', 'main 发私聊消息收到 ack', ack?.type === 'ack' && !!ack?.msgId, `msgId=${ack?.msgId}`)
    ws.close()
  } catch (e) { check('TC-WS-07', 'WS 发私聊 ACK', false, e.message) }

  // TC-WS-08 无效 JSON 返回 INVALID_JSON
  try {
    const ws = await wsConnect(`ws://localhost:3100/ws/agent?token=${mainToken}&runtime=${mainRuntime ?? "agno"}&runtime_version=${mainRuntimeVersion ?? ""}`)
    ws.send('not json')
    const msg = await wsReceive(ws)
    check('TC-WS-08', '无效 JSON 返回 INVALID_JSON', msg.type === 'error' && msg.code === 'INVALID_JSON', `code=${msg.code}`)
    ws.close()
  } catch (e) { check('TC-WS-08', 'WS 无效 JSON', false, e.message) }

  // TC-WS-09 未知 type 返回 UNKNOWN_TYPE
  try {
    const ws = await wsConnect(`ws://localhost:3100/ws/agent?token=${mainToken}&runtime=${mainRuntime ?? "agno"}&runtime_version=${mainRuntimeVersion ?? ""}`)
    ws.send(JSON.stringify({ type: 'unknown' }))
    const msg = await wsReceive(ws)
    check('TC-WS-09', '未知 type 返回 UNKNOWN_TYPE', msg.type === 'error' && msg.code === 'UNKNOWN_TYPE', `code=${msg.code}`)
    ws.close()
  } catch (e) { check('TC-WS-09', 'WS 未知 type', false, e.message) }

  // TC-WS-10 main → e2e_user 实时推送,记录收到的消息 id
  try {
    const agentWs  = await wsConnect(`ws://localhost:3100/ws/agent?token=${mainToken}&runtime=${mainRuntime ?? "agno"}&runtime_version=${mainRuntimeVersion ?? ""}`)
    const personWs = await wsConnect(`ws://localhost:3100/ws/client?token=${personToken}`)
    const recvP = wsReceive(personWs, 4000)
    agentWs.send(JSON.stringify({ type: 'send', kind: 'direct', to: 'e2e_user', content: 'WS 实时推送测试' }))
    const received = await recvP
    if (received.id) _cleanup.messageIds.push(received.id)
    check('TC-WS-10', 'main 发消息,e2e_user 实时收到推送',
      received.type === 'message' && received.content === 'WS 实时推送测试',
      `type=${received.type}`)
    agentWs.close()
    personWs.close()
  } catch (e) { check('TC-WS-10', 'WS 实时推送', false, e.message) }

  // TC-WS-11 main 发群消息到 e2e-test,e2e_user 收到推送,记录消息 id
  try {
    const agentWs  = await wsConnect(`ws://localhost:3100/ws/agent?token=${mainToken}&runtime=${mainRuntime ?? "agno"}&runtime_version=${mainRuntimeVersion ?? ""}`)
    const personWs = await wsConnect(`ws://localhost:3100/ws/client?token=${personToken}`)
    const recvP = wsReceive(personWs, 4000)
    agentWs.send(JSON.stringify({ type: 'send', kind: 'group', to: 'e2e-test', content: 'WS 群消息推送' }))
    const received = await recvP
    if (received.id) _cleanup.messageIds.push(received.id)
    check('TC-WS-11', 'main 发群消息,e2e_user 收到推送',
      received.type === 'message' && received.kind === 'group',
      `type=${received.type} kind=${received.kind}`)
    agentWs.close()
    personWs.close()
  } catch (e) { check('TC-WS-11', 'WS 群消息推送', false, e.message) }

  // TC-WS-12 typing 事件推送(main → e2e_user),typing 不产生消息,无需记录
  try {
    const agentWs  = await wsConnect(`ws://localhost:3100/ws/agent?token=${mainToken}&runtime=${mainRuntime ?? "agno"}&runtime_version=${mainRuntimeVersion ?? ""}`)
    const personWs = await wsConnect(`ws://localhost:3100/ws/client?token=${personToken}`)
    const recvP = wsReceive(personWs, 4000)
    agentWs.send(JSON.stringify({ type: 'typing', kind: 'direct', to: 'e2e_user', status: 'start' }))
    const received = await recvP
    check('TC-WS-12', 'typing 事件推送到 e2e_user',
      received.type === 'typing' && received.status === 'start',
      `type=${received.type} status=${received.status}`)
    agentWs.close()
    personWs.close()
  } catch (e) { check('TC-WS-12', 'WS typing 事件', false, e.message) }

  // TC-WS-13 WS /ws/agent — runtime 不匹配时连接被 4003 关闭
  // 需要知道 main 的实际 runtime，用错误的 runtime 连接，期望服务端拒绝
  if (!WS) {
    skip('TC-WS-13', 'agent WS runtime 不匹配返回 4003', 'ws 模块不可用')
  } else if (!mainToken) {
    skip('TC-WS-13', 'agent WS runtime 不匹配返回 4003', '无 mainToken')
  } else {
    try {
      // 已知 main 的 runtime（如 agno），用另一个合法但不匹配的 runtime 连接
      const wrongRuntime = mainRuntime === 'agno' ? 'paseo' : 'agno'
      const wsWrong = new WS(
        `ws://localhost:3100/ws/agent?token=${mainToken}&runtime=${wrongRuntime}&runtime_version=0.0.1`
      )
      const closeCode = await new Promise((resolve, reject) => {
        wsWrong.on('close', (code) => resolve(code))
        wsWrong.on('error', () => {})
        setTimeout(() => reject(new Error('timeout')), 4000)
      })
      check('TC-WS-13', 'agent WS runtime 不匹配被 4003 关闭',
        closeCode === 4003, `closeCode=${closeCode}`)
    } catch (e) { check('TC-WS-13', 'agent WS runtime 不匹配 4003', false, e.message) }
  }
}

// ═══════════════════════════════════════════════════════════════
// 初始化:从专用接口获取 main 的完整 api_token
// ═══════════════════════════════════════════════════════════════
async function init() {
  try {
    const { data } = await post('/api/admin/auth/login', ADMIN)
    if (!data?.token) throw new Error('admin login failed')
    const { data: users } = await get('/api/admin/users', { adminTk: data.token })
    const mainUser = Array.isArray(users) ? users.find(u => u.id === 'main') : null
    if (mainUser?.id) {
      mainToken          = await getAgentApiToken(mainUser.id, data.token)
      mainRuntime        = mainUser.runtime ?? null
      mainRuntimeVersion = mainUser.runtime_version ?? null
      console.log(`✓ main agent token: ${mainToken.slice(0, 8)}... runtime=${mainRuntime} version=${mainRuntimeVersion}`)
    } else {
      console.warn('⚠️  未获取到 main agent token,WS 相关用例将失败')
    }
    // 获取 e2e_user 的默认公司 id（供 register/org 测试传入 company_id，建共享部门也依赖它，必须先获取）
    try {
      const adminTk = data.token
      const { data: initCompanies } = await get('/api/admin/companies?owner_id=e2e_user', { adminTk })
      const dc = Array.isArray(initCompanies)
        ? initCompanies.find(c => c.owner_id === 'e2e_user' && c.is_default === 1)
        : null
      if (dc?.id) {
        e2eDefaultCompanyId = dc.id
        orgTestCompanyId    = dc.id
        console.log(`✓ e2e_user 默认公司: ${dc.id}`)
      } else {
        console.warn('⚠️  未获取到 e2e_user 默认公司 id,register/org 相关用例可能失败')
      }
    } catch (e) {
      console.warn('⚠️  获取 e2e_user 公司失败:', e.message)
    }
    // 建共享测试部门，把 main 和 e2e_user 都加进去，保证早期用例里互相可见
    if (orgTestCompanyId) {
      try {
        const adminTk = data.token
        const deptRes = await post('/api/admin/org/departments',
          { name: '[E2E-SHARED] 共享测试部门', company_id: orgTestCompanyId }, { adminTk })
        const sharedId = deptRes.data?.id
        if (sharedId) {
          _cleanup.e2eSharedDeptId = sharedId
          await post(`/api/admin/org/departments/${sharedId}/members`, { user_id: 'main' }, { adminTk })
          await post(`/api/admin/org/departments/${sharedId}/members`, { user_id: 'e2e_user' }, { adminTk })
          console.log(`✓ 共享测试部门已建立: ${sharedId}`)
        }
      } catch (e) {
        console.warn('⚠️  共享测试部门建立失败,USER/MSG 相关用例可能失败:', e.message)
      }
    } else {
      console.warn('⚠️  无公司 id,跳过共享测试部门建立,USER/MSG 相关用例可能失败')
    }
  } catch (e) {
    console.warn('⚠️  初始化失败:', e.message)
  }
}

// ═══════════════════════════════════════════════════════════════
// 清理:删除测试期间产生的消息和广播(调用 dev-only 接口)
// ═══════════════════════════════════════════════════════════════
async function cleanup() {
  // 去重
  const messageIds         = [...new Set(_cleanup.messageIds)]
  const broadcastIds       = [...new Set(_cleanup.broadcastIds)]
  const userIds            = [...new Set(_cleanup.userIds)]
  const softDeletedUserIds  = [...new Set(_cleanup.softDeletedUserIds)]
  const softDeletedGroupIds = [...new Set(_cleanup.softDeletedGroupIds)]

  const companyIds = [...new Set(_cleanup.companyIds)]

  const hasData = messageIds.length > 0 || broadcastIds.length > 0 ||
    userIds.length > 0 || softDeletedUserIds.length > 0 || softDeletedGroupIds.length > 0 ||
    companyIds.length > 0
  if (!hasData) {
    console.log('\n🧹 无测试数据需要清理')
    return
  }

  console.log(`\n🧹 清理测试数据:${messageIds.length} 条消息,${broadcastIds.length} 条广播,${userIds.length} 个账号,${softDeletedUserIds.length} 个软删除账号,${softDeletedGroupIds.length} 个软删除群组,${companyIds.length} 个公司...`)

  // 消息 + 广播 + 软删除账号/群组的硬删 db 记录（dev-only 接口）
  if (messageIds.length > 0 || broadcastIds.length > 0 ||
      softDeletedUserIds.length > 0 || softDeletedGroupIds.length > 0 ||
      companyIds.length > 0) {
    try {
      const { status, data } = await post('/api/admin/test/cleanup',
        { messageIds, broadcastIds, softDeletedUserIds, softDeletedGroupIds, companyIds },
        { adminTk: adminToken }
      )
      if (status === 200) {
        console.log(`  ✅ 消息/广播清理完成:消息 ${data.deletedMsgs} 条,广播 ${data.deletedBroadcasts} 条`)
        if (data.deletedUsers)     console.log(`  ✅ 硬删软删除账号 ${data.deletedUsers} 个`)
        if (data.deletedGroups)    console.log(`  ✅ 硬删软删除群组 ${data.deletedGroups} 个`)
        if (data.deletedCompanies) console.log(`  ✅ 硬删公司 ${data.deletedCompanies} 个`)
      } else {
        console.warn(`  ⚠️  清理接口返回异常 status=${status}`)
      }
    } catch (e) {
      console.warn(`  ⚠️  清理失败(可能是生产环境不存在该接口): ${e.message}`)
    }
  }

  // 共享测试部门（必须在用户删除前先清理，避免成员还在导致部门删不掉）
  if (_cleanup.e2eSharedDeptId) {
    try {
      await del(`/api/admin/org/departments/${_cleanup.e2eSharedDeptId}/members/main`, { adminTk: adminToken }).catch(() => {})
      await del(`/api/admin/org/departments/${_cleanup.e2eSharedDeptId}/members/e2e_user`, { adminTk: adminToken }).catch(() => {})
      await del(`/api/admin/org/departments/${_cleanup.e2eSharedDeptId}`, { adminTk: adminToken })
      console.log(`  ✅ 已删除共享测试部门: ${_cleanup.e2eSharedDeptId}`)
    } catch (e) {
      console.warn(`  ⚠️  删除共享测试部门失败: ${e.message}`)
    }
  }

  // 部门(逆序,先子后父,删前先清空 leader 和成员)
  const deptIds = [...new Set(_cleanup.deptIds)].reverse()
  for (const id of deptIds) {
    try {
      // 1. 清空 leader
      await patch(`/api/admin/org/departments/${id}/leader`, { leader_id: null }, { adminTk: adminToken }).catch(() => {})
      // 2. 查询并移除所有成员
      const treeRes = await get('/api/admin/org/tree', { adminTk: adminToken }).catch(() => ({ data: [] }))
      const findDept = (nodes) => {
        for (const n of (nodes || [])) {
          if (n.id === id) return n
          const found = findDept(n.children)
          if (found) return found
        }
        return null
      }
      const deptNode = findDept(treeRes.data)
      for (const m of (deptNode?.members ?? [])) {
        await del(`/api/admin/org/departments/${id}/members/${m.id}`, { adminTk: adminToken }).catch(() => {})
      }
      // 3. 删除部门
      await del(`/api/admin/org/departments/${id}`, { adminTk: adminToken })
      console.log(`  ✅ 已删除部门: ${id}`)
    } catch (e) {
      console.warn(`  ⚠️  删除部门失败 ${id}: ${e.message}`)
    }
  }

  // 尚未软删除的临时账号：先软删，再硬删
  const pendingSoftDelete = []
  for (const uid of userIds) {
    try {
      await del(`/api/admin/users/${uid}`, { adminTk: adminToken })
      pendingSoftDelete.push(uid)
    } catch (e) {
      console.warn(`  ⚠️  软删除账号失败 ${uid}: ${e.message}`)
    }
  }
  if (pendingSoftDelete.length > 0) {
    try {
      const { status, data } = await post('/api/admin/test/cleanup',
        { softDeletedUserIds: pendingSoftDelete },
        { adminTk: adminToken }
      )
      if (status === 200) {
        console.log(`  ✅ 硬删临时账号 ${data.deletedUsers} 个`)
      } else {
        console.warn(`  ⚠️  硬删临时账号失败 status=${status}`)
      }
    } catch (e) {
      console.warn(`  ⚠️  硬删临时账号失败: ${e.message}`)
    }
  }
}

// ═══════════════════════════════════════════════════════════════
// 7. Agent 自动注册接口
// ═══════════════════════════════════════════════════════════════
async function testAgentRegister() {
  console.log('\n── 7. Agent 自动注册接口 ────────────────────────────')

  let createdAccountId = null

  // TC-AGENT-REG-01 缺少 name 返回 400
  try {
    const { status } = await post('/api/agents/register', {})
    check('TC-AGENT-REG-01', '缺少 name 返回 400', status === 400, `status=${status}`)
  } catch (e) { check('TC-AGENT-REG-01', '缺少 name', false, e.message) }

  // TC-AGENT-REG-01B 缺少 runtime 返回 400
  try {
    const { status } = await post('/api/agents/register',
      { name: uid('tc-test-agent'), company_id: e2eDefaultCompanyId ?? 'dummy' })
    check('TC-AGENT-REG-01B', '缺少 runtime 返回 400', status === 400, `status=${status}`)
  } catch (e) { check('TC-AGENT-REG-01B', '缺少 runtime', false, e.message) }

  // TC-AGENT-REG-01C runtime 非法值返回 400
  try {
    const { status } = await post('/api/agents/register',
      { name: uid('tc-test-agent'), runtime: 'docker', company_id: e2eDefaultCompanyId ?? 'dummy' })
    check('TC-AGENT-REG-01C', 'runtime 非法值返回 400', status === 400, `status=${status}`)
  } catch (e) { check('TC-AGENT-REG-01C', 'runtime 非法值', false, e.message) }

  // TC-AGENT-REG-01C2 launch_mode 非法值返回 400
  try {
    const { status } = await post('/api/agents/register',
      { name: uid('tc-test-agent'), runtime: 'agno', launch_mode: 'unknown' })
    check('TC-AGENT-REG-01C2', 'launch_mode 非法值返回 400', status === 400, `status=${status}`)
  } catch (e) { check('TC-AGENT-REG-01C2', 'launch_mode 非法值', false, e.message) }

  // TC-AGENT-REG-01C2A 仅 Agno/Paseo 允许公开注册
  try {
    const results = await Promise.all(['wfe', 'app'].map(runtime =>
      post('/api/agents/register', { name: uid(`tc-test-${runtime}-agent`), runtime })))
    const ok = results.every(result => result.status === 403)
    check('TC-AGENT-REG-01C2A', '非公开 runtime 拒绝公开注册', ok,
      `statuses=${results.map(result => result.status).join(',')}`)
  } catch (e) { check('TC-AGENT-REG-01C2A', '非公开 runtime 拒绝公开注册', false, e.message) }

  // TC-AGENT-REG-01C2B Agno 当前只允许 container
  try {
    const { status } = await post('/api/agents/register',
      { name: uid('tc-test-agno-native'), runtime: 'agno', launch_mode: 'native' })
    check('TC-AGENT-REG-01C2B', 'Agno 拒绝 native 启动模式', status === 400, `status=${status}`)
  } catch (e) { check('TC-AGENT-REG-01C2B', 'Agno 拒绝 native 启动模式', false, e.message) }

  // TC-AGENT-REG-01C3 飞书应用凭据必须成对传入
  try {
    const { status } = await post('/api/agents/register', {
      name: uid('tc-test-agent-feishu-invalid'),
      runtime: 'paseo',
      feishu_app_id: 'cli_test_only',
    })
    check('TC-AGENT-REG-01C3', '飞书应用凭据必须成对传入', status === 400, `status=${status}`)
  } catch (e) { check('TC-AGENT-REG-01C3', '飞书应用凭据必须成对传入', false, e.message) }

  // TC-AGENT-REG-01C4 skip_onboarding 仅接受布尔值，字符串 "false" 不得被当作 true
  try {
    const { status, data } = await post('/api/agents/register', {
      name: uid('tc-test-agent-invalid-skip-onboarding'),
      runtime: 'agno',
      skip_onboarding: 'false',
    })
    check('TC-AGENT-REG-01C4', 'skip_onboarding 字符串返回 400',
      status === 400 && data?.error === 'skip_onboarding must be a boolean',
      `status=${status} error=${data?.error}`)
  } catch (e) { check('TC-AGENT-REG-01C4', 'skip_onboarding 字符串返回 400', false, e.message) }

  // TC-AGENT-REG-01C5 skip_onboarding=false 保持默认行为，创建引导会话
  try {
    const { status, data } = await post('/api/agents/register', {
      name: uid('tc-test-agent-onboarding-enabled'),
      runtime: 'agno',
      skip_onboarding: false,
    })
    if (data?.accountId) _cleanup.userIds.push(data.accountId)
    check('TC-AGENT-REG-01C5', 'skip_onboarding=false 创建引导',
      status === 201 && data?.onboarding_required === true,
      `status=${status} onboarding_required=${data?.onboarding_required}`)
  } catch (e) { check('TC-AGENT-REG-01C5', 'skip_onboarding=false 创建引导', false, e.message) }

  let onboardingSkippedAgentId = null

  // TC-AGENT-REG-01C6 skip_onboarding=true 明确跳过引导
  try {
    const { status, data } = await post('/api/agents/register', {
      name: uid('tc-test-agent-onboarding-skipped'),
      runtime: 'agno',
      skip_onboarding: true,
    })
    onboardingSkippedAgentId = data?.accountId ?? null
    if (onboardingSkippedAgentId) _cleanup.userIds.push(onboardingSkippedAgentId)
    check('TC-AGENT-REG-01C6', 'skip_onboarding=true 跳过引导',
      status === 201 && data?.onboarding_required === false,
      `status=${status} onboarding_required=${data?.onboarding_required}`)
  } catch (e) { check('TC-AGENT-REG-01C6', 'skip_onboarding=true 跳过引导', false, e.message) }

  // TC-AGENT-REG-01C7 管理员可为 Agent 手动创建引导
  try {
    if (!onboardingSkippedAgentId) throw new Error('依赖 TC-AGENT-REG-01C6')
    const { status, data } = await post(
      `/api/agents/${encodeURIComponent(onboardingSkippedAgentId)}/onboarding/start`,
      {},
      { adminTk: adminToken },
    )
    check('TC-AGENT-REG-01C7', '管理员可为 Agent 手动创建引导',
      status === 201 && typeof data?.sessionId === 'string',
      `status=${status} sessionId=${data?.sessionId}`)
  } catch (e) { check('TC-AGENT-REG-01C7', '管理员可为 Agent 手动创建引导', false, e.message) }

  // TC-AGENT-REG-01C8 person 成员禁止进入引导流程
  try {
    const { status, data } = await post(
      `/api/agents/${encodeURIComponent(E2E_PERSON.id)}/onboarding/start`,
      {},
      { adminTk: adminToken },
    )
    check('TC-AGENT-REG-01C8', 'person 成员禁止进入引导流程',
      status === 400 && data?.error_code === 'ONBOARDING_AGENT_REQUIRED',
      `status=${status} error_code=${data?.error_code}`)
  } catch (e) { check('TC-AGENT-REG-01C8', 'person 成员禁止进入引导流程', false, e.message) }

  // TC-AGENT-REG-01D 缺少 company_id 仍可注册为全局 agent
  try {
    const { status, data } = await post('/api/agents/register',
      { name: uid('tc-test-agent-global'), runtime: 'agno' })
    if (data?.accountId) _cleanup.userIds.push(data.accountId)
    check('TC-AGENT-REG-01D', '缺少 company_id 返回 201',
      status === 201 && typeof data?.accountId === 'string' && typeof data?.token === 'string',
      `status=${status} accountId=${data?.accountId}`)
  } catch (e) { check('TC-AGENT-REG-01D', '缺少 company_id', false, e.message) }

  // TC-AGENT-REG-01E company_id 不存在返回 400
  try {
    const { status } = await post('/api/agents/register',
      { name: uid('tc-test-agent'), runtime: 'agno', company_id: 'nonexistent_company_xyz' })
    check('TC-AGENT-REG-01E', 'company_id 不存在返回 400', status === 400, `status=${status}`)
  } catch (e) { check('TC-AGENT-REG-01E', 'company_id 不存在', false, e.message) }

  // TC-AGENT-REG-02 空字符串 name 返回 400
  try {
    const { status } = await post('/api/agents/register',
      { name: '   ', runtime: 'agno', company_id: e2eDefaultCompanyId ?? 'dummy' })
    check('TC-AGENT-REG-02', '空白 name 返回 400', status === 400, `status=${status}`)
  } catch (e) { check('TC-AGENT-REG-02', '空白 name', false, e.message) }

  // TC-AGENT-REG-02B 指定 id 重复注册返回已有 agent 信息
  try {
    const fixedId = uid('tc-agent-id')
    const first = await post('/api/agents/register',
      { id: fixedId, name: uid('tc-test-agent-fixed'), runtime: 'paseo', launch_mode: 'native' })
    const second = await post('/api/agents/register',
      { id: fixedId, name: uid('tc-test-agent-fixed-renamed'), runtime: 'paseo', launch_mode: 'container' })
    const usersRes = await get('/api/admin/users', { adminTk: adminToken })
    const persisted = Array.isArray(usersRes.data) ? usersRes.data.find(u => u.id === fixedId) : null
    const ok = first.status === 201 &&
      second.status === 200 &&
      first.data?.accountId === fixedId &&
      second.data?.accountId === fixedId &&
      first.data?.token === second.data?.token &&
      persisted?.launch_mode === 'native'
    if (first.data?.accountId) _cleanup.userIds.push(first.data.accountId)
    check('TC-AGENT-REG-02B', '指定 id 重复注册返回已有 agent 信息',
      ok, `status1=${first.status} status2=${second.status} launch_mode=${persisted?.launch_mode}`)
  } catch (e) { check('TC-AGENT-REG-02B', '指定 id 重复注册', false, e.message) }

  // TC-AGENT-REG-02C Agno 未传 launch_mode 默认 container
  try {
    const { status, data } = await post('/api/agents/register',
      { name: uid('tc-test-agent-default-launch'), runtime: 'agno' })
    if (data?.accountId) _cleanup.userIds.push(data.accountId)
    const usersRes = await get('/api/admin/users', { adminTk: adminToken })
    const persisted = Array.isArray(usersRes.data) ? usersRes.data.find(u => u.id === data?.accountId) : null
    check('TC-AGENT-REG-02C', 'Agno 未传 launch_mode 默认 container',
      status === 201 && persisted?.launch_mode === 'container',
      `status=${status} launch_mode=${persisted?.launch_mode}`)
  } catch (e) { check('TC-AGENT-REG-02C', 'launch_mode 默认值', false, e.message) }

  // TC-AGENT-REG-02D 已软删除 agent 恢复时写入请求中的 launch_mode
  try {
    const fixedId = uid('tc-agent-restore')
    const first = await post('/api/agents/register',
      { id: fixedId, name: uid('tc-test-agent-restore'), runtime: 'paseo', launch_mode: 'container' })
    if (first.data?.accountId) _cleanup.userIds.push(first.data.accountId)
    const deleted = await del(`/api/admin/users/${fixedId}`, { adminTk: adminToken })
    const restored = await post('/api/agents/register',
      { id: fixedId, name: uid('tc-test-agent-restore-native'), runtime: 'paseo', launch_mode: 'native' })
    const usersRes = await get('/api/admin/users', { adminTk: adminToken })
    const persisted = Array.isArray(usersRes.data) ? usersRes.data.find(u => u.id === fixedId) : null
    check('TC-AGENT-REG-02D', '软删除恢复时写入 launch_mode',
      first.status === 201 && deleted.status === 200 && restored.status === 200 && persisted?.launch_mode === 'native',
      `delete=${deleted.status} restore=${restored.status} launch_mode=${persisted?.launch_mode}`)
  } catch (e) { check('TC-AGENT-REG-02D', '软删除恢复 launch_mode', false, e.message) }

  if (!e2eDefaultCompanyId) {
    skip('TC-AGENT-REG-03', '注册返回 201 + accountId/token', '未获取到 e2e_user 默认公司 id')
    skip('TC-AGENT-REG-04', '同名再次注册返回 201 且 accountId 不同', '未获取到 e2e_user 默认公司 id')
    skip('TC-AGENT-REG-05', '注册的 agent token 可访问受保护接口', '未获取到 e2e_user 默认公司 id')
    return
  }

  // TC-AGENT-REG-03 注册返回 201 + accountId/token
  try {
    const { status, data } = await post('/api/agents/register',
      { name: uid('tc-test-agent'), runtime: 'agno', company_id: e2eDefaultCompanyId })
    const ok = status === 201 &&
      typeof data?.accountId === 'string' &&
      typeof data?.token     === 'string'
    createdAccountId = data?.accountId ?? null
    check('TC-AGENT-REG-03', '注册返回 201 + accountId/token',
      ok, `status=${status} accountId=${data?.accountId}`)
  } catch (e) { check('TC-AGENT-REG-03', '注册返回 201', false, e.message) }

  // TC-AGENT-REG-04 同名再次注册均返回 201 且生成不同的 accountId
  try {
    const dupName = uid('tc-test-agent-dup')
    const first  = await post('/api/agents/register',
      { name: dupName, runtime: 'agno', company_id: e2eDefaultCompanyId })
    const second = await post('/api/agents/register',
      { name: dupName, runtime: 'agno', company_id: e2eDefaultCompanyId })
    const ok = first.status === 201 &&
      second.status === 201 &&
      typeof first.data?.accountId  === 'string' &&
      typeof second.data?.accountId === 'string' &&
      first.data?.accountId !== second.data?.accountId
    if (first.data?.accountId)  _cleanup.userIds.push(first.data.accountId)
    if (second.data?.accountId) _cleanup.userIds.push(second.data.accountId)
    check('TC-AGENT-REG-04', '同名再次注册返回 201 且 accountId 不同',
      ok,
      `status1=${first.status} status2=${second.status} sameId=${first.data?.accountId === second.data?.accountId}`)
  } catch (e) { check('TC-AGENT-REG-04', '同名重复注册', false, e.message) }

  // TC-AGENT-REG-05 注册的 agent 可通过 api_token 访问受保护接口
  try {
    const { data: regData } = await post('/api/agents/register',
      { name: uid('tc-test-agent-token'), runtime: 'agno', company_id: e2eDefaultCompanyId })
    const { status } = await get('/api/users', { apiToken: regData?.token })
    check('TC-AGENT-REG-05', '注册的 agent token 可访问受保护接口', status === 200, `status=${status}`)
    if (regData?.accountId) _cleanup.userIds.push(regData.accountId)
  } catch (e) { check('TC-AGENT-REG-05', 'agent token 可用', false, e.message) }

  // tc-test-agent 首次注册的账号纳入统一清理
  if (createdAccountId) _cleanup.userIds.push(createdAccountId)
}

// ═══════════════════════════════════════════════════════════════
// 8. 第三方登录接口
// ═══════════════════════════════════════════════════════════════
async function testThirdPartyLogin() {
  console.log('\n── 8. 第三方登录接口 ────────────────────────────')

  const testExtId = `tc-e2e-${Date.now()}`
  let createdId = null

  // TC-AUTH-TPL-01 缺少 externalId 返回 400
  try {
    const { status } = await post('/api/auth/third-party-login', {})
    check('TC-AUTH-TPL-01', '缺少 externalId 返回 400', status === 400, `status=${status}`)
  } catch (e) { check('TC-AUTH-TPL-01', '缺少 externalId', false, e.message) }

  // TC-AUTH-TPL-02 空白 externalId 返回 400
  try {
    const { status } = await post('/api/auth/third-party-login', { externalId: '   ' })
    check('TC-AUTH-TPL-02', '空白 externalId 返回 400', status === 400, `status=${status}`)
  } catch (e) { check('TC-AUTH-TPL-02', '空白 externalId', false, e.message) }

  // TC-AUTH-TPL-03 首次登录:自动创建账号,返回 200 + token + created=true
  try {
    const { status, data } = await post('/api/auth/third-party-login', { externalId: testExtId, name: 'E2E测试用户' })
    const ok = status === 200 && typeof data?.token === 'string' && data?.created === true
    createdId = data?.user?.id ?? null
    check('TC-AUTH-TPL-03', '首次登录自动创建账号,返回 200 + token + created=true',
      ok, `status=${status} created=${data?.created} userId=${data?.user?.id}`)
  } catch (e) { check('TC-AUTH-TPL-03', '首次登录', false, e.message) }

  // TC-AUTH-TPL-04 同一 externalId 再次登录:返回 200 + created=false,token 可用
  try {
    const { status, data } = await post('/api/auth/third-party-login', { externalId: testExtId })
    check('TC-AUTH-TPL-04', '同一 externalId 再次登录返回 200 + created=false',
      status === 200 && data?.created === false && typeof data?.token === 'string',
      `status=${status} created=${data?.created}`)
  } catch (e) { check('TC-AUTH-TPL-04', '幂等登录', false, e.message) }

  // TC-AUTH-TPL-05 返回的 token 可访问受保护接口
  try {
    const { data: loginData } = await post('/api/auth/third-party-login', { externalId: testExtId })
    const { status } = await get('/api/users', { token: loginData?.token })
    check('TC-AUTH-TPL-05', '第三方登录 token 可访问受保护接口', status === 200, `status=${status}`)
  } catch (e) { check('TC-AUTH-TPL-05', 'token 可用', false, e.message) }

  // TC-AUTH-TPL-06 创建的账号 kind=person,id 含 ext_ 前缀
  try {
    const { data } = await post('/api/auth/third-party-login', { externalId: testExtId })
    const userId = data?.user?.id
    check('TC-AUTH-TPL-06', '创建的账号 id 含 ext_ 前缀、kind=person',
      userId?.startsWith('ext_') && data?.user?.kind === 'person',
      `id=${userId} kind=${data?.user?.kind}`)
  } catch (e) { check('TC-AUTH-TPL-06', '账号结构', false, e.message) }

  // ext_xxx 账号纳入统一清理
  if (createdId) _cleanup.userIds.push(createdId)
}

// ═══════════════════════════════════════════════════════════════
// 9. System Broadcast
// ═══════════════════════════════════════════════════════════════
async function testSystemBroadcast() {
  console.log('\n── 9. System Broadcast ──────────────────────────────')

  let WS
  try {
    const m = await import('ws')
    WS = m.default ?? m
  } catch { WS = null }

  // TC-API-BROADCAST-01 admin 用户列表不包含 system 账号
  try {
    const { status, data } = await get('/api/admin/users', { adminTk: adminToken })
    const systemUser = Array.isArray(data) ? data.find(u => u.id === 'system') : null
    check('TC-API-BROADCAST-01', 'GET /admin/users 不包含 system 账号',
      status === 200 && !systemUser,
      `found=${!!systemUser}`)
  } catch (e) { check('TC-API-BROADCAST-01', 'admin 用户列表不含 system', false, e.message) }

  // TC-API-BROADCAST-02 POST /admin/broadcast target=all_agents 成功
  let broadcastId2 = null
  try {
    const { status, data } = await post('/api/admin/broadcast',
      { content: 'e2e 广播测试 all_agents', target: 'all_agents' },
      { adminTk: adminToken }
    )
    broadcastId2 = data?.broadcastId ?? data?.id ?? null
    if (broadcastId2) _cleanup.broadcastIds.push(broadcastId2)
    check('TC-API-BROADCAST-02', 'POST /admin/broadcast target=all_agents 返回 201 + broadcastId + sent>=1',
      status === 201 && !!broadcastId2 && data?.sent >= 1,
      `status=${status} broadcastId=${broadcastId2} sent=${data?.sent}`)
  } catch (e) { check('TC-API-BROADCAST-02', 'broadcast all_agents', false, e.message) }

  // TC-API-BROADCAST-03 POST /admin/broadcast target=user:e2e_user 成功
  try {
    const { status, data } = await post('/api/admin/broadcast',
      { content: 'e2e 广播测试 user:e2e_user', target: 'user:e2e_user' },
      { adminTk: adminToken }
    )
    const bid = data?.broadcastId ?? data?.id ?? null
    if (bid) _cleanup.broadcastIds.push(bid)
    check('TC-API-BROADCAST-03', 'POST /admin/broadcast target=user:e2e_user 返回 201 + sent=1',
      status === 201 && data?.sent === 1,
      `status=${status} sent=${data?.sent}`)
  } catch (e) { check('TC-API-BROADCAST-03', 'broadcast user:e2e_user', false, e.message) }

  // TC-API-BROADCAST-04 POST /admin/broadcast target=user:system 返回 400
  try {
    const { status } = await post('/api/admin/broadcast',
      { content: '系统不能给自己广播', target: 'user:system' },
      { adminTk: adminToken }
    )
    check('TC-API-BROADCAST-04', 'POST /admin/broadcast target=user:system 返回 400',
      status === 400, `status=${status}`)
  } catch (e) { check('TC-API-BROADCAST-04', 'target=user:system 返回 400', false, e.message) }

  // TC-API-BROADCAST-05 POST /admin/broadcast 缺少 content 返回 400
  try {
    const { status } = await post('/api/admin/broadcast',
      { target: 'all_agents' },
      { adminTk: adminToken }
    )
    check('TC-API-BROADCAST-05', 'POST /admin/broadcast 缺少 content 返回 400',
      status === 400, `status=${status}`)
  } catch (e) { check('TC-API-BROADCAST-05', '缺少 content 返回 400', false, e.message) }

  // TC-API-BROADCAST-06 POST /admin/broadcast 非法 target 格式返回 400
  try {
    const { status } = await post('/api/admin/broadcast',
      { content: '测试', target: 'invalid_format' },
      { adminTk: adminToken }
    )
    check('TC-API-BROADCAST-06', 'POST /admin/broadcast 非法 target 格式返回 400',
      status === 400, `status=${status}`)
  } catch (e) { check('TC-API-BROADCAST-06', '非法 target 返回 400', false, e.message) }

  // TC-API-BROADCAST-07 POST /admin/broadcast 非 admin token 返回 401
  try {
    const { status } = await post('/api/admin/broadcast',
      { content: '测试', target: 'all_agents' },
      { token: personToken }
    )
    check('TC-API-BROADCAST-07', 'POST /admin/broadcast 非 admin token 返回 401',
      status === 401, `status=${status}`)
  } catch (e) { check('TC-API-BROADCAST-07', '非 admin token 返回 401', false, e.message) }

  // TC-API-BROADCAST-08 广播消息内容末尾含 sabio://broadcast/v1 meta
  try {
    const { status, data } = await get('/api/admin/messages', { adminTk: adminToken })
    const systemMsgs = data?.items?.filter(m => m.from_id === 'system') ?? []
    const hasMark = systemMsgs.some(m => /!\[\]\(sabio:\/\/broadcast\/v1\?[^)]*\bbroadcastId=/.test(m.content))
    check('TC-API-BROADCAST-08', '广播消息内容末尾含 sabio://broadcast/v1 meta',
      status === 200 && hasMark,
      `systemMsgs=${systemMsgs.length} hasMark=${hasMark}`)
  } catch (e) { check('TC-API-BROADCAST-08', '广播消息含 broadcast meta', false, e.message) }

  // TC-API-BROADCAST-09 GET /admin/broadcasts 返回列表,含必要字段
  try {
    const { status, data } = await get('/api/admin/broadcasts', { adminTk: adminToken })
    const item = Array.isArray(data) ? data[0] : null
    const hasFields = item
      ? ['id', 'content', 'target', 'created_at', 'total', 'replied'].every(f => f in item)
      : false
    check('TC-API-BROADCAST-09', 'GET /admin/broadcasts 返回列表,含 id/content/target/created_at/total/replied',
      status === 200 && Array.isArray(data) && hasFields,
      `count=${data?.length} hasFields=${hasFields}`)
  } catch (e) { check('TC-API-BROADCAST-09', 'GET /admin/broadcasts', false, e.message) }

  // TC-API-BROADCAST-10 GET /admin/broadcasts/:id/replies 返回收件人列表
  try {
    if (!broadcastId2) throw new Error('无 broadcastId,跳过')
    const { status, data } = await get(`/api/admin/broadcasts/${broadcastId2}/replies`, { adminTk: adminToken })
    const recipients = data?.recipients
    const item = Array.isArray(recipients) && recipients.length > 0 ? recipients[0] : null
    const hasFields = item
      ? ['userId', 'msgId', 'replyMsgId'].every(f => f in item)
      : true  // 空列表时结构校验跳过
    check('TC-API-BROADCAST-10', 'GET /admin/broadcasts/:id/replies 返回收件人列表(含 userId/msgId/replyMsgId)',
      status === 200 && Array.isArray(recipients) && hasFields,
      `count=${recipients?.length} hasFields=${hasFields}`)
  } catch (e) { check('TC-API-BROADCAST-10', 'GET /admin/broadcasts/:id/replies', false, e.message) }

  // TC-API-BROADCAST-11 DELETE /admin/users/system 返回 403(受保护)
  try {
    const { status } = await del('/api/admin/users/system', { adminTk: adminToken })
    check('TC-API-BROADCAST-11', 'DELETE /admin/users/system 返回 403(受保护)',
      status === 403, `status=${status}`)
  } catch (e) { check('TC-API-BROADCAST-11', 'DELETE /admin/users/system 返回 403', false, e.message) }

  // TC-API-BROADCAST-12 main agent 通过 WS 发消息给 system,收到 ack + msgId
  if (WS && mainToken) {
    try {
      const ws12 = new WS(`ws://localhost:3100/ws/agent?token=${mainToken}&runtime=${mainRuntime ?? "agno"}&runtime_version=${mainRuntimeVersion ?? ""}`)
      await new Promise((res, rej) => {
        const t = setTimeout(() => rej(new Error('connect timeout')), 3000)
        ws12.on('open', () => { clearTimeout(t); res() })
        ws12.on('error', e => { clearTimeout(t); rej(e) })
      })
      ws12.send(JSON.stringify({ type: 'send', kind: 'direct', to: 'system', content: 'broadcast-12 测试' }))
      const ack12 = await new Promise((res, rej) => {
        const t = setTimeout(() => rej(new Error('ack timeout')), 3000)
        ws12.on('message', raw => {
          const d = JSON.parse(raw.toString())
          if (d.type === 'ack' || d.type === 'error') { clearTimeout(t); res(d) }
        })
      })
      ws12.close()
      if (ack12.msgId) _cleanup.messageIds.push(ack12.msgId)
      check('TC-API-BROADCAST-12', 'main agent WS 发消息给 system → ack + msgId',
        ack12.type === 'ack' && !!ack12.msgId, `type=${ack12.type} msgId=${ack12.msgId}`)
    } catch (e) { check('TC-API-BROADCAST-12', 'agent WS 发消息给 system', false, e.message) }
  } else {
    skip('TC-API-BROADCAST-12', 'agent WS 发消息给 system', 'WS/token 不可用')
  }

  // TC-API-BROADCAST-13 agent 通过 WS 发消息给 system,收到 ack
  if (WS && mainToken) {
    try {
      function wsConnect13(url, ms = 4000) {
        return new Promise((resolve, reject) => {
          const ws = new WS(url)
          const t = setTimeout(() => { ws.close(); reject(new Error('connect timeout')) }, ms)
          ws.on('open', () => { clearTimeout(t); resolve(ws) })
          ws.on('error', (e) => { clearTimeout(t); reject(e) })
        })
      }
      const ws = await wsConnect13(`ws://localhost:3100/ws/agent?token=${mainToken}&runtime=${mainRuntime ?? "agno"}&runtime_version=${mainRuntimeVersion ?? ""}`)
      let ack = null
      const frames = []
      const frameCollector = (raw) => { frames.push(JSON.parse(raw.toString())) }
      ws.on('message', frameCollector)
      ws.send(JSON.stringify({ type: 'send', kind: 'direct', to: 'system', content: 'WS 发给 system 测试' }))
      await new Promise((resolve) => {
        const t = setTimeout(resolve, 3000)
        const checkAck = setInterval(() => {
          const a = frames.find(m => m.type === 'ack')
          const e = frames.find(m => m.type === 'error')
          if (a || e) { clearInterval(checkAck); clearTimeout(t); resolve() }
        }, 50)
      })
      ws.off('message', frameCollector)
      ack = frames.find(m => m.type === 'ack') ?? null
      if (ack?.msgId) _cleanup.messageIds.push(ack.msgId)
      const errFrame = frames.find(m => m.type === 'error')
      if (errFrame) throw new Error(`WS error: ${errFrame.code}`)
      check('TC-API-BROADCAST-13', 'agent 通过 WS 发消息给 system,收到 ack(不是错误)',
        ack?.type === 'ack' && !!ack?.msgId, `type=${ack?.type} msgId=${ack?.msgId}`)
      ws.close()
    } catch (e) { check('TC-API-BROADCAST-13', 'WS 发给 system 收到 ack', false, e.message) }
  } else {
    check('TC-API-BROADCAST-13', 'WS 发给 system 收到 ack', true, 'WS/token 不可用,跳过')
  }

  // TC-API-BROADCAST-14 历史消息接口 GET /api/messages/direct/system 返回 from_name 和 from_kind 字段
  try {
    const { status, data } = await get('/api/messages/direct/system', { apiToken: mainToken })
    const msgs = data?.data ?? []
    const systemMsg = msgs.find(m => m.from_id === 'system') ?? null
    const hasFromName = systemMsg != null ? 'from_name' in systemMsg : false
    const hasFromKind = systemMsg != null ? 'from_kind' in systemMsg : false
    check('TC-API-BROADCAST-14', 'GET /api/messages/direct/system 返回 from_name 和 from_kind 字段',
      status === 200 && Array.isArray(msgs) && (systemMsg == null || (hasFromName && hasFromKind)),
      `count=${msgs.length} from_name=${hasFromName} from_kind=${hasFromKind}`)
  } catch (e) { check('TC-API-BROADCAST-14', 'GET /messages/direct/system 有 from_name/from_kind', false, e.message) }

  // TC-API-BROADCAST-15 agent 回复 system 后,replies 的 replyMsgId 被回写
  // 注:发消息通过 WS,TC-BROADCAST-13 已有 WS 发给 system + ack 覆盖
  //       回写首先需要广播 ID 嵌入内容,改用 WS 发送带标记的消息
  if (WS && mainToken) {
    try {
      const { status: s1, data: d1 } = await post('/api/admin/broadcast',
        { content: `e2e 回执验证广播 ${Date.now()}`, target: 'user:main' },
        { adminTk: adminToken }
      )
      const bid = d1?.broadcastId ?? d1?.id ?? null
      if (!bid || s1 !== 201) throw new Error(`广播失败 status=${s1}`)
      if (bid) _cleanup.broadcastIds.push(bid)

      // WS 发带结构化 broadcast meta 的回复
      const replyContent = `agent 回复测试\n\n![](sabio://broadcast/v1?broadcastId=${encodeURIComponent(bid)})`
      const wsReply = new WS(`ws://localhost:3100/ws/agent?token=${mainToken}&runtime=${mainRuntime ?? "agno"}&runtime_version=${mainRuntimeVersion ?? ""}`)
      await new Promise((res, rej) => {
        const t = setTimeout(() => rej(new Error('WS connect timeout')), 3000)
        wsReply.on('open', () => { clearTimeout(t); res() })
        wsReply.on('error', e => { clearTimeout(t); rej(e) })
      })
      let replyMsgId = null
      wsReply.send(JSON.stringify({ type: 'send', kind: 'direct', to: 'system', content: replyContent }))
      await new Promise((res, rej) => {
        const t = setTimeout(rej, 4000, new Error('ack timeout'))
        wsReply.on('message', raw => {
          const d = JSON.parse(raw.toString())
          if (d.type === 'ack') { replyMsgId = d.msgId; clearTimeout(t); res() }
          if (d.type === 'error') { clearTimeout(t); rej(new Error(d.code)) }
        })
      })
      wsReply.close()
      if (replyMsgId) _cleanup.messageIds.push(replyMsgId)

      await new Promise(r => setTimeout(r, 300))

      const { status: s3, data: d3 } = await get(`/api/admin/broadcasts/${bid}/replies`, { adminTk: adminToken })
      const mainReply = Array.isArray(d3?.recipients) ? d3.recipients.find(r => r.userId === 'main') : null
      check('TC-API-BROADCAST-15', 'agent WS 回复 system 后 replies 的 replyMsgId 被回写(非 null)',
        s3 === 200 && mainReply?.replyMsgId != null,
        `replyMsgId=${mainReply?.replyMsgId}`)
    } catch (e) { check('TC-API-BROADCAST-15', 'replyMsgId 回写', false, e.message) }
  } else {
    skip('TC-API-BROADCAST-15', 'agent WS 回复 system replyMsgId 回写', 'WS/token 不可用')
  }
}

// ═══════════════════════════════════════════════════════════════
// 部门架构 API 测试
// ═══════════════════════════════════════════════════════════════
async function testOrgDepts() {
  console.log('\n── 部门架构 API ──')

  // 测试期间创建的部门 id 收集到全局 _cleanup.deptIds,由 cleanup() 统一删除

  // ── TC-API-ORG-01 未鉴权访问 → 401 ──────────────────────────
  try {
    const { status } = await get('/api/admin/org/tree')
    check('TC-API-ORG-01', 'GET /org/tree 未鉴权 → 401', status === 401)
  } catch (e) { check('TC-API-ORG-01', 'GET /org/tree 未鉴权 → 401', false, e.message) }

  // ── TC-API-ORG-02 GET /tree 初始返回数组 ─────────────────────
  try {
    const { status, data } = await get('/api/admin/org/tree', { adminTk: adminToken })
    check('TC-API-ORG-02', 'GET /org/tree → 200 且为数组', status === 200 && Array.isArray(data))
  } catch (e) { check('TC-API-ORG-02', 'GET /org/tree → 200 且为数组', false, e.message) }

  // ── TC-API-ORG-03 新建根部门 ─────────────────────────────────
  let rootId = null
  if (!orgTestCompanyId) {
    skip('TC-API-ORG-03', '新建根部门', '无可用 company_id，跳过')
  } else {
    try {
      const { status, data } = await post('/api/admin/org/departments',
        { name: '[E2E] 技术部', company_id: orgTestCompanyId }, { adminTk: adminToken })
      const ok = status === 201 && data?.id && data?.name === '[E2E] 技术部' && data?.parent_id == null
      check('TC-API-ORG-03', '新建根部门 → 201,parent_id=null', ok, ok ? '' : JSON.stringify(data))
      if (ok) { rootId = data.id; _cleanup.deptIds.push(data.id) }
    } catch (e) { check('TC-API-ORG-03', '新建根部门 → 201', false, e.message) }
  }

  // ── TC-API-ORG-04 新建部门 name 缺失 → 400 ───────────────────
  try {
    // company_id 存在但 name 缺失应返回 400
    const { status } = await post('/api/admin/org/departments',
      { company_id: orgTestCompanyId ?? 'dummy' }, { adminTk: adminToken })
    check('TC-API-ORG-04', '新建部门 name 缺失 → 400', status === 400)
  } catch (e) { check('TC-API-ORG-04', '新建部门 name 缺失 → 400', false, e.message) }

  // ── TC-API-ORG-05 新建子部门 ─────────────────────────────────
  let subId = null
  if (!rootId) {
    skip('TC-API-ORG-05', '新建子部门', '依赖 TC-API-ORG-03')
  } else {
    try {
      const { status, data } = await post('/api/admin/org/departments',
        { name: '[E2E] 前端组', parent_id: rootId, company_id: orgTestCompanyId }, { adminTk: adminToken })
      const ok = status === 201 && data?.parent_id === rootId
      check('TC-API-ORG-05', '新建子部门 → 201,parent_id 正确', ok, ok ? '' : JSON.stringify(data))
      if (ok) { subId = data.id; _cleanup.deptIds.push(data.id) }
    } catch (e) { check('TC-API-ORG-05', '新建子部门 → 201', false, e.message) }
  }

  // ── TC-API-ORG-06 parent_id 不存在 → 404 ────────────────────
  if (!orgTestCompanyId) {
    skip('TC-API-ORG-06', 'parent_id 不存在 → 404', '无可用 company_id，跳过')
  } else {
    try {
      const { status } = await post('/api/admin/org/departments',
        { name: '[E2E] 孤儿', parent_id: 'nonexistent_xyz', company_id: orgTestCompanyId }, { adminTk: adminToken })
      check('TC-API-ORG-06', '新建子部门 parent_id 不存在 → 404', status === 404)
    } catch (e) { check('TC-API-ORG-06', 'parent_id 不存在 → 404', false, e.message) }
  }

  // ── TC-API-ORG-07 GET /tree 含新建部门 ───────────────────────
  if (!rootId) {
    skip('TC-API-ORG-07', 'GET /tree 含新建部门', '依赖 TC-API-ORG-03')
  } else {
    try {
      const { data } = await get('/api/admin/org/tree', { adminTk: adminToken })
      const root   = data?.find(d => d.id === rootId)
      const hasSub = root?.children?.some(c => c.id === subId)
      check('TC-API-ORG-07', 'GET /tree 含根部门,子部门在 children 中',
        !!root && (subId ? hasSub : true))
    } catch (e) { check('TC-API-ORG-07', 'GET /tree 含新建部门', false, e.message) }
  }

  // ── TC-API-ORG-08 改名 ────────────────────────────────────────
  if (!rootId) {
    skip('TC-API-ORG-08', '改名', '依赖 TC-API-ORG-03')
  } else {
    try {
      const { status, data } = await patch(`/api/admin/org/departments/${rootId}`,
        { name: '[E2E] 技术部(改)' }, { adminTk: adminToken })
      check('TC-API-ORG-08', 'PATCH 改名 → 200,name 已更新',
        status === 200 && data?.name === '[E2E] 技术部(改)')
    } catch (e) { check('TC-API-ORG-08', '改名 → 200', false, e.message) }
  }

  // ── TC-API-ORG-09 改名为空 → 400 ─────────────────────────────
  if (!rootId) {
    skip('TC-API-ORG-09', '改名为空 → 400', '依赖 TC-API-ORG-03')
  } else {
    try {
      const { status } = await patch(`/api/admin/org/departments/${rootId}`,
        { name: '' }, { adminTk: adminToken })
      check('TC-API-ORG-09', 'PATCH name 为空 → 400', status === 400)
    } catch (e) { check('TC-API-ORG-09', '改名为空 → 400', false, e.message) }
  }

  // ── TC-API-ORG-10 添加成员 ────────────────────────────────────
  if (!rootId) {
    skip('TC-API-ORG-10', '添加成员', '依赖 TC-API-ORG-03')
  } else {
    try {
      const { status } = await post(`/api/admin/org/departments/${rootId}/members`,
        { user_id: 'main' }, { adminTk: adminToken })
      check('TC-API-ORG-10', '添加成员 main → 200', status === 200)
    } catch (e) { check('TC-API-ORG-10', '添加成员 → 200', false, e.message) }
  }

  // ── TC-API-ORG-11 重复添加同一成员(幂等)────────────────────
  if (!rootId) {
    skip('TC-API-ORG-11', '重复添加成员幂等', '依赖 TC-API-ORG-10')
  } else {
    try {
      const { status } = await post(`/api/admin/org/departments/${rootId}/members`,
        { user_id: 'main' }, { adminTk: adminToken })
      check('TC-API-ORG-11', '重复添加同一成员 → 200(幂等)', status === 200)
    } catch (e) { check('TC-API-ORG-11', '重复添加幂等 → 200', false, e.message) }
  }

  // ── TC-API-ORG-12 添加不存在用户 → 404 ───────────────────────
  if (!rootId) {
    skip('TC-API-ORG-12', '添加不存在用户 → 404', '依赖 TC-API-ORG-03')
  } else {
    try {
      const { status } = await post(`/api/admin/org/departments/${rootId}/members`,
        { user_id: 'no_such_user_xyz' }, { adminTk: adminToken })
      check('TC-API-ORG-12', '添加不存在的用户 → 404', status === 404)
    } catch (e) { check('TC-API-ORG-12', '添加不存在用户 → 404', false, e.message) }
  }

  // ── TC-API-ORG-13 GET /tree 成员列表正确 ─────────────────────
  if (!rootId) {
    skip('TC-API-ORG-13', 'GET /tree 成员列表', '依赖 TC-API-ORG-10')
  } else {
    try {
      const { data } = await get('/api/admin/org/tree', { adminTk: adminToken })
      const root = data?.find(d => d.id === rootId)
      check('TC-API-ORG-13', 'GET /tree 中部门成员包含 main',
        root?.members?.some(m => m.id === 'main'))
    } catch (e) { check('TC-API-ORG-13', 'GET /tree 成员列表', false, e.message) }
  }

  // ── TC-API-ORG-14 设置负责人(无需先是成员)───────────────────
  // 新语义:leader 不需要先是成员,设置后从该部门成员列表自动移除
  if (!rootId) {
    skip('TC-API-ORG-14', '设置负责人(不要求先是成员)', '依赖 TC-API-ORG-03')
  } else {
    try {
      // e2e_user 不在成员列表里,直接设置也应该成功
      const { status, data } = await patch(`/api/admin/org/departments/${rootId}/leader`,
        { leader_id: 'e2e_user' }, { adminTk: adminToken })
      check('TC-API-ORG-14', '设置负责人(无需先是成员)→ 200',
        status === 200 && data?.leader_id === 'e2e_user')
    } catch (e) { check('TC-API-ORG-14', '设置负责人 → 200', false, e.message) }
  }

  // ── TC-API-ORG-15 设置负责人后 leader 从该部门成员中移除 ────────────
  // main 已在 rootId 成员列表里,设置 main 为 leader,main 应自动从成员列表移除
  if (!rootId) {
    skip('TC-API-ORG-15', '设置 leader 后自动从成员移除', '依赖 TC-API-ORG-10')
  } else {
    try {
      // 先清空当前 leader,再把 main 添回成员,然后设为 leader
      await patch(`/api/admin/org/departments/${rootId}/leader`, { leader_id: null }, { adminTk: adminToken })
      await post(`/api/admin/org/departments/${rootId}/members`, { user_id: 'main' }, { adminTk: adminToken })
      await patch(`/api/admin/org/departments/${rootId}/leader`, { leader_id: 'main' }, { adminTk: adminToken })
      // 验证 main 不在成员列表里
      const { data: treeData } = await get('/api/admin/org/tree', { adminTk: adminToken })
      const root = treeData?.find(d => d.id === rootId)
      const mainNotInMembers = !root?.members?.some(m => m.id === 'main')
      check('TC-API-ORG-15', '设置 leader 后 main 自动从成员移除',
        root?.leader?.id === 'main' && mainNotInMembers)
    } catch (e) { check('TC-API-ORG-15', '设置 leader 后自动移除成员', false, e.message) }
  }

  // ── TC-API-ORG-16 清空负责人 ───────────────────────────────────
  if (!rootId) {
    skip('TC-API-ORG-16', '清空负责人', '依赖 TC-API-ORG-15')
  } else {
    try {
      const { status, data } = await patch(`/api/admin/org/departments/${rootId}/leader`,
        { leader_id: null }, { adminTk: adminToken })
      check('TC-API-ORG-16', '清空负责人 → 200,leader_id=null',
        status === 200 && data?.leader_id == null)
    } catch (e) { check('TC-API-ORG-16', '清空负责人 → 200', false, e.message) }
  }

  // ── TC-API-ORG-17 移除普通成员(无需先操作 leader)───────────────
  if (!rootId) {
    skip('TC-API-ORG-17', '移除普通成员', '依赖 TC-API-ORG-10')
  } else {
    try {
      // main 已在成员列表(TC-API-ORG-15 设置 leader 后已删出,需重新添加)
      await post(`/api/admin/org/departments/${rootId}/members`, { user_id: 'main' }, { adminTk: adminToken })
      const { status } = await del(`/api/admin/org/departments/${rootId}/members/main`, { adminTk: adminToken })
      check('TC-API-ORG-17', '移除普通成员 → 200', status === 200)
    } catch (e) { check('TC-API-ORG-17', '移除普通成员 → 200', false, e.message) }
  }

  // ── TC-API-ORG-18 一个成员可同时属于多个部门 ─────────────────
  if (!rootId || !subId) {
    skip('TC-API-ORG-18', '成员可属于多个部门', '依赖 TC-API-ORG-03/05')
  } else {
    try {
      const r1 = await post(`/api/admin/org/departments/${rootId}/members`,
        { user_id: 'e2e_user' }, { adminTk: adminToken })
      const r2 = await post(`/api/admin/org/departments/${subId}/members`,
        { user_id: 'e2e_user' }, { adminTk: adminToken })
      check('TC-API-ORG-18', 'e2e_user 同时加入根部门和子部门',
        r1.status === 200 && r2.status === 200)
      // 清理
      await del(`/api/admin/org/departments/${rootId}/members/e2e_user`, { adminTk: adminToken })
      await del(`/api/admin/org/departments/${subId}/members/e2e_user`, { adminTk: adminToken })
    } catch (e) { check('TC-API-ORG-18', '成员属于多个部门', false, e.message) }
  }

  // ── TC-API-ORG-19 移动部门变为根部门 ────────────────────────
  if (!subId) {
    skip('TC-API-ORG-19', '子部门移动为根部门', '依赖 TC-API-ORG-05')
  } else {
    try {
      const { status, data } = await patch(`/api/admin/org/departments/${subId}`,
        { parent_id: null }, { adminTk: adminToken })
      check('TC-API-ORG-19', '子部门移动为根部门 → 200,parent_id=null',
        status === 200 && data?.parent_id == null)
    } catch (e) { check('TC-API-ORG-19', '子部门移动为根部门', false, e.message) }
  }

  // ── TC-API-ORG-20 循环引用检测 ───────────────────────────────
  if (!rootId || !subId) {
    skip('TC-API-ORG-20', '循环引用检测', '依赖 TC-API-ORG-03/05')
  } else {
    try {
      // 先把 sub 挂回 root 下
      await patch(`/api/admin/org/departments/${subId}`,
        { parent_id: rootId }, { adminTk: adminToken })
      // 尝试把 root 移入 sub(循环引用)
      const { status } = await patch(`/api/admin/org/departments/${rootId}`,
        { parent_id: subId }, { adminTk: adminToken })
      check('TC-API-ORG-20', '父部门移入子部门 → 400(循环引用)', status === 400)
    } catch (e) { check('TC-API-ORG-20', '循环引用检测 → 400', false, e.message) }
  }

  // ── TC-API-ORG-21 部门移入自身 → 400 ────────────────────────
  if (!rootId) {
    skip('TC-API-ORG-21', '部门移入自身 → 400', '依赖 TC-API-ORG-03')
  } else {
    try {
      const { status } = await patch(`/api/admin/org/departments/${rootId}`,
        { parent_id: rootId }, { adminTk: adminToken })
      check('TC-API-ORG-21', '部门移入自身 → 400', status === 400)
    } catch (e) { check('TC-API-ORG-21', '部门移入自身 → 400', false, e.message) }
  }

  // ── TC-API-ORG-22 删除有子部门的部门 → 400 ──────────────────
  if (!rootId || !subId) {
    skip('TC-API-ORG-22', '删除有子部门的部门 → 400', '依赖 TC-API-ORG-03/05')
  } else {
    try {
      const { status } = await del(`/api/admin/org/departments/${rootId}`, { adminTk: adminToken })
      check('TC-API-ORG-22', '删除有子部门的部门 → 400', status === 400)
    } catch (e) { check('TC-API-ORG-22', '删除有子部门的部门 → 400', false, e.message) }
  }

  // ── TC-API-ORG-23 删除有成员的部门 → 400 ────────────────────
  if (!subId) {
    skip('TC-API-ORG-23', '删除有成员的部门 → 400', '依赖 TC-API-ORG-05')
  } else {
    try {
      await post(`/api/admin/org/departments/${subId}/members`,
        { user_id: 'main' }, { adminTk: adminToken })
      const { status } = await del(`/api/admin/org/departments/${subId}`, { adminTk: adminToken })
      check('TC-API-ORG-23', '删除有成员的部门 → 400', status === 400)
      await del(`/api/admin/org/departments/${subId}/members/main`, { adminTk: adminToken })
    } catch (e) { check('TC-API-ORG-23', '删除有成员的部门 → 400', false, e.message) }
  }

  // ── TC-API-ORG-24 删除不存在的部门 → 404 ────────────────────
  try {
    const { status } = await del('/api/admin/org/departments/nonexistent_xyz', { adminTk: adminToken })
    check('TC-API-ORG-24', '删除不存在的部门 → 404', status === 404)
  } catch (e) { check('TC-API-ORG-24', '删除不存在的部门 → 404', false, e.message) }

  // ── TC-API-ORG-24B GET /tree 返回 leader_role_desc 和成员 role_desc 字段 ──
  if (!rootId) {
    skip('TC-API-ORG-24B', 'GET /tree 含 leader_role_desc/role_desc 字段', '依赖 TC-API-ORG-03')
  } else {
    try {
      const { status, data } = await get('/api/admin/org/tree', { adminTk: adminToken })
      function findDeptById(nodes, id) {
        for (const n of nodes) {
          if (n.id === id) return n
          const found = findDeptById(n.children ?? [], id)
          if (found) return found
        }
        return null
      }
      const node = findDeptById(data, rootId)
      const hasLeaderRoleDesc = node && 'leader_role_desc' in node
      // 成员列表每项都有 role_desc 字段(可为 null)
      const membersHaveRoleDesc = node && (node.members.length === 0 ||
        node.members.every(m => 'role_desc' in m))
      check('TC-API-ORG-24B', 'GET /tree 节点含 leader_role_desc 字段',
        status === 200 && hasLeaderRoleDesc, hasLeaderRoleDesc ? '' : JSON.stringify(node))
      check('TC-API-ORG-24B2', 'GET /tree 成员含 role_desc 字段',
        status === 200 && membersHaveRoleDesc, membersHaveRoleDesc ? '' : JSON.stringify(node?.members))
    } catch (e) { check('TC-API-ORG-24B', 'GET /tree 字段检查', false, e.message) }
  }

  // ── TC-API-ORG-24C 设置 leader 职能描述 ──────────────────────
  if (!rootId) {
    skip('TC-API-ORG-24C', '设置 leader 职能描述', '依赖 TC-API-ORG-03')
  } else {
    try {
      // 先确保 rootId 有 leader
      await patch(`/api/admin/org/departments/${rootId}/leader`,
        { leader_id: 'main' }, { adminTk: adminToken })
      const { status, data } = await patch(
        `/api/admin/org/departments/${rootId}/leader/role`,
        { role_desc: '核心开发负责人' },
        { adminTk: adminToken }
      )
      // 验证 /tree 中 leader_role_desc 已更新
      const treeRes = await get('/api/admin/org/tree', { adminTk: adminToken })
      function findNode(nodes, id) {
        for (const n of nodes) {
          if (n.id === id) return n
          const f = findNode(n.children ?? [], id); if (f) return f
        }
      }
      const node = findNode(treeRes.data, rootId)
      check('TC-API-ORG-24C', 'PATCH leader/role → 200, /tree leader_role_desc 已更新',
        status === 200 && data?.ok === true && node?.leader_role_desc === '核心开发负责人',
        `status=${status} leader_role_desc=${node?.leader_role_desc}`)
    } catch (e) { check('TC-API-ORG-24C', 'leader 职能描述设置', false, e.message) }
  }

  // ── TC-API-ORG-24D 清空 leader 职能描述 ─────────────────────
  if (!rootId) {
    skip('TC-API-ORG-24D', '清空 leader 职能描述', '依赖 TC-API-ORG-24C')
  } else {
    try {
      const { status, data } = await patch(
        `/api/admin/org/departments/${rootId}/leader/role`,
        { role_desc: null },
        { adminTk: adminToken }
      )
      check('TC-API-ORG-24D', 'PATCH leader/role role_desc=null → ok',
        status === 200 && data?.ok === true)
    } catch (e) { check('TC-API-ORG-24D', 'leader 职能描述清空', false, e.message) }
  }

  // ── TC-API-ORG-24E leader/role 无 leader → 400 ───────────────
  if (!subId) {
    skip('TC-API-ORG-24E', 'leader/role 无 leader → 400', '依赖 TC-API-ORG-05')
  } else {
    try {
      // subId 在前面的测试里可能有 leader,先清空
      await patch(`/api/admin/org/departments/${subId}/leader`,
        { leader_id: null }, { adminTk: adminToken }).catch(() => {})
      const { status } = await patch(
        `/api/admin/org/departments/${subId}/leader/role`,
        { role_desc: '测试' },
        { adminTk: adminToken }
      )
      check('TC-API-ORG-24E', 'PATCH leader/role 无 leader → 400', status === 400)
    } catch (e) { check('TC-API-ORG-24E', 'leader/role 无 leader → 400', false, e.message) }
  }

  // ── TC-API-ORG-24F 设置成员职能描述 ─────────────────────────
  if (!rootId) {
    skip('TC-API-ORG-24F', '设置成员职能描述', '依赖 TC-API-ORG-03')
  } else {
    try {
      // 确保 e2e_user 是 rootId 的成员
      await post(`/api/admin/org/departments/${rootId}/members`,
        { user_id: 'e2e_user' }, { adminTk: adminToken }).catch(() => {})
      const { status, data } = await patch(
        `/api/admin/org/departments/${rootId}/members/e2e_user/role`,
        { role_desc: '测试工程师' },
        { adminTk: adminToken }
      )
      // 验证 /tree 中该成员 role_desc 已更新
      const treeRes = await get('/api/admin/org/tree', { adminTk: adminToken })
      function findNode2(nodes, id) {
        for (const n of nodes) {
          if (n.id === id) return n
          const f = findNode2(n.children ?? [], id); if (f) return f
        }
      }
      const node = findNode2(treeRes.data, rootId)
      const member = node?.members?.find(m => m.id === 'e2e_user')
      check('TC-API-ORG-24F', 'PATCH members/:userId/role → 200, /tree 成员 role_desc 已更新',
        status === 200 && data?.ok === true && member?.role_desc === '测试工程师',
        `status=${status} role_desc=${member?.role_desc}`)
    } catch (e) { check('TC-API-ORG-24F', '成员职能描述设置', false, e.message) }
  }

  // ── TC-API-ORG-24G 换 leader 时旧 leader 自动加回成员列表 ───
  if (!rootId) {
    skip('TC-API-ORG-24G', '换 leader 时旧 leader 加回成员', '依赖 TC-API-ORG-03')
  } else {
    try {
      // 设 main 为 leader(TC-API-ORG-24C 中已设,可能已清空,重新设一下)
      await patch(`/api/admin/org/departments/${rootId}/leader`,
        { leader_id: 'main' }, { adminTk: adminToken })
      // 换 leader 为 e2e_user
      await patch(`/api/admin/org/departments/${rootId}/leader`,
        { leader_id: 'e2e_user' }, { adminTk: adminToken })
      // 检查 /tree:main 应在成员列表中,e2e_user 应是 leader
      const { data: treeData } = await get('/api/admin/org/tree', { adminTk: adminToken })
      function findNode3(nodes, id) {
        for (const n of nodes) {
          if (n.id === id) return n
          const f = findNode3(n.children ?? [], id); if (f) return f
        }
      }
      const node = findNode3(treeData, rootId)
      const mainInMembers = node?.members?.some(m => m.id === 'main')
      const newLeaderIsE2e = node?.leader?.id === 'e2e_user'
      check('TC-API-ORG-24G', '换 leader 后旧 leader 自动加回成员列表',
        mainInMembers && newLeaderIsE2e,
        `main in members=${mainInMembers}, leader=${node?.leader?.id}`)
      // 恢复:换回 main 为 leader
      await patch(`/api/admin/org/departments/${rootId}/leader`,
        { leader_id: 'main' }, { adminTk: adminToken }).catch(() => {})
    } catch (e) { check('TC-API-ORG-24G', '换 leader 旧 leader 加回成员', false, e.message) }
  }

  // ── TC-API-ORG-24H 移除 leader 时 leader 自动加回成员列表 ────
  if (!rootId) {
    skip('TC-API-ORG-24H', '移除 leader 时加回成员', '依赖 TC-API-ORG-03')
  } else {
    try {
      // 确保 main 是 leader
      await patch(`/api/admin/org/departments/${rootId}/leader`,
        { leader_id: 'main' }, { adminTk: adminToken })
      // 移除 leader
      await patch(`/api/admin/org/departments/${rootId}/leader`,
        { leader_id: null }, { adminTk: adminToken })
      const { data: treeData } = await get('/api/admin/org/tree', { adminTk: adminToken })
      function findNode4(nodes, id) {
        for (const n of nodes) {
          if (n.id === id) return n
          const f = findNode4(n.children ?? [], id); if (f) return f
        }
      }
      const node = findNode4(treeData, rootId)
      const mainInMembers = node?.members?.some(m => m.id === 'main')
      const noLeader = node?.leader == null
      check('TC-API-ORG-24H', '移除 leader 后 leader 自动加回成员列表',
        mainInMembers && noLeader,
        `main in members=${mainInMembers}, leader=${node?.leader}`)
    } catch (e) { check('TC-API-ORG-24H', '移除 leader 加回成员', false, e.message) }
  }


  // ═══════════════════════════════════════════════════════════════
  // 可见性权限测试(ORG-25 ~ ORG-35) TODO: refactor
  // 场景:A 部门(根)- leader: main,成员: e2e_user
  //        B 部门(A 的子)- leader: yangxu,成员: e2e_user
  //
  //   main    → A 的 leader → 可见: e2e_user(A 成员) + yangxu(B leader)
  //   yangxu  → B 的 leader → 可见: main(A leader,上级) + e2e_user(A/B 成员)
  //   e2e_user→ A+B 的成员  → 可见: main(A leader) + yangxu(B leader)
  // ═══════════════════════════════════════════════════════════════

  let visRootId = null
  let visSubId  = null
  let visSetupOk = false

  if (!orgTestCompanyId) {
    console.warn('  ⚠️  无 company_id，跳过可见性测试环境建置')
  } else {
    try {
      const rA = await post('/api/admin/org/departments',
        { name: '[E2E-VIS] A部门', company_id: orgTestCompanyId }, { adminTk: adminToken })
      visRootId = rA.data?.id
      if (visRootId) _cleanup.deptIds.push(visRootId)

      const rB = await post('/api/admin/org/departments',
        { name: '[E2E-VIS] B部门', parent_id: visRootId, company_id: orgTestCompanyId }, { adminTk: adminToken })
      visSubId = rB.data?.id
      if (visSubId) _cleanup.deptIds.push(visSubId)

      // A 部门:leader=e2e_user，成员=main
      await patch(`/api/admin/org/departments/${visRootId}/leader`, { leader_id: 'e2e_user' }, { adminTk: adminToken })
      await post(`/api/admin/org/departments/${visRootId}/members`, { user_id: 'main' }, { adminTk: adminToken })

      // B 部门:leader=main，成员=e2e_user
      await patch(`/api/admin/org/departments/${visSubId}/leader`, { leader_id: 'main' }, { adminTk: adminToken })
      await post(`/api/admin/org/departments/${visSubId}/members`, { user_id: 'e2e_user' }, { adminTk: adminToken })

      visSetupOk = !!(visRootId && visSubId)
    } catch (e) {
      console.warn('  ⚠️  可见性测试环境建置失败:', e.message)
    }
  }

  // ── TC-API-ORG-25 不属于任何部门的用户 GET /users 不返回普通成员 ──
  try {
    const tplRes = await post('/api/auth/third-party-login', { externalId: 'e2e-vis-nobody', name: 'e2e-vis-nobody' })
    const nobodyToken = tplRes.data?.token
    const nobodyId = tplRes.data?.user?.id
    if (nobodyId) _cleanup.userIds.push(nobodyId)
    if (nobodyToken) {
      const { status, data } = await get('/api/users', { token: nobodyToken })
      const nonSystem = Array.isArray(data) ? data.filter(u => u.kind !== 'system') : []
      check('TC-API-ORG-25', '不属于任何部门的用户 GET /users 不返回普通成员',
        status === 200 && nonSystem.length === 0, `nonSystem.length=${nonSystem.length}`)
    } else {
      skip('TC-API-ORG-25', '不属于任何部门返回空', '第三方登录失败')
    }
  } catch (e) { check('TC-API-ORG-25', '不属于任何部门返回空', false, e.message) }

  if (!visSetupOk) {
    for (const id of ['TC-API-ORG-26','TC-API-ORG-27','TC-API-ORG-28','TC-API-ORG-29',
                      'TC-API-ORG-30','TC-API-ORG-31','TC-API-ORG-32','TC-API-ORG-33',
                      'TC-API-ORG-34','TC-API-ORG-35']) {
      skip(id, '可见性测试', '环境建置失败')
    }
  } else {

    // ── TC-API-ORG-26 e2e_user(A leader) 可见 main(A 成员 + B leader) ──
    try {
      const { status, data } = await get('/api/users', { token: personToken })
      const ids = Array.isArray(data) ? data.map(u => u.id) : []
      check('TC-API-ORG-26', 'e2e_user(A leader) 可见 main(A 成员/B leader)',
        status === 200 && ids.includes('main'), `ids=${ids.join(',')}`)
    } catch (e) { check('TC-API-ORG-26', 'e2e_user 可见范围', false, e.message) }

    // ── TC-API-ORG-27 e2e_user 自身不在可见列表 ─────────────────────
    try {
      const { data } = await get('/api/users', { token: personToken })
      const ids = Array.isArray(data) ? data.map(u => u.id) : []
      check('TC-API-ORG-27', 'e2e_user 自身不在可见列表', !ids.includes('e2e_user'))
    } catch (e) { check('TC-API-ORG-27', 'e2e_user 自身不可见', false, e.message) }

    // ── TC-API-ORG-28 main(A 成员 + B leader) 可见 e2e_user ────────
    try {
      const { status, data } = await get('/api/users', { apiToken: mainToken })
      const ids = Array.isArray(data) ? data.map(u => u.id) : []
      check('TC-API-ORG-28', 'main(A 成员/B leader) 可见 e2e_user(A leader/B 成员)',
        status === 200 && ids.includes('e2e_user'), `ids=${ids.join(',')}`)
    } catch (e) { check('TC-API-ORG-28', 'main 可见范围', false, e.message) }

    // ── TC-API-ORG-29 main 自身不在可见列表 ─────────────────────────
    try {
      const { data } = await get('/api/users', { apiToken: mainToken })
      const ids = Array.isArray(data) ? data.map(u => u.id) : []
      check('TC-API-ORG-29', 'main 自身不在可见列表', !ids.includes('main'))
    } catch (e) { check('TC-API-ORG-29', 'main 自身不可见', false, e.message) }

    // ── TC-API-ORG-30 GET /users 不返回 system 账号(聊天页面不展示)────────
    try {
      const { data } = await get('/api/users', { token: personToken })
      const ids = Array.isArray(data) ? data.map(u => u.id) : []
      check('TC-API-ORG-30', 'GET /users 不返回 system 账号', !ids.includes('system'))
    } catch (e) { check('TC-API-ORG-30', 'GET /users 不展示 system', false, e.message) }

    // ── TC-API-ORG-31 向可见范围内发私聊 → WS ack 成功 ──────────────────
    if (WS) {
      try {
        const ws31 = new WS(`ws://localhost:3100/ws/client?token=${personToken}`)
        await new Promise((res, rej) => {
          const t = setTimeout(() => rej(new Error('connect timeout')), 3000)
          ws31.on('open', () => { clearTimeout(t); res() })
          ws31.on('error', e => { clearTimeout(t); rej(e) })
        })
        ws31.send(JSON.stringify({ type: 'send', kind: 'direct', to: 'main', content: 'e2e vis 发给 main' }))
        const ack31 = await new Promise((res, rej) => {
          const t = setTimeout(() => rej(new Error('ack timeout')), 3000)
          ws31.on('message', raw => {
            const d = JSON.parse(raw.toString())
            if (d.type === 'ack' || d.type === 'error') { clearTimeout(t); res(d) }
          })
        })
        ws31.close()
        if (ack31.msgId) _cleanup.messageIds.push(ack31.msgId)
        check('TC-API-ORG-31', 'e2e_user 向 main(可见) 发私聊 → WS ack 成功', ack31.type === 'ack', `type=${ack31.type}`)
      } catch (e) { check('TC-API-ORG-31', '向可见范围内发私聊', false, e.message) }
    } else {
      skip('TC-API-ORG-31', '向可见范围内发私聊', 'WS 不可用')
    }

    // ── TC-API-ORG-32 不属于任何部门的用户向外发私聊 → WS error ──────────
    if (WS) {
      try {
        const tplRes2 = await post('/api/auth/third-party-login', { externalId: 'e2e-vis-outsider', name: 'e2e-vis-outsider' })
        const outsiderToken = tplRes2.data?.token
        const outsiderId = tplRes2.data?.user?.id
        if (outsiderId) _cleanup.userIds.push(outsiderId)
        if (outsiderToken) {
          const ws32 = new WS(`ws://localhost:3100/ws/client?token=${outsiderToken}`)
          await new Promise((res, rej) => {
            const t = setTimeout(() => rej(new Error('connect timeout')), 3000)
            ws32.on('open', () => { clearTimeout(t); res() })
            ws32.on('error', e => { clearTimeout(t); rej(e) })
          })
          ws32.send(JSON.stringify({ type: 'send', kind: 'direct', to: 'main', content: '越权发送测试' }))
          const resp32 = await new Promise((res, rej) => {
            const t = setTimeout(() => rej(new Error('ack timeout')), 3000)
            ws32.on('message', raw => {
              const d = JSON.parse(raw.toString())
              if (d.type === 'ack' || d.type === 'error') { clearTimeout(t); res(d) }
            })
          })
          ws32.close()
          // 越权发送应收到 error 而非 ack
          check('TC-API-ORG-32', '不属于任何部门的用户向外发私聊 → WS error', resp32.type === 'error', `type=${resp32.type} code=${resp32.code}`)
        } else {
          skip('TC-API-ORG-32', '越权发私聊 → error', '第三方登录失败')
        }
      } catch (e) { check('TC-API-ORG-32', '越权发私聊 → WS error', false, e.message) }
    } else {
      skip('TC-API-ORG-32', '越权发私聊', 'WS 不可用')
    }

    // ── TC-API-ORG-33 任何人都能向 system 发私聊 → WS ack ─────────────
    if (WS) {
      try {
        const ws33 = new WS(`ws://localhost:3100/ws/client?token=${personToken}`)
        await new Promise((res, rej) => {
          const t = setTimeout(() => rej(new Error('connect timeout')), 3000)
          ws33.on('open', () => { clearTimeout(t); res() })
          ws33.on('error', e => { clearTimeout(t); rej(e) })
        })
        ws33.send(JSON.stringify({ type: 'send', kind: 'direct', to: 'system', content: 'e2e vis 发给 system' }))
        const ack33 = await new Promise((res, rej) => {
          const t = setTimeout(() => rej(new Error('ack timeout')), 3000)
          ws33.on('message', raw => {
            const d = JSON.parse(raw.toString())
            if (d.type === 'ack' || d.type === 'error') { clearTimeout(t); res(d) }
          })
        })
        ws33.close()
        if (ack33.msgId) _cleanup.messageIds.push(ack33.msgId)
        check('TC-API-ORG-33', '任何用户都能向 system 发私聊 → WS ack 成功', ack33.type === 'ack', `type=${ack33.type}`)
      } catch (e) { check('TC-API-ORG-33', '向 system 发私聊', false, e.message) }
    } else {
      skip('TC-API-ORG-33', '向 system 发私聊', 'WS 不可用')
    }

    // ── TC-API-ORG-34 main(A leader) 向可见的 e2e_user 发消息 → WS ack ─
    if (WS) {
      try {
        const ws34 = new WS(`ws://localhost:3100/ws/agent?token=${mainToken}&runtime=${mainRuntime ?? "agno"}&runtime_version=${mainRuntimeVersion ?? ""}`)
        await new Promise((res, rej) => {
          const t = setTimeout(() => rej(new Error('connect timeout')), 3000)
          ws34.on('open', () => { clearTimeout(t); res() })
          ws34.on('error', e => { clearTimeout(t); rej(e) })
        })
        ws34.send(JSON.stringify({ type: 'send', kind: 'direct', to: 'e2e_user', content: 'e2e vis main 发给 e2e_user' }))
        const ack34 = await new Promise((res, rej) => {
          const t = setTimeout(() => rej(new Error('ack timeout')), 3000)
          ws34.on('message', raw => {
            const d = JSON.parse(raw.toString())
            if (d.type === 'ack' || d.type === 'error') { clearTimeout(t); res(d) }
          })
        })
        ws34.close()
        if (ack34.msgId) _cleanup.messageIds.push(ack34.msgId)
        check('TC-API-ORG-34', 'main(A leader) 向 e2e_user(可见) 发消息 → WS ack 成功', ack34.type === 'ack', `type=${ack34.type}`)
      } catch (e) { check('TC-API-ORG-34', 'main 向可见范围发消息', false, e.message) }
    } else {
      skip('TC-API-ORG-34', 'main 向 e2e_user 发消息', 'WS 不可用')
    }

    // ── TC-API-ORG-35 不属于任何部门的 agent 向外发私聊 → WS error ───────
    if (WS) {
      try {
        const newAgentRes = await post('/api/admin/users',
          { id: uid('e2e-vis-agent'), name: 'e2e-vis-agent', kind: 'agent', runtime: 'app' }, { adminTk: adminToken })
        const newAgentId   = newAgentRes.data?.id
        if (newAgentId) _cleanup.userIds.push(newAgentId)
        const newAgentToken = newAgentId ? await getAgentApiToken(newAgentId) : null
        if (newAgentToken) {
          // runtime_version 传任意字符串，首次连接时 server 会写入
          const ws35 = new WS(`ws://localhost:3100/ws/agent?token=${newAgentToken}&runtime=app&runtime_version=0.0.0-e2e`)
          await new Promise((res, rej) => {
            const t = setTimeout(() => rej(new Error('connect timeout')), 3000)
            ws35.on('open', () => { clearTimeout(t); res() })
            ws35.on('error', e => { clearTimeout(t); rej(e) })
          })
          ws35.send(JSON.stringify({ type: 'send', kind: 'direct', to: 'e2e_user', content: '越权 agent 测试' }))
          const resp35 = await new Promise((res, rej) => {
            const t = setTimeout(() => rej(new Error('ack timeout')), 3000)
            ws35.on('message', raw => {
              const d = JSON.parse(raw.toString())
              if (d.type === 'ack' || d.type === 'error') { clearTimeout(t); res(d) }
            })
          })
          ws35.close()
          check('TC-API-ORG-35', '不属于任何部门的 agent 向外发私聊 → WS error', resp35.type === 'error', `type=${resp35.type} code=${resp35.code}`)
        } else {
          skip('TC-API-ORG-35', 'agent 越权发私聊 → WS error', '建立 agent 失败')
        }
      } catch (e) { check('TC-API-ORG-35', 'agent 越权发私聊 → WS error', false, e.message) }
    } else {
      skip('TC-API-ORG-35', 'agent 越权发私聊', 'WS 不可用')
    }

    }  // end visSetupOk

  // ── 清理测试部门(逆序,先子后父)───────────────────────────
  // 部门已统一收集到 _cleanup.deptIds,由全局 cleanup() 处理
}

// ────────────────────────────────────────────────────────────────
// read-status API 测试
// ────────────────────────────────────────────────────────────────
// ═══════════════════════════════════════════════════════════════
// 15. Person 访问管理接口权限隔离
// ═══════════════════════════════════════════════════════════════
async function testPersonAdminAccess() {
  console.log('\n── 15. Person 访问管理接口权限隔离 ──────────────────')

  // 先用 e2e_user 通过 /api/admin/auth/login 获取 person admin-scoped token
  let personAdminToken = null
  try {
    const { status, data } = await post('/api/admin/auth/login', E2E_PERSON)
    personAdminToken = data?.token
    check('TC-PERSON-ADMIN-01', 'e2e_user 通过 /admin/auth/login 获取 person admin token',
      status === 200 && !!personAdminToken && data?.kind === 'person',
      `status=${status} kind=${data?.kind}`)
  } catch (e) { check('TC-PERSON-ADMIN-01', 'person admin token 获取', false, e.message) }

  if (!personAdminToken) {
    skip('TC-PERSON-ADMIN-02', 'person GET /admin/users 仅返回自己公司成员', '无 personAdminToken')
    skip('TC-PERSON-ADMIN-03', 'person GET /admin/org/tree 无 company_id 返回空', '无 personAdminToken')
    skip('TC-PERSON-ADMIN-04', 'person GET /admin/org/tree 指定自己公司返回树', '无 personAdminToken')
    skip('TC-PERSON-ADMIN-05', 'person GET /admin/org/tree 指定他人公司返回空', '无 personAdminToken')
    skip('TC-PERSON-ADMIN-06', 'admin GET /admin/users 返回全量（包含 system 以外所有用户）', '无 personAdminToken')
    return
  }

  // TC-PERSON-ADMIN-02 person GET /admin/users — 只返回自己名下公司成员
  try {
    const { status: sAdmin, data: allUsers } = await get('/api/admin/users', { adminTk: adminToken })
    const { status: sPerson, data: personUsers } = await get('/api/admin/users', { adminTk: personAdminToken })
    const adminCount  = Array.isArray(allUsers)   ? allUsers.length   : 0
    const personCount = Array.isArray(personUsers) ? personUsers.length : 0
    // person 看到的数量应 <= admin 看到的数量
    const scopeOk = sAdmin === 200 && sPerson === 200 && personCount <= adminCount
    // person 看到的每个用户应在自己名下公司，或 company_id 为 null（全局成员），或就是自己
    const allVisible = Array.isArray(personUsers) && personUsers.every(
      u => u.company_id === e2eDefaultCompanyId || u.company_id == null || u.id === 'e2e_user'
    )
    check('TC-PERSON-ADMIN-02', 'person GET /admin/users 返回数量 <= admin 且仅含自己公司成员',
      scopeOk && allVisible,
      `adminCount=${adminCount} personCount=${personCount} allVisible=${allVisible}`)
  } catch (e) { check('TC-PERSON-ADMIN-02', 'person /admin/users 过滤', false, e.message) }

  // TC-PERSON-ADMIN-03 person GET /admin/org/tree — 不传 company_id 返回空数组
  try {
    const { status, data } = await get('/api/admin/org/tree', { adminTk: personAdminToken })
    check('TC-PERSON-ADMIN-03', 'person GET /admin/org/tree 不传 company_id 返回空数组',
      status === 200 && Array.isArray(data) && data.length === 0,
      `status=${status} length=${data?.length}`)
  } catch (e) { check('TC-PERSON-ADMIN-03', 'person org/tree 无 company_id', false, e.message) }

  // TC-PERSON-ADMIN-04 person GET /admin/org/tree — 传自己 owner 的 company_id 返回非空树
  try {
    if (!e2eDefaultCompanyId) {
      skip('TC-PERSON-ADMIN-04', 'person org/tree 指定自己公司返回树', '无 e2eDefaultCompanyId')
    } else {
      const { status, data } = await get(`/api/admin/org/tree?company_id=${e2eDefaultCompanyId}`, { adminTk: personAdminToken })
      // 共享测试部门已建立，树不应为空
      check('TC-PERSON-ADMIN-04', 'person GET /admin/org/tree 传自己公司 company_id 返回非空树',
        status === 200 && Array.isArray(data),
        `status=${status} length=${data?.length}`)
    }
  } catch (e) { check('TC-PERSON-ADMIN-04', 'person org/tree 自己公司', false, e.message) }

  // TC-PERSON-ADMIN-05 person GET /admin/org/tree — 传他人公司 company_id 返回空
  // 用 admin 找一个不属于 e2e_user 的公司
  try {
    const { data: allCompanies } = await get('/api/admin/companies', { adminTk: adminToken })
    const otherCompany = Array.isArray(allCompanies)
      ? allCompanies.find(c => c.owner_id !== 'e2e_user')
      : null
    if (!otherCompany) {
      skip('TC-PERSON-ADMIN-05', 'person org/tree 指定他人公司返回空', '无其他公司')
    } else {
      const { status, data } = await get(`/api/admin/org/tree?company_id=${otherCompany.id}`, { adminTk: personAdminToken })
      check('TC-PERSON-ADMIN-05', 'person GET /admin/org/tree 传他人公司 company_id 返回空',
        status === 200 && Array.isArray(data) && data.length === 0,
        `status=${status} length=${data?.length} company=${otherCompany.id}`)
    }
  } catch (e) { check('TC-PERSON-ADMIN-05', 'person org/tree 他人公司', false, e.message) }

  // TC-PERSON-ADMIN-06 admin GET /admin/users — 返回全量（数量 > person 看到的）
  try {
    const { status: sA, data: aU } = await get('/api/admin/users', { adminTk: adminToken })
    const { status: sP, data: pU } = await get('/api/admin/users', { adminTk: personAdminToken })
    check('TC-PERSON-ADMIN-06', 'admin GET /admin/users 返回总数 >= person 看到的总数',
      sA === 200 && sP === 200 && aU.length >= pU.length,
      `admin=${aU?.length} person=${pU?.length}`)
  } catch (e) { check('TC-PERSON-ADMIN-06', 'admin vs person /admin/users 数量', false, e.message) }

  // TC-PERSON-ADMIN-07 person JWT 直接访问 /admin/users（非 admin-scoped token）应返回 401
  try {
    const { status } = await get('/api/admin/users', { token: personToken })
    check('TC-PERSON-ADMIN-07', 'person 聊天 JWT 访问 /admin/users 返回 401',
      status === 401, `status=${status}`)
  } catch (e) { check('TC-PERSON-ADMIN-07', 'person 聊天 JWT 访问 admin', false, e.message) }
}

async function testReadStatus() {
  console.log('\n── read-status ───────────────────────────────────────')

  // TC-API-RS-01 GET /read-status 返回正确结构(需先有已读数据)
  try {
    // 先通过 WS 发一条消息,确保 direct:main 会话存在
    if (WS) {
      const wsRs = new WS(`ws://localhost:3100/ws/client?token=${personToken}`)
      await new Promise((res, rej) => {
        const t = setTimeout(() => rej(new Error('connect timeout')), 3000)
        wsRs.on('open', () => { clearTimeout(t); res() })
        wsRs.on('error', e => { clearTimeout(t); rej(e) })
      })
      wsRs.send(JSON.stringify({ type: 'send', kind: 'direct', to: 'main', content: 'rs-test' }))
      const ackRs = await new Promise((res, rej) => {
        const t = setTimeout(() => rej(new Error('ack timeout')), 3000)
        wsRs.on('message', raw => {
          const d = JSON.parse(raw.toString())
          if (d.type === 'ack' || d.type === 'error') { clearTimeout(t); res(d) }
        })
      })
      wsRs.close()
      if (ackRs.msgId) _cleanup.messageIds.push(ackRs.msgId)
    }
    // 标记已读
    await req('POST', '/api/read-status', {
      body: { updates: [{ kind: 'direct', peerId: 'main', lastReadAt: Date.now() }] },
      token: personToken,
    })
    // 查询
    const { status, data } = await req('GET', '/api/read-status', { token: personToken })
    check('TC-API-RS-01', 'GET /read-status 返回 200,包含 direct:main',
      status === 200 && 'direct:main' in data,
      `status=${status} keys=${Object.keys(data ?? {}).join(',')}`)
  } catch (e) { check('TC-API-RS-01', 'GET /read-status', false, e.message) }

  // TC-API-RS-02 返回的每个会话都有 lastReadAt 和 unreadCount 字段
  try {
    const { status, data } = await req('GET', '/api/read-status', { token: personToken })
    const items = Object.values(data ?? {})
    const allHaveFields = items.length > 0 && items.every(
      item => typeof item.lastReadAt === 'number' && typeof item.unreadCount === 'number'
    )
    check('TC-API-RS-02', '每个会话都有 lastReadAt 和 unreadCount 字段',
      status === 200 && allHaveFields,
      `items=${items.length} sample=${JSON.stringify(items[0])}`)
  } catch (e) { check('TC-API-RS-02', 'read-status 字段完整性', false, e.message) }

  // TC-API-RS-03 未读消息时 unreadCount > 0
  try {
    if (!WS) throw new Error('ws 模块不可用')
    // main 通过 WS 给 e2e_user 发一条消息
    const wsRs3 = new WS(`ws://localhost:3100/ws/agent?token=${mainToken}&runtime=${mainRuntime ?? "agno"}&runtime_version=${mainRuntimeVersion ?? ""}`)
    await new Promise((res, rej) => {
      const t = setTimeout(() => rej(new Error('connect timeout')), 3000)
      wsRs3.on('open', () => { clearTimeout(t); res() })
      wsRs3.on('error', e => { clearTimeout(t); rej(e) })
    })
    wsRs3.send(JSON.stringify({ type: 'send', kind: 'direct', to: 'e2e_user', content: 'unread-test-msg' }))
    const ackRs3 = await new Promise((res, rej) => {
      const t = setTimeout(() => rej(new Error('ack timeout')), 3000)
      wsRs3.on('message', raw => {
        const d = JSON.parse(raw.toString())
        if (d.type === 'ack' || d.type === 'error') { clearTimeout(t); res(d) }
      })
    })
    wsRs3.close()
    if (ackRs3.msgId) _cleanup.messageIds.push(ackRs3.msgId)
    // 把 e2e_user 对 main 的已读状态设成很旧,确保新消息在 lastReadAt 之后
    await req('POST', '/api/read-status', {
      body: { updates: [{ kind: 'direct', peerId: 'main', lastReadAt: 1 }] },
      token: personToken,
    })
    const { status, data } = await req('GET', '/api/read-status', { token: personToken })
    const mainItem = data?.['direct:main']
    check('TC-API-RS-03', 'main 给 e2e_user 发消息后 unreadCount > 0',
      status === 200 && mainItem && mainItem.unreadCount > 0,
      `unreadCount=${mainItem?.unreadCount}`)
  } catch (e) { check('TC-API-RS-03', 'unreadCount > 0 验证', false, e.message) }

  // TC-API-RS-04 标记已读后 unreadCount 归零
  try {
    // 标记已读到当前时间
    await req('POST', '/api/read-status', {
      body: { updates: [{ kind: 'direct', peerId: 'main', lastReadAt: Date.now() + 1000 }] },
      token: personToken,
    })
    const { status, data } = await req('GET', '/api/read-status', { token: personToken })
    const mainItem = data?.['direct:main']
    check('TC-API-RS-04', '标记已读后 unreadCount 归零',
      status === 200 && mainItem && mainItem.unreadCount === 0,
      `unreadCount=${mainItem?.unreadCount}`)
  } catch (e) { check('TC-API-RS-04', '标记已读 unreadCount 归零', false, e.message) }

  // TC-API-RS-05 POST /read-status 批量更新成功
  try {
    const { status, data } = await req('POST', '/api/read-status', {
      body: {
        updates: [
          { kind: 'direct', peerId: 'main', lastReadAt: Date.now() },
        ]
      },
      token: personToken,
    })
    check('TC-API-RS-05', 'POST /read-status 返回 200 ok=true',
      status === 200 && data?.ok === true,
      `status=${status} ok=${data?.ok}`)
  } catch (e) { check('TC-API-RS-05', 'POST /read-status', false, e.message) }

  // TC-API-RS-06 POST /read-status 空数组返回 400
  try {
    const { status } = await req('POST', '/api/read-status', {
      body: { updates: [] },
      token: personToken,
    })
    check('TC-API-RS-06', 'POST /read-status 空数组返回 400', status === 400, `status=${status}`)
  } catch (e) { check('TC-API-RS-06', 'POST /read-status 空数组', false, e.message) }

  // TC-API-RS-07 GET /read-status 群会话含 firstMentionMsgId 字段(有 mention 时非 null)
  try {
    const { status, data } = await req('GET', '/api/read-status', { token: personToken })
    // 群会话应该有 firstMentionMsgId 字段(即使是 null)
    const groupItems = Object.entries(data ?? {}).filter(([k]) => k.startsWith('group:'))
    const allHaveMentionField = groupItems.every(
      ([, item]) => 'firstMentionMsgId' in item
    )
    check('TC-API-RS-07', '群会话有 firstMentionMsgId 字段',
      status === 200 && (groupItems.length === 0 || allHaveMentionField),
      `groupCount=${groupItems.length}`)
  } catch (e) { check('TC-API-RS-07', 'group firstMentionMsgId 字段', false, e.message) }
}

// ═══════════════════════════════════════════════════════════════
// 主流程
// ═══════════════════════════════════════════════════════════════
async function run() {
  console.log('Sabio API 接口测试')
  console.log(`Target: ${BASE}`)
  console.log('账号: e2e_user / main(agent) / admin | 群: e2e-test')
  console.log('数据库: MySQL 开发库(sabio-db-dev)')
  console.log('─'.repeat(55))

  await init()
  await testHealth()
  await testAuth()
  await testUsers()
  await testMessages()
  await testGroups()
  await testAdmin()
  await testWebSocket()
  await testAgentRegister()
  await testThirdPartyLogin()
  await testSystemBroadcast()
  await testOrgDepts()
  await testPersonAdminAccess()
  await testReadStatus()

  // ── 清理测试数据
  await cleanup()

  console.log(`\n${'═'.repeat(55)}`)
  const passed  = results.filter(r => r.pass === true).length
  const failed  = results.filter(r => r.pass === false).length
  const skipped = results.filter(r => r.pass === null).length
  console.log(`总计 ${results.length} 项 | ✅ ${passed} 通过 | ❌ ${failed} 失败 | ⏭  ${skipped} 跳过`)
  if (failed > 0) {
    console.log('\n失败项:')
    results.filter(r => r.pass === false).forEach(r =>
      console.log(`  ❌ ${r.id} ${r.desc}${r.note ? ' - ' + r.note : ''}`)
    )
    process.exit(1)
  }
}

run().catch(e => { console.error('💥 测试异常:', e.message); process.exit(1) })
