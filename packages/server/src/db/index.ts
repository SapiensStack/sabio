/**
 * 数据库初始化 — MySQL（mysql2 + drizzle-orm）
 *
 * 配置（通过 .env.dev / .env.prod 加载，所有变量以 SABIO_ 为前缀）：
 *   SABIO_DB_HOST      - 主机（必填）
 *   SABIO_DB_PORT      - 端口（必填）
 *   SABIO_DB_USER      - 用户名（必填）
 *   SABIO_DB_PASSWORD  - 密码（必填）
 *   SABIO_DB_NAME      - 数据库名（必填）
 *   SABIO_DB_POOL_MAX  - 连接池最大连接数（必填）
 */

import * as schema from './schema.js'
import mysql2 from 'mysql2/promise'
import { drizzle } from 'drizzle-orm/mysql2'
import type { AnyMySqlInsert } from 'drizzle-orm/mysql-core'
import { tableMutationSubscriptions } from './tableMutationSubscriptions.js'

export type Db = ReturnType<typeof drizzle<typeof schema>>

function required(key: string): string {
  const v = process.env[key]
  if (!v) throw new Error(`[db] 缺少必填环境变量: ${key}`)
  return v
}

const pool = mysql2.createPool({
  host:               required('SABIO_DB_HOST'),
  port:               parseInt(required('SABIO_DB_PORT')),
  user:               required('SABIO_DB_USER'),
  password:           required('SABIO_DB_PASSWORD'),
  database:           required('SABIO_DB_NAME'),
  connectionLimit:    parseInt(required('SABIO_DB_POOL_MAX')),
  waitForConnections: true,
  timezone:           '+00:00',
  charset:            'utf8mb4',
})

// 连通性检查
const conn = await pool.getConnection()
await conn.ping()
conn.release()

const db = drizzle(pool, { schema, mode: 'default', cache: tableMutationSubscriptions })

console.log(`[db] MySQL 已连接: ${process.env.SABIO_DB_HOST}:${process.env.SABIO_DB_PORT}/${process.env.SABIO_DB_NAME}`)

/**
 * UPSERT 语义：冲突时更新指定字段
 * 用法：await upsert(db.insert(table).values(data), { set: { col: value } })
 */
export async function upsert(
  query: AnyMySqlInsert,
  opts: { target?: unknown[]; set: Record<string, unknown> },
): Promise<void> {
  await query.onDuplicateKeyUpdate({ set: opts.set })
}

export default db
