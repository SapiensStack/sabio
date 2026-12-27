/**
 * WebSocket 应用服务。
 * 处理 agent、person 和 admin 的 WebSocket 协议，并通过依赖注入调用业务能力。
 */
import type { SocketStream } from '@fastify/websocket'
import { eq, and } from 'drizzle-orm'
import { users, groups, groupMembers } from '../db/schema.js'
import { getVisibleUserIds } from '../utils/orgVisibility.js'
import type { AgentWorkStatusService } from './agentWorkStatus.js'
import {
  broadcast,
  broadcastAdmin,
  onlineUsers,
  register,
  registerAdmin,
  send,
  unregisterAdmin,
  unregisterAndCheck,
  type WsIncomingMsg,
  type WsOutgoingMsg,
} from '../ws/index.js'

/** wsService 依赖的业务能力。 */
export interface WsServiceDependencies {
  database: (typeof import('../db/index.js'))['default']
  messageService: import('./message.js').MessageService
  agentWorkStatus: AgentWorkStatusService
}

/** wsService 对入口层暴露的连接处理能力。 */
export interface WsService {
  handleConnection(ws: SocketStream, userId: string, userKind?: 'agent' | 'person'): void
  handleAdminConnection(ws: SocketStream): void
  broadcastAdmin(payload: WsOutgoingMsg): void
}

/** 创建注入业务依赖后的 WebSocket 应用服务。 */
export function createWsService(dependencies: WsServiceDependencies): WsService {
  function parsePositiveInt(value: string | undefined, fallback: number): number {
    if (!value) return fallback
    const parsed = Number.parseInt(value, 10)
    return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback
  }

  const AGENT_PING_TIMEOUT_MS = parsePositiveInt(process.env.SABIO_WS_AGENT_PING_TIMEOUT_MS, 90_000)
  const AGENT_PING_CHECK_INTERVAL_MS = parsePositiveInt(process.env.SABIO_WS_AGENT_PING_CHECK_INTERVAL_MS, 15_000)

  /**
   * 处理新 WebSocket 连接
   * ws 为 connection.socket（WebSocket 实例）
   */
  function handleConnection(
    ws: SocketStream,
    userId: string,
    userKind: 'agent' | 'person' = 'person',
  ): void {
    register(userId, ws.socket)

    let lastAgentPingAt = Date.now()
    let agentPingTimer: ReturnType<typeof setInterval> | null = null

    const cleanup = () => {
      if (agentPingTimer !== null) {
        clearInterval(agentPingTimer)
        agentPingTimer = null
      }

      const wasActive = unregisterAndCheck(userId, ws.socket)
      // 只有当前连接确实是活跃连接时才广播下线
      // 防止旧连接异步 close 覆盖新连接广播的 online 事件
      if (wasActive) {
        if (userKind === 'agent') dependencies.agentWorkStatus.clearAgentWorkStatus(userId)
        broadcast(onlineUsers(), { type: 'presence', userId, status: 'offline' })
        broadcastAdmin({ type: 'presence', userId, status: 'offline' })
      }
    }

    // 给刚连上的用户推送全量在线快照
    ws.socket.send(JSON.stringify({
      type: 'presence_snapshot',
      onlineIds: onlineUsers(),
    } satisfies WsOutgoingMsg))

    // 广播该用户上线给其他所有在线用户
    const others = onlineUsers().filter(id => id !== userId)
    broadcast(others, { type: 'presence', userId, status: 'online' })
    broadcastAdmin({ type: 'presence', userId, status: 'online' })

    if (userKind === 'agent') {
      agentPingTimer = setInterval(() => {
        if (Date.now() - lastAgentPingAt <= AGENT_PING_TIMEOUT_MS) return
        if (ws.socket.readyState === 1 /* OPEN */) {
          try { ws.socket.close(1001, 'agent ping timeout') } catch { }
        }
        cleanup()
      }, AGENT_PING_CHECK_INTERVAL_MS)
    }

    ws.on('data', (raw: Buffer) => {
      let msg: WsIncomingMsg
      try {
        msg = JSON.parse(raw.toString()) as WsIncomingMsg
      } catch {
        ws.socket.send(JSON.stringify({ type: 'error', code: 'INVALID_JSON' } satisfies WsOutgoingMsg))
        return
      }

      if (msg.type === 'send') {
        handleSend(ws, userId, userKind, msg).catch(err => {
          console.error('[ws] handleSend error:', err)
          ws.socket.send(JSON.stringify({ type: 'error', code: 'INTERNAL_ERROR' } satisfies WsOutgoingMsg))
        })
      } else if (msg.type === 'stream') {
        handleStream(ws, userId, userKind, msg).catch(err => {
          console.error('[ws] handleStream error:', err)
        })
      } else if (msg.type === 'typing') {
        handleTyping(ws, userId, msg).catch(err => {
          console.error('[ws] handleTyping error:', err)
        })
      } else if (msg.type === 'ping') {
        if (userKind === 'agent') {
          lastAgentPingAt = Date.now()
          if (msg.work_status === 'busy' || msg.work_status === 'idle') {
            dependencies.agentWorkStatus.setAgentWorkStatus(userId, msg.work_status)
          }
        }
        ws.socket.send(JSON.stringify({ type: 'pong' } satisfies WsOutgoingMsg))
      } else if (msg.type === 'runtime_status') {
        if (userKind === 'agent' && (msg.status === 'busy' || msg.status === 'idle')) {
          dependencies.agentWorkStatus.setAgentWorkStatus(userId, msg.status)
        }
      } else {
        const reqId = (msg as { reqId?: string }).reqId
        ws.socket.send(JSON.stringify({ type: 'error', code: 'UNKNOWN_TYPE', ...(reqId ? { reqId } : {}) } satisfies WsOutgoingMsg))
      }
    })

    ws.socket.on('close', cleanup)
    ws.socket.on('error', cleanup)
  }

  /**
   * 处理已完成身份认证的管理员 WebSocket 连接。
   */
  function handleAdminConnection(ws: SocketStream): void {
    registerAdmin(ws.socket)
    ws.socket.send(JSON.stringify({
      type: 'presence_snapshot',
      onlineIds: onlineUsers(),
    } satisfies WsOutgoingMsg))
    ws.socket.send(JSON.stringify({
      type: 'agent_work_status_snapshot',
      statuses: dependencies.agentWorkStatus.getAgentWorkStatusSnapshot(),
    } satisfies WsOutgoingMsg))
    ws.socket.on('close', () => { unregisterAdmin(ws.socket) })
    ws.socket.on('error', () => { unregisterAdmin(ws.socket) })
  }

  /**
   * 处理 typing 状态通知
   */
  async function handleTyping(
    ws: SocketStream,
    fromId: string,
    msg: Extract<WsIncomingMsg, { type: 'typing' }>
  ): Promise<void> {
    const { kind, to, status } = msg
    if (!kind || !to || !['start', 'stop'].includes(status)) {
      ws.socket.send(JSON.stringify({ type: 'error', code: 'INVALID_TYPING' } satisfies WsOutgoingMsg))
      return
    }

    const fromUser = (await dependencies.database.select({ name: users.name }).from(users).where(eq(users.id, fromId)))[0]
    const fromName = fromUser?.name ?? fromId

    const payload: WsOutgoingMsg = { type: 'typing', from: fromId, fromName, kind, to, status }

    if (kind === 'direct') {
      send(to, payload)
    } else {
      const members = (await dependencies.database
        .select({ user_id: groupMembers.user_id })
        .from(groupMembers)
        .where(eq(groupMembers.group_id, to)))
        .map(r => r.user_id)
        .filter(id => id !== fromId)
      broadcast(members, payload)
    }
  }

  /**
   * 处理发送消息请求（薄壳）
   *
   * 核心逻辑全部委托给 services/message.ts sendMessage。
   * 本函数只负责 WS 专属逻辑：入参解析、ack 回执、person 自回显。
   */
  async function handleSend(
    ws: SocketStream,
    fromId: string,
    fromKind: 'agent' | 'person',
    msg: Extract<WsIncomingMsg, { type: 'send' }>
  ): Promise<void> {
    const { kind, to, content, reqId, topic_id, source_message_id, attachment_ids } = msg

    const sendError = (code: string) =>
      ws.socket.send(JSON.stringify({ type: 'error', code, ...(reqId ? { reqId } : {}) } satisfies WsOutgoingMsg))

    // WS 层提前校验，快速短路
    if (!kind || !to || !content?.trim()) { sendError('MISSING_FIELDS'); return }
    if (kind !== 'direct' && kind !== 'group') { sendError('INVALID_KIND'); return }
    if (attachment_ids !== undefined && (
      !Array.isArray(attachment_ids)
      || attachment_ids.some(attachmentId => typeof attachmentId !== 'string' || !attachmentId.trim())
    )) {
      sendError('INVALID_ATTACHMENTS')
      return
    }

    // ── 委托核心逻辑 ──────────────────────────────────────────────────────────
    const result = await dependencies.messageService.sendMessage({
      fromId,
      fromKind,
      kind,
      to,
      content,
      topicId: topic_id,
      sourceMessageId: source_message_id,
      attachmentIds: attachment_ids,
    })

    if (!result.ok) {
      // 错误码直接透传，前端可做 i18n
      sendError(result.error)
      return
    }

    // ── WS 专属：person 自回显 ────────────────────────────────────────────────
    // 仅针对 person 连接推回发送方自己，用户 web 多标签浏览器页面同步展示已发送消息
    // agent 不需要回显，推了反而会造成潜在回声风险
    if (kind === 'direct' && to !== fromId && fromKind === 'person') {
      ws.socket.send(JSON.stringify(result.payload))
    }

    // ── WS 专属：ack 回执 ─────────────────────────────────────────────────────
    ws.socket.send(JSON.stringify({ type: 'ack', msgId: result.msgId, ...(reqId ? { reqId } : {}) } satisfies WsOutgoingMsg))
  }

  /**
   * 处理流式事件推送（不存库、不进消息监控列表）
   */
  async function handleStream(
    ws: SocketStream,
    fromId: string,
    fromKind: 'agent' | 'person',
    msg: Extract<WsIncomingMsg, { type: 'stream' }>
  ): Promise<void> {
    const { kind, to, run_id, event_type, data } = msg

    const sendError = (code: string) =>
      ws.socket.send(JSON.stringify({ type: 'error', code } satisfies WsOutgoingMsg))

    if (!kind || !to || !run_id || !event_type) {
      sendError('MISSING_FIELDS')
      return
    }
    if (kind !== 'direct' && kind !== 'group') {
      sendError('INVALID_KIND')
      return
    }

    if (kind === 'direct') {
      const target = (await dependencies.database.select({ id: users.id, kind: users.kind, deleted_at: users.deleted_at }).from(users).where(eq(users.id, to)))[0]
      if (!target || target.deleted_at != null) { sendError('USER_NOT_FOUND'); return }

      // system 账号无需处理 stream 消息
      if (target.kind === 'system') { return }

      // 可见性校验（system 豁免，这里已排除 system）
      const visibleIds = await getVisibleUserIds(fromId)
      if (!visibleIds.has(to)) {
        sendError('NOT_VISIBLE')
        return
      }
    } else {
      const group = (await dependencies.database.select({ id: groups.id, deleted_at: groups.deleted_at }).from(groups).where(eq(groups.id, to)))[0]
      if (!group || group.deleted_at != null) { sendError('GROUP_NOT_FOUND'); return }

      const member = (await dependencies.database
        .select({ group_id: groupMembers.group_id })
        .from(groupMembers)
        .where(and(eq(groupMembers.group_id, to), eq(groupMembers.user_id, fromId))))[0]
      if (!member) { sendError('NOT_GROUP_MEMBER'); return }
    }

    const fromUser = (await dependencies.database.select({ name: users.name }).from(users).where(eq(users.id, fromId)))[0]
    const fromName = fromUser?.name ?? fromId

    let groupName: string | undefined
    if (kind === 'group') {
      const grp = (await dependencies.database.select({ name: groups.name }).from(groups).where(eq(groups.id, to)))[0]
      groupName = grp?.name ?? to
    }

    const payload: WsOutgoingMsg = {
      type: 'stream',
      kind,
      from: fromId,
      fromName,
      to,
      run_id,
      event_type,
      data,
      ts: Date.now(),
      ...(groupName ? { groupName } : {}),
    }

    if (kind === 'direct') {
      send(to, payload)
      // 仅针对 person 连接推回发送方自己（同 handleSend 的回显逻辑）
      if (to !== fromId && fromKind === 'person') ws.socket.send(JSON.stringify(payload))
    } else {
      const members = (await dependencies.database
        .select({ user_id: groupMembers.user_id })
        .from(groupMembers)
        .where(eq(groupMembers.group_id, to)))
        .map(r => r.user_id)
        .filter(id => id !== fromId)
      broadcast(members, payload)
    }
  }

  return { handleConnection, handleAdminConnection, broadcastAdmin }
}
