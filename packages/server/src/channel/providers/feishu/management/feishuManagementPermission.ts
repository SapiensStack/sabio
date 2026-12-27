/**
 * 飞书“修改应用信息”权限申请会话服务。
 *
 * 通过 registerApp 的已有应用更新模式生成授权链接；扫码确认后飞书会提交权限版本，
 * 企业管理员审批仍由飞书侧完成。会话不对外暴露 App Secret。
 */
import { registerApp } from '@larksuiteoapi/node-sdk'
import { nanoid } from 'nanoid'
import { bindFeishuAgent } from './feishuBinding.js'
import {
  getFeishuAppSetupProgress,
  getFeishuBoundAppCredentials,
  markFeishuManagementPermissionSubmitted,
} from './feishuAppConfiguration.js'

const QR_READY_TIMEOUT_MS = 15_000
const TERMINAL_SESSION_TTL_MS = 10 * 60_000
const FEISHU_MANAGEMENT_SCOPE = 'application:application:patch'

/** 管理权限申请会话状态。 */
export type FeishuManagementPermissionStatus =
  | 'preparing'
  | 'waiting_scan'
  | 'authorizing'
  | 'submitted'
  | 'expired'
  | 'denied'
  | 'cancelled'
  | 'failed'

/** 管理权限申请会话的公开快照。 */
export interface FeishuManagementPermissionSnapshot {
  sessionId: string
  agentId: string
  appId: string
  status: FeishuManagementPermissionStatus
  verificationUrl?: string
  expiresAt?: number
  errorCode?: string
  errorMessage?: string
  createdAt: number
  updatedAt: number
}

interface PermissionSession extends FeishuManagementPermissionSnapshot {
  viewerKey: string
  controller: AbortController
  qrReady: Promise<void>
  resolveQrReady: () => void
  rejectQrReady: (error: Error) => void
  cleanupTimer?: ReturnType<typeof setTimeout>
}

/** 管理权限申请会话错误。 */
export class FeishuManagementPermissionError extends Error {
  constructor(
    message: string,
    readonly statusCode: number,
    readonly errorCode: string,
  ) {
    super(message)
    this.name = 'FeishuManagementPermissionError'
  }
}

/** 管理已有飞书应用权限申请会话。 */
class FeishuManagementPermissionService {
  private readonly sessions = new Map<string, PermissionSession>()
  private readonly activeSessionByAgent = new Map<string, string>()

  /** 创建或复用指定 Agent 的管理权限申请会话。 */
  async createSession(agentId: string, viewerKey: string): Promise<FeishuManagementPermissionSnapshot> {
    const progress = await getFeishuAppSetupProgress(agentId)
    if (!progress.bound || !progress.appId) {
      throw new FeishuManagementPermissionError('Feishu application is not bound', 400, 'FEISHU_APP_NOT_BOUND')
    }
    if (progress.managementPermissionSubmitted) {
      return this.completedSnapshot(agentId, progress.appId)
    }

    const activeSessionId = this.activeSessionByAgent.get(agentId)
    const activeSession = activeSessionId ? this.sessions.get(activeSessionId) : undefined
    if (activeSession && !this.isTerminal(activeSession.status)) {
      if (activeSession.viewerKey !== viewerKey) {
        throw new FeishuManagementPermissionError(
          'This agent already has an active Feishu permission session',
          409,
          'FEISHU_PERMISSION_IN_PROGRESS',
        )
      }
      return this.toSnapshot(activeSession)
    }

    let resolveQrReady!: () => void
    let rejectQrReady!: (error: Error) => void
    const qrReady = new Promise<void>((resolve, reject) => {
      resolveQrReady = resolve
      rejectQrReady = reject
    })
    const now = Date.now()
    const session: PermissionSession = {
      sessionId: `fmp_${nanoid(20)}`,
      agentId,
      appId: progress.appId,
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
    this.activeSessionByAgent.set(agentId, session.sessionId)
    void this.runPermissionRequest(session)

    let timeout: ReturnType<typeof setTimeout> | undefined
    try {
      await Promise.race([
        session.qrReady,
        new Promise<void>((_, reject) => {
          timeout = setTimeout(() => reject(new FeishuManagementPermissionError(
            'Timed out while preparing Feishu permission URL',
            504,
            'FEISHU_PERMISSION_QR_TIMEOUT',
          )), QR_READY_TIMEOUT_MS)
        }),
      ])
    } catch (error) {
      session.controller.abort()
      this.updateSession(session, {
        status: 'failed',
        errorCode: error instanceof FeishuManagementPermissionError
          ? error.errorCode
          : 'FEISHU_PERMISSION_START_FAILED',
        errorMessage: error instanceof Error ? error.message : 'Failed to start Feishu permission request',
      })
      this.finishSession(session)
      throw error
    } finally {
      if (timeout) clearTimeout(timeout)
    }
    return this.toSnapshot(session)
  }

  /** 获取调用者拥有的权限申请会话。 */
  getSession(sessionId: string, agentId: string, viewerKey: string): FeishuManagementPermissionSnapshot {
    const session = this.requireSession(sessionId, agentId, viewerKey)
    return this.toSnapshot(session)
  }

  /** 取消尚未结束的权限申请会话。 */
  cancelSession(sessionId: string, agentId: string, viewerKey: string): FeishuManagementPermissionSnapshot {
    const session = this.requireSession(sessionId, agentId, viewerKey)
    if (!this.isTerminal(session.status)) {
      this.updateSession(session, { status: 'cancelled' })
      session.controller.abort()
      this.finishSession(session)
    }
    return this.toSnapshot(session)
  }

  /** 服务关闭时清理内存会话。 */
  closeAll(): void {
    for (const session of this.sessions.values()) {
      if (!this.isTerminal(session.status)) session.controller.abort()
      if (session.cleanupTimer) clearTimeout(session.cleanupTimer)
    }
    this.sessions.clear()
    this.activeSessionByAgent.clear()
  }

  /** 调用 SDK 的已有应用更新流程申请管理权限。 */
  private async runPermissionRequest(session: PermissionSession): Promise<void> {
    try {
      const credentials = await getFeishuBoundAppCredentials(session.agentId)
      if (!credentials) throw new Error('Feishu application credentials are missing')
      const result = await registerApp({
        source: 'sabio-onboarding',
        signal: session.controller.signal,
        appId: credentials.appId,
        addons: {
          preset: true,
          scopes: { tenant: [FEISHU_MANAGEMENT_SCOPE] },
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
          if (status === 'polling' && !this.isTerminal(session.status)) {
            this.updateSession(session, { status: 'authorizing' })
          }
        },
      })

      if (session.controller.signal.aborted) return
      if (result.client_id !== credentials.appId) {
        throw new Error('Feishu returned a different application during permission update')
      }
      await bindFeishuAgent(session.agentId, result.client_id, result.client_secret)
      await markFeishuManagementPermissionSubmitted(session.agentId)
      this.updateSession(session, { status: 'submitted' })
      this.finishSession(session)
    } catch (error) {
      if (this.isTerminal(session.status)) return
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
        errorCode: sdkError.code || sdkError.errorCode || 'FEISHU_PERMISSION_FAILED',
        errorMessage: sdkError.description || sdkError.message || 'Failed to request Feishu management permission',
      })
      session.rejectQrReady(new Error(session.errorMessage))
      this.finishSession(session)
    }
  }

  /** 验证会话归属。 */
  private requireSession(sessionId: string, agentId: string, viewerKey: string): PermissionSession {
    const session = this.sessions.get(sessionId)
    if (!session || session.agentId !== agentId || session.viewerKey !== viewerKey) {
      throw new FeishuManagementPermissionError('Feishu permission session not found', 404, 'FEISHU_PERMISSION_NOT_FOUND')
    }
    return session
  }

  /** 更新公开会话状态。 */
  private updateSession(
    session: PermissionSession,
    patch: Partial<Omit<FeishuManagementPermissionSnapshot, 'sessionId' | 'agentId' | 'appId' | 'createdAt'>>,
  ): void {
    Object.assign(session, patch, { updatedAt: Date.now() })
  }

  /** 将会话标记为结束并延迟清理。 */
  private finishSession(session: PermissionSession): void {
    if (this.activeSessionByAgent.get(session.agentId) === session.sessionId) {
      this.activeSessionByAgent.delete(session.agentId)
    }
    if (session.cleanupTimer) clearTimeout(session.cleanupTimer)
    session.cleanupTimer = setTimeout(() => this.sessions.delete(session.sessionId), TERMINAL_SESSION_TTL_MS)
    session.cleanupTimer.unref?.()
  }

  /** 判断权限会话是否已结束。 */
  private isTerminal(status: FeishuManagementPermissionStatus): boolean {
    return ['submitted', 'expired', 'denied', 'cancelled', 'failed'].includes(status)
  }

  /** 构造已持久化完成状态的快照。 */
  private completedSnapshot(agentId: string, appId: string): FeishuManagementPermissionSnapshot {
    const now = Date.now()
    return {
      sessionId: `fmp_done_${agentId}`,
      agentId,
      appId,
      status: 'submitted',
      createdAt: now,
      updatedAt: now,
    }
  }

  /** 去除 AbortController、Promise 等内部字段。 */
  private toSnapshot(session: PermissionSession): FeishuManagementPermissionSnapshot {
    return {
      sessionId: session.sessionId,
      agentId: session.agentId,
      appId: session.appId,
      status: session.status,
      ...(session.verificationUrl ? { verificationUrl: session.verificationUrl } : {}),
      ...(session.expiresAt ? { expiresAt: session.expiresAt } : {}),
      ...(session.errorCode ? { errorCode: session.errorCode } : {}),
      ...(session.errorMessage ? { errorMessage: session.errorMessage } : {}),
      createdAt: session.createdAt,
      updatedAt: session.updatedAt,
    }
  }
}

export const feishuManagementPermissionService = new FeishuManagementPermissionService()
