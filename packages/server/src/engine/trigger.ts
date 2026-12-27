/**
 * 定量触发器（v2）
 *
 * 全局计数：任何会话有新消息存库后计数+1，达到 SABIO_ENGINE_TRIGGER_COUNT 后
 * 异步触发全局引擎，全局引擎完成后异步通知相关 agent 的摘要引擎。
 *
 * 不再按 agentId 分别计数（v1 行为已废弃）。
 */

import { engineConfig } from '../config/engine.js'
import { runGlobalEngine } from './global-runner.js'
import { runAgentEngine } from './agent-runner.js'
import db from '../db/index.js'
import { users } from '../db/schema.js'
import { and, eq, isNull } from 'drizzle-orm'

/** 只对 agent 类型账号跑摘要引擎，person 跳过 */
async function filterAgentIds(ids: string[]): Promise<string[]> {
  const result: string[] = []
  for (const id of ids) {
    const rows = await db.select({ kind: users.kind }).from(users).where(and(eq(users.id, id), isNull(users.deleted_at)))
    if (rows[0]?.kind === 'agent') result.push(id)
  }
  return result
}

/** 全局未处理消息计数 */
let globalPendingCount = 0

/**
 * 每次有新消息存库后调用此函数。
 * @param involvedAgentIds 本条消息涉及的 agent ID 列表（私聊双方、群聊所有成员）
 *                         全局引擎完成后会通知这些 agent 跑各自的摘要引擎
 */
export function onMessageSaved(involvedAgentIds: string[]): void {
  globalPendingCount++

  if (globalPendingCount >= engineConfig.triggerCount) {
    globalPendingCount = 0
    // 异步触发全局引擎，不阻塞当前请求
    triggerGlobalThenAgents(involvedAgentIds).catch(err => {
      console.error('[trigger] 触发引擎失败:', err)
    })
  }
}

async function triggerGlobalThenAgents(agentIds: string[]): Promise<void> {
  // 先跑全局引擎（Topic 发现 + 消息归属）
  const globalResult = await runGlobalEngine()
  if (globalResult.processedCount === 0) return

  // 全局引擎有新归属后，异步通知各相关 agent 的摘要引擎（跳过 person 账号）
  const agentOnlyIds = await filterAgentIds(agentIds)
  for (const agentId of agentOnlyIds) {
    runAgentEngine(agentId).catch(err => {
      console.error(`[trigger] agent 摘要引擎失败 agentId=${agentId}:`, err)
    })
  }
}
