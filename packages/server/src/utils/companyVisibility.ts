/**
 * Person 的公司级管理可见范围计算工具。
 *
 * 本模块用于成员管理、公司/组织管理、广播和管理端消息查询等场景，回答的是：
 * “某个 Person 可以管理哪些公司，以及这些公司范围内包含哪些用户”。
 * 它不计算基于部门上下级关系的日常通讯可见性；通讯可见性由 orgVisibility.ts 负责。
 *
 * visibleCompanies(person) =
 *   + person 名下的公司（companies.owner_id）
 *   + person 作为普通成员所在部门的所属公司
 *   + person 作为负责人所在部门的所属公司
 *
 * companyUsers(companies) =
 *   + users.company_id 直接绑定到这些公司且未软删除的用户
 *   + 这些公司下所有部门的成员
 *   + 这些公司下所有部门的负责人
 *
 * personVisibleMembers(person) =
 *   + visibleCompanies(person) 范围内的用户
 *   + person 自身
 *   + 未绑定公司的全局非 system 用户
 *
 * 注意：
 *   - 公司范围是整公司展开，不限制部门层级，也不读取 users.visibility_mode。
 *   - 公司 owner 不会仅因 owner 身份自动进入 companyUsers；调用 personVisibleMembers 时，
 *     当前查看者会通过“person 自身”加入结果。
 *   - 部门成员和负责人来自组织关系表，本模块不额外校验其软删除状态；需要有效账号的
 *     调用方仍应基于 users.deleted_at 过滤。
 */
import { eq, ne, and, isNull, inArray } from 'drizzle-orm'
import db from '../db/index.js'
import { users, companies, departments, departmentMembers } from '../db/schema.js'

/**
 * 展开指定公司集合内的用户 ID。
 *
 * 用户来源包含直接绑定公司的有效用户、公司下的部门成员及部门负责人。结果会去重；
 * 空公司集合直接返回空数组，避免生成空的 inArray 查询。
 */
export async function getCompanyScopedUserIds(companyIds: string[]): Promise<string[]> {
  if (companyIds.length === 0) return []

  // 直接公司归属以 users.company_id 为准，并排除已软删除账号。
  const companyUserRows = await db
    .select({ id: users.id })
    .from(users)
    .where(and(isNull(users.deleted_at), inArray(users.company_id, companyIds)))

  // 兼容未写入 users.company_id、但已通过部门关系归属公司的成员。
  const deptMemberRows = await db
    .select({ id: departmentMembers.user_id })
    .from(departmentMembers)
    .innerJoin(departments, eq(departmentMembers.dept_id, departments.id))
    .where(inArray(departments.company_id, companyIds))

  // 部门负责人可能不是普通成员，需要独立纳入公司用户范围。
  const deptLeaderRows = await db
    .select({ id: departments.leader_id })
    .from(departments)
    .where(inArray(departments.company_id, companyIds))

  return [...new Set([
    ...companyUserRows.map(r => r.id),
    ...deptMemberRows.map(r => r.id),
    ...deptLeaderRows.map(r => r.id).filter((id): id is string => Boolean(id)),
  ])]
}

/**
 * 返回 Person 可管理的公司 ID，以及这些公司的完整用户范围。
 *
 * 公司资格取其“公司 owner、部门普通成员、部门负责人”三种身份的并集；用户范围再通过
 * getCompanyScopedUserIds 按整公司展开。此函数不额外包含查看者自身或全局成员。
 */
export async function getPersonVisibleCompanyScope(viewerId: string): Promise<{ companyIds: string[]; userIds: string[] }> {
  // Person 作为 owner 名下的公司。
  const ownedCompanyRows = await db
    .select({ id: companies.id })
    .from(companies)
    .where(eq(companies.owner_id, viewerId))

  // Person 作为普通部门成员实际参与的公司。
  const memberCompanyRows = await db
    .select({ company_id: departments.company_id })
    .from(departments)
    .innerJoin(departmentMembers, eq(departmentMembers.dept_id, departments.id))
    .where(eq(departmentMembers.user_id, viewerId))

  // Person 作为部门负责人实际负责的公司。
  const leaderCompanyRows = await db
    .select({ company_id: departments.company_id })
    .from(departments)
    .where(eq(departments.leader_id, viewerId))

  const companyIds = [...new Set([
    ...ownedCompanyRows.map(r => r.id),
    ...memberCompanyRows.map(r => r.company_id),
    ...leaderCompanyRows.map(r => r.company_id),
  ])]

  return { companyIds, userIds: await getCompanyScopedUserIds(companyIds) }
}

/** 判断管理端访问者是否可以管理目标用户的凭据及关联配置。 */
export async function canViewerAccessUserToken(viewer: { id: string; kind: 'admin' | 'person' }, user: { id: string; company_id: string | null }): Promise<boolean> {
  if (viewer.kind === 'admin') return true
  if (user.id === viewer.id) return true
  if (user.company_id === null) return true
  const scope = await getPersonVisibleCompanyScope(viewer.id)
  return scope.companyIds.includes(user.company_id) || scope.userIds.includes(user.id)
}

/**
 * 返回 Person 在成员管理类场景中的可见用户 ID。
 *
 * 在公司用户范围之外，始终包含查看者自身和未绑定公司的全局非 system 用户；结果去重。
 * 该函数不应用部门邻接、Agent onboarding 或 visibility_mode 规则。
 */
export async function getPersonVisibleMemberUserIds(viewerId: string): Promise<string[]> {
  const scope = await getPersonVisibleCompanyScope(viewerId)

  // 全局成员不属于任何公司，对所有 Person 开放；system 账号不属于成员管理范围。
  const globalMemberRows = await db
    .select({ id: users.id })
    .from(users)
    .where(and(ne(users.kind, 'system'), isNull(users.deleted_at), isNull(users.company_id)))

  return [...new Set([
    ...scope.userIds,
    viewerId,
    ...globalMemberRows.map(r => r.id),
  ])]
}
