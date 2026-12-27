/**
 * 飞书 Agent bot 身份验证服务。
 *
 * 目标 bot 创建仅包含自身与 Sabio 主 bot 的一次性验证群并发送签名挑战，
 * Sabio 主应用从飞书服务端消息事件读取发送方 unionId，完成可信绑定后解散验证群。
 */
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import { EventDispatcher, WSClient } from '@larksuiteoapi/node-sdk'
import { nanoid } from 'nanoid'
import { feishuAdapter } from '../feishuChannelAdapter.js'
import { bindAgentFeishuBotIdentity, findAgentFeishuBinding } from '../../../../db/repository.js'

const CHALLENGE_PREFIX = 'sabio://feishu-bot-bind/v1'
const CHALLENGE_TTL_MS = 60_000
const SESSION_RETENTION_MS = 10 * 60_000
const MAIN_CONNECTION_TIMEOUT_MS = 15_000
const CHALLENGE_SEND_MAX_ATTEMPTS = 3

export type FeishuBotIdentityStatus =
  | 'preparing'
  | 'sending'
  | 'waiting_reply'
  | 'completed'
  | 'timeout'
  | 'cancelled'
  | 'failed'

/** 可安全返回管理端的验证状态。 */
export interface FeishuBotIdentitySnapshot {
  verificationId: string
  agentId: string
  appId: string
  status: FeishuBotIdentityStatus
  expiresAt: number
  botUnionIdMasked?: string
  errorCode?: string
  errorMessage?: string
  createdAt: number
  updatedAt: number
}

interface HandshakeSession extends FeishuBotIdentitySnapshot {
  nonce: string
  signature: string
  verificationChatId?: string
  completion: Promise<void>
  resolveCompletion: () => void
  rejectCompletion: (error: Error) => void
  finished: Promise<void>
  resolveFinished: () => void
  cleanupTimer?: NodeJS.Timeout
}

/** 可由管理接口稳定映射的身份验证错误。 */
export class FeishuBotIdentityError extends Error {
  constructor(
    message: string,
    readonly statusCode: number,
    readonly errorCode: string,
  ) {
    super(message)
    this.name = 'FeishuBotIdentityError'
  }
}

/** 对 unionId 做日志和页面展示脱敏。 */
export function maskFeishuBotUnionId(unionId: string): string {
  if (unionId.length <= 8) return '***'
  return `${unionId.slice(0, 4)}...${unionId.slice(-4)}`
}

class FeishuBotIdentityHandshakeService {
  private readonly sessions = new Map<string, HandshakeSession>()
  private readonly activeSessionByAgent = new Map<string, string>()
  private mainWsClient: WSClient | null = null
  private mainOnline = false
  private mainStartPromise: Promise<void> | null = null

  /** 创建验证任务；同一 Agent 的活动任务直接复用，避免重复建群和发消息。 */
  async createVerification(agentId: string): Promise<FeishuBotIdentitySnapshot> {
    const activeId = this.activeSessionByAgent.get(agentId)
    if (activeId) {
      const active = this.sessions.get(activeId)
      if (active && !this.isTerminal(active.status)) return this.toSnapshot(active)
    }

    const binding = await findAgentFeishuBinding(agentId)
    if (!binding) {
      throw new FeishuBotIdentityError('Feishu binding not found', 404, 'FEISHU_BINDING_NOT_FOUND')
    }

    let resolveCompletion!: () => void
    let rejectCompletion!: (error: Error) => void
    let resolveFinished!: () => void
    const completion = new Promise<void>((resolve, reject) => {
      resolveCompletion = resolve
      rejectCompletion = reject
    })
    // 失败可能发生在执行协程开始等待 completion 之前，预挂 catch 避免未处理拒绝。
    void completion.catch(() => undefined)
    const finished = new Promise<void>(resolve => { resolveFinished = resolve })
    const now = Date.now()
    const verificationId = `fbv_${nanoid(20)}`
    const nonce = randomBytes(16).toString('base64url')
    const expiresAt = now + CHALLENGE_TTL_MS
    const signature = this.signChallenge({
      verificationId,
      agentId,
      appId: binding.external_id,
      nonce,
      expiresAt,
    })
    const session: HandshakeSession = {
      verificationId,
      agentId,
      appId: binding.external_id,
      status: 'preparing',
      expiresAt,
      createdAt: now,
      updatedAt: now,
      nonce,
      signature,
      completion,
      resolveCompletion,
      rejectCompletion,
      finished,
      resolveFinished,
    }
    this.sessions.set(verificationId, session)
    this.activeSessionByAgent.set(agentId, verificationId)
    console.info('[feishuBotIdentity.challenge.created]', { verificationId, agentId, appId: binding.external_id })
    void this.runVerification(session)
    return this.toSnapshot(session)
  }

  /** 查询指定 Agent 的验证任务，禁止跨 Agent 读取。 */
  getVerification(verificationId: string, agentId: string): FeishuBotIdentitySnapshot {
    const session = this.sessions.get(verificationId)
    if (!session || session.agentId !== agentId) {
      throw new FeishuBotIdentityError(
        'Feishu bot identity verification not found',
        404,
        'FEISHU_BOT_IDENTITY_VERIFICATION_NOT_FOUND',
      )
    }
    return this.toSnapshot(session)
  }

  /** 创建或复用验证任务并等待最终结果，供扫码注册流程串联使用。 */
  async verifyAndWait(agentId: string): Promise<FeishuBotIdentitySnapshot> {
    const snapshot = await this.createVerification(agentId)
    const session = this.sessions.get(snapshot.verificationId)
    if (!session) {
      throw new FeishuBotIdentityError(
        'Feishu bot identity verification not found',
        404,
        'FEISHU_BOT_IDENTITY_VERIFICATION_NOT_FOUND',
      )
    }
    await session.finished
    if (session.status !== 'completed') {
      throw new FeishuBotIdentityError(
        session.errorMessage ?? 'Feishu bot identity verification failed',
        session.status === 'timeout' ? 504 : 409,
        session.errorCode ?? 'FEISHU_BOT_IDENTITY_FAILED',
      )
    }
    return this.toSnapshot(session)
  }

  /** 取消指定 Agent 的活动挑战，使注册取消后不会继续写入身份。 */
  cancelActiveVerification(agentId: string): void {
    const verificationId = this.activeSessionByAgent.get(agentId)
    const session = verificationId ? this.sessions.get(verificationId) : undefined
    if (!session || this.isTerminal(session.status)) return
    this.updateSession(session, {
      status: 'cancelled',
      errorCode: 'FEISHU_BOT_IDENTITY_CANCELLED',
      errorMessage: 'Feishu bot identity verification was cancelled',
    })
    session.rejectCompletion(new FeishuBotIdentityError(
      'Feishu bot identity verification was cancelled',
      409,
      'FEISHU_BOT_IDENTITY_CANCELLED',
    ))
  }

  /** 关闭主应用连接并使所有活动验证失败。 */
  closeAll(): void {
    try {
      this.mainWsClient?.close({ force: true })
    } catch {
      // 关闭阶段忽略 SDK 异常。
    }
    this.mainWsClient = null
    this.mainOnline = false
    this.mainStartPromise = null
    for (const session of this.sessions.values()) {
      if (!this.isTerminal(session.status)) session.rejectCompletion(new Error('Server shutting down'))
      if (session.cleanupTimer) clearTimeout(session.cleanupTimer)
    }
    this.sessions.clear()
    this.activeSessionByAgent.clear()
  }

  /** 执行验证群创建、挑战发送、回复等待与临时资源清理。 */
  private async runVerification(session: HandshakeSession): Promise<void> {
    try {
      await this.ensureMainConnection()
      if (this.isTerminal(session.status)) return
      const entry = await feishuAdapter.botManager.getEntry(session.agentId)
      if (!entry || entry.appId !== session.appId) {
        throw new FeishuBotIdentityError(
          'Agent Feishu bot is not online',
          409,
          'FEISHU_AGENT_BOT_OFFLINE',
        )
      }

      this.updateSession(session, { status: 'sending' })
      const messageId = await this.sendChallengeWithRetry(session, entry.httpClient)
      this.updateSession(session, { status: 'waiting_reply' })
      console.info('[feishuBotIdentity.challenge.sent]', {
        verificationId: session.verificationId,
        agentId: session.agentId,
        messageId,
      })
      await this.withTimeout(session.completion, Math.max(1, session.expiresAt - Date.now()))
    } catch (error) {
      if (!this.isTerminal(session.status)) {
        const timedOut = error instanceof FeishuBotIdentityError
          ? error.errorCode === 'FEISHU_BOT_IDENTITY_TIMEOUT'
          : Date.now() >= session.expiresAt
        this.updateSession(session, {
          status: timedOut ? 'timeout' : 'failed',
          errorCode: error instanceof FeishuBotIdentityError
            ? error.errorCode
            : timedOut
              ? 'FEISHU_BOT_IDENTITY_TIMEOUT'
              : 'FEISHU_BOT_IDENTITY_FAILED',
          errorMessage: error instanceof Error ? error.message : 'Feishu bot identity verification failed',
        })
        const eventName = timedOut
          ? 'feishuBotIdentity.challenge.timeout'
          : session.errorCode === 'FEISHU_BOT_UNION_ID_ALREADY_BOUND'
            ? 'feishuBotIdentity.challenge.conflict'
            : 'feishuBotIdentity.challenge.failed'
        console.warn(`[${eventName}]`, {
          verificationId: session.verificationId,
          agentId: session.agentId,
          errorCode: session.errorCode,
        })
      }
    } finally {
      await this.cleanupVerificationChat(session)
      this.finishSession(session)
    }
  }

  /** 建立仅处理身份挑战消息的 Sabio 主应用长连接。 */
  private async ensureMainConnection(): Promise<void> {
    if (this.mainOnline) return
    if (!this.mainStartPromise) {
      const { appId, appSecret } = this.requireMainCredentials()
      const dispatcher = new EventDispatcher({}).register({
        'im.message.receive_v1': async data => this.handleMainAppMessage(data),
      })
      this.mainWsClient = new WSClient({
        appId,
        appSecret,
        autoReconnect: true,
        onReady: () => {
          this.mainOnline = true
          console.info('[feishuBotIdentity] main app connection online', { appId })
        },
        onError: error => {
          this.mainOnline = false
          console.error('[feishuBotIdentity] main app connection error', error)
        },
        onReconnecting: () => { this.mainOnline = false },
        onReconnected: () => { this.mainOnline = true },
      })
      this.mainStartPromise = this.mainWsClient.start({ eventDispatcher: dispatcher })
        .then(() => undefined)
        .catch(error => {
          this.mainStartPromise = null
          console.error('[feishuBotIdentity] main app connection start failed', error)
        })
    }
    await this.waitForMainOnline(MAIN_CONNECTION_TIMEOUT_MS)
  }

  /** 处理主应用收到的 bot 挑战消息，普通聊天消息不会进入 Sabio 入站链路。 */
  private async handleMainAppMessage(
    data: Parameters<NonNullable<import('@larksuiteoapi/node-sdk').EventHandles['im.message.receive_v1']>>[0],
  ): Promise<void> {
    if (data.sender.sender_type !== 'bot') return
    const unionId = data.sender.sender_id?.union_id
    if (!unionId) return
    const challenge = this.parseChallenge(data.message.content)
    if (!challenge) return

    const session = this.sessions.get(challenge.verificationId)
    if (!session || this.isTerminal(session.status) || Date.now() > session.expiresAt) return
    if (!session.verificationChatId || data.message.chat_id !== session.verificationChatId) return
    if (challenge.nonce !== session.nonce || challenge.expiresAt !== session.expiresAt) return
    if (!this.safeEqual(challenge.signature, session.signature)) return
    const expectedSignature = this.signChallenge(session)
    if (!this.safeEqual(challenge.signature, expectedSignature)) return
    console.info('[feishuBotIdentity.challenge.replied]', {
      verificationId: session.verificationId,
      agentId: session.agentId,
      messageId: data.message.message_id,
    })

    try {
      const bindingResult = await bindAgentFeishuBotIdentity(
        session.agentId,
        session.appId,
        unionId,
      )
      if (bindingResult === 'conflict') {
        throw new FeishuBotIdentityError(
          'This Feishu bot identity is already bound to another agent',
          409,
          'FEISHU_BOT_UNION_ID_ALREADY_BOUND',
        )
      }
      if (bindingResult === 'binding_changed') {
        throw new FeishuBotIdentityError(
          'Feishu binding changed during identity verification',
          409,
          'FEISHU_BINDING_CHANGED',
        )
      }
      this.updateSession(session, {
        status: 'completed',
        botUnionIdMasked: maskFeishuBotUnionId(unionId),
      })
      console.info('[feishuBotIdentity.challenge.completed]', {
        verificationId: session.verificationId,
        agentId: session.agentId,
        botUnionIdMasked: maskFeishuBotUnionId(unionId),
      })
      session.resolveCompletion()
    } catch (error) {
      session.rejectCompletion(error instanceof Error ? error : new Error(String(error)))
    }
  }

  /** 从飞书 text 消息中解析控制协议。 */
  private parseChallenge(content: string): {
    verificationId: string
    nonce: string
    expiresAt: number
    signature: string
  } | null {
    try {
      const text = (JSON.parse(content) as { text?: string }).text?.trim()
      if (!text?.startsWith(`${CHALLENGE_PREFIX}/`)) return null
      const [verificationId, nonce, expiresAtRaw, signature] = text.slice(CHALLENGE_PREFIX.length + 1).split('/')
      const expiresAt = Number(expiresAtRaw)
      if (!verificationId || !nonce || !signature || !Number.isSafeInteger(expiresAt)) return null
      return { verificationId, nonce, expiresAt, signature }
    } catch {
      return null
    }
  }

  /** 创建一次性验证群并发送挑战；仅传输失败时最多额外重试两次。 */
  private async sendChallengeWithRetry(
    session: HandshakeSession,
    feishuClient: NonNullable<Awaited<ReturnType<typeof feishuAdapter.botManager.getEntry>>>['httpClient'],
  ): Promise<string | undefined> {
    let lastError: FeishuBotIdentityError | null = null
    for (let attempt = 1; attempt <= CHALLENGE_SEND_MAX_ATTEMPTS; attempt += 1) {
      if (this.isTerminal(session.status)) {
        throw new FeishuBotIdentityError(
          'Feishu bot identity verification was cancelled',
          409,
          'FEISHU_BOT_IDENTITY_CANCELLED',
        )
      }
      try {
        const mainAppId = this.requireMainCredentials().appId
        const createResponse = await feishuClient.im.v1.chat.create({
          data: {
            name: `Sabio Bot 身份验证 ${session.verificationId.slice(-6)}`,
            bot_id_list: [mainAppId],
          },
        })
        const chatId = createResponse.data?.chat_id
        if (createResponse.code !== 0 || !chatId) {
          throw new FeishuBotIdentityError(
            `Failed to create Feishu verification chat: ${createResponse.msg ?? createResponse.code}`,
            502,
            'FEISHU_BOT_IDENTITY_CHAT_CREATE_FAILED',
          )
        }
        session.verificationChatId = chatId
        const challenge = [
          CHALLENGE_PREFIX,
          session.verificationId,
          session.nonce,
          String(session.expiresAt),
          session.signature,
        ].join('/')
        const sendResponse = await feishuClient.im.v1.message.create({
          data: {
            receive_id: chatId,
            msg_type: 'text',
            content: JSON.stringify({ text: challenge }),
            uuid: `${session.verificationId}_${attempt}`,
          },
          params: { receive_id_type: 'chat_id' },
        })
        if (sendResponse.code !== 0) {
          throw new FeishuBotIdentityError(
            `Failed to send Feishu identity challenge: ${sendResponse.msg ?? sendResponse.code}`,
            502,
            'FEISHU_BOT_IDENTITY_CHALLENGE_SEND_FAILED',
          )
        }
        return sendResponse.data?.message_id
      } catch (error) {
        lastError = error instanceof FeishuBotIdentityError
          ? error
          : new FeishuBotIdentityError(
              error instanceof Error ? error.message : 'Failed to send Feishu identity challenge',
              502,
              'FEISHU_BOT_IDENTITY_CHALLENGE_SEND_FAILED',
            )
        await this.cleanupVerificationChat(session)
        session.verificationChatId = undefined
        if (attempt < CHALLENGE_SEND_MAX_ATTEMPTS) {
          await new Promise(resolve => setTimeout(resolve, attempt * 300))
        }
      }
    }
    throw lastError ?? new FeishuBotIdentityError(
      'Failed to send Feishu identity challenge',
      502,
      'FEISHU_BOT_IDENTITY_CHALLENGE_SEND_FAILED',
    )
  }

  /** 使用主应用密钥派生的专用 HMAC 域签名挑战上下文。 */
  private signChallenge(input: Pick<HandshakeSession, 'verificationId' | 'agentId' | 'appId' | 'nonce' | 'expiresAt'>): string {
    const { appSecret } = this.requireMainCredentials()
    return createHmac('sha256', appSecret)
      .update('sabio-feishu-bot-identity-v1\0')
      .update([input.verificationId, input.agentId, input.appId, input.nonce, input.expiresAt].join('\0'))
      .digest('base64url')
  }

  /** 固定时长比较签名，避免普通字符串比较泄漏差异位置。 */
  private safeEqual(left: string, right: string): boolean {
    const leftBuffer = Buffer.from(left)
    const rightBuffer = Buffer.from(right)
    return leftBuffer.length === rightBuffer.length && timingSafeEqual(leftBuffer, rightBuffer)
  }

  /** 等待主应用 SDK 的 onReady 回调。 */
  private async waitForMainOnline(timeoutMs: number): Promise<void> {
    const deadline = Date.now() + timeoutMs
    while (!this.mainOnline && Date.now() < deadline) {
      await new Promise(resolve => setTimeout(resolve, 100))
    }
    if (!this.mainOnline) {
      throw new FeishuBotIdentityError(
        'Sabio Feishu main application connection timed out',
        503,
        'FEISHU_MAIN_APP_CONNECTION_TIMEOUT',
      )
    }
  }

  /** 超时包装统一转换为稳定业务错误。 */
  private async withTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
    let timer: NodeJS.Timeout | undefined
    try {
      return await Promise.race([
        promise,
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(new FeishuBotIdentityError(
            'Feishu bot identity verification timed out',
            504,
            'FEISHU_BOT_IDENTITY_TIMEOUT',
          )), timeoutMs)
          timer.unref?.()
        }),
      ])
    } finally {
      if (timer) clearTimeout(timer)
    }
  }

  /** 尽力解散一次性验证群，清理失败不覆盖已得到的验证结果。 */
  private async cleanupVerificationChat(session: HandshakeSession): Promise<void> {
    if (!session.verificationChatId) return
    try {
      const entry = await feishuAdapter.botManager.getEntry(session.agentId)
      if (entry) await entry.httpClient.im.v1.chat.delete({ path: { chat_id: session.verificationChatId } })
    } catch (error) {
      console.warn('[feishuBotIdentity] verification chat cleanup failed', {
        verificationId: session.verificationId,
        agentId: session.agentId,
        error: error instanceof Error ? error.message : String(error),
      })
    }
  }

  /** 主应用配置是正式验证入口的硬前置条件。 */
  private requireMainCredentials(): { appId: string; appSecret: string } {
    const appId = process.env.SABIO_FEISHU_APP_ID?.trim() ?? ''
    const appSecret = process.env.SABIO_FEISHU_APP_SECRET?.trim() ?? ''
    if (!appId || !appSecret) {
      throw new FeishuBotIdentityError(
        'Sabio Feishu main application is not configured',
        503,
        'FEISHU_MAIN_APP_NOT_CONFIGURED',
      )
    }
    return { appId, appSecret }
  }

  /** 更新会话公开字段。 */
  private updateSession(
    session: HandshakeSession,
    patch: Partial<FeishuBotIdentitySnapshot>,
  ): void {
    Object.assign(session, patch, { updatedAt: Date.now() })
  }

  /** 结束活动任务并延迟释放最终状态，供前端轮询读取。 */
  private finishSession(session: HandshakeSession): void {
    if (this.activeSessionByAgent.get(session.agentId) === session.verificationId) {
      this.activeSessionByAgent.delete(session.agentId)
    }
    session.cleanupTimer = setTimeout(() => this.sessions.delete(session.verificationId), SESSION_RETENTION_MS)
    session.cleanupTimer.unref?.()
    session.resolveFinished()
  }

  /** 判断任务是否已终止。 */
  private isTerminal(status: FeishuBotIdentityStatus): boolean {
    return ['completed', 'timeout', 'cancelled', 'failed'].includes(status)
  }

  /** 去除 nonce、签名和内部 Promise 等敏感字段。 */
  private toSnapshot(session: HandshakeSession): FeishuBotIdentitySnapshot {
    return {
      verificationId: session.verificationId,
      agentId: session.agentId,
      appId: session.appId,
      status: session.status,
      expiresAt: session.expiresAt,
      ...(session.botUnionIdMasked ? { botUnionIdMasked: session.botUnionIdMasked } : {}),
      ...(session.errorCode ? { errorCode: session.errorCode } : {}),
      ...(session.errorMessage ? { errorMessage: session.errorMessage } : {}),
      createdAt: session.createdAt,
      updatedAt: session.updatedAt,
    }
  }
}

export const feishuBotIdentityHandshakeService = new FeishuBotIdentityHandshakeService()
