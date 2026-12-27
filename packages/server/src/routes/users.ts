/**
 * 成员接口（需认证：JWT 或 API Token）
 */
import type { FastifyInstance } from 'fastify'
import { asc, sql, ne, inArray, and, eq, isNull } from 'drizzle-orm'
import db from '../db/index.js'
import { users, userConfigs, departments, departmentMembers } from '../db/schema.js'
import { getVisibleUserIds } from '../utils/orgVisibility.js'

export default async function userRoutes(fastify: FastifyInstance): Promise<void> {
  /**
   * GET /users — 获取可见成员列表（受部门权限过滤）
   *
   * ?include_system=1  额外追加 system 类账号
   *   - 私聊会话列表初始化时传此参数（需要展示 system 历史会话入口）
   *   - 选人场景不传（不应看到 system）
   */
  fastify.get<{ Querystring: { include_system?: string } }>(
    '/users',
    { onRequest: [fastify.authenticate] },
    async (req) => {
      const myId         = req.user.sub
      const includeSystem = req.query.include_system === '1'

      // 一条 SQL 查出所有私聊会话的最后消息时间戳（GROUP BY 替代 N+1）
      const [lastMsgRows] = await db.execute(sql`
        SELECT
          CASE WHEN from_id = ${myId} THEN to_id ELSE from_id END AS peer_id,
          MAX(created_at) AS last_msg_at
        FROM messages
        WHERE kind = 'direct'
          AND (from_id = ${myId} OR to_id = ${myId})
        GROUP BY peer_id
      `) as unknown as [{ peer_id: string; last_msg_at: number }[]]
      const lastMsgMap = new Map<string, number>(
        lastMsgRows.map(r => [r.peer_id, Number(r.last_msg_at)])
      )

      // 部门可见性过滤（system 账号已在 getVisibleUserIds 里加入可见集合）
      const visibleIds = await getVisibleUserIds(myId)

      // 无可见成员时：若需要 system 也返回，否则返回空
      if (visibleIds.size === 0 && !includeSystem) return []

      // 普通可见成员（排除 system 和已软删除账号，不管 include_system 参数）
      const rows = visibleIds.size > 0
        ? await db
            .select({ id: users.id, name: users.name, kind: users.kind, avatar: users.avatar, runtime: users.runtime, created_at: users.created_at })
            .from(users)
            .where(and(inArray(users.id, [...visibleIds]), ne(users.kind, 'system'), isNull(users.deleted_at)))
            .orderBy(asc(users.created_at))
        : []

      // 批量查询 paseo 账号的配对 offer（一次查询，避免 N+1）
      const paseoIds = rows.filter(u => u.runtime === 'paseo').map(u => u.id)
      const pairingMap = new Map<string, string>()
      if (paseoIds.length > 0) {
        const pairingRows = await db
          .select({ user_id: userConfigs.user_id, value: userConfigs.value })
          .from(userConfigs)
          .where(and(
            inArray(userConfigs.user_id, paseoIds),
            eq(userConfigs.key, 'paseo_pairing_offer'),
          ))
        for (const r of pairingRows) {
          pairingMap.set(r.user_id, r.value)
        }
      }

      const result = rows.map(u => ({
        ...u,
        lastMsgAt:    lastMsgMap.get(u.id) ?? null,
        pairingOffer: pairingMap.has(u.id) ? JSON.parse(pairingMap.get(u.id)!) : null,
      }))

      // include_system=1 时额外追加所有 system 账号（排在最前，方便前端固定显示）
      if (includeSystem) {
        const systemRows = await db
          .select({ id: users.id, name: users.name, kind: users.kind, avatar: users.avatar, runtime: users.runtime, created_at: users.created_at })
          .from(users)
          .where(eq(users.kind, 'system'))
          .orderBy(asc(users.created_at))
        const systemEntries = systemRows.map(u => ({ ...u, lastMsgAt: lastMsgMap.get(u.id) ?? null, pairingOffer: null }))
        return [...systemEntries, ...result]
      }

      return result
    }
  )

  /**
   * GET /users/:id/superiors — 查询某用户的上级列表
   *
   * 上级定义：
   *   1. 该用户作为普通成员所在部门的 leader
   *   2. 该用户作为 leader 的部门，其父部门的 leader
   *
   * 返回格式：Array<{ id, name, deptName, roleDesc }>
   */
  fastify.get<{ Params: { id: string } }>(
    '/users/:id/superiors',
    { onRequest: [fastify.authenticate] },
    async (req, reply) => {
      const { id: targetId } = req.params

      // 目标用户必须存在
      const targetUser = (await db
        .select({ id: users.id })
        .from(users)
        .where(eq(users.id, targetId)))[0]
      if (!targetUser) return reply.code(404).send({ error: 'User not found' })

      const visibleIds = await getVisibleUserIds(req.user.sub)

      // 拉全部部门
      const allDepts = await db.select().from(departments)
      const deptById = new Map(allDepts.map(d => [d.id, d]))

      // 目标用户作为普通成员的部门
      const myMemberships = await db
        .select({ dept_id: departmentMembers.dept_id })
        .from(departmentMembers)
        .where(eq(departmentMembers.user_id, targetId))

      // 目标用户作为负责人的部门
      const myLeaderDepts = allDepts.filter(d => d.leader_id === targetId)

      const superiorsMap = new Map<string, { id: string; name: string; deptName: string; roleDesc: string | null }>()

      // 普通成员部门 → 该部门 leader 是上级
      for (const m of myMemberships) {
        const dept = deptById.get(m.dept_id)
        if (!dept || !dept.leader_id) continue
        if (dept.leader_id === targetId) continue
        if (!visibleIds.has(dept.leader_id)) continue
        if (superiorsMap.has(dept.leader_id)) continue
        const leaderUser = (await db
          .select({ id: users.id, name: users.name })
          .from(users)
          .where(eq(users.id, dept.leader_id)))[0]
        if (leaderUser) {
          superiorsMap.set(dept.leader_id, {
            id:       leaderUser.id,
            name:     leaderUser.name,
            deptName: dept.name,
            roleDesc: dept.leader_role_desc ?? null,
          })
        }
      }

      // 负责人部门 → 父部门的 leader 是上级
      for (const d of myLeaderDepts) {
        if (!d.parent_id) continue
        const parentDept = deptById.get(d.parent_id)
        if (!parentDept || !parentDept.leader_id) continue
        if (parentDept.leader_id === targetId) continue
        if (!visibleIds.has(parentDept.leader_id)) continue
        if (superiorsMap.has(parentDept.leader_id)) continue
        const leaderUser = (await db
          .select({ id: users.id, name: users.name })
          .from(users)
          .where(eq(users.id, parentDept.leader_id)))[0]
        if (leaderUser) {
          superiorsMap.set(parentDept.leader_id, {
            id:       leaderUser.id,
            name:     leaderUser.name,
            deptName: parentDept.name,
            roleDesc: parentDept.leader_role_desc ?? null,
          })
        }
      }

      return [...superiorsMap.values()]
    }
  )
}
