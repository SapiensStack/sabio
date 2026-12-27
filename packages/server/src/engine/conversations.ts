/**
 * conversations.ts — 会话增量消息拉取
 *
 * 统一管理全局引擎和 agent 引擎的增量消息获取逻辑：
 *
 * 全局引擎（__system__）：
 *   - getSystemIncrementalMessages：UNION 查询，含历史噪声点重入
 *   - updateSystemProgress：按 created_at 推进进度
 *
 * Agent 引擎：
 *   - getAgentIncrementalMessages：按 topic_classified_at 推进，只取已归类消息
 *   - updateAgentProgress：按 topic_classified_at 推进进度
 */

import { eq, or, and, gt, lte, isNull, asc } from 'drizzle-orm'
import db, { upsert as dbUpsert } from '../db/index.js'
import {
  messages,
  groupMembers,
  conversationSummaryProgress,
} from '../db/schema.js'
import type { MessageRow } from '../db/schema.js'
import {
  getSystemProgress,
  batchUpdateSystemProgress,
  listDirectMessagesSince,
  listGroupMessagesSince,
  listDistinctDirectPairs,
  listDistinctGroupIds,
} from '../db/repository.js'
import { engineConfig } from '../config/engine.js'

// ── 全局引擎专用标识 ──────────────────────────────────────────────────────

export const SYSTEM_AGENT_ID = '__system__'

// ── 全局引擎增量消息 ──────────────────────────────────────────────────────

export interface SystemIncrement {
  conversationId: string
  kind:           'direct' | 'group'
  messages:       MessageRow[]
  coversUntil:    number
}

/**
 * 全局引擎增量拉取（UNION 查询）。
 *
 * 合并两个来源：
 *   1. 新增量：created_at > covers_until
 *   2. 历史噪声点：topic_id IS NULL AND topic_classified_at IS NOT NULL AND created_at <= covers_until
 *      （曾经处理过但被 HDBSCAN 打成噪声点，下次带入重新聚类）
 */
export async function getSystemIncrementalMessages(): Promise<SystemIncrement[]> {
  const result: SystemIncrement[] = []

  const directPairs   = await listDistinctDirectPairs()
  const directConvIds = new Set<string>()
  for (const pair of directPairs) {
    directConvIds.add([pair.from_id, pair.to_id].sort().join('|'))
  }

  for (const key of directConvIds) {
    const [u1, u2]    = key.split('|')
    const coversUntil = Math.max((await getSystemProgress(SYSTEM_AGENT_ID, u1)) ?? 0, engineConfig.startTimestamp)

    const newMsgs   = await listDirectMessagesSince(u1, u2, coversUntil)
    const noiseMsgs: MessageRow[] = await db
      .select()
      .from(messages)
      .where(and(
        eq(messages.kind, 'direct'),
        or(eq(messages.from_id, u1), eq(messages.from_id, u2)),
        isNull(messages.topic_id),
        lte(messages.created_at, coversUntil),
      ))

    const all = dedupe([...noiseMsgs, ...newMsgs]).sort((a, b) => a.created_at - b.created_at)
    if (all.length > 0) {
      result.push({ conversationId: u1, kind: 'direct', messages: all, coversUntil })
    }
  }

  for (const groupId of await listDistinctGroupIds()) {
    const coversUntil = Math.max((await getSystemProgress(SYSTEM_AGENT_ID, groupId)) ?? 0, engineConfig.startTimestamp)

    const newMsgs   = await listGroupMessagesSince(groupId, coversUntil)
    const noiseMsgs: MessageRow[] = await db
      .select()
      .from(messages)
      .where(and(
        eq(messages.kind, 'group'),
        eq(messages.to_id, groupId),
        isNull(messages.topic_id),
        lte(messages.created_at, coversUntil),
      ))

    const all = dedupe([...noiseMsgs, ...newMsgs]).sort((a, b) => a.created_at - b.created_at)
    if (all.length > 0) {
      result.push({ conversationId: groupId, kind: 'group', messages: all, coversUntil })
    }
  }

  return result
}

/**
 * 全局引擎进度更新，按本批消息的 max(created_at) 推进。
 */
export async function updateSystemProgress(increments: SystemIncrement[]): Promise<void> {
  const entries = increments
    .filter(inc => inc.messages.length > 0)
    .map(inc => ({
      conversationId: inc.conversationId,
      coversUntil:    Math.max(...inc.messages.map(m => m.created_at)),
    }))
  await batchUpdateSystemProgress(SYSTEM_AGENT_ID, entries)
}

// ── Agent 引擎增量消息 ────────────────────────────────────────────────────

/**
 * Agent 引擎增量拉取。
 *
 * 按 topic_classified_at > covers_until 拉取已被全局引擎归类的消息。
 * 进度存储在 conversation_summary_progress 表（conversationId = '__agent_v2__'）。
 */
export async function getAgentIncrementalMessages(agentId: string): Promise<{
  messages:     MessageRow[]
  coversUntil:  number
}> {
  const progressRows = await db
    .select({ covers_until: conversationSummaryProgress.covers_until })
    .from(conversationSummaryProgress)
    .where(and(
      eq(conversationSummaryProgress.agent_id,        agentId),
      eq(conversationSummaryProgress.conversation_id, '__agent_v2__'),
    ))

  const coversUntil = progressRows[0]?.covers_until ?? 0

  const directPeerRows = await db
    .selectDistinct({ peer: messages.from_id })
    .from(messages)
    .where(and(eq(messages.kind, 'direct'), eq(messages.to_id, agentId)))
  const directPeersFromTo = await db
    .selectDistinct({ peer: messages.to_id })
    .from(messages)
    .where(and(eq(messages.kind, 'direct'), eq(messages.from_id, agentId)))

  const directPeerSet = new Set<string>()
  for (const r of [...directPeerRows, ...directPeersFromTo]) {
    if (r.peer !== agentId) directPeerSet.add(r.peer)
  }

  const result: MessageRow[] = []

  for (const peerId of directPeerSet) {
    const msgs = await db
      .select()
      .from(messages)
      .where(and(
        eq(messages.kind, 'direct'),
        or(
          and(eq(messages.from_id, agentId), eq(messages.to_id, peerId)),
          and(eq(messages.from_id, peerId),  eq(messages.to_id, agentId)),
        ),
        gt(messages.topic_classified_at!, coversUntil),
      ))
      .orderBy(asc(messages.created_at))
    result.push(...msgs as MessageRow[])
  }

  const groupRows = await db
    .select({ group_id: groupMembers.group_id })
    .from(groupMembers)
    .where(eq(groupMembers.user_id, agentId))

  for (const { group_id } of groupRows) {
    const msgs = await db
      .select()
      .from(messages)
      .where(and(
        eq(messages.kind, 'group'),
        eq(messages.to_id, group_id),
        gt(messages.topic_classified_at!, coversUntil),
      ))
      .orderBy(asc(messages.created_at))
    result.push(...msgs as MessageRow[])
  }

  return {
    messages:    dedupe(result).sort((a, b) => a.created_at - b.created_at),
    coversUntil,
  }
}

/**
 * Agent 引擎进度更新，按本批消息的 max(topic_classified_at) 推进。
 */
export async function updateAgentProgress(agentId: string, msgs: MessageRow[]): Promise<void> {
  if (msgs.length === 0) return
  const classifiedMsgs = msgs.filter(m => m.topic_classified_at != null)
  if (classifiedMsgs.length === 0) return

  const maxClassifiedAt = Math.max(...classifiedMsgs.map(m => m.topic_classified_at!))

  await dbUpsert(
    db.insert(conversationSummaryProgress).values({
      agent_id:        agentId,
      conversation_id: '__agent_v2__',
      covers_until:    maxClassifiedAt,
    }),
    {
      target: [conversationSummaryProgress.agent_id, conversationSummaryProgress.conversation_id],
      set:    { covers_until: maxClassifiedAt },
    }
  )
}

// ── 工具函数 ──────────────────────────────────────────────────────────────

function dedupe(msgs: MessageRow[]): MessageRow[] {
  const seen = new Set<string>()
  return msgs.filter(m => {
    if (seen.has(m.id)) return false
    seen.add(m.id)
    return true
  })
}
