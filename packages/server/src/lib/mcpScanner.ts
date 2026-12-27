/**
 * MCP Server 工具扫描器
 * 连接 MCP Server，拉取 tools/list，写入 agent_toolkit_functions + mcp_tool_reports
 */
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { SSEClientTransport } from '@modelcontextprotocol/sdk/client/sse.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { eq, and, inArray, sql } from 'drizzle-orm'
import { nanoid } from 'nanoid'
import db from '../db/index.js'
import { agentToolkitFunctions, mcpServers, mcpToolReports } from '../db/schema.js'
import { getServiceContainer } from '../di/serviceContainer.js'
import type { EnvVarItem, PresetVarContext } from '../services/presetEnvVars.js'

const SCAN_TIMEOUT_MS = 10_000

export interface ScanTarget {
  serverId:  string
  toolkitId: string
  transport: 'sse' | 'streamable-http'
  url:       string
  envVars?:  EnvVarItem[] | null
  /** 扫描时可用的预设变量上下文 */
  context?:  PresetVarContext
}

/**
 * 后台异步扫描，不抛异常
 */
export function scanMcpServerAsync(target: ScanTarget): void {
  scanMcpServer(target).catch(err => {
    console.error(`[mcpScanner] scan failed server=${target.serverId}:`, err?.message ?? err)
  })
}

export async function scanMcpServer(target: ScanTarget): Promise<void> {
  const { serverId, toolkitId, transport, url } = target
  console.log(`[mcpScanner] start scan server=${serverId} url=${url}`)

  const startedAt = Date.now()
  await db.update(mcpServers)
    .set({
      scan_state: {
        status: 'running',
        error_message: null,
        error_detail: null,
        started_at: startedAt,
        finished_at: null,
      },
      updated_at: startedAt,
    })
    .where(eq(mcpServers.id, serverId))

  const client = new Client({ name: 'sabio-scanner', version: '1.0.0' })

  // 解析 env_vars，将所有配置项全部作为请求 headers（用户自行决定配哪些 key）
  const { resolveEnvVars } = getServiceContainer().resolve('presetEnvVars')
  const extraHeaders = resolveEnvVars(target.envVars, target.context ?? {})

  let mcpTransport
  const urlObj = new URL(url)
  if (transport === 'sse') {
    mcpTransport = new SSEClientTransport(urlObj, {
      requestInit: { headers: extraHeaders },
      eventSourceInit: { fetch: (u, init) => fetch(u, { ...init, headers: { ...(init?.headers ?? {}), ...extraHeaders } }) },
    })
  } else {
    mcpTransport = new StreamableHTTPClientTransport(urlObj, {
      requestInit: { headers: extraHeaders },
    })
  }

  // 超时控制
  const timer = setTimeout(() => {
    client.close().catch(() => {})
  }, SCAN_TIMEOUT_MS)

  try {
    await client.connect(mcpTransport)
    const result = await client.listTools()
    clearTimeout(timer)

    const tools = result.tools ?? []
    console.log(`[mcpScanner] server=${serverId} found ${tools.length} tools`)

    if (tools.length === 0) return

    // 写入 agent_toolkit_functions（同名不覆盖：onDuplicateKeyUpdate no-op）
    await db.insert(agentToolkitFunctions)
      .values(tools.map(tool => ({
        id:          nanoid(),
        toolkit_id:  toolkitId,
        name:        tool.name,
        description: tool.description?.trim() ?? null,
        enabled:     1,
      })))
      .onDuplicateKeyUpdate({ set: { description: sql`description` } }) // no-op（保留现有值）

    // 查出写入后的 function id
    const fnRows = await db.select({ id: agentToolkitFunctions.id, name: agentToolkitFunctions.name })
      .from(agentToolkitFunctions)
      .where(and(
        eq(agentToolkitFunctions.toolkit_id, toolkitId),
        inArray(agentToolkitFunctions.name, tools.map(t => t.name)),
      ))
    const fnIdByName = new Map(fnRows.map(r => [r.name, r.id]))

    // 写入 mcp_tool_reports（function 级关联，增量合并）
    const now = Date.now()
    for (const tool of tools) {
      const fnId = fnIdByName.get(tool.name)
      if (!fnId) continue
      await db.insert(mcpToolReports)
        .values({ id: nanoid(), toolkit_id: toolkitId, function_id: fnId, server_id: serverId, reported_at: now })
        .onDuplicateKeyUpdate({ set: { reported_at: sql`reported_at` } }) // no-op
    }

    console.log(`[mcpScanner] done server=${serverId} saved ${fnRows.length} functions`)
    await db.update(mcpServers)
      .set({
        scan_state: {
          status: 'success',
          error_message: null,
          error_detail: null,
          started_at: startedAt,
          finished_at: Date.now(),
        },
        updated_at: Date.now(),
      })
      .where(eq(mcpServers.id, serverId))
  } catch (err) {
    clearTimeout(timer)
    const { message, detail } = formatScanError(err)
    await db.update(mcpServers)
      .set({
        scan_state: {
          status: 'failed',
          error_message: message,
          error_detail: detail,
          started_at: startedAt,
          finished_at: Date.now(),
        },
        updated_at: Date.now(),
      })
      .where(eq(mcpServers.id, serverId))
    throw err
  } finally {
    client.close().catch(() => {})
  }
}

function formatScanError(err: unknown): { message: string; detail: string } {
  const fallback = 'MCP scan failed'
  if (err instanceof Error) {
    return {
      message: (err.message || fallback).slice(0, 512),
      detail: (err.stack || err.message || fallback).slice(0, 8000),
    }
  }
  if (typeof err === 'string') return { message: err.slice(0, 512), detail: err.slice(0, 8000) }
  try {
    const json = JSON.stringify(err)
    return { message: (json || fallback).slice(0, 512), detail: (json || fallback).slice(0, 8000) }
  } catch {
    return { message: fallback, detail: fallback }
  }
}
