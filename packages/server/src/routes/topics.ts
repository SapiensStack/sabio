/**
 * Topic 相关接口（P0）
 *
 * POST /api/topics/summarize-now   手动触发当前 agent 的增量摘要
 * GET  /api/topics/:topicId/summary 读取当前 agent 的 Topic 最新摘要
 */

import type { FastifyInstance } from 'fastify'
import { eq, and, isNull, sql, desc, isNotNull } from 'drizzle-orm'
import db from '../db/index.js'
import { topics, topicSummaries, topicParticipants, topicRelations, messages, users, conversationSummaryProgress } from '../db/schema.js'
import { runGlobalEngine } from '../engine/global-runner.js'
import { runAgentEngine } from '../engine/agent-runner.js'
import { relationConfig } from '../config/engine.js'
import { vectorStore } from '../engine/vector-store.js'

interface TopicMessagesQuery {
  page?:  string
  limit?: string
}

interface TopicParams {
  topicId: string
}

interface RelationsQuery {
  limit?: string
}

interface GraphQuery {
  agentId?: string
}

export default async function topicRoutes(fastify: FastifyInstance): Promise<void> {
  // GET /admin/topics/config
  // 返回摘要引擎的相似度档位配置（供前端图例渲染使用）
  fastify.get(
    '/admin/topics/config',
    { onRequest: [fastify.authenticateAdmin] },
    async (_req, reply) => {
      return reply.code(200).send({
        similarityBands: relationConfig.similarityBands,
      })
    }
  )

  // GET /admin/topics/graph?agentId=__system__
  // 返回全部 topic 节点和关系边（客观图 / 主观图）
  fastify.get<{ Querystring: GraphQuery }>(
    '/admin/topics/graph',
    { onRequest: [fastify.authenticateAdmin] },
    async (req, reply) => {
      const { agentId = '__system__' } = req.query
      const isSystem = agentId === '__system__'

      // 客观图：所有 active topic；主观图：仅该 agent 参与过的 topic
      // keywords/summary 均从 topic_summaries 按客观/主观分层查
      const topicRows = isSystem
        ? await db
            .select({ id: topics.id, title: topics.title, status: topics.status, created_at: topics.created_at, updated_at: topics.updated_at })
            .from(topics)
            .where(eq(topics.status, 'active'))
        : await db
            .select({ id: topics.id, title: topics.title, status: topics.status, created_at: topics.created_at, updated_at: topics.updated_at })
            .from(topics)
            .innerJoin(topicParticipants, and(eq(topicParticipants.topic_id, topics.id), eq(topicParticipants.agent_id, agentId)))
            .where(eq(topics.status, 'active'))

      // 每个 topic 的消息数 + summary + keywords（按客观/主观分层）
      const nodes = await Promise.all(topicRows.map(async (t: { id: string; title: string; status: string }) => {
        const countRow = (await db
          .select({ count: sql<number>`COUNT(*)`.as('count') })
          .from(messages)
          .where(eq(messages.topic_id, t.id)))[0]
        const summaryRow = (await db
          .select({ content: topicSummaries.content, keywords: topicSummaries.keywords })
          .from(topicSummaries)
          .where(
            isSystem
              ? and(eq(topicSummaries.topic_id, t.id), isNull(topicSummaries.agent_id))
              : and(eq(topicSummaries.topic_id, t.id), eq(topicSummaries.agent_id, agentId))
          ))[0]
        return {
          id:           t.id,
          title:        t.title,
          keywords:     summaryRow?.keywords ?? [],
          summary:      summaryRow?.content ?? '',
          messageCount: countRow?.count ?? 0,
          status:       t.status,
        }
      }))

      // 查询关系边
      const edgeRows = isSystem
        ? await db.select().from(topicRelations).where(isNull(topicRelations.agent_id))
        : await db.select().from(topicRelations).where(eq(topicRelations.agent_id, agentId))

      // 去重双向边：A→B 和 B→A 只保留一条（取较大权重）
      const edgeMap = new Map<string, { source: string; target: string; weight: number; relation: string }>()
      for (const e of edgeRows) {
        const key = [e.from_topic_id, e.to_topic_id].sort().join('|')
        const existing = edgeMap.get(key)
        if (!existing || e.weight > existing.weight) {
          edgeMap.set(key, { source: e.from_topic_id, target: e.to_topic_id, weight: e.weight, relation: e.relation })
        }
      }
      const edges = [...edgeMap.values()]

      return reply.code(200).send({ nodes, edges })
    }
  )

  // POST /admin/topics/refresh?agentId=__system__|<agentId>
  // Admin 手动触发摘要引擎并通过 WS 推送变更
  fastify.post<{ Querystring: GraphQuery }>(
    '/admin/topics/refresh',
    { onRequest: [fastify.authenticateAdmin] },
    async (req, reply) => {
      const { agentId = '__system__' } = req.query
      const isSystem = agentId === '__system__'

      // 先验证 agentId（避免无效请求触发引擎）
      if (!isSystem) {
        const u = (await db.select({ kind: users.kind }).from(users).where(eq(users.id, agentId)))[0]
        if (!u) return reply.code(404).send({ error: 'Agent not found' })
        if (u.kind !== 'agent') return reply.code(400).send({ error: 'Only agent accounts support subjective graph' })
      }

      // 跑全局引擎（Topic 发现 + 消息归属）
      const globalResult = await runGlobalEngine()

      let agentResult = { processedCount: 0 }
      if (!isSystem) {
        agentResult = await runAgentEngine(agentId)
      }

      return reply.code(200).send({
        globalProcessed: globalResult.processedCount,
        agentProcessed:  agentResult.processedCount,
      })
    }
  )

  // GET /topics/:topicId/relations
  // 查询当前 agent 的 Topic 关系边（直接邻居）
  fastify.get<{ Params: TopicParams; Querystring: RelationsQuery }>(
    '/topics/:topicId/relations',
    { onRequest: [fastify.authenticate] },
    async (req, reply) => {
      const agentId = req.user.sub
      const { topicId } = req.params
      const limit = Math.min(parseInt(req.query.limit ?? '20') || 20, 100)

      // 校验 Topic 存在且当前 agent 可见
      const topic = (await db.select().from(topics).where(eq(topics.id, topicId)))[0]
      if (!topic) return reply.code(404).send({ error: 'Topic not found' })

      const participant = (await db
        .select()
        .from(topicParticipants)
        .where(and(eq(topicParticipants.topic_id, topicId), eq(topicParticipants.agent_id, agentId))))[0]
      if (!participant) return reply.code(403).send({ error: 'Topic not visible to this agent' })

      // 取从此 Topic 出发的关系边
      const edges = await db
        .select({
          to_topic_id:  topicRelations.to_topic_id,
          relation:     topicRelations.relation,
          weight:       topicRelations.weight,
          last_updated: topicRelations.last_updated,
        })
        .from(topicRelations)
        .where(and(eq(topicRelations.agent_id, agentId), eq(topicRelations.from_topic_id, topicId)))
        .limit(limit)

      // 拼接 to_topic 的 title
      const enriched = await Promise.all(edges.map(async (e: { to_topic_id: string; relation: string; weight: number; last_updated: number }) => {
        const t = (await db.select({ title: topics.title }).from(topics).where(eq(topics.id, e.to_topic_id)))[0]
        return { ...e, to_topic_title: t?.title ?? null }
      }))

      return reply.code(200).send({
        topic_id:  topicId,
        relations: enriched,
      })
    }
  )

  // POST /topics/summarize-now
  // 先触发全局引擎（Topic 发现 + 消息归属），完成后触发当前 agent 的摘要引擎
  // 返回 agent 摘要引擎消化的消息条数
  fastify.post(
    '/topics/summarize-now',
    { onRequest: [fastify.authenticate] },
    async (req, reply) => {
      const agentId = req.user.sub
      // 全局引擎先跑：Topic 发现 + 消息归属
      await runGlobalEngine()
      // 再跑当前 agent 的摘要引擎：生成主观摘要 + 主观关系图
      const agentResult = await runAgentEngine(agentId)
      return reply.code(200).send({ processedCount: agentResult.processedCount })
    }
  )

  // GET /topics/:topicId/summary
  // 返回当前 agent 对指定 Topic 的最新摘要
  fastify.get<{ Params: TopicParams }>(
    '/topics/:topicId/summary',
    { onRequest: [fastify.authenticate] },
    async (req, reply) => {
      const agentId = req.user.sub
      const { topicId } = req.params

      // 校验 Topic 存在且当前 agent 可见
      const topic = (await db
        .select()
        .from(topics)
        .where(eq(topics.id, topicId)))[0]
      if (!topic) return reply.code(404).send({ error: 'Topic not found' })

      const participant = (await db
        .select()
        .from(topicParticipants)
        .where(and(eq(topicParticipants.topic_id, topicId), eq(topicParticipants.agent_id, agentId))))[0]
      if (!participant) return reply.code(403).send({ error: 'Topic not visible to this agent' })

      const summary = (await db
        .select()
        .from(topicSummaries)
        .where(and(eq(topicSummaries.topic_id, topicId), eq(topicSummaries.agent_id, agentId))))[0]

      return reply.code(200).send({
        topic_id:    topic.id,
        title:       topic.title,
        summary:     summary?.content ?? null,
        version:     summary?.version ?? 0,
        updated_at:  summary?.updated_at ?? null,
      })
    }
  )

  // GET /admin/topics/:topicId/messages?page=1&limit=20
  // 返回该 topic 下的消息列表（分页）
  fastify.get<{ Params: TopicParams; Querystring: TopicMessagesQuery }>(
    '/admin/topics/:topicId/messages',
    { onRequest: [fastify.authenticateAdmin] },
    async (req, reply) => {
      const { topicId } = req.params
      const page  = Math.max(1, parseInt(req.query.page  ?? '1')  || 1)
      const limit = Math.min(50, Math.max(1, parseInt(req.query.limit ?? '20') || 20))
      const offset = (page - 1) * limit

      const topic = (await db.select({ id: topics.id, title: topics.title })
        .from(topics).where(eq(topics.id, topicId)))[0]
      if (!topic) return reply.code(404).send({ error: 'Topic not found' })

      const total = (await db
        .select({ count: sql<number>`COUNT(*)`.as('count') })
        .from(messages).where(eq(messages.topic_id, topicId)))[0]?.count ?? 0

      const rows = await db
        .select({
          id:         messages.id,
          kind:       messages.kind,
          from_id:    messages.from_id,
          to_id:      messages.to_id,
          content:    messages.content,
          created_at: messages.created_at,
        })
        .from(messages)
        .where(eq(messages.topic_id, topicId))
        .orderBy(desc(messages.created_at))
        .limit(limit)
        .offset(offset)

      // 拼接发送者名称
      const enriched = await Promise.all(rows.map(async (r: { id: string; kind: string; from_id: string; to_id: string; content: string; created_at: number }) => {
        const fromUser = (await db.select({ name: users.name }).from(users).where(eq(users.id, r.from_id)))[0]
        return { ...r, from_name: fromUser?.name ?? r.from_id }
      }))

      return reply.code(200).send({
        topic_id: topicId,
        title:    topic.title,
        total,
        page,
        limit,
        pages:    Math.ceil(total / limit),
        messages: enriched,
      })
    }
  )

  // DELETE /admin/topics/all?agentId=__system__|<agentId>
  // 清理 topic 数据（危险操作，需 admin 权限）
  //
  // agentId=__system__（默认）—全量清理：
  //   topics、topic_participants、topic_summaries、topic_relations、conversation_summary_progress
  //   messages.topic_id 回写为 NULL（消息本身保留）
  //
  // agentId=<id>（主观认知）—仅清理该 agent 的主观数据：
  //   topic_summaries、topic_relations、topic_participants、conversation_summary_progress
  fastify.delete<{ Querystring: GraphQuery }>(
    '/admin/topics/all',
    { onRequest: [fastify.authenticateAdmin] },
    async (req, reply) => {
      const { agentId = '__system__' } = req.query
      const isSystem = agentId === '__system__'

      if (isSystem) {
        // 全量清理
        await db.update(messages).set({ topic_id: null, topic_classified_at: null })
        await db.delete(conversationSummaryProgress)
        await db.delete(topicRelations)
        await db.delete(topicSummaries)
        await db.delete(topicParticipants)
        await db.delete(topics)
        // 清理向量数据库：删除所有向量
        await vectorStore.deleteAll()
      } else {
        // 仅清理指定 agent 的主观数据
        await db.delete(conversationSummaryProgress).where(eq(conversationSummaryProgress.agent_id, agentId))
        await db.delete(topicRelations).where(eq(topicRelations.agent_id, agentId))
        await db.delete(topicSummaries).where(eq(topicSummaries.agent_id, agentId))
        await db.delete(topicParticipants).where(eq(topicParticipants.agent_id, agentId))
        // 清理向量数据库：删除该 agent 的主观向量
        await vectorStore.deleteAll({ agent_id: agentId })
      }

      return reply.code(200).send({ ok: true })
    }
  )
}

