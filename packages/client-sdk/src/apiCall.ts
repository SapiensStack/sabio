import { appendSabioMeta, findSabioMeta, stripSabioMeta } from './messageMeta.js'
import type { ChatMessage, CreatedGroup, SendMessageOptions } from './types.js'

const API_CALL_NAMESPACE = 'api-call'
const API_CALL_GROUP_PREFIX = `${API_CALL_NAMESPACE}-`

/** 生成 API Call 一次性临时群名称。 */
function buildApiCallGroupName(requestId: string): string {
  return `${API_CALL_GROUP_PREFIX}${requestId}`
}

/** 判断群名称是否属于 API Call 一次性临时群。 */
export function isApiCallGroupName(name: string): boolean {
  return name.startsWith(API_CALL_GROUP_PREFIX)
}

/** 调用端的格式解析与校验选项。 */
export interface ApiCallOptions<T = string> {
  /** 被调用的 person 或 agent ID。 */
  to: string
  /** 交给对方现有消息处理器和 LLM 的业务需求。 */
  prompt: string
  /** 期望响应遵循的格式说明。 */
  responseFormat: string
  /** 将文本响应转换为业务结果，默认直接返回文本。 */
  parser?: (content: string) => T | Promise<T>
  /** 校验解析结果；返回字符串表示具体错误。 */
  validator?: (value: T) => boolean | string | void | Promise<boolean | string | void>
  /** 整体响应等待时间，默认 600 秒。 */
  timeoutMs?: number
  /** 格式错误后的最大尝试次数，默认 3 次。 */
  maxAttempts?: number
}

/** 响应格式在限定次数内始终不合法。 */
export class ApiCallFormatError extends Error {
  readonly response: string
  readonly attempts: number

  constructor(message: string, response: string, attempts: number) {
    super(message)
    this.name = 'ApiCallFormatError'
    this.response = response
    this.attempts = attempts
  }
}

/** API 调用超过整体等待时间。 */
export class ApiCallTimeoutError extends Error {
  constructor(groupId: string, timeoutMs: number) {
    super(`API call timeout after ${timeoutMs}ms (groupId=${groupId})`)
    this.name = 'ApiCallTimeoutError'
  }
}

interface PendingCall<T> {
  groupId: string
  requestId: string
  to: string
  prompt: string
  responseFormat: string
  attempt: number
  maxAttempts: number
  parser: (content: string) => T | Promise<T>
  validator?: ApiCallOptions<T>['validator']
  resolve: (value: T) => void
  reject: (error: Error) => void
  timer: ReturnType<typeof setTimeout>
  streamChunks: Map<string, string[]>
}

type SendMessage = (options: SendMessageOptions) => Promise<string>
type CreateGroup = (options: { name: string; memberIds: string[] }) => Promise<CreatedGroup>
type DismissGroup = (groupId: string) => Promise<void>

/**
 * 通过一次性临时群提供并发隔离的 API 调用模式。
 * 被调用方继续使用普通 message 监听器，不需要注册专用处理接口。
 */
export class ApiCallManager {
  private readonly pending = new Map<string, PendingCall<unknown>>()

  constructor(
    private readonly sendMessage: SendMessage,
    private readonly createGroup: CreateGroup,
    private readonly dismissGroup: DismissGroup,
  ) {}

  /**
   * 创建仅包含双方的临时群并发送需求；结束后自动解散群。
   * 格式校验失败时在同一群内发送错误说明，要求对方重新生成。
   */
  async call<T = string>(options: ApiCallOptions<T>): Promise<T> {
    const timeoutMs = options.timeoutMs ?? 600_000
    const maxAttempts = options.maxAttempts ?? 3
    if (timeoutMs <= 0) throw new Error('timeoutMs must be greater than 0')
    if (!Number.isInteger(maxAttempts) || maxAttempts <= 0) {
      throw new Error('maxAttempts must be a positive integer')
    }

    const requestId = ApiCallManager.generateRequestId()
    const group = await this.createGroup({
      name: buildApiCallGroupName(requestId),
      memberIds: [options.to],
    })

    try {
      const result = new Promise<T>((resolve, reject) => {
        const timer = setTimeout(() => {
          this.pending.delete(group.id)
          reject(new ApiCallTimeoutError(group.id, timeoutMs))
        }, timeoutMs)
        const pending: PendingCall<T> = {
          groupId: group.id,
          requestId,
          to: options.to,
          prompt: options.prompt,
          responseFormat: options.responseFormat,
          attempt: 1,
          maxAttempts,
          parser: options.parser ?? ((content: string) => content as T),
          validator: options.validator,
          resolve,
          reject,
          timer,
          streamChunks: new Map(),
        }
        this.pending.set(group.id, pending as PendingCall<unknown>)
      })

      await this.sendCallMessage(group.id, options.to, requestId, 1, options.prompt, options.responseFormat)
      return await result
    } catch (error) {
      this.cancelPending(group.id)
      throw error
    } finally {
      this.pending.delete(group.id)
      // 清理失败不能覆盖已经得到的业务结果或原始调用错误。
      await this.dismissGroup(group.id).catch(() => undefined)
    }
  }

  /**
   * 消费当前调用方临时群内、由目标成员发来的响应。
   * API 请求和格式反馈在被调用方没有 pending 记录，会继续触发普通 message 事件。
   */
  handleIncomingMessage(message: ChatMessage): boolean {
    if (message.kind !== 'group') return false
    const pending = this.pending.get(message.to)
    if (!pending || pending.to !== message.from) return false

    const streamMeta = findSabioMeta(message.content, 'stream', 1)
    if (streamMeta) {
      return this.handleStreamPart(
        pending,
        streamMeta.fields.runId,
        streamMeta.fields.event,
        stripSabioMeta(message.content),
        message.id,
      )
    }
    void this.handleResponse(message, pending).catch(error => {
      this.rejectPending(message.to, ApiCallManager.toError(error))
    })
    return true
  }

  /** 处理普通消息中携带的流式 meta 协议。 */
  private handleStreamPart(
    pending: PendingCall<unknown>,
    runId: string | undefined,
    eventType: string | undefined,
    delta: string,
    sourceMessageId?: string,
  ): boolean {
    if (!runId || !eventType) return false
    if (eventType === 'content_delta') {
      const chunks = pending.streamChunks.get(runId) ?? []
      chunks.push(delta)
      pending.streamChunks.set(runId, chunks)
      return true
    }
    if (eventType === 'run_completed') {
      const chunks = pending.streamChunks.get(runId)
      pending.streamChunks.delete(runId)
      if (chunks) {
        void this.handleResponseContent(chunks.join(''), pending, sourceMessageId).catch(error => {
          this.rejectPending(pending.groupId, ApiCallManager.toError(error))
        })
      }
    }
    return true
  }

  private async handleResponse(message: ChatMessage, pending: PendingCall<unknown>): Promise<void> {
    await this.handleResponseContent(message.content, pending, message.id)
  }

  private async handleResponseContent(
    content: string,
    pending: PendingCall<unknown>,
    sourceMessageId?: string,
  ): Promise<void> {
    try {
      const value = await pending.parser(content)
      const validation = pending.validator ? await pending.validator(value) : undefined
      if (validation === false) throw new Error('response validator returned false')
      if (typeof validation === 'string') throw new Error(validation)
      clearTimeout(pending.timer)
      this.pending.delete(pending.groupId)
      pending.resolve(value)
    } catch (error) {
      const validationError = ApiCallManager.toError(error).message
      if (pending.attempt >= pending.maxAttempts) {
        this.rejectPending(
          pending.groupId,
          new ApiCallFormatError(validationError, content, pending.attempt),
        )
        return
      }

      pending.attempt++
      await this.sendCallMessage(
        pending.groupId,
        pending.to,
        pending.requestId,
        pending.attempt,
        pending.prompt,
        pending.responseFormat,
        validationError,
        sourceMessageId,
      )
    }
  }

  private sendCallMessage(
    groupId: string,
    targetMemberId: string,
    requestId: string,
    attempt: number,
    prompt: string,
    responseFormat: string,
    validationError?: string,
    sourceMessageId?: string,
  ): Promise<string> {
    const sections = [
      `@${targetMemberId}`,
      '[Sabio API Call]',
      `需求：\n${prompt}`,
      `返回格式：\n${responseFormat}`,
    ]
    if (validationError) {
      sections.push(`上次响应格式校验失败：\n${validationError}\n请修正格式后重新返回完整结果。`)
    }
    const content = appendSabioMeta(sections.join('\n\n'), {
      namespace: API_CALL_NAMESPACE,
      fields: { requestId, attempt, kind: validationError ? 'feedback' : 'request' },
    })
    return this.sendMessage({ kind: 'group', to: groupId, content, sourceMessageId })
  }

  private rejectPending(groupId: string, error: Error): void {
    const pending = this.pending.get(groupId)
    if (!pending) return
    clearTimeout(pending.timer)
    this.pending.delete(groupId)
    pending.reject(error)
  }

  private cancelPending(groupId: string): void {
    const pending = this.pending.get(groupId)
    if (!pending) return
    clearTimeout(pending.timer)
    this.pending.delete(groupId)
  }

  private static generateRequestId(): string {
    const randomUuid = globalThis.crypto?.randomUUID?.()
    return randomUuid ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`
  }

  private static toError(error: unknown): Error {
    return error instanceof Error ? error : new Error(String(error))
  }
}
