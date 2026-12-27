/**
 * 部门可见性计算工具
 *
 * visible(me) =
 *   // 视角一：作为某部门的普通成员
 *   ∀ dept where me ∈ dept.department_members:
 *     + dept.department_members 里的所有人（同级）
 *     + dept.leader_id（上级负责人）
 *     + dept 的所有直接子部门的 leader_id（同级的子部门负责人）
 *
 *   // 视角二：作为某部门的负责人（leader）
 *   ∀ dept where dept.leader_id == me:
 *     // 看父部门同级人员：
 *     + 父部门的 department_members（同级普通成员）
 *     + 父部门的 leader_id（上级）
 *     + 父部门其他直接子部门的 leader_id（其他子部门负责人）
 *     // 作为负责人还能看下属：
 *     + dept.department_members（我管辖部门的普通成员）
 *     + dept 的所有直接子部门的 leader_id
 *
 *   去重，排除 me 自身
 *   不属于任何部门也不是任何部门 leader → 返回空 Set
 *
 *   Onboarding 特例：
 *   - pending / active 状态的 Agent 对所有未删除成员可见
 *   - pending / active 状态的 Agent 可见所有未删除成员
 *
 *   Agent 可见性配置：
 *   - default：沿用上述组织规则
 *   - company：Agent 与所属公司内的有效成员双向可见
 *
 * TODO(performance): 缓存最终可见成员集合，并在 users、companies、departments、
 * department_members、onboarding_sessions 中影响可见性的字段发生变化后统一失效。
 * 设计时需保证多实例缓存一致性，并避免查询与失效并发导致旧结果重新写入缓存。
 */
import { and, eq, inArray, isNull, ne } from 'drizzle-orm'
import db from '../db/index.js'
import { companies, departments, departmentMembers, onboardingSessions, users } from '../db/schema.js'

/**
 * 返回 userId 作为 leader 的部门，以及这些部门的所有子孙部门 ID 集合。
 * 用于判断 person 是否有权编辑某个部门（只能管自己的下级部门）。
 */
export async function getSubordinateDeptIds(userId: string): Promise<Set<string>> {
  const allDepts = await db.select().from(departments)

  // 构建子部门映射
  const childrenOf = new Map<string, string[]>()
  for (const d of allDepts) {
    if (d.parent_id) {
      if (!childrenOf.has(d.parent_id)) childrenOf.set(d.parent_id, [])
      childrenOf.get(d.parent_id)!.push(d.id)
    }
  }

  // 找出 userId 直接作为 leader 的部门
  const myLeaderDepts = allDepts.filter(d => d.leader_id === userId).map(d => d.id)

  // BFS 遍历所有子孙部门
  const result = new Set<string>()
  const queue = [...myLeaderDepts]
  while (queue.length > 0) {
    const cur = queue.shift()!
    result.add(cur)
    const children = childrenOf.get(cur) ?? []
    for (const child of children) {
      if (!result.has(child)) queue.push(child)
    }
  }

  return result
}

export async function getVisibleUserIds(myId: string): Promise<Set<string>> {
  const visible = new Set<string>()

  // system 账号不受部门权限管控，返回全量（含所有非 system 用户）
  const myUser = (await db
    .select({ kind: users.kind, company_id: users.company_id, visibility_mode: users.visibility_mode })
    .from(users)
    .where(eq(users.id, myId)))[0]

  if (myUser?.kind === 'system') {
    const allUsers = await db
      .select({ id: users.id })
      .from(users)
      .where(and(ne(users.id, myId), isNull(users.deleted_at)))
    return new Set(allUsers.map(u => u.id))
  }

  // 活动引导阶段的 Agent 尚未完成组织配置，因此临时与所有成员双向可见。
  const onboardingAgents = await db
    .select({ id: users.id })
    .from(onboardingSessions)
    .innerJoin(users, eq(users.id, onboardingSessions.agent_id))
    .where(and(
      inArray(onboardingSessions.status, ['pending', 'active']),
      eq(users.kind, 'agent'),
      isNull(users.deleted_at),
    ))
  const onboardingAgentIds = new Set(onboardingAgents.map(user => user.id))

  // 当前 Agent 处于引导阶段时，可见所有未删除成员。
  if (myUser?.kind === 'agent' && onboardingAgentIds.has(myId)) {
    const allUsers = await db
      .select({ id: users.id })
      .from(users)
      .where(and(ne(users.id, myId), isNull(users.deleted_at)))
    return new Set(allUsers.map(user => user.id))
  }

  // 拉取全部部门（数量通常不大）
  const allDepts = await db.select().from(departments)
  const globalAgents = await db
    .select({ id: users.id })
    .from(users)
    .where(and(eq(users.kind, 'agent'), isNull(users.company_id), isNull(users.deleted_at)))
  // 构建辅助 map
  const deptById = new Map(allDepts.map(d => [d.id, d]))
  // parent_id → 直接子部门列表
  const childrenOf = new Map<string | null, typeof allDepts>()
  for (const d of allDepts) {
    const pid = d.parent_id ?? null
    if (!childrenOf.has(pid)) childrenOf.set(pid, [])
    childrenOf.get(pid)!.push(d)
  }

  // ── 视角一：我是某部门的普通成员 ──────────────────────────

  // 找出 me 所在的所有部门
  const myMemberships = await db
    .select({ dept_id: departmentMembers.dept_id })
    .from(departmentMembers)
    .where(eq(departmentMembers.user_id, myId))

  if (myMemberships.length > 0) {
    const myDeptIds = myMemberships.map(r => r.dept_id)

    // 同部门的所有成员
    const sameMembers = await db
      .select({ user_id: departmentMembers.user_id })
      .from(departmentMembers)
      .where(inArray(departmentMembers.dept_id, myDeptIds))
    for (const r of sameMembers) visible.add(r.user_id)

    // 这些部门的 leader + 直接子部门的 leader
    for (const deptId of myDeptIds) {
      const dept = deptById.get(deptId)
      if (!dept) continue

      // 上级负责人
      if (dept.leader_id) visible.add(dept.leader_id)

      // 直接子部门的负责人
      const children = childrenOf.get(deptId) ?? []
      for (const child of children) {
        if (child.leader_id) visible.add(child.leader_id)
      }
    }
  }

  // ── 视角二：我是某部门的负责人（leader） ──────────────────

  const myLeaderDepts = allDepts.filter(d => d.leader_id === myId)

  for (const dept of myLeaderDepts) {
    // 我管辖部门的普通成员
    const myDeptMembers = await db
      .select({ user_id: departmentMembers.user_id })
      .from(departmentMembers)
      .where(eq(departmentMembers.dept_id, dept.id))
    for (const r of myDeptMembers) visible.add(r.user_id)

    // 我管辖部门的直接子部门的 leader
    const directChildren = childrenOf.get(dept.id) ?? []
    for (const child of directChildren) {
      if (child.leader_id) visible.add(child.leader_id)
    }

    // 父部门的同级人员（父部门成员 + 父部门 leader + 父部门其他子部门 leader）
    const parentId = dept.parent_id ?? null
    if (parentId !== null) {
      const parentDept = deptById.get(parentId)
      if (parentDept) {
        // 父部门的普通成员
        const parentMembers = await db
          .select({ user_id: departmentMembers.user_id })
          .from(departmentMembers)
          .where(eq(departmentMembers.dept_id, parentId))
        for (const r of parentMembers) visible.add(r.user_id)

        // 父部门的 leader（上级）
        if (parentDept.leader_id) visible.add(parentDept.leader_id)

        // 父部门其他直接子部门的 leader
        const siblings = childrenOf.get(parentId) ?? []
        for (const sibling of siblings) {
          if (sibling.id !== dept.id && sibling.leader_id) {
            visible.add(sibling.leader_id)
          }
        }
      }
    }
  }

  // system 账号全员可见（不受部门限制）
  const systemUsers = await db
    .select({ id: users.id })
    .from(users)
    .where(and(eq(users.kind, 'system'), isNull(users.deleted_at)))
  for (const u of systemUsers) visible.add(u.id)

  // 无所属公司的 agent：默认全局互见
  for (const u of globalAgents) visible.add(u.id)

  // 活动引导阶段的 Agent 默认对所有成员可见。
  for (const agentId of onboardingAgentIds) visible.add(agentId)

  // 汇总当前成员实际归属的公司：Agent 绑定公司、部门归属/负责公司、Person 名下公司。
  const myCompanyIds = new Set<string>()
  if (myUser?.company_id) myCompanyIds.add(myUser.company_id)
  for (const membership of myMemberships) {
    const companyId = deptById.get(membership.dept_id)?.company_id
    if (companyId) myCompanyIds.add(companyId)
  }
  for (const dept of myLeaderDepts) myCompanyIds.add(dept.company_id)
  const ownedCompanies = await db
    .select({ id: companies.id })
    .from(companies)
    .where(eq(companies.owner_id, myId))
  for (const company of ownedCompanies) myCompanyIds.add(company.id)

  // 配置为同公司互见的 Agent，会对其公司内所有成员开放可见性。
  if (myCompanyIds.size > 0) {
    const companyVisibleAgents = await db
      .select({ id: users.id })
      .from(users)
      .where(and(
        eq(users.kind, 'agent'),
        eq(users.visibility_mode, 'company'),
        inArray(users.company_id, [...myCompanyIds]),
        isNull(users.deleted_at),
      ))
    for (const agent of companyVisibleAgents) visible.add(agent.id)
  }

  // 当前 Agent 开启同公司互见后，可见公司下的 Agent、组织成员、负责人和公司所有者。
  if (myUser?.kind === 'agent' && myUser.visibility_mode === 'company' && myUser.company_id) {
    const companyId = myUser.company_id
    const companyUserIds = new Set<string>()
    const companyAgents = await db
      .select({ id: users.id })
      .from(users)
      .where(and(eq(users.company_id, companyId), isNull(users.deleted_at)))
    for (const agent of companyAgents) companyUserIds.add(agent.id)

    const companyDeptIds = allDepts.filter(dept => dept.company_id === companyId).map(dept => dept.id)
    if (companyDeptIds.length > 0) {
      const companyDeptMembers = await db
        .select({ user_id: departmentMembers.user_id })
        .from(departmentMembers)
        .where(inArray(departmentMembers.dept_id, companyDeptIds))
      for (const member of companyDeptMembers) companyUserIds.add(member.user_id)
      for (const dept of allDepts) {
        if (dept.company_id === companyId && dept.leader_id) companyUserIds.add(dept.leader_id)
      }
    }

    const companyOwner = (await db
      .select({ owner_id: companies.owner_id })
      .from(companies)
      .where(eq(companies.id, companyId)))[0]
    if (companyOwner) companyUserIds.add(companyOwner.owner_id)

    // 部门关系可能残留已删除成员，统一以 users 表中的有效账号为准。
    if (companyUserIds.size > 0) {
      const activeCompanyUsers = await db
        .select({ id: users.id })
        .from(users)
        .where(and(inArray(users.id, [...companyUserIds]), isNull(users.deleted_at)))
      for (const user of activeCompanyUsers) visible.add(user.id)
    }
  }

  if (myUser?.kind === 'agent' && !myUser.company_id) {
    const allNonDeleted = await db
      .select({ id: users.id })
      .from(users)
      .where(and(ne(users.id, myId), isNull(users.deleted_at)))
    for (const u of allNonDeleted) visible.add(u.id)
  }

  // 排除自身
  visible.delete(myId)

  return visible
}

type VisibleDeptInput = {
  id: string
  parent_id: string | null
}

type VisibleDeptMembershipInput = {
  dept_id: string
}

/**
 * 返回 runtime 上下文里需要展示的可见部门集合。
 *
 * 规则：
 *   - 我是某部门的普通成员  → 可见该部门本身 + 该部门的直接子部门
 *   - 我是某部门的负责人     → 可见自己管辖的部门 + 直接父部门 + 兄弟部门
 *
 * 部门是否可见与部门内成员是否可展示分开判断；调用方仍需用 getVisibleUserIds
 * 过滤部门成员和负责人名称。
 */
export function getVisibleDeptIds(params: {
  allDepts: VisibleDeptInput[]
  myMemberships: VisibleDeptMembershipInput[]
  myLeaderDepts: VisibleDeptInput[]
}): Set<string> {
  const { allDepts, myMemberships, myLeaderDepts } = params
  const visibleDeptIds = new Set<string>()

  // 作为普通成员：可见归属部门本身 + 归属部门的直接子部门
  for (const m of myMemberships) {
    visibleDeptIds.add(m.dept_id)
    for (const child of allDepts) {
      if (child.parent_id === m.dept_id) {
        visibleDeptIds.add(child.id)
      }
    }
  }

  // 作为负责人：可见自己管辖的部门 + 直接父部门 + 兄弟部门
  for (const d of myLeaderDepts) {
    visibleDeptIds.add(d.id)
    if (d.parent_id) {
      visibleDeptIds.add(d.parent_id)
      for (const sibling of allDepts) {
        if (sibling.parent_id === d.parent_id && sibling.id !== d.id) {
          visibleDeptIds.add(sibling.id)
        }
      }
    }
  }

  return visibleDeptIds
}
