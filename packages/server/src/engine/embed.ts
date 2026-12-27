/**
 * embed.ts — Embedding 模型调用
 *
 * 调用 embed-service（sentence-transformers/bge-m3）将文本转换为向量。
 * 使用自建微服务代替 Ollama，避免 bge-m3 在 Ollama 上的 NaN bug。
 *
 * 接口：POST {SABIO_ENGINE_EMBED_BASE_URL}  body: { input: string[] }
 *       返回：{ embeddings: number[][] }
 * bge-m3 输出 L2 归一化向量（模长 = 1），欧式距离与余弦距离等价。
 */

import { engineConfig } from '../config/engine.js'
import { engineLog, engineError } from './llm.js'

interface EmbedResponse {
  // 自建 embed-service 格式
  embeddings?: number[][]
  // OpenAI 兼容格式（xinference 等）
  data?: { index: number; embedding: number[] }[]
}

/** 单批最多发多少个文本（防止 chunk 过长导致 GPU OOM） */
const EMBED_BATCH_SIZE = engineConfig.embedBatchSize

export async function callEmbedModel(texts: string | string[]): Promise<number[][]> {
  const inputs = Array.isArray(texts) ? texts : [texts]
  if (inputs.length === 0) return []

  engineLog('embed', '调用 embedding 模型', { model: engineConfig.embedModel, count: inputs.length, batchSize: EMBED_BATCH_SIZE })
  const t0 = Date.now()

  const allEmbeddings: number[][] = []

  for (let i = 0; i < inputs.length; i += EMBED_BATCH_SIZE) {
    const batch = inputs.slice(i, i + EMBED_BATCH_SIZE)

    const res = await fetch(engineConfig.embedBaseUrl, {
      method:  'POST',
      headers: { 'Content-Type': 'application/json' },
      body:    JSON.stringify({ model: engineConfig.embedModel, input: batch }),
    })

    if (!res.ok) {
      const errBody = await res.text()
      const batchNum = Math.floor(i / EMBED_BATCH_SIZE) + 1
      const lengths = batch.map((t, idx) => `[${i + idx}]${t.length}`).join(', ')
      engineError('embed', `batch ${batchNum} 失败 文本长度: ${lengths}`, {})
      throw new Error(`[embed] /api/embed 请求失败 (batch ${batchNum}): ${res.status} ${errBody.slice(0, 300)}`)
    }

    const data = await res.json() as EmbedResponse
    // 兼容自建 embed-service（embeddings[]）和 OpenAI 兼容格式（data[].embedding）
    const batchEmbeddings: number[][] =
      data.embeddings?.length
        ? data.embeddings
        : data.data?.length
          ? data.data.sort((a, b) => a.index - b.index).map(d => d.embedding)
          : []

    if (batchEmbeddings.length === 0) {
      throw new Error(`[embed] 响应格式异常: ${JSON.stringify(data).slice(0, 200)}`)
    }

    if (batchEmbeddings.some(v => v.some(x => isNaN(x)))) {
      engineError('embed', 'embedding 含 NaN，请检查输入文本', { batchStart: i, batchSize: batch.length })
      throw new Error('[embed] embedding 响应含 NaN')
    }

    allEmbeddings.push(...batchEmbeddings)
  }

  engineLog('embed', 'embedding 完成', { count: inputs.length, batches: Math.ceil(inputs.length / EMBED_BATCH_SIZE), ms: Date.now() - t0 })
  return allEmbeddings
}

/**
 * 计算两个向量的余弦相似度。
 * bge-m3 输出已归一化，此函数等价于点积。
 */
export function cosineSimilarity(a: number[], b: number[]): number {
  if (a.length !== b.length) throw new Error('[embed] 向量维度不一致')
  let dot = 0, normA = 0, normB = 0
  for (let i = 0; i < a.length; i++) {
    dot   += a[i] * b[i]
    normA += a[i] * a[i]
    normB += b[i] * b[i]
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB)
  return denom === 0 ? 0 : dot / denom
}
