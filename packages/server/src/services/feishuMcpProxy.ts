/**
 * 飞书远程 MCP 代理服务。
 *
 * 服务端根据 Agent 绑定关系选择飞书应用，并使用该应用的 TAT 调用飞书官方 MCP。
 */
import { and, eq } from 'drizzle-orm'
import type { Db } from '../db/index.js'
import { channelBindings } from '../db/schema.js'
import type { FeishuAppCredentials, FeishuTenantTokenService } from './feishuTenantToken.js'

/** 飞书 MCP 代理服务依赖。 */
export interface FeishuMcpProxyServiceDependencies {
  database: Db
  feishuTenantToken: FeishuTenantTokenService
}

const FEISHU_MCP_URL = 'https://mcp.feishu.cn/mcp'
const FEISHU_MCP_TIMEOUT_MS = 60_000
/** TODO: 部署时配置飞书文档应用凭据。 */
const DEFAULT_DOCUMENT_FEISHU_APP_ID = process.env.SABIO_FEISHU_DOC_APP_ID?.trim() ?? ''
const DEFAULT_DOCUMENT_FEISHU_APP_SECRET = process.env.SABIO_FEISHU_DOC_APP_SECRET?.trim() ?? ''
/** TODO: 是否优先使用 Agent 自己绑定的飞书应用；关闭后始终使用默认文档应用。 */
const PREFER_AGENT_BOUND_FEISHU_APP = false

/** 飞书远程 MCP 当前公开的全部工具。 */
export const ALL_FEISHU_MCP_TOOLS = [
  'search-user',
  'get-user',
  'fetch-file',
  'search-doc',
  // 'create-doc',
  'fetch-doc',
  // 'update-doc',
  'list-docs',
  'get-comments',
  // 'add-comments',
] as const

/** 代理到飞书 MCP 时允许透传的会话请求头。 */
const FORWARDED_REQUEST_HEADERS = ['mcp-session-id', 'mcp-protocol-version'] as const

/** 飞书 MCP 代理结果。 */
export interface FeishuMcpProxyResponse {
  status: number
  body: string
  headers: Record<string, string>
}

export function createFeishuMcpProxyService(dependencies: FeishuMcpProxyServiceDependencies) {
  const db = dependencies.database
  /** 读取 Agent 绑定的飞书应用；没有有效绑定时使用默认文档应用。 */
  async function resolveAgentFeishuApp(agentId: string): Promise<FeishuAppCredentials> {
    if (PREFER_AGENT_BOUND_FEISHU_APP) {
      const binding = (await db
        .select({ appId: channelBindings.external_id, config: channelBindings.config })
        .from(channelBindings)
        .where(and(
          eq(channelBindings.owner_type, 'agent'),
          eq(channelBindings.owner_id, agentId),
          eq(channelBindings.channel, 'feishu'),
        ))
        .limit(1))[0]

      const boundSecret = typeof binding?.config?.appSecret === 'string'
        ? binding.config.appSecret.trim()
        : ''
      if (binding?.appId?.trim() && boundSecret) {
        return { appId: binding.appId.trim(), appSecret: boundSecret }
      }
    }

    return {
      appId: DEFAULT_DOCUMENT_FEISHU_APP_ID,
      appSecret: DEFAULT_DOCUMENT_FEISHU_APP_SECRET,
    }
  }

  /** 使用选定飞书应用的 TAT 转发 MCP JSON-RPC 请求。 */
  async function proxyFeishuMcpRequest(
    credentials: FeishuAppCredentials,
    body: unknown,
    incomingHeaders: Record<string, string | string[] | undefined>,
  ): Promise<FeishuMcpProxyResponse> {
    const firstResponse = await sendFeishuMcpRequest(credentials, body, incomingHeaders)
    if (!isFeishuCredentialFailure(firstResponse)) return firstResponse

    dependencies.feishuTenantToken.invalidateFeishuTenantAccessToken(credentials.appId)
    return sendFeishuMcpRequest(credentials, body, incomingHeaders)
  }

  /** 发送一次飞书 MCP 请求，并统一覆盖认证和工具白名单请求头。 */
  async function sendFeishuMcpRequest(
    credentials: FeishuAppCredentials,
    body: unknown,
    incomingHeaders: Record<string, string | string[] | undefined>,
  ): Promise<FeishuMcpProxyResponse> {
    const tenantAccessToken = await dependencies.feishuTenantToken.getFeishuTenantAccessToken(credentials)
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
      'X-Lark-MCP-TAT': tenantAccessToken,
      'X-Lark-MCP-Allowed-Tools': ALL_FEISHU_MCP_TOOLS.join(','),
    }
    for (const headerName of FORWARDED_REQUEST_HEADERS) {
      const value = incomingHeaders[headerName]
      const normalized = Array.isArray(value) ? value[0] : value
      if (normalized) headers[headerName] = normalized
    }

    const response = await fetch(FEISHU_MCP_URL, {
      method: 'POST',
      headers,
      body: JSON.stringify(body ?? {}),
      signal: AbortSignal.timeout(FEISHU_MCP_TIMEOUT_MS),
    })
    const responseBody = await response.text()
    const responseHeaders: Record<string, string> = {}
    for (const headerName of ['content-type', 'mcp-session-id', 'mcp-protocol-version']) {
      const value = response.headers.get(headerName)
      if (value) responseHeaders[headerName] = value
    }
    return { status: response.status, body: responseBody, headers: responseHeaders }
  }

  /** 判断飞书响应是否表示 TAT 无效或已过期。 */
  function isFeishuCredentialFailure(response: FeishuMcpProxyResponse): boolean {
    if (response.status === 401) return true
    try {
      const payload = JSON.parse(response.body) as { error?: { code?: number } }
      return payload.error?.code === -32003 || payload.error?.code === -32011
    } catch {
      return false
    }
  }

  return {
    ALL_FEISHU_MCP_TOOLS,
    resolveAgentFeishuApp,
    proxyFeishuMcpRequest,
  }
}

/** 飞书 MCP 代理服务类型。 */
export type FeishuMcpProxyService = ReturnType<typeof createFeishuMcpProxyService>
