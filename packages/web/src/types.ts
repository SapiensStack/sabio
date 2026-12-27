/**
 * 前端领域类型定义
 * 用户、群组、消息、WebSocket 消息、状态等
 */

import type { UserInfo, ChatMessage, TypingEvent as SdkTypingEvent } from '@sanguinius/sabio-client-sdk'

// ── 运行时环境变量 ─────────────────────────────────────────

export type EnvVarDynamic = string

export function isEnvVarDynamic(value: unknown): value is EnvVarDynamic {
  return typeof value === 'string'
}

// ── 用户 ───────────────────────────────────────────────────

/** 用户（直接复用 SDK UserInfo） */
export type User = UserInfo & { created_at?: number }

/** 登录后的认证用户 */
export type AuthUser = UserInfo

/** 管理员信息 */
export interface AdminUser {
  id: string
  name: string
}

/** Agent 模版简要信息（嵌入到用户里） */
export interface AgentTemplateBrief {
  id:       string
  name:     string
  persona:  string | null
  toolkits: { function_id: string }[] | null
  toolkit_configs?: Record<string, Record<string, any>> | null
}

/** Agent 模版完整信息 */
export interface AgentTemplate {
  id:          string
  name:        string
  description: string | null
  persona:     string | null
  toolkits:    { function_id: string }[] | null  // 已选工具函数列表，元素为 { function_id } 对象
  toolkit_configs: Record<string, Record<string, any>> | null
  skills:      string[] | null
  isDefault:   boolean
  created_by:      string | null  // 创建人 user_id，NULL = admin 创建
  created_by_name: string | null  // 创建人显示名（列表接口返回）
  created_at:  number
  updated_at:  number
}

export interface ConstructorParam {
  name: string
  type: string
  raw_type: string
  options: string[]
  default: any
  required: boolean
  description: string
  secret?: boolean
}

export interface ToolkitConfigEntry {
  id: string
  name: string
  source: 'agno' | 'mcp'
  image_name: string
  image_tag: string
  agno_version: string
  server_id?: string
  version?: string
  transport?: string
  url?: string
  command?: string
  extraAction?: {
    label: string
    method: 'POST'
    url: string
  }
  constructor_params: ConstructorParam[]
  values: Record<string, any>
  template_values?: Record<string, any>
  user_values?: Record<string, any>
}

/** 公司信息 */
export interface Company {
  id:         string
  name:       string
  owner_id:   string
  owner_name: string
  is_default: number
  created_at: number
}

/** 按 owner 分组的公司（用于二级级联） */
export interface CompanyByOwner {
  owner_id:   string
  owner_name: string
  companies:  Omit<Company, 'owner_id' | 'owner_name'>[]
}

/** paseo 配对 offer */
export interface PairingOffer {
  url:        string
  qr:         string   // ASCII 字符画二维码
  updated_at: number   // 上次上报时间戳（ms）
}

/** 管理端展示的插件凭据状态；明文凭据不会返回前端。 */
export interface AgentCredentialEntry {
  id: string
  name: string
  description: string
  configured: boolean | null
  injectMemory: boolean
  error: string | null
}

/** 带完整字段的 admin 端用户（列表接口中的 api_token 为脱敏值，复制需单独请求完整 token） */
export interface AdminUserFull extends User {
  api_token:       string | null
  template_id:     string | null
  template:        AgentTemplateBrief | null
  rules_override:  string | null
  persona:         string | null
  initial_memory:     string | null  // agent 初始记忆，注入系统提示词
  agent_env_override: Record<string, string> | null  // 成员级镜像环境变量覆盖（agno / paseo runtime）
  model_name:           string | null  // 平台托管 agent 按成员覆盖与全局配置计算出的有效模型名称
  runtime:            string | null  // agent 运行时标识，由服务端运行时目录定义
  runtime_version:    string | null  // agent 运行时版本（首次连接时写入）
  launch_mode:        'container' | 'native'  // agent 启动模式：container=平台容器托管，native=本机/非容器
  visibility_mode:    'default' | 'company'   // agent 可见性模式：default=组织规则，company=同公司互见
  company_id:         string | null  // agent 所属公司，null=全局成员
  lang:               string         // 语言偏好：en / zh，默认 zh
  is_temporary:       boolean        // 是否为曾由租约创建的短期成员
  canChat?:           boolean        // person 登录时：是否在可见范围内（admin 登录时不存在此字段）
  pairingOffer?:      PairingOffer | null  // 仅 runtime=paseo 时有值
  /** 仅容器托管 agent 有值；K8s 会返回 pending/stopping/image_pull_error/crash_loop/error 等细分状态 */
  containerStatus?:   'running' | 'stopped' | 'stopping' | 'not_found' | 'pending' | 'image_pull_error' | 'crash_loop' | 'error' | null
  wsConnected?:       boolean | null  // agent 当前是否存在 WebSocket 连接
}

// ── 群组 ───────────────────────────────────────────────────

export interface Group {
  id: string
  name: string
  created_at: number
}

/** 群组成员（含部门信息和可见性标记） */
export interface GroupMember extends UserInfo {
  depts:   { id: string; name: string }[]
  canChat: boolean
}

/** 带成员列表的群组（管理后台用） */
export interface GroupWithMembers extends Group {
  members: GroupMember[]
}

// ── 消息 ───────────────────────────────────────────────────

/**
 * 前端消息类型，基于 SDK ChatMessage 扩展：
 * - ts 改为可选（WS 消息有，历史消息可能没有）
 * - 新增 created_at（数据库时间戳）
 */
export interface Message extends Omit<ChatMessage, 'ts'> {
  ts?: number
  created_at?: number
}

// ── WebSocket 消息 ─────────────────────────────────────────

// ── Topic 图 ────────────────────────────────────────────────────────

/** Topic 图节点 */
export interface TopicNode {
  id:           string
  title:        string
  keywords:     string[]
  summary:      string
  messageCount: number
  status:       string
  /** D3 仓真光芺 - 运行时动态添加 */
  x?:  number
  y?:  number
  vx?: number
  vy?: number
  fx?: number | null
  fy?: number | null
}

/** Topic 图关系边 */
export interface TopicEdge {
  source:   string | TopicNode
  target:   string | TopicNode
  weight:   number
  relation: string
}

/** Topic WS 快照 */
export interface TopicWsSnapshot {
  id:          string
  title:       string
  keywords:    string[]
  agentId:     string | null
  weightEdges: { target: string; weight: number }[]
  updatedAt:   number
}

/** 流式事件类型 */
export type StreamEventTypeEnum =
  | 'run_started'
  | 'run_completed'
  | 'content_delta'
  | 'tool_call_started'
  | 'tool_call_completed'
  | 'run_error'
  | 'reasoning_delta'

/** 推理内容（来自 send_stream_event，不存库，仅内存保留） */
export interface ReasoningItem {
  run_id: string
  content: string
  ts: number
  from: string
  fromName: string
}

/** 服务端推送的 WS 消息（客户端接收） */
export type WsOutgoingMsg =
  | (ChatMessage & { type: 'message' })
  | { type: 'typing'; from: string; fromName: string; kind: 'direct' | 'group'; to: string; status: 'start' | 'stop' }
  | { type: 'ack'; msgId: string }
  | { type: 'pong' }
  | { type: 'error'; code: string }
  | { type: 'topic_created'; topic: TopicWsSnapshot }
  | { type: 'topic_updated'; topic: TopicWsSnapshot }
  | { type: 'presence'; userId: string; status: 'online' | 'offline' }
  | { type: 'presence_snapshot'; onlineIds: string[] }
  | { type: 'agent_status_changed'; agentId: string; workStatus: 'busy' | 'idle' }
  | { type: 'agent_work_status_snapshot'; statuses: Record<string, 'busy' | 'idle'> }
  | {
      type: 'stream'
      kind: 'direct' | 'group'
      from: string
      fromName: string
      to: string
      run_id: string
      event_type: StreamEventTypeEnum
      data: Record<string, unknown>
      ts: number
      groupName?: string
    }

/** 客户端发送的 WS 消息 */
export type WsIncomingMsg =
  | { type: 'send'; kind: 'direct' | 'group'; to: string; content: string; attachmentIds?: string[] }
  | { type: 'typing'; kind: 'direct' | 'group'; to: string; status: 'start' | 'stop' }
  | { type: 'ping' }

/** WS 消息联合类型（接收 + 发送） */
export type WsMessage = WsOutgoingMsg | WsIncomingMsg

// ── 状态 ───────────────────────────────────────────────────

/** 正在输入的用户状态，基于 SDK TypingEvent 扩展本地 timer */
export interface TypingState extends SdkTypingEvent {
  /** 自动清除 timer（10 秒后清除） */
  timer: ReturnType<typeof setTimeout>
}

// ── API 响应 ───────────────────────────────────────────────

export interface LoginResponse {
  token: string
  user: AuthUser
}

export interface AdminLoginResponse {
  token: string
  kind:  'admin' | 'person'
  admin?: AdminUser   // kind='admin' 时有
  user?:  AuthUser & { default_company_id?: string | null }  // kind='person' 时有
}

// ── 组织架构 ──────────────────────────────────────────────

export interface OrgMember {
  id:        string
  name:      string
  kind:      string
  avatar:    string | null
  role_desc: string | null
}

export interface DeptNode {
  id:               string
  name:             string
  parent_id:        string | null
  company_id:       string | null
  leader:           OrgMember | null
  leader_role_desc: string | null
  rules:            string | null
  members:          OrgMember[]
  children:         DeptNode[]
}

export interface PaginatedMessages {
  total: number
  page: number
  pageSize: number
  items: Message[]
}
