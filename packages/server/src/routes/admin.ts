/**
 * 管理后台接口（admin JWT 认证）
 */
import type { FastifyInstance, FastifyReply } from 'fastify'
import { isDeepStrictEqual } from 'node:util'
import {
  getAgentRuntimeDefinition,
  getManagedContainerRuntime,
  listAgentRuntimeDefinitions,
  type ManagedContainerRuntime,
  VALID_RUNTIMES,
} from '../config/agent.js'
import { AGENT_LANGS, DEFAULT_AGENT_LANG, isAgentLang } from '../config/lang.js'
import { AGENT_KEYS, PASEO_KEYS } from '../configKeys.js'
import bcrypt from 'bcryptjs'
import { nanoid } from 'nanoid'
import { eq, ne, and, asc, desc, count as drizzleCount, isNull, isNotNull, inArray, or, like, sql, SQL } from 'drizzle-orm'
import db from '../db/index.js'
import { lockUserMembershipGroups, refreshGroupMemberVersions } from '../db/repositories/groupRepository.js'
import { users, admins, groups, messages, userConfigs, agentTemplates, groupMembers, companies, agentToolkits, agentToolkitFunctions, agnoAgentToolReports, mcpToolReports, mcpServers, agentLeases, systemConfigs } from '../db/schema.js'
import type { ConstructorParam } from '../types.js'
import { getVisibleUserIds } from '../utils/orgVisibility.js'
import { canViewerAccessUserToken, getCompanyScopedUserIds, getPersonVisibleCompanyScope, getPersonVisibleMemberUserIds } from '../utils/companyVisibility.js'
import { channelBindings } from '../db/schema.js'
import type { AdminRow } from '../db/schema.js'
import { createWriteStream, unlink } from 'fs'
import { pipeline } from 'stream/promises'
import { PM2_LOG_PATHS, readServerLogs } from '../utils/serverLogs.js'
import { mergeToolkitConfigs } from '../utils/toolkitConfigs.js'
import { join, extname, basename } from 'path'
import { getContainerService, ContainerService } from '../container/ContainerService.js'
import { isRuntimeUnavailableError } from '../container/runtimeFactory.js'
import type { ContainerStatus } from '../container/types.js'
import { onlineUsers } from '../ws/index.js'
import { feishuAdapter } from '../channel/index.js'
import {
  bindFeishuAgent,
  configureAndPublishFeishuGroupCollaboration,
  FeishuAppConfigurationError,
  FeishuBindingError,
  feishuAppRegistrationService,
  feishuBotIdentityHandshakeService,
  FeishuBotIdentityError,
  feishuManagementPermissionService,
  FeishuManagementPermissionError,
  FeishuRegistrationError,
  maskFeishuBotUnionId,
} from '../channel/providers/feishu/management/index.js'
import type { AppCradle } from '../di/container.js'
import { AVATAR_ALLOWED_EXTS } from '../services/upload.js'

function maskApiToken(token: string | null): string | null {
  if (!token) return null
  if (token.length <= 4) return `${token.slice(0, 2)}${'*'.repeat(Math.max(token.length - 2, 0))}`
  const head = token.slice(0, 6)
  const tail = token.slice(-4)
  const maskedLength = Math.max(token.length - head.length - tail.length, 4)
  return `${head}${'*'.repeat(maskedLength)}${tail}`
}

/** 递归脱敏诊断接口返回的 JSON，避免详情弹层暴露密钥、令牌或密码。 */
function redactSensitiveJson(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(redactSensitiveJson)
  if (!value || typeof value !== 'object') return value
  return Object.fromEntries(Object.entries(value as Record<string, unknown>).map(([key, item]) => [
    key,
    /(secret|token|password|credential)/i.test(key) && item ? '******' : redactSensitiveJson(item),
  ]))
}

function maskUserApiToken<T extends { api_token: string | null }>(user: T): T {
  return { ...user, api_token: maskApiToken(user.api_token) }
}

/** 从运行时环境变量配置中读取指定变量的静态值。 */
function readRuntimeEnvValue(raw: string | null | undefined, envKey: string): string | null {
  if (!raw) return null
  try {
    const entries = JSON.parse(raw) as unknown
    if (!Array.isArray(entries)) return null
    const matched = entries.find(entry => (
      typeof entry === 'object'
      && entry !== null
      && 'key' in entry
      && entry.key === envKey
    ))
    if (!matched || !('value' in matched) || typeof matched.value !== 'string') return null
    return matched.value.trim() || null
  } catch {
    return null
  }
}

/** 读取 agno/paseo 容器运行时的全局默认模型。 */
async function loadRuntimeDefaultModels(): Promise<Map<ManagedContainerRuntime, string>> {
  const rows = await db
    .select({ key: systemConfigs.key, value: systemConfigs.value })
    .from(systemConfigs)
    .where(inArray(systemConfigs.key, [AGENT_KEYS.env, PASEO_KEYS.env]))
  const configMap = new Map(rows.map(row => [row.key, row.value]))
  const models = new Map<ManagedContainerRuntime, string>()
  const agnoModel = readRuntimeEnvValue(configMap.get(AGENT_KEYS.env), 'AGNO_MODEL')
  const paseoModel = readRuntimeEnvValue(configMap.get(PASEO_KEYS.env), 'PASEO_MODEL')
  if (agnoModel) models.set('agno', agnoModel)
  if (paseoModel) models.set('paseo', paseoModel)
  return models
}

/** 按成员覆盖优先、全局默认兜底，计算平台托管 agent 的有效模型名称。 */
function resolveAgentModelName(
  user: { kind: string; runtime: string | null; launch_mode: string },
  envOverride: Record<string, string> | null,
  defaultModels: Map<ManagedContainerRuntime, string>,
): string | null {
  if (user.kind !== 'agent' || user.launch_mode !== 'container') return null
  const managedRuntime = getManagedContainerRuntime(user.runtime)
  if (!managedRuntime) return null
  const envKey = managedRuntime === 'agno' ? 'AGNO_MODEL' : 'PASEO_MODEL'
  const overrideValue = envOverride?.[envKey]
  const normalizedOverride = typeof overrideValue === 'string' ? overrideValue.trim() : ''
  return normalizedOverride || defaultModels.get(managedRuntime) || null
}

/** 成员分页接口支持的查询条件。 */
interface AdminUsersPagedQuery {
  page?: string
  pageSize?: string
  keyword?: string
  company_id?: string
  kind?: string
  runtime?: string
  launch_mode?: string
  membership?: string
}

/** 将飞书绑定/注册服务错误转换为稳定的管理 API 响应。 */
function sendFeishuServiceError(reply: FastifyReply, error: unknown): FastifyReply {
  if (
    error instanceof FeishuBindingError
    || error instanceof FeishuRegistrationError
    || error instanceof FeishuBotIdentityError
    || error instanceof FeishuManagementPermissionError
  ) {
    return reply.code(error.statusCode).send({ error: error.message, error_code: error.errorCode })
  }
  if (error instanceof FeishuAppConfigurationError) {
    return reply.code(409).send({ error: error.message, error_code: error.errorCode })
  }
  console.error('[admin] unexpected feishu channel error', error)
  return reply.code(500).send({ error: 'Unexpected Feishu channel error', error_code: 'FEISHU_CHANNEL_ERROR' })
}

// ── 请求体/参数接口 ────────────────────────────────────────

interface AdminLoginBody {
  id?: string
  password?: string
}

interface CreateUserBody {
  id?: string
  name?: string
  kind?: 'agent' | 'person'
  password?: string
  runtime?: string          // agent 必填：已注册的 Agent 运行时标识
  company_id?: string       // agent 创建时可选所属公司
  visibility_mode?: 'default' | 'company' // Agent 可见性模式
}

interface PatchUserBody {
  name?:               string
  password?:           string
  avatar?:             string
  rules_override?:     string | null   // 写入 user_configs
  persona?:            string | null   // 写入 user_configs
  initial_memory?:     string | null   // 写入 user_configs（agent 初始记忆，注入系统提示词）
  template_id?:        string | null   // 绑定的 Agent 模版 ID，null=解绑
  runtime?:            string          // 禁止修改，请求中如果带了此字段则报错
  company_id?:         string | null   // 创建后禁止修改
  toolkit_configs?:    Record<string, Record<string, any>> | null  // 各 toolkit 的参数配置值，null=清除
  agent_env_override?: Record<string, string> | null  // 成员级镜像环境变量覆盖（agno / paseo runtime），null=清除
  lang?:               string | null  // 语言偏好：en / zh（仅 agent）
  visibility_mode?:    'default' | 'company' // Agent 可见性模式
}

/** JSON 配置按结构比较，避免对象键顺序变化被误判为成员配置变更。 */
function areMemberConfigValuesEqual(key: string, currentValue: string | null | undefined, nextValue: string | null): boolean {
  const normalizedCurrent = currentValue === undefined || currentValue === '' ? null : currentValue
  const normalizedNext = nextValue === '' ? null : nextValue
  if (normalizedCurrent === normalizedNext) return true
  if (!normalizedCurrent || !normalizedNext) return false
  if (key !== 'toolkit_configs' && key !== 'agent.env.override') return false

  try {
    return isDeepStrictEqual(JSON.parse(normalizedCurrent), JSON.parse(normalizedNext))
  } catch {
    return false
  }
}

/** Agent 支持的成员可见性模式。 */
const AGENT_VISIBILITY_MODES = ['default', 'company'] as const

interface AvatarParams {
  id: string
}

interface UserParams {
  id: string
}

interface GroupMemberParams {
  id: string
  userId: string
}

interface CreateGroupBody {
  id?: string
  name?: string
  memberIds?: string[]
}

interface AddMemberBody {
  userId?: string
}

interface MessagesQuery {
  from?: string
  to?: string
  kind?: string
  topicId?: string
  order?: string
  page?: string
  pageSize?: string
}

export default async function adminRoutes(
  fastify: FastifyInstance,
  options: {
    dependencies: Pick<
      AppCradle,
      'group' | 'upload' | 'agentTemplate' | 'agentRestartImpact'
    >
  },
): Promise<void> {
  const {
    getGroup,
    listGroups,
    getGroupMembers,
    getMissingUsers,
    createGroup,
    updateGroupName,
    addGroupMembers,
    removeGroupMember,
    softDeleteGroups,
  } = options.dependencies.group
  const { getAvatarDir, checkExt, saveMultipartFile, safeUnlink } = options.dependencies.upload
  const { getDefaultAgentTemplateId } = options.dependencies.agentTemplate
  const { requestAffectedAgentRestart } = options.dependencies.agentRestartImpact
  fastify.addHook('onClose', async () => {
    feishuAppRegistrationService.closeAll()
    feishuManagementPermissionService.closeAll()
    feishuBotIdentityHandshakeService.closeAll()
  })

  // ── 认证 ──────────────────────────────────────────────

  // POST /admin/auth/login
  // 先认 admins 表，查不到再认 users 表（kind='person'）
  fastify.post<{ Body: AdminLoginBody }>('/admin/auth/login', async (req, reply) => {
    const { id, password } = req.body ?? {}
    if (!id || !password) {
      return reply.code(400).send({ error: 'id and password required' })
    }

    // 1. 先尝试 admin 账号
    const adminRows = await db.select().from(admins).where(eq(admins.id, id))
    const admin = adminRows[0] as AdminRow | undefined
    if (admin && bcrypt.compareSync(password, admin.password)) {
      const token = fastify.jwt.sign({ sub: admin.id, kind: 'admin' })
      return { token, kind: 'admin', admin: { id: admin.id, name: admin.name } }
    }

    // 2. 尝试 person 账号
    const personRows = await db
      .select()
      .from(users)
      .where(and(eq(users.id, id), eq(users.kind, 'person')))
    const person = personRows[0]
    if (person && person.deleted_at == null && person.password && bcrypt.compareSync(password, person.password)) {
      // scope: 'admin' 标识该 token 是经由管理后台登录的，与聊天平台 token 区分
      const token = fastify.jwt.sign({ sub: person.id, kind: 'person', scope: 'admin' })
      // 取 person 名下的默认公司
      const defaultCompany = (await db
        .select({ id: companies.id })
        .from(companies)
        .where(and(eq(companies.owner_id, person.id), eq(companies.is_default, 1))))[0]
      return {
        token,
        kind: 'person',
        user: { id: person.id, name: person.name, kind: person.kind, avatar: person.avatar, default_company_id: defaultCompany?.id ?? null },
      }
    }

    return reply.code(401).send({ error: 'Invalid credentials' })
  })

  // POST /admin/auth/chat-token
  // person 在管理后台已登录，换取聊天平台 JWT（无需重新输入密码）
  fastify.post(
    '/admin/auth/chat-token',
    { onRequest: [fastify.authenticateAdminOrUser] },
    async (req, reply) => {
      const viewer = req.viewer!
      if (viewer.kind !== 'person') {
        return reply.code(403).send({ error: 'Only person accounts can get chat token' })
      }
      const user = (await db
        .select({ id: users.id, name: users.name, kind: users.kind, avatar: users.avatar })
        .from(users)
        .where(eq(users.id, viewer.id))
      )[0]
      if (!user) return reply.code(404).send({ error: 'User not found' })
      // 签发聊天平台 token（不带 scope: admin）
      const token = fastify.jwt.sign({ sub: user.id, kind: 'person' })
      return { token, user: { id: user.id, name: user.name, kind: user.kind, avatar: user.avatar } }
    }
  )

  // ── 以下路由需要 admin 身份 ────────────────────────────

  // GET /admin/agent-runtimes — 管理端运行时选项与能力目录。
  fastify.get('/admin/agent-runtimes', { onRequest: [fastify.authenticateAdminOrUser] }, async () => {
    return listAgentRuntimeDefinitions()
  })

  // GET /admin/users（排除 system 内置账号、排除已软删除用户，关联查询 user_configs + templates）
  // admin 返回全量；person 只返回名下公司成员 + 自己
  fastify.get('/admin/users', { onRequest: [fastify.authenticateAdminOrUser] }, async (req) => {
    const viewer = req.viewer!

    // person：按名下公司 + 当前所在公司过滤
    let personWhere: ReturnType<typeof and> | undefined
    if (viewer.kind === 'person') {
      const scope = await getPersonVisibleCompanyScope(viewer.id)
      personWhere = or(
        ...(scope.companyIds.length > 0 ? [inArray(users.company_id, scope.companyIds)] : []),
        ...(scope.userIds.length > 0 ? [inArray(users.id, scope.userIds)] : []),
        eq(users.id, viewer.id),
        isNull(users.company_id),  // 全局成员（company_id 为 null 的 agent）
      )
    }

    const userList = await db
      .select({
        id: users.id, name: users.name, kind: users.kind, avatar: users.avatar, api_token: users.api_token,
        template_id: users.template_id, runtime: users.runtime, runtime_version: users.runtime_version,
        launch_mode: users.launch_mode, visibility_mode: users.visibility_mode,
        created_at: users.created_at, company_id: users.company_id, lang: users.lang,
        // 是否存在租约记录代表成员的创建来源；不受租约是否已释放影响。
        is_temporary: sql<boolean>`${agentLeases.user_id} IS NOT NULL`.mapWith(value => Boolean(value)),
      })
      .from(users)
      .leftJoin(agentLeases, eq(agentLeases.user_id, users.id))
      .where(and(ne(users.kind, 'system'), isNull(users.deleted_at), personWhere))
      .orderBy(asc(users.created_at))

    if (userList.length === 0) return []

    const userIds   = userList.map(u => u.id)
    const configRows = await db
      .select({ user_id: userConfigs.user_id, key: userConfigs.key, value: userConfigs.value })
      .from(userConfigs)
      .where(inArray(userConfigs.user_id, userIds))

    // 构建 Map: userId -> 成员级配置
    const configMap = new Map<string, { rules_override: string | null; persona: string | null; agent_env_override: string | null }>()
    for (const row of configRows) {
      if (!configMap.has(row.user_id)) configMap.set(row.user_id, { rules_override: null, persona: null, agent_env_override: null })
      const entry = configMap.get(row.user_id)!
      if (row.key === 'rules_override') entry.rules_override = row.value
      if (row.key === 'persona')        entry.persona        = row.value
      if (row.key === 'agent.env.override') entry.agent_env_override = row.value
    }

    // 批量查询绑定的模版
    const templateIds = [...new Set(userList.map(u => u.template_id).filter(Boolean))] as string[]
    const templateMap = new Map<string, { id: string; name: string; persona: string | null; toolkits: string[] | null }>()
    if (templateIds.length > 0) {
      const tplRows = await db
        .select({ id: agentTemplates.id, name: agentTemplates.name, persona: agentTemplates.persona, toolkits: agentTemplates.toolkits })
        .from(agentTemplates)
        .where(inArray(agentTemplates.id, templateIds))
      for (const t of tplRows) templateMap.set(t.id, { ...t, toolkits: (t.toolkits as string[] | null) })
    }

    // 批量查询 agno/paseo runtime 成员状态；运行时不可用时不影响成员列表加载。
    const containerStatusMap = new Map<string, ContainerStatus>()
    const svc = getContainerService()
    if (svc) {
      const agnoUserIds = userList.filter(u => getManagedContainerRuntime(u.runtime) && u.launch_mode === 'container').map(u => u.id)
      if (agnoUserIds.length > 0) {
        try {
          const batchResult = await svc.batchGetStatus(agnoUserIds)
          for (const [uid, info] of batchResult) containerStatusMap.set(uid, info.status)
        } catch (err) {
          if (!isRuntimeUnavailableError(err)) throw err
          fastify.log.warn(`[admin-users] container runtime unavailable: ${err.message}`)
        }
      }
    }

    const onlineUserIds = new Set(onlineUsers())
    const defaultModels = await loadRuntimeDefaultModels()

    return userList.map(u => {
      const cfg = configMap.get(u.id)
      let agentEnvOverride: Record<string, string> | null = null
      if (cfg?.agent_env_override) {
        try { agentEnvOverride = JSON.parse(cfg.agent_env_override) } catch { /* 忽略格式异常 */ }
      }
      return {
        ...maskUserApiToken(u),
        rules_override:     cfg?.rules_override ?? null,
        persona:            cfg?.persona        ?? null,
        agent_env_override: agentEnvOverride,
        model_name:         resolveAgentModelName(u, agentEnvOverride, defaultModels),
        template:           u.template_id ? (templateMap.get(u.template_id) ?? null) : null,
        containerStatus:    (getManagedContainerRuntime(u.runtime) && u.launch_mode === 'container') ? (containerStatusMap.get(u.id) ?? null) : null,
        wsConnected:        u.kind === 'agent' ? onlineUserIds.has(u.id) : null,
      }
    })
  })

  // GET /admin/users/paged（分页查询，支持关键词和成员属性筛选）
  // admin 全量；person 返回名下公司成员 + 自己 + 全局成员
  fastify.get<{ Querystring: AdminUsersPagedQuery }>(
    '/admin/users/paged',
    { onRequest: [fastify.authenticateAdminOrUser] },
    async (req) => {
      const { viewer } = req
      const page      = Math.max(1, parseInt(req.query.page      ?? '1',  10))
      const pageSize  = Math.min(100, Math.max(1, parseInt(req.query.pageSize ?? '20', 10)))
      const keyword   = (req.query.keyword    ?? '').trim()
      const companyId = (req.query.company_id ?? '').trim()
      const kind = req.query.kind === 'agent' || req.query.kind === 'person' ? req.query.kind : null
      const runtime = VALID_RUNTIMES.find(value => value === req.query.runtime) ?? null
      const launchMode = req.query.launch_mode === 'container' || req.query.launch_mode === 'native' ? req.query.launch_mode : null
      const membership = req.query.membership === 'temporary' || req.query.membership === 'regular' ? req.query.membership : null

      // person 只能看自己名下公司、当前所在公司的成员 + 自己 + 全局成员
      let visibleCompanyIds: string[] | null = null
      let visibleCompanyUserIds: string[] = []
      let selectedCompanyUserIds: string[] = []
      let visibleSelfId: string | null = null
      if (viewer!.kind === 'person') {
        const scope = await getPersonVisibleCompanyScope(viewer!.id)
        visibleCompanyIds = scope.companyIds
        visibleCompanyUserIds = scope.userIds
        visibleSelfId = viewer!.id
        if (companyId && visibleCompanyIds.includes(companyId)) {
          selectedCompanyUserIds = await getCompanyScopedUserIds([companyId])
        }
      }

      const companyWhere = companyId
        ? viewer!.kind === 'person'
          ? or(
              eq(users.company_id, companyId),
              ...(selectedCompanyUserIds.length > 0 ? [inArray(users.id, selectedCompanyUserIds)] : []),
            )
          : eq(users.company_id, companyId)
        : undefined

      const baseWhere = (() => {
        const conditions = [
          ne(users.kind, 'system'),
          isNull(users.deleted_at),
          ...(keyword    ? [or(like(users.id, `%${keyword}%`), like(users.name, `%${keyword}%`))] : []),
          ...(kind       ? [eq(users.kind, kind)] : []),
          ...(runtime    ? [eq(users.runtime, runtime)] : []),
          ...(launchMode ? [eq(users.kind, 'agent'), eq(users.launch_mode, launchMode)] : []),
          ...(membership === 'temporary' ? [isNotNull(agentLeases.user_id)] : []),
          ...(membership === 'regular' ? [isNull(agentLeases.user_id)] : []),
          // person: 看自己名下公司、当前所在公司的成员 + 自己 + 全局成员（公司过滤优先）
          ...(visibleCompanyIds !== null
            ? [or(
                ...(visibleCompanyIds.length > 0 ? [inArray(users.company_id, visibleCompanyIds)] : []),
                ...(visibleCompanyUserIds.length > 0 ? [inArray(users.id, visibleCompanyUserIds)] : []),
                eq(users.id, visibleSelfId!),
                isNull(users.company_id),
              )]
            : []),
          ...(companyWhere ? [companyWhere] : []),
        ]
        return and(...conditions)
      })()

      // 总数
      const [{ total }] = await db
        .select({ total: drizzleCount() })
        .from(users)
        .leftJoin(agentLeases, eq(agentLeases.user_id, users.id))
        .where(baseWhere)

      // 分页数据
      const userList = await db
        .select({
          id: users.id, name: users.name, kind: users.kind, avatar: users.avatar, api_token: users.api_token,
          template_id: users.template_id, runtime: users.runtime, runtime_version: users.runtime_version,
          launch_mode: users.launch_mode, visibility_mode: users.visibility_mode,
          created_at: users.created_at, company_id: users.company_id, lang: users.lang,
          // 是否存在租约记录代表成员的创建来源；不受租约是否已释放影响。
          is_temporary: sql<boolean>`${agentLeases.user_id} IS NOT NULL`.mapWith(value => Boolean(value)),
        })
        .from(users)
        .leftJoin(agentLeases, eq(agentLeases.user_id, users.id))
        .where(baseWhere)
        .orderBy(asc(users.created_at))
        .limit(pageSize)
        .offset((page - 1) * pageSize)

      // 关联查询 user_configs + templates
      let list: (typeof userList[number] & { rules_override: string | null; persona: string | null; template: { id: string; name: string; persona: string | null; toolkits: string[] | null } | null })[]
      if (userList.length === 0) {
        list = []
      } else {
        const userIds    = userList.map(u => u.id)
        const configRows = await db
          .select({ user_id: userConfigs.user_id, key: userConfigs.key, value: userConfigs.value })
          .from(userConfigs)
          .where(inArray(userConfigs.user_id, userIds))

        const configMap = new Map<string, { rules_override: string | null; persona: string | null; initial_memory: string | null; pairing_offer: string | null; agent_env_override: string | null }>()
        for (const row of configRows) {
          if (!configMap.has(row.user_id)) configMap.set(row.user_id, { rules_override: null, persona: null, initial_memory: null, pairing_offer: null, agent_env_override: null })
          const entry = configMap.get(row.user_id)!
          if (row.key === 'rules_override')       entry.rules_override     = row.value
          if (row.key === 'persona')              entry.persona            = row.value
          if (row.key === 'initial_memory')       entry.initial_memory     = row.value
          if (row.key === 'paseo_pairing_offer')  entry.pairing_offer      = row.value
          if (row.key === 'agent.env.override')   entry.agent_env_override = row.value
        }

        // 批量查询绑定的模版
        const templateIds = [...new Set(userList.map(u => u.template_id).filter(Boolean))] as string[]
        const templateMap = new Map<string, { id: string; name: string; persona: string | null; toolkits: string[] | null }>()
        if (templateIds.length > 0) {
          const tplRows = await db
            .select({ id: agentTemplates.id, name: agentTemplates.name, persona: agentTemplates.persona, toolkits: agentTemplates.toolkits })
            .from(agentTemplates)
            .where(inArray(agentTemplates.id, templateIds))
          for (const t of tplRows) templateMap.set(t.id, { ...t, toolkits: (t.toolkits as string[] | null) })
        }

        // person 需要附加 canChat 可见性字段：只有在可见范围内的成员才允许发起聊天
        let visibleUserIdSet: Set<string> | null = null
        if (viewer!.kind === 'person') {
          visibleUserIdSet = await getVisibleUserIds(viewer!.id)
        }

        // 批量查询 agno/paseo runtime 成员状态；运行时不可用时不影响分页列表加载。
        const pagedContainerStatusMap = new Map<string, ContainerStatus>()
        const pagedSvc = getContainerService()
        if (pagedSvc) {
          const agnoUserIds = userList.filter(u => getManagedContainerRuntime(u.runtime) && u.launch_mode === 'container').map(u => u.id)
          if (agnoUserIds.length > 0) {
            try {
              const batchResult = await pagedSvc.batchGetStatus(agnoUserIds)
              for (const [uid, info] of batchResult) pagedContainerStatusMap.set(uid, info.status)
            } catch (err) {
              if (!isRuntimeUnavailableError(err)) throw err
              fastify.log.warn(`[admin-users-paged] container runtime unavailable: ${err.message}`)
            }
          }
        }

        const onlineUserIds = new Set(onlineUsers())
        const defaultModels = await loadRuntimeDefaultModels()

        list = userList.map(u => {
          const cfg = configMap.get(u.id)
          const pairingRaw = cfg?.pairing_offer ?? null
          let pairingOffer: { url: string; qr: string; updated_at: number } | null = null
          if (pairingRaw) {
            try { pairingOffer = JSON.parse(pairingRaw) } catch { /* 忽略格式异常 */ }
          }
          let agentEnvOverride: Record<string, string> | null = null
          if (cfg?.agent_env_override) {
            try { agentEnvOverride = JSON.parse(cfg.agent_env_override) } catch { /* 忽略格式异常 */ }
          }
          return {
            ...maskUserApiToken(u),
            rules_override:     cfg?.rules_override ?? null,
            persona:            cfg?.persona        ?? null,
            initial_memory:     cfg?.initial_memory ?? null,
            agent_env_override: agentEnvOverride,
            model_name:         resolveAgentModelName(u, agentEnvOverride, defaultModels),
            pairingOffer,
            template:           u.template_id ? (templateMap.get(u.template_id) ?? null) : null,
            // admin 不需要此字段（前端不显示打开聊天按钮）；person 按可见性判断
            canChat:            visibleUserIdSet !== null ? visibleUserIdSet.has(u.id) : undefined,
            containerStatus:    (getManagedContainerRuntime(u.runtime) && u.launch_mode === 'container') ? (pagedContainerStatusMap.get(u.id) ?? null) : null,
            wsConnected:        u.kind === 'agent' ? onlineUserIds.has(u.id) : null,
          }
        })
      }

      return { list, total, page, pageSize }
    }
  )

  // POST /admin/users  { id, name, kind, password? }
  fastify.post<{ Body: CreateUserBody }>(
    '/admin/users',
    { onRequest: [fastify.authenticateAdminOrUser] },
    async (req, reply) => {
      const viewer = req.viewer!
      const { id, name, kind, password } = req.body ?? {}
      if (!id || !name || !kind) {
        return reply.code(400).send({ error: 'id, name, kind required' })
      }

      // person 只能创建 agent
      if (viewer.kind === 'person' && kind !== 'agent') {
        return reply.code(403).send({ error: 'person can only create agent' })
      }
      if (!['agent', 'person'].includes(kind)) {
        return reply.code(400).send({ error: 'kind must be agent or person' })
      }
      if (kind === 'person' && !password) {
        return reply.code(400).send({ error: 'password required for person' })
      }

      const existing = (await db.select({ id: users.id }).from(users).where(eq(users.id, id)))[0]
      if (existing) return reply.code(409).send({ error: 'User already exists' })

      const { runtime, company_id: bodyCompanyId, visibility_mode = 'default' } = req.body ?? {}
      const runtimeDefinition = kind === 'agent' ? getAgentRuntimeDefinition(runtime) : null
      // agent 必须指定 runtime
      if (kind === 'agent') {
        if (!runtime) return reply.code(400).send({ error: 'runtime is required for agent' })
        if (!runtimeDefinition) {
          return reply.code(400).send({ error: `runtime must be one of: ${VALID_RUNTIMES.join(', ')}` })
        }
        if (runtimeDefinition.allowedLaunchModes.length === 0) {
          return reply.code(400).send({ error: `runtime '${runtimeDefinition.id}' is currently unavailable` })
        }
        if (!AGENT_VISIBILITY_MODES.includes(visibility_mode)) {
          return reply.code(400).send({ error: `visibility_mode must be one of: ${AGENT_VISIBILITY_MODES.join(', ')}` })
        }
        if (visibility_mode === 'company' && !bodyCompanyId) {
          return reply.code(400).send({ error: 'company visibility requires company_id', error_code: 'USER_COMPANY_REQUIRED' })
        }
        if (viewer.kind === 'person' && !runtimeDefinition.personCreatable) {
          const allowedRuntimes = listAgentRuntimeDefinitions()
            .filter(definition => definition.personCreatable)
            .map(definition => definition.id)
          return reply.code(403).send({ error: `person can only create ${allowedRuntimes.join(' or ')} agent` })
        }
        // person 创建 agent：company_id 必填，且必须属于成员管理可见公司范围
        if (viewer.kind === 'person') {
          if (!bodyCompanyId) return reply.code(400).send({ error: 'company_id is required' })
          const company = (await db.select({ id: companies.id, owner_id: companies.owner_id }).from(companies).where(eq(companies.id, bodyCompanyId)))[0]
          if (!company) return reply.code(400).send({ error: 'company not found' })
          const scope = await getPersonVisibleCompanyScope(viewer.id)
          if (!scope.companyIds.includes(bodyCompanyId)) return reply.code(403).send({ error: 'company is not visible to you' })
        } else if (bodyCompanyId) {
          // admin：只校验公司存在
          const company = (await db.select({ id: companies.id }).from(companies).where(eq(companies.id, bodyCompanyId)))[0]
          if (!company) return reply.code(400).send({ error: 'company not found' })
        }
      }

      const api_token = kind === 'agent' ? nanoid(32) : null
      const hashed    = kind === 'person' && password ? bcrypt.hashSync(password, 10) : null
      const defaultTemplateId = kind === 'agent' ? await getDefaultAgentTemplateId() : null

      await db.insert(users).values({
        id, name, kind, api_token, password: hashed,
        runtime:    kind === 'agent' ? runtime : null,
        launch_mode: runtimeDefinition?.defaultLaunchMode ?? 'container',
        template_id: defaultTemplateId,
        company_id: kind === 'agent' ? (bodyCompanyId ?? null) : null,
        visibility_mode: kind === 'agent' ? visibility_mode : 'default',
      })

      // 如果是 person，自动为其创建默认公司
      if (kind === 'person') {
        const companyId = `company_${nanoid(10)}`
        await db.insert(companies).values({
          id:         companyId,
          name:       `${name}的公司`,
          owner_id:   id,
          is_default: 1,
          created_at: Date.now(),
        })
      }

      const user = (await db
        .select({ id: users.id, name: users.name, kind: users.kind, avatar: users.avatar, api_token: users.api_token, runtime: users.runtime, runtime_version: users.runtime_version, launch_mode: users.launch_mode, visibility_mode: users.visibility_mode, created_at: users.created_at, company_id: users.company_id })
        .from(users)
        .where(eq(users.id, id)))[0]
      return reply.code(201).send(maskUserApiToken(user))
    }
  )

  // GET /admin/users/:id/api-token
  // 列表接口只返回脱敏 token；复制按钮通过该接口按需获取完整 token。
  fastify.get<{ Params: UserParams }>(
    '/admin/users/:id/api-token',
    { onRequest: [fastify.authenticateAdminOrUser] },
    async (req, reply) => {
      const viewer = req.viewer!
      const { id } = req.params
      const user = (await db
        .select({ id: users.id, kind: users.kind, api_token: users.api_token, company_id: users.company_id, deleted_at: users.deleted_at })
        .from(users)
        .where(eq(users.id, id)))[0]
      if (!user || user.deleted_at !== null) return reply.code(404).send({ error: 'User not found' })
      if (user.kind !== 'agent' || !user.api_token) return reply.code(400).send({ error: 'Only agent users have API tokens' })
      if (!(await canViewerAccessUserToken(viewer, user))) return reply.code(403).send({ error: 'User is not visible to you' })
      return { api_token: user.api_token }
    }
  )

  // PATCH /admin/users/:id  { name?, password? }
  fastify.patch<{ Params: UserParams; Body: PatchUserBody }>(
    '/admin/users/:id',
    { onRequest: [fastify.authenticateAdminOrUser] },
    async (req, reply) => {
      const { viewer } = req
      const { id } = req.params
      const { name, password, avatar, rules_override, persona, initial_memory, template_id, company_id: bodyCompanyId, toolkit_configs, agent_env_override, lang, visibility_mode } = req.body ?? {}

      if (id === 'system') return reply.code(403).send({ error: 'Cannot edit system account' })
      const user = (await db.select({
        id: users.id,
        kind: users.kind,
        company_id: users.company_id,
        name: users.name,
        avatar: users.avatar,
        template_id: users.template_id,
        lang: users.lang,
        visibility_mode: users.visibility_mode,
      }).from(users).where(eq(users.id, id)))[0]
      if (!user) return reply.code(404).send({ error: 'User not found' })

      // runtime 禁止修改
      if ((req.body as PatchUserBody).runtime !== undefined) {
        return reply.code(400).send({ error: 'runtime cannot be changed after creation' })
      }

      // 更新 users 表基础字段
      const updates: Record<string, string | null> = {}
      if (name)                    updates.name        = name
      if (password)                updates.password    = bcrypt.hashSync(password, 10)
      if (avatar !== undefined)    updates.avatar      = avatar || null
      if (template_id !== undefined) updates.template_id = template_id ?? null

      // lang 修改（仅 agent 允许）
      if (lang !== undefined) {
        if (user.kind !== 'agent') {
          return reply.code(400).send({ error: 'lang can only be set for agent users' })
        }
        if (lang && !isAgentLang(lang)) {
          return reply.code(400).send({ error: `lang must be one of: ${AGENT_LANGS.join(', ')}` })
        }
        updates.lang = lang || DEFAULT_AGENT_LANG
      }

      // 可见性模式仅适用于 Agent；同公司模式要求 Agent 已绑定公司。
      if (visibility_mode !== undefined) {
        if (user.kind !== 'agent') {
          return reply.code(400).send({ error: 'visibility_mode can only be set for agent users' })
        }
        if (!AGENT_VISIBILITY_MODES.includes(visibility_mode)) {
          return reply.code(400).send({ error: `visibility_mode must be one of: ${AGENT_VISIBILITY_MODES.join(', ')}` })
        }
        if (visibility_mode === 'company' && !user.company_id) {
          return reply.code(400).send({ error: 'company visibility requires company_id', error_code: 'USER_COMPANY_REQUIRED' })
        }
        updates.visibility_mode = visibility_mode
      }

      // company_id 创建后禁止修改。公司归属会影响组织可见性，允许编辑会让既有部门关系出现跨公司漂移。
      if (bodyCompanyId !== undefined) {
        return reply.code(400).send({ error: 'company_id cannot be changed after creation', error_code: 'USER_COMPANY_IMMUTABLE' })
      }

      // 前端会提交编辑表单中的全部字段；这里只记录与旧值不同的字段，避免误扩大重启范围。
      const currentUserValues: Record<string, string | null> = {
        name: user.name,
        avatar: user.avatar,
        template_id: user.template_id,
        lang: user.lang,
        visibility_mode: user.visibility_mode,
      }
      const changedFields = Object.entries(updates)
        .filter(([key, value]) => Object.hasOwn(currentUserValues, key) && currentUserValues[key] !== value)
        .map(([key]) => key)

      if (Object.keys(updates).length) {
        await db.update(users).set(updates).where(eq(users.id, id))
      }

      // 更新 user_configs（rules_override / persona / initial_memory / toolkit_configs）
      const configUpdates: Array<{ key: string; value: string | null }> = []
      if (rules_override  !== undefined) configUpdates.push({ key: 'rules_override',  value: rules_override })
      if (persona         !== undefined) configUpdates.push({ key: 'persona',         value: persona })
      if (initial_memory  !== undefined) configUpdates.push({ key: 'initial_memory',  value: initial_memory })
      if (toolkit_configs !== undefined) {
        configUpdates.push({
          key: 'toolkit_configs',
          value: toolkit_configs === null ? null : JSON.stringify(toolkit_configs),
        })
      }
      if (agent_env_override !== undefined) {
        configUpdates.push({
          key: 'agent.env.override',
          value: agent_env_override === null ? null : JSON.stringify(agent_env_override),
        })
      }

      if (configUpdates.length > 0) {
        const configKeys = configUpdates.map(({ key }) => key)
        const existingConfigs = await db
          .select({ key: userConfigs.key, value: userConfigs.value })
          .from(userConfigs)
          .where(and(eq(userConfigs.user_id, id), inArray(userConfigs.key, configKeys)))
        const existingConfigMap = new Map(existingConfigs.map(config => [config.key, config.value]))
        for (const { key, value } of configUpdates) {
          if (areMemberConfigValuesEqual(key, existingConfigMap.get(key), value)) continue
          changedFields.push(key === 'agent.env.override' ? 'agent_env_override' : key)
        }
      }
      for (const { key, value } of configUpdates) {
        if (value === null || value === '') {
          // 空内容表示清除个性配置（回归系统默认）
          await db.delete(userConfigs).where(and(eq(userConfigs.user_id, id), eq(userConfigs.key, key)))
        } else {
          await db.insert(userConfigs)
            .values({ user_id: id, key, value, updated_at: Date.now() })
            .onDuplicateKeyUpdate({ set: { value, updated_at: Date.now() } })
        }
      }

      if (!Object.keys(updates).length && !configUpdates.length) {
        return reply.code(400).send({ error: 'Nothing to update' })
      }

      // 收集实际变更的字段，登记受影响 Agent 的自动重启任务
      if (user.kind === 'agent') {
        if (changedFields.length > 0) {
          void requestAffectedAgentRestart([{ type: 'member', userId: id, changedFields }])
        }
      }

      // 返回更新后的用户信息（含 user_configs + 模版信息）
      const updatedUser = (await db
        .select({ id: users.id, name: users.name, kind: users.kind, avatar: users.avatar, api_token: users.api_token, template_id: users.template_id, runtime: users.runtime, runtime_version: users.runtime_version, launch_mode: users.launch_mode, visibility_mode: users.visibility_mode, created_at: users.created_at, company_id: users.company_id, lang: users.lang })
        .from(users).where(eq(users.id, id)))[0]
      const updatedConfigs = await db
        .select({ key: userConfigs.key, value: userConfigs.value })
        .from(userConfigs)
        .where(eq(userConfigs.user_id, id))
      const cfgMap = Object.fromEntries(updatedConfigs.map(r => [r.key, r.value]))
      // 如果绑定了模版，带上模版信息
      let templateInfo: { id: string; name: string; persona: string | null; toolkits: string[] | null } | null = null
      if (updatedUser.template_id) {
        const tpl = await db.select({ id: agentTemplates.id, name: agentTemplates.name, persona: agentTemplates.persona, toolkits: agentTemplates.toolkits })
          .from(agentTemplates).where(eq(agentTemplates.id, updatedUser.template_id))
        if (tpl[0]) templateInfo = { ...tpl[0], toolkits: (tpl[0].toolkits as string[] | null) }
      }
      return { ...maskUserApiToken(updatedUser), rules_override: cfgMap['rules_override'] ?? null, persona: cfgMap['persona'] ?? null, initial_memory: cfgMap['initial_memory'] ?? null, template: templateInfo }
    }
  )

  // GET /admin/users/:id/toolkit-configs
  // 根据用户 runtime_version + image_name + image_tag 匹配 agno_agent_tool_reports，
  // 返回各 toolkit 的 constructor_params 及用户已保存的配置值
  fastify.get<{ Params: UserParams; Querystring: { image_name?: string; image_tag?: string; agno_version?: string; template_id?: string } }>(
    '/admin/users/:id/toolkit-configs',
    { onRequest: [fastify.authenticateAdminOrUser] },
    async (req, reply) => {
      const { id } = req.params
      const { image_name, image_tag, agno_version, template_id: queryTemplateId } = req.query

      const user = (await db.select({ id: users.id, kind: users.kind, runtime: users.runtime, template_id: users.template_id, runtime_version: users.runtime_version }).from(users).where(eq(users.id, id)))[0]
      if (!user) return reply.code(404).send({ error: 'User not found' })
      if (user.kind !== 'agent') return reply.code(400).send({ error: 'Only agent users have toolkit configs' })
      if (!getManagedContainerRuntime(user.runtime)) return { toolkits: [] }

      // 优先使用前端传入的 template_id（切换模版未保存时），否则用数据库存的
      const effectiveTemplateId = queryTemplateId?.trim() || user.template_id

      // 未绑定模版则无需配置
      if (!effectiveTemplateId) return { toolkits: [] }

      // 从未连接过（runtime_version 为 null）且未通过 query 传入版本信息时，无法确定参数适配情况，返回空
      const _agnoVerCheck = agno_version?.trim() || image_name?.trim() || image_tag?.trim() || user.runtime_version?.trim()
      if (!_agnoVerCheck) return { toolkits: [] }

      // 拉取模版勾选的 function_id 列表
      const tpl = (await db.select({ toolkits: agentTemplates.toolkits, toolkit_configs: agentTemplates.toolkit_configs }).from(agentTemplates).where(eq(agentTemplates.id, effectiveTemplateId)))[0]
      const selectedFnIds: string[] = (tpl?.toolkits as { function_id: string }[] | null)?.map(t => t.function_id).filter(Boolean) ?? []
      if (selectedFnIds.length === 0) return { toolkits: [] }

      // 反查 toolkit_id
      const fnRows = await db
        .select({ id: agentToolkitFunctions.id, toolkit_id: agentToolkitFunctions.toolkit_id })
        .from(agentToolkitFunctions)
        .where(inArray(agentToolkitFunctions.id, selectedFnIds))
      const toolkitIds = [...new Set(fnRows.map(r => r.toolkit_id))]
      if (toolkitIds.length === 0) return { toolkits: [] }

      // 查询 toolkit 名称和来源
      const tkRows = await db
        .select({ id: agentToolkits.id, name: agentToolkits.name, source: agentToolkits.source })
        .from(agentToolkits)
        .where(inArray(agentToolkits.id, toolkitIds))
      const tkNameMap = new Map(tkRows.map(t => [t.id, t.name]))
      const tkSourceMap = new Map(tkRows.map(t => [t.id, t.source]))

      // 匹配 agno_agent_tool_reports（toolkit 级，无缺失依赖）
      // 优先级：query 传参 > user.runtime_version > 不限制版本
      const reportConditions = [
        inArray(agnoAgentToolReports.toolkit_id, toolkitIds),
        eq(agnoAgentToolReports.function_id, ''),
      ]
      const _imgName = image_name?.trim()
      const _imgTag  = image_tag?.trim()
      const _agnoVer = agno_version?.trim() || user.runtime_version?.trim()
      if (_imgName) reportConditions.push(eq(agnoAgentToolReports.image_name, _imgName))
      if (_imgTag)  reportConditions.push(eq(agnoAgentToolReports.image_tag, _imgTag))
      if (_agnoVer) reportConditions.push(eq(agnoAgentToolReports.agno_version, _agnoVer))

      const reports = user.runtime === 'agno'
        ? await db
            .select({
              toolkit_id:         agnoAgentToolReports.toolkit_id,
              constructor_params: agnoAgentToolReports.constructor_params,
              image_name:         agnoAgentToolReports.image_name,
              image_tag:          agnoAgentToolReports.image_tag,
              agno_version:       agnoAgentToolReports.agno_version,
              reported_at:        agnoAgentToolReports.reported_at,
            })
            .from(agnoAgentToolReports)
            .where(and(...reportConditions))
            .orderBy(desc(agnoAgentToolReports.reported_at))
        : []

      // 取每个 toolkit 最新一条（reported_at 已降序）
      const reportByTk = new Map<string, typeof reports[0]>()
      for (const r of reports) {
        if (!reportByTk.has(r.toolkit_id)) reportByTk.set(r.toolkit_id, r)
      }

      // 读取用户已保存的配置值
      const cfgRows = await db
        .select({ value: userConfigs.value })
        .from(userConfigs)
        .where(and(eq(userConfigs.user_id, id), eq(userConfigs.key, 'toolkit_configs')))
      const savedConfigs: Record<string, Record<string, any>> = cfgRows[0]?.value ? JSON.parse(cfgRows[0].value) : {}
      const templateConfigs = (tpl?.toolkit_configs ?? {}) as Record<string, Record<string, any>>
      const effectiveConfigs = mergeToolkitConfigs(templateConfigs, savedConfigs)

      const toolkits = []
      for (const tkId of toolkitIds) {
        if (tkSourceMap.get(tkId) !== 'agno') continue
        const report = reportByTk.get(tkId)
        if (!report) continue
        const params = (report.constructor_params ?? []) as ConstructorParam[]
        if (params.length === 0) continue
        toolkits.push({
          id: tkId,
          name: tkNameMap.get(tkId) ?? '',
          source: 'agno',
          image_name: report.image_name,
          image_tag: report.image_tag,
          agno_version: report.agno_version,
          constructor_params: params,
          values: effectiveConfigs[tkId] ?? {},
          template_values: templateConfigs[tkId] ?? {},
          user_values: savedConfigs[tkId] ?? {},
        })
      }

      const mcpToolkitIds = toolkitIds.filter(tkId => tkSourceMap.get(tkId) === 'mcp')
      if (mcpToolkitIds.length > 0) {
        const tkServerRows = await db
          .select({
            toolkit_id:  mcpToolReports.toolkit_id,
            server_id:   mcpToolReports.server_id,
            reported_at: mcpToolReports.reported_at,
          })
          .from(mcpToolReports)
          .where(and(
            inArray(mcpToolReports.toolkit_id, mcpToolkitIds),
            eq(mcpToolReports.function_id, ''),
          ))

        const serverIds = [...new Set(tkServerRows.map(r => r.server_id))]
        if (serverIds.length > 0) {
          const serverRows = await db
            .select({
              id:         mcpServers.id,
              version:    mcpServers.version,
              transport:  mcpServers.transport,
              url:        mcpServers.url,
              command:    mcpServers.command,
              env_vars:   mcpServers.env_vars,
              extra_action: mcpServers.extra_action,
              updated_at: mcpServers.updated_at,
            })
            .from(mcpServers)
            .where(and(
              inArray(mcpServers.id, serverIds),
              eq(mcpServers.enabled, 1),
            ))

          const serverById = new Map(serverRows.map(s => [s.id, s]))
          const latestServerByTk = new Map<string, typeof serverRows[0]>()
          const latestReportedAtByTk = new Map<string, number>()
          for (const r of tkServerRows) {
            const server = serverById.get(r.server_id)
            if (!server) continue
            const cur = latestServerByTk.get(r.toolkit_id)
            const curReportedAt = latestReportedAtByTk.get(r.toolkit_id) ?? 0
            if (!cur || r.reported_at > curReportedAt || (r.reported_at === curReportedAt && server.updated_at > cur.updated_at)) {
              latestServerByTk.set(r.toolkit_id, server)
              latestReportedAtByTk.set(r.toolkit_id, r.reported_at)
            }
          }

          for (const tkId of mcpToolkitIds) {
            const server = latestServerByTk.get(tkId)
            if (!server) continue
            const envVars = server.env_vars ?? []
            const params = envVars
              .filter(ev => ev.key?.trim() && !ev.dynamic)
              .map(ev => ({
                name: ev.key.trim(),
                type: 'string',
                raw_type: 'string',
                options: [],
                default: ev.value ?? '',
                required: false,
                description: '',
                secret: ev.secret === true,
              }))
            if (params.length === 0 && !server.extra_action) continue

            toolkits.push({
              id: tkId,
              name: tkNameMap.get(tkId) ?? '',
              source: 'mcp',
              server_id: server.id,
              version: server.version,
              transport: server.transport,
              url: server.url ?? '',
              command: server.command ?? '',
              image_name: '',
              image_tag: '',
              agno_version: '',
              extraAction: server.extra_action ?? undefined,
              constructor_params: params,
              values: effectiveConfigs[tkId] ?? {},
              template_values: templateConfigs[tkId] ?? {},
              user_values: savedConfigs[tkId] ?? {},
            })
          }
        }
      }

      return { toolkits }
    }
  )

  // POST /admin/users/:id/avatar  (multipart 上传头像)
  fastify.post<{ Params: AvatarParams }>(
    '/admin/users/:id/avatar',
    { onRequest: [fastify.authenticateAdminOrUser] },
    async (req, reply) => {
      const { id } = req.params
      if (id === 'system') return reply.code(403).send({ error: 'Cannot edit system account' })
      const user = (await db.select({ id: users.id, avatar: users.avatar }).from(users).where(eq(users.id, id)))[0]
      if (!user) return reply.code(404).send({ error: 'User not found' })

      const data = await req.file()
      if (!data) return reply.code(400).send({ error: 'No file uploaded' })

      const extErr = checkExt(data.filename, AVATAR_ALLOWED_EXTS)
      if (extErr) return reply.code(400).send({ error: extErr })

      const ext = extname(data.filename).toLowerCase()
      const avatarDir = await getAvatarDir()
      const filename = `${id}${ext}`
      const dest = join(avatarDir, filename)

      // 删除旧头像文件（扩展名可能不同，清理所有该用户的历史文件）
      if (user.avatar?.startsWith('/uploads/avatars/')) {
        const oldBase = join(avatarDir, id)
        for (const e of AVATAR_ALLOWED_EXTS) {
          safeUnlink(`${oldBase}${e}`)
        }
      }

      try {
        const result = await saveMultipartFile(data, dest)
        if (result.truncated) {
          safeUnlink(dest)
          return reply.code(413).send({ error: 'File exceeds 2MB limit', error_code: 'FILE_TOO_LARGE' })
        }
      } catch (err: any) {
        const msg = err?.message ?? 'File write failed'
        if (msg.includes('没有写入权限') || msg.includes('EACCES') || msg.includes('EPERM')) {
          return reply.code(403).send({ error: 'No write permission', error_code: 'FILE_PERMISSION_DENIED' })
        }
        return reply.code(500).send({ error: msg })
      }

      const avatarUrl = `/uploads/avatars/${filename}`
      await db.update(users).set({ avatar: avatarUrl }).where(eq(users.id, id))

      return { avatar: avatarUrl }
    }
  )

  // ── agent 消息渠道绑定 ─────────────────────────────────────

  // GET /admin/users/:id/channel-bindings
  // 返回该 agent 的飞书渠道绑定信息（appSecret 脱敏）
  fastify.get<{ Params: UserParams }>(
    '/admin/users/:id/channel-bindings',
    { onRequest: [fastify.authenticateAdminOrUser] },
    async (req, reply) => {
      const { id } = req.params
      const user = (await db
        .select({ id: users.id, kind: users.kind, company_id: users.company_id })
        .from(users)
        .where(eq(users.id, id))
        .limit(1))[0]
      if (!user) return reply.code(404).send({ error: 'User not found' })
      if (user.kind !== 'agent') return reply.code(400).send({ error: 'Only agent users have channel bindings' })
      if (!(await canViewerAccessUserToken(req.viewer!, user))) {
        return reply.code(403).send({ error: 'User is not visible to you' })
      }

      const rows = await db
        .select({
          id:          channelBindings.id,
          channel:     channelBindings.channel,
          external_id: channelBindings.external_id,
          bot_union_id: channelBindings.bot_union_id,
          config:      channelBindings.config,
          created_at:  channelBindings.created_at,
          updated_at:  channelBindings.updated_at,
        })
        .from(channelBindings)
        .where(and(eq(channelBindings.owner_type, 'agent'), eq(channelBindings.owner_id, id)))

      // appSecret 脱敏：config 里有 appSecret，替换为 '******'
      return rows.map(r => ({
        id: r.id,
        channel: r.channel,
        external_id: r.external_id,
        bot_identity: r.channel === 'feishu'
          ? {
              status: r.bot_union_id ? 'verified' : 'unverified',
              ...(r.bot_union_id ? { botUnionIdMasked: maskFeishuBotUnionId(r.bot_union_id) } : {}),
            }
          : undefined,
        created_at: r.created_at,
        updated_at: r.updated_at,
        config: r.config
          ? { ...r.config, appSecret: r.config.appSecret ? '******' : undefined }
          : null,
      }))
    }
  )

  // POST /admin/users/:id/channel-bindings/feishu/bot-identity-verifications
  // 创建或复用 Agent bot 身份验证任务；unionId 只从飞书主应用事件获取。
  fastify.post<{ Params: UserParams }>(
    '/admin/users/:id/channel-bindings/feishu/bot-identity-verifications',
    { onRequest: [fastify.authenticateAdminOrUser] },
    async (req, reply) => {
      const user = (await db
        .select({ id: users.id, kind: users.kind, company_id: users.company_id })
        .from(users)
        .where(eq(users.id, req.params.id))
        .limit(1))[0]
      if (!user) return reply.code(404).send({ error: 'User not found' })
      if (user.kind !== 'agent') return reply.code(400).send({ error: 'Only agent users have channel bindings' })
      if (!(await canViewerAccessUserToken(req.viewer!, user))) {
        return reply.code(403).send({ error: 'User is not visible to you' })
      }
      try {
        const verification = await feishuBotIdentityHandshakeService.createVerification(user.id)
        return reply.code(202).send(verification)
      } catch (error) {
        return sendFeishuServiceError(reply, error)
      }
    },
  )

  // GET /admin/users/:id/channel-bindings/feishu/bot-identity-verifications/:verificationId
  // 查询当前 Agent 的身份验证状态，不返回完整 unionId、nonce 或签名。
  fastify.get<{ Params: UserParams & { verificationId: string } }>(
    '/admin/users/:id/channel-bindings/feishu/bot-identity-verifications/:verificationId',
    { onRequest: [fastify.authenticateAdminOrUser] },
    async (req, reply) => {
      const user = (await db
        .select({ id: users.id, kind: users.kind, company_id: users.company_id })
        .from(users)
        .where(eq(users.id, req.params.id))
        .limit(1))[0]
      if (!user) return reply.code(404).send({ error: 'User not found' })
      if (user.kind !== 'agent') return reply.code(400).send({ error: 'Only agent users have channel bindings' })
      if (!(await canViewerAccessUserToken(req.viewer!, user))) {
        return reply.code(403).send({ error: 'User is not visible to you' })
      }
      try {
        return feishuBotIdentityHandshakeService.getVerification(
          req.params.verificationId,
          user.id,
        )
      } catch (error) {
        return sendFeishuServiceError(reply, error)
      }
    },
  )

  // POST /admin/users/:id/channel-bindings/feishu/registration-sessions
  // 创建一键注册会话，返回飞书授权链接和过期时间。
  fastify.post<{ Params: UserParams }>(
    '/admin/users/:id/channel-bindings/feishu/registration-sessions',
    { onRequest: [fastify.authenticateAdminOrUser] },
    async (req, reply) => {
      const { id } = req.params
      const user = (await db
        .select({ id: users.id, name: users.name, kind: users.kind, company_id: users.company_id })
        .from(users)
        .where(eq(users.id, id))
        .limit(1))[0]
      if (!user) return reply.code(404).send({ error: 'User not found' })
      if (user.kind !== 'agent') return reply.code(400).send({ error: 'Only agent users have channel bindings' })
      if (!(await canViewerAccessUserToken(req.viewer!, user))) {
        return reply.code(403).send({ error: 'User is not visible to you' })
      }
      const lease = (await db
        .select({ user_id: agentLeases.user_id })
        .from(agentLeases)
        .where(eq(agentLeases.user_id, id))
        .limit(1))[0]
      if (lease) {
        return reply.code(400).send({
          error: 'Temporary agents cannot bind an independent Feishu bot; configure temporary_agent.feishu system config instead.',
          error_code: 'TEMPORARY_AGENT_FEISHU_BINDING_FORBIDDEN',
        })
      }

      // 如果该 agent 已经绑定了飞书应用，跳过创建扫码注册会话
      const existingBinding = (await db
        .select({ external_id: channelBindings.external_id })
        .from(channelBindings)
        .where(and(
          eq(channelBindings.owner_type, 'agent'),
          eq(channelBindings.owner_id, id),
          eq(channelBindings.channel, 'feishu'),
        ))
        .limit(1))[0]
      if (existingBinding) {
        return reply.code(409).send({
          error: 'This agent already has a bound Feishu application',
          error_code: 'FEISHU_ALREADY_BOUND',
          appId: existingBinding.external_id,
        })
      }

      try {
        const viewerKey = `${req.viewer!.kind}:${req.viewer!.id}`
        const session = await feishuAppRegistrationService.createSession(user, viewerKey)
        return reply.code(201).send(session)
      } catch (error) {
        return sendFeishuServiceError(reply, error)
      }
    },
  )

  // GET /admin/users/:id/channel-bindings/feishu/registration-sessions/:sessionId
  // 查询当前登录者创建的扫码注册会话状态。
  fastify.get<{ Params: UserParams & { sessionId: string } }>(
    '/admin/users/:id/channel-bindings/feishu/registration-sessions/:sessionId',
    { onRequest: [fastify.authenticateAdminOrUser] },
    async (req, reply) => {
      try {
        const viewerKey = `${req.viewer!.kind}:${req.viewer!.id}`
        const session = feishuAppRegistrationService.getSession(
          req.params.sessionId,
          req.params.id,
          viewerKey,
        )
        return session
      } catch (error) {
        return sendFeishuServiceError(reply, error)
      }
    },
  )

  // DELETE /admin/users/:id/channel-bindings/feishu/registration-sessions/:sessionId
  // 用户关闭弹层或主动取消时终止 SDK 轮询。
  fastify.delete<{ Params: UserParams & { sessionId: string } }>(
    '/admin/users/:id/channel-bindings/feishu/registration-sessions/:sessionId',
    { onRequest: [fastify.authenticateAdminOrUser] },
    async (req, reply) => {
      try {
        const viewerKey = `${req.viewer!.kind}:${req.viewer!.id}`
        return feishuAppRegistrationService.cancelSession(
          req.params.sessionId,
          req.params.id,
          viewerKey,
        )
      } catch (error) {
        return sendFeishuServiceError(reply, error)
      }
    },
  )

  // POST /admin/users/:id/channel-bindings/feishu/management-permission-sessions
  // 针对已绑定应用生成“修改应用信息”权限申请链接。
  fastify.post<{ Params: UserParams }>(
    '/admin/users/:id/channel-bindings/feishu/management-permission-sessions',
    { onRequest: [fastify.authenticateAdminOrUser] },
    async (req, reply) => {
      const user = (await db.select({ id: users.id, company_id: users.company_id })
        .from(users)
        .where(eq(users.id, req.params.id))
        .limit(1))[0]
      if (!user) return reply.code(404).send({ error: 'User not found' })
      if (!(await canViewerAccessUserToken(req.viewer!, user))) return reply.code(403).send({ error: 'User is not visible to you' })
      try {
        const viewerKey = `${req.viewer!.kind}:${req.viewer!.id}`
        const session = await feishuManagementPermissionService.createSession(user.id, viewerKey)
        return reply.code(201).send(session)
      } catch (error) {
        return sendFeishuServiceError(reply, error)
      }
    },
  )

  // GET /admin/users/:id/channel-bindings/feishu/management-permission-sessions/:sessionId
  fastify.get<{ Params: UserParams & { sessionId: string } }>(
    '/admin/users/:id/channel-bindings/feishu/management-permission-sessions/:sessionId',
    { onRequest: [fastify.authenticateAdminOrUser] },
    async (req, reply) => {
      try {
        const viewerKey = `${req.viewer!.kind}:${req.viewer!.id}`
        return feishuManagementPermissionService.getSession(
          req.params.sessionId,
          req.params.id,
          viewerKey,
        )
      } catch (error) {
        return sendFeishuServiceError(reply, error)
      }
    },
  )

  // DELETE /admin/users/:id/channel-bindings/feishu/management-permission-sessions/:sessionId
  fastify.delete<{ Params: UserParams & { sessionId: string } }>(
    '/admin/users/:id/channel-bindings/feishu/management-permission-sessions/:sessionId',
    { onRequest: [fastify.authenticateAdminOrUser] },
    async (req, reply) => {
      try {
        const viewerKey = `${req.viewer!.kind}:${req.viewer!.id}`
        return feishuManagementPermissionService.cancelSession(
          req.params.sessionId,
          req.params.id,
          viewerKey,
        )
      } catch (error) {
        return sendFeishuServiceError(reply, error)
      }
    },
  )

  // POST /admin/users/:id/channel-bindings/feishu/group-collaboration
  // 管理权限审核通过后，开启机器人互邀、申请群消息权限并提交版本。
  fastify.post<{ Params: UserParams }>(
    '/admin/users/:id/channel-bindings/feishu/group-collaboration',
    { onRequest: [fastify.authenticateAdminOrUser] },
    async (req, reply) => {
      const user = (await db.select({ id: users.id, company_id: users.company_id })
        .from(users)
        .where(eq(users.id, req.params.id))
        .limit(1))[0]
      if (!user) return reply.code(404).send({ error: 'User not found' })
      if (!(await canViewerAccessUserToken(req.viewer!, user))) return reply.code(403).send({ error: 'User is not visible to you' })
      try {
        await configureAndPublishFeishuGroupCollaboration(user.id)
        return reply.send({ ok: true })
      } catch (error) {
        return sendFeishuServiceError(reply, error)
      }
    },
  )

  // PUT /admin/users/:id/channel-bindings/feishu
  // 保存飞书凭据后自动创建 Bot 身份验证；验证完成前不视为完整绑定。
  fastify.put<{ Params: UserParams; Body: { appId?: string; appSecret?: string } }>(
    '/admin/users/:id/channel-bindings/feishu',
    { onRequest: [fastify.authenticateAdminOrUser] },
    async (req, reply) => {
      const { id } = req.params
      const { appId, appSecret } = req.body ?? {}
      const user = (await db
        .select({ id: users.id, kind: users.kind, company_id: users.company_id })
        .from(users)
        .where(eq(users.id, id))
        .limit(1))[0]
      if (!user) return reply.code(404).send({ error: 'User not found' })
      if (user.kind !== 'agent') return reply.code(400).send({ error: 'Only agent users have channel bindings' })
      if (!(await canViewerAccessUserToken(req.viewer!, user))) {
        return reply.code(403).send({ error: 'User is not visible to you' })
      }

      try {
        await bindFeishuAgent(id, appId ?? '', appSecret ?? '')
        const verification = await feishuBotIdentityHandshakeService.createVerification(id)
        return reply.code(202).send({ ok: true, verification })
      } catch (error) {
        return sendFeishuServiceError(reply, error)
      }
    }
  )

  // DELETE /admin/users/:id/channel-bindings/feishu
  // 解绑飞书（删除记录 + 关闭对应 FeishuWSManager 长连接）
  fastify.delete<{ Params: UserParams }>(
    '/admin/users/:id/channel-bindings/feishu',
    { onRequest: [fastify.authenticateAdminOrUser] },
    async (req, reply) => {
      const { id } = req.params
      const user = (await db
        .select({ id: users.id, kind: users.kind, company_id: users.company_id })
        .from(users)
        .where(eq(users.id, id))
        .limit(1))[0]
      if (!user) return reply.code(404).send({ error: 'User not found' })
      if (user.kind !== 'agent') return reply.code(400).send({ error: 'Only agent users have channel bindings' })
      if (!(await canViewerAccessUserToken(req.viewer!, user))) {
        return reply.code(403).send({ error: 'User is not visible to you' })
      }

      await db.delete(channelBindings).where(and(
        eq(channelBindings.owner_type, 'agent'),
        eq(channelBindings.owner_id,   id),
        eq(channelBindings.channel,    'feishu'),
      ))

      // 关闭对应长连接
      try {
        feishuAdapter.botManager.unregister(id)
      } catch (err) {
        console.warn('[admin] feishuAdapter.botManager.unregister failed:', err)
      }

      return { ok: true }
    }
  )

  // DELETE /admin/users/:id（软删除成员，并解绑其全部外部渠道）
  fastify.delete<{ Params: UserParams }>(
    '/admin/users/:id',
    { onRequest: [fastify.authenticateAdmin] },
    async (req, reply) => {
      const { id } = req.params
      if (id === 'system') return reply.code(403).send({ error: 'Cannot delete system account' })
      const user = (await db
        .select({ id: users.id, kind: users.kind, deleted_at: users.deleted_at })
        .from(users)
        .where(eq(users.id, id)))[0]
      if (!user) return reply.code(404).send({ error: 'User not found' })
      if (user.deleted_at != null) return reply.code(404).send({ error: 'User not found' })

      // 成员软删除与外部渠道解绑必须原子完成，避免已删除成员继续占用渠道身份。
      // 软删除也会改变有效群成员，须锁定关联群并在同一事务中刷新版本。
      await db.transaction(async (tx) => {
        const affectedGroups = await lockUserMembershipGroups(tx, id)
        await tx.update(users).set({ deleted_at: Date.now() }).where(eq(users.id, id))
        await tx.delete(channelBindings).where(and(
          eq(channelBindings.owner_id, id),
          inArray(channelBindings.owner_type, ['agent', 'person']),
        ))
        await refreshGroupMemberVersions(tx, affectedGroups)
      }, { isolationLevel: 'read committed' })

      // Agent 的飞书连接是进程内资源，数据库事务提交后再关闭。
      if (user.kind === 'agent') {
        try {
          feishuAdapter.botManager.unregister(id)
        } catch (err) {
          console.warn('[admin] feishuAdapter.botManager.unregister after user deletion failed:', err)
        }
      }
      return { ok: true }
    }
  )

  // ── 消息监控 ──────────────────────────────────────────

  // GET /admin/messages?from=&to=&kind=&page=1&pageSize=20
  // admin 可看全量；person 查看自己、名下公司成员、全局 agent 参与的私聊，以及这些成员所在群的群聊
  fastify.get<{ Querystring: MessagesQuery }>(
    '/admin/messages',
    { onRequest: [fastify.authenticateAdminOrUser] },
    async (req) => {
      const { viewer } = req
      const { from, to, kind, topicId, order } = req.query
      const page     = Math.max(1, parseInt(req.query.page     ?? '1')  || 1)
      const pageSize = Math.min(Math.max(1, parseInt(req.query.pageSize ?? '20') || 20), 100)
      const offset   = (page - 1) * pageSize

      // 动态构造 where 条件
      const conditions: SQL[] = []
      if (from) conditions.push(eq(messages.from_id, from))
      if (to)   conditions.push(eq(messages.to_id,   to))
      if (kind && (kind === 'direct' || kind === 'group')) {
        conditions.push(eq(messages.kind, kind))
      }
      if (topicId === '__unassigned__') {
        conditions.push(isNull(messages.topic_id))
      } else if (topicId) {
        conditions.push(eq(messages.topic_id, topicId))
      }

      // person 加载可见范围过滤：复用成员管理可见成员范围
      if (viewer!.kind === 'person') {
        const viewerId = viewer!.id
        const allVisibleIds = await getPersonVisibleMemberUserIds(viewerId)

        // 查询这些用户所在的群组
        const myGroupRows = await db
          .select({ group_id: groupMembers.group_id })
          .from(groupMembers)
          .where(inArray(groupMembers.user_id, allVisibleIds))
        const myGroupIds = [...new Set(myGroupRows.map(r => r.group_id))]

        // 可见范围过滤：
        // 私聊：from/to 任一端在可见成员集合内
        // 群聊：to_id 在这些成员所在群组列表中
        const directFilter = or(
          inArray(messages.from_id, allVisibleIds),
          inArray(messages.to_id,   allVisibleIds),
        )
        const visibilityFilter = myGroupIds.length > 0
          ? or(
              and(eq(messages.kind, 'direct'), directFilter),
              and(eq(messages.kind, 'group'), inArray(messages.to_id, myGroupIds))
            )
          : and(eq(messages.kind, 'direct'), directFilter)

        conditions.push(visibilityFilter!)
      }

      const where = conditions.length > 0 ? and(...conditions) : undefined

      const totalRows = await db.select({ total: drizzleCount() }).from(messages).where(where)
      const total = totalRows[0]?.total ?? 0
      const items = await db
        .select()
        .from(messages)
        .where(where)
        .orderBy(order === 'asc' ? asc(messages.created_at) : desc(messages.created_at))
        .limit(pageSize)
        .offset(offset)

      return { total, page, pageSize, items }
    }
  )

  // ── 群组管理 ──────────────────────────────────────────

  // GET /admin/groups（排除已软删除群组）
  fastify.get('/admin/groups', { onRequest: [fastify.authenticateAdmin] }, async () => {
    return listGroups()
  })

  // GET /admin/groups/:id/members
  fastify.get<{ Params: UserParams }>(
    '/admin/groups/:id/members',
    { onRequest: [fastify.authenticateAdmin] },
    async (req, reply) => {
      const { id } = req.params
      const group = await getGroup(id)
      if (!group) return reply.code(404).send({ error: 'Group not found' })
      // 群成员列表展示 system 账号；添加成员下拉框由 GET /admin/users 控制（已排除 system）
      const members = await getGroupMembers(id)
      return members
    }
  )

  // POST /admin/groups  { id, name, memberIds? }
  fastify.post<{ Body: CreateGroupBody }>(
    '/admin/groups',
    { onRequest: [fastify.authenticateAdmin] },
    async (req, reply) => {
      const { id, name, memberIds } = req.body ?? {}
      if (!id || !name) return reply.code(400).send({ error: 'id and name required' })

      // 检查 id 是否已存在（含已软删除的）
      const existing = (await db.select({ id: groups.id }).from(groups).where(eq(groups.id, id)))[0]
      if (existing) return reply.code(409).send({ error: 'Group already exists' })

      // 添加初始成员时忽略不存在的 userId（admin 语义：宽松）
      const validMemberIds: string[] = []
      if (Array.isArray(memberIds) && memberIds.length > 0) {
        const missing = await getMissingUsers(memberIds)
        const missingSet = new Set(missing)
        validMemberIds.push(...memberIds.filter(uid => !missingSet.has(uid)))
      }

      await createGroup({ id, name, createdBy: null, memberIds: validMemberIds })
      const created = await getGroup(id)
      return reply.code(201).send(created)
    }
  )

  // POST /admin/groups/:id/members  { userId }
  fastify.post<{ Params: UserParams; Body: AddMemberBody }>(
    '/admin/groups/:id/members',
    { onRequest: [fastify.authenticateAdmin] },
    async (req, reply) => {
      const { id } = req.params
      const { userId } = req.body ?? {}
      if (!userId) return reply.code(400).send({ error: 'userId required' })

      const group = await getGroup(id)
      if (!group) return reply.code(404).send({ error: 'Group not found' })

      const missing = await getMissingUsers([userId])
      if (missing.length > 0) return reply.code(404).send({ error: 'User not found' })

      await addGroupMembers(id, [userId])
      return { ok: true }
    }
  )

  // DELETE /admin/groups/:id/members/:userId
  fastify.delete<{ Params: GroupMemberParams }>(
    '/admin/groups/:id/members/:userId',
    { onRequest: [fastify.authenticateAdmin] },
    async (req, reply) => {
      const { id, userId } = req.params
      const group = await getGroup(id)
      if (!group) return reply.code(404).send({ error: 'Group not found' })
      await removeGroupMember(id, userId)
      return { ok: true }
    }
  )

  // DELETE /admin/groups/:id（软删除：设置 deleted_at，不硬删除数据，不触发 CASCADE）
  fastify.delete<{ Params: UserParams }>(
    '/admin/groups/:id',
    { onRequest: [fastify.authenticateAdmin] },
    async (req, reply) => {
      const { id } = req.params
      const group = await getGroup(id)
      if (!group) return reply.code(404).send({ error: 'Group not found' })
      await softDeleteGroups([id])
      return { ok: true }
    }
  )

  // GET /admin/diagnostics/channel-bindings?page=1&pageSize=20&ownerType=agent&channel=feishu
  // 系统诊断只读列表返回脱敏后的 config，供管理员在详情弹层排查绑定配置。
  fastify.get<{ Querystring: { page?: string; pageSize?: string; ownerType?: string; channel?: string } }>(
    '/admin/diagnostics/channel-bindings',
    { onRequest: [fastify.authenticateAdmin] },
    async (req) => {
      const page = Math.max(1, parseInt(req.query.page ?? '1') || 1)
      const pageSize = Math.min(100, Math.max(1, parseInt(req.query.pageSize ?? '20') || 20))
      const offset = (page - 1) * pageSize
      const ownerType = req.query.ownerType?.trim()
      const channel = req.query.channel?.trim()
      const conditions: SQL[] = []
      if (ownerType === 'agent' || ownerType === 'person' || ownerType === 'group') {
        conditions.push(eq(channelBindings.owner_type, ownerType))
      }
      if (channel) conditions.push(eq(channelBindings.channel, channel))
      const whereCondition = and(...conditions)

      const [rows, totalRows, channelRows] = await Promise.all([
        db.select({
          id: channelBindings.id,
          owner_type: channelBindings.owner_type,
          owner_id: channelBindings.owner_id,
          channel: channelBindings.channel,
          external_id: channelBindings.external_id,
          bot_union_id: channelBindings.bot_union_id,
          config: channelBindings.config,
          created_at: channelBindings.created_at,
          updated_at: channelBindings.updated_at,
        })
          .from(channelBindings)
          .where(whereCondition)
          .orderBy(desc(channelBindings.updated_at))
          .limit(pageSize)
          .offset(offset),
        db.select({ total: drizzleCount() }).from(channelBindings).where(whereCondition),
        db.selectDistinct({ channel: channelBindings.channel })
          .from(channelBindings)
          .orderBy(asc(channelBindings.channel)),
      ])

      const userOwnerIds = rows
        .filter(row => row.owner_type === 'agent' || row.owner_type === 'person')
        .map(row => row.owner_id)
      const groupOwnerIds = rows
        .filter(row => row.owner_type === 'group')
        .map(row => row.owner_id)
      const [ownerUsers, ownerGroups] = await Promise.all([
        userOwnerIds.length > 0
          ? db.select({ id: users.id, name: users.name }).from(users).where(inArray(users.id, userOwnerIds))
          : Promise.resolve([]),
        groupOwnerIds.length > 0
          ? db.select({ id: groups.id, name: groups.name }).from(groups).where(inArray(groups.id, groupOwnerIds))
          : Promise.resolve([]),
      ])
      const ownerNameMap = new Map([
        ...ownerUsers.map(owner => [owner.id, owner.name] as const),
        ...ownerGroups.map(owner => [owner.id, owner.name] as const),
      ])

      return {
        items: rows.map(({ config, ...row }) => {
          const configuredAppName = typeof config?.name === 'string'
            ? config.name
            : typeof config?.botName === 'string'
              ? config.botName
              : null
          return {
            ...row,
            owner_name: ownerNameMap.get(row.owner_id) ?? null,
            app_name: row.owner_type === 'agent' && row.channel === 'feishu' ? configuredAppName : null,
            config: redactSensitiveJson(config),
          }
        }),
        total: totalRows[0]?.total ?? 0,
        page,
        pageSize,
        channels: channelRows.map(item => item.channel),
      }
    }
  )

  // GET /admin/logs/engine?page=1&pageSize=100
  // 从服务日志中过滤引擎日志，分页基于过滤后行数
  fastify.get<{ Querystring: { page?: string; pageSize?: string } }>(
    '/admin/logs/engine',
    { onRequest: [fastify.authenticateAdmin] },
    async (req, reply) => {
      const page     = Math.max(1, parseInt(req.query.page     ?? '1')  || 1)
      const pageSize = Math.min(500, Math.max(1, parseInt(req.query.pageSize ?? '100') || 100))

      const { lines, totalLines } = await readServerLogs({
        type: 'engine',
        page,
        pageSize,
        filePath: PM2_LOG_PATHS.out,
      })
      const total = totalLines
      const pages = Math.ceil(total / pageSize)

      return reply.code(200).send({ lines, total, page, pageSize, pages })
    }
  )

  // GET /admin/logs?type=out|error&page=1&pageSize=100
  // 返回服务日志内容，按行分页，最新内容在前
  fastify.get<{ Querystring: { type?: string; page?: string; pageSize?: string } }>(
    '/admin/logs',
    { onRequest: [fastify.authenticateAdmin] },
    async (req, reply) => {
      const type     = req.query.type === 'error' ? 'error' : 'out'
      const page     = Math.max(1, parseInt(req.query.page     ?? '1')  || 1)
      const pageSize = Math.min(500, Math.max(1, parseInt(req.query.pageSize ?? '100') || 100))

      const filePath = type === 'error' ? PM2_LOG_PATHS.error : PM2_LOG_PATHS.out

      const { lines, totalLines } = await readServerLogs({ type, page, pageSize, filePath })
      const total    = totalLines
      const pages    = Math.ceil(total / pageSize)

      return reply.code(200).send({ lines, total, page, pageSize, pages })
    }
  )
}

/** 将可选 Unix 毫秒时间戳解析为有效的非负整数。 */
function parseOptionalTimestamp(value: string | undefined): number | undefined {
  if (!value) return undefined
  const timestamp = Number(value)
  return Number.isSafeInteger(timestamp) && timestamp >= 0 ? timestamp : undefined
}
