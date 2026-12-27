/**
 * MCP Agent 管理能力共享服务。
 *
 * 该模块是 REST Admin Route 和 MCP Tool 之间的业务层边界，负责：
 * - 查询成员、工具市场、技能市场和 Agent 模板；
 * - 校验模板依赖并执行模板创建、更新；
 * - 查询 Agent Runtime、Sabio 和 Workflow 日志；
 * - 在返回结果前移除 Secret、环境变量值和其他内部字段。
 *
 * MCP Handler 只负责协议适配和身份检查，不在 Handler 中重复这些业务规则。
 */
import { and, asc, count as drizzleCount, eq, inArray, isNotNull, isNull, like, ne, or } from 'drizzle-orm'
import { nanoid } from 'nanoid'
import { getManagedContainerRuntime, type AgentRuntime } from '../config/agent.js'
import type { Db } from '../db/index.js'
import {
  agentSkills,
  agentLeases,
  agentTemplates,
  agentToolkitFunctions,
  agentToolkits,
  agnoAgentToolReports,
  mcpServers,
  mcpToolReports,
  users,
} from '../db/schema.js'
import { getContainerService } from '../container/ContainerService.js'
import { PM2_LOG_PATHS, readServerLogs, type ServerLogType } from '../utils/serverLogs.js'
/** Agent 管理 MCP 服务依赖。 */
export interface AgentAdminMcpServiceDependencies {
  database: Db
  wfeConfigService: Pick<import('./wfeConfigService.js').WfeConfigService, 'getWfeUrl'>
}

/** MCP 管理工具使用的稳定业务错误。 */
export class AgentAdminMcpError extends Error {
  /** 使用稳定错误码向 MCP 客户端返回可判断的失败原因。 */
  constructor(public readonly code: string, message = code) {
    super(message)
  }
}

/** 工具市场查询参数。 */
export interface ToolMarketQueryInput {
  toolkitId?: string
  query?: string
  source?: string
  enabledOnly?: boolean
  runtime?: string
  imageName?: string
  imageTag?: string
  agnoVersion?: string
  page?: number
  pageSize?: number
}

/** 页面工具市场查询参数。页面默认展示启用和禁用的 Toolkit。 */
export interface AdminToolMarketQueryInput {
  q?: string
  source?: string
  image_name?: string
  image_tag?: string
  agno_version?: string
  show_disabled?: string
}

/** 技能市场查询参数。 */
export interface SkillMarketQueryInput {
  skillId?: string
  query?: string
  enabledOnly?: boolean
  source?: string
  page?: number
  pageSize?: number
}

/** 模板查询参数。 */
export interface AgentTemplateQueryInput {
  callerAgentId: string
  templateId?: string
  query?: string
  mineOnly?: boolean
  page?: number
  pageSize?: number
}

/** 成员查询参数。仅查询未删除成员，不返回认证凭据等敏感字段。 */
export interface MemberQueryInput {
  memberId?: string
  memberType?: 'agent' | 'person' | 'system'
  keyword?: string
  companyId?: string
  runtime?: AgentRuntime
  launchMode?: 'container' | 'native'
  membership?: 'regular' | 'temporary'
  page?: number
  pageSize?: number
}

/** 日志查询的通用参数。 */
export interface LogQueryInput {
  stream?: string
  page?: number
  pageSize?: number
  contains?: string
}

/** 模板 Toolkit 配置值。 */
type ToolkitConfigs = Record<string, Record<string, unknown>>

export function createAgentAdminMcpService(dependencies: AgentAdminMcpServiceDependencies) {
  const db = dependencies.database
  /** 规范化分页参数，并限制单次返回规模。 */
  function normalizePage(page = 1, pageSize = 20, maxPageSize = 100) {
    const normalizedPage = Math.max(1, Math.trunc(page || 1))
    const defaultPageSize = maxPageSize === 500 ? 100 : 20
    const normalizedPageSize = Math.trunc(pageSize || defaultPageSize)

    return {
      page: normalizedPage,
      pageSize: Math.min(maxPageSize, Math.max(1, normalizedPageSize)),
    }
  }

  // queryToolMarket 依赖 loadToolkitDetails 的跨表聚合结果做版本/关键字过滤与排序，
  // 因此这里仍按内存切片；其余查询已改为 SQL 侧 LIMIT/OFFSET，见 paginateQuery。
  /** 将已过滤的数据切成 MCP 约定的分页响应。 */
  function paginate<T>(items: T[], page: number, pageSize: number) {
    const start = (page - 1) * pageSize

    return {
      items: items.slice(start, start + pageSize),
      total: items.length,
      page,
      pageSize,
    }
  }

  /**
   * SQL 侧分页：并发发出「取当前页」和「取总数」两条查询，装配为 MCP 约定的分页响应。
   * fetchPage 应携带 limit/offset；fetchTotal 应返回与 fetchPage 相同 WHERE 条件下的记录数。
   */
  async function paginateQuery<T>(opts: {
    page: number
    pageSize: number
    fetchPage: (limit: number, offset: number) => Promise<T[]>
    fetchTotal: () => Promise<number>
  }) {
    const [items, total] = await Promise.all([
      opts.fetchPage(opts.pageSize, (opts.page - 1) * opts.pageSize),
      opts.fetchTotal(),
    ])

    return { items, total, page: opts.page, pageSize: opts.pageSize }
  }

  /** 转义 SQL LIKE 通配符，避免用户输入中的 % _ \ 触发意外匹配。 */
  function escapeLike(keyword: string) {
    return keyword.replace(/[\\%_]/g, char => `\\${char}`)
  }

  /** 查询成员公开信息，支持按 ID、类型和名称关键字组合过滤。 */
  async function queryMembers(input: MemberQueryInput) {
    const conditions = [isNull(users.deleted_at)]
    const memberId = input.memberId?.trim()
    const companyId = input.companyId?.trim()
    const keyword = input.keyword?.trim()

    if (memberId) conditions.push(eq(users.id, memberId))
    if (input.memberType) conditions.push(eq(users.kind, input.memberType))
    if (companyId) conditions.push(eq(users.company_id, companyId))
    if (input.runtime) conditions.push(eq(users.runtime, input.runtime))
    if (input.launchMode) {
      conditions.push(eq(users.kind, 'agent'), eq(users.launch_mode, input.launchMode))
    }
    if (input.membership === 'temporary') conditions.push(isNotNull(agentLeases.user_id))
    if (input.membership === 'regular') conditions.push(isNull(agentLeases.user_id))
    if (keyword) {
      // MySQL 默认 _ci 校对，无需再 LOWER()；通配符字符先转义避免误匹配。
      const likePattern = `%${escapeLike(keyword)}%`
      conditions.push(or(like(users.id, likePattern), like(users.name, likePattern))!)
    }

    const whereClause = and(...conditions)
    const { page, pageSize } = normalizePage(input.page, input.pageSize)

    return paginateQuery({
      page,
      pageSize,
      fetchPage: async (limit, offset) => {
        const rows = await db
          .select({
            id: users.id,
            name: users.name,
            memberType: users.kind,
            avatar: users.avatar,
            runtime: users.runtime,
            runtimeVersion: users.runtime_version,
            launchMode: users.launch_mode,
            companyId: users.company_id,
            createdAt: users.created_at,
            temporaryLeaseUserId: agentLeases.user_id,
          })
          .from(users)
          .leftJoin(agentLeases, eq(agentLeases.user_id, users.id))
          .where(whereClause)
          .orderBy(asc(users.created_at), asc(users.id))
          .limit(limit)
          .offset(offset)

        return rows.map(({ temporaryLeaseUserId, ...member }) => ({
          ...member,
          isTemporary: temporaryLeaseUserId !== null,
        }))
      },
      fetchTotal: async () => {
        const [row] = await db
          .select({ value: drizzleCount() })
          .from(users)
          .leftJoin(agentLeases, eq(agentLeases.user_id, users.id))
          .where(whereClause)

        return row?.value ?? 0
      },
    })
  }

  /**
   * 查询工具包及其关联数据。
   *
   * 工具包的版本、依赖和 MCP Server 信息来自运行时上报表；
   * 函数列表来自工具包函数表。此处只组装安全的查询模型，不返回 Server 环境变量值。
   */
  async function loadToolkitDetails(toolkitIds?: string[], includeDisabledFunctions = true) {
    const toolkitRows = await db
      .select()
      .from(agentToolkits)
      .where(toolkitIds?.length ? inArray(agentToolkits.id, toolkitIds) : undefined)

    if (toolkitRows.length === 0) return []

    const ids = toolkitRows.map(toolkit => toolkit.id)
    const functionRows = await db
      .select()
      .from(agentToolkitFunctions)
      .where(and(
        inArray(agentToolkitFunctions.toolkit_id, ids),
        ...(includeDisabledFunctions ? [] : [eq(agentToolkitFunctions.enabled, 1)]),
      ))
    const agnoReportRows = await db
      .select()
      .from(agnoAgentToolReports)
      .where(and(
        inArray(agnoAgentToolReports.toolkit_id, ids),
        eq(agnoAgentToolReports.function_id, ''),
      ))
    const mcpReportRows = await db
      .select({
        toolkitId: mcpToolReports.toolkit_id,
        serverId: mcpToolReports.server_id,
        version: mcpServers.version,
        envVars: mcpServers.env_vars,
        scanState: mcpServers.scan_state,
        reportedAt: mcpToolReports.reported_at,
      })
      .from(mcpToolReports)
      .innerJoin(mcpServers, eq(mcpServers.id, mcpToolReports.server_id))
      .where(and(
        inArray(mcpToolReports.toolkit_id, ids),
        eq(mcpToolReports.function_id, ''),
      ))

    return toolkitRows.map(toolkit => {
      const functions = functionRows
        .filter(fn => fn.toolkit_id === toolkit.id)
        .sort((left, right) => left.name.localeCompare(right.name))
      const reports = agnoReportRows
        .filter(report => report.toolkit_id === toolkit.id)
        .sort((left, right) => right.reported_at - left.reported_at)
      const latestReport = reports[0]
      const mcpReport = mcpReportRows
        .filter(report => report.toolkitId === toolkit.id)
        .sort((left, right) => right.reportedAt - left.reportedAt)[0]
      const missingDeps = [...new Set(reports.flatMap(report => report.missing_deps ?? []))]
      const constructorParams = latestReport?.constructor_params
        ?? (mcpReport?.envVars ?? []).map(param => ({
          name: param.key,
          type: 'string',
          required: false,
          description: '',
          secret: param.secret,
          default: param.secret ? undefined : param.value,
        }))

      return {
        toolkitId: toolkit.id,
        name: toolkit.name,
        description: toolkit.description ?? '',
        source: toolkit.source,
        version: latestReport?.agno_version ?? mcpReport?.version ?? '',
        enabled: toolkit.enabled === 1,
        runtime: latestReport
          ? { name: 'agno', version: latestReport.agno_version }
          : mcpReport
            ? { name: 'mcp', version: mcpReport.version }
            : null,
        missingDeps,
        support: reports.map(report => ({
          imageName: report.image_name,
          imageTag: report.image_tag,
          agnoVersion: report.agno_version,
          missingDeps: report.missing_deps ?? [],
          reportedAt: report.reported_at,
        })),
        mcpServerId: mcpReport?.serverId ?? null,
        mcpScanState: mcpReport?.scanState ?? null,
        constructorParams: constructorParams.map(param => ({
          name: param.name,
          type: param.type,
          required: param.required,
          description: param.description,
          ...((param as { secret?: boolean }).secret
            ? { secret: true }
            : { default: param.default }),
        })),
        functions: functions.map(fn => ({
          functionId: fn.id,
          name: fn.name,
          description: fn.description ?? '',
          enabled: fn.enabled === 1,
        })),
      }
    })
  }

  /** 查询工具市场，支持页面使用的版本过滤条件。 */
  async function queryToolMarket(input: ToolMarketQueryInput) {
    const toolkitRows = await loadToolkitDetails(
      input.toolkitId ? [input.toolkitId] : undefined,
      input.enabledOnly === false,
    )

    if (input.toolkitId && toolkitRows.length === 0) {
      throw new AgentAdminMcpError('TOOLKIT_NOT_FOUND')
    }

    const keyword = input.query?.trim().toLowerCase()
    const filteredRows = toolkitRows
      .filter(toolkit => {
        const functionText = toolkit.functions
          .map(fn => `${fn.name} ${fn.description}`)
          .join(' ')
        const matchesKeyword = !keyword
          || `${toolkit.name} ${toolkit.description} ${functionText}`
            .toLowerCase()
            .includes(keyword)
        const matchesVersion = (!input.imageName
          || toolkit.support.some(item => item.imageName === input.imageName))
          && (!input.imageTag
            || toolkit.support.some(item => item.imageTag === input.imageTag))
          && (!input.agnoVersion
            || toolkit.support.some(item => item.agnoVersion === input.agnoVersion))

        return (input.enabledOnly !== false && toolkit.enabled)
          && (!input.source || toolkit.source === input.source)
          && (!input.runtime || toolkit.runtime?.name === input.runtime)
          && matchesVersion
          && matchesKeyword
      })
      .sort((left, right) => {
        const leftTime = left.support[0]?.reportedAt ?? 0
        const rightTime = right.support[0]?.reportedAt ?? 0

        return rightTime - leftTime || left.name.localeCompare(right.name)
      })

    const { page, pageSize } = normalizePage(input.page, input.pageSize)
    return paginate(filteredRows, page, pageSize)
  }

  /**
   * 查询页面使用的工具市场结果。
   *
   * 页面和 MCP 共用 loadToolkitDetails，因此版本过滤、缺失依赖聚合、
   * MCP Server 扫描状态和关键字匹配规则保持一致；此函数只负责页面字段命名。
   */
  async function queryToolMarketForAdmin(input: AdminToolMarketQueryInput) {
    const showDisabled = input.show_disabled !== 'false' && input.show_disabled !== '0'
    const keyword = input.q?.trim().toLowerCase()
    const toolkitRows = await loadToolkitDetails(undefined, showDisabled)
    const filteredRows = toolkitRows
      .filter(toolkit => {
        const matchesVersion = (!input.image_name
          || toolkit.support.some(item => item.imageName === input.image_name!.trim()))
          && (!input.image_tag
            || toolkit.support.some(item => item.imageTag === input.image_tag!.trim()))
          && (!input.agno_version
            || toolkit.support.some(item => item.agnoVersion === input.agno_version!.trim()))
        const toolkitMatches = !keyword
          || toolkit.name.toLowerCase().includes(keyword)
          || toolkit.description.toLowerCase().includes(keyword)
        const functionMatches = toolkit.functions.filter(fn => !keyword
          || fn.name.toLowerCase().includes(keyword)
          || fn.description.toLowerCase().includes(keyword))

        return (showDisabled || toolkit.enabled)
          && (!input.source || toolkit.source === input.source.trim())
          && matchesVersion
          && (!keyword || toolkitMatches || functionMatches.length > 0)
      })
      .sort((left, right) => {
        const leftTime = left.support[0]?.reportedAt ?? 0
        const rightTime = right.support[0]?.reportedAt ?? 0

        return rightTime - leftTime || left.name.localeCompare(right.name)
      })

    return filteredRows.map(toolkit => {
      const functions = keyword
        && !toolkit.name.toLowerCase().includes(keyword)
        && !toolkit.description.toLowerCase().includes(keyword)
        ? toolkit.functions.filter(fn => fn.name.toLowerCase().includes(keyword)
          || fn.description.toLowerCase().includes(keyword))
        : toolkit.functions
      const scanState = toolkit.mcpScanState

      return {
        id: toolkit.toolkitId,
        name: toolkit.name,
        description: toolkit.description,
        enabled: toolkit.enabled,
        source: toolkit.source,
        server_id: toolkit.mcpServerId,
        scan_status: toolkit.source === 'mcp' && scanState
          ? {
            server_id: toolkit.mcpServerId,
            status: scanState.status ?? 'idle',
            error_message: scanState.error_message ?? null,
            error_detail: scanState.error_detail ?? null,
            started_at: scanState.started_at ?? 0,
            finished_at: scanState.finished_at ?? null,
          }
          : null,
        missing_deps: toolkit.missingDeps,
        functions: functions.map(fn => ({
          id: fn.functionId,
          name: fn.name,
          description: fn.description,
          enabled: fn.enabled,
          source: toolkit.source,
        })),
      }
    })
  }

  /** 查询技能市场，只返回技能元数据。 */
  async function querySkillMarket(input: SkillMarketQueryInput) {
    const conditions = []
    const keyword = input.query?.trim()

    if (input.skillId) conditions.push(eq(agentSkills.id, input.skillId))
    if (input.enabledOnly !== false) conditions.push(eq(agentSkills.enabled, 1))
    if (input.source) conditions.push(eq(agentSkills.source, input.source))
    if (keyword) {
      const likePattern = `%${escapeLike(keyword)}%`
      conditions.push(or(like(agentSkills.name, likePattern), like(agentSkills.description, likePattern))!)
    }

    const whereClause = conditions.length ? and(...conditions) : undefined

    if (input.skillId) {
      // 单条查询走详情分支，保留原有 SKILL_NOT_FOUND 语义，避免多做一次 count。
      const rows = await db
        .select()
        .from(agentSkills)
        .where(whereClause)
        .orderBy(asc(agentSkills.name))

      if (rows.length === 0) throw new AgentAdminMcpError('SKILL_NOT_FOUND')
    }

    const { page, pageSize } = normalizePage(input.page, input.pageSize)

    return paginateQuery({
      page,
      pageSize,
      fetchPage: async (limit, offset) => {
        const rows = await db
          .select()
          .from(agentSkills)
          .where(whereClause)
          .orderBy(asc(agentSkills.name))
          .limit(limit)
          .offset(offset)

        return rows.map(row => ({
          skillId: row.id,
          name: row.name,
          description: row.description ?? '',
          source: row.source,
          version: row.source_version ?? '',
          enabled: row.enabled === 1,
          createdAt: row.created_at,
          updatedAt: row.updated_at,
        }))
      },
      fetchTotal: async () => {
        const [row] = await db
          .select({ value: drizzleCount() })
          .from(agentSkills)
          .where(whereClause)

        return row?.value ?? 0
      },
    })
  }

  /** 将模板 Toolkit 配置转换为安全视图，Secret 只保留配置状态。 */
  function redactToolkitConfigs(
    configs: ToolkitConfigs | null,
    secretParams: Map<string, Set<string>>,
  ) {
    const result: ToolkitConfigs = {}

    for (const [toolkitId, values] of Object.entries(configs ?? {})) {
      result[toolkitId] = {}

      for (const [name, value] of Object.entries(values)) {
        const isSecret = secretParams.get(toolkitId)?.has(name)
          ?? /token|secret|password|authorization|api[_-]?key/i.test(name)

        result[toolkitId][name] = isSecret
          ? { secret: true, configured: value !== null && value !== undefined && value !== '' }
          : value
      }
    }

    return result
  }

  /** 校验模板引用的 Function、Toolkit、Skill 和 Toolkit 参数。 */
  async function validateTemplateDependencies(
    functionIds: string[],
    skillIds: string[],
    configs: ToolkitConfigs | null,
  ) {
    const functions = functionIds.length
      ? await db
        .select()
        .from(agentToolkitFunctions)
        .where(inArray(agentToolkitFunctions.id, functionIds))
      : []

    if (functions.length !== new Set(functionIds).size || functions.some(fn => fn.enabled !== 1)) {
      throw new AgentAdminMcpError(
        'TEMPLATE_DEPENDENCY_INVALID',
        'Function ID 不存在或已禁用',
      )
    }

    const toolkitIds = [...new Set(functions.map(fn => fn.toolkit_id))]
    const toolkits = toolkitIds.length
      ? await db
        .select()
        .from(agentToolkits)
        .where(inArray(agentToolkits.id, toolkitIds))
      : []

    if (toolkits.length !== toolkitIds.length || toolkits.some(toolkit => toolkit.enabled !== 1)) {
      throw new AgentAdminMcpError(
        'TEMPLATE_DEPENDENCY_INVALID',
        'Toolkit ID 不存在或已禁用',
      )
    }

    const skills = skillIds.length
      ? await db
        .select()
        .from(agentSkills)
        .where(inArray(agentSkills.id, skillIds))
      : []

    if (skills.length !== new Set(skillIds).size || skills.some(skill => skill.enabled !== 1)) {
      throw new AgentAdminMcpError(
        'TEMPLATE_DEPENDENCY_INVALID',
        'Skill ID 不存在或已禁用',
      )
    }

    const secretParams = new Map<string, Set<string>>()
    const reports = toolkitIds.length
      ? await db
        .select()
        .from(agnoAgentToolReports)
        .where(inArray(agnoAgentToolReports.toolkit_id, toolkitIds))
      : []

    for (const report of reports) {
      const params = report.constructor_params ?? []
      const parameterNames = new Set(params.map(param => param.name))
      secretParams.set(report.toolkit_id, new Set(
        params.filter(param => (param as { secret?: boolean }).secret).map(param => param.name),
      ))
      const values = configs?.[report.toolkit_id] ?? {}

      for (const name of Object.keys(values)) {
        if (!parameterNames.has(name)) {
          throw new AgentAdminMcpError(
            'TEMPLATE_DEPENDENCY_INVALID',
            `未知 Toolkit 参数: ${name}`,
          )
        }
      }

      for (const parameter of params) {
        const value = values[parameter.name]
        if (parameter.required && (value === undefined || value === null || value === '')) {
          throw new AgentAdminMcpError(
            'TEMPLATE_DEPENDENCY_INVALID',
            `缺少必填 Toolkit 参数: ${parameter.name}`,
          )
        }
      }
    }

    return { toolkitIds, secretParams }
  }

  /**
   * 将数据库模板行转换为 MCP 模板响应。
   * 批量场景可传入 `creatorNames` 复用预先聚合的创建者姓名，避免逐行查 `users`。
   */
  async function serializeTemplate(
    row: typeof agentTemplates.$inferSelect,
    creatorNames?: Map<string, string | null>,
  ) {
    const functionIds = (row.toolkits ?? []).map(item => item.function_id)
    const { secretParams } = await validateTemplateDependencies(
      functionIds,
      row.skills ?? [],
      row.toolkit_configs ?? null,
    )
    const creator = row.created_by
      ? creatorNames
        ? creatorNames.get(row.created_by) ?? null
        : (await db
          .select({ name: users.name })
          .from(users)
          .where(eq(users.id, row.created_by))
          .limit(1))[0]?.name ?? null
      : null

    return {
      templateId: row.id,
      name: row.name,
      description: row.description ?? '',
      persona: row.persona ?? '',
      functionIds,
      skillIds: row.skills ?? [],
      toolkitConfigs: redactToolkitConfigs(row.toolkit_configs ?? null, secretParams),
      createdBy: row.created_by,
      createdByName: creator,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      editableByCaller: false,
    }
  }

  /** 批量拉取模板行涉及的创建者姓名，构造 id -> name 的映射。 */
  async function loadTemplateCreators(rows: (typeof agentTemplates.$inferSelect)[]) {
    const ids = [...new Set(rows.map(row => row.created_by).filter((id): id is string => !!id))]
    const map = new Map<string, string | null>()

    if (ids.length === 0) return map

    const creators = await db
      .select({ id: users.id, name: users.name })
      .from(users)
      .where(inArray(users.id, ids))

    for (const creator of creators) {
      map.set(creator.id, creator.name)
    }

    return map
  }

  /** 查询模板列表或详情，列表默认对所有已认证 Agent 可见。 */
  async function queryAgentTemplates(input: AgentTemplateQueryInput) {
    const conditions = []
    const keyword = input.query?.trim()

    if (input.templateId) conditions.push(eq(agentTemplates.id, input.templateId))
    if (input.mineOnly) conditions.push(eq(agentTemplates.created_by, input.callerAgentId))
    if (keyword) {
      const likePattern = `%${escapeLike(keyword)}%`
      conditions.push(or(
        like(agentTemplates.name, likePattern),
        like(agentTemplates.description, likePattern),
      )!)
    }

    const whereClause = conditions.length ? and(...conditions) : undefined

    if (input.templateId) {
      // 详情分支：直接取单行，保留原有 TEMPLATE_NOT_FOUND 语义。
      const [row] = await db
        .select()
        .from(agentTemplates)
        .where(whereClause)
        .limit(1)

      if (!row) throw new AgentAdminMcpError('TEMPLATE_NOT_FOUND')

      return {
        ...(await serializeTemplate(row)),
        editableByCaller: row.created_by === input.callerAgentId,
      }
    }

    const { page, pageSize } = normalizePage(input.page, input.pageSize)

    return paginateQuery({
      page,
      pageSize,
      fetchPage: async (limit, offset) => {
        const rows = await db
          .select()
          .from(agentTemplates)
          .where(whereClause)
          .orderBy(asc(agentTemplates.created_at))
          .limit(limit)
          .offset(offset)

        const creatorNames = await loadTemplateCreators(rows)

        return Promise.all(rows.map(async row => ({
          ...(await serializeTemplate(row, creatorNames)),
          editableByCaller: row.created_by === input.callerAgentId,
        })))
      },
      fetchTotal: async () => {
        const [row] = await db
          .select({ value: drizzleCount() })
          .from(agentTemplates)
          .where(whereClause)

        return row?.value ?? 0
      },
    })
  }

  /** 创建归属于当前 Agent 的模板，不允许写入全局默认模板标记。 */
  async function createAgentTemplate(input: {
    callerAgentId: string
    name: string
    description?: string
    persona?: string
    functionIds?: string[]
    skillIds?: string[]
    toolkitConfigs?: ToolkitConfigs
  }) {
    const name = input.name.trim()

    if (!name) {
      throw new AgentAdminMcpError('TEMPLATE_NAME_DUPLICATE', '模板名称不能为空')
    }

    const existing = await db
      .select({ id: agentTemplates.id })
      .from(agentTemplates)
      .where(eq(agentTemplates.name, name))

    if (existing.length > 0) {
      throw new AgentAdminMcpError('TEMPLATE_NAME_DUPLICATE')
    }

    const functionIds = input.functionIds ?? []
    const skillIds = input.skillIds ?? []
    await validateTemplateDependencies(functionIds, skillIds, input.toolkitConfigs ?? null)

    const id = nanoid(21)
    const now = Date.now()
    await db.insert(agentTemplates).values({
      id,
      name,
      description: input.description ?? null,
      persona: input.persona ?? null,
      toolkits: functionIds.map(function_id => ({ function_id })),
      toolkit_configs: input.toolkitConfigs ?? null,
      skills: skillIds,
      isDefault: null,
      created_by: input.callerAgentId,
      created_at: now,
      updated_at: now,
    })

    return queryAgentTemplates({
      callerAgentId: input.callerAgentId,
      templateId: id,
    })
  }

  /** 合并模板 Toolkit 配置；未传参数保留，传 null 的参数被清除。 */
  function mergeToolkitConfigs(current: ToolkitConfigs | null, patch: ToolkitConfigs) {
    const merged: ToolkitConfigs = Object.fromEntries(
      Object.entries(current ?? {}).map(([toolkitId, values]) => [toolkitId, { ...values }]),
    )

    for (const [toolkitId, values] of Object.entries(patch)) {
      const target = merged[toolkitId] ?? {}

      for (const [name, value] of Object.entries(values)) {
        if (value === null) delete target[name]
        else target[name] = value
      }

      if (Object.keys(target).length > 0) merged[toolkitId] = target
      else delete merged[toolkitId]
    }

    return Object.keys(merged).length > 0 ? merged : null
  }

  /** 更新当前 Agent 所有的模板，不允许修改 created_by 和 isDefault。 */
  async function updateAgentTemplate(input: {
    callerAgentId: string
    templateId: string
    name?: string
    description?: string | null
    persona?: string | null
    functionIds?: string[]
    skillIds?: string[]
    toolkitConfigs?: ToolkitConfigs
  }) {
    const existing = (await db
      .select()
      .from(agentTemplates)
      .where(eq(agentTemplates.id, input.templateId))
      .limit(1))[0]

    if (!existing) throw new AgentAdminMcpError('TEMPLATE_NOT_FOUND')
    if (existing.created_by !== input.callerAgentId) {
      throw new AgentAdminMcpError('TEMPLATE_NOT_OWNED')
    }

    const functionIds = input.functionIds
      ?? (existing.toolkits ?? []).map(item => item.function_id)
    const skillIds = input.skillIds ?? existing.skills ?? []
    const configs = input.toolkitConfigs === undefined
      ? existing.toolkit_configs ?? null
      : mergeToolkitConfigs(existing.toolkit_configs ?? null, input.toolkitConfigs)

    await validateTemplateDependencies(functionIds, skillIds, configs)

    const name = input.name?.trim()
    if (name && name !== existing.name) {
      const duplicate = await db
        .select({ id: agentTemplates.id })
        .from(agentTemplates)
        .where(and(
          eq(agentTemplates.name, name),
          ne(agentTemplates.id, input.templateId),
        ))

      if (duplicate.length > 0) {
        throw new AgentAdminMcpError('TEMPLATE_NAME_DUPLICATE')
      }
    }

    await db
      .update(agentTemplates)
      .set({
        name: name || existing.name,
        description: input.description === undefined ? existing.description : input.description,
        persona: input.persona === undefined ? existing.persona : input.persona,
        toolkits: functionIds.map(function_id => ({ function_id })),
        skills: skillIds,
        toolkit_configs: configs,
        updated_at: Date.now(),
      })
      .where(eq(agentTemplates.id, input.templateId))

    return queryAgentTemplates({
      callerAgentId: input.callerAgentId,
      templateId: input.templateId,
    })
  }

  /** 统一日志响应结构，并计算分页总页数。 */
  function buildLogResponse(
    source: string,
    stream: string,
    lines: string[],
    total: number,
    page: number,
    pageSize: number,
  ) {
    return {
      source,
      stream,
      lines,
      total,
      page,
      pageSize,
      pages: Math.ceil(total / pageSize),
    }
  }

  /** 查询指定 Agent 的 Agno/Paseo 容器日志，未指定时查询调用者自身。 */
  async function queryAgentRuntimeLogs(input: LogQueryInput & { callerAgentId: string; agentId?: string }) {
    const targetAgentId = input.agentId?.trim() || input.callerAgentId
    const user = (await db
      .select({ runtime: users.runtime, launchMode: users.launch_mode })
      .from(users)
      .where(and(
        eq(users.id, targetAgentId),
        eq(users.kind, 'agent'),
        isNull(users.deleted_at),
      ))
      .limit(1))[0]

    if (!user || !getManagedContainerRuntime(user.runtime) || user.launchMode !== 'container') {
      throw new AgentAdminMcpError('RUNTIME_LOG_NOT_SUPPORTED')
    }

    const { page, pageSize } = normalizePage(input.page, input.pageSize, 500)
    const containerService = getContainerService()
    const lines = await containerService?.getLogs(targetAgentId, { tail: 5000 })

    if (!lines) throw new AgentAdminMcpError('RUNTIME_LOG_NOT_SUPPORTED')

    const filteredLines = input.contains
      ? lines.filter(line => line.includes(input.contains!))
      : lines
    const start = (page - 1) * pageSize

    return {
      agentId: targetAgentId,
      ...buildLogResponse(
        'agent-runtime',
        input.stream ?? 'out',
        filteredLines.slice(start, start + pageSize),
        filteredLines.length,
        page,
        pageSize,
      ),
    }
  }

  /** 查询 Sabio PM2/Kubernetes 诊断日志。 */
  async function querySabioLogs(input: LogQueryInput) {
    const stream = input.stream ?? 'out'
    if (!['out', 'error', 'engine'].includes(stream)) {
      throw new AgentAdminMcpError('SABIO_LOG_READ_FAILED', '不支持的日志 stream')
    }

    const { page, pageSize } = normalizePage(input.page, input.pageSize, 500)
    const result = await readServerLogs({
      type: stream as ServerLogType,
      page: 1,
      pageSize: 5000,
      filePath: stream === 'error' ? PM2_LOG_PATHS.error : PM2_LOG_PATHS.out,
    })
    const filteredLines = input.contains
      ? result.lines.filter(line => line.includes(input.contains!))
      : result.lines
    const start = (page - 1) * pageSize

    return buildLogResponse(
      'sabio',
      stream,
      filteredLines.slice(start, start + pageSize),
      filteredLines.length,
      page,
      pageSize,
    )
  }

  /** 查询 Workflow 日志，并使用当前 Agent Token 通过 WFE 的受控认证。 */
  async function queryWorkflowLogs(input: LogQueryInput & { callerAgentId: string }) {
    const stream = input.stream ?? 'out'
    if (!['out', 'error'].includes(stream)) {
      throw new AgentAdminMcpError('WORKFLOW_LOG_SERVICE_UNAVAILABLE', '不支持的日志 stream')
    }

    const baseUrl = await dependencies.wfeConfigService.getWfeUrl()
    if (!baseUrl) throw new AgentAdminMcpError('WORKFLOW_LOG_SERVICE_UNAVAILABLE')

    const caller = (await db
      .select({ apiToken: users.api_token })
      .from(users)
      .where(eq(users.id, input.callerAgentId))
      .limit(1))[0]
    if (!caller?.apiToken) throw new AgentAdminMcpError('WORKFLOW_LOG_SERVICE_UNAVAILABLE')

    const { page, pageSize } = normalizePage(input.page, input.pageSize, 500)
    try {
      const response = await fetch(
        `${baseUrl}/api/workflow/logs?type=${encodeURIComponent(stream)}&page=1&pageSize=5000`,
        { headers: { 'x-api-token': caller.apiToken } },
      )
      if (!response.ok) throw new Error(`HTTP ${response.status}`)

      const body = await response.json() as { lines?: string[] }
      const filteredLines = (body.lines ?? []).filter(line => !input.contains || line.includes(input.contains))
      const start = (page - 1) * pageSize

      return buildLogResponse(
        'workflow',
        stream,
        filteredLines.slice(start, start + pageSize),
        filteredLines.length,
        page,
        pageSize,
      )
    } catch {
      throw new AgentAdminMcpError('WORKFLOW_LOG_SERVICE_UNAVAILABLE')
    }
  }

  return {
    AgentAdminMcpError,
    queryMembers,
    queryToolMarket,
    queryToolMarketForAdmin,
    querySkillMarket,
    queryAgentTemplates,
    createAgentTemplate,
    updateAgentTemplate,
    queryAgentRuntimeLogs,
    querySabioLogs,
    queryWorkflowLogs,
  }
}

/** Agent 管理 MCP 服务类型。 */
export type AgentAdminMcpService = ReturnType<typeof createAgentAdminMcpService>
