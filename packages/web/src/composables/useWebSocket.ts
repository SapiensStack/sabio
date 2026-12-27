/**
 * WebSocket 连接管理（基于 @sanguinius/sabio-client-sdk）
 *
 * SDK 内部已通过 SessionManager 处理：
 *   - message  → sessions.handleIncomingMessage（消息缓存、lastMsgAt、typing 清除）
 *   - typing   → sessions.handleTyping
 *   - presence → sessions.handlePresence / handlePresenceSnapshot
 *
 * 本文件只负责：
 *   - connected 状态同步
 *   - 浏览器通知
 *   - waiting 状态（等待 agent 回复的转圈动画）
 *   - connect / disconnect / send / sendAndAck 封装
 */
import { ref } from 'vue'
import { useChatStore } from '@/stores/chat'
import { useAuthStore } from '@/stores/auth'
import { teamchat } from '@/composables/useTeamchat'
import { isGranted, notify } from '@/composables/useNotification'
import { useClientSettings } from '@/composables/useClientSettings'
import { useTeamchatStore } from '@/composables/useTeamchatStore'
import type { WsIncomingMsg } from '@/types'
import { findSabioMeta, stripSabioMeta } from '@sanguinius/sabio-client-sdk'
import type { ChatMessage, StreamEventPayload } from '@sanguinius/sabio-client-sdk'
import { parseStreamMarker } from '@/utils/streamMeta'

const STREAM_NOTIFICATION_BODY_MAX_CHARS = 80
const STREAM_NOTIFICATION_CACHE_TTL_MS = 5 * 60 * 1000

interface StreamNotificationBuffer {
  chunks: string[]
  timer: ReturnType<typeof setTimeout>
}

const streamNotificationBuffers = new Map<string, StreamNotificationBuffer>()

function deleteStreamNotificationBuffer(runId: string): void {
  const existing = streamNotificationBuffers.get(runId)
  if (existing) clearTimeout(existing.timer)
  streamNotificationBuffers.delete(runId)
}

function rememberStreamNotificationChunk(runId: string, delta: string): void {
  if (!runId || !delta) return
  let entry = streamNotificationBuffers.get(runId)
  if (!entry) {
    entry = {
      chunks: [],
      timer: setTimeout(() => {
        streamNotificationBuffers.delete(runId)
      }, STREAM_NOTIFICATION_CACHE_TTL_MS),
    }
    streamNotificationBuffers.set(runId, entry)
  }
  entry.chunks.push(delta)
}

function compactNotificationBody(content: string): string {
  return content.replace(/\s+/g, ' ').trim().slice(0, STREAM_NOTIFICATION_BODY_MAX_CHARS)
}

/** 模块级 connected，供多个组件共享同一状态 */
const connected = ref<boolean>(false)

// ── 订阅 SDK 事件 ─────────────────────────────────────────

teamchat.on('connected', () => {
  connected.value = true
})

teamchat.on('disconnected', () => {
  connected.value = false
})

teamchat.on('message', (msg) => {
  // 数据层（消息推送、typing 清除）已由 SDK sessions 内部处理
  // 这里只处理 UI 侧逻辑：通知、waiting 状态

  const myId = useAuthStore().user?.id ?? null
  if (msg.from !== myId) {
    const key = msg.kind === 'direct'
      ? `direct:${msg.from}`
      : `group:${msg.to}`

    maybeSendNotification(msg)

    // stream meta 消息：只有 run_completed(final:true) 才代表流式结束，清除 waiting
    const marker = parseStreamMarker(msg.content ?? '')
    if (marker) {
      if (marker?.event_type === 'run_completed' && marker.data?.final === true) {
        const chat = useChatStore()
        chat.setWaiting(key, false)
      }
      return
    }

    // 收到对方普通消息时清除 waiting 状态（最终回复已到达）
    const chat = useChatStore()
    chat.setWaiting(key, false)
  }
})

/** 订阅 SDK stream 事件（推理思考内容，不存库） */
teamchat.on('stream', (payload: StreamEventPayload) => {
  const myId = useAuthStore().user?.id ?? null
  const store = useTeamchatStore()

  // 过滤：非发给自己的私聊
  if (payload.kind === 'direct' && payload.to !== myId) return
  // 过滤：自己发出的（回声）
  if (payload.from === myId) return

  const peerId = payload.kind === 'direct' ? payload.from : payload.to

  if (payload.event_type === 'reasoning_delta') {
    store.handleReasoningDelta(
      payload.kind,
      peerId,
      payload.run_id,
      (payload.data.delta as string) ?? '',
      payload.ts,
      payload.from,
      payload.fromName,
    )
  }
})

function maybeSendNotification(msg: ChatMessage): void {
  const { settings } = useClientSettings()
  if (!settings.value.notificationsOn) return
  if (!isGranted()) return

  const chat   = useChatStore()
  const store  = useTeamchatStore()
  const myId   = useAuthStore().user?.id ?? null
  const myName = store.directSessions.value.find(u => u.id === myId)?.name ?? ''

  if (msg.from === myId) return

  const marker = parseStreamMarker(msg.content ?? '')
  if (marker) {
    if (marker.event_type === 'content_delta') {
      const meta = findSabioMeta(msg.content ?? '', 'stream', 1)
      rememberStreamNotificationChunk(marker.run_id, meta ? stripSabioMeta(msg.content ?? '') : '')
      return
    }

    if (marker.event_type !== 'run_completed' || marker.data?.final !== true) return
    if (!marker.run_id) return

    const fullContent = streamNotificationBuffers.get(marker.run_id)?.chunks.join('') ?? ''
    deleteStreamNotificationBuffer(marker.run_id)

    const isDirectStream = msg.kind === 'direct'
    const isMentionStream = msg.kind === 'group' && (
      (myId   && fullContent.includes(`@${myId}`)) ||
      (myName && fullContent.includes(`@${myName}`))
    )
    if (!isDirectStream && !isMentionStream) return

    const key = isDirectStream ? `direct:${msg.from}` : `group:${msg.to}`
    if (!document.hidden && chat.activeKey === key) return

    const senderName = store.directSessions.value.find(u => u.id === msg.from)?.name ?? msg.from
    const groupName  = msg.kind === 'group'
      ? (store.groupSessions.value.find(g => g.id === msg.to)?.name ?? msg.to)
      : ''
    const title = isDirectStream ? senderName : groupName
    const body = compactNotificationBody(fullContent) || '回复已完成'

    notify(title, { body, onClick: () => {} })
    return
  }

  const isDirect  = msg.kind === 'direct'
  const isMention = msg.kind === 'group' && (
    (myId   && msg.content?.includes(`@${myId}`)) ||
    (myName && msg.content?.includes(`@${myName}`))
  )

  if (!isDirect && !isMention) return

  const key = isDirect ? `direct:${msg.from}` : `group:${msg.to}`
  if (!document.hidden && chat.activeKey === key) return

  const senderName = store.directSessions.value.find(u => u.id === msg.from)?.name ?? msg.from
  const groupName  = msg.kind === 'group'
    ? (store.groupSessions.value.find(g => g.id === msg.to)?.name ?? msg.to)
    : ''
  const title = isDirect ? senderName : groupName
  const body  = isDirect
    ? (msg.content ?? '').slice(0, 60)
    : `${senderName}：${(msg.content ?? '').slice(0, 50)}`

  notify(title, { body, onClick: () => {} })
}

export function useWebSocket(): {
  connected: typeof connected
  connect: () => void
  waitConnected: (timeout?: number) => Promise<boolean>
  send: (payload: WsIncomingMsg) => boolean
  sendAndAck: (payload: WsIncomingMsg) => Promise<string | null>
  disconnect: () => void
} {
  function connect(): void {
    teamchat.connect().catch((err) => {
      console.warn('[useWebSocket] connect error:', err)
    })
  }

  function waitConnected(timeout = 5000): Promise<boolean> {
    if (connected.value) return Promise.resolve(true)
    return new Promise((resolve) => {
      const deadline = Date.now() + timeout
      const check = setInterval(() => {
        if (connected.value) {
          clearInterval(check)
          resolve(true)
        } else if (Date.now() > deadline) {
          clearInterval(check)
          resolve(false)
        }
      }, 100)
    })
  }

  function send(payload: WsIncomingMsg): boolean {
    if (!connected.value) return false
    try {
      if (payload.type === 'send') {
        void teamchat.sendMessage({
          kind: payload.kind,
          to: payload.to,
          content: payload.content,
          attachmentIds: payload.attachmentIds,
        }).catch((err) => {
          console.warn('[useWebSocket] sendMessage error:', err)
        })
      } else if (payload.type === 'typing') {
        teamchat.sendTyping({ kind: payload.kind, to: payload.to, status: payload.status })
      }
      return true
    } catch {
      return false
    }
  }

  function sendAndAck(payload: WsIncomingMsg): Promise<string | null> {
    if (!connected.value) return Promise.resolve(null)
    if (payload.type !== 'send') {
      send(payload)
      return Promise.resolve(null)
    }

    const sendPayload = payload as Extract<WsIncomingMsg, { type: 'send' }>
    // SDK 通过 reqId 将 ack/error 与请求关联；保留 rejection 供聊天窗口展示失败原因。
    return teamchat.sendMessage({
      kind: sendPayload.kind,
      to: sendPayload.to,
      content: sendPayload.content,
      attachmentIds: sendPayload.attachmentIds,
    })
  }

  function disconnect(): void {
    teamchat.disconnect()
    connected.value = false
  }

  return { connected, connect, waitConnected, send, sendAndAck, disconnect }
}
