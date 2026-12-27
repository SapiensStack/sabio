/**
 * 领域类型定义
 * 数据库实体、JWT payload、WebSocket 消息、Fastify 扩展
 *
 * 注：数据库实体类型优先从 db/schema.ts 的 $inferSelect 获取（类型推断更准确）。
 * 此处的手写接口仅作兼容保留，逐步迁移后可清理。
 */

// ── 数据库实体（手写接口，兼容保留）──────────────────────────

export interface User {
  id: string
  name: string
  avatar: string | null
  kind: 'agent' | 'person' | 'system'
  api_token: string | null
  password: string | null
  created_at: number
}

export interface Admin {
  id: string
  name: string
  password: string
  created_at: number
}

export interface Group {
  id: string
  name: string
  created_at: number
}

export interface GroupMember {
  group_id: string
  user_id: string
  joined_at: number
}

export interface Message {
  id: string
  kind: 'direct' | 'group'
  from_id: string
  to_id: string
  content: string
  created_at: number
  topic_id: string | null
}

// ── Topic 上下文共享相关类型（直接从 schema 推断，不手写）────
// 使用方式：import { TopicRow, TopicSummaryRow, ... } from '../db/schema.js'

// ── Toolkit 构造函数参数 ──────────────────────────────────

/** Toolkit constructor_params 单条项 */
export interface ConstructorParam {
  name: string
  /** 参数类型枚举值 */
  type: 'enum' | 'object' | 'boolean' | 'list' | 'number' | 'string' | 'unknown'
  /** 扫描出来的原始 Python 类型字符串（如 typing.Union[pathlib.Path, str, NoneType]） */
  raw_type: string
  options: string[]
  default: any
  required: boolean
  description: string
  secret?: boolean
}

// ── JWT Payload ────────────────────────────────────────────

export interface JwtPayload {
  sub: string
  kind: 'person' | 'system' | 'admin'
}

// ── 认证用户（挂载到 req.user）────────────────────────────

export interface AuthUser {
  sub: string
  kind: 'agent' | 'person' | 'system' | 'admin'
}

// ── Topic WS 快照 ────────────────────────────────────────

export interface TopicWsSnapshot {
  id:          string
  title:       string
  keywords:    string[]
  agentId:     string | null
  weightEdges: { target: string; weight: number }[]
  updatedAt:   number
}

// ── Fastify 模块扩展 ───────────────────────────────────────

import type { FastifyRequest, FastifyReply } from 'fastify'

/** 管理后台的访问者身份（挂载到 req.viewer） */
export interface AdminViewer {
  id: string
  kind: 'admin' | 'person'
}

declare module 'fastify' {
  interface FastifyInstance {
    /** 通用认证：支持 API Token（agent）和 JWT（person） */
    authenticate(req: FastifyRequest, reply: FastifyReply): Promise<void>
    /** 纯身份认证：只验证 x-api-token 或 JWT，不做运行时校验 */
    authenticateIdentity(req: FastifyRequest, reply: FastifyReply): Promise<void>
    /** 管理员 JWT 认证 */
    authenticateAdmin(req: FastifyRequest, reply: FastifyReply): Promise<void>
    /** 管理后台混合认证：admin JWT 或 person JWT 均可通过 */
    authenticateAdminOrUser(req: FastifyRequest, reply: FastifyReply): Promise<void>
  }
  interface FastifyRequest {
    /** 当前访问者身份，由 authenticateAdminOrUser 注入 */
    viewer?: AdminViewer
  }
}

/**
 * 扩展 @fastify/jwt 的 FastifyJWT 接口
 * payload 额外允许 scope 字段（管理后台 person 登录时标识）
 */
declare module '@fastify/jwt' {
  interface FastifyJWT {
    payload: AuthUser & { scope?: string }
    user: AuthUser & { scope?: string }
  }
}
