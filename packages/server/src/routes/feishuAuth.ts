/**
 * 飞书扫码登录接口
 *
 * GET /auth/feishu-callback
 *   前端飞书 QRLogin JS SDK 扫码后拿到 tmp_code，跳转飞书授权页换取 code。
 *   飞书回调本接口后，服务端用 code + 主应用 appId/appSecret 换取 user_access_token
 *   再调飞书 /authen/v1/user_info 拿 union_id
 *   根据 union_id 查找/创建 sabio person 账号并回填 channel_bindings
 *   最终写入前端 localStorage 并跳转到聊天页或管理后台
 *
 * GET /auth/feishu-config
 *   前端用于获取飞书主应用的 appId（用于初始化 QRLogin SDK）
 *   appSecret 不下发，仅在服务端使用
 */
import type { FastifyInstance, FastifyRequest } from 'fastify'
import type { SabioFeishuUser } from '../services/feishuIdentity.js'
import type { AppCradle } from '../di/container.js'

interface SabioFeishuLoginSession {
  user: SabioFeishuUser
  chatToken: string | null
  adminToken: string | null
}

// ── 读取主应用配置（环境变量）─────────────────────────────
const FEISHU_APP_ID     = process.env.SABIO_FEISHU_APP_ID     ?? ''
const FEISHU_APP_SECRET = process.env.SABIO_FEISHU_APP_SECRET ?? ''

// ── 飞书 API 调用（OAuth 流程专用）───────────────────────────

interface FeishuTokenResp {
  code:               number
  msg:                string
  error?:             string
  error_description?: string
  access_token?:      string
  refresh_token?:     string
  token_type?:        string
  expires_in?:        number
  refresh_expires_in?: number
  scope?:             string
  data?: {
    access_token:     string
    refresh_token:    string
    token_type:       string
    expires_in:       number
    refresh_expires_in: number
    scope:            string
  }
}

interface FeishuUserInfoResp {
  code:   number
  msg:    string
  data?: {
    name:       string
    en_name:    string
    avatar_url: string
    avatar_thumb: string
    avatar_middle: string
    avatar_big: string
    open_id:    string
    union_id:   string
    email:      string
    enterprise_email: string
    job_title:  string
    city:       string
    country:    string
    work_station: string
    employee_no:  string
    employee_type: number
    mobile:     string
    gender:     number
    status: {
      is_frozen:    boolean
      is_resigned:  boolean
      is_activated: boolean
      is_exited:    boolean
      is_unjoin:    boolean
    }
  }
}

function getHeaderValue(value: string | string[] | undefined): string {
  return Array.isArray(value) ? value[0] ?? '' : value ?? ''
}

function getRequestOrigin(req: FastifyRequest): string {
  const forwardedProto = getHeaderValue(req.headers['x-forwarded-proto']).split(',')[0]?.trim()
  const forwardedHost = getHeaderValue(req.headers['x-forwarded-host']).split(',')[0]?.trim()
  const host = forwardedHost || getHeaderValue(req.headers.host)
  const proto = forwardedProto || req.protocol || 'https'

  return host ? `${proto}://${host}` : ''
}

function extractCode(value: unknown): string {
  if (typeof value === 'string') {
    const raw = value.trim()
    if (!raw) return ''
    try {
      const parsed = JSON.parse(raw) as unknown
      const code = extractCode(parsed)
      return code || raw
    } catch {
      return raw
    }
  }

  if (value && typeof value === 'object') {
    const payload = value as {
      code?: unknown
      loginTmpCode?: unknown
      tmp_code?: unknown
      data?: unknown
    }
    for (const item of [payload.code, payload.loginTmpCode, payload.tmp_code]) {
      if (typeof item === 'string' && item.trim()) return item.trim()
    }
    return extractCode(payload.data)
  }

  return ''
}

/**
 * 用 authorization code 换取 user_access_token。
 * 飞书要求 redirect_uri 必传，且必须和授权 URL 中的 redirect_uri 一致。
 */
async function exchangeToken(code: string, redirectUri: string): Promise<string> {
  const resp = await fetch('https://open.feishu.cn/open-apis/authen/v2/oauth/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      grant_type:    'authorization_code',
      client_id:     FEISHU_APP_ID,
      client_secret: FEISHU_APP_SECRET,
      code,
      redirect_uri:  redirectUri,
    }),
  })
  const json = await resp.json() as FeishuTokenResp
  const accessToken = json.data?.access_token || json.access_token
  if (json.code !== 0 || !accessToken) {
    const message = json.msg || json.error_description || json.error || 'unknown error'
    throw new Error(`飞书 token 换取失败: ${message} (code=${json.code}, keys=${Object.keys(json).join(',')})`)
  }
  return accessToken
}

/**
 * 用 user_access_token 拿用户信息（含 union_id / name / avatar）
 * 飞书接口：GET /open-apis/authen/v1/user_info
 */
async function fetchFeishuUserInfo(accessToken: string): Promise<{
  unionId: string
  name:    string
  avatar:  string
}> {
  const resp = await fetch('https://open.feishu.cn/open-apis/authen/v1/user_info', {
    headers: { Authorization: `Bearer ${accessToken}` },
  })
  const json = await resp.json() as FeishuUserInfoResp
  if (json.code !== 0 || !json.data?.union_id) {
    throw new Error(`飞书用户信息获取失败: ${json.msg} (code=${json.code})`)
  }
  return {
    unionId: json.data.union_id,
    name:    json.data.name || json.data.en_name || '飞书用户',
    avatar:  json.data.avatar_middle || json.data.avatar_url || '',
  }
}

function createFeishuLoginSession(
  fastify: FastifyInstance,
  user: SabioFeishuUser,
  target: 'chat' | 'admin',
): SabioFeishuLoginSession {
  return {
    user,
    chatToken: target === 'chat'
      ? fastify.jwt.sign({ sub: user.id, kind: 'person' })
      : null,
    adminToken: target === 'admin'
      ? fastify.jwt.sign({ sub: user.id, kind: 'person', scope: 'admin' })
      : null,
  }
}

function renderLoginCallbackHtml(
  session: SabioFeishuLoginSession,
  target: 'chat' | 'admin',
): string {
  const userJson = JSON.stringify(session.user)
  const chatTokenJson = session.chatToken ? JSON.stringify(session.chatToken) : 'null'
  const adminTokenJson = session.adminToken ? JSON.stringify(session.adminToken) : 'null'
  const destination = target === 'admin' ? '/admin' : '/chat'

  return `<!doctype html>
<html>
<head>
  <meta charset="utf-8">
  <title>Sabio Feishu Login</title>
</head>
<body>
  <script>
    if (${chatTokenJson} !== null) {
      localStorage.setItem('tc_token', ${chatTokenJson});
      localStorage.setItem('tc_user', JSON.stringify(${userJson}));
    }
    if (${adminTokenJson} !== null) {
      localStorage.setItem('tc_admin_token', ${adminTokenJson});
      localStorage.setItem('tc_admin', JSON.stringify(${userJson}));
    }
    location.replace(${JSON.stringify(destination)});
  </script>
  飞书登录成功，正在跳转...
</body>
</html>`
}

// ── 路由注册 ───────────────────────────────────────────────

export default async function feishuAuthRoutes(
  fastify: FastifyInstance,
  options: { dependencies: Pick<AppCradle, 'feishuIdentity'> },
): Promise<void> {
  const {
    isFeishuConfigured,
    resolveSabioUserByFeishuUnionId,
  } = options.dependencies.feishuIdentity

  async function resolveSabioUserByFeishuCode(code: string, redirectUri: string): Promise<SabioFeishuUser> {
    const accessToken = await exchangeToken(code, redirectUri)
    const { unionId, name, avatar } = await fetchFeishuUserInfo(accessToken)
    return resolveSabioUserByFeishuUnionId({ unionId, name, avatar })
  }
  /**
   * GET /auth/feishu-config
   * 前端用于判断是否展示飞书登录入口，以及拿到 appId 初始化 QRLogin SDK
   */
  fastify.get('/auth/feishu-config', async (_req, reply) => {
    if (!isFeishuConfigured()) {
      return reply.code(200).send({ enabled: false })
    }
    return { enabled: true, appId: FEISHU_APP_ID }
  })

  /**
   * GET /auth/feishu-callback
   * 飞书开放平台配置的 redirect_uri。QRLogin 拿到 tmp_code 后会跳转飞书授权页，
   * 飞书再携带真正的 authorization code 回调到这里。
   */
  fastify.get<{ Querystring: { code?: string; state?: string } }>('/auth/feishu-callback', async (req, reply) => {
    const code = extractCode(req.query.code)
    if (!code) {
      return reply.code(400).type('text/html; charset=utf-8').send('飞书登录失败：缺少授权码')
    }

    try {
      const origin = getRequestOrigin(req)
      const redirectUri = `${origin}/api/auth/feishu-callback`
      const target = req.query.state === 'sabio_login_admin' ? 'admin' : 'chat'
      const user = await resolveSabioUserByFeishuCode(code, redirectUri)
      const session = createFeishuLoginSession(fastify, user, target)

      return reply
        .type('text/html; charset=utf-8')
        .send(renderLoginCallbackHtml(session, target))
    } catch (e) {
      fastify.log.warn({ err: e }, '[feishu-callback] login failed')
      return reply.code(401).type('text/html; charset=utf-8').send('飞书登录失败，请返回登录页重试')
    }
  })
}
