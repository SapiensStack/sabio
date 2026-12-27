/**
 * 全局引擎 v2
 *
 * 职责（系统级，不属于任何 agent）：
 *   1. 拉取增量消息（UNION：新增量 + 历史噪声点）
 *   2. 预处理：极短消息时间感知合并
 *   3. Embedding 向量化（批量）
 *   4. HDBSCAN 聚类（调 Python 微服务）
 *      - 只含一个种子点的 cluster → 归属该 topic
 *      - 含多个种子点的 cluster → 逐条消息最近邻归属
 *      - 无种子点的 cluster → 新建 topic（调 LLM 生成 title/keywords/summary）
 *      - 噪声点（label = -1）→ 本轮不归属，下次带入
 *   5. 内容更新：调 callContentUpdateModel 更新 topic
 *   6. 回写 messages.topic_id + topic_classified_at，写 topic_participants
 *   7. 刷新客观摘要向量，计算客观关系权重（向量余弦相似度）
 *   8. 更新 __system__ 进度，触发 agent 引擎
 */

import { eq, and, or, isNull, isNotNull, inArray, sql } from 'drizzle-orm'
import pLimit from 'p-limit'
import { nanoid } from 'nanoid'
import db from '../db/index.js'
import {
  messages,
  topics,
  topicParticipants,
  topicSummaries,
  users,
} from '../db/schema.js'
import type { MessageRow } from '../db/schema.js'
import {
  upsertObjectiveSummary,
  getMessageById,
  listGroupMemberIds,
} from '../db/repository.js'
import {
  getSystemIncrementalMessages,
  updateSystemProgress,
} from './conversations.js'
import type { SystemIncrement } from './conversations.js'
import { engineLog, callContentUpdateModel } from './llm.js'
import type { LlmMessage } from './llm.js'
import { engineConfig, relationConfig } from '../config/engine.js'
import { topicRelations } from '../db/schema.js'
import type { TopicWsSnapshot } from '../types.js'
import { getServiceContainer } from '../di/serviceContainer.js'
import { callEmbedModel, cosineSimilarity } from './embed.js'
import { vectorStore } from './vector-store.js'
import type { VectorRecord } from './vector-store.js'

// ── 常量 ──────────────────────────────────────────────────────────────────


// ── 对外接口 ──────────────────────────────────────────────────────────────

export interface GlobalRunResult {
  processedCount: number
}

export async function runGlobalEngine(): Promise<GlobalRunResult> {
  const runId = Date.now().toString(36)

  // ── 步骤 1：拉取增量消息（UNION：新增量 + 历史噪声点）────────────────────
  const increments  = await getSystemIncrementalMessages()
  const allMessages = increments.flatMap(inc => inc.messages)

  engineLog('global', '引擎启动', {
    runId,
    conversationCount: increments.length,
    totalMessages:     allMessages.length,
  })

  if (allMessages.length === 0) {
    engineLog('global', '无增量消息，跳过', { runId })
    return { processedCount: 0 }
  }

  // ── 步骤 2：预处理——极短消息时间感知合并 ────────────────────────────────
  const senderNames  = await buildSenderNames(allMessages)
  const { units: activeUnits } = buildEmbedUnits(allMessages, senderNames)

  engineLog('global', '预处理完成', {
    runId,
    rawMsgCount:    allMessages.length,
    embedUnitCount: activeUnits.length,
  })

  if (activeUnits.length === 0) {
    await updateSystemProgress(increments)
    return { processedCount: allMessages.length }
  }

  // ── 步骤 3：Embedding 向量化（批量）─────────────────────────────────────
  engineLog('global', '步骤3: embedding 向量化', { runId, unitCount: activeUnits.length })

  // 取客观层种子点向量
  const seedRecords: VectorRecord[] = await vectorStore.getAll({ agent_id: null })

  // 批量 embed：消息单元 + 种子点摘要（种子点已有向量直接用，不重算）
  const unitTexts = activeUnits.map(u => u.text)
  const unitVecs  = await callEmbedModel(unitTexts)

  // 组合：[消息单元向量, ...种子点向量]
  const seedVecs     = seedRecords.map(r => r.vector)
  const allVecs      = [...unitVecs, ...seedVecs]
  const msgUnitCount = unitVecs.length
  const seedCount    = seedVecs.length

  engineLog('global', 'embedding 完成', {
    runId, msgUnits: msgUnitCount, seeds: seedCount, total: allVecs.length,
  })

  // ── 步骤 4：HDBSCAN 聚类 ────────────────────────────────────────────────
  engineLog('global', '步骤4: HDBSCAN 聚类', { runId })

  let labels: number[]
  if (allVecs.length < engineConfig.clusterMinSize) {
    // 向量数量不足，全标噪声点
    labels = new Array(allVecs.length).fill(-1)
    engineLog('global', '向量数量不足 min_cluster_size，全标噪声点', {
      runId, count: allVecs.length, minSize: engineConfig.clusterMinSize,
    })
  } else {
    const clusterRes = await fetch(engineConfig.clusterServiceUrl, {
      method:  'POST',
      headers: { 'Content-Type': 'application/json' },
      body:    JSON.stringify({ vectors: allVecs, min_cluster_size: engineConfig.clusterMinSize, min_samples: engineConfig.clusterMinSamples, cluster_selection_epsilon: engineConfig.clusterEpsilon }),
    })
    if (!clusterRes.ok) {
      throw new Error(`[global-runner] HDBSCAN 服务返回 ${clusterRes.status}: ${await clusterRes.text()}`)
    }
    const clusterData = await clusterRes.json() as { labels: number[] }
    labels = clusterData.labels
  }

  // labels 前 msgUnitCount 个对应消息单元，后 seedCount 个对应种子点
  const unitLabels = labels.slice(0, msgUnitCount)
  const seedLabels = labels.slice(msgUnitCount)

  engineLog('global', '聚类完成', {
    runId,
    nClusters: new Set(unitLabels.filter(l => l >= 0)).size,
    nNoise:    unitLabels.filter(l => l === -1).length,
  })

  // ── 步骤 5：归属决策 ─────────────────────────────────────────────────────
  // 分析每个 cluster 包含哪些种子点
  const clusterSeedMap = new Map<number, VectorRecord[]>()  // clusterId → 种子点列表
  for (let i = 0; i < seedLabels.length; i++) {
    const label = seedLabels[i]
    if (label < 0) continue
    if (!clusterSeedMap.has(label)) clusterSeedMap.set(label, [])
    clusterSeedMap.get(label)!.push(seedRecords[i])
  }

  // 按 clusterId 分组消息单元
  const clusterUnitMap = new Map<number, number[]>()  // clusterId → unit 下标列表
  for (let i = 0; i < unitLabels.length; i++) {
    const label = unitLabels[i]
    if (label < 0) continue  // 噪声点本轮跳过
    if (!clusterUnitMap.has(label)) clusterUnitMap.set(label, [])
    clusterUnitMap.get(label)!.push(i)
  }

  // unit 下标 → topicId 的归属结果
  const unitTopicMap = new Map<number, string>()  // unitIdx → topicId

  const changedTopicIds = new Set<string>()  // 本轮新建或更新的 topic
  const newTopicIds     = new Set<string>()  // 本轮新建的 topic（跳过后续 LLM 更新）

  // ── 步骤 5a：归属决策（无 LLM，纯向量计算）────────────────────────────
  // 先把种子点=0 的 cluster 标记为待新建，其余直接归属
  const clustersToCreate: { clusterId: number; unitIdxs: number[]; topicId: string }[] = []

  for (const [clusterId, unitIdxs] of clusterUnitMap) {
    const seeds = clusterSeedMap.get(clusterId) ?? []

    if (seeds.length === 0) {
      // 无种子点 → 预分配 topicId，稍后并发调 LLM
      const topicId = `topic_${nanoid(10)}`
      for (const idx of unitIdxs) unitTopicMap.set(idx, topicId)
      changedTopicIds.add(topicId)
      newTopicIds.add(topicId)
      clustersToCreate.push({ clusterId, unitIdxs, topicId })

    } else if (seeds.length === 1) {
      // 只有一个种子点 → 整个 cluster 归属该 topic
      const topicId = seeds[0].payload.topic_id
      for (const idx of unitIdxs) unitTopicMap.set(idx, topicId)
      changedTopicIds.add(topicId)

    } else {
      // 多个种子点 → 逐条消息最近邻归属
      for (const idx of unitIdxs) {
        const unitVec = unitVecs[idx]
        let   bestTopicId = seeds[0].payload.topic_id
        let   bestScore   = cosineSimilarity(unitVec, seeds[0].vector)
        for (let s = 1; s < seeds.length; s++) {
          const score = cosineSimilarity(unitVec, seeds[s].vector)
          if (score > bestScore) { bestScore = score; bestTopicId = seeds[s].payload.topic_id }
        }
        unitTopicMap.set(idx, bestTopicId)
        changedTopicIds.add(bestTopicId)
      }
    }
  }

  // ── 步骤 5b：并发调 LLM 新建 topic（限并发 3）────────────────────────
  const llmLimit = pLimit(3)

  await Promise.all(clustersToCreate.map(({ unitIdxs, topicId }) =>
    llmLimit(async () => {
      const clusterMessages = unitIdxs.flatMap(i => activeUnits[i].messageIds)
      const llmMessages: LlmMessage[] = allMessages
        .filter(m => clusterMessages.includes(m.id))
        .map(m => ({
          id:        m.id,
          sender:    senderNames.get(m.from_id) ?? m.from_id,
          timestamp: m.created_at,
          content:   m.content,
        }))

      const updateResult = await callContentUpdateModel({
        topicId,
        current:  { title: '', keywords: [], summary: '' },
        messages: llmMessages,
      }, 'global')

      await createTopic(topicId, updateResult.updated.title)
      await upsertObjectiveSummary(topicId, updateResult.updated.summary, updateResult.updated.keywords)

      engineLog('global', '新建 topic', { runId, topicId, title: updateResult.updated.title, unitCount: unitIdxs.length })
      await broadcastTopicEvent('topic_created', topicId, null)
    })
  ))

  // ── 步骤 5c：并发调 LLM 更新已有 topic（限并发 3）────────────────────
  const existingTopicIds = [...changedTopicIds].filter(tid => !newTopicIds.has(tid))

  await Promise.all(existingTopicIds.map(topicId =>
    llmLimit(async () => {
      const newMsgIds = [...unitTopicMap.entries()]
        .filter(([, tid]) => tid === topicId)
        .flatMap(([idx]) => activeUnits[idx].messageIds)

      if (newMsgIds.length === 0) return

      const existing = await getObjectiveSummaryRow(topicId)
      const llmMessages: LlmMessage[] = allMessages
        .filter(m => newMsgIds.includes(m.id))
        .map(m => ({
          id:        m.id,
          sender:    senderNames.get(m.from_id) ?? m.from_id,
          timestamp: m.created_at,
          content:   m.content,
        }))

      const updateResult = await callContentUpdateModel({
        topicId,
        current: {
          title:    existing?.title    ?? '',
          keywords: existing?.keywords ?? [],
          summary:  existing?.summary  ?? '',
        },
        messages: llmMessages,
      }, 'global')

      await db.update(topics)
        .set({ title: updateResult.updated.title, updated_at: Date.now() })
        .where(eq(topics.id, topicId))
      await upsertObjectiveSummary(topicId, updateResult.updated.summary, updateResult.updated.keywords)

      engineLog('global', '更新已有 topic', { runId, topicId, title: updateResult.updated.title })
      await broadcastTopicEvent('topic_updated', topicId, null)
    })
  ))

  // ── 步骤 6：回写 messages.topic_id + topic_classified_at，写 topic_participants ──
  const now = Date.now()

  // 构建 topicId → msgIds 反向映射
  const topicMsgMap = new Map<string, string[]>()
  for (const [unitIdx, topicId] of unitTopicMap) {
    const msgIds = activeUnits[unitIdx].messageIds
    if (!topicMsgMap.has(topicId)) topicMsgMap.set(topicId, [])
    topicMsgMap.get(topicId)!.push(...msgIds)
  }

  // 每个 topic 一条 SQL 批量 update
  for (const [topicId, msgIds] of topicMsgMap) {
    await db.update(messages)
      .set({ topic_id: topicId, topic_classified_at: now })
      .where(inArray(messages.id, msgIds))

    const involvedUserIds = await getInvolvedUserIds(msgIds)
    for (const userId of involvedUserIds) {
      await db.insert(topicParticipants)
        .values({ topic_id: topicId, agent_id: userId, first_seen: now })
        .onDuplicateKeyUpdate({ set: { first_seen: now } })
    }
  }

  engineLog('global', '步骤6: 回写完成', { runId, classifiedUnits: unitTopicMap.size })

  // ── 步骤 7：刷新客观摘要向量 + 计算客观关系权重 ─────────────────────────
  if (changedTopicIds.size > 0) {
    engineLog('global', '步骤7: 刷新向量 + 计算关系权重', { runId, changedCount: changedTopicIds.size })

    // 刷新变动 topic 的客观摘要向量
    for (const topicId of changedTopicIds) {
      const row = await getObjectiveSummaryRow(topicId)
      if (!row?.summary) continue
      const [vec] = await callEmbedModel(row.summary)
      await vectorStore.upsert(
        `${topicId}_objective`,
        vec,
        { topic_id: topicId, agent_id: null },
      )
    }

    // 重新拉取所有 active topic 的客观向量
    const allActiveVecs = await vectorStore.getAll({ agent_id: null })
    const vecMap = new Map(allActiveVecs.map(r => [r.payload.topic_id, r.vector]))

    // 计算关系权重：变动 topic vs 所有其他 + 变动 topic 之间两两
    const changedArr = [...changedTopicIds]
    const minWeight  = relationConfig.similarityBands.weaklyRelated.min

    const edgeTasks: Promise<void>[] = []
    for (const tidA of changedArr) {
      const vecA = vecMap.get(tidA)
      if (!vecA) continue
      for (const [tidB, vecB] of vecMap) {
        if (tidB === tidA) continue
        const weight = cosineSimilarity(vecA, vecB)
        if (weight < minWeight) continue
        edgeTasks.push(upsertObjectiveEdge(tidA, tidB, weight))
        edgeTasks.push(upsertObjectiveEdge(tidB, tidA, weight))
      }
    }
    await Promise.all(edgeTasks)

    engineLog('global', '步骤7: 关系权重计算完成', { runId })
  }

  // ── 步骤 8：更新 __system__ 进度 ────────────────────────────────────────
  await updateSystemProgress(increments)
  engineLog('global', '引擎完成', { runId, processedCount: allMessages.length })
  return { processedCount: allMessages.length }
}

// ── 预处理：按会话分组 + 时间窗口 chunk 切分 ─────────────────────────────

interface EmbedUnit {
  type:            'chunk'
  text:            string
  messageIds:      string[]
  conversationKey: string   // "{kind}:{to_id}"，调试用
}

function buildEmbedUnits(msgs: MessageRow[], senderNames: Map<string, string>): {
  units: EmbedUnit[]
} {
  const SHORT_CHARS  = engineConfig.shortMsgChars
  const CHUNK_WINDOW = engineConfig.chunkWindow
  const CHUNK_MAX    = engineConfig.chunkMaxMsgs

  // ── Step 1：按会话分组，组内保持原始顺序（已按 created_at 升序） ───────
  const convMap = new Map<string, MessageRow[]>()
  for (const m of msgs) {
    const key = `${m.kind}:${m.to_id}`
    if (!convMap.has(key)) convMap.set(key, [])
    convMap.get(key)!.push(m)
  }

  const allUnits: EmbedUnit[] = []

  // ── Step 2：对每个会话切分 chunk ─────────────────────────────────────
  for (const [convKey, convMsgs] of convMap) {
    // 当前 chunk（open 状态）
    let currentChunk:  EmbedUnit | null = null
    // 当前 chunk 最后一条消息的时间戳
    let chunkLastTs:   number           = 0
    // 当前 chunk 的正常消息计数（极短消息不计入，不影响 MAX 判断）
    let chunkNormCount: number          = 0

    for (const m of convMsgs) {
      const text    = m.content.trim()
      const isShort = text.length < SHORT_CHARS
      const sender  = senderNames.get(m.from_id) ?? m.from_id
      const line    = `[${sender}] ${text}`

      // ── 判断是否需要新开 chunk（极短消息和正常消息逻辑相同）──────────────
      const needNewChunk =
        currentChunk === null ||
        (m.created_at - chunkLastTs) >= CHUNK_WINDOW ||
        (!isShort && chunkNormCount >= CHUNK_MAX)  // 极短消息不触发 MAX

      if (needNewChunk) {
        if (currentChunk !== null) allUnits.push(currentChunk)
        currentChunk   = {
          type:            'chunk',
          text:            line,
          messageIds:      [m.id],
          conversationKey: convKey,
        }
        chunkLastTs    = m.created_at
        chunkNormCount = isShort ? 0 : 1
      } else {
        currentChunk!.text += '\n' + line
        currentChunk!.messageIds.push(m.id)
        chunkLastTs    = m.created_at
        if (!isShort) chunkNormCount++
      }
    }

    // 会话结束，关闭最后一个 chunk
    if (currentChunk !== null) allUnits.push(currentChunk)
  }

  // 过滤不达最小消息数的 chunk（主要过滤历史噪声点重入时产生的碎片 chunk）
  const minMsgs = engineConfig.chunkMinMsgs
  const units   = minMsgs > 1 ? allUnits.filter(u => u.messageIds.length >= minMsgs) : allUnits

  return { units }
}
// ── 关系图辅助 ────────────────────────────────────────────────────────────

async function upsertObjectiveEdge(fromId: string, toId: string, weight: number): Promise<void> {
  const now = Date.now()
  await db.insert(topicRelations).values({
    agent_id:       null,
    from_topic_id:  fromId,
    to_topic_id:    toId,
    relation:       'auto',
    weight,
    co_occur_count: 1,
    last_updated:   now,
    created_at:     now,
  }).onDuplicateKeyUpdate({
    set: {
      weight,
      co_occur_count: sql`${topicRelations.co_occur_count} + 1`,
      last_updated:   now,
    }
  })
}

// ── Topic 辅助 ────────────────────────────────────────────────────────────

async function topicExists(topicId: string): Promise<boolean> {
  const rows = await db.select({ id: topics.id }).from(topics).where(eq(topics.id, topicId))
  return rows.length > 0
}

interface ObjectiveSummaryRow {
  title:    string
  keywords: string[] | null
  summary:  string
}

async function getObjectiveSummaryRow(topicId: string): Promise<ObjectiveSummaryRow | null> {
  const topicRow = await db
    .select({ title: topics.title })
    .from(topics)
    .where(eq(topics.id, topicId))
    .then(r => r[0])
  if (!topicRow) return null

  const summaryRow = await db
    .select({ content: topicSummaries.content, keywords: topicSummaries.keywords })
    .from(topicSummaries)
    .where(and(eq(topicSummaries.topic_id, topicId), isNull(topicSummaries.agent_id)))
    .then(r => r[0])

  return {
    title:    topicRow.title,
    keywords: summaryRow?.keywords ?? null,
    summary:  summaryRow?.content ?? '',
  }
}

async function createTopic(topicId: string, title: string): Promise<void> {
  const now = Date.now()
  await db.insert(topics).values({
    id:         topicId,
    title:      title || `话题_${topicId.slice(6, 14)}`,
    status:     'active',
    created_at: now,
    updated_at: now,
  })
}

// ── WS 广播 ───────────────────────────────────────────────────────────────

async function broadcastTopicEvent(
  type:    'topic_created' | 'topic_updated',
  topicId: string,
  agentId: string | null,
): Promise<void> {
  const t = await db
    .select({ id: topics.id, title: topics.title, status: topics.status, updated_at: topics.updated_at })
    .from(topics)
    .where(eq(topics.id, topicId))
    .then(r => r[0])
  if (!t) return

  const summaryRow = await db
    .select({ keywords: topicSummaries.keywords })
    .from(topicSummaries)
    .where(and(eq(topicSummaries.topic_id, topicId), isNull(topicSummaries.agent_id)))
    .then(r => r[0])

  const allEdges = await db
    .select()
    .from(topicRelations)
    .where(isNull(topicRelations.agent_id))
  const edges = allEdges
    .filter(e => e.from_topic_id === topicId)
    .map(e => ({ target: e.to_topic_id, weight: e.weight }))

  const snapshot: TopicWsSnapshot = {
    id:          t.id,
    title:       t.title,
    keywords:    summaryRow?.keywords ?? [],
    agentId,
    weightEdges: edges,
    updatedAt:   t.updated_at,
  }
  const wsService = getServiceContainer().resolve('wsService')
  wsService.broadcastAdmin({ type, topic: snapshot })
}

// ── 辅助函数 ──────────────────────────────────────────────────────────────

async function getInvolvedUserIds(messageIds: string[]): Promise<string[]> {
  if (messageIds.length === 0) return []
  const msgs = await db.select().from(messages).where(inArray(messages.id, messageIds))
  const ids      = new Set<string>()
  const groupIds = new Set<string>()
  for (const msg of msgs) {
    ids.add(msg.from_id)
    if (msg.kind === 'direct') {
      ids.add(msg.to_id)
    } else {
      groupIds.add(msg.to_id)
    }
  }
  for (const gid of groupIds) {
    for (const uid of await listGroupMemberIds(gid)) ids.add(uid)
  }
  return [...ids]
}

async function buildSenderNames(msgs: MessageRow[]): Promise<Map<string, string>> {
  const userIds = [...new Set(msgs.map(m => m.from_id))]
  if (userIds.length === 0) return new Map()
  const rows = await db.select({ id: users.id, name: users.name })
    .from(users)
    .where(inArray(users.id, userIds))
  return new Map(rows.map(r => [r.id, r.name]))
}
