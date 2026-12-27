/**
 * Agent 模版接口（admin 或 person JWT 均可访问，权限分层）
 *
 * GET    /api/admin/agent-templates          — 列表（admin=全量；person=仅自己创建的）
 * POST   /api/admin/agent-templates          — 创建（均可，自动记录 created_by）
 * GET    /api/admin/agent-templates/:id      — 详情（admin=任意；person=仅自己创建的）
 * PUT    /api/admin/agent-templates/:id      — 更新（admin=任意；person=仅自己创建的）
 * DELETE /api/admin/agent-templates/:id      — 删除（admin=任意；person=仅自己创建的）
 */
import type { FastifyInstance, FastifyReply } from 'fastify'
import { eq, asc, desc, and, inArray } from 'drizzle-orm'
import { nanoid } from 'nanoid'
import db from '../db/index.js'
import { agentTemplates, users, agentToolkitFunctions, agentToolkits, agnoAgentToolReports, mcpToolReports, mcpServers } from '../db/schema.js'
import { alias } from 'drizzle-orm/mysql-core'
import type { ConstructorParam } from '../types.js'
import type { AppCradle } from '../di/container.js'

interface TemplateParams { id: string }

interface TemplateBody {
  name?:        string
  description?: string | null
  persona?:     string | null
  toolkits?:    { function_id: string }[]  // 已选工具函数列表
  toolkit_configs?: Record<string, Record<string, any>> | null
  skills?:      string[]
  isDefault?:   boolean
}

/** 将数据库中的可空唯一标记规范化为稳定的布尔 API 字段。 */
function serializeTemplate<T extends { isDefault: boolean | null }>(row: T): Omit<T, 'isDefault'> & { isDefault: boolean } {
  return { ...row, isDefault: row.isDefault === true }
}

function normalizeToolkitConfigs(
  value: unknown,
  allowedToolkitIds: Set<string>,
): Record<string, Record<string, any>> | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null

  const out: Record<string, Record<string, any>> = {}
  for (const [tkId, rawParams] of Object.entries(value as Record<string, unknown>)) {
    if (!allowedToolkitIds.has(tkId)) continue
    if (!rawParams || typeof rawParams !== 'object' || Array.isArray(rawParams)) continue

    const params: Record<string, any> = {}
    for (const [paramName, paramValue] of Object.entries(rawParams as Record<string, unknown>)) {
      if (paramValue === undefined || paramValue === null || paramValue === '') continue
      params[paramName] = paramValue
    }
    if (Object.keys(params).length > 0) out[tkId] = params
  }

  return Object.keys(out).length > 0 ? out : null
}

async function toolkitIdsForFunctions(toolkits: { function_id: string }[] | undefined | null): Promise<Set<string>> {
  const fnIds = (toolkits ?? []).map(t => t.function_id).filter(Boolean)
  if (fnIds.length === 0) return new Set()
  const rows = await db
    .select({ toolkit_id: agentToolkitFunctions.toolkit_id })
    .from(agentToolkitFunctions)
    .where(inArray(agentToolkitFunctions.id, fnIds))
  return new Set(rows.map(r => r.toolkit_id))
}

export default async function agentTemplateRoutes(
  fastify: FastifyInstance,
  options: { dependencies: Pick<AppCradle, 'agentRestartImpact'> },
): Promise<void> {
  const { requestAffectedAgentRestart } = options.dependencies.agentRestartImpact
  const auth = { onRequest: [fastify.authenticateAdminOrUser] }

  // ── 权限校验辅助：确保 person 只能操作自己创建的模版 ────────────────────────
  async function assertOwner(id: string, viewerKind: string, viewerId: string, reply: FastifyReply) {
    const row = await db.select({ id: agentTemplates.id, created_by: agentTemplates.created_by })
      .from(agentTemplates).where(eq(agentTemplates.id, id))
    if (!row[0]) { reply.code(404).send({ error: 'Not found' }); return null }
    if (viewerKind === 'person' && row[0].created_by !== viewerId) {
      reply.code(403).send({ error: 'Forbidden' }); return null
    }
    return row[0]
  }

  // GET /admin/agent-templates — 列表（按创建时间升序，含创建人名称）
  fastify.get(
    '/admin/agent-templates',
    auth,
    async (req) => {
      const { viewer } = req
      const creator = alias(users, 'creator')

      const query = db
        .select({
          id:              agentTemplates.id,
          name:            agentTemplates.name,
          description:     agentTemplates.description,
          persona:         agentTemplates.persona,
          toolkits:        agentTemplates.toolkits,
          toolkit_configs: agentTemplates.toolkit_configs,
          skills:          agentTemplates.skills,
          isDefault:       agentTemplates.isDefault,
          created_by:      agentTemplates.created_by,
          created_by_name: creator.name,
          created_at:      agentTemplates.created_at,
          updated_at:      agentTemplates.updated_at,
        })
        .from(agentTemplates)
        .leftJoin(creator, eq(agentTemplates.created_by, creator.id))
        .orderBy(asc(agentTemplates.created_at))

      // admin 和 person 都返回全量列表
      return (await query).map(serializeTemplate)
    }
  )

  // POST /admin/agent-templates — 创建
  fastify.post<{ Body: TemplateBody }>(
    '/admin/agent-templates',
    auth,
    async (req, reply) => {
      const { viewer } = req
      const { name, description, persona, toolkits, toolkit_configs, skills, isDefault } = req.body ?? {}
      if (!name?.trim()) return reply.code(400).send({ error: 'name is required' })

      // 名称全局唯一（admin 和 person 共用同一命名空间）
      const dupWhere = eq(agentTemplates.name, name.trim())

      const existing = await db
        .select({ id: agentTemplates.id })
        .from(agentTemplates)
        .where(dupWhere)
      if (existing.length > 0) return reply.code(409).send({ error: 'Template name already exists', error_code: 'TEMPLATE_NAME_DUPLICATE' })

      const id  = nanoid(21)
      const now = Date.now()
      const allowedToolkitIds = await toolkitIdsForFunctions(toolkits)
      await db.transaction(async (tx) => {
        // 新默认模版生效前先清除旧默认，唯一索引同时兜底并发写入。
        if (isDefault === true) {
          await tx.update(agentTemplates).set({ isDefault: null })
        }
        await tx.insert(agentTemplates).values({
          id,
          name:        name.trim(),
          description: description ?? null,
          persona:     persona     ?? null,
          toolkits:    toolkits    ?? [],
          toolkit_configs: normalizeToolkitConfigs(toolkit_configs, allowedToolkitIds),
          skills:      skills      ?? [],
          isDefault:   isDefault === true ? true : null,
          created_by:  viewer!.kind === 'person' ? viewer!.id : null,
          created_at:  now,
          updated_at:  now,
        })
      })

      const row = await db.select().from(agentTemplates).where(eq(agentTemplates.id, id))
      return reply.code(201).send(serializeTemplate(row[0]))
    }
  )

  // GET /admin/agent-templates/:id — 详情（admin 和 person 均可查看任意模版）
  fastify.get<{ Params: TemplateParams }>(
    '/admin/agent-templates/:id',
    auth,
    async (req, reply) => {
      const row = await db.select().from(agentTemplates).where(eq(agentTemplates.id, req.params.id))
      if (!row[0]) return reply.code(404).send({ error: 'Not found' })
      return serializeTemplate(row[0])
    }
  )

  // GET /admin/agent-templates/:id/toolkit-configs — 模板级工具参数默认值
  fastify.get<{ Params: TemplateParams }>(
    '/admin/agent-templates/:id/toolkit-configs',
    auth,
    async (req, reply) => {
      const tpl = (await db
        .select({ toolkits: agentTemplates.toolkits, toolkit_configs: agentTemplates.toolkit_configs })
        .from(agentTemplates)
        .where(eq(agentTemplates.id, req.params.id)))[0]
      if (!tpl) return reply.code(404).send({ error: 'Not found' })

      const selectedFnIds = (tpl.toolkits ?? []).map(t => t.function_id).filter(Boolean)
      if (selectedFnIds.length === 0) return { toolkits: [] }

      const fnRows = await db
        .select({ id: agentToolkitFunctions.id, toolkit_id: agentToolkitFunctions.toolkit_id })
        .from(agentToolkitFunctions)
        .where(inArray(agentToolkitFunctions.id, selectedFnIds))
      const toolkitIds = [...new Set(fnRows.map(r => r.toolkit_id))]
      if (toolkitIds.length === 0) return { toolkits: [] }

      const tkRows = await db
        .select({ id: agentToolkits.id, name: agentToolkits.name, source: agentToolkits.source })
        .from(agentToolkits)
        .where(inArray(agentToolkits.id, toolkitIds))
      const tkNameMap = new Map(tkRows.map(t => [t.id, t.name]))
      const tkSourceMap = new Map(tkRows.map(t => [t.id, t.source]))

      const toolkits = []
      const agnoToolkitIds = toolkitIds.filter(tkId => tkSourceMap.get(tkId) === 'agno')
      if (agnoToolkitIds.length > 0) {
        const reports = await db
          .select({
            toolkit_id:         agnoAgentToolReports.toolkit_id,
            constructor_params: agnoAgentToolReports.constructor_params,
            image_name:         agnoAgentToolReports.image_name,
            image_tag:          agnoAgentToolReports.image_tag,
            agno_version:       agnoAgentToolReports.agno_version,
            reported_at:        agnoAgentToolReports.reported_at,
          })
          .from(agnoAgentToolReports)
          .where(and(
            inArray(agnoAgentToolReports.toolkit_id, agnoToolkitIds),
            eq(agnoAgentToolReports.function_id, ''),
          ))
          .orderBy(desc(agnoAgentToolReports.reported_at))

        const reportByTk = new Map<string, typeof reports[0]>()
        for (const r of reports) {
          if (!reportByTk.has(r.toolkit_id)) reportByTk.set(r.toolkit_id, r)
        }

        for (const tkId of agnoToolkitIds) {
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
            values: tpl.toolkit_configs?.[tkId] ?? {},
          })
        }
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
              values: tpl.toolkit_configs?.[tkId] ?? {},
            })
          }
        }
      }

      return { toolkits }
    }
  )

  // PUT /admin/agent-templates/:id — 更新
  fastify.put<{ Params: TemplateParams; Body: TemplateBody }>(
    '/admin/agent-templates/:id',
    auth,
    async (req, reply) => {
      const { id } = req.params
      const { viewer } = req

      const owned = await assertOwner(id, viewer!.kind, viewer!.id, reply)
      if (!owned) return

      const { name, description, persona, toolkits, toolkit_configs, skills, isDefault } = req.body ?? {}

      // 名称全局唯一检查（排除自身）
      if (name?.trim()) {
        const dup = await db.select({ id: agentTemplates.id }).from(agentTemplates)
          .where(eq(agentTemplates.name, name.trim()))
        if (dup.length > 0 && dup[0].id !== id) return reply.code(409).send({ error: 'Template name already exists', error_code: 'TEMPLATE_NAME_DUPLICATE' })
      }

      const updates: Partial<typeof agentTemplates.$inferInsert> = { updated_at: Date.now() }
      if (name        !== undefined) updates.name        = name.trim()
      if (description !== undefined) updates.description = description
      if (persona     !== undefined) updates.persona     = persona
      if (toolkits    !== undefined) updates.toolkits    = toolkits
      if (toolkit_configs !== undefined || toolkits !== undefined) {
        const effectiveToolkits = toolkits !== undefined
          ? toolkits
          : (await db.select({ toolkits: agentTemplates.toolkits }).from(agentTemplates).where(eq(agentTemplates.id, id)))[0]?.toolkits ?? []
        const effectiveConfigs = toolkit_configs !== undefined
          ? toolkit_configs
          : (await db.select({ toolkit_configs: agentTemplates.toolkit_configs }).from(agentTemplates).where(eq(agentTemplates.id, id)))[0]?.toolkit_configs ?? null
        const allowedToolkitIds = await toolkitIdsForFunctions(effectiveToolkits)
        updates.toolkit_configs = normalizeToolkitConfigs(effectiveConfigs, allowedToolkitIds)
      }
      if (skills      !== undefined) updates.skills      = skills
      if (isDefault   !== undefined) updates.isDefault   = isDefault ? true : null

      if (isDefault === true) {
        await db.transaction(async (tx) => {
          // 切换默认模版时先清除旧值，再在同一事务中设置目标模版。
          await tx.update(agentTemplates).set({ isDefault: null })
          await tx.update(agentTemplates).set(updates).where(eq(agentTemplates.id, id))
        })
      } else {
        await db.update(agentTemplates).set(updates).where(eq(agentTemplates.id, id))
      }
      const row = await db.select().from(agentTemplates).where(eq(agentTemplates.id, id))

      // 模版变更后，登记使用该模版的 Agent 自动重启任务
      void requestAffectedAgentRestart([{ type: 'template', templateId: id }])

      return serializeTemplate(row[0])
    }
  )

  // DELETE /admin/agent-templates/:id — 删除
  fastify.delete<{ Params: TemplateParams }>(
    '/admin/agent-templates/:id',
    auth,
    async (req, reply) => {
      const { id } = req.params
      const { viewer } = req

      const owned = await assertOwner(id, viewer!.kind, viewer!.id, reply)
      if (!owned) return

      await db.delete(agentTemplates).where(eq(agentTemplates.id, id))
      return reply.code(204).send()
    }
  )
}
