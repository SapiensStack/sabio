/**
 * 服务端通用 LLM 调用服务。
 *
 * Sabio server 以内部 system 身份通过 SDK callApi 调用指定 Agent，
 * 业务模块只需提供提示词、响应格式及解析校验规则。
 */
import { TeamchatClient } from '@sanguinius/sabio-client-sdk'
import type { ApiCallOptions } from '@sanguinius/sabio-client-sdk'
import { and, eq, isNull } from 'drizzle-orm'
import type { FastifyBaseLogger } from 'fastify'
import pLimit from 'p-limit'
import type { Db } from '../db/index.js'
import { users } from '../db/schema.js'

/** 通用 LLM 服务初始化参数。 */
export interface LlmServiceInitializeOptions {
  serverUrl: string
  systemToken: string
  logger: FastifyBaseLogger
}

/** 通用 LLM 服务依赖。 */
export interface LlmServiceDependencies {
  database: Db
}

/** 业务调用参数，目标 Agent 由服务端统一配置。 */
export type LlmCallOptions<T = string> = Omit<ApiCallOptions<T>, 'to'>

/** 创建服务端通用 LLM 调用服务。 */
export function createLlmService(dependencies: LlmServiceDependencies) {
  const db = dependencies.database
  const llmAgentId = process.env.SABIO_LLM_AGENT_ID?.trim() ?? ''
  const callLimit = pLimit(2)
  let client: TeamchatClient | null = null

  /** 初始化 server 内部 callApi 客户端；未配置 LLM Agent 时保持禁用。 */
  async function initialize(options: LlmServiceInitializeOptions): Promise<void> {
    if (!llmAgentId) {
      options.logger.info('[llm-service] disabled: SABIO_LLM_AGENT_ID is empty')
      return
    }

    const llmAgent = (await db.select({ id: users.id })
      .from(users)
      .where(and(eq(users.id, llmAgentId), eq(users.kind, 'agent'), isNull(users.deleted_at)))
      .limit(1))[0]
    if (!llmAgent) {
      throw new Error(`Configured LLM agent not found: ${llmAgentId}`)
    }

    const nextClient = new TeamchatClient({
      serverUrl: options.serverUrl,
      reconnect: {},
      logPrefix: '[llm-service]',
    })
    await nextClient.restoreSession(options.systemToken)
    await nextClient.connect()
    client = nextClient
    options.logger.info({ llmAgentId }, '[llm-service] callApi client connected')
  }

  /** 关闭内部 WebSocket 客户端。 */
  function shutdown(): void {
    client?.disconnect()
    client = null
  }

  /** 判断通用 LLM 服务当前是否可调用。 */
  function isAvailable(): boolean {
    return Boolean(llmAgentId && client)
  }

  /** 调用统一配置的 LLM Agent，并复用 SDK 的解析、校验、重试与超时能力。 */
  async function call<T = string>(options: LlmCallOptions<T>): Promise<T> {
    return callLimit(async () => {
      if (!llmAgentId) throw new Error('LLM service is disabled: SABIO_LLM_AGENT_ID is empty')
      if (!client) throw new Error('LLM service client is not initialized')
      return client.api.call<T>({ ...options, to: llmAgentId })
    })
  }

  return {
    initialize,
    shutdown,
    isAvailable,
    call,
  }
}

/** 通用 LLM 调用服务类型。 */
export type LlmService = ReturnType<typeof createLlmService>
