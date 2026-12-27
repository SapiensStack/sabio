/**
 * Drizzle ORM Schema 定义 — MySQL
 */

import { sql } from 'drizzle-orm'
import {
  mysqlTable,
  varchar,
  text,
  bigint,
  int,
  double,
  mysqlEnum,
  json,
  boolean,
  index,
  primaryKey,
  unique,
} from 'drizzle-orm/mysql-core'
import { DEFAULT_AGENT_LANG } from '../config/lang.js'

// ── users ──────────────────────────────────────────────────────────────────

export const users = mysqlTable('users', {
  id:         varchar('id',        { length: 64  }).primaryKey(),
  name:       varchar('name',      { length: 128 }).notNull(),
  avatar:     varchar('avatar',    { length: 512 }),
  kind:       mysqlEnum('kind',    ['agent', 'person', 'system']).notNull(),
  api_token:  varchar('api_token',   { length: 128 }),
  template_id: varchar('template_id', { length: 64  }),               // 绑定的 Agent 模版 ID，NULL=未绑定
  runtime:         varchar('runtime',         { length: 32  }),        // agent 运行时标识，由 config/agent 注册表定义；NULL=非 agent 账号
  runtime_version: varchar('runtime_version', { length: 64  }),        // agent 运行时版本，首次连接时写入，后续连接比对
  launch_mode:     varchar('launch_mode',     { length: 16  }).notNull().default('container'), // agent 启动模式：container / native
  visibility_mode: varchar('visibility_mode', { length: 16  }).notNull().default('default'), // agent 可见性模式：default=组织规则，company=同公司互见
  password:   varchar('password',   { length: 256 }),
  created_at: bigint('created_at', { mode: 'number' }).notNull().default(sql`(UNIX_TIMESTAMP() * 1000)`),
  deleted_at:  bigint('deleted_at',  { mode: 'number' }),  // 软删除时间戳，NULL = 未删除
  company_id:  varchar('company_id', { length: 64  }),    // agent 所属公司，NULL=全局成员（对 person/system 无意义）
  lang:        varchar('lang',       { length: 8   }).notNull().default(DEFAULT_AGENT_LANG),  // 语言偏好：en / zh（仅 agent 有意义）
}, (t) => [
  unique('uq_users_api_token').on(t.api_token),
  index('idx_users_company').on(t.company_id),
  index('idx_users_active_created').on(t.deleted_at, t.created_at),
  index('idx_users_kind_active_created').on(t.kind, t.deleted_at, t.created_at),
  index('idx_users_company_active_created').on(t.company_id, t.deleted_at, t.created_at),
])

// ── agent_leases ─────────────────────────────────────────────────────────────
// 临时 Agent 租约。是否为临时成员以本表 user_id 是否存在为唯一事实来源。

export const agentLeases = mysqlTable('agent_leases', {
  lease_id:             varchar('lease_id',             { length: 64 }).primaryKey(),
  user_id:              varchar('user_id',              { length: 64 }).notNull(),
  created_by_agent_id:  varchar('created_by_agent_id',  { length: 64 }).notNull(),
  workflow_instance_id: varchar('workflow_instance_id', { length: 128 }),
  purpose:              text('purpose'),
  spec_json:            text('spec_json'),
  created_at:           bigint('created_at',  { mode: 'number' }).notNull(),
  ready_at:             bigint('ready_at',    { mode: 'number' }),
  released_at:          bigint('released_at', { mode: 'number' }),
  release_reason:       varchar('release_reason', { length: 64 }),
  error:                text('error'),
}, (t) => [
  unique('uq_agent_leases_user_id').on(t.user_id),
  index('idx_agent_leases_workflow').on(t.workflow_instance_id),
  index('idx_agent_leases_creator').on(t.created_by_agent_id),
  index('idx_agent_leases_release').on(t.released_at),
])

export type AgentLeaseRow = typeof agentLeases.$inferSelect

// ── temporary_agent_groups ───────────────────────────────────────────────────
// 临时 Agent 与沟通群的路由映射。是否为临时成员仍以 agent_leases.user_id 为准。

export const temporaryAgentGroups = mysqlTable('temporary_agent_groups', {
  id:                 varchar('id',                 { length: 64 }).primaryKey(),
  temporary_agent_id: varchar('temporary_agent_id', { length: 64 }).notNull(),
  group_id:           varchar('group_id',           { length: 64 }).notNull(),
  parent_group_id:    varchar('parent_group_id',    { length: 64 }),
  source_key:         varchar('source_key',         { length: 255 }).notNull(),
  created_at:         bigint('created_at', { mode: 'number' }).notNull().default(sql`(UNIX_TIMESTAMP() * 1000)`),
}, (t) => [
  unique('uq_temporary_agent_groups_group').on(t.group_id),
  unique('uq_temporary_agent_groups_source_agent').on(t.source_key, t.temporary_agent_id),
  index('idx_temporary_agent_groups_agent').on(t.temporary_agent_id),
  index('idx_temporary_agent_groups_parent').on(t.parent_group_id),
])

export type TemporaryAgentGroupRow = typeof temporaryAgentGroups.$inferSelect

// ── admins ─────────────────────────────────────────────────────────────────

export const admins = mysqlTable('admins', {
  id:         varchar('id',       { length: 64  }).primaryKey(),
  name:       varchar('name',     { length: 128 }).notNull(),
  password:   varchar('password', { length: 256 }).notNull(),
  created_at: bigint('created_at', { mode: 'number' }).notNull().default(sql`(UNIX_TIMESTAMP() * 1000)`),
})

// ── groups ─────────────────────────────────────────────────────────────────

export const groups = mysqlTable('groups', {
  member_version: varchar('member_version', { length: 64 }),
  id:         varchar('id',         { length: 64  }).primaryKey(),
  name:       varchar('name',       { length: 128 }).notNull(),
  created_by: varchar('created_by', { length: 64  }),  // 创建人 user_id，纯记录，不加 FK
  created_at: bigint('created_at',  { mode: 'number' }).notNull().default(sql`(UNIX_TIMESTAMP() * 1000)`),
  deleted_at: bigint('deleted_at',  { mode: 'number' }),  // 软删除时间戳，NULL = 未删除
}, (t) => [
  index('idx_groups_active_created').on(t.deleted_at, t.created_at),
])

// ── group_members ──────────────────────────────────────────────────────────

export const groupMembers = mysqlTable(
  'group_members',
  {
    group_id:  varchar('group_id', { length: 64 }).notNull().references(() => groups.id, { onDelete: 'cascade' }),
    user_id:   varchar('user_id',  { length: 64 }).notNull().references(() => users.id,  { onDelete: 'cascade' }),
    joined_at: bigint('joined_at', { mode: 'number' }).notNull().default(sql`(UNIX_TIMESTAMP() * 1000)`),
  },
  (t) => [
    primaryKey({ columns: [t.group_id, t.user_id] }),
  ]
)

// ── topics ─────────────────────────────────────────────────────────────────

export const topics = mysqlTable('topics', {
  id:         varchar('id',     { length: 64  }).primaryKey(),
  title:      varchar('title',  { length: 512 }).notNull(),
  status:     mysqlEnum('status', ['active', 'archived']).notNull().default('active'),
  created_at: bigint('created_at', { mode: 'number' }).notNull().default(sql`(UNIX_TIMESTAMP() * 1000)`),
  updated_at: bigint('updated_at', { mode: 'number' }).notNull().default(sql`(UNIX_TIMESTAMP() * 1000)`),
}, (t) => [
  index('idx_topics_status').on(t.status),
])

// ── messages ───────────────────────────────────────────────────────────────

export const messages = mysqlTable(
  'messages',
  {
    id:         varchar('id',      { length: 64 }).primaryKey(),
    kind:       mysqlEnum('kind',  ['direct', 'group']).notNull(),
    from_id:    varchar('from_id', { length: 64 }).notNull().references(() => users.id),
    to_id:      varchar('to_id',   { length: 64 }).notNull(),
    content:    text('content').notNull(),
    created_at:           bigint('created_at',           { mode: 'number' }).notNull().default(sql`(UNIX_TIMESTAMP() * 1000)`),
    topic_id:             varchar('topic_id',             { length: 64 }).references(() => topics.id),
    topic_classified_at:  bigint('topic_classified_at',   { mode: 'number' }),  // 全局引擎完成归属的时间戳，NULL=尚未归属
    // ── 渠道扩展（飞书集成第一期）──────────────────────────────────────────────
    channel:        varchar('channel',        { length: 32  }),                             // 消息来源渠道：sabio（默认）/ feishu，NULL=sabio 原生
    channel_msg_id: varchar('channel_msg_id', { length: 256 }),                            // 渠道侧消息 id（飞书 message_id），sabio 原生为 NULL
    channel_event_key: varchar('channel_event_key', { length: 64 }),                        // 外部渠道事件幂等键 SHA-256；流式分片按 Sabio message id 区分
  },
  (t) => [
    index('idx_messages_created_at').on(t.created_at),
    index('idx_messages_direct').on(t.kind, t.from_id, t.to_id, t.created_at),
    index('idx_messages_direct_inbound').on(t.kind, t.to_id, t.from_id, t.created_at),
    index('idx_messages_group').on(t.kind, t.to_id, t.created_at),
    index('idx_messages_topic').on(t.topic_id),
    index('idx_messages_classified_at').on(t.topic_classified_at),
    // 一个渠道消息可承载多条 Sabio 流式分片，因此这里只保留查询索引，不再要求唯一。
    index('idx_messages_channel_msg').on(t.channel, t.channel_msg_id),
    // 渠道消息映射允许一对多，但同一个外部事件只能生成一条 Sabio 消息。
    unique('uq_messages_channel_event').on(t.channel_event_key),
  ]
)

// ── message_mentions ────────────────────────────────────────────────────────
// 群消息中的结构化 mention；正文仅负责展示，已读查询不再扫描 content。

export const messageMentions = mysqlTable(
  'message_mentions',
  {
    message_id:        varchar('message_id',        { length: 64 }).notNull(),
    group_id:          varchar('group_id',          { length: 64 }).notNull(),
    mentioned_user_id: varchar('mentioned_user_id', { length: 64 }).notNull(),
    from_user_id:      varchar('from_user_id',      { length: 64 }).notNull(),
    created_at:        bigint('created_at', { mode: 'number' }).notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.message_id, t.mentioned_user_id] }),
    index('idx_message_mentions_user_group_time').on(t.mentioned_user_id, t.group_id, t.created_at, t.message_id),
  ]
)

export type MessageMentionRow = typeof messageMentions.$inferSelect

// ── message_attachments ─────────────────────────────────────────────────────

/** Agent 回复中的本地附件上传记录；message_id 为空表示尚未绑定到最终消息。 */
export const messageAttachments = mysqlTable(
  'message_attachments',
  {
    id:                varchar('id', { length: 64 }).primaryKey(),
    message_id:        varchar('message_id', { length: 64 }).references(() => messages.id, { onDelete: 'cascade' }),
    uploader_id:       varchar('uploader_id', { length: 64 }).notNull().references(() => users.id),
    conversation_kind: mysqlEnum('conversation_kind', ['direct', 'group']).notNull(),
    conversation_to:   varchar('conversation_to', { length: 64 }).notNull(),
    source_ref:        text('source_ref').notNull(),
    storage_url:       text('storage_url').notNull(),
    storage_path:      text('storage_path').notNull(),
    file_name:         varchar('file_name', { length: 512 }).notNull(),
    file_kind:         mysqlEnum('file_kind', ['image', 'file']).notNull(),
    mime_type:         varchar('mime_type', { length: 255 }).notNull(),
    size:              bigint('size', { mode: 'number' }).notNull(),
    created_at:        bigint('created_at', { mode: 'number' }).notNull().default(sql`(UNIX_TIMESTAMP() * 1000)`),
    bound_at:          bigint('bound_at', { mode: 'number' }),
  },
  (t) => [
    index('idx_message_attachments_message').on(t.message_id),
    index('idx_message_attachments_pending').on(t.uploader_id, t.message_id, t.created_at),
  ],
)

// ── topic_participants ─────────────────────────────────────────────────────

export const topicParticipants = mysqlTable(
  'topic_participants',
  {
    topic_id:   varchar('topic_id', { length: 64 }).notNull().references(() => topics.id, { onDelete: 'cascade' }),
    agent_id:   varchar('agent_id', { length: 64 }).notNull().references(() => users.id,  { onDelete: 'cascade' }),
    first_seen: bigint('first_seen', { mode: 'number' }).notNull().default(sql`(UNIX_TIMESTAMP() * 1000)`),
  },
  (t) => [
    primaryKey({ columns: [t.topic_id, t.agent_id] }),
    index('idx_topic_participants_agent').on(t.agent_id),
  ]
)

// ── topic_summaries ────────────────────────────────────────────────────────
// agent_id = NULL  → 客观摘要（全局引擎）
// agent_id = <id>  → agent 主观摘要

export const topicSummaries = mysqlTable(
  'topic_summaries',
  {
    id:           varchar('id',       { length: 64 }).primaryKey(),
    topic_id:     varchar('topic_id', { length: 64 }).notNull().references(() => topics.id, { onDelete: 'cascade' }),
    agent_id:     varchar('agent_id', { length: 64 }),  // NULL = 客观摘要
    content:      text('content').notNull().default(''),
    keywords:     json('keywords').$type<string[]>(),
    covers_until: bigint('covers_until', { mode: 'number' }),
    version:      int('version').notNull().default(1),
    updated_at:   bigint('updated_at', { mode: 'number' }).notNull().default(sql`(UNIX_TIMESTAMP() * 1000)`),
  },
  (t) => [
    unique('uniq_topic_summaries_topic_agent').on(t.topic_id, t.agent_id),
    index('idx_topic_summaries_agent_topic').on(t.agent_id, t.topic_id),
  ]
)

// ── topic_relations ───────────────────────────────────────────────────────
// agent_id = NULL  → 客观关系图
// agent_id = <id>  → agent 主观关系图
// 注意：MySQL PRIMARY KEY 不允许 NULL 列，改用 UNIQUE KEY

export const topicRelations = mysqlTable(
  'topic_relations',
  {
    agent_id:       varchar('agent_id',      { length: 64 }),  // NULL = 客观关系图
    from_topic_id:  varchar('from_topic_id', { length: 64 }).notNull().references(() => topics.id, { onDelete: 'cascade' }),
    to_topic_id:    varchar('to_topic_id',   { length: 64 }).notNull().references(() => topics.id, { onDelete: 'cascade' }),
    relation:       mysqlEnum('relation', ['auto', 'manual']).notNull().default('auto'),
    weight:         double('weight').notNull(),
    co_occur_count: int('co_occur_count').notNull().default(0),
    last_updated:   bigint('last_updated', { mode: 'number' }).notNull().default(sql`(UNIX_TIMESTAMP() * 1000)`),
    created_at:     bigint('created_at',  { mode: 'number' }).notNull().default(sql`(UNIX_TIMESTAMP() * 1000)`),
  },
  (t) => [
    unique('uq_topic_relations').on(t.agent_id, t.from_topic_id, t.to_topic_id),
    index('idx_topic_relations_agent').on(t.agent_id),
    index('idx_topic_relations_from').on(t.agent_id, t.from_topic_id),
  ]
)

// ── conversation_summary_progress ──────────────────────────────────────────

export const conversationSummaryProgress = mysqlTable(
  'conversation_summary_progress',
  {
    agent_id:        varchar('agent_id',        { length: 64 }).notNull(),
    conversation_id: varchar('conversation_id', { length: 64 }).notNull(),
    covers_until:    bigint('covers_until', { mode: 'number' }).notNull().default(0),
  },
  (t) => [
    primaryKey({ columns: [t.agent_id, t.conversation_id] }),
    index('idx_csp_agent').on(t.agent_id),
  ]
)

// ── 导出类型推断 ────────────────────────────────────────────────────────────

export type UserRow                        = typeof users.$inferSelect
export type AdminRow                       = typeof admins.$inferSelect
export type GroupRow                       = typeof groups.$inferSelect
export type GroupMemberRow                 = typeof groupMembers.$inferSelect
export type MessageRow                     = typeof messages.$inferSelect
export type MessageAttachmentRow           = typeof messageAttachments.$inferSelect
export type TopicRow                       = typeof topics.$inferSelect
export type TopicParticipantRow            = typeof topicParticipants.$inferSelect
export type TopicSummaryRow                = typeof topicSummaries.$inferSelect
export type ConversationSummaryProgressRow = typeof conversationSummaryProgress.$inferSelect
export type TopicRelationRow               = typeof topicRelations.$inferSelect

// ── broadcasts ────────────────────────────────────────────────────────────────

export const broadcasts = mysqlTable('broadcasts', {
  id:         varchar('id',     { length: 64  }).primaryKey(),
  content:    text('content').notNull(),
  target:     varchar('target', { length: 128 }).notNull(),
  created_at: bigint('created_at', { mode: 'number' }).notNull().default(sql`(UNIX_TIMESTAMP() * 1000)`),
})

// ── broadcast_recipients ──────────────────────────────────────────────────────

export const broadcastRecipients = mysqlTable(
  'broadcast_recipients',
  {
    broadcast_id: varchar('broadcast_id', { length: 64 }).notNull().references(() => broadcasts.id, { onDelete: 'cascade' }),
    user_id:      varchar('user_id',      { length: 64 }).notNull(),
    msg_id:       varchar('msg_id',       { length: 64 }),
    reply_msg_id: varchar('reply_msg_id', { length: 64 }),
  },
  (t) => [
    primaryKey({ columns: [t.broadcast_id, t.user_id] }),
    index('idx_br_reply').on(t.reply_msg_id),
  ]
)

export type BroadcastRow          = typeof broadcasts.$inferSelect
export type BroadcastRecipientRow = typeof broadcastRecipients.$inferSelect

// ── companies ─────────────────────────────────────────────────────────────────

export const companies = mysqlTable('companies', {
  id:         varchar('id',       { length: 64  }).primaryKey(),
  name:       varchar('name',     { length: 128 }).notNull(),
  owner_id:   varchar('owner_id', { length: 64  }).notNull(),   // 归属 person 的 user_id（软外键）
  is_default: int('is_default').notNull().default(0),           // 是否为该 owner 的默认公司（1=是）
  source:     varchar('source',   { length: 32  }).notNull().default('manual'), // 数据来源：manual=手动创建
  created_at: bigint('created_at', { mode: 'number' }).notNull().default(sql`(UNIX_TIMESTAMP() * 1000)`),
}, (t) => [
  index('idx_companies_owner').on(t.owner_id),
])

export type CompanyRow = typeof companies.$inferSelect

// ── departments ──────────────────────────────────────────────────────────────

export const departments = mysqlTable('departments', {
  id:               varchar('id',               { length: 64  }).primaryKey(),
  name:             varchar('name',             { length: 128 }).notNull(),
  parent_id:        varchar('parent_id',        { length: 64  }),  // NULL = 根部门；自引用，不加 FK 避免循环引用问题
  leader_id:        varchar('leader_id',        { length: 64  }).references(() => users.id, { onDelete: 'set null' }),
  leader_role_desc: varchar('leader_role_desc', { length: 512 }),  // 负责人职能描述
  rules:               text('rules'),                                            // 部门级工作守则
  source:              varchar('source', { length: 32 }).notNull().default('manual'), // 数据来源：manual=手动创建
  created_at:          bigint('created_at',        { mode: 'number' }).notNull().default(sql`(UNIX_TIMESTAMP() * 1000)`),
  company_id:          varchar('company_id',       { length: 64  }).notNull(),  // 所属公司（软外键 → companies.id）
}, (t) => [
  index('idx_departments_parent').on(t.parent_id),
  index('idx_departments_leader').on(t.leader_id),
  index('idx_departments_company').on(t.company_id),
])

// ── department_members ────────────────────────────────────────────────────────

export const departmentMembers = mysqlTable(
  'department_members',
  {
    dept_id:    varchar('dept_id',   { length: 64  }).notNull().references(() => departments.id, { onDelete: 'cascade' }),
    user_id:    varchar('user_id',   { length: 64  }).notNull().references(() => users.id,        { onDelete: 'cascade' }),
    role_desc:  varchar('role_desc', { length: 512 }),  // 成员职能描述
    created_at: bigint('created_at', { mode: 'number' }).notNull().default(sql`(UNIX_TIMESTAMP() * 1000)`),
  },
  (t) => [
    primaryKey({ columns: [t.dept_id, t.user_id] }),
    index('idx_dept_members_user').on(t.user_id),
  ]
)

export type DepartmentRow       = typeof departments.$inferSelect
export type DepartmentMemberRow = typeof departmentMembers.$inferSelect

// ── session_read_status ───────────────────────────────────────────────────────
// 记录每个用户在每个会话中的最后已读时间戳
// kind:    'direct' | 'group'
// peer_id: 私聊时为对方 user_id，群聊时为 group_id
// user_id: 读消息的用户

export const sessionReadStatus = mysqlTable(
  'session_read_status',
  {
    user_id:      varchar('user_id',  { length: 64 }).notNull(),
    kind:         mysqlEnum('kind',   ['direct', 'group']).notNull(),
    peer_id:      varchar('peer_id',  { length: 64 }).notNull(),
    last_read_at: bigint('last_read_at', { mode: 'number' }).notNull().default(0),
  },
  (t) => [
    primaryKey({ columns: [t.user_id, t.kind, t.peer_id] }),
    index('idx_srs_user').on(t.user_id),
    index('idx_srs_peer').on(t.kind, t.peer_id),
  ]
)

export type SessionReadStatusRow = typeof sessionReadStatus.$inferSelect

// ── agent_toolkits ────────────────────────────────────────────────────────────
// 工具包元数据（运行时无关，跨运行时通用）

export const agentToolkits = mysqlTable('agent_toolkits', {
  id:          varchar('id',          { length: 64  }).primaryKey(),
  name:        varchar('name',        { length: 128 }).notNull(),
  description: text('description'),
  enabled:     int('enabled').notNull().default(1),
  source:      mysqlEnum('source',    ['agno', 'mcp', 'custom']).notNull().default('agno'),  // 工具来源
  created_at:  bigint('created_at',   { mode: 'number' }).notNull().default(sql`(UNIX_TIMESTAMP() * 1000)`),
}, (t) => [
  unique('uq_agent_toolkits_name_source').on(t.name, t.source),  // 同名 toolkit 在不同来源下允许共存
])

export type AgentToolkitRow = typeof agentToolkits.$inferSelect

// ── agent_toolkit_functions ───────────────────────────────────────────────────
// 工具函数元数据（运行时无关，跨运行时通用）

export const agentToolkitFunctions = mysqlTable('agent_toolkit_functions', {
  id:          varchar('id',          { length: 64  }).primaryKey(),
  toolkit_id:  varchar('toolkit_id',  { length: 64  }).notNull(),  // 软外键 → agent_toolkits
  name:        varchar('name',        { length: 128 }).notNull(),
  description: text('description'),
  enabled:     int('enabled').notNull().default(1),
  created_at:  bigint('created_at',   { mode: 'number' }).notNull().default(sql`(UNIX_TIMESTAMP() * 1000)`),
}, (t) => [
  unique('uq_agent_toolkit_functions_toolkit_name').on(t.toolkit_id, t.name),
  index('idx_atf_toolkit').on(t.toolkit_id),
])

export type AgentToolkitFunctionRow = typeof agentToolkitFunctions.$inferSelect

// ── agno_agent_tool_reports ───────────────────────────────────────────────────
// agno 运行时专属上报记录
// function_id = '' 表示 toolkit 级上报（规避 MySQL UNIQUE KEY 对 NULL 去重失效）

export const agnoAgentToolReports = mysqlTable('agno_agent_tool_reports', {
  id:           varchar('id',           { length: 64  }).primaryKey(),
  toolkit_id:   varchar('toolkit_id',   { length: 64  }).notNull(),  // 软外键 → agent_toolkits
  function_id:  varchar('function_id',  { length: 64  }).notNull().default(''),  // '' = toolkit 级
  module:       varchar('module',       { length: 128 }).notNull(),  // agno 模块名，反射加载专用
  image_name:   varchar('image_name',   { length: 256 }).notNull(),  // 不含 registry、不含 tag
  image_tag:    varchar('image_tag',    { length: 128 }).notNull(),
  agno_version: varchar('agno_version', { length: 64  }).notNull(),
  missing_deps: json('missing_deps').$type<string[]>(),              // 缺失的依赖包名列表，JSON，null = 正常加载
  constructor_params: json('constructor_params').$type<Array<{
    name: string
    type: string
    raw_type: string
    options: string[]
    default: any
    required: boolean
    description: string
  }>>(),
  reported_at:  bigint('reported_at',   { mode: 'number' }).notNull().default(sql`(UNIX_TIMESTAMP() * 1000)`),
}, (t) => [
  unique('uq_agno_tool_reports').on(t.toolkit_id, t.function_id, t.image_name, t.image_tag, t.agno_version),
  index('idx_agno_tr_toolkit').on(t.toolkit_id),
  index('idx_agno_tr_function').on(t.function_id),
])

export type AgnoAgentToolReportRow = typeof agnoAgentToolReports.$inferSelect

// ── mcp_servers ─────────────────────────────────────────────────────────────
// MCP Server 配置（手动管理）

export const mcpServers = mysqlTable('mcp_servers', {
  id:            varchar('id',            { length: 64  }).primaryKey(),
  version:       varchar('version',       { length: 64  }).notNull().default(''),  // 版本号
  description:   text('description'),
  transport:     mysqlEnum('transport',   ['stdio', 'sse', 'streamable-http']).notNull(),
  command:       varchar('command',       { length: 512 }).notNull().default(''),  // stdio 模式启动命令
  url:           varchar('url',           { length: 512 }).notNull().default(''),  // HTTP 模式 URL
  env_vars:      json('env_vars').$type<Array<{
    key: string
    value: string
    secret: boolean
    dynamic?: string
  }>>(),
  extra_action:  json('extra_action').$type<{ label: string; method: 'POST'; url: string }>(),
  scan_state:    json('scan_state').$type<{
    status: 'idle' | 'running' | 'success' | 'failed'
    error_message?: string | null
    error_detail?: string | null
    started_at?: number | null
    finished_at?: number | null
  }>(),
  enabled:       int('enabled').notNull().default(1),
  created_at:    bigint('created_at',    { mode: 'number' }).notNull().default(sql`(UNIX_TIMESTAMP() * 1000)`),
  updated_at:    bigint('updated_at',    { mode: 'number' }).notNull().default(sql`(UNIX_TIMESTAMP() * 1000)`),
}, (t) => [
  unique('uq_mcp_servers_connection').on(t.transport, t.url, t.command, t.version),
])

export type McpServerRow = typeof mcpServers.$inferSelect

// ── mcp_tool_reports ────────────────────────────────────────────────────────
// MCP 运行时上报记录：toolkit / function 与 MCP Server 的关联
// function_id = '' 表示 toolkit 级关联

export const mcpToolReports = mysqlTable('mcp_tool_reports', {
  id:          varchar('id',          { length: 64 }).primaryKey(),
  toolkit_id:  varchar('toolkit_id',  { length: 64 }).notNull(),  // 软外键 → agent_toolkits
  function_id: varchar('function_id', { length: 64 }).notNull().default(''),  // '' = toolkit 级
  server_id:   varchar('server_id',   { length: 64 }).notNull(),  // 软外键 → mcp_servers
  reported_at: bigint('reported_at',  { mode: 'number' }).notNull().default(sql`(UNIX_TIMESTAMP() * 1000)`),
}, (t) => [
  unique('uq_mcp_tool_reports').on(t.toolkit_id, t.function_id, t.server_id),
  index('idx_mcp_tr_toolkit').on(t.toolkit_id),
  index('idx_mcp_tr_function').on(t.function_id),
  index('idx_mcp_tr_server').on(t.server_id),
])

export type McpToolReportRow = typeof mcpToolReports.$inferSelect

// ── user_configs ────────────────────────────────────────────────────────────
// 用户级键値配置，key 枚举：rules_override / persona

export const userConfigs = mysqlTable(
  'user_configs',
  {
    user_id:    varchar('user_id', { length: 64  }).notNull().references(() => users.id, { onDelete: 'cascade' }),
    key:        varchar('key',     { length: 128 }).notNull(),
    value:      text('value').notNull().default(''),
    updated_at: bigint('updated_at', { mode: 'number' }).notNull().default(sql`(UNIX_TIMESTAMP() * 1000)`),
  },
  (t) => [
    primaryKey({ columns: [t.user_id, t.key] }),
  ]
)

export type UserConfigRow = typeof userConfigs.$inferSelect

// ── system_configs ────────────────────────────────────────────────────────────
// 全局键值配置，key 固定枚举：rules.default / persona.default

export const systemConfigs = mysqlTable('system_configs', {
  key:        varchar('key',   { length: 128 }).primaryKey(),
  value:      text('value').notNull().default(''),
  updated_at: bigint('updated_at', { mode: 'number' }).notNull().default(sql`(UNIX_TIMESTAMP() * 1000)`),
})

export type SystemConfigRow = typeof systemConfigs.$inferSelect

// ── agent_templates ───────────────────────────────────────────────────────────
// Agent 模版：人设 + 工具包 + skill（TODO）的预设集合

export const agentTemplates = mysqlTable('agent_templates', {
  id:          varchar('id',          { length: 64  }).primaryKey(),
  name:        varchar('name',        { length: 128 }).notNull(),
  description: text('description'),
  persona:     text('persona'),                                         // 留空=不覆盖人设
  toolkits:    json('toolkits').$type<{ function_id: string }[]>(),      // 已选工具函数列表，元素为 { function_id } 对象
  toolkit_configs: json('toolkit_configs').$type<Record<string, Record<string, any>>>(), // 模板级工具参数默认值
  skills:      json('skills').$type<string[]>(),                        // TODO: skill market
  isDefault:   boolean('is_default'),                                   // TRUE=默认模版；NULL=非默认，唯一索引保证全局最多一个默认模版
  created_by:  varchar('created_by',  { length: 64  }),                  // 创建人 user_id；NULL = admin 创建
  created_at:  bigint('created_at',   { mode: 'number' }).notNull().default(sql`(UNIX_TIMESTAMP() * 1000)`),
  updated_at:  bigint('updated_at',   { mode: 'number' }).notNull().default(sql`(UNIX_TIMESTAMP() * 1000)`),
}, (t) => [
  unique('uq_agent_templates_name').on(t.name),
  unique('uq_agent_templates_default').on(t.isDefault),
])

export type AgentTemplateRow = typeof agentTemplates.$inferSelect

// ── agent_skills ─────────────────────────────────────────────────────────────
// 技能市场：支持管理台上传、Sabio 内建技能注册。

export const agentSkills = mysqlTable('agent_skills', {
  id:           varchar('id',          { length: 64  }).primaryKey(),
  name:         varchar('name',        { length: 128 }).notNull(),
  description:  text('description'),
  source:       varchar('source',      { length: 32  }).notNull().default('upload'), // upload | builtin
  source_version:    varchar('source_version',    { length: 64  }),
  source_checksum:   varchar('source_checksum',   { length: 128 }),
  source_detail_url: varchar('source_detail_url', { length: 512 }),
  dependencies: json('dependencies').$type<string[]>(), // 依赖的其它技能 ID 列表
  enabled:      int('enabled').notNull().default(1),
  storage_path: varchar('storage_path', { length: 512 }).notNull(),
  created_at:   bigint('created_at',   { mode: 'number' }).notNull().default(sql`(UNIX_TIMESTAMP() * 1000)`),
  updated_at:   bigint('updated_at',   { mode: 'number' }).notNull().default(sql`(UNIX_TIMESTAMP() * 1000)`),
}, (t) => [
  unique('uq_agent_skills_name').on(t.name),
])

export type AgentSkillRow = typeof agentSkills.$inferSelect

// ── channel_bindings ──────────────────────────────────────────────────────────
// 渠道绑定表：存储 sabio 成员/群 与各渠道（飞书等）的身份映射
// IdentityMapper 双向反查均基于此表，external_id 必须建索引

export const channelBindings = mysqlTable(
  'channel_bindings',
  {
    id:          varchar('id',          { length: 64  }).primaryKey(),
    owner_type:  mysqlEnum('owner_type', ['agent', 'person', 'group']).notNull(),
    owner_id:    varchar('owner_id',    { length: 64  }).notNull(),
    channel:     varchar('channel',     { length: 32  }).notNull(),   // 'feishu' 等
    // 渠道侧核心 id：person=unionId / group=chatId / agent=appId
    // 独立列（非 JSON），必须建索引，用于 IdentityMapper 高频反查
    external_id: varchar('external_id', { length: 256 }).notNull(),
    // 飞书 Agent bot 的稳定 unionId；其它 owner/channel 暂不使用
    bot_union_id: varchar('bot_union_id', { length: 256 }),
    // 附属配置（不参与查询）：agent={appSecret(加密),botName} / person={name} / group={name}
    config:      json('config').$type<Record<string, unknown>>(),
    created_at:  bigint('created_at',  { mode: 'number' }).notNull().default(sql`(UNIX_TIMESTAMP() * 1000)`),
    updated_at:  bigint('updated_at',  { mode: 'number' }).notNull().default(sql`(UNIX_TIMESTAMP() * 1000)`),
  },
  (t) => [
    // 每个 sabio 实体在同一渠道只能有一条绑定
    unique('uq_channel_bindings_owner_channel').on(t.owner_type, t.owner_id, t.channel),
    // 每个渠道侧实体只能映射到一个 sabio 实体，避免同一个 chatId/unionId/appId 绑定多个 owner
    unique('uq_channel_bindings_external').on(t.channel, t.owner_type, t.external_id),
    // bot unionId 在同一渠道内只能归属一个 agent，保证 mention 反查无歧义
    unique('uq_channel_bindings_bot_union').on(t.channel, t.owner_type, t.bot_union_id),
    // IdentityMapper「收」方向高频反查：渠道侧 external_id → sabio id（必须建立）
    index('idx_channel_bindings_reverse').on(t.channel, t.external_id),
  ]
)

export type ChannelBindingRow = typeof channelBindings.$inferSelect

// ── agent_restart_jobs ──────────────────────────────────────────────────────
// 统一 Agent 重启任务表：Admin 配置变更后记录需要重启的 Agent 及执行状态。
// 每个 Agent 同一时刻最多保留一条活动任务（active_agent_id 可空唯一索引）。

export const agentRestartJobs = mysqlTable('agent_restart_jobs', {
  id:              varchar('id',              { length: 64  }).primaryKey(),
  agent_id:        varchar('agent_id',        { length: 64  }).notNull(),
  active_agent_id: varchar('active_agent_id', { length: 64  }),
  restart_type:    varchar('restart_type',    { length: 16  }).notNull(),
  reasons:         json('reasons').notNull().$type<object[]>(),
  config_revision: bigint('config_revision',  { mode: 'number' }).notNull(),
  status:          varchar('status',          { length: 16  }).notNull().default('pending'),
  attempts:        int('attempts').notNull().default(0),
  next_run_at:     bigint('next_run_at',      { mode: 'number' }).notNull(),
  last_error:      text('last_error'),
  created_at:      bigint('created_at',       { mode: 'number' }).notNull().default(sql`(UNIX_TIMESTAMP() * 1000)`),
  updated_at:      bigint('updated_at',       { mode: 'number' }).notNull().default(sql`(UNIX_TIMESTAMP() * 1000)`),
}, (t) => [
  unique('uq_restart_active_agent').on(t.active_agent_id),
  index('idx_restart_status_next').on(t.status, t.next_run_at),
  index('idx_restart_agent').on(t.agent_id),
])

export type AgentRestartJobRow = typeof agentRestartJobs.$inferSelect

// ── onboarding_sessions ────────────────────────────────────────────────────
// Agent 交互式引导会话：追踪引导步骤进度和已收集配置。

export const onboardingSessions = mysqlTable('onboarding_sessions', {
  id:         varchar('id',         { length: 64  }).primaryKey(),
  agent_id:   varchar('agent_id',   { length: 64  }).notNull(),
  person_id:  varchar('person_id',  { length: 64  }),
  step:       varchar('step',       { length: 32  }).notNull(),
  state:      json('state').$type<import('../services/onboarding/types.js').OnboardingState>(),
  status:     varchar('status',     { length: 16  }).notNull().default('pending'),
  created_at: bigint('created_at',  { mode: 'number' }).notNull().default(sql`(UNIX_TIMESTAMP() * 1000)`),
  updated_at: bigint('updated_at',  { mode: 'number' }).notNull().default(sql`(UNIX_TIMESTAMP() * 1000)`),
}, (t) => [
  index('idx_onboarding_agent').on(t.agent_id),
  index('idx_onboarding_status').on(t.status),
])

export type OnboardingSessionRow = typeof onboardingSessions.$inferSelect
