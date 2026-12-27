/**
 * Agent 运行时校验工具
 *
 * 规则：
 * - users.kind 不是 'agent'（person/system）→ 跳过校验
 * - users.kind === 'agent' 且 users.runtime 为 NULL（防御老数据）→ 拒绝连接，提示去后台配置 runtime
 * - users.kind === 'agent' 且 users.runtime 有值 → 执行校验：
 *   - 请求必须带 x-runtime header，且与 DB 值匹配，否则返回 RUNTIME_MISMATCH 错误
 *   - system_configs.agent.runtime.skip_version_check_runtimes 命中当前 runtime 类型 → 跳过版本匹配校验，并用请求中的 x-runtime-version 覆盖 DB
 *   - 未命中配置且 users.runtime_version 为 NULL（从未连接过）→ 将请求中的 x-runtime-version 写入 DB
 *   - 未命中配置且 users.runtime_version 不为 NULL → 必须与请求中的 x-runtime-version 完全一致，否则返回 RUNTIME_VERSION_MISMATCH 错误
 *   - 请求未带 x-runtime-version → 视为版本缺失，返回 RUNTIME_VERSION_REQUIRED 错误
 */

import { eq } from 'drizzle-orm'
import db from '../db/index.js'
import { systemConfigs, users } from '../db/schema.js'
import { AGENT_KEYS } from '../routes/configs.js'
import { isAgentRuntime } from '../config/agent.js'

export type RuntimeCheckError =
  | 'RUNTIME_REQUIRED'
  | 'RUNTIME_MISMATCH'
  | 'RUNTIME_VERSION_REQUIRED'
  | 'RUNTIME_VERSION_MISMATCH'

export interface RuntimeCheckResult {
  ok: boolean
  error?: RuntimeCheckError
  message?: string
}

function matchesRuntimeVersionOverwriteConfig(runtime: string, rawValue: string | null | undefined): boolean {
  if (!rawValue?.trim()) return false
  try {
    const value = JSON.parse(rawValue)
    if (Array.isArray(value)) {
      return value.includes(runtime)
    }
    if (value && typeof value === 'object') {
      return (value as Record<string, unknown>)[runtime] === true
    }
  } catch {
    return false
  }
  return false
}

async function shouldOverwriteAgentRuntimeVersion(runtime: string): Promise<boolean> {
  const row = (await db
    .select({ value: systemConfigs.value })
    .from(systemConfigs)
    .where(eq(systemConfigs.key, AGENT_KEYS.skipVersionCheckRuntimes)))[0]
  return matchesRuntimeVersionOverwriteConfig(runtime, row?.value)
}

/**
 * 校验 agent 的运行时信息
 *
 * @param userId     agent 的 user ID
 * @param runtime    请求带来的 x-runtime header 值
 * @param version    请求带来的 x-runtime-version header 值
 * @returns          { ok: true } 或 { ok: false, error, message }
 */
export async function checkAgentRuntime(
  userId: string,
  runtime: string | null | undefined,
  version: string | null | undefined,
): Promise<RuntimeCheckResult> {
  const row = (await db
    .select({
      kind: users.kind,
      runtime: users.runtime,
      runtime_version: users.runtime_version,
    })
    .from(users)
    .where(eq(users.id, userId)))[0]

  // 用户不存在或非 agent（person/system）→ 跳过校验
  if (!row || row.kind !== 'agent') return { ok: true }

  // agent 但 runtime 字段为 NULL（应不存在，防御老数据）→ 不允许连接
  if (!row.runtime) {
    return { ok: false, error: 'RUNTIME_REQUIRED', message: `Agent '${userId}' has no runtime configured, please update via admin panel` }
  }

  const expectedRuntime = row.runtime
  if (!isAgentRuntime(expectedRuntime)) {
    return { ok: false, error: 'RUNTIME_MISMATCH', message: 'Unsupported agent runtime' }
  }

  // 校验 runtime 标识
  if (!runtime) {
    return { ok: false, error: 'RUNTIME_REQUIRED', message: `x-runtime header is required for agent '${userId}'` }
  }
  if (runtime !== expectedRuntime) {
    return {
      ok: false,
      error: 'RUNTIME_MISMATCH',
      message: `Runtime mismatch: expected '${expectedRuntime}', got '${runtime}'`,
    }
  }

  // 校验版本
  if (!version) {
    return { ok: false, error: 'RUNTIME_VERSION_REQUIRED', message: 'x-runtime-version header is required' }
  }

  // 配置开启：跳过 runtime_version 相等性校验，直接以客户端上报版本覆盖 DB。
  // 注意：runtime 标识仍然必须匹配；version 也仍然必填，否则没有可覆盖的值。
  if (await shouldOverwriteAgentRuntimeVersion(expectedRuntime)) {
    await db.update(users).set({ runtime_version: version }).where(eq(users.id, userId))
    return { ok: true }
  }

  if (row.runtime_version == null) {
    // 首次连接：写入版本
    await db.update(users).set({ runtime_version: version }).where(eq(users.id, userId))
    return { ok: true }
  }

  if (version !== row.runtime_version) {
    return {
      ok: false,
      error: 'RUNTIME_VERSION_MISMATCH',
      message: `Runtime version mismatch: expected '${row.runtime_version}', got '${version}'`,
    }
  }

  return { ok: true }
}
