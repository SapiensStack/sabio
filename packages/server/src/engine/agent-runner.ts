/**
 * Agent 摘要引擎 v2
 *
 * 职责（针对某个 agent）：
 *   1. 取该 agent 参与的会话中，topic_classified_at > covers_until 的增量消息
 *      只处理 topic_id IS NOT NULL 的（全局引擎已归类的）
 *      按 topic_id 分组
 *   2. 逐 topic 调 callContentUpdateModel：生成更新后的主观 title/keywords/summary
 *   3. 刷新该 topic 的主观摘要向量，计算与其他主观 topic 的关系权重（向量余弦相似度）
 *   4. 更新该 agent 的 conversation_summary_progress
 */

import { eq, and, inArray, sql } from 'drizzle-orm'
import pLimit from 'p-limit'
import { nanoid } from 'nanoid'
import db from '../db/index.js'
import {
  topics,
  topicSummaries,
  topicRelations,
  users,
} from '../db/schema.js'
import type { MessageRow } from '../db/schema.js'
import { engineLog, callContentUpdateModel } from './llm.js'
import type { LlmMessage } from './llm.js'
import type { TopicWsSnapshot } from '../types.js'
import { getServiceContainer } from '../di/serviceContainer.js'
import { callEmbedModel, cosineSimilarity } from './embed.js'
import { vectorStore } from './vector-store.js'
import { relationConfig } from '../config/engine.js'
import { getAgentIncrementalMessages, updateAgentProgress } from './conversations.js'

// ── 对外接口 ──────────────────────────────────────────────────────────────

export interface AgentRunResult {
  processedCount: number
}

export async function runAgentEngine(agentId: string): Promise<AgentRunResult> {
  const runId = `${agentId}-${Date.now().toString(36)}`

  // ── 步骤 1：取增量消息，只处理已归类的（topic_classified_at > covers_until）────
  const { messages: allMessages, coversUntil } = await getAgentIncrementalMessages(agentId)

  engineLog('agent', '引擎启动', { runId, agentId, totalMessages: allMessages.length })

  if (allMessages.length === 0) {
    engineLog('agent', '无增量消息，跳过', { runId })
    return { processedCount: 0 }
  }

  // 过滤掉 topic_id = NULL 的（全局引擎还没处理）
  const classifiedMessages = allMessages.filter(m => m.topic_id != null)

  engineLog('agent', '步骤1: 增量统计', {
    runId,
    total:      allMessages.length,
    classified: classifiedMessages.length,
    pending:    allMessages.length - classifiedMessages.length,
  })

  if (classifiedMessages.length === 0) {
    await updateAgentProgress(agentId, allMessages)
    return { processedCount: allMessages.length }
  }

  // 按 topic_id 分组
  const byTopic = new Map<string, MessageRow[]>()
  for (const m of classifiedMessages) {
    const tid = m.topic_id!
    byTopic.set(tid, [...(byTopic.get(tid) ?? []), m])
  }

  const senderNames = await buildSenderNames(allMessages)

  engineLog('agent', '步骤2: 逐 topic 更新主观摘要', {
    runId, topicCount: byTopic.size,
  })

  // ── 步骤 2：并发调 LLM 更新主观摘要（限并发 3）──────────────────────────
  const llmLimit = pLimit(3)
  const changedTopicIds: string[] = []
  // 保存每个 topic 的 LLM 结果，步骤3 广播时直接用，不再重复查
  const topicUpdateResults = new Map<string, { title: string; keywords: string[]; summary: string }>()

  await Promise.all([...byTopic.entries()].map(([topicId, topicMessages]) =>
    llmLimit(async () => {
      // 合并 summary+keywords 为一次查询，title 并发
      const [summaryRow, topicTitle] = await Promise.all([
        getAgentSummaryRow(agentId, topicId),
        getTopicTitle(topicId),
      ])

      const llmMessages: LlmMessage[] = topicMessages.map(m => ({
        id:        m.id,
        sender:    senderNames.get(m.from_id) ?? m.from_id,
        timestamp: m.created_at,
        content:   m.content,
      }))

      engineLog('agent', '更新主观摘要', {
        runId, topicId, title: topicTitle, msgCount: llmMessages.length,
      })

      const updateResult = await callContentUpdateModel({
        topicId,
        current: {
          title:    topicTitle,
          keywords: summaryRow?.keywords ?? [],
          summary:  summaryRow?.content  ?? '',
        },
        messages: llmMessages,
      }, `agent:${agentId}`)

      await upsertAgentSummaryFull(agentId, topicId, updateResult.updated)
      topicUpdateResults.set(topicId, updateResult.updated)
      changedTopicIds.push(topicId)

      engineLog('agent', '主观摘要更新完成', {
        runId, topicId, updatedTitle: updateResult.updated.title,
      })
    })
  ))

  // ── 步骤 3：刷新主观向量 + 计算主观关系权重 ──────────────────────────────
  if (changedTopicIds.length > 0) {
    engineLog('agent', '步骤3: 刷新主观向量 + 计算关系权重', {
      runId, changedCount: changedTopicIds.length,
    })

    // 刷新变动 topic 的主观摘要向量（批量 embed）
    const summaryTexts = changedTopicIds.map(tid => topicUpdateResults.get(tid)?.summary ?? '').filter(Boolean)
    const summaryTopicIds = changedTopicIds.filter(tid => topicUpdateResults.get(tid)?.summary)
    if (summaryTopicIds.length > 0) {
      const vecs = await callEmbedModel(summaryTexts)
      await Promise.all(summaryTopicIds.map((topicId, i) =>
        vectorStore.upsert(
          `${topicId}_${agentId}`,
          vecs[i],
          { topic_id: topicId, agent_id: agentId },
        )
      ))
    }

    // 取该 agent 所有主观 topic 的向量
    const allAgentVecs = await vectorStore.getAll({ agent_id: agentId })
    const vecMap       = new Map(allAgentVecs.map(r => [r.payload.topic_id, r.vector]))
    const minWeight    = relationConfig.similarityBands.weaklyRelated.min

    // 计算关系权重：变动 topic vs 所有其他主观 topic + 变动 topic 之间两丢
    const edgeTasks: Promise<void>[] = []
    for (const tidA of changedTopicIds) {
      const vecA = vecMap.get(tidA)
      if (!vecA) continue
      for (const [tidB, vecB] of vecMap) {
        if (tidB === tidA) continue
        const weight = cosineSimilarity(vecA, vecB)
        if (weight < minWeight) continue
        edgeTasks.push(upsertAgentEdge(agentId, tidA, tidB, weight))
        edgeTasks.push(upsertAgentEdge(agentId, tidB, tidA, weight))
      }
    }
    await Promise.all(edgeTasks)

    // 广播每个变动 topic 的更新事件（直接用步骤2 缓存的 LLM 结果，不再重复查询）
    await Promise.all(changedTopicIds.map(topicId => {
      const updated = topicUpdateResults.get(topicId)
      if (!updated) return Promise.resolve()
      return broadcastAgentTopicEvent(agentId, topicId, updated)
    }))

    engineLog('agent', '步骤3: 完成', { runId })
  }

  // ── 步骤 4：更新进度 ─────────────────────────────────────────────────────
  await updateAgentProgress(agentId, allMessages)
  engineLog('agent', '引擎完成', { runId, agentId, processedCount: allMessages.length })
  return { processedCount: allMessages.length }
}

// ── 主观摘要 upsert ────────────────────────────────────────────────────────

async function upsertAgentSummaryFull(
  agentId:  string,
  topicId:  string,
  updated:  { title: string; keywords: string[]; summary: string },
): Promise<void> {
  const now = Date.now()
  await db.insert(topicSummaries).values({
    id:         nanoid(),
    topic_id:   topicId,
    agent_id:   agentId,
    content:    updated.summary,
    keywords:   updated.keywords,
    version:    1,
    updated_at: now,
  }).onDuplicateKeyUpdate({
    set: {
      content:    updated.summary,
      keywords:   updated.keywords,
      version:    sql`${topicSummaries.version} + 1`,
      updated_at: now,
    }
  })
}

// ── 主观关系图 upsert ──────────────────────────────────────────────────────

async function upsertAgentEdge(agentId: string, fromId: string, toId: string, weight: number): Promise<void> {
  if (fromId === toId) return
  const now = Date.now()
  await db.insert(topicRelations).values({
    agent_id: agentId, from_topic_id: fromId, to_topic_id: toId,
    relation: 'auto', weight, co_occur_count: 1, last_updated: now, created_at: now,
  }).onDuplicateKeyUpdate({
    set: {
      weight,
      co_occur_count: sql`${topicRelations.co_occur_count} + 1`,
      last_updated:   now,
    }
  })
}

// ── WS 广播 ───────────────────────────────────────────────────────────────

async function broadcastAgentTopicEvent(
  agentId:  string,
  topicId:  string,
  updated:  { title: string; keywords: string[]; summary: string },
): Promise<void> {
  const t = await db
    .select({ id: topics.id, title: topics.title, updated_at: topics.updated_at })
    .from(topics)
    .where(eq(topics.id, topicId))
    .then(r => r[0])
  if (!t) return

  const allEdges = await db
    .select()
    .from(topicRelations)
    .where(eq(topicRelations.agent_id, agentId))
  const edges = allEdges
    .filter(e => e.from_topic_id === topicId)
    .map(e => ({ target: e.to_topic_id, weight: e.weight }))

  const snapshot: TopicWsSnapshot = {
    id:          t.id,
    title:       updated.title,
    keywords:    updated.keywords,
    agentId,
    weightEdges: edges,
    updatedAt:   Date.now(),
  }
  const wsService = getServiceContainer().resolve('wsService')
  wsService.broadcastAdmin({ type: 'topic_updated', topic: snapshot })
}

// ── 辅助查询 ──────────────────────────────────────────────────────────────

/** 一次查询取 summary + keywords，替代原来两次独立查询 */
async function getAgentSummaryRow(
  agentId: string,
  topicId: string,
): Promise<{ content: string; keywords: string[] } | null> {
  const rows = await db
    .select({ content: topicSummaries.content, keywords: topicSummaries.keywords })
    .from(topicSummaries)
    .where(and(eq(topicSummaries.topic_id, topicId), eq(topicSummaries.agent_id, agentId)))
  if (!rows[0]) return null
  return { content: rows[0].content ?? '', keywords: rows[0].keywords ?? [] }
}

async function getTopicTitle(topicId: string): Promise<string> {
  const rows = await db
    .select({ title: topics.title })
    .from(topics)
    .where(eq(topics.id, topicId))
  return rows[0]?.title ?? ''
}

async function buildSenderNames(msgs: MessageRow[]): Promise<Map<string, string>> {
  const ids = [...new Set(msgs.map(m => m.from_id))]
  if (ids.length === 0) return new Map()
  const rows = await db
    .select({ id: users.id, name: users.name })
    .from(users)
    .where(inArray(users.id, ids))
  return new Map(rows.map(r => [r.id, r.name]))
}
