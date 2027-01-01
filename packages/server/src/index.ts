import Fastify from 'fastify'
import fastifyJwt from '@fastify/jwt'
import fastifyWebsocket from '@fastify/websocket'
import fastifyCors from '@fastify/cors'
import fastifyCookie from '@fastify/cookie'
import fastifyStatic from '@fastify/static'
import fastifyMultipart from '@fastify/multipart'
import { fileURLToPath } from 'url'
import { join, dirname, extname, resolve, sep, basename } from 'path'
import { existsSync, readFileSync } from 'fs'
import { randomUUID } from 'crypto'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js'
import { registerMcpTools } from './mcp/tools.js'
import { mcpRequestStorage } from './mcp/context.js'
import type { FastifyRequest, FastifyReply } from 'fastify'
import { eq, and, inArray, isNotNull, isNull } from 'drizzle-orm'
import db from './db/index.js'
import { users, groups, messages, broadcasts, broadcastRecipients, companies } from './db/schema.js'
import { checkAgentRuntime } from './utils/runtimeCheck.js'
import { getPersonVisibleMemberUserIds } from './utils/companyVisibility.js'
import { initializeAppContainer } from './di/container.js'
import { setServiceContainer } from './di/serviceContainer.js'
import { registerExternalPlugins } from './plugin/index.js'
import authRoutes from './routes/auth.js'
import oidcAuthRoutes from './routes/oidcAuth.js'
import feishuAuthRoutes from './routes/feishuAuth.js'
import userRoutes from './routes/users.js'
import messageRoutes from './routes/messages.js'
import groupRoutes from './routes/groups.js'
import adminRoutes from './routes/admin.js'
import adminCredentialRoutes from './routes/adminCredentials.js'
import broadcastRoutes from './routes/broadcast.js'
import topicRoutes from './routes/topics.js'
import agentRoutes from './routes/agents.js'
import agentLeaseRoutes from './routes/agentLeases.js'
import onboardingRoutes from './routes/onboardingRoutes.js'
import orgRoutes from './routes/org.js'
import readStatusRoutes from './routes/readStatus.js'
import configRoutes from './routes/configs.js'
import desktopRoutes from './routes/desktop.js'
import runtimeRoutes from './routes/runtime.js'
import agentToolsRoutes from './routes/agentTools.js'
import mcpServerRoutes from './routes/mcpServers.js'
import agentTemplateRoutes from './routes/agentTemplates.js'
import companyRoutes from './routes/companies.js'
import chatUploadRoutes from './routes/chatUpload.js'
import skillRoutes from './routes/skills.js'
import wfeReportRoutes from './routes/wfeReport.js'
import systemNotificationRoutes from './routes/systemNotifications.js'
import hookEventRoutes from './routes/hookEvent.js'
import memberMcpContextRoutes from './routes/memberMcpContext.js'
import feishuMetaRoutes from './routes/feishuMeta.js'
import containerRoutes from './routes/container.js'
import filePreviewRoutes from './routes/filePreview.js'
import feishuMcpRoutes from './routes/feishuMcp.js'
import openApiRoutes from './routes/openApi.js'
import restartJobRoutes from './routes/restartJobs.js'
import { bootstrapBuiltinMcpServer, BUILTIN_TOOLS } from './lib/builtinMcpBootstrap.js'
import { bootstrapBuiltinSkills } from './lib/builtinSkillBootstrap.js'
import { feishuAdapter } from './channel/index.js'
import { getListenPort } from './utils/listenPort.js'
import { registerJob, startScheduler, stopScheduler } from './scheduler/index.js'
import { restartAgentContainer } from './routes/container.js'
import type { AuthUser } from './types.js'
// 导入 Fastify 模块扩展声明（types.ts 中的 declare module 'fastify'）
import './types.js'
const __dirname = dirname(fileURLToPath(import.meta.url))
const PORT = getListenPort()
const JWT_SECRET = process.env.SABIO_JWT_SECRET ?? 'sabio-dev-secret-change-in-prod'

// 初始化应用容器；具体依赖注册统一由 di/container 维护。
const appContainer = initializeAppContainer()
setServiceContainer(appContainer)
// 注册所有的外部插件
const pluginRuntime = await registerExternalPlugins(appContainer, {
  reservedMcpToolNames: BUILTIN_TOOLS.map(tool => tool.name),
})

const { getWfeUrl } = appContainer.resolve('wfeConfigService')
const { getAvatarDir, getAttachmentsDir, getSkillsDir, getTasksDir } = appContainer.resolve('upload')
const { MAX_MESSAGE_ATTACHMENT_BYTES } = appContainer.resolve('messageAttachmentFile')
const { setContainerRestartFn, setRestartCoordinatorLogger, notifyAgentIdle, processPendingBatch } = appContainer.resolve('agentRestartCoordinator')
const wsService = appContainer.resolve('wsService')
const agentWorkStatus = appContainer.resolve('agentWorkStatus')
const messageRetention = appContainer.resolve('messageRetention')

const fastify = Fastify({ logger: true })

// 嵌入页允许任意宿主加载；其它 HTML 页面只允许同源嵌入。
fastify.addHook('onSend', async (req, reply, payload) => {
  const pathname = req.url.split('?', 1)[0]
  if (pathname === '/embed/chat' || pathname === '/embed/chat/') {
    reply.header('Content-Security-Policy', 'frame-ancestors *')
  } else if (req.headers.accept?.includes('text/html')) {
    reply.header('Content-Security-Policy', "frame-ancestors 'self'")
  }
  return payload
})

// ── 插件 ──────────────────────────────────────────────────
await fastify.register(fastifyCors, { origin: true })
await fastify.register(fastifyCookie)
await fastify.register(fastifyJwt, { secret: JWT_SECRET })
await fastify.register(fastifyWebsocket)
await fastify.register(fastifyMultipart, { limits: { fileSize: MAX_MESSAGE_ATTACHMENT_BYTES } })

// ── 加载存储空间配置，注册静态路由 ────────────────────────
const avatarDir = await getAvatarDir()
const attachmentsDir = await getAttachmentsDir()
const skillsDir = await getSkillsDir()
const tasksDir = await getTasksDir()

// 头像静态路由（/uploads/avatars/:file）
await fastify.register(fastifyStatic, {
  root: avatarDir,
  prefix: '/uploads/avatars/',
  decorateReply: false,
})

// 聊天附件静态路由（/uploads/attachments/:file）
await fastify.register(fastifyStatic, {
  root: attachmentsDir,
  prefix: '/uploads/attachments/',
  decorateReply: false,
  setHeaders(response, filePath) {
    const extension = extname(filePath).toLowerCase()
    const imageMimeType = new Map([
      ['.jpg', 'image/jpeg'], ['.jpeg', 'image/jpeg'], ['.png', 'image/png'],
      ['.gif', 'image/gif'], ['.webp', 'image/webp'],
    ]).get(extension)
    response.setHeader('X-Content-Type-Options', 'nosniff')
    if (imageMimeType) {
      response.setHeader('Content-Type', imageMimeType)
      response.setHeader('Content-Disposition', 'inline')
      return
    }
    response.setHeader('Content-Type', 'application/octet-stream')
    response.setHeader('Content-Disposition', `attachment; filename="${basename(filePath).replace(/["\\]/g, '_')}"`)
    response.setHeader('Content-Security-Policy', 'sandbox')
  },
})

// 技能文件静态路由（/uploads/skills/:file）
await fastify.register(fastifyStatic, {
  root: skillsDir,
  prefix: '/uploads/skills/',
  decorateReply: false,
})

// 任务文件静态路由（/uploads/tasks/:file）
await fastify.register(fastifyStatic, {
  root: tasksDir,
  prefix: '/uploads/tasks/',
  decorateReply: false,
})

// ── 静态文件（生产模式）─────────────────────────────────
const distPath = join(__dirname, '../../web/dist')
const docsDistPath = join(__dirname, '../../docs/.vitepress/dist')

fastify.get('/doc', async (_req, reply) => {
  return reply.redirect('/doc/')
})

try {
  await fastify.register(fastifyStatic, {
    root: docsDistPath,
    prefix: '/doc/',
    decorateReply: false,
  })
} catch {
  // docs dist 不存在时（纯开发模式）忽略
}

try {
  await fastify.register(fastifyStatic, {
    root: distPath,
    prefix: '/',
    // API / WS 路由优先，静态文件兜底
    decorateReply: false,
  })
} catch {
  // dist 不存在时（纯开发模式）忽略
}

// ── 认证装饰器 ────────────────────────────────────────────

/**
 * 通用认证：支持 API Token（agent）和 JWT（person / 内部 system）
 * 优先检查 x-api-token 头，其次验证 JWT
 */
fastify.decorate('authenticate', async (req: FastifyRequest, reply: FastifyReply): Promise<void> => {
  // 优先尝试 API Token（agent）
  const tokenHeader = req.headers['x-api-token']
  if (tokenHeader) {
    const token = Array.isArray(tokenHeader) ? tokenHeader[0] : tokenHeader
    const rows = await db.select({ id: users.id }).from(users).where(and(eq(users.api_token, token), isNull(users.deleted_at)))
    const user = rows[0]
    if (!user) { reply.code(401).send({ error: 'Invalid API token' }); return }

    // 运行时校验
    const runtime = req.headers['x-runtime']
    const runtimeVersion = req.headers['x-runtime-version']
    const rtResult = await checkAgentRuntime(
      user.id,
      Array.isArray(runtime) ? runtime[0] : runtime,
      Array.isArray(runtimeVersion) ? runtimeVersion[0] : runtimeVersion,
    )
    if (!rtResult.ok) {
      reply.code(403).send({ error: rtResult.error, message: rtResult.message })
      return
    }

    req.user = { sub: user.id, kind: 'agent' } satisfies AuthUser
    return
  }
  // 其次 JWT（person 或仅由 server 内部签发的 system）
  try {
    await req.jwtVerify()
    const payload = req.user as { sub: string; kind: string }
    if (payload.kind !== 'person' && payload.kind !== 'system') throw new Error('Not a client token')
  } catch {
    reply.code(401).send({ error: 'Unauthorized' })
  }
})

/**
 * 纯身份认证：只验证 x-api-token 或 JWT，不做运行时校验。
 * 适用于只需确认调用者身份的接口（如 /auth/me）。
 */
fastify.decorate('authenticateIdentity', async (req: FastifyRequest, reply: FastifyReply): Promise<void> => {
  const tokenHeader = req.headers['x-api-token']
  if (tokenHeader) {
    const token = Array.isArray(tokenHeader) ? tokenHeader[0] : tokenHeader
    const rows = await db.select({ id: users.id, kind: users.kind }).from(users).where(and(eq(users.api_token, token), isNull(users.deleted_at)))
    const user = rows[0]
    if (!user) { reply.code(401).send({ error: 'Invalid API token' }); return }
    req.user = { sub: user.id, kind: 'agent' } satisfies AuthUser
    return
  }
  try {
    await req.jwtVerify()
    const payload = req.user as { sub: string; kind: string }
    if (payload.kind !== 'person' && payload.kind !== 'system') throw new Error('Not a client token')
  } catch {
    reply.code(401).send({ error: 'Unauthorized' })
  }
})

/**
 * Admin 认证：验证 admin JWT
 */
fastify.decorate('authenticateAdmin', async (req: FastifyRequest, reply: FastifyReply): Promise<void> => {
  try {
    await req.jwtVerify()
    const payload = req.user as { sub: string; kind: string }
    if (payload.kind !== 'admin') throw new Error('Not admin')
  } catch {
    reply.code(401).send({ error: 'Admin only' })
  }
})

/**
 * 管理后台混合认证：admin JWT 或 person JWT 均可通过
 * 认证成功后将 viewer 信息挂载到 req.viewer
 */
fastify.decorate('authenticateAdminOrUser', async (req: FastifyRequest, reply: FastifyReply): Promise<void> => {
  try {
    await req.jwtVerify()
    const payload = req.user as { sub: string; kind: string; scope?: string }
    if (payload.kind === 'admin') {
      req.viewer = { id: payload.sub, kind: 'admin' }
    } else if (payload.kind === 'person' && payload.scope === 'admin') {
      // 只有经由管理后台登录的 person token（含 scope: 'admin'）才能访问管理接口
      req.viewer = { id: payload.sub, kind: 'person' }
    } else {
      throw new Error('Invalid token kind or missing admin scope')
    }
  } catch {
    reply.code(401).send({ error: 'Unauthorized' })
  }
})

// ── 飞书远程 MCP 代理（根路径，不使用 /api 前缀）──────────
const routeOptions = { dependencies: appContainer.cradle }
await pluginRuntime.registerRootRoutes(fastify)
await fastify.register(feishuMcpRoutes, routeOptions)

// ── REST 路由（统一 /api 前缀）────────────────────────────
await fastify.register(async (app) => {
  await pluginRuntime.registerApiRoutes(app)
  await app.register(authRoutes, routeOptions)
  await app.register(oidcAuthRoutes, routeOptions)
  await app.register(feishuAuthRoutes, routeOptions)
  await app.register(userRoutes)
  await app.register(messageRoutes, routeOptions)
  await app.register(groupRoutes, routeOptions)
  await app.register(adminRoutes, routeOptions)
  await app.register(adminCredentialRoutes, routeOptions)
  await app.register(broadcastRoutes, routeOptions)
  await app.register(topicRoutes)
  await app.register(agentRoutes, routeOptions)
  await app.register(agentLeaseRoutes, routeOptions)
  await app.register(onboardingRoutes, routeOptions)
  await app.register(orgRoutes, routeOptions)
  await app.register(readStatusRoutes)
  await app.register(configRoutes, routeOptions)
  await app.register(runtimeRoutes, routeOptions)
  await app.register(agentToolsRoutes, routeOptions)
  await app.register(mcpServerRoutes, routeOptions)
  await app.register(agentTemplateRoutes, routeOptions)
  await app.register(companyRoutes)
  await app.register(chatUploadRoutes, routeOptions)
  await app.register(skillRoutes, routeOptions)
  await app.register(wfeReportRoutes, routeOptions)
  await app.register(systemNotificationRoutes, routeOptions)
  await app.register(hookEventRoutes, routeOptions)
  await app.register(memberMcpContextRoutes, routeOptions)
  await app.register(feishuMetaRoutes)
  await app.register(containerRoutes, routeOptions)
  await app.register(filePreviewRoutes, routeOptions)
  await app.register(openApiRoutes)
  await app.register(restartJobRoutes)
}, { prefix: '/api' })

// ── wfe 反向代理（/wfe/* → wfe HTTP /api/workflow/*）──────
// wfe.url 由 wfe 启动时上报写入 system_configs，无需 SABIO_WFE_URL 环境变量。
// admin 或 person JWT 均可访问；person 强制注入 createdByIn=<成员管理可见用户ID列表>。
// wfe 尚未上报时返回 503。
fastify.all('/wfe/*', { onRequest: [fastify.authenticateAdminOrUser] }, async (req, reply) => {
  // 动态读取 wfe.url（每次请求查库；system_configs 读写频率低，可接受）
  const wfeBaseUrl = await getWfeUrl()
  if (!wfeBaseUrl) {
    return reply.code(503).send({ error: 'WFE service is not connected. Please retry later or contact ops to verify the WFE service is running.', error_code: 'WFE_NOT_CONNECTED' })
  }

  // 剥掉 /wfe 前缀，映射到 wfe 的 /api/workflow/*
  const rawUrl = req.url as string
  const questionIdx = rawUrl.indexOf('?')
  const rawPathname = questionIdx >= 0 ? rawUrl.slice(0, questionIdx) : rawUrl
  const rawSearch   = questionIdx >= 0 ? rawUrl.slice(questionIdx + 1) : ''
  const pathname    = rawPathname.replace(/^\/wfe/, '/api/workflow')

  // person：限制只能查看成员管理可见范围内用户创建的实例
  //   - 若前端传了 createdBy 且在白名单内，保留单值精确过滤（即选了某个具体成员）
  //   - 否则注入 createdByIn=<白名单全量>
  const viewer = req.viewer!
  let finalSearch = rawSearch
  if (viewer.kind === 'person') {
    const memberIds = await getPersonVisibleMemberUserIds(viewer.id)

    const qs = new URLSearchParams(finalSearch)
    const frontendCreatedBy = qs.get('createdBy') ?? ''
    qs.delete('createdBy')
    qs.delete('createdByIn')

    if (frontendCreatedBy && memberIds.includes(frontendCreatedBy)) {
      // 前端选了白名单内的某个成员，保留单值过滤
      qs.set('createdBy', frontendCreatedBy)
    } else {
      // 未指定或不在白名单内，注入全量白名单
      qs.set('createdByIn', memberIds.join(','))
    }

    finalSearch = qs.toString()
  }

  const target = `${wfeBaseUrl}${pathname}${finalSearch ? '?' + finalSearch : ''}`

  try {
    const authorization = req.headers.authorization
    const isReadOnly = ['GET', 'HEAD'].includes(req.method)
    const hasBody = !isReadOnly && req.body !== undefined
    const upstream = await fetch(target, {
      method:  req.method,
      headers: {
        ...(hasBody ? { 'content-type': 'application/json' } : {}),
        ...(authorization ? { authorization } : {}),
        // 管理后台只读请求已由 Sabio 完成身份认证和 person 数据范围收敛。
        ...(isReadOnly ? { 'x-wfe-web-access': '1' } : {}),
      },
      // 空 POST（如 pause/resume）不能声明 JSON，否则上游会解析空 body 并报错。
      body: hasBody ? JSON.stringify(req.body) : undefined,
    })

    const data = await upstream.json().catch(() => null)
    reply
      .code(upstream.status)
      .header('content-type', 'application/json; charset=utf-8')
      .send(data)
  } catch (err) {
    fastify.log.error(`[wfe-proxy] ${target} → ${(err as Error).message}`)
    reply.code(502).send({ error: 'WFE service unreachable', error_code: 'WFE_UNREACHABLE' })
  }
})

// ── WebSocket ─────────────────────────────────────────────

await fastify.register(desktopRoutes, routeOptions)

// agent 连接：ws://host/ws/agent?token=<api_token>&runtime=<runtime>&runtime_version=<version>
fastify.get('/ws/agent', { websocket: true }, async (connection, req) => {
  const socket = connection.socket
  const query = req.query as Record<string, string>
  const token = query.token
  if (!token) { socket.close(4001, 'Token required'); return }

  const rows = await db.select({ id: users.id }).from(users).where(and(eq(users.api_token, token), isNull(users.deleted_at)))
  const user = rows[0]
  if (!user) { socket.close(4001, 'Invalid token'); return }

  // 运行时校验（优先从 query 参数取，兼容 header 方式）
  const runtime = query.runtime ?? (req.headers['x-runtime'] as string | undefined)
  const runtimeVersion = query.runtime_version ?? (req.headers['x-runtime-version'] as string | undefined)
  const rtResult = await checkAgentRuntime(user.id, runtime, runtimeVersion)
  if (!rtResult.ok) {
    socket.close(4003, rtResult.error ?? 'Runtime check failed')
    return
  }

  fastify.log.info(`[WS] agent connected: ${user.id} runtime=${runtime ?? 'n/a'}`)
  wsService.handleConnection(connection, user.id, 'agent')
})

// person / server 内部 system 连接：ws://host/ws/client
fastify.get('/ws/client', { websocket: true }, async (connection, req) => {
  const socket = connection.socket
  let userId: string
  try {
    const query = req.query as Record<string, string>
    const rawToken = query.token
      ?? (req.headers.authorization?.startsWith('Bearer ')
          ? req.headers.authorization.slice(7)
          : null)
    if (!rawToken) throw new Error('No token')
    const payload = fastify.jwt.verify<{ sub: string; kind: string }>(rawToken)
    if (payload.kind !== 'person' && payload.kind !== 'system') throw new Error('Not client')
    userId = payload.sub
  } catch {
    socket.close(4001, 'Unauthorized')
    return
  }

  fastify.log.info(`[WS] client connected: ${userId}`)
  wsService.handleConnection(connection, userId, 'person')
})

// admin WS 连接：ws://host/ws/admin?token=<admin_jwt>
fastify.get('/ws/admin', { websocket: true }, async (connection, req) => {
  const socket = connection.socket
  try {
    const query = req.query as Record<string, string>
    const rawToken = query.token
      ?? (req.headers.authorization?.startsWith('Bearer ')
          ? req.headers.authorization.slice(7)
          : null)
    if (!rawToken) throw new Error('No token')
    const payload = fastify.jwt.verify<{ sub: string; kind: string; scope?: string }>(rawToken)
    if (payload.kind !== 'admin' && !(payload.kind === 'person' && payload.scope === 'admin')) throw new Error('Not admin')
  } catch {
    socket.close(4001, 'Unauthorized')
    return
  }

  fastify.log.info('[WS] admin connected')
  wsService.handleAdminConnection(connection)
})

// ── 健康检查 ────────────────────────────────────────────────────────
fastify.get('/health', async () => ({
  ok:      true,
  ts:      Date.now(),
  env:     process.env.NODE_ENV ?? 'development',
}))

// ── Dev-only 测试清理接口 ─────────────────────────────────────────────
// 仅在非 production 环境注册，供测试脚本清理测试数据，禁止在生产使用
// POST /api/admin/test/cleanup — 测试数据硬删接口（admin 认证，任何环境均可用）
fastify.post<{ Body: { messageIds?: string[]; broadcastIds?: string[]; softDeletedUserIds?: string[]; softDeletedGroupIds?: string[]; companyIds?: string[] } }>(
  '/api/admin/test/cleanup',
  { onRequest: [fastify.authenticateAdmin] },
  async (req, reply) => {
    const { messageIds = [], broadcastIds = [], softDeletedUserIds = [], softDeletedGroupIds = [], companyIds = [] } = req.body ?? {}
      let deletedMsgs = 0
      let deletedBroadcasts = 0
      let deletedUsers = 0
      let deletedGroups = 0
      if (messageIds.length > 0) {
        await db.delete(messages).where(inArray(messages.id, messageIds))
        deletedMsgs = messageIds.length
      }
      if (broadcastIds.length > 0) {
        // 先收集广播关联的消息 id（system 发出的消息）
        const recipients = await db
          .select({ msgId: broadcastRecipients.msg_id })
          .from(broadcastRecipients)
          .where(inArray(broadcastRecipients.broadcast_id, broadcastIds))
        const broadcastMsgIds = recipients
          .map(recipient => recipient.msgId)
          .filter((msgId): msgId is string => msgId !== null)
        // 删除广播（broadcast_recipients 有 CASCADE 会自动级联删）
        await db.delete(broadcasts).where(inArray(broadcasts.id, broadcastIds))
        deletedBroadcasts = broadcastIds.length
        // 删除广播关联的消息（system 发出的）
        if (broadcastMsgIds.length > 0) {
          await db.delete(messages).where(inArray(messages.id, broadcastMsgIds))
          deletedMsgs += broadcastMsgIds.length
        }
      }
      // 硬删软删除的用户（仅删除 deleted_at 不为空的记录，防止误删正常用户）
      // 将这些用户名下的公司一并删除
      if (softDeletedUserIds.length > 0) {
        // 先删软删除用户名下的公司（避免残留孤儿公司记录）
        await db.delete(companies).where(inArray(companies.owner_id, softDeletedUserIds))
        await db.delete(users).where(and(inArray(users.id, softDeletedUserIds), isNotNull(users.deleted_at)))
        deletedUsers = softDeletedUserIds.length
      }
      // 硬删软删除的群组（同上）
      if (softDeletedGroupIds.length > 0) {
        await db.delete(groups).where(and(inArray(groups.id, softDeletedGroupIds), isNotNull(groups.deleted_at)))
        deletedGroups = softDeletedGroupIds.length
      }
      // 指定 companyIds 时直接硬删（用于测试创建且未被 softDeletedUserIds 润盖的公司）
      let deletedCompanies = 0
      if (companyIds.length > 0) {
        await db.delete(companies).where(inArray(companies.id, companyIds))
        deletedCompanies = companyIds.length
      }
      return reply.code(200).send({ ok: true, deletedMsgs, deletedBroadcasts, deletedUsers, deletedGroups, deletedCompanies })
    }
  )

// ── MCP server (stateful, 支持 session) ──────────────────────────────────────
// 每个 session 独立一个 McpServer + Transport，参照 wfe 实现。
// Fastify 默认会 parse body，通过 parsedBody 参数传入 transport，避免重复读流。
const mcpSessions = new Map<string, StreamableHTTPServerTransport>()

fastify.all('/mcp', async (req, reply) => {
  // ── 认证：支持 agent api_token 和 admin JWT ────────────────────────────────────────────
  const apiToken   = req.headers['x-api-token'] as string | undefined
  const authHeader = req.headers['authorization'] as string | undefined
  let callerAgentId: string | null = null

  if (apiToken) {
    // agent api_token 认证
    const agentRows = await db.select({ id: users.id }).from(users).where(and(eq(users.api_token, apiToken), isNull(users.deleted_at)))
    if (!agentRows[0]) {
      reply.code(401).send({ error: 'Unauthorized: invalid api token' })
      return
    }
    callerAgentId = agentRows[0].id
  } else if (authHeader?.startsWith('Bearer ')) {
    // admin JWT 认证
    try {
      const payload = fastify.jwt.verify<{ sub: string; kind: string }>(authHeader.slice(7))
      if (payload.kind !== 'admin') throw new Error('Not admin')
      callerAgentId = null  // admin 没有 agentId
    } catch (e: any) {
      console.log('[mcp] jwt verify failed:', e?.message)
      reply.code(401).send({ error: 'Unauthorized: invalid token' })
      return
    }
  } else {
    reply.code(401).send({ error: 'Unauthorized: x-api-token or Authorization required' })
    return
  }

  // ── MCP session 路由 ──────────────────────────────────
  const sessionId = req.headers['mcp-session-id'] as string | undefined

  // 每次请求读取 x-source-session-id / x-source-chat-ui，通过 AsyncLocalStorage 注入工具调用链
  const sourceSessionId = (req.headers['x-source-session-id'] as string | undefined) ?? ''
  const sourceChatUi    = (req.headers['x-source-chat-ui']    as string | undefined) ?? ''

  if (sessionId && mcpSessions.has(sessionId)) {
    // 复用已有 session：直接透传请求。
    // callerAgentId 通过 AsyncLocalStorage per-request 注入，每次请求都取当前认证结果，不依赖 session 绑定。
    const transport = mcpSessions.get(sessionId)!
    await mcpRequestStorage.run({ callerAgentId: callerAgentId ?? '', sourceSessionId, sourceChatUi }, () =>
      transport.handleRequest(req.raw, reply.raw, req.body)
    )
    return
  }

  // 首次请求（无 sessionId 或 session 已失效）：创建新 McpServer 并注册工具。
  // callerAgentId 通过 AsyncLocalStorage per-request 注入，工具 handler 里动态读取，不绑定到闭包。
  const mcpServer = new McpServer({ name: 'sabio', version: '1.0.0' })
  registerMcpTools(mcpServer, appContainer.cradle)
  pluginRuntime.registerBuiltinMcpTools(mcpServer)

  const transport = new StreamableHTTPServerTransport({
    sessionIdGenerator: () => randomUUID(),
  })

  transport.onclose = () => {
    if (transport.sessionId) mcpSessions.delete(transport.sessionId)
  }

  await mcpServer.connect(transport)
  await mcpRequestStorage.run({ callerAgentId: callerAgentId ?? '', sourceSessionId, sourceChatUi }, () =>
    transport.handleRequest(req.raw, reply.raw, req.body)
  )

  if (transport.sessionId) mcpSessions.set(transport.sessionId, transport)
})

// ── SPA fallback（非 API/WS 路由返回 index.html）──────────
fastify.setNotFoundHandler(async (req, reply) => {
  const url = req.url
  if (
    url.startsWith('/api') ||
    url.startsWith('/ws') ||
    url.startsWith('/wfe') ||
    url.startsWith('/uploads/avatars/') ||
    url.startsWith('/uploads/attachments/') ||
    url.startsWith('/uploads/skills/') ||
    url.startsWith('/uploads/tasks/') ||
    url === '/mcp'
  ) {
    return reply.code(404).send({ error: 'Not found' })
  }
  if (url.startsWith('/doc/')) {
    const pathname = new URL(url, 'http://sabio.local').pathname

    if (extname(pathname)) {
      return reply.code(404).send({ error: 'Not found' })
    }

    const docsRoot = resolve(docsDistPath)
    const docsRelativePath = decodeURIComponent(pathname.slice('/doc/'.length)).replace(/\/$/, '')
    const docsHtmlFile = docsRelativePath
      ? resolve(docsRoot, `${docsRelativePath}.html`)
      : join(docsRoot, 'index.html')

    if (docsHtmlFile.startsWith(docsRoot + sep) && existsSync(docsHtmlFile)) {
      return reply.code(200).header('content-type', 'text/html; charset=utf-8').send(readFileSync(docsHtmlFile))
    }

    const docsNotFoundFile = join(docsRoot, '404.html')
    if (existsSync(docsNotFoundFile)) {
      return reply.code(404).header('content-type', 'text/html; charset=utf-8').send(readFileSync(docsNotFoundFile))
    }
  }
  const indexFile = join(distPath, 'index.html')
  if (existsSync(indexFile)) {
    return reply.code(200).header('content-type', 'text/html; charset=utf-8').send(readFileSync(indexFile))
  }
  return reply.code(404).send({ error: 'Not found' })
})

// ── 后台定时任务注册 ───────────────────────────────────
// ── 历史消息滚动清理 ──────────────────────────────────────
const messageRetentionConfig = messageRetention.resolveConfig()
if (messageRetentionConfig.enabled) {
  registerJob({
    name: 'message-retention-cleanup',
    dailyAt: messageRetentionConfig.dailyAt,
    runOnStart: true,
    handler: async () => {
      const result = await messageRetention.pruneExpiredMessages({
        retentionDays: messageRetentionConfig.retentionDays,
        batchSize: messageRetentionConfig.batchSize,
      })
      fastify.log.info({
        cutoff: result.cutoff,
        deletedMessages: result.deletedMessages,
        deletedAttachmentFiles: result.deletedAttachmentFiles,
        batches: result.batches,
      }, '[message-retention] cleanup completed')
    },
  })
}

// ── Agent 重启协调器初始化 ────────────────────────────────
setRestartCoordinatorLogger(fastify.log)
setContainerRestartFn(restartAgentContainer)
agentWorkStatus.onAgentWorkStatusChanged((agentId, status) => {
  if (status === 'idle') void notifyAgentIdle(agentId)
})
registerJob({
  name: 'agent-restart-jobs',
  intervalMs: 15_000,
  handler: () => processPendingBatch(),
})

fastify.addHook('onClose', async () => {
  appContainer.cradle.llmService.shutdown()
  stopScheduler()
})

// ── 启动 ──────────────────────────────────────────────────
try {
  await fastify.listen({ port: PORT, host: '0.0.0.0' })
  console.log(`\n🚀 Sabio server running at http://0.0.0.0:${PORT}\n`)
} catch (err) {
  fastify.log.error(err)
  process.exit(1)
}

// ── 初始化通用 LLM callApi 客户端 ──────────────────────
// 使用 server 内部签发的 system JWT，无需额外维护调用方账号或 API token。
try {
  await appContainer.cradle.llmService.initialize({
    serverUrl: `http://127.0.0.1:${PORT}`,
    systemToken: fastify.jwt.sign({ sub: 'system', kind: 'system' }),
    logger: fastify.log,
  })
} catch (err) {
  fastify.log.warn(`[llm-service] initialization failed: ${(err as Error).message ?? err}`)
}

// ── 自动注册内建 MCP 工具到工具市场 ──────────────────────
// 非阻塞，失败只打 warning，不影响服务正常运行
try {
  await bootstrapBuiltinMcpServer(pluginRuntime.listBuiltinMcpTools())
} catch (err) {
  fastify.log.warn(`[builtinMcp] Failed to register built-in MCP tools: ${(err as Error).message ?? err}`)
}

// ── 自动注册内建 Skills 到技能市场 ───────────────────────
// 与 WFE 启动上报一致：允许覆盖同名技能，失败只告警，不阻断服务启动。
try {
  const skillResults = await bootstrapBuiltinSkills()
  fastify.log.info(`[builtinSkills] Built-in skills synced: ${skillResults.map(skill => `${skill.name}@${skill.version}(${skill.action})`).join(', ')}`)
} catch (err) {
  fastify.log.warn(`[builtinSkills] Failed to register built-in skills: ${(err as Error).message ?? err}`)
}

// ── 初始化飞书代理层（FeishuChannelAdapter）──────────────
// 从 channel_bindings 表加载所有已配置飞书渠道的 agent，建立长连接
// 非阻塞，失败只打 warning，不影响服务正常运行
try {
  await feishuAdapter.init()
} catch (err) {
  fastify.log.warn(`[feishu] FeishuChannelAdapter init failed: ${(err as Error).message ?? err}`)
}

// ── 初始化后台定时任务 ───────────────────────────────────
startScheduler(fastify.log)
