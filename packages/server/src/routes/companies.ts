/**
 * 公司（Company）管理接口
 *
 * 挂载在 /api 前缀下，由 index.ts 注册。
 *
 * GET  /admin/companies           - 列表（admin 全量，person 可见公司）
 * GET  /admin/companies/all-by-owner  - 按 owner 分组（仅 admin）
 * POST /admin/companies           - 创建公司
 */
import type { FastifyInstance } from 'fastify'
import { nanoid } from 'nanoid'
import { eq, and, like, inArray, SQL } from 'drizzle-orm'
import db from '../db/index.js'
import { companies, users } from '../db/schema.js'
import { getPersonVisibleCompanyScope } from '../utils/companyVisibility.js'

interface CreateCompanyBody {
  name?: string
  owner_id?: string
}

interface ListCompaniesQuery {
  keyword?: string
  owner_id?: string
}

export default async function companyRoutes(fastify: FastifyInstance): Promise<void> {
  // GET /admin/companies
  fastify.get<{ Querystring: ListCompaniesQuery }>(
    '/admin/companies',
    { onRequest: [fastify.authenticateAdminOrUser] },
    async (req) => {
      const { viewer } = req
      const keyword  = (req.query.keyword  ?? '').trim()
      const ownerId  = (req.query.owner_id ?? '').trim()

      // 构建 where 条件
      const conditions: SQL[] = []

      if (viewer!.kind === 'person') {
        // person：可看成员管理可见公司范围，忽略 owner_id 过滤参数
        const scope = await getPersonVisibleCompanyScope(viewer!.id)
        if (scope.companyIds.length === 0) return []
        conditions.push(inArray(companies.id, scope.companyIds))
      } else {
        // admin：支持 owner_id 过滤
        if (ownerId) conditions.push(eq(companies.owner_id, ownerId))
      }

      if (keyword) {
        conditions.push(like(companies.name, `%${keyword}%`))
      }

      const whereClause = conditions.length > 0 ? and(...conditions) : undefined

      const rows = await db
        .select({
          id:         companies.id,
          name:       companies.name,
          owner_id:   companies.owner_id,
          owner_name: users.name,
          is_default: companies.is_default,
          created_at: companies.created_at,
        })
        .from(companies)
        .leftJoin(users, eq(companies.owner_id, users.id))
        .where(whereClause)
        .orderBy(companies.created_at)

      return rows
    }
  )

  // GET /admin/companies/all-by-owner（仅 admin）
  fastify.get(
    '/admin/companies/all-by-owner',
    { onRequest: [fastify.authenticateAdmin] },
    async () => {
      const rows = await db
        .select({
          id:         companies.id,
          name:       companies.name,
          owner_id:   companies.owner_id,
          owner_name: users.name,
          is_default: companies.is_default,
          created_at: companies.created_at,
        })
        .from(companies)
        .leftJoin(users, eq(companies.owner_id, users.id))
        .orderBy(companies.owner_id, companies.created_at)

      // 按 owner 分组
      const ownerMap = new Map<string, { owner_id: string; owner_name: string | null; companies: { id: string; name: string; is_default: number; created_at: number }[] }>()
      for (const row of rows) {
        if (!ownerMap.has(row.owner_id)) {
          ownerMap.set(row.owner_id, { owner_id: row.owner_id, owner_name: row.owner_name ?? null, companies: [] })
        }
        ownerMap.get(row.owner_id)!.companies.push({
          id:         row.id,
          name:       row.name,
          is_default: row.is_default,
          created_at: row.created_at,
        })
      }

      return [...ownerMap.values()]
    }
  )

  // POST /admin/companies
  fastify.post<{ Body: CreateCompanyBody }>(
    '/admin/companies',
    { onRequest: [fastify.authenticateAdminOrUser] },
    async (req, reply) => {
      const { viewer } = req
      const { name } = req.body ?? {}

      if (!name?.trim()) {
        return reply.code(400).send({ error: 'name is required' })
      }

      let resolvedOwnerId: string

      if (viewer!.kind === 'person') {
        // person：owner_id 强制等于自己的 id
        resolvedOwnerId = viewer!.id
      } else {
        // admin：owner_id 必填，且必须是存在的 person 用户
        const ownerId = (req.body?.owner_id ?? '').trim()
        if (!ownerId) {
          return reply.code(400).send({ error: 'owner_id is required for admin' })
        }
        const owner = (await db
          .select({ id: users.id, kind: users.kind })
          .from(users)
          .where(eq(users.id, ownerId))
        )[0]
        if (!owner || owner.kind !== 'person') {
          return reply.code(400).send({ error: 'owner_id must be a valid person user' })
        }
        resolvedOwnerId = ownerId
      }

      const id = `company_${nanoid(10)}`
      await db.insert(companies).values({
        id,
        name: name.trim(),
        owner_id:   resolvedOwnerId,
        is_default: 0,
        created_at: Date.now(),
      })

      const created = (await db
        .select({
          id:         companies.id,
          name:       companies.name,
          owner_id:   companies.owner_id,
          owner_name: users.name,
          is_default: companies.is_default,
          created_at: companies.created_at,
        })
        .from(companies)
        .leftJoin(users, eq(companies.owner_id, users.id))
        .where(eq(companies.id, id))
      )[0]

      return reply.code(201).send(created)
    }
  )
}
