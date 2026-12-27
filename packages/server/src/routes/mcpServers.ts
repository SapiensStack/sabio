/**
 * MCP Server 管理接口（admin/person 管理后台 JWT 认证）
 *
 * GET    /api/admin/mcp-servers               列表
 * GET    /api/admin/mcp-servers/:id           单条
 * POST   /api/admin/mcp-servers               新增（关联 toolkit）
 * PUT    /api/admin/mcp-servers/by-toolkit/:toolkitId  编辑（更新连接配置 + env_vars）
 * PUT    /api/admin/mcp-servers/:id           直接更新指定 server
 * POST   /api/admin/mcp-servers/:id/scan      手动触发一次工具扫描（可传临时 env_vars）
 * PUT    /api/admin/mcp-servers/:id/enabled   启用/禁用
 * DELETE /api/admin/mcp-servers/:id           删除
 *
 * 核心业务逻辑已抽至 services/mcpService.ts，本文件只负责 HTTP 层。
 */
import type { FastifyInstance } from 'fastify'
import { eq, and, inArray, sql } from 'drizzle-orm'
import { nanoid } from 'nanoid'
import db from '../db/index.js'
import { mcpServers, mcpToolReports, agentToolkits } from '../db/schema.js'
import type { EnvVar, McpExtraAction } from '../services/mcpService.js'
import { scanMcpServerAsync } from '../lib/mcpScanner.js'
import type { AppCradle } from '../di/container.js'

// ── 类型定义 ──────────────────────────────────────────────

interface McpServerBody {
  toolkit_id?: string
  toolkit_name?: string
  name?: string
  version?: string
  description?: string
  transport?: 'sse' | 'streamable-http'
  url?: string
  env_vars?: EnvVar[]
  extraAction?: McpExtraAction
  enabled?: boolean
}

interface McpScanBody {
  env_vars?: EnvVar[]
}

// ── 路由 ──────────────────────────────────────────────────

export default async function mcpServerRoutes(
  fastify: FastifyInstance,
  options: { dependencies: Pick<AppCradle, 'mcpService' | 'agentRestartImpact' | 'presetEnvVars'> },
): Promise<void> {
  const { registerMcpServer } = options.dependencies.mcpService
  const { requestAffectedAgentRestart } = options.dependencies.agentRestartImpact
  const { buildPresetContext } = options.dependencies.presetEnvVars
  const auth = { onRequest: [fastify.authenticateAdminOrUser] }

  // ── GET /admin/mcp-servers ─────────────────────────────────────────────────
  fastify.get('/admin/mcp-servers', auth, async () => {
    const rows = await db.select().from(mcpServers).orderBy(mcpServers.created_at)
    return rows.map(r => ({ ...r, enabled: r.enabled === 1 }))
  })

  // ── GET /admin/mcp-servers/:id ─────────────────────────────────────────────
  fastify.get<{ Params: { id: string } }>('/admin/mcp-servers/:id', auth, async (req, reply) => {
    const row = await db.select().from(mcpServers).where(eq(mcpServers.id, req.params.id)).limit(1)
    if (!row[0]) return reply.code(404).send({ error: 'not found' })
    return { ...row[0], enabled: row[0].enabled === 1 }
  })

  // ── POST /admin/mcp-servers ────────────────────────────────────────────────
  fastify.post<{ Body: McpServerBody }>(
    '/admin/mcp-servers',
    auth,
    async (req, reply) => {
      const body = req.body ?? {}
      const { toolkit_id, toolkit_name, version = '', description, transport, url = '', env_vars, extraAction } = body

      if (!transport)  return reply.code(400).send({ error: 'transport is required' })
      if (!url.trim()) return reply.code(400).send({ error: 'url is required' })

      try {
        const result = await registerMcpServer({
          toolkitId:   toolkit_id,
          toolkitName: toolkit_name,
          version,
          description,
          transport,
          url,
          envVars:     env_vars,
          extraAction,
          triggerScan: true,
          authHeader:  req.headers['authorization'] as string | undefined,
        })
        // MCP Server 创建后，触发关联工具的 Agent 重启
        void requestAffectedAgentRestart([{ type: 'mcp-server', serverId: result.serverId }])
        return reply.code(201).send({ id: result.serverId, ok: true })
      } catch (err: any) {
        if (err?.message?.includes('toolkit not found'))     return reply.code(400).send({ error: err.message })
        if (err?.message?.includes('toolkitId or toolkit')) return reply.code(400).send({ error: err.message })
        throw err
      }
    }
  )

  // ── PUT /admin/mcp-servers/by-toolkit/:toolkitId ───────────────────────────
  fastify.put<{ Params: { toolkitId: string }; Body: McpServerBody }>(
    '/admin/mcp-servers/by-toolkit/:toolkitId',
    auth,
    async (req, reply) => {
      const { toolkitId } = req.params
      const body = req.body ?? {}
      const { name, version = '', description, transport, url = '', env_vars, extraAction } = body

      if (!transport)  return reply.code(400).send({ error: 'transport is required' })
      if (!url.trim()) return reply.code(400).send({ error: 'url is required' })

      // 名称有变更时更新 toolkit
      if (name?.trim()) {
        await db.update(agentToolkits).set({ name: name.trim() }).where(eq(agentToolkits.id, toolkitId))
      }

      try {
        const result = await registerMcpServer({
          toolkitId,
          version,
          description,
          transport,
          url,
          envVars:     env_vars,
          extraAction,
          triggerScan: true,
          authHeader:  req.headers['authorization'] as string | undefined,
        })
        // toolkit 配置更新后，触发使用该 toolkit 的 Agent 重启
        void requestAffectedAgentRestart([{ type: 'toolkit', toolkitIds: [toolkitId] }])
        return { ok: true, server_id: result.serverId }
      } catch (err: any) {
        if (err?.message?.includes('toolkit not found')) return reply.code(404).send({ error: err.message })
        throw err
      }
    }
  )

  // ── PUT /admin/mcp-servers/:id ─────────────────────────────────────────────
  fastify.put<{ Params: { id: string }; Body: McpServerBody }>(
    '/admin/mcp-servers/:id',
    auth,
    async (req, reply) => {
      const { id } = req.params
      const body = req.body ?? {}
      const { description, env_vars, extraAction } = body

      const existing = await db.select().from(mcpServers).where(eq(mcpServers.id, id)).limit(1)
      if (!existing[0]) return reply.code(404).send({ error: 'MCP Server not found' })

      const updates: Partial<typeof mcpServers.$inferInsert> = { updated_at: Date.now() }
      if (description !== undefined) updates.description = description?.trim() ?? null
      if (env_vars    !== undefined) updates.env_vars    = env_vars
      if (extraAction !== undefined) updates.extra_action = extraAction

      await db.update(mcpServers).set(updates).where(eq(mcpServers.id, id))
      // MCP Server 配置更新后，触发关联工具的 Agent 重启
      void requestAffectedAgentRestart([{ type: 'mcp-server', serverId: id }])
      return { ok: true }
    }
  )

  // ── POST /admin/mcp-servers/:id/scan ──────────────────────────────────────
  fastify.post<{ Params: { id: string }; Body: McpScanBody }>(
    '/admin/mcp-servers/:id/scan',
    auth,
    async (req, reply) => {
      const { id } = req.params
      const body = req.body ?? {}

      const server = (await db.select().from(mcpServers).where(eq(mcpServers.id, id)).limit(1))[0]
      if (!server) return reply.code(404).send({ error: 'MCP Server not found' })
      if (server.transport !== 'sse' && server.transport !== 'streamable-http') {
        return reply.code(400).send({ error: 'Only SSE and Streamable HTTP MCP servers can be scanned' })
      }
      if (!server.url.trim()) return reply.code(400).send({ error: 'MCP Server URL is empty' })

      const report = (await db
        .select({ toolkit_id: mcpToolReports.toolkit_id })
        .from(mcpToolReports)
        .where(and(eq(mcpToolReports.server_id, id), eq(mcpToolReports.function_id, '')))
        .limit(1))[0]
      if (!report) return reply.code(400).send({ error: 'MCP Server is not linked to a toolkit' })

      const context = await buildPresetContext(null, req.headers['authorization'] as string | undefined)
      scanMcpServerAsync({
        serverId: id,
        toolkitId: report.toolkit_id,
        transport: server.transport,
        url: server.url.trim(),
        envVars: body.env_vars ?? server.env_vars ?? [],
        context,
      })

      return { ok: true, toolkitId: report.toolkit_id, serverId: id }
    }
  )

  // ── PUT /admin/mcp-servers/:id/enabled ────────────────────────────────────
  fastify.put<{ Params: { id: string }; Body: { enabled: boolean } }>(
    '/admin/mcp-servers/:id/enabled',
    auth,
    async (req, reply) => {
      const { id } = req.params
      const { enabled } = req.body ?? {}
      if (typeof enabled !== 'boolean') return reply.code(400).send({ error: 'enabled (boolean) required' })

      await db.update(mcpServers).set({ enabled: enabled ? 1 : 0, updated_at: Date.now() }).where(eq(mcpServers.id, id))

      // 同步关联 toolkit 的 enabled 状态
      const reports = await db.select({ toolkit_id: mcpToolReports.toolkit_id })
        .from(mcpToolReports)
        .where(and(eq(mcpToolReports.server_id, id), eq(mcpToolReports.function_id, '')))
      const tkIds = [...new Set(reports.map(r => r.toolkit_id))]
      if (tkIds.length) {
        await db.update(agentToolkits)
          .set({ enabled: enabled ? 1 : 0 })
          .where(inArray(agentToolkits.id, tkIds))
      }

      // MCP Server 启用/禁用后，触发关联工具的 Agent 重启
      void requestAffectedAgentRestart([{ type: 'mcp-server', serverId: id }])
      return { ok: true }
    }
  )

  // ── DELETE /admin/mcp-servers/:id ─────────────────────────────────────────
  fastify.delete<{ Params: { id: string } }>(
    '/admin/mcp-servers/:id',
    auth,
    async (req, reply) => {
      const { id } = req.params

      const reports = await db.select({ toolkit_id: mcpToolReports.toolkit_id })
        .from(mcpToolReports)
        .where(and(eq(mcpToolReports.server_id, id), eq(mcpToolReports.function_id, '')))
      const tkIds = [...new Set(reports.map(r => r.toolkit_id))]

      await db.delete(mcpToolReports).where(eq(mcpToolReports.server_id, id))

      for (const tkId of tkIds) {
        const remaining = await db.select({ id: mcpToolReports.id })
          .from(mcpToolReports)
          .where(and(eq(mcpToolReports.toolkit_id, tkId), eq(mcpToolReports.function_id, '')))
          .limit(1)
        if (!remaining.length) {
          await db.delete(agentToolkits).where(eq(agentToolkits.id, tkId))
        }
      }

      await db.delete(mcpServers).where(eq(mcpServers.id, id))
      // MCP Server 删除后，触发关联工具的 Agent 重启（使用已查出的 tkIds）
      if (tkIds.length) void requestAffectedAgentRestart([{ type: 'toolkit', toolkitIds: tkIds }])
      return { ok: true }
    }
  )
}
