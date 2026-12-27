/**
 * 组织架构接口（admin 或 person JWT 认证）
 * 基础路径（注册时）：/admin/org
 *
 * 权限说明：
 *   admin  —— 全量读写，与原来行为一致
 *   person —— 读：只能看到自己可见公司范围内的部门
 *            写：只能编辑自己名下公司的部门，或自己作为 leader 的部门及其子孙部门
 */
import type { FastifyInstance, FastifyReply } from 'fastify'
import { eq, and, asc, ne, isNull } from 'drizzle-orm'
import { nanoid } from 'nanoid'
import db from '../db/index.js'
import { departments, departmentMembers, users, companies } from '../db/schema.js'
import type { DepartmentRow } from '../db/schema.js'
import { getPersonVisibleCompanyScope } from '../utils/companyVisibility.js'
import { getSubordinateDeptIds } from '../utils/orgVisibility.js'
import type { AppCradle } from '../di/container.js'

// ── 类型 ──────────────────────────────────────────────────

interface DeptParams    { id: string }
interface MemberParams  { id: string; userId: string }

interface CreateDeptBody      { name?: string; parent_id?: string | null; company_id: string }
interface PatchDeptBody       { name?: string; parent_id?: string | null; rules?: string | null }
interface SetLeaderBody       { leader_id: string | null }
interface SetLeaderRoleBody   { role_desc: string | null }
interface AddMemberBody       { user_id?: string }
interface SetMemberRoleBody   { role_desc: string | null }

// ── 树构建工具 ────────────────────────────────────────────

type UserInfo = { id: string; name: string; kind: string; avatar: string | null; role_desc?: string | null }

interface DeptNode {
  id:               string
  name:             string
  parent_id:        string | null
  leader:           UserInfo | null
  leader_role_desc: string | null
  rules:            string | null
  members:          UserInfo[]
  children:         DeptNode[]
}

function buildTree(
  depts:       DepartmentRow[],
  memberMap:   Map<string, UserInfo[]>,
  userMap:     Map<string, UserInfo>,
  parentId:    string | null = null,
): DeptNode[] {
  return depts
    .filter(d => (d.parent_id ?? null) === parentId)
    .sort((a, b) => a.created_at - b.created_at)
    .map(d => ({
      id:               d.id,
      name:             d.name,
      parent_id:        d.parent_id ?? null,
      leader:           d.leader_id ? (userMap.get(d.leader_id) ?? null) : null,
      leader_role_desc: d.leader_role_desc ?? null,
      rules:            d.rules ?? null,
      members:          memberMap.get(d.id) ?? [],
      children:         buildTree(depts, memberMap, userMap, d.id),
    }))
}

// ── 循环引用检测：target 不能是 id 的祖先或自身 ──────────
function wouldCreateCycle(
  depts: DepartmentRow[],
  id: string,
  newParentId: string | null,
): boolean {
  if (newParentId === null) return false
  if (newParentId === id)   return true
  const parentMap = new Map(depts.map(d => [d.id, d.parent_id ?? null]))
  let cur: string | null = newParentId
  while (cur !== null) {
    if (cur === id) return true
    cur = parentMap.get(cur) ?? null
  }
  return false
}

async function assertUserMatchesDeptCompany(
  userId: string,
  deptCompanyId: string,
  reply: FastifyReply
): Promise<boolean> {
  const targetUser = (await db
    .select({ id: users.id, company_id: users.company_id })
    .from(users)
    .where(and(eq(users.id, userId), isNull(users.deleted_at))))[0]
  if (!targetUser) {
    reply.code(404).send({ error: 'User not found' })
    return false
  }
  if (targetUser.company_id && targetUser.company_id !== deptCompanyId) {
    reply.code(403).send({
      error: 'Permission denied: member does not belong to this department company',
      error_code: 'ORG_MEMBER_COMPANY_MISMATCH',
    })
    return false
  }
  return true
}

// ── 路由 ──────────────────────────────────────────────────

export default async function orgRoutes(
  fastify: FastifyInstance,
  options: { dependencies: Pick<AppCradle, 'agentRestartImpact'> },
): Promise<void> {
  const { requestAffectedAgentRestart } = options.dependencies.agentRestartImpact
  const auth = { onRequest: [fastify.authenticateAdminOrUser] }

  // ── 辅助：person 写权限检查 ────────────────────────────────────────────────
  // 返回 true 表示有权限，false 已经向 reply 发送 403
  async function assertPersonCanWrite(
    viewerKind: string,
    viewerId: string,
    deptId: string,
    reply: FastifyReply
  ): Promise<boolean> {
    if (viewerKind === 'admin') return true

    const deptRow = (await db.select({ source: departments.source }).from(departments).where(eq(departments.id, deptId)))[0]
    if (deptRow && deptRow.source !== 'manual') {
      reply.code(403).send({
        error: 'Permission denied: synced departments are read-only',
        error_code: 'ORG_SYNCED_DEPT_READONLY',
      })
      return false
    }

    // 公司 owner 对自己名下公司的部门有完整写权限
    const dept = (await db.select({ company_id: departments.company_id }).from(departments).where(eq(departments.id, deptId)))[0]
    if (dept?.company_id) {
      const ownerRow = (await db.select({ id: companies.id }).from(companies).where(
        and(eq(companies.id, dept.company_id), eq(companies.owner_id, viewerId))
      ))[0]
      if (ownerRow) return true
    }
    // 否则回落到 leader 层级判断
    const subordinates = await getSubordinateDeptIds(viewerId)
    if (!subordinates.has(deptId)) {
      reply.code(403).send({ error: 'Permission denied: can only edit departments under your own company or subordinates', error_code: 'ORG_PERMISSION_DENIED' })
      return false
    }
    return true
  }

  // ── GET /tree ─────────────────────────────────────────
  fastify.get<{ Querystring: { company_id?: string } }>('/admin/org/tree', auth, async (req) => {
    const { viewer } = req
    const filterCompanyId = (req.query.company_id ?? '').trim() || null

    // 1. 所有部门（可按 company_id 过滤）
    const allDepts = await db
      .select()
      .from(departments)
      .where(filterCompanyId ? eq(departments.company_id, filterCompanyId) : undefined)
      .orderBy(asc(departments.created_at))

    // 2. 所有成员关系（含 role_desc）
    const allMembers = await db
      .select({
        dept_id:   departmentMembers.dept_id,
        role_desc: departmentMembers.role_desc,
        id:        users.id,
        name:      users.name,
        kind:      users.kind,
        avatar:    users.avatar,
      })
      .from(departmentMembers)
      .innerJoin(users, eq(departmentMembers.user_id, users.id))
      .where(isNull(users.deleted_at))

    // 3. 所有用户（用于 leader 查找）
    const allUsers = await db
      .select({ id: users.id, name: users.name, kind: users.kind, avatar: users.avatar })
      .from(users)
      .where(and(ne(users.kind, 'system'), isNull(users.deleted_at)))

    const memberMap = new Map<string, UserInfo[]>()
    for (const m of allMembers) {
      if (!memberMap.has(m.dept_id)) memberMap.set(m.dept_id, [])
      memberMap.get(m.dept_id)!.push({
        id:        m.id,
        name:      m.name,
        kind:      m.kind,
        avatar:    m.avatar,
        role_desc: m.role_desc ?? null,
      })
    }

    const userMap = new Map<string, UserInfo>(
      allUsers.map(u => [u.id, { id: u.id, name: u.name, kind: u.kind, avatar: u.avatar }])
    )

    const fullTree = buildTree(allDepts, memberMap, userMap, null)

    // admin 直接返回全量树
    if (viewer!.kind === 'admin') return fullTree

    // person：已按 company_id 过滤部门；只要该公司在 person 可见公司范围内即可读取
    if (filterCompanyId) {
      const scope = await getPersonVisibleCompanyScope(viewer!.id)
      if (!scope.companyIds.includes(filterCompanyId)) return []
      return fullTree
    }

    // 未选公司：返回空树
    return []
  })

  // ── POST /departments ─────────────────────────────────
  fastify.post<{ Body: CreateDeptBody }>('/admin/org/departments', auth, async (req, reply) => {
    const { viewer } = req
    const { name, parent_id, company_id } = req.body ?? {}
    if (!name?.trim()) return reply.code(400).send({ error: 'name required' })

    // company_id 必填，校验公司存在
    if (!company_id) return reply.code(400).send({ error: 'company_id is required' })
    const company = (await db.select({ id: companies.id }).from(companies).where(eq(companies.id, company_id)))[0]
    if (!company) return reply.code(404).send({ error: 'company not found' })

    if (parent_id) {
      const p = (await db.select({ id: departments.id, company_id: departments.company_id }).from(departments).where(eq(departments.id, parent_id)))[0]
      if (!p) return reply.code(404).send({ error: 'parent department not found' })
      if (p.company_id !== company_id) {
        return reply.code(400).send({ error: 'parent department must belong to the same company', error_code: 'ORG_PARENT_COMPANY_MISMATCH' })
      }
      const ok = await assertPersonCanWrite(viewer!.kind, viewer!.id, parent_id, reply)
      if (!ok) return
    } else {
      // 创建根部门：person 必须是该公司的 owner
      if (viewer!.kind === 'person') {
        const ownerRow = (await db.select({ id: companies.id }).from(companies).where(
          and(eq(companies.id, company_id), eq(companies.owner_id, viewer!.id))
        ))[0]
        if (!ownerRow) return reply.code(403).send({ error: 'Permission denied: can only create root departments in your own company', error_code: 'ORG_ROOT_DEPT_FORBIDDEN' })
      }
    }

    const id = nanoid(16)
    if (parent_id) {
      await db.insert(departments).values({ id, name: name.trim(), parent_id, company_id })
    } else {
      await db.insert(departments).values({ id, name: name.trim(), company_id })
    }
    const dept = (await db.select().from(departments).where(eq(departments.id, id)))[0]
    return reply.code(201).send(dept)
  })

  // ── PATCH /departments/:id ────────────────────────────
  fastify.patch<{ Params: DeptParams; Body: PatchDeptBody }>(
    '/admin/org/departments/:id', auth,
    async (req, reply) => {
      const { viewer } = req
      const { id } = req.params
      const { name, parent_id, rules } = req.body ?? {}

      const dept = (await db.select().from(departments).where(eq(departments.id, id)))[0]
      if (!dept) return reply.code(404).send({ error: 'Department not found' })

      const ok = await assertPersonCanWrite(viewer!.kind, viewer!.id, id, reply)
      if (!ok) return

      const updates: Record<string, unknown> = {}

      if (name !== undefined) {
        if (!name.trim()) return reply.code(400).send({ error: 'name cannot be empty' })
        updates.name = name.trim()
      }

      if (parent_id !== undefined) {
        const newParent = parent_id ?? null
        if (newParent !== null) {
          const p = (await db.select({ id: departments.id, company_id: departments.company_id }).from(departments).where(eq(departments.id, newParent)))[0]
          if (!p) return reply.code(404).send({ error: 'parent department not found' })
          if (p.company_id !== dept.company_id) {
            return reply.code(400).send({ error: 'parent department must belong to the same company', error_code: 'ORG_PARENT_COMPANY_MISMATCH' })
          }
        }
        const allDepts = await db.select().from(departments)
        if (wouldCreateCycle(allDepts, id, newParent)) {
          return reply.code(400).send({ error: 'Cannot move department into its own subtree' })
        }
        updates.parent_id = newParent
      }

      if (rules !== undefined) {
        updates.rules = rules?.trim() || null
      }

      if (!Object.keys(updates).length) return reply.code(400).send({ error: 'Nothing to update' })

      await db.update(departments).set(updates).where(eq(departments.id, id))
      // 部门信息变更后，触发该公司下所有 Agent 重启
      void requestAffectedAgentRestart([{ type: 'organization', deptId: id, companyId: dept.company_id }])
      return (await db.select().from(departments).where(eq(departments.id, id)))[0]
    }
  )

  // ── DELETE /departments/:id ───────────────────────────
  fastify.delete<{ Params: DeptParams }>(
    '/admin/org/departments/:id', auth,
    async (req, reply) => {
      const { viewer } = req
      const { id } = req.params

      const dept = (await db.select({ id: departments.id, company_id: departments.company_id }).from(departments).where(eq(departments.id, id)))[0]
      if (!dept) return reply.code(404).send({ error: 'Department not found' })

      const ok = await assertPersonCanWrite(viewer!.kind, viewer!.id, id, reply)
      if (!ok) return

      const children = await db.select({ id: departments.id }).from(departments).where(eq(departments.parent_id, id))
      if (children.length > 0) return reply.code(400).send({ error: 'Remove sub-departments first' })

      const members = await db.select({ user_id: departmentMembers.user_id }).from(departmentMembers).where(eq(departmentMembers.dept_id, id))
      if (members.length > 0) return reply.code(400).send({ error: 'Remove members first' })

      await db.delete(departments).where(eq(departments.id, id))
      // 部门删除后，触发该公司下所有 Agent 重启
      void requestAffectedAgentRestart([{ type: 'organization', deptId: id, companyId: dept.company_id }])
      return { ok: true }
    }
  )

  // ── PATCH /departments/:id/leader ─────────────────────
  fastify.patch<{ Params: DeptParams; Body: SetLeaderBody }>(
    '/admin/org/departments/:id/leader', auth,
    async (req, reply) => {
      const { viewer } = req
      const { id }        = req.params
      const { leader_id } = req.body ?? {}

      const dept = (await db.select().from(departments).where(eq(departments.id, id)))[0]
      if (!dept) return reply.code(404).send({ error: 'Department not found' })

      const ok = await assertPersonCanWrite(viewer!.kind, viewer!.id, id, reply)
      if (!ok) return

      if (leader_id !== null) {
        const leaderOk = await assertUserMatchesDeptCompany(leader_id, dept.company_id, reply)
        if (!leaderOk) return

        // 设置新 leader（B）时：
        // 1. 把新 leader B 从 members 里移除（避免重复出现）
        await db
          .delete(departmentMembers)
          .where(and(eq(departmentMembers.dept_id, id), eq(departmentMembers.user_id, leader_id)))
        // 2. 如果原来有 leader A（且 A !== B），把 A 加回成员列表
        if (dept.leader_id && dept.leader_id !== leader_id) {
          await db.insert(departmentMembers)
            .values({ dept_id: id, user_id: dept.leader_id })
            .onDuplicateKeyUpdate({ set: { created_at: Date.now() } })
        }
        await db.update(departments)
          .set({ leader_id })
          .where(eq(departments.id, id))
      } else {
        // 移除负责人时，把原负责人自动加回该部门的成员列表
        if (dept.leader_id) {
          await db.insert(departmentMembers)
            .values({ dept_id: id, user_id: dept.leader_id })
            .onDuplicateKeyUpdate({ set: { created_at: Date.now() } })
        }
        await db.update(departments)
          .set({ leader_id: null })
          .where(eq(departments.id, id))
      }

      // 负责人变更后，触发该公司下所有 Agent 重启
      void requestAffectedAgentRestart([{ type: 'organization', deptId: id, companyId: dept.company_id }])
      return (await db.select().from(departments).where(eq(departments.id, id)))[0]
    }
  )

  // ── PATCH /departments/:id/leader/role ────────────────
  fastify.patch<{ Params: DeptParams; Body: SetLeaderRoleBody }>(
    '/admin/org/departments/:id/leader/role', auth,
    async (req, reply) => {
      const { viewer } = req
      const { id }        = req.params
      const { role_desc } = req.body ?? {}

      const dept = (await db.select({ id: departments.id, leader_id: departments.leader_id, company_id: departments.company_id }).from(departments).where(eq(departments.id, id)))[0]
      if (!dept) return reply.code(404).send({ error: 'Department not found' })
      if (!dept.leader_id) return reply.code(400).send({ error: 'No leader set' })

      const ok = await assertPersonCanWrite(viewer!.kind, viewer!.id, id, reply)
      if (!ok) return

      await db.update(departments)
        .set({ leader_role_desc: role_desc ?? null })
        .where(eq(departments.id, id))
      // 负责人职责变更后，触发该公司下所有 Agent 重启
      void requestAffectedAgentRestart([{ type: 'organization', deptId: id, companyId: dept.company_id }])
      return { ok: true }
    }
  )

  // ── POST /departments/:id/members ─────────────────────
  fastify.post<{ Params: DeptParams; Body: AddMemberBody }>(
    '/admin/org/departments/:id/members', auth,
    async (req, reply) => {
      const { viewer } = req
      const { id }      = req.params
      const { user_id } = req.body ?? {}
      if (!user_id) return reply.code(400).send({ error: 'user_id required' })

      const dept = (await db.select({ id: departments.id, company_id: departments.company_id }).from(departments).where(eq(departments.id, id)))[0]
      if (!dept) return reply.code(404).send({ error: 'Department not found' })

      const ok = await assertPersonCanWrite(viewer!.kind, viewer!.id, id, reply)
      if (!ok) return

      const memberOk = await assertUserMatchesDeptCompany(user_id, dept.company_id, reply)
      if (!memberOk) return

      await db.insert(departmentMembers)
        .values({ dept_id: id, user_id })
        .onDuplicateKeyUpdate({ set: { created_at: Date.now() } })
      // 成员加入后，触发该公司下所有 Agent 重启
      void requestAffectedAgentRestart([{ type: 'organization', deptId: id, companyId: dept.company_id }])
      return { ok: true }
    }
  )

  // ── PATCH /departments/:id/members/:userId/role ───────
  fastify.patch<{ Params: MemberParams; Body: SetMemberRoleBody }>(
    '/admin/org/departments/:id/members/:userId/role', auth,
    async (req, reply) => {
      const { viewer } = req
      const { id, userId } = req.params
      const { role_desc }  = req.body ?? {}

      const member = (await db
        .select({ dept_id: departmentMembers.dept_id })
        .from(departmentMembers)
        .where(and(eq(departmentMembers.dept_id, id), eq(departmentMembers.user_id, userId)))
      )[0]
      if (!member) return reply.code(404).send({ error: 'Member not found in department' })

      const ok = await assertPersonCanWrite(viewer!.kind, viewer!.id, id, reply)
      if (!ok) return

      await db.update(departmentMembers)
        .set({ role_desc: role_desc ?? null })
        .where(and(eq(departmentMembers.dept_id, id), eq(departmentMembers.user_id, userId)))
      // 成员职责变更后，触发该公司下所有 Agent 重启
      const dept = (await db.select({ company_id: departments.company_id }).from(departments).where(eq(departments.id, id)))[0]
      if (dept) void requestAffectedAgentRestart([{ type: 'organization', deptId: id, companyId: dept.company_id }])
      return { ok: true }
    }
  )

  // ── DELETE /departments/:id/members/:userId ───────────
  fastify.delete<{ Params: MemberParams }>(
    '/admin/org/departments/:id/members/:userId', auth,
    async (req, reply) => {
      const { viewer } = req
      const { id, userId } = req.params

      const dept = (await db.select().from(departments).where(eq(departments.id, id)))[0]
      if (!dept) return reply.code(404).send({ error: 'Department not found' })

      const ok = await assertPersonCanWrite(viewer!.kind, viewer!.id, id, reply)
      if (!ok) return

      if (dept.leader_id === userId) {
        return reply.code(400).send({ error: 'Cannot remove the department leader; reassign leader first' })
      }

      await db.delete(departmentMembers)
        .where(and(eq(departmentMembers.dept_id, id), eq(departmentMembers.user_id, userId)))
      // 成员移除后，触发该公司下所有 Agent 重启
      void requestAffectedAgentRestart([{ type: 'organization', deptId: id, companyId: dept.company_id }])
      return { ok: true }
    }
  )
}
