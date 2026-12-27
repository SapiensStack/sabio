/**
 * Agent 相关接口
 *
 * POST /agents/register  { id?, name, runtime, company_id?, feishu_app_id?, feishu_app_secret? }
 *   调用方动态创建 agent 实例时，通过此接口自动注册并获取 accountId 和 token。
 *   name 仅作为 sabio 中的显示名称，允许重名，每次调用均创建新账号。
 *   id 可选；传入时作为 agent id，若该 id 对应的未删除 agent 已存在则返回已有账号信息。
 *   飞书应用凭据需成对传入，保存后必须完成 Bot 身份验证才返回注册成功。
 *   TODO: 当前接口无权限控制，生产上线前需补充鉴权（如调用方 API Key、IP 白名单等）。
 *
 * POST /agents/pairing  { url, qr }  （需 agent 认证）
 *   paseo-agent 启动时上报配对 offer，upsert 到 user_configs 表。
 *   key = 'paseo_pairing_offer'，value = JSON.stringify({ url, qr, updated_at })。
 */
import type { FastifyInstance, FastifyReply } from 'fastify'
import { getAgentRuntimeDefinition, VALID_RUNTIMES, type AgentRuntimeDefinition } from '../config/agent.js'
import { nanoid } from 'nanoid'
import { eq, and } from 'drizzle-orm'
import db from '../db/index.js'
import { users, companies, userConfigs, channelBindings } from '../db/schema.js'
import {
  bindFeishuAgent,
  FeishuBindingError,
  feishuBotIdentityHandshakeService,
  FeishuBotIdentityError,
  feishuAppRegistrationService,
  FeishuRegistrationError,
} from '../channel/providers/feishu/management/index.js'
import type { AppCradle } from '../di/container.js'

interface RegisterAgentBody {
  id?: string
  name?: string
  runtime?: string          // 必填：已注册的 Agent 运行时标识
  runtime_version?: string  // 可选，首次连接时写入
  company_id?: string | null // 可选：agent 所属公司
  launch_mode?: string       // 可选：container | native；不传时按运行时能力选择默认值
  feishu_app_id?: string     // 可选：飞书应用 App ID，需与 feishu_app_secret 同时传入
  feishu_app_secret?: string // 可选：飞书应用 App Secret，需与 feishu_app_id 同时传入
  skip_onboarding?: boolean  // 可选：仅 true 时跳过首次引导
}

/** 将注册后自动集成错误转换为稳定的 HTTP 响应。 */
function sendIntegrationError(reply: FastifyReply, error: unknown, accountId: string): FastifyReply {
  if (
    error instanceof FeishuBindingError
    || error instanceof FeishuBotIdentityError
  ) {
    return reply.code(error.statusCode).send({
      error: error.message,
      error_code: error.errorCode,
      accountId,
    })
  }
  console.error('[agents/register] failed to configure agent integrations', { accountId, error })
  return reply.code(500).send({
    error: 'Failed to configure agent integrations',
    error_code: 'AGENT_INTEGRATION_FAILED',
    accountId,
  })
}

/** 保存飞书应用凭据并等待 Bot 身份验证完成，避免返回未验证的渠道绑定。 */
async function bindAndVerifyFeishuAgent(agentId: string, appId: string, appSecret: string): Promise<void> {
  await bindFeishuAgent(agentId, appId, appSecret)
  await feishuBotIdentityHandshakeService.verifyAndWait(agentId)
}

/** 解析并校验注册请求的启动方式。 */
function resolveLaunchMode(value: unknown, runtimeDefinition: AgentRuntimeDefinition): 'container' | 'native' {
  if (value == null || value === '') return runtimeDefinition.defaultLaunchMode
  if (typeof value !== 'string') throw new Error('launch_mode must be container or native')
  const normalized = value.trim()
  if (!normalized) return runtimeDefinition.defaultLaunchMode
  if (normalized !== 'container' && normalized !== 'native') {
    throw new Error('launch_mode must be container or native')
  }
  if (!runtimeDefinition.allowedLaunchModes.includes(normalized)) {
    throw new Error(`runtime '${runtimeDefinition.id}' only supports launch_mode: ${runtimeDefinition.allowedLaunchModes.join(', ')}`)
  }
  return normalized
}

export default async function agentRoutes(
  fastify: FastifyInstance,
  options: { dependencies: Pick<AppCradle, 'agentTemplate' | 'onboarding'> },
): Promise<void> {
  const { getDefaultAgentTemplate } = options.dependencies.agentTemplate
  const { createOnboarding } = options.dependencies.onboarding
  // POST /agents/register
  fastify.post<{ Body: RegisterAgentBody }>(
    '/agents/register',
    async (req, reply) => {
      const { name } = req.body ?? {}

      if (!name?.trim()) {
        return reply.code(400).send({ error: 'name is required' })
      }

      const { runtime, runtime_version, company_id } = req.body ?? {}
      if (!runtime) {
        return reply.code(400).send({ error: 'runtime is required' })
      }
      const runtimeDefinition = getAgentRuntimeDefinition(runtime)
      if (!runtimeDefinition) {
        return reply.code(400).send({ error: `runtime must be one of: ${VALID_RUNTIMES.join(', ')}` })
      }
      if (!runtimeDefinition.publicRegistrable) {
        return reply.code(403).send({ error: `runtime '${runtimeDefinition.id}' must be provisioned by an administrator` })
      }
      let launchMode: 'container' | 'native'
      try {
        launchMode = resolveLaunchMode(req.body?.launch_mode, runtimeDefinition)
      } catch (err) {
        return reply.code(400).send({ error: (err as Error).message })
      }
      const skipOnboarding = req.body?.skip_onboarding
      if (skipOnboarding !== undefined && typeof skipOnboarding !== 'boolean') {
        return reply.code(400).send({ error: 'skip_onboarding must be a boolean' })
      }

      const feishuAppId = req.body?.feishu_app_id?.trim() || ''
      const feishuAppSecret = req.body?.feishu_app_secret?.trim() || ''
      if ((feishuAppId && !feishuAppSecret) || (!feishuAppId && feishuAppSecret)) {
        return reply.code(400).send({ error: 'feishu_app_id and feishu_app_secret must be provided together' })
      }

      // company_id 可选；传入时校验公司存在，未传则注册为全局 agent。
      const resolvedCompanyId = company_id?.trim() || null
      if (resolvedCompanyId) {
        const company = (await db.select({ id: companies.id }).from(companies).where(eq(companies.id, resolvedCompanyId)))[0]
        if (!company) return reply.code(400).send({ error: 'company not found' })
      }

      const agentName = name.trim()
      const requestedAccountId = req.body?.id?.trim() || null
      if (requestedAccountId && requestedAccountId.length > 64) {
        return reply.code(400).send({ error: 'id is too long' })
      }
      if (requestedAccountId) {
        const existing = (await db
          .select({
            id:         users.id,
            name:       users.name,
            kind:       users.kind,
            api_token:  users.api_token,
            avatar:     users.avatar,
            template_id: users.template_id,
            deleted_at: users.deleted_at,
          })
          .from(users)
          .where(eq(users.id, requestedAccountId)))[0]
        if (existing) {
          if (existing.kind !== 'agent') {
            return reply.code(409).send({ error: 'id already exists' })
          }
          if (existing.deleted_at == null) {
            try {
              if (feishuAppId && feishuAppSecret) {
                await bindAndVerifyFeishuAgent(existing.id, feishuAppId, feishuAppSecret)
              }
            } catch (error) {
              return sendIntegrationError(reply, error, existing.id)
            }
            return reply.code(200).send({
              accountId: existing.id,
              name:      existing.name,
              token:     existing.api_token,
            })
          }

          const token = existing.api_token ?? nanoid(32)
          const defaultTemplate = await getDefaultAgentTemplate()
          const defaultTemplateId = defaultTemplate?.id ?? null
          await db.update(users)
            .set({
              name:            agentName,
              api_token:       token,
              runtime,
              runtime_version: runtime_version ?? null,
              launch_mode:     launchMode,
              template_id:     defaultTemplateId,
              company_id:      resolvedCompanyId,
              deleted_at:      null,
            })
            .where(eq(users.id, existing.id))

          try {
            if (feishuAppId && feishuAppSecret) {
              await bindAndVerifyFeishuAgent(existing.id, feishuAppId, feishuAppSecret)
            }
          } catch (error) {
            return sendIntegrationError(reply, error, existing.id)
          }

          return reply.code(200).send({
            accountId: existing.id,
            name:      agentName,
            token,
          })
        }
      }

      // name 仅作为显示名称，允许重名，每次注册均创建新账号
      const accountId = requestedAccountId ?? `agent_${nanoid(10)}`
      const token     = nanoid(32)
      const defaultTemplate = await getDefaultAgentTemplate()
      const defaultTemplateId = defaultTemplate?.id ?? null

      await db.insert(users).values({
        id:              accountId,
        name:            agentName,
        kind:            'agent',
        api_token:       token,
        runtime:         runtime,
        runtime_version: runtime_version ?? null,
        launch_mode:     launchMode,
        template_id:     defaultTemplateId,
        company_id:      resolvedCompanyId,
      })

      try {
        if (feishuAppId && feishuAppSecret) {
          await bindAndVerifyFeishuAgent(accountId, feishuAppId, feishuAppSecret)
        }
      } catch (error) {
        return sendIntegrationError(reply, error, accountId)
      }

      // Onboarding：默认创建引导会话，调用方可传 skip_onboarding=true 跳过
      let onboardingRequired = false
      if (skipOnboarding !== true) {
        await createOnboarding(accountId).catch(err => console.warn('[agents/register] onboarding create failed:', err))
        onboardingRequired = true
      }

      return reply.code(201).send({
        accountId,
        name:    agentName,
        token,
        onboarding_required: onboardingRequired,
      })
    }
  )

  // ── POST /agents/pairing ───────────────────────────────────────────────────
  // paseo-agent 启动时上报配对 offer（url + qr），upsert 到 user_configs。
  // 认证：x-api-token（agent 专属）。
  fastify.post<{ Body: { url?: string; qr?: string } }>(
    '/agents/pairing',
    { onRequest: [fastify.authenticate] },
    async (req, reply) => {
      // authenticate 中间件已校验 token，req.user.sub 是当前 agent 的 user_id
      if (req.user.kind !== 'agent') {
        return reply.code(403).send({ error: 'agent only' })
      }

      const { url, qr } = req.body ?? {}
      if (!url?.trim()) {
        return reply.code(400).send({ error: 'url is required' })
      }

      const agentId = req.user.sub
      const value   = JSON.stringify({ url: url.trim(), qr: qr ?? '', updated_at: Date.now() })

      await db
        .insert(userConfigs)
        .values({ user_id: agentId, key: 'paseo_pairing_offer', value })
        .onDuplicateKeyUpdate({ set: { value, updated_at: Date.now() } })

      return reply.code(200).send({ ok: true })
    }
  )

  // ── GET /agents/pairing ────────────────────────────────────────────────────
  // 查询指定 agent 的配对 offer（前端/管理后台使用）。
  // 认证：admin JWT 或 person(scope=admin) JWT 均可。
  fastify.get<{ Params: { agentId: string } }>(
    '/agents/:agentId/pairing',
    { onRequest: [fastify.authenticateAdminOrUser] },
    async (req, reply) => {
      const { agentId } = req.params
      const rows = await db
        .select({ value: userConfigs.value })
        .from(userConfigs)
        .where(and(
          eq(userConfigs.user_id, agentId),
          eq(userConfigs.key, 'paseo_pairing_offer'),
        ))
        .limit(1)

      if (!rows[0]) return reply.code(404).send({ error: 'not found' })

      try {
        return reply.code(200).send(JSON.parse(rows[0].value))
      } catch {
        return reply.code(500).send({ error: 'invalid pairing data' })
      }
    }
  )

  // ── 飞书注册（agent token 认证） ─────────────────────────────────
  // 供 paseo-agent-feishu-register CLI 命令使用，agent 自行发起飞书应用注册。
  // 使用 authenticateIdentity 避免运行时校验（注册飞书时 bridge 可能未启动）。

  /** 将 FeishuRegistrationError / FeishuBindingError 映射为 HTTP 响应。 */
  function sendFeishuError(reply: FastifyReply, error: unknown): FastifyReply {
    if (error instanceof FeishuRegistrationError || error instanceof FeishuBindingError) {
      return reply.code(error.statusCode).send({
        error: error.message,
        error_code: error.errorCode,
      })
    }
    console.error('[agents/feishu] unexpected error', error)
    return reply.code(500).send({ error: 'Internal server error' })
  }

  // POST /agents/feishu/registration-sessions — 创建一键扫码注册会话
  fastify.post(
    '/agents/feishu/registration-sessions',
    { onRequest: [fastify.authenticateIdentity] },
    async (req, reply) => {
      if (req.user.kind !== 'agent') {
        return reply.code(403).send({ error: 'agent only' })
      }
      const agentId = req.user.sub
      const agent = (await db
        .select({ id: users.id, name: users.name })
        .from(users)
        .where(eq(users.id, agentId))
        .limit(1))[0]
      if (!agent) return reply.code(404).send({ error: 'Agent not found' })

      // 如果该 agent 已经绑定了飞书应用，跳过创建扫码注册会话
      const existingBinding = (await db
        .select({ external_id: channelBindings.external_id })
        .from(channelBindings)
        .where(and(
          eq(channelBindings.owner_type, 'agent'),
          eq(channelBindings.owner_id, agentId),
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
        const viewerKey = `agent:${agentId}`
        const session = await feishuAppRegistrationService.createSession(agent, viewerKey)
        return reply.code(201).send(session)
      } catch (error) {
        return sendFeishuError(reply, error)
      }
    },
  )

  // GET /agents/feishu/registration-sessions/:sessionId — 查询注册会话状态
  fastify.get<{ Params: { sessionId: string } }>(
    '/agents/feishu/registration-sessions/:sessionId',
    { onRequest: [fastify.authenticateIdentity] },
    async (req, reply) => {
      if (req.user.kind !== 'agent') {
        return reply.code(403).send({ error: 'agent only' })
      }
      try {
        const viewerKey = `agent:${req.user.sub}`
        const session = feishuAppRegistrationService.getSession(
          req.params.sessionId,
          req.user.sub,
          viewerKey,
        )
        return session
      } catch (error) {
        return sendFeishuError(reply, error)
      }
    },
  )

  // DELETE /agents/feishu/registration-sessions/:sessionId — 取消注册会话
  fastify.delete<{ Params: { sessionId: string } }>(
    '/agents/feishu/registration-sessions/:sessionId',
    { onRequest: [fastify.authenticateIdentity] },
    async (req, reply) => {
      if (req.user.kind !== 'agent') {
        return reply.code(403).send({ error: 'agent only' })
      }
      try {
        const viewerKey = `agent:${req.user.sub}`
        return feishuAppRegistrationService.cancelSession(
          req.params.sessionId,
          req.user.sub,
          viewerKey,
        )
      } catch (error) {
        return sendFeishuError(reply, error)
      }
    },
  )

}
