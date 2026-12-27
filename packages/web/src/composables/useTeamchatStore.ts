/**
 * useTeamchatStore
 *
 * 将 SDK SessionManager 的事件桥接为 Vue reactive 数据。
 * 这是 web 层与 SDK 数据层之间的唯一桥接点。
 *
 * 使用方式：
 *   const store = useTeamchatStore()
 *   store.directSessions  // SessionUser[]（ref）
 *   store.groupSessions   // SessionGroup[]（ref）
 *   store.messages('direct', 'alice')   // ChatMessage[]
 *   store.hasMore('direct', 'alice')    // boolean
 *   store.isOnline('alice')             // boolean
 *   store.typingNames('direct', 'alice') // string[]
 */

import { ref, readonly, watch } from 'vue'
import { teamchat } from '@/composables/useTeamchat'
import type { SessionUser, SessionGroup, ChatMessage, TypingEntry } from '@sanguinius/sabio-client-sdk'
import type { ReasoningItem } from '@/types'

// ── 模块级单例（全局共享）──────────────────────────────────

/**
 * syncReadStatus 完成标志。
 * ChatWindow 进入会话时需等待此标志为 true，才能正确读到 getServerUnreadCount。
 */
const syncedReady = ref<boolean>(false)

const directSessions = ref<SessionUser[]>([])
const groupSessions  = ref<SessionGroup[]>([])

/** 消息缓存：key → ChatMessage[] */
const messagesMap = ref<Record<string, ChatMessage[]>>({})

/** hasMore 状态：key → boolean（由 messagesChanged 事件驱动，确保响应式） */
const hasMoreMap = ref<Record<string, boolean>>({})

/** 锚点窗口之后是否还有较新消息。 */
const hasNewerMap = ref<Record<string, boolean>>({})

/** 在线用户 id 集合 */
const onlineIds = ref<Set<string>>(new Set())

/** typing 状态：key → TypingEntry[] */
const typingMap = ref<Record<string, TypingEntry[]>>({})

/** 已读时间戳映射：key → lastReadAt（用于驱动未读角标响应式更新） */
const lastReadAtMap = ref<Record<string, number>>({})

/** 推理内容缓存：key → ReasoningItem（来自 send_stream_event，不存库，仅内存保留） */
const reasoningMap = ref<Record<string, ReasoningItem | null>>({})

// ── 订阅 SDK 事件 ─────────────────────────────────────────

teamchat.sessions.on('directSessionsChanged', (list) => {
  directSessions.value = list
})

teamchat.sessions.on('groupSessionsChanged', (list) => {
  groupSessions.value = list
})

teamchat.sessions.on('messagesChanged', ({ key, messages }) => {
  messagesMap.value = { ...messagesMap.value, [key]: messages }
  // 同步更新 hasMore 状态，确保响应式
  const [kind, ...rest] = key.split(':')
  const peerId = rest.join(':')
  hasMoreMap.value = { ...hasMoreMap.value, [key]: teamchat.sessions.hasMoreMessages(kind as 'direct' | 'group', peerId) }
  hasNewerMap.value = { ...hasNewerMap.value, [key]: teamchat.sessions.hasNewerMessages(kind as 'direct' | 'group', peerId) }
})

teamchat.sessions.on('presenceChanged', ({ onlineIds: ids }) => {
  onlineIds.value = new Set(ids)
})

teamchat.sessions.on('typingChanged', ({ key, entries }) => {
  typingMap.value = { ...typingMap.value, [key]: entries }
})

teamchat.sessions.on('readStatusChanged', ({ key, lastReadAt }) => {
  lastReadAtMap.value = { ...lastReadAtMap.value, [key]: lastReadAt }
})

// ── 流式推理处理（来自 send_stream_event 独立通道）─────────

/** 处理推理内容 delta */
function handleReasoningDelta(
  kind: 'direct' | 'group',
  peerId: string,
  run_id: string,
  delta: string,
  ts: number,
  from: string,
  fromName: string,
): void {
  const key = `${kind}:${peerId}`
  const existing = reasoningMap.value[key]

  if (!existing || existing.run_id !== run_id) {
    // 新 run：替换旧推理
    reasoningMap.value = { ...reasoningMap.value, [key]: { run_id, content: delta, ts, from, fromName } }
  } else {
    // 同 run：累加
    reasoningMap.value = {
      ...reasoningMap.value,
      [key]: { ...existing, content: existing.content + delta, ts },
    }
  }
}

/** 清除某会话的推理内容 */
function clearReasoning(kind: 'direct' | 'group', peerId: string): void {
  const key = `${kind}:${peerId}`
  if (reasoningMap.value[key] !== undefined) {
    const next = { ...reasoningMap.value }
    delete next[key]
    reasoningMap.value = next
  }
}

// ── 对外 API ──────────────────────────────────────────────

export function useTeamchatStore() {
  /** 获取某会话的消息列表 */
  function messages(kind: 'direct' | 'group', peerId: string): ChatMessage[] {
    return messagesMap.value[`${kind}:${peerId}`] ?? []
  }

  /** 某会话是否还有更多历史消息（响应式，依赖 hasMoreMap） */
  function hasMore(kind: 'direct' | 'group', peerId: string): boolean {
    const key = `${kind}:${peerId}`
    // 读取 hasMoreMap 触发响应式追踪
    return hasMoreMap.value[key] ?? false
  }

  /** 锚点窗口之后是否还有较新消息。 */
  function hasNewer(kind: 'direct' | 'group', peerId: string): boolean {
    return hasNewerMap.value[`${kind}:${peerId}`] ?? false
  }

  /** 某用户是否在线 */
  function isOnline(userId: string): boolean {
    return onlineIds.value.has(userId)
  }

  /** 获取某会话正在输入的用户名称列表 */
  function typingNames(kind: 'direct' | 'group', peerId: string): string[] {
    const key = `${kind}:${peerId}`
    return (typingMap.value[key] ?? []).map(e => e.fromName)
  }

  /** 获取某会话正在输入的完整条目 */
  function typingEntries(kind: 'direct' | 'group', peerId: string): TypingEntry[] {
    const key = `${kind}:${peerId}`
    return typingMap.value[key] ?? []
  }

  /** 某会话的最后消息时间戳（用于排序） */
  function lastMsgAt(kind: 'direct' | 'group', peerId: string): number {
    return teamchat.sessions.getLastMsgAt(kind, peerId)
  }

  /** 某会话未读消息数（响应式：依赖 messagesMap + lastReadAtMap，优先用服务端值） */
  function unreadCount(kind: 'direct' | 'group', peerId: string): number {
    void lastReadAtMap.value[`${kind}:${peerId}`]
    const server = teamchat.sessions.getServerUnreadCount(kind, peerId)
    if (server >= 0) return server
    const msgs = messagesMap.value[`${kind}:${peerId}`] ?? []
    const myId = teamchat.sessions.getMyId() ?? ''
    if (!myId) return 0
    return teamchat.sessions.getUnreadCount(kind, peerId, msgs, myId)
  }

  /** 某会话服务端未读数（-1 表示尚未从服务端同步） */
  function serverUnreadCount(kind: 'direct' | 'group', peerId: string): number {
    void lastReadAtMap.value[`${kind}:${peerId}`]
    return teamchat.sessions.getServerUnreadCount(kind, peerId)
  }

  /** 判断某条消息是否已读（响应式：依赖 lastReadAtMap） */
  function isMessageRead(kind: 'direct' | 'group', peerId: string, msg: { ts?: number; created_at?: number }): boolean {
    void lastReadAtMap.value[`${kind}:${peerId}`]  // 触发响应式追踪
    const lastReadAt = teamchat.sessions.getLastReadAt(kind, peerId)
    return (msg.ts ?? msg.created_at ?? 0) <= lastReadAt
  }

  /** 某会话首条未读消息 id（响应式：依赖 messagesMap + lastReadAtMap） */
  function firstUnreadMsgId(kind: 'direct' | 'group', peerId: string): string | null {
    const msgs = messagesMap.value[`${kind}:${peerId}`] ?? []
    const myId = teamchat.sessions.getMyId() ?? ''
    if (!myId) return null
    return teamchat.sessions.getFirstUnreadMsgId(kind, peerId, msgs, myId)
  }

  /** 标记 syncReadStatus 已完成（由 ChatLayout.onMounted 调用） */
  function markSynced(): void {
    syncedReady.value = true
  }

  /**
   * 等待 syncReadStatus 完成。
   * 如果已完成直接 resolve；否则监听直到变为 true。
   */
  function waitSynced(): Promise<void> {
    if (syncedReady.value) return Promise.resolve()
    return new Promise<void>(resolve => {
      const stop = watch(syncedReady, (val) => {
        if (val) { stop(); resolve() }
      })
    })
  }

  /** 获取某会话的推理内容 */
  function reasoning(kind: 'direct' | 'group', peerId: string): ReasoningItem | null {
    return reasoningMap.value[`${kind}:${peerId}`] ?? null
  }

  return {
    // 数据
    directSessions: readonly(directSessions),
    groupSessions:  readonly(groupSessions),
    lastReadAtMap:  readonly(lastReadAtMap),
    syncedReady:    readonly(syncedReady),
    // 方法
    messages,
    hasMore,
    hasNewer,
    isOnline,
    typingNames,
    typingEntries,
    lastMsgAt,
    unreadCount,
    serverUnreadCount,
    firstUnreadMsgId,
    isMessageRead,
    markSynced,
    waitSynced,

    // 流式推理
    handleReasoningDelta,
    clearReasoning,
    reasoning,
  }
}
