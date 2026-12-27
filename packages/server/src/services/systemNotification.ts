/**
 * 系统通知服务
 *
 * 用于内部服务以 system 账号发送系统广播通知。
 * 广播记录、收件人记录和回执机制与管理后台系统广播保持一致。
 */
import { nanoid } from 'nanoid'
import { eq, isNull, and } from 'drizzle-orm'
import { appendSabioMeta, buildSabioMeta } from '@sanguinius/sabio-client-sdk'
import type { Db } from '../db/index.js'
import { broadcastRecipients, broadcasts, groups, users } from '../db/schema.js'
import { send, type WsOutgoingMsg } from '../ws/index.js'
import { persistMessageWithMentions } from '../db/repositories/messageMentionRepository.js'

export const SYSTEM_ID = 'system'
export const SYSTEM_NAME = '系统通知'

export type SystemNotificationResult =
  | { ok: true; broadcastId: string; sent: number; ids: string[] }
  | { ok: false; error: 'USER_NOT_FOUND' | 'CANNOT_SEND_TO_SYSTEM' | 'MISSING_CONTENT' | 'GROUP_NOT_FOUND'; message: string }

/** 系统通知服务依赖。 */
export interface SystemNotificationServiceDependencies {
  database: Db
}

/** 创建系统通知服务。 */
export function createSystemNotificationService(dependencies: SystemNotificationServiceDependencies) {
  const db = dependencies.database

  /** 广播发送侧只写结构化 meta，读取方按 sabio://broadcast/v1 稳定解析回执 ID。 */
  function injectBroadcastMeta(content: string, broadcastId: string): string {
    return appendSabioMeta(content, buildSabioMeta({ namespace: 'broadcast', fields: { broadcastId } }))
  }

  /**
   * 以 system 账号投递一条 direct 消息。
   *
   * 调用方需保证目标用户合法；该底层函数用于复用系统广播和系统通知的共同投递逻辑。
   */
  async function deliverSystemDirectMessage(params: {
    toUserId: string
    content: string
    ts?: number
  }): Promise<{ msgId: string; payload: WsOutgoingMsg }> {
    const toUserId = params.toUserId.trim()
    const content = params.content.trim()
    const msgId = nanoid()
    const ts = params.ts ?? Date.now()
    await persistMessageWithMentions(db, {
      id: msgId,
      kind: 'direct',
      from_id: SYSTEM_ID,
      to_id: toUserId,
      content,
      created_at: ts,
      topic_id: null,
    })

    const payload: WsOutgoingMsg = {
      type: 'message',
      id: msgId,
      kind: 'direct',
      from: SYSTEM_ID,
      fromName: SYSTEM_NAME,
      to: toUserId,
      content,
      ts,
    }
    send(toUserId, payload)
    return { msgId, payload }
  }

  /**
   * 创建一条完整系统广播，并向每个收件人投递消息。
   *
   * persistMessage 默认 true：写 broadcasts、broadcast_recipients、messages 三张表。
   * persistMessage 为 false 时：只写 broadcasts、broadcast_recipients，通过 WS 投递但不写 messages 表。
   * 控制类广播（如重启命令）使用 persistMessage=false，避免 catch-up 重复执行。
   */
  async function sendSystemBroadcast(params: {
    target: string
    recipientIds: string[]
    content: string
    persistMessage?: boolean
  }): Promise<{ broadcastId: string; sent: number; ids: string[] }> {
    const trimmed = params.content.trim()
    const persistMessage = params.persistMessage !== false
    const broadcastId = nanoid()
    const ts = Date.now()

    await db.insert(broadcasts).values({
      id: broadcastId,
      content: trimmed,
      target: params.target,
      created_at: ts,
    })

    const injectedContent = injectBroadcastMeta(trimmed, broadcastId)
    const sentIds: string[] = []
    let wsSentCount = 0

    for (const recipientId of params.recipientIds) {
      let msgId: string | null = null

      if (persistMessage) {
        const result = await deliverSystemDirectMessage({ toUserId: recipientId, content: injectedContent, ts })
        msgId = result.msgId
      } else {
        /* 不写 messages 表，仅通过 WS 投递 */
        const tempId = `bc_${nanoid(12)}`
        const payload: WsOutgoingMsg = {
          type: 'message',
          id: tempId,
          kind: 'direct',
          from: SYSTEM_ID,
          fromName: SYSTEM_NAME,
          to: recipientId,
          content: injectedContent,
          ts,
        }
        if (send(recipientId, payload)) wsSentCount++
      }

      await db.insert(broadcastRecipients).values({
        broadcast_id: broadcastId,
        user_id: recipientId,
        msg_id: msgId,
        reply_msg_id: null,
      })
      if (msgId) sentIds.push(msgId)
    }

    const sent = persistMessage ? sentIds.length : wsSentCount
    return { broadcastId, sent, ids: sentIds }
  }

  /**
   * 发送一条系统通知。
   *
   * 只做目标存在性校验，不走普通消息的可见性与渠道路由；投递和回执能力复用系统广播。
   */
  async function sendSystemNotification(params: {
    toUserId: string
    content: string
  }): Promise<SystemNotificationResult> {
    const toUserId = params.toUserId.trim()
    const content = params.content.trim()
    if (!content) {
      return { ok: false, error: 'MISSING_CONTENT', message: 'content is required' }
    }

    const target = (
      await db
        .select({ id: users.id, kind: users.kind, deleted_at: users.deleted_at })
        .from(users)
        .where(and(eq(users.id, toUserId), isNull(users.deleted_at)))
        .limit(1)
    )[0]
    if (!target) {
      return { ok: false, error: 'USER_NOT_FOUND', message: `user not found: ${toUserId}` }
    }
    if (target.kind === 'system') {
      return { ok: false, error: 'CANNOT_SEND_TO_SYSTEM', message: 'cannot send system notification to system account' }
    }

    const result = await sendSystemBroadcast({
      target: `user:${toUserId}`,
      recipientIds: [toUserId],
      content,
    })
    return { ok: true, ...result }
  }

  /**
   * 以 system 账号在指定群组内发送系统通知，并 @mention 指定用户。
   *
   * 消息以群组消息形式落库（kind='group'），仅通过 WS 推送给被 mention 的用户。
   * 同时写 broadcasts + broadcast_recipients 记录保持回执能力一致。
   */
  async function sendSystemGroupNotification(params: {
    inGroupId: string
    toUserId: string
    content: string
  }): Promise<SystemNotificationResult> {
    const inGroupId = params.inGroupId.trim()
    const toUserId = params.toUserId.trim()
    const content = params.content.trim()
    if (!content) {
      return { ok: false, error: 'MISSING_CONTENT', message: 'content is required' }
    }

    // 验证群组存在性
    const group = (
      await db
        .select({ id: groups.id, deleted_at: groups.deleted_at })
        .from(groups)
        .where(and(eq(groups.id, inGroupId), isNull(groups.deleted_at)))
        .limit(1)
    )[0]
    if (!group) {
      return { ok: false, error: 'GROUP_NOT_FOUND', message: `group not found: ${inGroupId}` }
    }

    // 构造 mention 前缀的消息内容
    const mentionedContent = `@${toUserId} ${content}`

    const broadcastId = nanoid()
    const msgId = nanoid()
    const ts = Date.now()

    // 写 broadcasts 记录
    await db.insert(broadcasts).values({
      id: broadcastId,
      content: mentionedContent,
      target: `group:${inGroupId}`,
      created_at: ts,
    })

    const injectedContent = injectBroadcastMeta(mentionedContent, broadcastId)

    // 写群组消息
    await persistMessageWithMentions(db, {
      id: msgId,
      kind: 'group',
      from_id: SYSTEM_ID,
      to_id: inGroupId,
      content: injectedContent,
      created_at: ts,
      topic_id: null,
    })

    // 仅 WS 推送给被 mention 的用户
    const payload: WsOutgoingMsg = {
      type: 'message',
      id: msgId,
      kind: 'group',
      from: SYSTEM_ID,
      fromName: SYSTEM_NAME,
      to: inGroupId,
      content: injectedContent,
      ts,
    }
    send(toUserId, payload)

    // 写 broadcast_recipients 记录（仅被 mention 的用户）
    await db.insert(broadcastRecipients).values({
      broadcast_id: broadcastId,
      user_id: toUserId,
      msg_id: msgId,
      reply_msg_id: null,
    })

    return { ok: true, broadcastId, sent: 1, ids: [msgId] }
  }

  return {
    injectBroadcastMeta,
    deliverSystemDirectMessage,
    sendSystemBroadcast,
    sendSystemNotification,
    sendSystemGroupNotification,
  }
}

/** 系统通知服务公开 API。 */
export type SystemNotificationService = ReturnType<typeof createSystemNotificationService>
