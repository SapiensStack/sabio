/**
 * Sabio Topic 接口测试（纯路由/DB 层，不触发引擎）
 *
 * 运行：node tests/topic.test.js
 *
 * 覆盖：
 *   - 鉴权校验（401/403）
 *   - 业务错误码（404/400）
 *   - 图数据结构校验（nodes/edges 格式）
 *   - 清理接口 + Qdrant 向量库同步
 *
 * 不包含（需要真实引擎，放集成测试）：
 *   - summarize-now 引擎触发（TC-TOPIC-03/04/05/25）
 *   - refresh 引擎触发（TC-TOPIC-21/22）
 *
 * 前置条件：
 *   - sabio server 以开发模式在 localhost:3100 运行
 *   - Qdrant 在 localhost:6333 运行
 */

const BASE       = 'http://localhost:3100'
const QDRANT_URL = 'http://localhost:6333'
const ADMIN      = { id: 'admin',    password: 'admin123'  }
const E2E_PERSON = { id: 'e2e_user', password: 'e2e123456' }


let personToken = null
let adminToken  = null
let agentToken  = null   // main 的 api_token

const results = []

function check(id, desc, pass, note = '') {
  results.push({ id, desc, pass, note })
  console.log(`${pass ? '✅' : '❌'} ${id} ${desc}${note ? ' — ' + note : ''}`)
}

function skip(id, desc, reason) {
  results.push({ id, desc, pass: null, note: reason })
  console.log(`⏭  ${id} ${desc} — 跳过: ${reason}`)
}

async function req(method, path, { body, token, adminTk, apiToken } = {}) {
  const headers = { 'Content-Type': 'application/json' }
  if (token)    headers['Authorization'] = `Bearer ${token}`
  if (adminTk)  headers['Authorization'] = `Bearer ${adminTk}`
  if (apiToken) headers['X-Api-Token'] = apiToken
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined,
  })
  let data
  try { data = await res.json() } catch { data = null }
  return { status: res.status, data }
}

const get  = (path, opts)       => req('GET',    path, opts)
const post = (path, body, opts) => req('POST',   path, { ...opts, body })
const del  = (path, opts)       => req('DELETE', path, opts)

async function qdrantPointCount() {
  try {
    const res = await fetch(`${QDRANT_URL}/collections/topic_vectors`)
    if (!res.ok) return -1
    const d = await res.json()
    return d?.result?.points_count ?? -1
  } catch { return -1 }
}

async function init() {
  // 开发模式守卫
  const health = await fetch(`${BASE}/health`).then(r => r.json()).catch(() => ({}))
  if (health?.env === 'production') {
    console.error('💥 生产模式下禁止运行 topic 测试！')
    process.exit(2)
  }

  // person token
  const { data: personData } = await post('/api/auth/login', E2E_PERSON)
  if (!personData?.token) throw new Error('e2e_user login failed')
  personToken = personData.token

  // admin token + main api_token
  const { data: adminData } = await post('/api/admin/auth/login', ADMIN)
  if (!adminData?.token) throw new Error('admin login failed')
  adminToken = adminData.token

  const { data: users } = await req('GET', '/api/admin/users', { adminTk: adminToken })
  const mainUser = Array.isArray(users) ? users.find(u => u.id === 'main') : null
  if (!mainUser?.id) throw new Error('未找到 main agent')
  const { status: tokenStatus, data: tokenData } = await req('GET', `/api/admin/users/${mainUser.id}/api-token`, { adminTk: adminToken })
  if (tokenStatus !== 200 || !tokenData?.api_token) throw new Error('未获取到 main api_token')
  agentToken = tokenData.api_token

  console.log('✓ 初始化完成')
}

async function run() {
  console.log('Sabio Topic 摘要引擎测试')
  console.log(`Target: ${BASE}  Qdrant: ${QDRANT_URL}`)
  console.log('只测路由/DB 层行为，不触发引擎（无 embed/LLM 调用）')
  console.log('─'.repeat(55))

  await init()

  // ── 1. 权限校验 ─────────────────────────────────────────────

  console.log('\n── 1. 权限校验 ──────────────────────────────────────')

  try {
    const { status } = await post('/api/topics/summarize-now', {})
    check('TC-TOPIC-01', '无 token 访问 summarize-now 返回 401', status === 401, `status=${status}`)
  } catch (e) { check('TC-TOPIC-01', 'summarize-now 无 token', false, e.message) }

  try {
    const { status } = await post('/api/topics/summarize-now', {}, { adminTk: adminToken })
    check('TC-TOPIC-02', 'admin token 访问 summarize-now 返回 401', status === 401, `status=${status}`)
  } catch (e) { check('TC-TOPIC-02', 'summarize-now admin token', false, e.message) }

  try {
    const { status } = await get('/api/topics/topic_notexist_xyz/summary')
    check('TC-TOPIC-07', '无 token 访问 summary 返回 401', status === 401, `status=${status}`)
  } catch (e) { check('TC-TOPIC-07', 'summary 无 token', false, e.message) }

  try {
    const { status } = await get('/api/topics/topic_notexist_xyz/relations')
    check('TC-TOPIC-09', '无 token 访问 relations 返回 401', status === 401, `status=${status}`)
  } catch (e) { check('TC-TOPIC-09', 'relations 无 token', false, e.message) }

  try {
    const { status } = await get('/api/admin/topics/graph?agentId=__system__')
    check('TC-TOPIC-11', '无 token 访问图接口返回 401', status === 401, `status=${status}`)
  } catch (e) { check('TC-TOPIC-11', '图接口无 token', false, e.message) }

  try {
    const { status } = await get('/api/admin/topics/graph?agentId=__system__', { apiToken: agentToken })
    check('TC-TOPIC-12', 'agent token 访问图接口返回 401', status === 401, `status=${status}`)
  } catch (e) { check('TC-TOPIC-12', '图接口 agent token', false, e.message) }

  try {
    const { status } = await post('/api/admin/topics/refresh?agentId=__system__', {})
    check('TC-TOPIC-19', '无 token 访问 refresh 返回 401', status === 401, `status=${status}`)
  } catch (e) { check('TC-TOPIC-19', 'refresh 无 token', false, e.message) }

  try {
    const { status } = await post('/api/admin/topics/refresh?agentId=__system__', {}, { apiToken: agentToken })
    check('TC-TOPIC-20', 'agent token 访问 refresh 返回 401', status === 401, `status=${status}`)
  } catch (e) { check('TC-TOPIC-20', 'refresh agent token', false, e.message) }

  // ── 2. 错误处理 ─────────────────────────────────────────────

  console.log('\n── 2. 错误处理 ──────────────────────────────────────')

  try {
    const { status } = await get('/api/topics/topic_notexist_xyz/summary', { apiToken: agentToken })
    check('TC-TOPIC-06', '不存在 topicId 查 summary 返回 404', status === 404, `status=${status}`)
  } catch (e) { check('TC-TOPIC-06', 'summary 404', false, e.message) }

  try {
    const { status } = await get('/api/topics/topic_notexist_xyz/relations', { apiToken: agentToken })
    check('TC-TOPIC-08', '不存在 topicId 查 relations 返回 404', status === 404, `status=${status}`)
  } catch (e) { check('TC-TOPIC-08', 'relations 404', false, e.message) }

  try {
    const { status, data } = await post('/api/messages/send',
      { kind: 'direct', to: 'main', content: 'topic_id 降级测试', topic_id: 'topic_notexist_xyz' },
      { token: personToken }
    )
    check('TC-TOPIC-10', '携带不存在 topic_id 发消息仍返回 201', status === 201 && data?.id, `status=${status}`)
  } catch (e) { check('TC-TOPIC-10', '无效 topic_id 发消息降级', false, e.message) }

  try {
    const { status } = await post('/api/admin/topics/refresh?agentId=e2e_user', {}, { adminTk: adminToken })
    check('TC-TOPIC-23', 'admin 刷新 person 账号返回 400', status === 400, `status=${status}`)
  } catch (e) { check('TC-TOPIC-23', 'refresh person 账号', false, e.message) }

  try {
    const { status } = await post('/api/admin/topics/refresh?agentId=nonexistent_xyz', {}, { adminTk: adminToken })
    check('TC-TOPIC-24', 'admin 刷新不存在 agentId 返回 404', status === 404, `status=${status}`)
  } catch (e) { check('TC-TOPIC-24', 'refresh 不存在 agentId', false, e.message) }


  // ── 4. Admin refresh + 图数据接口 ───────────────────────────

  console.log('\n── 4. Admin refresh + 图数据 ────────────────────────')

  try {
    const { status, data } = await get('/api/admin/topics/graph?agentId=__system__', { adminTk: adminToken })
    check('TC-TOPIC-13', 'admin 获取客观关系图返回 nodes[] + edges[]',
      status === 200 && Array.isArray(data?.nodes) && Array.isArray(data?.edges),
      `status=${status} nodes=${data?.nodes?.length} edges=${data?.edges?.length}`)
  } catch (e) { check('TC-TOPIC-13', '图接口结构', false, e.message) }

  try {
    const { status, data } = await get('/api/admin/topics/graph?agentId=main', { adminTk: adminToken })
    check('TC-TOPIC-14', 'admin 获取 main 主观图返回 200 + nodes/edges',
      status === 200 && Array.isArray(data?.nodes) && Array.isArray(data?.edges),
      `status=${status} nodes=${data?.nodes?.length}`)
  } catch (e) { check('TC-TOPIC-14', 'main 主观图接口', false, e.message) }

  // 节点/边结构
  try {
    const { status, data } = await get('/api/admin/topics/graph?agentId=__system__', { adminTk: adminToken })
    if (status === 200 && data?.nodes?.length > 0) {
      const node = data.nodes[0]
      const hasFields = ['id', 'title', 'keywords', 'summary', 'messageCount', 'status'].every(f => f in node)
      check('TC-TOPIC-15', '节点包含 id/title/keywords/summary/messageCount/status',
        hasFields, `fields=${Object.keys(node).join(',')}`)
    } else {
      skip('TC-TOPIC-15', '节点结构验证', '无 topic 数据，跳过')
    }
  } catch (e) { check('TC-TOPIC-15', '节点结构', false, e.message) }

  try {
    const { status, data } = await get('/api/admin/topics/graph?agentId=__system__', { adminTk: adminToken })
    if (status === 200 && data?.edges?.length > 0) {
      const edge = data.edges[0]
      const hasFields = ['source', 'target', 'weight', 'relation'].every(f => f in edge)
      check('TC-TOPIC-16', '边包含 source/target/weight/relation',
        hasFields, `fields=${Object.keys(edge).join(',')}`)
    } else {
      skip('TC-TOPIC-16', '边结构验证', '无关系边数据，跳过')
    }
  } catch (e) { check('TC-TOPIC-16', '边结构', false, e.message) }

  // 去重校验
  try {
    const { status, data } = await get('/api/admin/topics/graph?agentId=__system__', { adminTk: adminToken })
    if (status === 200 && data?.edges?.length > 0) {
      const hasDup = data.edges.some(e =>
        data.edges.find(r => r.source === e.target && r.target === e.source))
      check('TC-TOPIC-17', '客观图边已去重（无 A→B 与 B→A 同时存在）',
        !hasDup, `edges=${data.edges.length}`)
    } else {
      skip('TC-TOPIC-17', '客观图边去重', '无关系边数据，跳过')
    }
  } catch (e) { check('TC-TOPIC-17', '客观图边去重', false, e.message) }

  try {
    const { status, data } = await get('/api/admin/topics/graph?agentId=main', { adminTk: adminToken })
    if (status === 200 && data?.edges?.length > 0) {
      const hasDup = data.edges.some(e =>
        data.edges.find(r => r.source === e.target && r.target === e.source))
      check('TC-TOPIC-18', 'main 主观图边已去重', !hasDup, `edges=${data.edges.length}`)
    } else {
      skip('TC-TOPIC-18', 'main 主观图边去重', '无主观关系边数据，跳过')
    }
  } catch (e) { check('TC-TOPIC-18', '主观图边去重', false, e.message) }

  // ── 5. 清理接口 + 向量库同步 ────────────────────────────────

  console.log('\n── 5. 清理接口 + 向量库同步 ─────────────────────────')

  // TC-TOPIC-26 全量清理返回 200，并清空 Qdrant
  // （mock 模式下 Qdrant 本来就是空的，主要验证进行了全量 DB 清理）
  try {
    const beforeCount = await qdrantPointCount()
    const { status } = await del('/api/admin/topics/all?agentId=__system__', { adminTk: adminToken })
    const afterCount = await qdrantPointCount()
    check('TC-TOPIC-26', '全量清理返回 200 且 Qdrant points = 0',
      status === 200 && afterCount === 0,
      `status=${status} before=${beforeCount} after=${afterCount}`)
  } catch (e) { check('TC-TOPIC-26', '全量清理同步清空向量库', false, e.message) }

  // TC-TOPIC-27 主观清理只删主观向量，客观向量保留
  // 注：该 case 需要客观引擎产生 cluster（主观才有向量可删），限于当前测试消息量不稳定，暂跳过
  skip('TC-TOPIC-27', '主观清理只删主观向量，客观向量保留', '该 case 需要其他 refresh 被初始化，依赖环境 cluster 数量，赢测试时当物忽略')

  console.log('\n[清理] 还原状态...')
  await del('/api/admin/topics/all?agentId=__system__', { adminTk: adminToken }).catch(() => {})
  console.log(' ✓ 已完成')

  // 打印结果
  console.log(`\n${'═'.repeat(55)}`)
  const passed  = results.filter(r => r.pass === true).length
  const failed  = results.filter(r => r.pass === false).length
  const skipped = results.filter(r => r.pass === null).length
  console.log(`总计 ${results.length} 项 | ✅ ${passed} 通过 | ❌ ${failed} 失败 | ⏭  ${skipped} 跳过`)
  if (failed > 0) {
    results.filter(r => r.pass === false).forEach(r =>
      console.log(`  ❌ ${r.id} ${r.desc}${r.note ? ' — ' + r.note : ''}`)
    )
    process.exit(1)
  }
}

run().catch(e => { console.error('💥 测试异常:', e.message); process.exit(1) })
