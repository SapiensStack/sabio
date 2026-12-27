#!/usr/bin/env node
/**
 * Qdrant Collection 初始化脚本
 *
 * 用途：在新环境（开发/生产）初始化 Qdrant 向量数据库，创建 topic_vectors collection。
 *
 * 使用方式：
 *   node qdrant/init-collection.mjs [--url http://localhost:6333] [--force]
 *
 * 参数：
 *   --url <url>   Qdrant 服务地址，默认读取环境变量 ENGINE_VECTOR_DB_URL，或 http://localhost:6333
 *   --force       如果 collection 已存在，强制重建（会清空所有向量数据！）
 *
 * 注意：--force 会删除已有数据，生产环境谨慎使用。
 */

import { parseArgs } from 'node:util'
import { readFileSync, existsSync } from 'node:fs'
import { resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

// ── 加载 .env 文件（优先 .env.prod，其次 .env.dev）───────────────────────
const __dirname = dirname(fileURLToPath(import.meta.url))
const envFiles  = ['.env.prod', '.env.dev'].map(f => resolve(__dirname, '..', f))

for (const envFile of envFiles) {
  if (existsSync(envFile)) {
    const lines = readFileSync(envFile, 'utf8').split('\n')
    for (const line of lines) {
      const trimmed = line.trim()
      if (!trimmed || trimmed.startsWith('#')) continue
      const eq = trimmed.indexOf('=')
      if (eq === -1) continue
      const key = trimmed.slice(0, eq).trim()
      const val = trimmed.slice(eq + 1).trim()
      if (!(key in process.env)) process.env[key] = val
    }
    console.log(`[init] 已加载环境变量: ${envFile}`)
    break
  }
}

// ── 解析命令行参数 ───────────────────────────────────────────────────────
const { values } = parseArgs({
  options: {
    url:   { type: 'string' },
    force: { type: 'boolean', default: false },
  },
  strict: false,
})

const QDRANT_URL  = values.url ?? process.env.ENGINE_VECTOR_DB_URL ?? 'http://localhost:6333'
const FORCE       = values.force ?? false
const COLLECTION  = 'topic_vectors'
const VECTOR_SIZE = 1024
const DISTANCE    = 'Cosine'
const INDEXES     = ['topic_id', 'agent_id']  // payload 字段索引

// ── 工具函数 ─────────────────────────────────────────────────────────────
async function request(method, path, body) {
  const url = `${QDRANT_URL}${path}`
  const res = await fetch(url, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  })
  const text = await res.text()
  let data
  try { data = JSON.parse(text) } catch { data = text }
  return { status: res.status, ok: res.ok, data }
}

// ── 主流程 ───────────────────────────────────────────────────────────────
async function main() {
  console.log(`[init] Qdrant 地址: ${QDRANT_URL}`)
  console.log(`[init] Collection:  ${COLLECTION}`)
  console.log(`[init] 强制重建:    ${FORCE}`)
  console.log()

  // 1. 检查 Qdrant 连通性
  const health = await request('GET', '/healthz').catch(e => ({ ok: false, err: e.message }))
  if (!health.ok) {
    // 部分版本 /healthz 不存在，尝试 /
    const alt = await request('GET', '/').catch(e => ({ ok: false, err: e.message }))
    if (!alt.ok) {
      console.error(`[init] ❌ 无法连接 Qdrant: ${QDRANT_URL}`)
      console.error(`[init]    请确认 Qdrant 已启动，或通过 --url 指定正确地址`)
      process.exit(1)
    }
  }
  console.log('[init] ✅ Qdrant 连接成功')

  // 2. 检查 collection 是否存在
  const existing = await request('GET', `/collections/${COLLECTION}`)
  const exists   = existing.status === 200

  if (exists && !FORCE) {
    console.log(`[init] ℹ️  Collection "${COLLECTION}" 已存在，跳过初始化。`)
    console.log(`[init]    如需强制重建（清空数据），请加 --force 参数。`)
    process.exit(0)
  }

  if (exists && FORCE) {
    console.log(`[init] ⚠️  --force 模式：删除已有 collection "${COLLECTION}"...`)
    const del = await request('DELETE', `/collections/${COLLECTION}`)
    if (!del.ok) {
      console.error(`[init] ❌ 删除 collection 失败:`, del.data)
      process.exit(1)
    }
    console.log(`[init] ✅ 已删除旧 collection`)
  }

  // 3. 创建 collection
  console.log(`[init] 创建 collection "${COLLECTION}" (size=${VECTOR_SIZE}, distance=${DISTANCE})...`)
  const create = await request('PUT', `/collections/${COLLECTION}`, {
    vectors: { size: VECTOR_SIZE, distance: DISTANCE },
  })
  if (!create.ok) {
    console.error(`[init] ❌ 创建 collection 失败:`, create.data)
    process.exit(1)
  }
  console.log(`[init] ✅ Collection 已创建`)

  // 4. 创建 payload 字段索引
  for (const field of INDEXES) {
    console.log(`[init] 创建 payload 索引: ${field}...`)
    const idx = await request('PUT', `/collections/${COLLECTION}/index`, {
      field_name:   field,
      field_schema: 'keyword',
    })
    if (!idx.ok) {
      console.error(`[init] ❌ 创建索引 "${field}" 失败:`, idx.data)
      process.exit(1)
    }
    console.log(`[init] ✅ 索引 "${field}" 已创建`)
  }

  console.log()
  console.log(`[init] 🎉 Qdrant 初始化完成！`)
  console.log(`[init]    Collection: ${COLLECTION}`)
  console.log(`[init]    向量维度:   ${VECTOR_SIZE}`)
  console.log(`[init]    距离度量:   ${DISTANCE}`)
  console.log(`[init]    Payload 索引: ${INDEXES.join(', ')}`)
}

main().catch(e => {
  console.error('[init] ❌ 初始化失败:', e.message)
  process.exit(1)
})
