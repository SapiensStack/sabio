/**
 * 飞书应用扫码注册会话服务。
 *
 * 会话仅保存二维码 URL 和公开状态；SDK 返回的 App Secret 会立即传给绑定服务，
 * 不写入会话、日志或 HTTP 响应。当前实现适用于 Sabio Server 单实例部署。
 */
import { registerApp } from '@larksuiteoapi/node-sdk'
import { nanoid } from 'nanoid'
import { bindFeishuAgent } from './feishuBinding.js'
import { feishuBotIdentityHandshakeService } from './feishuBotIdentityHandshake.js'

const QR_READY_TIMEOUT_MS = 15_000
const TERMINAL_SESSION_TTL_MS = 10 * 60_000

/** Sabio 飞书适配器在官方智能体模板之外需要的增量权限。 */
const FEISHU_AGENT_SCOPES = [
  'im:chat',
  'im:chat.members:read',
  'im:chat.members:write_only',
  'im:chat:delete',
  'im:chat:operate_as_owner',
  'im:chat:readonly',
  'im:message',
  'im:message.group_bot_msg:readonly',
  'im:message:send_multi_depts',
] as const

/** Sabio 群同步能力在官方智能体模板之外需要的增量事件。 */
const FEISHU_AGENT_EVENTS = [
  'im.chat.updated_v1',
  'im.chat.disbanded_v1',
  'im.chat.member.user.added_v1',
  'im.chat.member.user.deleted_v1',
  'im.chat.member.user.withdrawn_v1',
] as const

/**
 * Sabio Onboarding 引导流程用到的飞书回调 (与"事件订阅"分属两个桶):
 *   - card.action.trigger: Card 2.0 交互卡片按钮/表单提交时飞书推送的回调
 * 飞书扫码授权页会把 addons.callbacks.items 单独渲染为"回调订阅"申请项。
 */
const FEISHU_AGENT_CALLBACKS = [
  'card.action.trigger',
] as const

/** 注册会话对外状态。 */
export type FeishuRegistrationStatus =
  | 'preparing'
  | 'waiting_scan'
  | 'authorizing'
  | 'binding'
  | 'verifying_bot_identity'
  | 'bound'
  | 'expired'
  | 'denied'
  | 'cancelled'
  | 'failed'

/** 注册会话的公开快照，不包含飞书应用密钥。 */
export interface FeishuRegistrationSnapshot {
  sessionId: string
  agentId: string
  status: FeishuRegistrationStatus
  verificationUrl?: string
  expiresAt?: number
  appId?: string
  botName?: string
  botUnionIdMasked?: string
  errorCode?: string
  errorMessage?: string
  createdAt: number
  updatedAt: number
}

interface RegistrationSession extends FeishuRegistrationSnapshot {
  viewerKey: string
  controller: AbortController
  qrReady: Promise<void>
  resolveQrReady: () => void
  rejectQrReady: (error: Error) => void
  cleanupTimer?: ReturnType<typeof setTimeout>
}

/** 可由路由直接映射的注册会话错误。 */
export class FeishuRegistrationError extends Error {
  constructor(
    message: string,
    readonly statusCode: number,
    readonly errorCode: string,
  ) {
    super(message)
    this.name = 'FeishuRegistrationError'
  }
}

/** 管理飞书扫码注册会话的单例服务。 */
class FeishuAppRegistrationService {
  private readonly sessions = new Map<string, RegistrationSession>()
  private readonly activeSessionByAgent = new Map<string, string>()

  /** 创建会话并等待 SDK 返回二维码链接。 */
  async createSession(agent: { id: string; name: string }, viewerKey: string): Promise<FeishuRegistrationSnapshot> {
    const activeSessionId = this.activeSessionByAgent.get(agent.id)
    if (activeSessionId) {
      const activeSession = this.sessions.get(activeSessionId)
      if (activeSession && !this.isTerminal(activeSession.status)) {
        if (activeSession.viewerKey !== viewerKey) {
          throw new FeishuRegistrationError(
            'This agent already has an active Feishu registration session',
            409,
            'FEISHU_REGISTRATION_IN_PROGRESS',
          )
        }
        return this.toSnapshot(activeSession)
      }
      this.activeSessionByAgent.delete(agent.id)
    }

    let resolveQrReady!: () => void
    let rejectQrReady!: (error: Error) => void
    const qrReady = new Promise<void>((resolve, reject) => {
      resolveQrReady = resolve
      rejectQrReady = reject
    })
    const now = Date.now()
    const session: RegistrationSession = {
      sessionId: `frs_${nanoid(20)}`,
      agentId: agent.id,
      viewerKey,
      controller: new AbortController(),
      status: 'preparing',
      createdAt: now,
      updatedAt: now,
      qrReady,
      resolveQrReady,
      rejectQrReady,
    }
    this.sessions.set(session.sessionId, session)
    this.activeSessionByAgent.set(agent.id, session.sessionId)
    void this.runRegistration(session, agent.name)

    let timeout: ReturnType<typeof setTimeout> | undefined
    try {
      await Promise.race([
        session.qrReady,
        new Promise<void>((_, reject) => {
          timeout = setTimeout(() => reject(new FeishuRegistrationError(
            'Timed out while preparing Feishu authorization URL',
            504,
            'FEISHU_QR_PREPARE_TIMEOUT',
          )), QR_READY_TIMEOUT_MS)
        }),
      ])
    } catch (error) {
      if (error instanceof FeishuRegistrationError) {
        session.controller.abort()
        this.updateSession(session, {
          status: 'failed',
          errorCode: error.errorCode,
          errorMessage: error.message,
        })
        this.finishSession(session)
        throw error
      }
      throw new FeishuRegistrationError(
        error instanceof Error ? error.message : 'Failed to start Feishu registration',
        502,
        'FEISHU_REGISTRATION_START_FAILED',
      )
    } finally {
      if (timeout) clearTimeout(timeout)
    }
    return this.toSnapshot(session)
  }

  /** 获取调用者拥有的注册会话。 */
  getSession(sessionId: string, agentId: string, viewerKey: string): FeishuRegistrationSnapshot {
    const session = this.requireSession(sessionId, agentId, viewerKey)
    return this.toSnapshot(session)
  }

  /** 取消尚未结束的注册流程。 */
  cancelSession(sessionId: string, agentId: string, viewerKey: string): FeishuRegistrationSnapshot {
    const session = this.requireSession(sessionId, agentId, viewerKey)
    if (!this.isTerminal(session.status)) {
      this.updateSession(session, { status: 'cancelled' })
      session.controller.abort()
      feishuBotIdentityHandshakeService.cancelActiveVerification(agentId)
      this.finishSession(session)
    }
    return this.toSnapshot(session)
  }

  /** 服务关闭时终止所有仍在等待扫码的请求。 */
  closeAll(): void {
    for (const session of this.sessions.values()) {
      if (!this.isTerminal(session.status)) {
        session.controller.abort()
        feishuBotIdentityHandshakeService.cancelActiveVerification(session.agentId)
      }
      if (session.cleanupTimer) clearTimeout(session.cleanupTimer)
    }
    this.sessions.clear()
    this.activeSessionByAgent.clear()
  }

  /** 调用飞书 SDK 并在获取凭据后立即完成 Sabio 绑定。 */
  private async runRegistration(session: RegistrationSession, agentName: string): Promise<void> {
    try {
      const result = await registerApp({
        source: 'sabio',
        signal: session.controller.signal,
        appPreset: {
          name: `${agentName}-Sabio`,
          desc: `Sabio 成员 ${agentName} 的飞书机器人`,
        },
        addons: {
          preset: true,
          scopes: { tenant: [...FEISHU_AGENT_SCOPES] },
          events: { items: { tenant: [...FEISHU_AGENT_EVENTS] } },
          callbacks: { items: [...FEISHU_AGENT_CALLBACKS] },
        },
        onQRCodeReady: ({ url, expireIn }) => {
          if (this.isTerminal(session.status)) return
          this.updateSession(session, {
            status: 'waiting_scan',
            verificationUrl: url,
            expiresAt: Date.now() + expireIn * 1000,
          })
          session.resolveQrReady()
        },
        onStatusChange: ({ status }) => {
          if (status === 'domain_switched' && !this.isTerminal(session.status)) {
            this.updateSession(session, { status: 'waiting_scan' })
          }
        },
      })

      if (this.isCancelled(session)) return
      this.updateSession(session, { status: 'binding' })
      const binding = await bindFeishuAgent(session.agentId, result.client_id, result.client_secret)
      this.updateSession(session, {
        status: 'verifying_bot_identity',
        appId: binding.appId,
        ...(binding.botName ? { botName: binding.botName } : {}),
      })
      const identity = await feishuBotIdentityHandshakeService.verifyAndWait(session.agentId)
      if (this.isCancelled(session)) return
      this.updateSession(session, {
        status: 'bound',
        appId: binding.appId,
        ...(binding.botName ? { botName: binding.botName } : {}),
        ...(identity.botUnionIdMasked ? { botUnionIdMasked: identity.botUnionIdMasked } : {}),
      })
      this.finishSession(session)
    } catch (error) {
      if (session.status === 'cancelled') return
      const sdkError = error as { code?: string; errorCode?: string; description?: string; message?: string }
      const status = sdkError.code === 'expired_token'
        ? 'expired'
        : sdkError.code === 'access_denied'
          ? 'denied'
          : sdkError.code === 'abort'
            ? 'cancelled'
            : 'failed'
      this.updateSession(session, {
        status,
        errorCode: sdkError.code || sdkError.errorCode || 'FEISHU_REGISTRATION_FAILED',
        errorMessage: sdkError.description || sdkError.message || 'Failed to register Feishu application',
      })
      session.rejectQrReady(new Error(session.errorMessage))
      this.finishSession(session)
    }
  }

  /** 验证会话归属，避免跨用户或跨 Agent 读取扫码状态。 */
  private requireSession(sessionId: string, agentId: string, viewerKey: string): RegistrationSession {
    const session = this.sessions.get(sessionId)
    if (!session || session.agentId !== agentId || session.viewerKey !== viewerKey) {
      throw new FeishuRegistrationError('Feishu registration session not found', 404, 'FEISHU_REGISTRATION_NOT_FOUND')
    }
    return session
  }

  /** 更新可公开状态。 */
  private updateSession(
    session: RegistrationSession,
    patch: Partial<Omit<FeishuRegistrationSnapshot, 'sessionId' | 'agentId' | 'createdAt'>>,
  ): void {
    Object.assign(session, patch, { updatedAt: Date.now() })
  }

  /** 标记会话结束并延迟清理，供前端读取最终结果。 */
  private finishSession(session: RegistrationSession): void {
    if (this.activeSessionByAgent.get(session.agentId) === session.sessionId) {
      this.activeSessionByAgent.delete(session.agentId)
    }
    if (session.cleanupTimer) clearTimeout(session.cleanupTimer)
    session.cleanupTimer = setTimeout(() => this.sessions.delete(session.sessionId), TERMINAL_SESSION_TTL_MS)
    session.cleanupTimer.unref?.()
  }

  /** 判断状态是否不会再继续推进。 */
  private isTerminal(status: FeishuRegistrationStatus): boolean {
    return ['bound', 'expired', 'denied', 'cancelled', 'failed'].includes(status)
  }

  /** 异步阶段之间重新读取会话状态，避免取消后继续推进为 bound。 */
  private isCancelled(session: RegistrationSession): boolean {
    return session.status === 'cancelled'
  }

  /** 去除 AbortController、Promise 等内部字段。 */
  private toSnapshot(session: RegistrationSession): FeishuRegistrationSnapshot {
    return {
      sessionId: session.sessionId,
      agentId: session.agentId,
      status: session.status,
      ...(session.verificationUrl ? { verificationUrl: session.verificationUrl } : {}),
      ...(session.expiresAt ? { expiresAt: session.expiresAt } : {}),
      ...(session.appId ? { appId: session.appId } : {}),
      ...(session.botName ? { botName: session.botName } : {}),
      ...(session.botUnionIdMasked ? { botUnionIdMasked: session.botUnionIdMasked } : {}),
      ...(session.errorCode ? { errorCode: session.errorCode } : {}),
      ...(session.errorMessage ? { errorMessage: session.errorMessage } : {}),
      createdAt: session.createdAt,
      updatedAt: session.updatedAt,
    }
  }
}

export const feishuAppRegistrationService = new FeishuAppRegistrationService()
