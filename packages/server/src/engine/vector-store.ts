/**
 * VectorStore — 向量数据库接口抽象
 *
 * 上层引擎代码不直接调任何向量库 SDK，统一走此接口。
 * 切换向量库（如 Qdrant → Weaviate）只需替换实现类。
 *
 * v2 实际用到的操作：
 *   upsert  — 写入/更新摘要向量
 *   getAll  — 按 payload 过滤取出所有匹配向量（聚类种子点 + 关系权重计算）
 *   delete  — topic 归档/删除时清理对应向量
 *
 * search（按相似度排序取 TopK）留作未来语义搜索功能，v2 暂不实现。
 */

import { createHash } from 'node:crypto'
import { engineConfig } from '../config/engine.js'

/**
 * 将任意字符串 id 转成确定性 UUID（基于 MD5）。
 * Qdrant point id 必须是 UUID 或无符号整数，不接受任意字符串。
 */
function toUuid(id: string): string {
  const hash = createHash('md5').update(id).digest('hex')
  return [
    hash.slice(0, 8),
    hash.slice(8, 12),
    hash.slice(12, 16),
    hash.slice(16, 20),
    hash.slice(20, 32),
  ].join('-')
}

// ── 类型定义 ───────────────────────────────────────────────────────────────

export interface VectorPayload {
  topic_id: string
  agent_id: string | null  // null = 客观层；具体值 = 主观层
}

export interface VectorRecord {
  id:      string
  vector:  number[]
  payload: VectorPayload
}

export interface VectorStore {
  /**
   * 写入或更新向量。
   * id 命名规范：`<topicId>_<agentId ?? 'objective'>`
   */
  upsert(id: string, vector: number[], payload: VectorPayload): Promise<void>

  /**
   * 按 payload 过滤取出所有匹配的向量。
   * 用于聚类种子点获取和关系权重计算。
   * filter.agent_id = null  → 客观层
   * filter.agent_id = 'xxx' → 该 agent 主观层
   */
  getAll(filter: { agent_id: string | null }): Promise<VectorRecord[]>

  /**
   * 删除指定 id 的向量。
   * topic 归档/删除时调用。
   */
  delete(id: string): Promise<void>

  /**
   * 删除所有匹配过滤条件的向量。
   * filter 为空对象时删除全部向量（全量清理）。
   * filter.agent_id 指定时仅删除该 agent 的主观向量。
   */
  deleteAll(filter?: { agent_id?: string | null }): Promise<void>
}

// ── Qdrant 实现 ────────────────────────────────────────────────────────────

const COLLECTION = 'topic_vectors'

/**
 * agent_id = null 在 Qdrant payload 过滤里需要特殊处理。
 * Qdrant 支持 is_null 过滤器，无需用占位字符串。
 */
function buildFilter(filter: { agent_id: string | null }) {
  if (filter.agent_id === null) {
    return {
      must: [{ is_null: { key: 'agent_id' } }],
    }
  }
  return {
    must: [{ key: 'agent_id', match: { value: filter.agent_id } }],
  }
}

async function qdrantRequest(
  method:  string,
  path:    string,
  body?:   unknown,
): Promise<unknown> {
  const url = `${engineConfig.vectorDbUrl}${path}`
  const res = await fetch(url, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body:    body ? JSON.stringify(body) : undefined,
  })
  if (!res.ok) {
    const text = await res.text()
    throw new Error(`[vector-store] Qdrant ${method} ${path} failed: ${res.status} ${text}`)
  }
  return res.json()
}

export const qdrantVectorStore: VectorStore = {
  async upsert(id, vector, payload) {
    await qdrantRequest('PUT', `/collections/${COLLECTION}/points`, {
      points: [
        {
          id:      toUuid(id),   // Qdrant 要求 UUID 或无符号整数
          vector:  vector,
          payload: {
            point_key: id,        // 保存原始 id，方便反查
            topic_id:  payload.topic_id,
            agent_id:  payload.agent_id,
          },
        },
      ],
    })
  },

  async getAll(filter) {
    // Qdrant scroll API：分页取出所有匹配点
    const records: VectorRecord[] = []
    let offset: string | null = null

    while (true) {
      const body: Record<string, unknown> = {
        filter:       buildFilter(filter),
        with_vector:  true,
        with_payload: true,
        limit:        100,
      }
      if (offset !== null) body.offset = offset

      const res = await qdrantRequest('POST', `/collections/${COLLECTION}/points/scroll`, body) as {
        result: {
          points: { id: string; vector: number[]; payload: Record<string, unknown> }[]
          next_page_offset: string | null
        }
      }

      for (const p of res.result.points) {
        records.push({
          id:      String(p.id),
          vector:  p.vector,
          payload: {
            topic_id: String(p.payload.topic_id ?? ''),
            agent_id: p.payload.agent_id != null ? String(p.payload.agent_id) : null,
          },
        })
      }

      if (!res.result.next_page_offset) break
      offset = res.result.next_page_offset
    }

    return records
  },

  async delete(id) {
    await qdrantRequest('POST', `/collections/${COLLECTION}/points/delete`, {
      points: [toUuid(id)],
    })
  },

  async deleteAll(filter) {
    if (!filter || Object.keys(filter).length === 0) {
      // 全量清理：删除并重建 collection，效率远高于逐条删除
      await qdrantRequest('DELETE', `/collections/${COLLECTION}`).catch(() => {})
      await qdrantRequest('PUT', `/collections/${COLLECTION}`, {
        vectors: { size: 1024, distance: 'Cosine' },
      })
      // 重建 payload 索引
      for (const field of ['topic_id', 'agent_id']) {
        await qdrantRequest('PUT', `/collections/${COLLECTION}/index`, {
          field_name:   field,
          field_schema: 'keyword',
        })
      }
    } else {
      // 按过滤条件删除
      await qdrantRequest('POST', `/collections/${COLLECTION}/points/delete`, {
        filter: buildFilter(filter as { agent_id: string | null }),
      })
    }
  },
}

// ── 全局单例 ───────────────────────────────────────────────────────────────

/** 当前使用的 VectorStore 实现，切换向量库时替换此处 */
export const vectorStore: VectorStore = qdrantVectorStore
