/**
 * 摘要引擎配置
 *
 * 所有参数必须通过环境变量提供（.env.dev 或 .env.prod），
 * 启动时通过 --env-file 加载，缺少必填项则启动失败。
 *
 * 开发环境：packages/server/.env.dev
 * 生产环境：packages/server/.env.prod
 *
 * 模型 Provider：
 *   ollama    — 本地 Ollama，走 OpenAI 兼容接口（/chat/completions）
 *   anthropic — Anthropic Messages API（需配置 API Key）
 */

function required(key: string): string {
  const v = process.env[key]
  if (v === undefined || v === '') throw new Error(`[config] 缺少必填环境变量: ${key}`)
  return v
}

function optional(key: string): string | undefined {
  const v = process.env[key]
  return v === '' ? undefined : v
}

function int(key: string): number {
  const v = required(key)
  const n = parseInt(v, 10)
  if (isNaN(n)) throw new Error(`[config] 环境变量 ${key} 不是有效整数: "${v}"`)
  return n
}

function float(key: string): number {
  const v = required(key)
  const n = parseFloat(v)
  if (isNaN(n)) throw new Error(`[config] 环境变量 ${key} 不是有效浮点数: "${v}"`)
  return n
}

function str(key: string): string {
  return required(key)
}


export type ModelProvider = 'ollama' | 'anthropic'

function provider(key: string): ModelProvider {
  const v = required(key)
  if (v !== 'ollama' && v !== 'anthropic') {
    throw new Error(`[config] 环境变量 ${key} 必须为 ollama 或 anthropic，当前值: "${v}"`)
  }
  return v
}

// ── 摘要引擎 ───────────────────────────────────────────────

export const engineConfig = {
  /**
   * 摘要引擎起始时间戳（Unix 毫秒）。
   * 0 表示从头分析所有消息；设为上线时间点可跳过历史消息。
   */
  startTimestamp:    int('SABIO_ENGINE_START_TIMESTAMP'),
  /** 累积多少条全局新消息触发自动摘要 */
  triggerCount:      int('SABIO_ENGINE_TRIGGER_COUNT'),
  /** 摘要模型 provider：ollama | anthropic */
  modelProvider:     provider('SABIO_ENGINE_MODEL_PROVIDER'),
  /** 摘要模型名称 */
  model:             str('SABIO_ENGINE_MODEL'),
  /** 摘要模型 API 地址（ollama 时必填，anthropic 时忽略） */
  modelBaseUrl:      optional('SABIO_ENGINE_MODEL_BASE_URL'),
  /** 摘要模型 API Key（anthropic 时必填，ollama 时忽略） */
  modelApiKey:       optional('SABIO_ENGINE_MODEL_API_KEY'),
  // ── v2：embedding + 聚类 相关配置 ──────────────────────────────────────

  /** Embedding 模型名称（Ollama） */
  embedModel:          str('SABIO_ENGINE_EMBED_MODEL'),
  /** 单批 embedding 请求的最大文本数，防止请求过大导致 GPU OOM */
  embedBatchSize:   int('SABIO_ENGINE_EMBED_BATCH_SIZE'),
  /** Embedding 模型接口地址 */
  embedBaseUrl:        str('SABIO_ENGINE_EMBED_BASE_URL'),
  /** Qdrant 向量数据库地址 */
  vectorDbUrl:         str('SABIO_ENGINE_VECTOR_DB_URL'),
  /** HDBSCAN Python 微服务地址 */
  clusterServiceUrl:   str('SABIO_ENGINE_CLUSTER_SERVICE_URL'),
  /** HDBSCAN min_cluster_size */
  clusterMinSize:      int('SABIO_ENGINE_CLUSTER_MIN_SIZE'),
  /** HDBSCAN min_samples（控制噪声灵敏度，默认等于 clusterMinSize） */
  clusterMinSamples:   int('SABIO_ENGINE_CLUSTER_MIN_SAMPLES'),
  /** HDBSCAN cluster_selection_epsilon：强制合并距离 < epsilon 的子簇，减少噪声点；0.0 表示不启用 */
  clusterEpsilon:      float('SABIO_ENGINE_CLUSTER_EPSILON'),
  /** 极短消息字符数阈值（小于此值视为极短消息，合并到相邻 chunk） */
  shortMsgChars:    int('SABIO_ENGINE_SHORT_MSG_CHARS'),
  /**
   * Chunk 切分时间窗口（毫秒）。
   * 同一会话内，相邻消息时间间隔超过此值则切分新 chunk。
   */
  chunkWindow:      int('SABIO_ENGINE_CHUNK_WINDOW'),
  /**
   * 单个 chunk 的最大正常消息数量。
   * 极短消息合并时可超出此限制。
   */
  chunkMaxMsgs:     int('SABIO_ENGINE_CHUNK_MAX_MSGS'),
  /**
   * 单 chunk 的最小消息数量。
   * 不达到此阈值的 chunk 被丢弃，不参与 embedding 和聚类。
   * 主要用于过滤历史噪声点重入时产生的碎片化 chunk。
   */
  chunkMinMsgs:     int('SABIO_ENGINE_CHUNK_MIN_MSGS'),
  /** 单批传给 LLM 的最大消息数，超出时分批迭代调用，防止 token 爆发 */
  llmBatchSize:     int('SABIO_ENGINE_LLM_BATCH_SIZE'),

} as const

// ── Topic 关系图 ────────────────────────────────────────────

export const relationConfig = {
  /**
   * 相似度档位定义，从环境变量读取边界值。
   * sameEvent.min 同时作为 Topic 归属合并阈值。
   * 修改时确保各档位连续且不重叠。
   */
  similarityBands: {
    /** 同一件事（归属合并区间） */
    sameEvent:     { min: float('SABIO_SIMILARITY_SAME_EVENT_MIN'),     max: 1.0 },
    /** 高度相关：同一领域或有直接因果/依赖关系 */
    highlyRelated: { min: float('SABIO_SIMILARITY_HIGHLY_RELATED_MIN'), max: float('SABIO_SIMILARITY_SAME_EVENT_MIN') },
    /** 中度相关：有共同背景或间接关联 */
    mediumRelated: { min: float('SABIO_SIMILARITY_MEDIUM_RELATED_MIN'), max: float('SABIO_SIMILARITY_HIGHLY_RELATED_MIN') },
    /** 弱相关：偶有交集但本质上是不同的事 */
    weaklyRelated: { min: float('SABIO_SIMILARITY_WEAKLY_RELATED_MIN'), max: float('SABIO_SIMILARITY_MEDIUM_RELATED_MIN') },
    /** 完全无关 */
    unrelated:     { min: 0.0,                                    max: float('SABIO_SIMILARITY_WEAKLY_RELATED_MIN') },
  },
} as const
