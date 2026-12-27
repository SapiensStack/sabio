/**
 * SessionManager
 *
 * 统一管理会话数据，是 SDK 的核心数据层：
 *
 * 1. 会话列表（directSessions / groupSessions）
 *    - 初始化加载、收到新消息时自动更新 lastMsgAt 并排序
 *
 * 2. 消息缓存（messages / hasMore）
 *    - 历史消息分页加载、WS 新消息实时推送、乐观插入、去重
 *
 * 3. 已读状态（lastReadAt）
 *    - 从服务端 syncReadStatus 初始化，markRead debounce 上报
 *    - 计算属性：isRead / getUnreadCount / getFirstUnreadMsgId
 *
 * 4. Mention（firstMentionMsgId + fromName）
 *    - 来自服务端实时计算，不本地存储
 *
 * 5. 在线状态（onlineUsers）
 *    - 由 presence_snapshot / presence 事件驱动
 *
 * 6. Typing 状态（typingUsers）
 *    - 由 typing 事件驱动，10s 自动过期
 *
 * 对外通过 mitt 事件通知数据变更，UI 层订阅后更新响应式状态。
 */

import mitt, { type Emitter } from 'mitt'
import { isApiCallGroupName } from './apiCall.js'
import type { HttpClient } from './http.js'
import type {
  UserInfo,
  ChatMessage,
  SessionUser,
  SessionGroup,
  ReadStatusItem,
  ReadStatusChangedPayload,
} from './types.js'

// ── 内部类型 ──────────────────────────────────────────────

/** typing 状态条目 */
export interface TypingEntry {
  fromId:   string
  fromName: string
  kind:     'direct' | 'group'
  peerId:   string
}

/** SessionManager 对外事件 */
type SessionManagerEvents = {
  /** 已读时间戳变更（markRead 触发） */
  readStatusChanged: ReadStatusChangedPayload
  /** 私聊会话列表变更 */
  directSessionsChanged: SessionUser[]
  /** 群聊会话列表变更 */
  groupSessionsChanged: SessionGroup[]
  /** 某会话消息列表变更（新消息推送 / 历史加载 / 乐观插入等） */
  messagesChanged: { key: string; messages: ChatMessage[] }
  /** 在线状态变更 */
  presenceChanged: { onlineIds: string[] }
  /** Typing 状态变更 */
  typingChanged: { key: string; entries: TypingEntry[] }
}

interface PendingUpdate {
  kind: 'direct' | 'group'
  peerId: string
  lastReadAt: number
}

// 已读状态不再使用 localStorage 持久化，改为内存缓存 + 服务端同步
const DEBOUNCE_MS = 2000
const MAX_BATCH   = 100
const PAGE_SIZE   = 50

// ── 工具函数 ──────────────────────────────────────────────

function sessionKey(kind: 'direct' | 'group', peerId: string): string {
  return `${kind}:${peerId}`
}

// ── SessionManager ────────────────────────────────────────

export class SessionManager {
  private http:     HttpClient
  private _emitter: Emitter<SessionManagerEvents>

  // ── 会话列表 ──────────────────────────────────────────────
  private _directSessions: SessionUser[]  = []
  private _groupSessions:  SessionGroup[] = []
  /** key → lastMsgAt（用于会话排序） */
  private _lastMsgAt: Record<string, number> = {}

  // ── 消息缓存 ──────────────────────────────────────────────
  private _messages: Record<string, ChatMessage[]> = {}
  private _hasMore:  Record<string, boolean>        = {}
  private _hasNewer: Record<string, boolean>        = {}
  /** 锚点窗口已连续加载到的最新历史消息，不受实时消息插入影响。 */
  private _newerCursor: Record<string, number | undefined> = {}

  // ── 已读状态 ──────────────────────────────────────────────
  private _readCache: Record<string, number> = {}
  private _mentionCache: Record<string, { msgId: string; fromName: string } | null> = {}
  private _unreadCountCache: Record<string, number> = {}
  private _pending: Map<string, PendingUpdate> = new Map()
  private _flushTimer: ReturnType<typeof setTimeout> | null = null
  private _flushPromise: Promise<void> | null = null
  private _flushRetryAttempt = 0
  /** 正在执行的完整全量同步；并发调用复用同一请求。 */
  private _activeReadStatusSync: Promise<void> | null = null

  // ── 在线状态 ──────────────────────────────────────────────
  private _onlineIds: Set<string> = new Set()

  // ── Typing 状态 ───────────────────────────────────────────
  private _typingUsers: Record<string, Record<string, { entry: TypingEntry; timer: ReturnType<typeof setTimeout> }>> = {}

  // ── 当前登录用户 id ────────────────────────────────────────
  private _myId: string | null = null

  readonly on:  Emitter<SessionManagerEvents>['on']
  readonly off: Emitter<SessionManagerEvents>['off']

  constructor(http: HttpClient) {
    this.http     = http
    this._emitter = mitt<SessionManagerEvents>()
    this.on  = this._emitter.on.bind(this._emitter)
    this.off = this._emitter.off.bind(this._emitter)
  }

  // ── 初始化（登录后调用）──────────────────────────────────

  /**
   * 设置当前登录用户 id，用于消息去重、未读计算等。
   * login() / loginAsAgent() 完成后由 TeamchatClient 调用。
   */
  setMyId(id: string): void {
    this._myId = id
  }

  getMyId(): string | null {
    return this._myId
  }

  // ── 会话列表 ──────────────────────────────────────────────

  /** 拉取私聊会话列表（含 lastMsgAt），更新内部缓存并触发事件 */
  async fetchUsers(): Promise<SessionUser[]> {
    const list = await this.http.get<SessionUser[]>('/api/users?include_system=1')
    this._directSessions = list
    list.forEach(u => {
      // null/undefined 写 0，确保所有会话都有排序基准
      this._lastMsgAt[sessionKey('direct', u.id)] = u.lastMsgAt ?? 0
    })
    this._emitter.emit('directSessionsChanged', this._getDirectSessions())
    return list
  }

  /** 拉取群聊会话列表（含 lastMsgAt），更新内部缓存并触发事件 */
  async fetchGroups(): Promise<SessionGroup[]> {
    const list = await this.http.get<SessionGroup[]>('/api/groups')
    this._groupSessions = list
    list.forEach(g => {
      this._lastMsgAt[sessionKey('group', g.id)] = g.lastMsgAt ?? 0
    })
    this._emitter.emit('groupSessionsChanged', this._getGroupSessions())
    return list
  }

  /** 获取私聊会话列表（按 lastMsgAt 倒序，自己排除在外） */
  getDirectSessions(): SessionUser[] {
    return this._getDirectSessions()
  }

  /** 获取群聊会话列表（按 lastMsgAt 倒序） */
  getGroupSessions(): SessionGroup[] {
    return this._getGroupSessions()
  }

  /** 获取 lastMsgAt */
  getLastMsgAt(kind: 'direct' | 'group', peerId: string): number {
    return this._lastMsgAt[sessionKey(kind, peerId)] ?? 0
  }

  private _getDirectSessions(): SessionUser[] {
    return this._directSessions.slice().sort((a, b) => {
      const ta = this._lastMsgAt[sessionKey('direct', a.id)] ?? 0
      const tb = this._lastMsgAt[sessionKey('direct', b.id)] ?? 0
      return tb - ta
    })
  }

  private _getGroupSessions(): SessionGroup[] {
    return this._groupSessions.slice().sort((a, b) => {
      const ta = this._lastMsgAt[sessionKey('group', a.id)] ?? 0
      const tb = this._lastMsgAt[sessionKey('group', b.id)] ?? 0
      return tb - ta
    })
  }

  // ── 消息缓存 ──────────────────────────────────────────────

  /**
   * 拉取历史消息（首次进入会话）
   *
   * @param includeUnread 为 true 时加载围绕首条未读消息的固定大小窗口
   */
  async fetchMessages(
    kind: 'direct' | 'group',
    peerId: string,
    opts?: { includeUnread?: boolean; lastReadAt?: number }
  ): Promise<ChatMessage[]> {
    const key = sessionKey(kind, peerId)

    // 构造查询参数
    const params = new URLSearchParams({ limit: String(PAGE_SIZE) })
    if (opts?.includeUnread && opts?.lastReadAt !== undefined) {
      params.set('include_unread', '1')
      params.set('last_read_at', String(opts.lastReadAt))
    }

    const path = kind === 'direct'
      ? `/api/messages/direct/${encodeURIComponent(peerId)}?${params}`
      : `/api/messages/group/${encodeURIComponent(peerId)}?${params}`

    const res = await this.http.get<{
      data: ChatMessage[]
      hasMore: boolean
      hasOlder?: boolean
      hasNewer?: boolean
    }>(path)
    this._messages[key] = this._normalizeMsgs(res.data)
    this._hasMore[key]  = res.hasOlder ?? res.hasMore
    this._hasNewer[key] = res.hasNewer ?? false
    const latestHistoryMessage = this._messages[key].at(-1)
    this._newerCursor[key] = latestHistoryMessage?.ts
    this._emitter.emit('messagesChanged', { key, messages: this._messages[key] })
    return this._messages[key]
  }

  /** 加载更早的历史消息（翻页） */
  async fetchMoreMessages(kind: 'direct' | 'group', peerId: string): Promise<number> {
    const key = sessionKey(kind, peerId)
    if (!this._hasMore[key]) return 0

    const existing = this._messages[key] ?? []
    const earliest = existing[0]
    if (!earliest) return 0

    const before = earliest.ts ?? 0
    const res = await this.http.get<{ data: ChatMessage[]; hasMore: boolean; hasOlder?: boolean }>(
      kind === 'direct'
        ? `/api/messages/direct/${encodeURIComponent(peerId)}?limit=${PAGE_SIZE}&before=${before}`
        : `/api/messages/group/${encodeURIComponent(peerId)}?limit=${PAGE_SIZE}&before=${before}`
    )
    if (res.data.length === 0) {
      this._hasMore[key] = false
      this._emitter.emit('messagesChanged', { key, messages: this._messages[key] })
      return 0
    }

    this._messages[key] = [...this._normalizeMsgs(res.data), ...existing]
    this._hasMore[key]  = res.hasOlder ?? res.hasMore
    this._emitter.emit('messagesChanged', { key, messages: this._messages[key] })
    return res.data.length
  }

  /** 加载锚点窗口之后的较新消息。 */
  async fetchNewerMessages(kind: 'direct' | 'group', peerId: string): Promise<number> {
    const key = sessionKey(kind, peerId)
    if (!this._hasNewer[key]) return 0

    const existing = this._messages[key] ?? []
    const cursor = this._newerCursor[key]
    if (!cursor) return 0

    const res = await this.http.get<{ data: ChatMessage[]; hasNewer?: boolean }>(
      kind === 'direct'
        ? `/api/messages/direct/${encodeURIComponent(peerId)}?limit=${PAGE_SIZE}&after=${cursor}`
        : `/api/messages/group/${encodeURIComponent(peerId)}?limit=${PAGE_SIZE}&after=${cursor}`
    )
    if (res.data.length === 0) {
      this._hasNewer[key] = false
      this._emitter.emit('messagesChanged', { key, messages: this._messages[key] })
      return 0
    }

    const existingIds = new Set(existing.map(message => message.id))
    const normalizedMessages = this._normalizeMsgs(res.data)
    const newerMessages = normalizedMessages.filter(message => !existingIds.has(message.id))
    this._messages[key] = [...existing, ...newerMessages]
      .sort((left, right) => (left.ts ?? 0) - (right.ts ?? 0))
    this._hasNewer[key] = res.hasNewer ?? false
    const latestHistoryMessage = normalizedMessages.at(-1)
    if (latestHistoryMessage) {
      this._newerCursor[key] = latestHistoryMessage.ts ?? 0
    }
    this._emitter.emit('messagesChanged', { key, messages: this._messages[key] })
    return newerMessages.length
  }

  /** 获取某会话的消息列表 */
  getMessages(kind: 'direct' | 'group', peerId: string): ChatMessage[] {
    return this._messages[sessionKey(kind, peerId)] ?? []
  }

  /** 某会话是否还有更多历史消息 */
  hasMoreMessages(kind: 'direct' | 'group', peerId: string): boolean {
    return !!this._hasMore[sessionKey(kind, peerId)]
  }

  /** 某会话锚点窗口之后是否还有较新消息。 */
  hasNewerMessages(kind: 'direct' | 'group', peerId: string): boolean {
    return !!this._hasNewer[sessionKey(kind, peerId)]
  }

  /**
   * 乐观插入（发送消息后立即在本地显示）
   * @param tempId 临时 id
   * @param msg    本地构造的消息
   */
  optimisticPush(tempId: string, msg: ChatMessage): void {
    const key = sessionKey(msg.kind, msg.kind === 'direct' ? msg.to : msg.to)
    if (!this._messages[key]) this._messages[key] = []
    if (!this._messages[key].find(m => m.id === tempId)) {
      this._messages[key] = [...this._messages[key], msg]
    }
    this._updateLastMsgAt(key, msg.ts)
    this._emitter.emit('messagesChanged', { key, messages: this._messages[key] })
  }

  /** 用服务端真实 id 替换乐观插入的临时 id */
  replaceTempMsg(tempId: string, realId: string): void {
    for (const key of Object.keys(this._messages)) {
      const list = this._messages[key]
      const idx  = list.findIndex(m => m.id === tempId)
      if (idx !== -1) {
        this._messages[key] = list.map((m, i) => i === idx ? { ...m, id: realId } : m)
        this._emitter.emit('messagesChanged', { key, messages: this._messages[key] })
        return
      }
    }
  }

  // ── 群组变更推送（由 TeamchatClient 调用）────────────────────

  /**
   * 收到群消息时，若该群不在会话列表，自动拉取群信息并补入。
   * 处理 member_joined 推送丢失（网络抖动/断连错过）等场景。
   * 幂等、静默失败。
   */
  private async _ensureGroupSession(groupId: string): Promise<void> {
    if (this._groupSessions.some(g => g.id === groupId)) return
    try {
      const group = await this.http.get<SessionGroup>(`/api/groups/${encodeURIComponent(groupId)}`)
      if (!this._groupSessions.some(g => g.id === group.id)) {
        this._groupSessions = [...this._groupSessions, group]
        this._lastMsgAt[sessionKey('group', group.id)] = group.lastMsgAt ?? 0
        this._emitter.emit('groupSessionsChanged', this._getGroupSessions())

        // API Call 临时群生命周期短且不展示会话角标，避免为其触发全量已读扫描。
        if (!isApiCallGroupName(group.name)) {
          try {
            const countKey = sessionKey('group', group.id)
            await this._syncSessionReadStatus('group', group.id)
            this._emitter.emit('readStatusChanged', { key: countKey, lastReadAt: this._readCache[countKey] ?? 0 })
          } catch {
            // 未读数拉取失败不影响群补入
          }
        }
      }
    } catch {
      // 拉取失败静默忽略，下次收到消息时会再试
    }
  }

  /**
   * 处理自己加入群推送：将新群加入 _groupSessions 并触发变更事件。
   * 幂等：若已存在同 id 群组则忽略。
   * 加入后单独拉取未读数，写入 _unreadCountCache 并触发 UI 刷新。
   */
  handleMemberJoined(group: SessionGroup): void {
    if (this._groupSessions.some(g => g.id === group.id)) return
    this._groupSessions = [...this._groupSessions, group]
    this._lastMsgAt[sessionKey('group', group.id)] = group.lastMsgAt ?? 0
    this._emitter.emit('groupSessionsChanged', this._getGroupSessions())

    // API Call 临时群已在创建时初始化已读状态，不需要执行昂贵的全量同步。
    if (isApiCallGroupName(group.name)) return

    // 仅同步新加入群的已读状态，避免普通入群触发全量会话扫描。
    const countKey = sessionKey('group', group.id)
    this._syncSessionReadStatus('group', group.id).then(() => {
      this._emitter.emit('readStatusChanged', { key: countKey, lastReadAt: this._readCache[countKey] ?? 0 })
    }).catch(() => {
      // 未读数拉取失败不影响群补入
    })
  }

  /**
   * 处理自己离开群推送：从 _groupSessions 中移除指定群并触发变更事件。
   */
  handleMemberLeft(groupId: string): void {
    const before = this._groupSessions.length
    this._groupSessions = this._groupSessions.filter(g => g.id !== groupId)
    if (this._groupSessions.length !== before) {
      this._emitter.emit('groupSessionsChanged', this._getGroupSessions())
    }
  }

  // ── WS 消息推送（由 TeamchatClient 调用）──────────────────

  /**
   * 处理收到的新消息：推送到消息缓存，更新 lastMsgAt，触发变更事件。
   * 由 TeamchatClient 在 on('message') 回调里调用。
   */
  handleIncomingMessage(msg: ChatMessage): void {
    const myId = this._myId
    const key  = msg.kind === 'direct'
      ? sessionKey('direct', msg.from === myId ? msg.to : msg.from)
      : sessionKey('group', msg.to)

    // 群消息：若该群不在会话列表，自动补入（处理 member_joined 推送丢失的场景）
    if (msg.kind === 'group' && !this._groupSessions.some(g => g.id === msg.to)) {
      this._ensureGroupSession(msg.to).catch(() => {})
    }

    if (!this._messages[key]) this._messages[key] = []

    const isDuplicate =
      this._messages[key].find(m => m.id === msg.id) ||
      this._messages[key].find(m =>
        m.id.startsWith('temp-') &&
        m.from === msg.from &&
        m.content === msg.content &&
        Math.abs((m.ts ?? 0) - msg.ts) < 2000
      )

    if (!isDuplicate) {
      this._messages[key] = [...this._messages[key], msg]
      this._updateLastMsgAt(key, msg.ts)
      this._emitter.emit('messagesChanged', { key, messages: this._messages[key] })
      this._emitter.emit(
        msg.kind === 'direct' ? 'directSessionsChanged' : 'groupSessionsChanged',
        msg.kind === 'direct' ? this._getDirectSessions() : this._getGroupSessions() as SessionGroup[]
      )

      // 增量更新未读数（仅对方发的消息）
      if (msg.from !== myId) {
        const countKey = msg.kind === 'direct'
          ? sessionKey('direct', msg.from === myId ? msg.to : msg.from)
          : sessionKey('group', msg.to)
        if (this._unreadCountCache[countKey] !== undefined && this._unreadCountCache[countKey] >= 0) {
          this._unreadCountCache[countKey]++
        }
      }
    }

    // 清除 typing 状态
    if (msg.from !== myId) {
      const typingKey = msg.kind === 'direct'
        ? sessionKey('direct', msg.from)
        : sessionKey('group', msg.to)
      this._clearTypingUser(typingKey, msg.from)
    }
  }

  // ── 在线状态 ──────────────────────────────────────────────

  /** 处理在线状态快照（连接时服务端推送） */
  handlePresenceSnapshot(onlineIds: string[]): void {
    this._onlineIds = new Set(onlineIds)
    this._emitter.emit('presenceChanged', { onlineIds })
  }

  /** 处理单个用户在线状态变更 */
  handlePresence(userId: string, status: 'online' | 'offline'): void {
    if (status === 'online') {
      this._onlineIds.add(userId)
    } else {
      this._onlineIds.delete(userId)
    }
    this._emitter.emit('presenceChanged', { onlineIds: [...this._onlineIds] })
  }

  /** 判断某用户是否在线 */
  isOnline(userId: string): boolean {
    return this._onlineIds.has(userId)
  }

  /** 获取所有在线用户 id */
  getOnlineIds(): string[] {
    return [...this._onlineIds]
  }

  // ── Typing 状态 ───────────────────────────────────────────

  /** 处理 typing 事件 */
  handleTyping(fromId: string, fromName: string, kind: 'direct' | 'group', peerId: string, isTyping: boolean): void {
    const key = kind === 'direct' ? sessionKey('direct', fromId) : sessionKey('group', peerId)

    if (!this._typingUsers[key]) this._typingUsers[key] = {}

    if (isTyping) {
      // 重置 timer
      if (this._typingUsers[key][fromId]?.timer) {
        clearTimeout(this._typingUsers[key][fromId].timer)
      }
      const timer = setTimeout(() => {
        this._clearTypingUser(key, fromId)
      }, 10000)
      this._typingUsers[key][fromId] = {
        entry: { fromId, fromName, kind, peerId },
        timer,
      }
    } else {
      this._clearTypingUser(key, fromId)
      return
    }

    this._emitter.emit('typingChanged', { key, entries: this._getTypingEntries(key) })
  }

  /** 获取某会话中正在输入的用户列表 */
  getTypingEntries(kind: 'direct' | 'group', peerId: string): TypingEntry[] {
    const key = kind === 'direct' ? sessionKey('direct', peerId) : sessionKey('group', peerId)
    return this._getTypingEntries(key)
  }

  // ── 已读状态（与原有逻辑一致）─────────────────────────────

  /** 同步全量已读状态；轻量模式跳过服务端 mention 计算。 */
  async syncReadStatus(options: { lightweight?: boolean } = {}): Promise<void> {
    if (!options.lightweight && this._activeReadStatusSync) {
      return this._activeReadStatusSync
    }

    const sync = this._performReadStatusSync(options)
    if (options.lightweight) {
      return sync
    }

    this._activeReadStatusSync = sync
    try {
      await sync
    } finally {
      if (this._activeReadStatusSync === sync) this._activeReadStatusSync = null
    }
  }

  /** 执行一次全量同步并更新本地缓存。 */
  private async _performReadStatusSync(options: { lightweight?: boolean }): Promise<void> {
    const path = options.lightweight ? '/api/read-status?lightweight=1' : '/api/read-status'
    const remote = await this.http.get<Record<string, ReadStatusItem>>(path)
    for (const [key, item] of Object.entries(remote)) {
      this._applyReadStatus(key, item)
    }
  }

  /** 仅同步指定会话，供增量发现会话时使用。 */
  private async _syncSessionReadStatus(kind: 'direct' | 'group', peerId: string): Promise<void> {
    const key = sessionKey(kind, peerId)
    const item = await this.http.get<ReadStatusItem>(`/api/read-status/${kind}/${encodeURIComponent(peerId)}`)
    this._applyReadStatus(key, item)
  }

  /** 合并服务端已读状态到本地缓存，防止 lastReadAt 回退。 */
  private _applyReadStatus(key: string, item: ReadStatusItem): void {
    const remoteTs = item.lastReadAt ?? 0
    const localTs = this._readCache[key] ?? 0
    if (remoteTs > localTs) this._readCache[key] = remoteTs

    this._unreadCountCache[key] = item.unreadCount ?? 0

    if (key.startsWith('group:') && 'firstMentionMsgId' in item) {
      const msgId = item.firstMentionMsgId ?? null
      const fromName = item.firstMentionFromName ?? null
      this._mentionCache[key] = msgId ? { msgId, fromName: fromName ?? '' } : null
    }
  }

  getLastReadAt(kind: 'direct' | 'group', peerId: string): number {
    return this._readCache[sessionKey(kind, peerId)] ?? 0
  }

  getFirstMention(groupId: string): { msgId: string; fromName: string } | null {
    return this._mentionCache[sessionKey('group', groupId)] ?? null
  }

  getServerUnreadCount(kind: 'direct' | 'group', peerId: string): number {
    const key = sessionKey(kind, peerId)
    return this._unreadCountCache[key] ?? -1
  }

  getFirstMentionMsgId(groupId: string): string | null {
    return this._mentionCache[sessionKey('group', groupId)]?.msgId ?? null
  }

  isRead(kind: 'direct' | 'group', peerId: string, msg: ChatMessage): boolean {
    return (msg.ts ?? 0) <= this.getLastReadAt(kind, peerId)
  }

  getUnreadCount(kind: 'direct' | 'group', peerId: string, messages: ChatMessage[], myId: string): number {
    const lastReadAt = this.getLastReadAt(kind, peerId)
    return messages.filter(m => m.from !== myId && (m.ts ?? 0) > lastReadAt).length
  }

  getFirstUnreadMsgId(kind: 'direct' | 'group', peerId: string, messages: ChatMessage[], myId: string): string | null {
    const lastReadAt = this.getLastReadAt(kind, peerId)
    const unread = messages.filter(m => m.from !== myId && (m.ts ?? 0) > lastReadAt)
    return unread.length > 0 ? unread[0].id : null
  }

  markRead(kind: 'direct' | 'group', peerId: string, readAt: number): void {
    const key = sessionKey(kind, peerId)
    const current = this._readCache[key] ?? 0
    if (readAt <= current) return

    this._readCache[key] = readAt
    // 本地标记已读后，删除服务端缓存的未读数（置为 -1 = 未知）
    // 下次 syncReadStatus 时会重新从服务端拿准确値
    // 不直接归零：用户可能只读了最新几条消息，而不是全部未读
    delete this._unreadCountCache[key]
    this._emitter.emit('readStatusChanged', { key, lastReadAt: readAt })

    if (kind === 'group') {
      const mention = this._mentionCache[key]?.msgId
      if (mention) this._mentionCache[key] = null
    }

    const existing = this._pending.get(key)
    if (!existing || readAt > existing.lastReadAt) {
      this._pending.set(key, { kind, peerId, lastReadAt: readAt })
    }
    this._scheduleFlush()
  }

  async flushReadStatus(): Promise<void> {
    this._cancelFlush()
    await this._flushPending()
  }

  // ── 内部工具 ──────────────────────────────────────────────

  private _normalizeMsgs(msgs: ChatMessage[]): ChatMessage[] {
    // API 返回字段可能是 from_id / to_id，做 normalize（与 client.ts 的 getHistory 一致）
    return msgs.map(m => {
      const raw = m as ChatMessage & { from_id?: string; to_id?: string; from_name?: string; from_kind?: string; created_at?: number }
      return {
        id:       m.id,
        kind:     m.kind,
        from:     m.from ?? raw.from_id ?? '',
        fromName: m.fromName ?? raw.from_name ?? m.from ?? '',
        fromKind: m.fromKind ?? raw.from_kind as ChatMessage['fromKind'],
        to:       m.to ?? raw.to_id ?? '',
        content:  m.content,
        ts:       m.ts ?? raw.created_at ?? 0,
        ...(m.attachments ? { attachments: m.attachments } : {}),
        ...(m.groupName ? { groupName: m.groupName } : {}),
      }
    })
  }

  private _updateLastMsgAt(key: string, ts: number): void {
    if ((this._lastMsgAt[key] ?? 0) < ts) {
      this._lastMsgAt[key] = ts
    }
  }

  private _clearTypingUser(key: string, fromId: string): void {
    if (this._typingUsers[key]?.[fromId]) {
      clearTimeout(this._typingUsers[key][fromId].timer)
      delete this._typingUsers[key][fromId]
      this._emitter.emit('typingChanged', { key, entries: this._getTypingEntries(key) })
    }
  }

  private _getTypingEntries(key: string): TypingEntry[] {
    return Object.values(this._typingUsers[key] ?? {}).map(v => v.entry)
  }

  /** 安排唯一一次 debounce 或失败重试 flush。 */
  private _scheduleFlush(delay = DEBOUNCE_MS): void {
    if (this._flushTimer !== null) return
    this._flushTimer = setTimeout(() => {
      this._flushTimer = null
      this._flushPending().catch(() => {})
    }, delay)
  }

  private _cancelFlush(): void {
    if (this._flushTimer !== null) {
      clearTimeout(this._flushTimer)
      this._flushTimer = null
    }
  }

  /** 复用正在执行的 flush，避免手工 flush 与定时器重复发送。 */
  private _flushPending(): Promise<void> {
    if (this._flushPromise) return this._flushPromise
    const promise = this._doFlush().finally(() => {
      if (this._flushPromise === promise) this._flushPromise = null
    })
    this._flushPromise = promise
    return promise
  }

  /** 按服务端单批上限持续发送，失败时完整回队并安排退避重试。 */
  private async _doFlush(): Promise<void> {
    while (this._pending.size > 0) {
      const updates = [...this._pending.values()].slice(0, MAX_BATCH)
      for (const update of updates) this._pending.delete(sessionKey(update.kind, update.peerId))
      try {
        await this.http.post('/api/read-status', { updates })
        this._flushRetryAttempt = 0
      } catch {
        for (const update of updates) {
          const key = sessionKey(update.kind, update.peerId)
          const existing = this._pending.get(key)
          if (!existing || update.lastReadAt > existing.lastReadAt) {
            this._pending.set(key, update)
          }
        }
        this._flushRetryAttempt++
        const retryDelay = Math.min(DEBOUNCE_MS * 2 ** (this._flushRetryAttempt - 1), 30_000)
        this._scheduleFlush(retryDelay)
        return
      }
    }
  }
}
