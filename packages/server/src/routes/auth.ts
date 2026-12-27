/**
 * 成员登录（person 账号）
 * POST /auth/login              { id, password } → { token, user }
 * POST /auth/third-party-login  { externalId, name? } → { token, user }
 *
 * 第三方登录接口：用于从外部平台（如 Saturday）自动登录 Sabio
 * 传入外部平台的用户标识 externalId，接口自动判断是否已创建过对应 person 账号：
 *   - 已存在：直接登录，返回 token
 *   - 不存在：自动创建 person 账号，再登录，返回 token
 *
 * TODO: 当前接口无验签，生产部署前需补充鉴权（如平台联联 Secret、IP 白名单等）。
 */
import type { FastifyInstance } from 'fastify'
import bcrypt from 'bcryptjs'
import { nanoid } from 'nanoid'
import { eq, and, isNull } from 'drizzle-orm'
import db from '../db/index.js'
import { users, companies } from '../db/schema.js'

interface LoginBody {
  id?: string
  password?: string
}

interface ThirdPartyLoginBody {
  externalId?: string
  name?: string
}

export default async function authRoutes(
  fastify: FastifyInstance,
): Promise<void> {
  // GET /auth/me — 返回当前登录用户信息（支持 x-api-token 和 JWT）
  fastify.get('/auth/me', { preHandler: [fastify.authenticateIdentity] }, async (req) => {
    const userId = (req.user as { sub: string }).sub
    const rows = await db
      .select({ id: users.id, name: users.name, kind: users.kind, avatar: users.avatar })
      .from(users)
      .where(and(eq(users.id, userId), isNull(users.deleted_at)))
    const row = rows[0]
    if (!row) return null
    // person 返回其名下默认公司 id
    let company_id: string | null = null
    if (row.kind === 'person') {
      const dc = (await db
        .select({ id: companies.id })
        .from(companies)
        .where(and(eq(companies.owner_id, userId), eq(companies.is_default, 1))))[0]
      company_id = dc?.id ?? null
    }
    return {
      id: row.id,
      name: row.name,
      kind: row.kind,
      avatar: row.avatar,
      default_company_id: company_id,
    }
  })

  fastify.post<{ Body: LoginBody }>('/auth/login', async (req, reply) => {
    const { id, password } = req.body ?? {}
    if (!id || !password) {
      return reply.code(400).send({ error: 'id and password required' })
    }

    const rows = await db
      .select()
      .from(users)
      .where(and(eq(users.id, id), eq(users.kind, 'person')))
    const user = rows[0]

    // 已软删除的账号不允许登录
    if (!user || user.deleted_at != null || !user.password || !bcrypt.compareSync(password, user.password)) {
      return reply.code(401).send({ error: 'Invalid credentials' })
    }

    const token = fastify.jwt.sign({ sub: user.id, kind: 'person' })
    return { token, user: { id: user.id, name: user.name, kind: user.kind, avatar: user.avatar } }
  })

  // POST /auth/third-party-login
  fastify.post<{ Body: ThirdPartyLoginBody }>('/auth/third-party-login', async (req, reply) => {
    const { externalId, name } = req.body ?? {}
    if (!externalId?.trim()) {
      return reply.code(400).send({ error: 'externalId is required' })
    }

    // externalId 作为账号 ID 查找（加前缀区分普通账号 ID）
    const accountId = `ext_${externalId.trim()}`
    const displayName = name?.trim() || externalId.trim()

    const existing = (await db
      .select()
      .from(users)
      .where(and(eq(users.id, accountId), eq(users.kind, 'person')))
    )[0]

    let created = false
    // 如果账号已软删除，视为不存在，重新创建
    const needCreate = !existing || existing.deleted_at != null
    if (needCreate) {
      // 首次登录，自动创建 person 账号（无密码，仅支持第三方登录）
      await db.insert(users).values({ id: accountId, name: displayName, kind: 'person' })
      // 自动为新 person 创建默认公司（与 admin 创建 person 保持一致，onboard 接口依赖此字段）
      const companyId = `company_${nanoid(10)}`
      await db.insert(companies).values({
        id:         companyId,
        name:       `${displayName}的公司`,
        owner_id:   accountId,
        is_default: 1,
        created_at: Date.now(),
      })
      created = true
    }

    const user = (await db.select().from(users).where(eq(users.id, accountId)))[0]

    const token = fastify.jwt.sign({ sub: user.id, kind: 'person' })
    return reply.code(200).send({
      token,
      user: { id: user.id, name: user.name, kind: user.kind, avatar: user.avatar },
      created,
    })
  })

  /**
   * POST /auth/admin-access-token
   * 已登录的 person 调用，返回一个短期的管理后台跳转 token
   * 前端拿到后用 window.open('/admin?admin_token=xxx') 实现自动登录管理后台
   */
  fastify.post(
    '/auth/admin-access-token',
    { preHandler: [fastify.authenticate] },
    async (req, reply) => {
      const payload = req.user as { sub: string; kind: string }
      if (payload.kind !== 'person') {
        return reply.code(403).send({ error: 'Only person accounts can access admin' })
      }
      const user = (await db
        .select({ id: users.id, name: users.name, kind: users.kind, avatar: users.avatar })
        .from(users)
        .where(and(eq(users.id, payload.sub), isNull(users.deleted_at)))
      )[0]
      if (!user) return reply.code(404).send({ error: 'User not found' })

      // 签发管理后台 token，有效期与正常登录一致（不设置的话 JWT 默认永不过期）
      const token = fastify.jwt.sign(
        { sub: user.id, kind: 'person', scope: 'admin' }
      )
      return { token, user }
    }
  )
}
