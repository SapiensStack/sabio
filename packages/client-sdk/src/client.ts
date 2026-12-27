import mitt, { type Emitter } from 'mitt'
import { HttpClient } from './http.js'
import { WsManager } from './ws.js'
import { SessionManager } from './session.js'
import { GroupManager } from './group.js'
import { ApiCallManager } from './apiCall.js'
import type {
  TeamchatClientOptions,
  TeamchatEvents,
  UserInfo,
  ChatMessage,
  SendMessageOptions,
  SendStreamEventOptions,
  SendTypingOptions,
  GroupMember,
  WsIncoming,
  PresenceEvent,
  PresenceSnapshotEvent,
  MemberJoinedEvent,
  MemberLeftEvent,
  SuperiorInfo,
  MessageAttachment,
  UploadMessageAttachmentOptions,
} from './types.js'

interface LoginOptions {
  /** 登录后自动建立 WS 连接，默认 false */
  autoConnect?: boolean
}

export class TeamchatClient {
  private _emitter: Emitter<TeamchatEvents>
  private http: HttpClient
  private wsManager: WsManager | null = null
  private opts: TeamchatClientOptions
  private _currentUser: UserInfo | null = null
  private _wsUrl: string | null = null
  private _currentToken: string | null = null

  /** 会话管理器：会话列表、已读状态、mention 等 */
  readonly sessions: SessionManager
  /** 群组管理器：创建/解散群组 */
  readonly groups: GroupManager
  /** API 调用管理器：请求/响应关联、格式校验和纠错重试 */
  readonly api: ApiCallManager
  /** 等待 ack 的 pending 请求：reqId → { resolve, reject, timer } */
  private _pendingAcks = new Map<string, {
    resolve: (msgId: string) => void
    reject: (err: Error) => void
    timer: ReturnType<typeof setTimeout>
  }>()

  /** 运行状态：活动计数和当前状态 */
  private _activeCount = 0
  private _workStatus: 'busy' | 'idle' = 'idle'

  /** 生成唯一请求 ID（用于关联 ack） */
  private static _genReqId(): string {
    return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
  }

  /** 订阅事件 */
  readonly on: Emitter<TeamchatEvents>['on']
  /** 取消订阅事件 */
  readonly off: Emitter<TeamchatEvents>['off']

  constructor(opts: TeamchatClientOptions) {
    this.opts = opts
    this.http = new HttpClient(opts.serverUrl, opts.fetchFactory)
    this._emitter = mitt<TeamchatEvents>()
    this.on = this._emitter.on.bind(this._emitter)
    this.off = this._emitter.off.bind(this._emitter)
    this.sessions = new SessionManager(this.http)
    this.groups = new GroupManager(this.http)
    this.api = new ApiCallManager(
      options => this.sendMessage(options),
      options => this.groups.createGroup(options),
      groupId => this.groups.dismissGroup(groupId),
    )
  }

  /** 当前登录用户，未登录时为 null */
  get currentUser(): UserInfo | null {
    return this._currentUser
  }

  /** 当前 JWT token（person 登录后可用），未登录时为 null */
  get currentToken(): string | null {
    return this._currentToken
  }

  /**
   * 通过已有 JWT 恢复登录状态（用于页面刷新后从 localStorage 恢复）
   * - 同步设置 JWT 和 WS URL，确保后续请求和连接可用
   * - 异步拉取 /api/auth/me 设置 _currentUser 和 sessions.myId
   * @param token JWT token
   * @param wsPath WS 路径，默认 '/ws/client'
   * @returns Promise，resolve 后 _currentUser 和 myId 均已就绪
   */
  async restoreSession(token: string, wsPath = '/ws/client'): Promise<void> {
    this.http.setJwt(token)
    this._currentToken = token
    this._wsUrl = this._buildWsUrl(wsPath, token)
    // 拉取当前用户信息，补全 _currentUser 和 myId
    const self = await this.getSelf()
    this._currentUser = self
    this.sessions.setMyId(self.id)
  }

  /** @deprecated use restoreSession */
  async _initWithToken(token: string, wsPath = '/ws/client'): Promise<void> {
    await this.restoreSession(token, wsPath)
  }

  // ── 登录 ────────────────────────────────────────────────

  /**
   * person 登录（账号密码）
   */
  async login(id: string, password: string, opts?: LoginOptions): Promise<UserInfo> {
    const res = await this.http.post<{ token: string; user: UserInfo }>('/api/auth/login', { id, password })
    this.http.setJwt(res.token)
    this._currentUser = res.user
    this._currentToken = res.token
    this._wsUrl = this._buildWsUrl('/ws/client', res.token)
    this.sessions.setMyId(res.user.id)

    if (opts?.autoConnect) await this.connect()
    return res.user
  }

  /**
   * agent 登录（api_token）
   */
  async loginAsAgent(apiToken: string, opts?: LoginOptions): Promise<void> {
    // HTTP 请求用 x-api-token header，WS 用 query param
    this.http.setApiToken(apiToken)
    // 运行时信息注入到 HTTP 客户端（每次 REST 请求自动带上）
    this.http.setRuntime(this.opts.runtime ?? null, this.opts.runtimeVersion ?? null)
    this._wsUrl = this._buildWsUrl('/ws/agent', apiToken)

    // 同步获取自身 id，确保 myId 在 connect() 前就绪，防止回声过滤失效
    try {
      const self = await this.getSelf()
      this._currentUser = self
      this.sessions.setMyId(self.id)
    } catch {
      // 获取失败不阻断登录，connect 后 myId 仍为 null 但 Bug1 服务端已兜底
    }

    if (opts?.autoConnect) await this.connect()
  }

  // ── WebSocket 连接 ───────────────────────────────────────

  /**
   * 建立 WebSocket 长连接（需先登录）
   */
  connect(): Promise<void> {
    if (!this._wsUrl) {
      return Promise.reject(new Error('Please login before connecting'))
    }

    return new Promise((resolve, reject) => {
      let resolved = false

      this.wsManager?.disconnect()

      this.wsManager = new WsManager({
        url: this._wsUrl!,
        wsFactory: this.opts.wsFactory,
        reconnect: this.opts.reconnect ?? {},
        logPrefix: this.opts.logPrefix !== undefined ? this.opts.logPrefix : '[sabio-sdk]',
        pingExtra: () => ({ work_status: this._workStatus }),
        onOpen: () => {
          if (!resolved) {
            resolved = true
            resolve()
          }
          this._emitter.emit('connected')
        },
        onClose: () => {
          this._failPendingAcks(new Error('WebSocket disconnected'))
          this._emitter.emit('disconnected')
        },
        onMessage: (data) => {
          this._handleMessage(data)
        },
        onError: (err) => {
          if (!resolved) {
            resolved = true
            reject(err)
          }
          this._emitter.emit('error', err)
        },
        onReconnecting: (attempt) => {
          this._emitter.emit('reconnecting', attempt)
        },
      })

      this.wsManager.connect()
    })
  }

  /**
   * 断开 WebSocket 连接
   */
  disconnect(): void {
    this.wsManager?.disconnect()
    this.wsManager = null
  }

  // ── 消息发送 ─────────────────────────────────────────────

  /**
   * 发送消息（私聊或群聊）
   * @returns Promise<string> server 分配的 messageId
   */
  sendMessage(opts: SendMessageOptions): Promise<string> {
    const { kind = 'direct', to, content, sourceMessageId, attachmentIds } = opts
    const reqId = TeamchatClient._genReqId()
    return new Promise<string>((resolve, reject) => {
      const timer = setTimeout(() => {
        this._pendingAcks.delete(reqId)
        reject(new Error(`sendMessage ack timeout (reqId=${reqId})`))
      }, 10_000)
      this._pendingAcks.set(reqId, { resolve, reject, timer })
      try {
        const frame: Record<string, unknown> = { type: 'send', kind, to, content, reqId }
        if (sourceMessageId) frame.source_message_id = sourceMessageId
        if (attachmentIds?.length) frame.attachment_ids = attachmentIds
        this._wsSend(JSON.stringify(frame))
      } catch (err) {
        clearTimeout(timer)
        this._pendingAcks.delete(reqId)
        reject(err)
      }
    })
  }

  /** 上传聊天消息附件，返回发送消息时需要携带的附件映射。 */
  async uploadMessageAttachment(opts: UploadMessageAttachmentOptions): Promise<MessageAttachment> {
    if (!this._currentUser) throw new Error('Client is not authenticated')
    const formData = new FormData()
    formData.append('kind', opts.kind)
    formData.append('from', this._currentUser.id)
    formData.append('to', opts.to)
    if (opts.sourceRef) formData.append('source_ref', opts.sourceRef)
    formData.append('file', opts.file, opts.fileName)
    const attachment = await this.http.postFormData<MessageAttachment & { id?: string }>('/api/chat-upload/attachment', formData)
    if (!attachment.id) throw new Error('Attachment upload response is missing id')
    return attachment as MessageAttachment
  }

  /**
   * 发送流式事件（fire-and-forget，不存库、不进消息监控列表）
   * @returns 底层 WebSocket send 完成后 resolve
   */
  async sendStreamEvent(opts: SendStreamEventOptions): Promise<void> {
    const { kind = 'direct', to, run_id, event_type, data } = opts
    this._wsSend(JSON.stringify({ type: 'stream', kind, to, run_id, event_type, data }))
  }

  /**
   * 发送"正在输入"状态
   */
  sendTyping(opts: SendTypingOptions): void {
    const { kind = 'direct', to, status } = opts
    this._wsSend(JSON.stringify({ type: 'typing', kind, to, status }))
  }

  // ── 运行状态上报 ─────────────────────────────────────────

  /** 当前工作状态 */
  get workStatus(): 'busy' | 'idle' {
    return this._workStatus
  }

  /**
   * 上报 Agent 运行状态，失败只打日志不抛异常
   */
  private reportRuntimeStatus(status: 'busy' | 'idle'): void {
    this._workStatus = status
    try {
      this._wsSend(JSON.stringify({ type: 'runtime_status', status }))
    } catch (err) {
      const prefix = this.opts.logPrefix !== undefined ? this.opts.logPrefix : '[sabio-sdk]'
      if (prefix !== null) console.warn(`${prefix} reportRuntimeStatus failed:`, err)
    }
  }

  /**
   * 活动计数管理：进入时 +1（0→1 发 busy），退出时 -1（1→0 发 idle）。
   * 返回 cleanup 函数，调用方必须在处理完成后调用。
   */
  busyScope(): () => void {
    this._activeCount++
    if (this._activeCount === 1) {
      this.reportRuntimeStatus('busy')
    }
    let released = false
    return () => {
      if (released) return
      released = true
      this._activeCount = Math.max(0, this._activeCount - 1)
      if (this._activeCount === 0) {
        this.reportRuntimeStatus('idle')
      }
    }
  }

  // ── REST 接口 ────────────────────────────────────────────

  /**
   * 获取所有用户列表（agent + person）
   */
  getUsers(): Promise<UserInfo[]> {
    return this.http.get<UserInfo[]>('/api/users')
  }

  /** 获取当前登录用户信息 */
  getSelf(): Promise<UserInfo> {
    return this.http.get<UserInfo>('/api/auth/me')
  }

  get httpClient(): HttpClient {
    return this.http
  }

  /**
   * 获取群组成员列表（含部门信息和可见性标记）
   * @param groupId 群组 id
   */
  async getGroupMembers(groupId: string): Promise<GroupMember[]> {
    const response = await this.http.get<{ created_by: string; members: GroupMember[] }>(
      `/api/groups/${encodeURIComponent(groupId)}/members`,
    )
    return response.members
  }

  /**
   * 查询某用户的上级列表
   * @param userId 目标用户 id
   * @returns 上级列表（含 id、name、所在部门名称、角色描述）
   */
  getUserSuperiors(userId: string): Promise<SuperiorInfo[]> {
    return this.http.get<SuperiorInfo[]>(`/api/users/${encodeURIComponent(userId)}/superiors`)
  }

  // ── 内部方法 ─────────────────────────────────────────────

  /** pong 等心跳消息降为 debug，其余保持 log；logPrefix=null 时静默 */
  private _logWsRecv(raw: string, isDebug: boolean): void {
    const prefix = this.opts.logPrefix !== undefined ? this.opts.logPrefix : '[sabio-sdk]'
    if (prefix === null) return
    const line = `${prefix} [ws recv] ${raw}`
    if (isDebug) console.debug(line)
    else console.log(line)
  }

  private _buildWsUrl(path: string, token: string): string {
    const base = this.opts.serverUrl.replace(/^http/, 'ws').replace(/\/$/, '')
    let url = `${base}${path}?token=${encodeURIComponent(token)}`
    if (this.opts.runtime)        url += `&runtime=${encodeURIComponent(this.opts.runtime)}`
    if (this.opts.runtimeVersion) url += `&runtime_version=${encodeURIComponent(this.opts.runtimeVersion)}`
    return url
  }

  private _wsSend(data: string): void {
    if (!this.wsManager) {
      throw new Error('WebSocket is not connected. Call connect() first.')
    }
    this.wsManager.send(data)
  }

  /** 连接关闭后旧连接不会补发 ACK，立即失败并清理全部等待项。 */
  private _failPendingAcks(error: Error): void {
    for (const pending of this._pendingAcks.values()) {
      clearTimeout(pending.timer)
      pending.reject(error)
    }
    this._pendingAcks.clear()
  }

  private _handleMessage(raw: string): void {
    let msg: WsIncoming
    try {
      msg = JSON.parse(raw) as WsIncoming
    } catch {
      this._logWsRecv(raw, false)
      return
    }

    this._logWsRecv(raw, msg.type === 'pong')

    if (msg.type === 'message') {
      // 过滤不需要处理的消息：非发给自己的私聊 + 自己发出的消息（回声过滤）
      // myId 未就绪时保守 pass，不过滤
      const myId = this.sessions.getMyId()
      if (myId) {
        if (msg.kind === 'direct' && msg.to !== myId) return
        if (msg.from === myId) return
      }
      const { type: _type, ...chatMsg } = msg
      // 先更新 sessions 数据层，再触发外部事件
      this.sessions.handleIncomingMessage(chatMsg)
      // 仅调用方消费匹配临时群中的目标响应；请求方消息仍走普通 message 处理器。
      if (this.api.handleIncomingMessage(chatMsg)) return
      this._emitter.emit('message', chatMsg)
    } else if (msg.type === 'typing') {
      this.sessions.handleTyping(msg.from, msg.fromName, msg.kind, msg.to, msg.status === 'start')
      this._emitter.emit('typing', {
        from: msg.from,
        fromName: msg.fromName,
        kind: msg.kind,
        to: msg.to,
        status: msg.status,
      })
    } else if (msg.type === 'ack') {
      const reqId = msg.reqId
      if (reqId) {
        const pending = this._pendingAcks.get(reqId)
        if (pending) {
          clearTimeout(pending.timer)
          this._pendingAcks.delete(reqId)
          pending.resolve(msg.msgId)
        }
      }
    } else if (msg.type === 'error') {
      const reqId = msg.reqId
      if (reqId) {
        const pending = this._pendingAcks.get(reqId)
        if (pending) {
          clearTimeout(pending.timer)
          this._pendingAcks.delete(reqId)
          pending.reject(new Error(`sendMessage error: ${msg.code}`))
        }
      }
    } else if (msg.type === 'presence') {
      this.sessions.handlePresence(msg.userId, msg.status)
      this._emitter.emit('presence', { userId: msg.userId, status: msg.status } satisfies PresenceEvent)
    } else if (msg.type === 'presence_snapshot') {
      this.sessions.handlePresenceSnapshot(msg.onlineIds)
      this._emitter.emit('presence_snapshot', { onlineIds: msg.onlineIds } satisfies PresenceSnapshotEvent)
    } else if (msg.type === 'member_joined') {
      const evt: MemberJoinedEvent = { groupId: msg.groupId, groupName: msg.groupName, userId: msg.userId }
      this.sessions.handleMemberJoined({ id: msg.groupId, name: msg.groupName, created_at: Date.now(), lastMsgAt: null })
      this._emitter.emit('member_joined', evt)
    } else if (msg.type === 'member_left') {
      const evt: MemberLeftEvent = { groupId: msg.groupId, userId: msg.userId }
      this.sessions.handleMemberLeft(msg.groupId)
      this._emitter.emit('member_left', evt)
    } else if (msg.type === 'stream') {
      // 过滤：非发给自己的私聊 + 自己发出的（回声过滤）
      const myId = this.sessions.getMyId()
      if (myId) {
        if (msg.kind === 'direct' && msg.to !== myId) return
        if (msg.from === myId) return
      }
      this._emitter.emit('stream', msg)
    }
    // pong 静默处理
  }
}
