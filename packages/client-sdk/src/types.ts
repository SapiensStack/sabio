// ── WebSocket 抽象接口（兼容浏览器/Node.js/小程序） ────────

export interface WebSocketLike {
  send(data: string): void
  close(code?: number, reason?: string): void
  onopen: ((event: unknown) => void) | null
  onclose: ((event: unknown) => void) | null
  onmessage: ((event: { data: string }) => void) | null
  onerror: ((event: unknown) => void) | null
  readyState: number
}

export type WsFactory = (url: string) => WebSocketLike

/**
 * 自定义 HTTP 请求函数，签名与原生 fetch 一致。
 * 用于非标准环境（如小程序、Node.js 18 以下版本、测试 Mock）注入自定义实现。
 * 不传则默认使用 globalThis.fetch。
 */
export type FetchFactory = (url: string, init?: RequestInit) => Promise<Response>

// ── 重连配置 ───────────────────────────────────────────────

export interface ReconnectOptions {
  /** 初始延迟 ms，默认 1000 */
  baseDelay?: number
  /** 最大延迟 ms，默认 30000 */
  maxDelay?: number
  /** 最大重试次数，默认不限 */
  maxAttempts?: number
}

// ── 初始化配置 ─────────────────────────────────────────────

export interface TeamchatClientOptions {
  /** Sabio server 地址，如 https://chat.example.com */
  serverUrl: string
  /**
   * agent 运行时标识（agent 连接必填，person 不需要）
   * 取值由 Sabio 服务端运行时目录定义，例如 agno、wfe、app
   */
  runtime?: string
  /**
   * agent 运行时版本（建议与 runtime 一起传入）
   * 首次连接时由 server 写入 DB，后续连接比对
   */
  runtimeVersion?: string
  /**
   * 自定义 WebSocket 工厂函数，用于非标环境（如小程序）
   * 不传则使用全局 WebSocket（浏览器/Node.js 18+）
   */
  wsFactory?: WsFactory
  /**
   * 指数退避重连配置
   * - 不传：默认开启（使用默认参数）
   * - 传对象：开启并使用指定参数
   * - 传 false：关闭自动重连
   */
  reconnect?: false | ReconnectOptions
  /**
   * 控制台日志前缀，默认 '[sabio-sdk]'
   * 设为 null 可关闭所有 SDK 日志
   */
  logPrefix?: string | null
  /**
   * 自定义 HTTP 请求函数，默认使用 globalThis.fetch。
   * 可用于小程序、旧版本 Node.js 或单元测试 Mock 注入。
   */
  fetchFactory?: FetchFactory
}

// ── 会话相关类型 ──────────────────────────────────────────────────

/** 展示在会话列表里的用户（私聊对方） */
export interface SessionUser extends UserInfo {
  /** 该会话最后一条消息的时间戳，ms（用于列表排序） */
  lastMsgAt: number | null
}

/** 展示在会话列表里的群组 */
export interface SessionGroup {
  id: string
  name: string
  created_at: number
  /** 该群最后一条消息的时间戳，ms */
  lastMsgAt: number | null
}

/** 单个会话的已读状态（与服务端接口对应） */
export interface ReadStatusItem {
  /** 最后已读时间戳，ms，0 表示未读过 */
  lastReadAt: number
  /** 未读消息数（服务端实时计算） */
  unreadCount?: number
  /** 群会话专属：lastReadAt 之后首条 @我 的消息 id，null 表示无未读 mention */
  firstMentionMsgId?: string | null
  /** 群会话专属：firstMentionMsgId 对应的发送者名称 */
  firstMentionFromName?: string | null
}

/** 已读状态变更事件载荷 */
export interface ReadStatusChangedPayload {
  key: string
  lastReadAt: number
}

/** 群组成员（含部门信息和可见性标记） */
export interface GroupMember extends UserInfo {
  /** 该成员所属的部门列表 */
  depts: { id: string; name: string }[]
  /** 当前登录用户是否可以与该成员发起私聊 */
  canChat: boolean
}

// ── 用户信息 ───────────────────────────────────────────────

export interface UserInfo {
  id: string
  name: string
  kind: 'agent' | 'person' | 'system'
  avatar: string | null
}

// ── 消息 ──────────────────────────────────────────────────

export interface ChatMessage {
  id: string
  kind: 'direct' | 'group'
  from: string
  fromName: string
  fromKind?: 'agent' | 'person' | 'system'
  to: string
  content: string
  attachments?: MessageAttachment[]
  ts: number
  groupName?: string
}

/** 消息正文中的原始附件引用与服务端存储地址映射。 */
export interface MessageAttachment {
  id: string
  sourceRef: string
  url: string
  name: string
  kind: 'image' | 'file'
  mimeType: string
  size: number
}

/** 上传聊天消息附件所需的上下文。 */
export interface UploadMessageAttachmentOptions {
  file: Blob
  fileName: string
  /** 正文中的原始附件引用；网页直接上传时可省略，由服务端使用云端 URL。 */
  sourceRef?: string
  kind: 'direct' | 'group'
  to: string
}

// ── 发送消息参数 ───────────────────────────────────────────

export interface SendMessageOptions {
  /** 默认 'direct' */
  kind?: 'direct' | 'group'
  to: string
  content: string
  /** 被动回复时传入来源消息 id；仅当与当前会话同 session 且发送方为 agent 时，server 才会据此原路投递到对应渠道（如飞书） */
  sourceMessageId?: string
  /** uploadMessageAttachment 返回的附件 ID。 */
  attachmentIds?: string[]
}

// ── 流式事件参数 ──────────────────────────────────────────

export interface SendStreamEventOptions {
  kind?: 'direct' | 'group'
  to: string
  run_id: string
  event_type: string
  data: Record<string, unknown>
}

export interface StreamEventPayload {
  kind: 'direct' | 'group'
  from: string
  fromName: string
  to: string
  run_id: string
  event_type: string
  data: Record<string, unknown>
  ts: number
  groupName?: string
}

// ── 正在输入参数 ───────────────────────────────────────────

export interface SendTypingOptions {
  kind?: 'direct' | 'group'
  to: string
  status: 'start' | 'stop'
}

// ── 事件类型 ──────────────────────────────────────────────

export interface TypingEvent {
  from: string
  fromName: string
  kind: 'direct' | 'group'
  to: string
  status: 'start' | 'stop'
}

// ── 群组管理 ──────────────────────────────────────────────

/** 创建群组的参数 */
export interface CreateGroupOptions {
  name: string
  memberIds: string[]
  workflowContext?: {
    workflowInstanceId: string
    stepId?: string
    ownerId?: string
    parentGroupId?: string
  }
}

/** 创建群组的返回值 */
export interface CreatedGroup {
  id: string
  name: string
  created_by: string | null
  created_at: number
}

/** 某用户的上级信息 */
export interface SuperiorInfo {
  id: string
  name: string
  /** 所在部门名称 */
  deptName: string
  /** 在该部门的角色描述 */
  roleDesc: string | null
}

// ── 在线状态事件 ──────────────────────────────────────────

export interface PresenceEvent {
  userId: string
  status: 'online' | 'offline'
}

export interface PresenceSnapshotEvent {
  onlineIds: string[]
}

// ── 群组变更事件 ──────────────────────────────────────────

/** 当前用户入群（WS 推送）：建群初始加入 / 动态加人 */
export interface MemberJoinedEvent {
  groupId: string
  groupName: string
  userId: string
}

/** 当前用户出群（WS 推送）：群解散 / 动态踢人 */
export interface MemberLeftEvent {
  groupId: string
  userId: string
}

export type TeamchatEvents = {
  /** 收到消息 */
  message: ChatMessage
  /** 收到流式事件 */
  stream: StreamEventPayload
  /** 对方正在输入 */
  typing: TypingEvent
  /** 用户上线/下线 */
  presence: PresenceEvent
  /** 连接时收到全量在线列表 */
  presence_snapshot: PresenceSnapshotEvent
  /** 当前用户入群（建群/动态加人）*/
  member_joined: MemberJoinedEvent
  /** 当前用户出群（群解散/动态踢人）*/
  member_left: MemberLeftEvent
  /** WS 连接成功 */
  connected: void
  /** WS 连接断开 */
  disconnected: void
  /** 发生错误 */
  error: Error
  /** 正在重连（attempt 从 1 开始） */
  reconnecting: number
}

// ── 服务端 WS 消息类型（内部用） ───────────────────────────

/** 为公开事件载荷补充 WebSocket 协议判别字段。 */
type WsEventMessage<Type extends string, Payload> = Payload & { type: Type }

type WsChatMessage = WsEventMessage<'message', ChatMessage>
type WsTypingEvent = WsEventMessage<'typing', TypingEvent>
type WsPresenceEvent = WsEventMessage<'presence', PresenceEvent>
type WsPresenceSnapshotEvent = WsEventMessage<'presence_snapshot', PresenceSnapshotEvent>
type WsMemberJoinedEvent = WsEventMessage<'member_joined', MemberJoinedEvent>
type WsMemberLeftEvent = WsEventMessage<'member_left', MemberLeftEvent>
type WsStreamEvent = WsEventMessage<'stream', StreamEventPayload>

export type WsOutgoing =
  | { type: 'send'; kind: 'direct' | 'group'; to: string; content: string; reqId?: string; source_message_id?: string; attachment_ids?: string[] }
  | { type: 'typing'; kind: 'direct' | 'group'; to: string; status: 'start' | 'stop' }
  | { type: 'ping'; work_status?: 'busy' | 'idle' }
  | { type: 'runtime_status'; status: 'busy' | 'idle' }
  | { type: 'stream'; kind: 'direct' | 'group'; to: string; run_id: string; event_type: string; data: Record<string, unknown> }

export type WsIncoming =
  | WsChatMessage
  | WsTypingEvent
  | { type: 'ack'; msgId: string; reqId?: string }
  | { type: 'pong' }
  | { type: 'error'; code: string; reqId?: string }
  | WsPresenceEvent
  | WsPresenceSnapshotEvent
  | WsMemberJoinedEvent
  | WsMemberLeftEvent
  | WsStreamEvent
