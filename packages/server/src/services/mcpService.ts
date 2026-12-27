/**
 * MCP Server 注册服务
 *
 * 将原本散落在 mcpServers.ts 路由里的核心业务逻辑抽出，
 * 供管理后台页面上传（admin JWT）和 wfe 启动上报（agent token）共同调用。
 */
import { eq, and, inArray, sql } from 'drizzle-orm'
import { nanoid } from 'nanoid'
import type { Db } from '../db/index.js'
import { mcpServers, mcpToolReports, agentToolkits, agentToolkitFunctions } from '../db/schema.js'
import { scanMcpServerAsync } from '../lib/mcpScanner.js'
import type { EnvVarItem, PresetEnvVarsService } from './presetEnvVars.js'

/** @deprecated 请使用 EnvVarItem，此类型别名仅为向后兼容保留 */
export type EnvVar = EnvVarItem
export type { EnvVarItem }

/** MCP 参数配置表单提供的额外操作。 */
export interface McpExtraAction {
  label: string
  method: 'POST'
  url: string
}

export interface McpToolItem {
  name: string
  description?: string
}

export interface UpsertMcpServerOptions {
  /** toolkit id（已存在）；与 toolkitName 二选一 */
  toolkitId?: string
  /** toolkit 名称（不存在时自动创建）；与 toolkitId 二选一 */
  toolkitName?: string
  version?: string
  description?: string
  transport: 'sse' | 'streamable-http'
  url: string
  envVars?: EnvVar[]
  /** undefined 保留已有配置，null 显式移除已入库的操作。 */
  extraAction?: McpExtraAction | null
  /**
   * 直接传入工具列表写库，跳过网络扫描。
   * 与 triggerScan 互斥：传了 tools 则不触发扫描。
   */
  tools?: McpToolItem[]
  /** 是否触发后台扫描（拉取 tools/list 写入 functions 表），默认 true；传入 tools 时忽略此项 */
  triggerScan?: boolean
  /** buildPresetContext 所需的 Authorization header（可选） */
  authHeader?: string
}

export interface UpsertMcpServerResult {
  toolkitId: string
  serverId: string
  isNew: boolean
}

/** MCP Server 注册服务依赖。 */
export interface McpServiceDependencies {
  database: Db
  presetEnvVars: PresetEnvVarsService
}

/** 创建 MCP Server 注册服务。 */
export function createMcpService(dependencies: McpServiceDependencies) {
  const db = dependencies.database
  const { buildPresetContext } = dependencies.presetEnvVars

  /**
   * 确保 toolkit 存在并返回其 id。
   * - 传 toolkitId：直接验证存在性
   * - 传 toolkitName：按 name+source='mcp' 查找或新建
   */
  async function ensureToolkit(opts: {
    toolkitId?: string
    toolkitName?: string
  }): Promise<string> {
    const { toolkitId, toolkitName } = opts

    if (toolkitId?.trim()) {
      const tk = await db.select({ id: agentToolkits.id })
        .from(agentToolkits).where(eq(agentToolkits.id, toolkitId.trim())).limit(1)
      if (!tk[0]) throw new Error(`toolkit not found: ${toolkitId}`)
      return tk[0].id
    }

    if (!toolkitName?.trim()) throw new Error('toolkitId or toolkitName is required')
    const name = toolkitName.trim()
    const existing = await db.select({ id: agentToolkits.id })
      .from(agentToolkits)
      .where(and(eq(agentToolkits.name, name), eq(agentToolkits.source, 'mcp')))
      .limit(1)
    if (existing[0]) return existing[0].id

    const id = nanoid()
    await db.insert(agentToolkits).values({ id, name, source: 'mcp', enabled: 1 })
    return id
  }

  /**
   * 按 (transport, url, command='', version) 去重 upsert mcp_servers。
   * 已存在 → 更新 env_vars / description，返回已有 id，isNew=false
   * 不存在 → 新建，返回新 id，isNew=true
   */
  async function upsertMcpServer(opts: {
    version: string
    description?: string
    transport: 'sse' | 'streamable-http'
    url: string
    envVars?: EnvVar[]
    extraAction?: McpExtraAction | null
  }): Promise<{ id: string; isNew: boolean }> {
    const { version, description, transport, url, envVars, extraAction } = opts
    const now = Date.now()

    const existing = await db.select({ id: mcpServers.id })
      .from(mcpServers)
      .where(and(
        eq(mcpServers.transport, transport),
        eq(mcpServers.url, url),
        eq(mcpServers.command, ''),
        eq(mcpServers.version, version),
      ))
      .limit(1)

    if (existing[0]) {
      const updates: Partial<typeof mcpServers.$inferInsert> = { updated_at: now }
      if (envVars !== undefined) updates.env_vars = envVars
      if (extraAction !== undefined) updates.extra_action = extraAction
      if (description !== undefined) updates.description = description?.trim() ?? null
      await db.update(mcpServers).set(updates).where(eq(mcpServers.id, existing[0].id))
      return { id: existing[0].id, isNew: false }
    }

    const id = nanoid()
    await db.insert(mcpServers).values({
      id,
      version: version.trim(),
      description: description?.trim() ?? null,
      transport,
      command: '',
      url: url.trim(),
      env_vars: envVars ?? null,
      extra_action: extraAction ?? null,
      enabled: 1,
      created_at: now,
      updated_at: now,
    })
    return { id, isNew: true }
  }

  /**
   * upsert mcp_tool_reports（toolkit 级关联，function_id=''）
   */
  async function upsertMcpToolReport(toolkitId: string, serverId: string): Promise<void> {
    await db.insert(mcpToolReports)
      .values({ id: nanoid(), toolkit_id: toolkitId, function_id: '', server_id: serverId, reported_at: Date.now() })
      .onDuplicateKeyUpdate({ set: { reported_at: sql`VALUES(reported_at)` } })
  }

  /**
   * 将调用方直接提供的 tools 列表写入 agent_toolkit_functions + mcp_tool_reports（function 级）。
   * 与 mcpScanner 的写库逻辑等价，但跳过网络连接步骤。
   * description 有变化时刷新（UPDATE）。
   */
  async function saveToolFunctions(
    toolkitId: string,
    serverId: string,
    tools: McpToolItem[],
  ): Promise<void> {
    if (tools.length === 0) return

    // upsert agent_toolkit_functions：description 有变化时刷新
    await db.insert(agentToolkitFunctions)
      .values(tools.map(t => ({
        id: nanoid(),
        toolkit_id: toolkitId,
        name: t.name.trim(),
        description: t.description?.trim() ?? null,
        enabled: 1,
      })))
      .onDuplicateKeyUpdate({ set: { description: sql`VALUES(description)` } })

    // 查出写入后的 function id
    const fnRows = await db.select({ id: agentToolkitFunctions.id, name: agentToolkitFunctions.name })
      .from(agentToolkitFunctions)
      .where(and(
        eq(agentToolkitFunctions.toolkit_id, toolkitId),
        inArray(agentToolkitFunctions.name, tools.map(t => t.name.trim())),
      ))
    const fnIdByName = new Map(fnRows.map(r => [r.name, r.id]))

    // upsert mcp_tool_reports（function 级关联）
    const now = Date.now()
    for (const t of tools) {
      const fnId = fnIdByName.get(t.name.trim())
      if (!fnId) continue
      await db.insert(mcpToolReports)
        .values({ id: nanoid(), toolkit_id: toolkitId, function_id: fnId, server_id: serverId, reported_at: now })
        .onDuplicateKeyUpdate({ set: { reported_at: sql`VALUES(reported_at)` } })
    }
  }

  /**
   * 完整流程：确保 toolkit → upsert server → upsert report → 写入 tools 或触发扫描
   *
   * 优先级：传入 tools → 直接写库；否则按 triggerScan 决定是否发起网络扫描。
   */
  async function registerMcpServer(opts: UpsertMcpServerOptions): Promise<UpsertMcpServerResult> {
    const {
      toolkitId: rawToolkitId,
      toolkitName,
      version = '',
      description,
      transport,
      url,
      envVars,
      extraAction,
      tools,
      triggerScan = true,
      authHeader,
    } = opts

    const toolkitId = await ensureToolkit({ toolkitId: rawToolkitId, toolkitName })
    const { id: serverId, isNew } = await upsertMcpServer({ version, description, transport, url, envVars, extraAction })
    await upsertMcpToolReport(toolkitId, serverId)

    if (tools && tools.length > 0) {
      // 调用方已提供 tools 列表，直接写库，无需网络扫描
      await saveToolFunctions(toolkitId, serverId, tools)
    } else if (triggerScan && (transport === 'sse' || transport === 'streamable-http') && url.trim()) {
      const context = await buildPresetContext(null, authHeader)
      scanMcpServerAsync({ serverId, toolkitId, transport, url: url.trim(), envVars, context })
    }

    return { toolkitId, serverId, isNew }
  }

  return {
    registerMcpServer,
  }
}

/** MCP Server 注册服务公开 API。 */
export type McpService = ReturnType<typeof createMcpService>
