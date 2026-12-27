/**
 * WFE 启动上报接口（agent token 认证）
 *
 * POST /api/wfe/report-mcp    — 上报 WFE MCP Server 信息，注册到工具市场
 * POST /api/wfe/report-skills — 上报 WFE Skills 压缩包，注册到技能市场
 */
import type { FastifyInstance } from 'fastify'
import type { McpToolItem } from '../services/mcpService.js'
import type { EnvVarItem } from '../services/presetEnvVars.js'
import db from '../db/index.js'
import { admins, users } from '../db/schema.js'
import { and, eq, isNull } from 'drizzle-orm'
import { getPublicBaseUrl } from '../utils/publicBaseUrl.js'
import type { AppCradle } from '../di/container.js'

// ── 类型定义 ──────────────────────────────────────────────

interface ReportMcpBody {
  /** runtime 名称，固定为 "wfe" */
  runtime: string
  /** wfe 版本号，来自 package.json */
  version: string
  /** wfe MCP endpoint，如 http://host:3201/mcp */
  mcpUrl: string
  /** transport 类型，wfe 使用 streamable-http */
  transport: 'sse' | 'streamable-http'
  /** wfe 静态提供的工具列表，直接写库，不触发网络扫描 */
  tools?: McpToolItem[]
  /** MCP server 环境变量配置，用于运行时注入 header（如 x-api-token → AGENT_TOKEN） */
  envVars?: EnvVarItem[]
  /**
   * wfe 对外服务的 base URL（http://host:port），由 wfe 启动时上报。
   * sabio 持久化到 system_configs，用于 /wfe/* 反向代理，替代 SABIO_WFE_URL 环境变量。
   */
  wfeUrl: string
  /** wfe 对外公开访问的 base URL，用于浏览器端 iframe 加载 */
  wfePublicUrl?: string
}

interface ReportSkillBody {
  /** runtime 名称，固定为 "wfe" */
  runtime: string
  /** skill 压缩包，base64 编码 */
  archiveBase64: string
  /** 压缩包格式扩展名，如 .zip */
  ext: string
}

interface VerifyAdminViewerBody {
  viewerId?: string
  viewerKind?: 'admin' | 'person'
}

interface VerifyAdminTokenBody {
  token?: string
}

function getSabioPreviewBaseUrl(): string | undefined {
  try {
    return `${getPublicBaseUrl()}/preview`
  } catch (err) {
    console.warn(`[wfe/report-mcp] failed to build sabio preview base url: ${(err as Error).message}`)
    return undefined
  }
}

// ── 路由 ──────────────────────────────────────────────────

export default async function wfeReportRoutes(
  fastify: FastifyInstance,
  options: { dependencies: Pick<AppCradle, 'mcpService' | 'skillService' | 'wfeConfigService'> },
): Promise<void> {
  const { registerMcpServer } = options.dependencies.mcpService
  const { registerSkillFromArchive } = options.dependencies.skillService
  const { saveWfeUrl, saveWfePublicUrl, getTaskLibraryPath } = options.dependencies.wfeConfigService
  const authAgent = { onRequest: [fastify.authenticate] }

  fastify.post<{ Body: VerifyAdminViewerBody }>(
    '/wfe/admin-viewer/verify',
    authAgent,
    async (req, reply) => {
      const viewerId = req.body?.viewerId?.trim()
      const viewerKind = req.body?.viewerKind
      if (!viewerId) return reply.code(400).send({ error: 'viewerId is required' })
      if (viewerKind !== 'admin' && viewerKind !== 'person') {
        return reply.code(400).send({ error: 'viewerKind must be admin or person' })
      }

      if (viewerKind === 'admin') {
        const row = (await db.select({ id: admins.id }).from(admins).where(eq(admins.id, viewerId)))[0]
        if (!row) return reply.code(404).send({ error: 'admin viewer not found' })
        return { ok: true, viewerId, viewerKind }
      }

      const row = (await db
        .select({ id: users.id })
        .from(users)
        .where(and(eq(users.id, viewerId), eq(users.kind, 'person'), isNull(users.deleted_at)))
      )[0]
      if (!row) return reply.code(404).send({ error: 'person viewer not found' })
      return { ok: true, viewerId, viewerKind }
    }
  )

  fastify.post<{ Body: VerifyAdminTokenBody }>(
    '/wfe/admin-token/verify',
    authAgent,
    async (req, reply) => {
      const token = req.body?.token?.trim()
      if (!token) return reply.code(400).send({ error: 'token is required' })

      try {
        const payload = fastify.jwt.verify<{ sub: string; kind: string }>(token)
        if (payload.kind !== 'admin') return reply.code(403).send({ error: 'admin token required' })

        const row = (await db.select({ id: admins.id }).from(admins).where(eq(admins.id, payload.sub)))[0]
        if (!row) return reply.code(404).send({ error: 'admin viewer not found' })

        return { ok: true, viewerId: payload.sub, viewerKind: 'admin' as const }
      } catch {
        return reply.code(401).send({ error: 'invalid admin token' })
      }
    }
  )

  // ── POST /wfe/report-mcp ──────────────────────────────────────────────────
  fastify.post<{ Body: ReportMcpBody }>(
    '/wfe/report-mcp',
    authAgent,
    async (req, reply) => {
      const { runtime, version, mcpUrl, transport, tools, wfeUrl, wfePublicUrl, envVars } = req.body ?? {}

      if (!runtime?.trim())   return reply.code(400).send({ error: 'runtime is required' })
      if (!version?.trim())   return reply.code(400).send({ error: 'version is required' })
      if (!mcpUrl?.trim())    return reply.code(400).send({ error: 'mcpUrl is required' })
      if (!transport?.trim()) return reply.code(400).send({ error: 'transport is required' })
      if (!wfeUrl?.trim())    return reply.code(400).send({ error: 'wfeUrl is required' })

      try {
        // 1. 持久化 wfe.url，供反向代理动态读取
        await saveWfeUrl(wfeUrl.trim())
        // 1b. 持久化 wfe.public_url，供前端 iframe 加载
        if (wfePublicUrl?.trim()) {
          await saveWfePublicUrl(wfePublicUrl.trim())
        }

        // 2. 注册 MCP server 到工具市场
        const result = await registerMcpServer({
          toolkitName: runtime.trim(),
          version:     version.trim(),
          description: `${runtime.trim()} 工作流引擎 MCP 工具`,
          transport,
          url:         mcpUrl.trim(),
          tools,
          envVars,
          triggerScan: !tools?.length,
          authHeader:  req.headers['authorization'] as string | undefined,
        })

        // 3. 下发 taskLibraryPath（wfe.dir.tasks 的完整路径）
        const taskLibraryPath = await getTaskLibraryPath()

        return {
          ok: true,
          toolkitId: result.toolkitId,
          serverId:  result.serverId,
          isNew:     result.isNew,
          taskLibraryPath,
          sabioPreviewBaseUrl: getSabioPreviewBaseUrl(),
        }
      } catch (err: any) {
        fastify.log.error(`[wfe/report-mcp] ${err?.message}`)
        return reply.code(500).send({ error: err?.message ?? 'Report failed', error_code: 'REPORT_FAILED' })
      }
    }
  )

  // ── POST /wfe/report-skills ───────────────────────────────────────────────
  fastify.post<{ Body: ReportSkillBody }>(
    '/wfe/report-skills',
    authAgent,
    async (req, reply) => {
      const { runtime, archiveBase64, ext } = req.body ?? {}

      if (!runtime?.trim())       return reply.code(400).send({ error: 'runtime is required' })
      if (!archiveBase64?.trim()) return reply.code(400).send({ error: 'archiveBase64 is required' })
      if (!ext?.trim())           return reply.code(400).send({ error: 'ext is required' })

      const validExts = ['.zip', '.tar', '.tar.gz', '.tgz']
      if (!validExts.includes(ext)) {
        return reply.code(400).send({ error: `ext must be one of: ${validExts.join(' / ')}`, error_code: 'INVALID_ARCHIVE_FORMAT' })
      }

      let archiveBuffer: Buffer
      try {
        archiveBuffer = Buffer.from(archiveBase64, 'base64')
      } catch {
        return reply.code(400).send({ error: 'Failed to decode archiveBase64', error_code: 'INVALID_BASE64' })
      }

      try {
        // allowOverwrite=true：wfe 自动上报允许覆盖同名 skill
        const result = await registerSkillFromArchive(archiveBuffer, ext, { allowOverwrite: true })
        return { ok: true, id: result.id, name: result.name }
      } catch (err: any) {
        fastify.log.error({ err, ext }, '[wfe/report-skills] skill report failed')
        const code = err?.code === 400 ? 400 : 500
        return reply.code(code).send({
          error: err?.message ?? 'Report failed',
          error_code: code === 400 ? 'SKILL_INVALID_PACKAGE' : 'REPORT_FAILED',
        })
      }
    }
  )
}
