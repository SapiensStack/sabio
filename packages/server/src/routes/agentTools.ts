/**
 * Agent 工具市场接口
 *
 * 上报（agent token 认证）：
 *   POST /api/agent-tools/report
 *
 * 管理后台查询（admin/person 管理后台 JWT 认证）：
 *   GET  /api/admin/agent-tools                              工具列表（含筛选）
 *   GET  /api/admin/agent-tools/:toolkitId/support           toolkit 支持版本列表
 *   GET  /api/admin/agent-toolkit-functions/:functionId/support  function 支持版本列表
 *   PUT  /api/admin/agent-toolkits/:id/enabled               toolkit 启用/禁用
 *   PUT  /api/admin/agent-toolkit-functions/:id/enabled      function 启用/禁用
 */
import type { FastifyInstance } from 'fastify'
import { eq, and, or, like, inArray, sql, desc } from 'drizzle-orm'
import { nanoid } from 'nanoid'
import db from '../db/index.js'
import {
  agentToolkits,
  agentToolkitFunctions,
  agnoAgentToolReports,
  mcpToolReports,
  mcpServers,
} from '../db/schema.js'
import type { AppCradle } from '../di/container.js'

// ── 类型定义 ──────────────────────────────────────────────

interface ReportFunction {
  name: string
  description?: string
}

import type { ConstructorParam } from '../types.js'

interface ReportToolkit {
  name: string
  module: string
  description?: string
  missing_deps?: string[]
  functions: ReportFunction[]
  constructor_params?: ConstructorParam[]
}

interface ReportBody {
  image_name: string
  image_tag: string
  agno_version: string
  toolkits: ReportToolkit[]
}

type McpScanStatus = {
  server_id: string
  status: 'idle' | 'running' | 'success' | 'failed'
  error_message: string | null
  error_detail: string | null
  started_at: number
  finished_at: number | null
}

function serverScanStatus(server: {
  id: string
  scan_state: {
    status?: 'idle' | 'running' | 'success' | 'failed'
    error_message?: string | null
    error_detail?: string | null
    started_at?: number | null
    finished_at?: number | null
  } | null
}): McpScanStatus {
  const state = server.scan_state ?? {}
  return {
    server_id: server.id,
    status: state.status ?? 'idle',
    error_message: state.error_message ?? null,
    error_detail: state.error_detail ?? null,
    started_at: state.started_at ?? 0,
    finished_at: state.finished_at ?? null,
  }
}

// ── 路由 ──────────────────────────────────────────────────

export default async function agentToolsRoutes(
  fastify: FastifyInstance,
  options: { dependencies: Pick<AppCradle, 'agentRestartImpact'> },
): Promise<void> {
  const { requestAffectedAgentRestart } = options.dependencies.agentRestartImpact
  const authAgent       = { onRequest: [fastify.authenticate] }
  const authAdminOrUser = { onRequest: [fastify.authenticateAdminOrUser] }

  // ── POST /agent-tools/report ──────────────────────────────────────────────
  fastify.post<{ Body: ReportBody }>(
    '/agent-tools/report',
    authAgent,
    async (req, reply) => {
      const { image_name, image_tag, agno_version, toolkits } = req.body ?? {}

      if (!image_name?.trim() || !image_tag?.trim() || !agno_version?.trim()) {
        return reply.code(400).send({ error: 'image_name, image_tag, agno_version are required' })
      }
      if (!Array.isArray(toolkits) || toolkits.length === 0) {
        return reply.code(400).send({ error: 'toolkits array is required' })
      }

      const imgName = image_name.trim()
      const imgTag  = image_tag.trim()
      const agnoVer = agno_version.trim()

      // 过滤掉无效条目
      const validToolkits = toolkits.filter(tk => tk.name?.trim() && tk.module?.trim())
      if (validToolkits.length === 0) return { ok: true }

      // ── Step 1: 批量 upsert agent_toolkits ─────────────────────────────────
      // 有缺失依赖时默认禁用（enabled=0），无缺失依赖时默认启用
      // 冲突时更新 enabled：依赖修好重扫描可自动启用
      await db.insert(agentToolkits)
        .values(validToolkits.map(tk => ({
          id:          nanoid(),
          name:        tk.name.trim(),
          description: tk.description?.trim() ?? null,
          enabled:     (tk.missing_deps ?? []).filter(Boolean).length > 0 ? 0 : 1,
        })))
        .onDuplicateKeyUpdate({ set: { enabled: sql`VALUES(enabled)` } })

      // 批量查出所有 toolkit id（按 name）
      const tkNames = validToolkits.map(tk => tk.name.trim())
      const tkRows  = await db
        .select({ id: agentToolkits.id, name: agentToolkits.name })
        .from(agentToolkits)
        .where(inArray(agentToolkits.name, tkNames))
      const tkIdByName = new Map(tkRows.map(r => [r.name, r.id]))

      // ── Step 2: 批量 upsert agent_toolkit_functions ─────────────────────────
      type FnEntry = { toolkitId: string; module: string; name: string; description: string | null; hasMissingDeps: boolean }
      const allFunctions: FnEntry[] = []
      for (const tk of validToolkits) {
        const toolkitId = tkIdByName.get(tk.name.trim())
        if (!toolkitId) continue
        const hasMissingDeps = (tk.missing_deps ?? []).filter(Boolean).length > 0
        for (const fn of tk.functions ?? []) {
          if (!fn.name?.trim()) continue
          allFunctions.push({
            toolkitId,
            module:        tk.module.trim(),
            name:          fn.name.trim(),
            description:   fn.description?.trim() ?? null,
            hasMissingDeps,
          })
        }
      }

      if (allFunctions.length > 0) {
        await db.insert(agentToolkitFunctions)
          .values(allFunctions.map(fn => ({
            id:          nanoid(),
            toolkit_id:  fn.toolkitId,
            name:        fn.name,
            description: fn.description,
            enabled:     fn.hasMissingDeps ? 0 : 1,
          })))
          // 冲突时刷新 description 和 enabled
          .onDuplicateKeyUpdate({ set: {
            description: sql`VALUES(description)`,
            enabled:     sql`VALUES(enabled)`,
          } })
      }

      // 批量查出所有 function id（按 toolkit_id + name）
      const fnRows = allFunctions.length > 0
        ? await db
            .select({ id: agentToolkitFunctions.id, toolkit_id: agentToolkitFunctions.toolkit_id, name: agentToolkitFunctions.name })
            .from(agentToolkitFunctions)
            .where(inArray(agentToolkitFunctions.toolkit_id, [...new Set(allFunctions.map(f => f.toolkitId))]))
        : []
      // key: `${toolkit_id}:${name}`
      const fnIdByKey = new Map(fnRows.map(r => [`${r.toolkit_id}:${r.name}`, r.id]))

      // ── 校验 constructor_params 类型枚举 ────────────────────────────────────
      const VALID_TYPES = new Set(['enum', 'object', 'boolean', 'list', 'number', 'string', 'unknown'])
      for (const tk of validToolkits) {
        for (const cp of tk.constructor_params ?? []) {
          if (!VALID_TYPES.has(cp.type)) {
            return reply.code(400).send({ error: `toolkit "${tk.name}" param "${cp.name}" has invalid type "${cp.type}"` })
          }
        }
      }

      // ── Step 3: 写入 agno_agent_tool_reports ────────────────────────────────
      // toolkit 级：upsert 并更新 missing_deps（依赖装好后重扫描可清空缺失信息）
      // function 级：upsert 并刷新 reported_at（function 元数据在上一步更新）
      const tkReportValues: typeof agnoAgentToolReports.$inferInsert[] = []
      const fnReportValues: typeof agnoAgentToolReports.$inferInsert[] = []
      const reportNow = Date.now()

      for (const tk of validToolkits) {
        const toolkitId = tkIdByName.get(tk.name.trim())
        if (!toolkitId) continue
        const module = tk.module.trim()
        // missing_deps: 有缺失 → 数组，无缺失 → null（让 upsert 能正确清空旧记录）
        const missingDeps = (tk.missing_deps ?? []).filter(Boolean)

        tkReportValues.push({
          id: nanoid(), toolkit_id: toolkitId, function_id: '',
          module, image_name: imgName, image_tag: imgTag, agno_version: agnoVer,
          missing_deps: missingDeps.length ? missingDeps : null,
          constructor_params: tk.constructor_params ?? null,
          reported_at: reportNow,
        })

        for (const fn of tk.functions ?? []) {
          if (!fn.name?.trim()) continue
          const functionId = fnIdByKey.get(`${toolkitId}:${fn.name.trim()}`)
          if (!functionId) continue
          fnReportValues.push({
            id: nanoid(), toolkit_id: toolkitId, function_id: functionId,
            module, image_name: imgName, image_tag: imgTag, agno_version: agnoVer,
            missing_deps: null,
            reported_at: reportNow,
          })
        }
      }

      const BATCH = 200
      // toolkit 级：始终 upsert，更新 missing_deps 和 constructor_params
      // （依赖装好后重扫描可将 missing_deps 清空；镜像升级后 constructor_params 会变化）
      for (let i = 0; i < tkReportValues.length; i += BATCH) {
        await db.insert(agnoAgentToolReports)
          .values(tkReportValues.slice(i, i + BATCH))
          .onDuplicateKeyUpdate({ set: {
            missing_deps:       sql`VALUES(missing_deps)`,
            constructor_params: sql`VALUES(constructor_params)`,
            reported_at:        sql`VALUES(reported_at)`,
          } })
      }
      // function 级：重复上报时刷新 reported_at，便于按最近上报排序
      for (let i = 0; i < fnReportValues.length; i += BATCH) {
        await db.insert(agnoAgentToolReports)
          .values(fnReportValues.slice(i, i + BATCH))
          .onDuplicateKeyUpdate({ set: { reported_at: sql`VALUES(reported_at)` } })
      }

      return { ok: true }
    }
  )

  // ── GET /admin/agent-tools ────────────────────────────────────────────────
  // 筛选：q（关键字）、source、image_name、image_tag、agno_version、show_disabled
  fastify.get<{
    Querystring: {
      q?: string
      source?: string
      image_name?: string
      image_tag?: string
      agno_version?: string
      show_disabled?: string
    }
  }>(
    '/admin/agent-tools',
    authAdminOrUser,
    async (req) => {
      const { q, source, image_name, image_tag, agno_version, show_disabled } = req.query
      // 工具市场默认展示全部（启用/禁用都展示），传 show_disabled=false 才过滤
      const showDisabled = show_disabled !== 'false' && show_disabled !== '0'
      const keyword = q?.trim()

      // 先查所有 toolkit（可能有关键字 + 版本过滤）
      // 版本过滤：通过 reports 表找出符合条件的 toolkit_id
      let filteredToolkitIds: string[] | null = null
      if (image_name || image_tag || agno_version) {
        const conditions = []
        if (image_name)   conditions.push(eq(agnoAgentToolReports.image_name,   image_name.trim()))
        if (image_tag)    conditions.push(eq(agnoAgentToolReports.image_tag,    image_tag.trim()))
        if (agno_version) conditions.push(eq(agnoAgentToolReports.agno_version, agno_version.trim()))
        const rows = await db
          .selectDistinct({ toolkit_id: agnoAgentToolReports.toolkit_id })
          .from(agnoAgentToolReports)
          .where(and(...conditions))
        filteredToolkitIds = rows.map(r => r.toolkit_id)
        if (filteredToolkitIds.length === 0) return []
      }

      // 查 toolkits
      // 注意：有关键字时不在此过滤 toolkit，让全量进入后续流程，否则匹配 function 名称时会遗漏其所属 toolkit
      const tkConditions = []
      if (!showDisabled) tkConditions.push(eq(agentToolkits.enabled, 1))
      if (filteredToolkitIds) tkConditions.push(inArray(agentToolkits.id, filteredToolkitIds))
      if (source?.trim()) tkConditions.push(eq(agentToolkits.source, source.trim() as 'agno' | 'mcp' | 'custom'))

      const tkRows = await db
        .select()
        .from(agentToolkits)
        .where(tkConditions.length ? and(...tkConditions) : undefined)

      if (tkRows.length === 0) return []

      // 查 toolkit 级 report 的 missing_deps（取各版本的并集）
      const tkReportRows = await db
        .select({
          toolkit_id:  agnoAgentToolReports.toolkit_id,
          missing_deps: agnoAgentToolReports.missing_deps,
          reported_at:  agnoAgentToolReports.reported_at,
        })
        .from(agnoAgentToolReports)
        .where(and(
          inArray(agnoAgentToolReports.toolkit_id, tkRows.map(t => t.id)),
          eq(agnoAgentToolReports.function_id, ''),
        ))
      // key: toolkit_id → 所有版本 missing_deps 并集
      const missingByToolkit = new Map<string, Set<string>>()
      const latestReportedAtByToolkit = new Map<string, number>()
      for (const r of tkReportRows) {
        latestReportedAtByToolkit.set(
          r.toolkit_id,
          Math.max(latestReportedAtByToolkit.get(r.toolkit_id) ?? 0, r.reported_at),
        )
        if (!r.missing_deps?.length) continue
        if (!missingByToolkit.has(r.toolkit_id)) missingByToolkit.set(r.toolkit_id, new Set())
        for (const dep of r.missing_deps) missingByToolkit.get(r.toolkit_id)!.add(dep)
      }

      // 查所有相关 functions（不在数据库层做关键字过滤，在组装阶段按 toolkit 是否匹配来决定）
      let fnConditions = [inArray(agentToolkitFunctions.toolkit_id, tkRows.map(t => t.id))]
      if (!showDisabled) fnConditions.push(eq(agentToolkitFunctions.enabled, 1))

      const fnRows = await db
        .select()
        .from(agentToolkitFunctions)
        .where(and(...fnConditions))

      // 先按 toolkit_id 分组，保存全量 functions
      const fnByToolkit = new Map<string, typeof fnRows>()
      for (const fn of fnRows) {
        if (!fnByToolkit.has(fn.toolkit_id)) fnByToolkit.set(fn.toolkit_id, [])
        fnByToolkit.get(fn.toolkit_id)!.push(fn)
      }

      // mcp toolkit → server_id 映射
      const mcpTkIds = tkRows.filter(t => t.source === 'mcp').map(t => t.id)
      const mcpServerIdMap = new Map<string, string>()
      const mcpScanByToolkit = new Map<string, McpScanStatus>()
      if (mcpTkIds.length) {
        const mcpReportRows = await db
          .select({
            toolkit_id:  mcpToolReports.toolkit_id,
            server_id:   mcpToolReports.server_id,
            scan_state:  mcpServers.scan_state,
            reported_at: mcpToolReports.reported_at,
            updated_at:  mcpServers.updated_at,
          })
          .from(mcpToolReports)
          .innerJoin(mcpServers, eq(mcpServers.id, mcpToolReports.server_id))
          .where(and(
            inArray(mcpToolReports.toolkit_id, mcpTkIds),
            eq(mcpToolReports.function_id, ''),
          ))
        for (const r of mcpReportRows) {
          const prev = latestReportedAtByToolkit.get(r.toolkit_id) ?? 0
          if (r.reported_at >= prev) {
            latestReportedAtByToolkit.set(r.toolkit_id, r.reported_at)
            mcpServerIdMap.set(r.toolkit_id, r.server_id)
            mcpScanByToolkit.set(r.toolkit_id, serverScanStatus({
              id: r.server_id,
              scan_state: r.scan_state,
            }))
          }
        }
      }

      // 组装结果：
      // - toolkit 自身名/描述匹配 keyword → 展示其下全量 functions
      // - toolkit 自身不匹配 → 只展示名/描述匹配 keyword 的 functions（有才保留该 toolkit）
      const kw = keyword?.toLowerCase()
      const result = tkRows
        .sort((a, b) => {
          const timeDiff = (latestReportedAtByToolkit.get(b.id) ?? 0) - (latestReportedAtByToolkit.get(a.id) ?? 0)
          if (timeDiff !== 0) return timeDiff
          return a.name.localeCompare(b.name)
        })
        .map(tk => {
          const allFns = fnByToolkit.get(tk.id) ?? []
          let fns = allFns
          if (kw) {
            const tkMatches = tk.name.toLowerCase().includes(kw) || (tk.description ?? '').toLowerCase().includes(kw)
            if (!tkMatches) {
              // toolkit 自身不匹配，只保留名/描述命中 keyword 的 functions
              fns = allFns.filter(
                fn => fn.name.toLowerCase().includes(kw) || (fn.description ?? '').toLowerCase().includes(kw)
              )
              if (fns.length === 0) return null  // 无命中，整个 toolkit 过滤掉
            }
          }
          return {
            id:           tk.id,
            name:         tk.name,
            description:  tk.description ?? '',
            enabled:      tk.enabled === 1,
            source:       tk.source ?? 'agno',
            server_id:    mcpServerIdMap.get(tk.id) ?? null,
            scan_status:  tk.source === 'mcp' ? mcpScanByToolkit.get(tk.id) ?? null : null,
            missing_deps: [...(missingByToolkit.get(tk.id) ?? [])],
            functions:    fns.sort((a, b) => a.name.localeCompare(b.name)).map(fn => ({
              id:          fn.id,
              name:        fn.name,
              description: fn.description ?? '',
              enabled:     fn.enabled === 1,
              source:      tk.source ?? 'agno',
            })),
          }
        })
        .filter((tk): tk is NonNullable<typeof tk> => tk !== null)

      return result
    }
  )

  // ── GET /admin/agent-tools/:toolkitId/mcp-scan-status ─────────────────────
  fastify.get<{ Params: { toolkitId: string }; Querystring: { server_id?: string } }>(
    '/admin/agent-tools/:toolkitId/mcp-scan-status',
    authAdminOrUser,
    async (req) => {
      const { toolkitId } = req.params
      const serverId = req.query.server_id?.trim()
      const conditions = [eq(mcpToolReports.toolkit_id, toolkitId), eq(mcpToolReports.function_id, '')]
      if (serverId) conditions.push(eq(mcpToolReports.server_id, serverId))
      const rows = await db
        .select({
          server_id: mcpServers.id,
          scan_state:  mcpServers.scan_state,
          reported_at: mcpToolReports.reported_at,
          updated_at: mcpServers.updated_at,
        })
        .from(mcpToolReports)
        .innerJoin(mcpServers, eq(mcpServers.id, mcpToolReports.server_id))
        .where(and(...conditions))
        .orderBy(desc(mcpToolReports.reported_at), desc(mcpServers.updated_at))
        .limit(1)
      const row = rows[0]
      if (!row) return null
      return serverScanStatus({
        id: row.server_id,
        scan_state: row.scan_state,
      })
    }
  )

  // ── GET /admin/agent-tools/:toolkitId/support ─────────────────────────────
  // 按 toolkit 的 source 分别查 agno_agent_tool_reports 或 mcp_tool_reports
  fastify.get<{ Params: { toolkitId: string } }>(
    '/admin/agent-tools/:toolkitId/support',
    authAdminOrUser,
    async (req) => {
      const { toolkitId } = req.params
      const tk = await db.select({ source: agentToolkits.source })
        .from(agentToolkits).where(eq(agentToolkits.id, toolkitId)).limit(1)
      const source = tk[0]?.source ?? 'agno'

      if (source === 'mcp') {
        const rows = await db
          .select({
            server_id:   mcpToolReports.server_id,
            toolkit_id:  mcpToolReports.toolkit_id,
            version:     mcpServers.version,
            transport:   mcpServers.transport,
            url:         mcpServers.url,
            scan_state:  mcpServers.scan_state,
            reported_at: mcpToolReports.reported_at,
          })
          .from(mcpToolReports)
          .innerJoin(mcpServers, eq(mcpServers.id, mcpToolReports.server_id))
          .where(and(
            eq(mcpToolReports.toolkit_id,  toolkitId),
            eq(mcpToolReports.function_id, ''),
          ))
          .orderBy(desc(mcpToolReports.reported_at))
        return {
          source: 'mcp',
          rows: rows.map(row => ({
            ...row,
            scan_status: serverScanStatus({
              id: row.server_id,
              scan_state: row.scan_state,
            }),
          })),
        }
      }

      const rows = await db
        .select({
          image_name:   agnoAgentToolReports.image_name,
          image_tag:    agnoAgentToolReports.image_tag,
          agno_version: agnoAgentToolReports.agno_version,
          missing_deps: agnoAgentToolReports.missing_deps,
          reported_at:  agnoAgentToolReports.reported_at,
        })
        .from(agnoAgentToolReports)
        .where(and(
          eq(agnoAgentToolReports.toolkit_id,  toolkitId),
          eq(agnoAgentToolReports.function_id, ''),
        ))
        .orderBy(desc(agnoAgentToolReports.reported_at))
      return { source: 'agno', rows }
    }
  )

  // ── GET /admin/agent-toolkit-functions/:functionId/support ────────────────
  fastify.get<{ Params: { functionId: string } }>(
    '/admin/agent-toolkit-functions/:functionId/support',
    authAdminOrUser,
    async (req) => {
      const { functionId } = req.params
      const fnRow = await db.select({ toolkit_id: agentToolkitFunctions.toolkit_id })
        .from(agentToolkitFunctions).where(eq(agentToolkitFunctions.id, functionId)).limit(1)
      const tk = fnRow[0]
        ? await db.select({ source: agentToolkits.source })
            .from(agentToolkits).where(eq(agentToolkits.id, fnRow[0].toolkit_id)).limit(1)
        : []
      const source = tk[0]?.source ?? 'agno'

      if (source === 'mcp') {
        const rows = await db
          .select({
            server_id:   mcpToolReports.server_id,
            toolkit_id:  mcpToolReports.toolkit_id,
            version:     mcpServers.version,
            transport:   mcpServers.transport,
            url:         mcpServers.url,
            scan_state:  mcpServers.scan_state,
            reported_at: mcpToolReports.reported_at,
          })
          .from(mcpToolReports)
          .innerJoin(mcpServers, eq(mcpServers.id, mcpToolReports.server_id))
          .where(eq(mcpToolReports.function_id, functionId))
          .orderBy(desc(mcpToolReports.reported_at))
        return {
          source: 'mcp',
          rows: rows.map(row => ({
            ...row,
            scan_status: serverScanStatus({
              id: row.server_id,
              scan_state: row.scan_state,
            }),
          })),
        }
      }

      const rows = await db
        .select({
          image_name:   agnoAgentToolReports.image_name,
          image_tag:    agnoAgentToolReports.image_tag,
          agno_version: agnoAgentToolReports.agno_version,
          missing_deps: agnoAgentToolReports.missing_deps,
          reported_at:  agnoAgentToolReports.reported_at,
        })
        .from(agnoAgentToolReports)
        .where(eq(agnoAgentToolReports.function_id, functionId))
        .orderBy(desc(agnoAgentToolReports.reported_at))
      return { source: 'agno', rows }
    }
  )

  // ── PUT /admin/agent-toolkits/:id/enabled ────────────────────────────────
  fastify.put<{ Params: { id: string }; Body: { enabled: boolean } }>(
    '/admin/agent-toolkits/:id/enabled',
    authAdminOrUser,
    async (req, reply) => {
      const { id } = req.params
      const { enabled } = req.body ?? {}
      if (typeof enabled !== 'boolean') return reply.code(400).send({ error: 'enabled (boolean) required' })
      // 有缺失依赖时禁止启用
      if (enabled) {
        const report = await db
          .select({ missing_deps: agnoAgentToolReports.missing_deps })
          .from(agnoAgentToolReports)
          .where(and(
            eq(agnoAgentToolReports.toolkit_id,  id),
            eq(agnoAgentToolReports.function_id, ''),
          ))
        if (report.some(r => r.missing_deps?.length))
          return reply.code(400).send({ error: 'Cannot enable: toolkit has missing dependencies', error_code: 'TOOLKIT_MISSING_DEPS' })
      }
      await db.update(agentToolkits).set({ enabled: enabled ? 1 : 0 }).where(eq(agentToolkits.id, id))
      // 工具启用/禁用后，触发使用该工具的 Agent 重启
      void requestAffectedAgentRestart([{ type: 'toolkit', toolkitIds: [id] }])
      return { ok: true }
    }
  )

  // ── PUT /admin/agent-toolkit-functions/:id/enabled ───────────────────────
  fastify.put<{ Params: { id: string }; Body: { enabled: boolean } }>(
    '/admin/agent-toolkit-functions/:id/enabled',
    authAdminOrUser,
    async (req, reply) => {
      const { id } = req.params
      const { enabled } = req.body ?? {}
      if (typeof enabled !== 'boolean') return reply.code(400).send({ error: 'enabled (boolean) required' })
      // 有缺失依赖时禁止启用
      if (enabled) {
        const fn = await db
          .select({ toolkit_id: agentToolkitFunctions.toolkit_id })
          .from(agentToolkitFunctions)
          .where(eq(agentToolkitFunctions.id, id))
          .limit(1)
        if (fn[0]) {
          const report = await db
            .select({ missing_deps: agnoAgentToolReports.missing_deps })
            .from(agnoAgentToolReports)
            .where(and(
              eq(agnoAgentToolReports.toolkit_id,  fn[0].toolkit_id),
              eq(agnoAgentToolReports.function_id, ''),
            ))
          if (report.some(r => r.missing_deps?.length))
            return reply.code(400).send({ error: 'Cannot enable: parent toolkit has missing dependencies', error_code: 'TOOLKIT_FUNCTION_MISSING_DEPS' })
        }
      }
      await db.update(agentToolkitFunctions).set({ enabled: enabled ? 1 : 0 }).where(eq(agentToolkitFunctions.id, id))
      // 工具函数启用/禁用后，查询所属 toolkit 并触发 Agent 重启
      const fnRow = await db
        .select({ toolkit_id: agentToolkitFunctions.toolkit_id })
        .from(agentToolkitFunctions)
        .where(eq(agentToolkitFunctions.id, id))
        .limit(1)
      if (fnRow[0]) {
        void requestAffectedAgentRestart([{ type: 'toolkit', toolkitIds: [fnRow[0].toolkit_id] }])
      }
      return { ok: true }
    }
  )

  // ── GET /admin/agent-tools/filters ───────────────────────────────────────
  // 返回筛选下拉可选值（image_name / image_tag / agno_version 的去重列表）
  fastify.get(
    '/admin/agent-tools/filters',
    authAdminOrUser,
    async () => {
      const rows = await db
        .selectDistinct({
          image_name:   agnoAgentToolReports.image_name,
          image_tag:    agnoAgentToolReports.image_tag,
          agno_version: agnoAgentToolReports.agno_version,
        })
        .from(agnoAgentToolReports)
        .where(eq(agnoAgentToolReports.function_id, ''))

      const imageNames   = [...new Set(rows.map(r => r.image_name))].sort()
      const imageTags    = [...new Set(rows.map(r => r.image_tag))].sort()
      const agnoVersions = [...new Set(rows.map(r => r.agno_version))].sort()

      return { imageNames, imageTags, agnoVersions }
    }
  )
}
