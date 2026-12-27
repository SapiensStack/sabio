/**
 * 标准 OIDC Authorization Code 登录路由。
 *
 * 服务端负责 Discovery、state、nonce、S256 PKCE、Callback 换码和 ID Token 校验；
 * 浏览器只会获得 Sabio 自身 JWT，不接触 Provider Token。
 */
import type { FastifyInstance } from 'fastify'
import {
  ClientSecretBasic,
  ClientSecretPost,
  None,
  authorizationCodeGrant,
  buildAuthorizationUrl,
  buildEndSessionUrl,
  calculatePKCECodeChallenge,
  discovery,
  fetchUserInfo,
  randomNonce,
  randomPKCECodeVerifier,
  randomState,
  type Configuration,
} from 'openid-client'
import type { AppCradle } from '../di/types.js'
import {
  loadOidcProviders,
  type OidcProviderConfig,
} from '../config/oidc.js'
import type {
  OidcCompletion,
  OidcLoginTarget,
  OidcLogoutState,
  OidcSession,
  OidcTransaction,
} from '../services/oidcCookie.js'
import type { OidcIdentityClaims } from '../services/oidcIdentity.js'
import { getPublicBaseUrl } from '../utils/publicBaseUrl.js'

/** 对 state 做安全编码，避免把特殊字符放进 Cookie 名。 */
function transactionCookieName(state: string, secure: boolean): string {
  const encoded = Buffer.from(state).toString('base64url').slice(0, 24)
  return `${secure ? '__Host-' : ''}sabio_oidc_tx_${encoded}`
}

/** 统一约束站内跳转，防止开放重定向和相似路径越界。 */
export function getSafeOidcRedirect(value: unknown, target: OidcLoginTarget): string {
  const fallback = target === 'admin' ? '/admin' : '/chat'
  if (typeof value !== 'string' || !value.startsWith('/') || value.startsWith('//')) return fallback
  const allowedPrefix = target === 'admin' ? '/admin' : '/chat'
  if (value !== allowedPrefix && !value.startsWith(`${allowedPrefix}/`) && !value.startsWith(`${allowedPrefix}?`)) {
    return fallback
  }
  return value
}

/** 创建 OIDC 路由。 */
export default async function oidcAuthRoutes(
  fastify: FastifyInstance,
  options: { dependencies: Pick<AppCradle, 'oidcCookie' | 'oidcIdentity' | 'oidcLifecycle'> },
): Promise<void> {
  const providers = loadOidcProviders()

  /** 返回可安全下发给登录页的 Provider 展示信息。 */
  fastify.get('/auth/oidc/providers', async () => ({
    providers: providers.map(({ id, name, buttonText }) => ({ id, name, buttonText })),
  }))

  if (providers.length === 0) return

  const publicUrl = getPublicBaseUrl()
  if (new URL(publicUrl).protocol !== 'https:' && process.env.SABIO_OIDC_ALLOW_INSECURE_HTTP !== 'true') {
    throw new Error('[oidc] 启用 OIDC 时 SABIO_HOST 必须使用 HTTPS')
  }
  const callbackUrl = `${publicUrl}/api/auth/oidc/callback`
  const logoutRedirectUrl = `${publicUrl}/oidc/logout-complete`
  const oidcCookie = options.dependencies.oidcCookie
  const secureCookies = new URL(publicUrl).protocol === 'https:'
  const cookiePrefix = secureCookies ? '__Host-' : ''
  const completionCookieName = `${cookiePrefix}sabio_oidc_completion`
  const sessionCookieName = `${cookiePrefix}sabio_oidc_session`
  const logoutCookieName = `${cookiePrefix}sabio_oidc_logout`
  const providerMap = new Map(providers.map(provider => [provider.id, provider]))
  const configurationCache = new Map<string, Promise<Configuration>>()

  /** 根据 Provider 认证方式创建并缓存 Discovery 配置。 */
  function getConfiguration(provider: OidcProviderConfig): Promise<Configuration> {
    const cached = configurationCache.get(provider.id)
    if (cached) return cached

    const clientAuthentication = provider.tokenEndpointAuthMethod === 'none'
      ? None()
      : provider.tokenEndpointAuthMethod === 'client_secret_post'
        ? ClientSecretPost(provider.clientSecret)
        : ClientSecretBasic(provider.clientSecret)
    const pending = discovery(
      new URL(provider.issuer),
      provider.clientId,
      {
        client_secret: provider.clientSecret,
        redirect_uris: [callbackUrl],
        response_types: ['code'],
        token_endpoint_auth_method: provider.tokenEndpointAuthMethod,
      },
      clientAuthentication,
    ).catch(error => {
      configurationCache.delete(provider.id)
      throw error
    })
    configurationCache.set(provider.id, pending)
    return pending
  }

  /** 所有 OIDC Cookie 都是 HttpOnly，并按公网协议决定是否启用 Secure。 */
  function cookieOptions(maxAgeSeconds: number) {
    return {
      path: '/',
      httpOnly: true,
      secure: secureCookies,
      sameSite: 'lax' as const,
      maxAge: maxAgeSeconds,
    }
  }

  /** 删除 Cookie 时保留 __Host- 前缀要求的安全属性。 */
  function clearCookieOptions() {
    return {
      path: '/',
      secure: secureCookies,
      sameSite: 'lax' as const,
    }
  }

  /** 发起 Authorization Code + S256 PKCE 登录。 */
  fastify.get<{
    Querystring: { provider?: string; target?: string; redirect?: string }
  }>('/auth/oidc/login', async (request, reply) => {
    const provider = request.query.provider ? providerMap.get(request.query.provider) : undefined
    if (!provider) return reply.code(400).send({ error: 'Unknown OIDC provider' })

    const target: OidcLoginTarget = request.query.target === 'admin' ? 'admin' : 'chat'
    const state = randomState()
    const nonce = randomNonce()
    const codeVerifier = randomPKCECodeVerifier()
    const codeChallenge = await calculatePKCECodeChallenge(codeVerifier)
    const transaction: OidcTransaction = {
      providerId: provider.id,
      state,
      nonce,
      codeVerifier,
      target,
      redirect: getSafeOidcRedirect(request.query.redirect, target),
    }
    const transactionCookie = oidcCookie.createTransaction(transaction)
    reply.setCookie(
      transactionCookieName(state, secureCookies),
      transactionCookie.value,
      cookieOptions(transactionCookie.maxAgeSeconds),
    )

    const configuration = await getConfiguration(provider)
    const authorizationUrl = buildAuthorizationUrl(configuration, {
      redirect_uri: callbackUrl,
      response_type: 'code',
      scope: provider.scopes.join(' '),
      state,
      nonce,
      code_challenge: codeChallenge,
      code_challenge_method: 'S256',
    })
    return reply.redirect(authorizationUrl.toString())
  })

  /** 校验 Callback、换取并验证 Token，然后生成一次性 Sabio 登录完成凭据。 */
  fastify.get<{ Querystring: Record<string, string | undefined> }>(
    '/auth/oidc/callback',
    async (request, reply) => {
      const state = request.query.state
      if (!state) return reply.code(400).send({ error: 'OIDC state missing' })

      const cookieName = transactionCookieName(state, secureCookies)
      const encryptedTransaction = request.cookies[cookieName]
      reply.clearCookie(cookieName, clearCookieOptions())
      if (!encryptedTransaction) return reply.code(400).send({ error: 'OIDC transaction missing or expired' })

      let failureTarget: OidcLoginTarget = 'chat'
      try {
        const transaction = oidcCookie.readTransaction(encryptedTransaction)
        failureTarget = transaction.target
        if (transaction.state !== state) throw new Error('OIDC state mismatch')

        const provider = providerMap.get(transaction.providerId)
        if (!provider) throw new Error('OIDC provider disabled')
        const configuration = await getConfiguration(provider)
        const currentUrl = new URL(callbackUrl)
        for (const [key, value] of Object.entries(request.query)) {
          if (typeof value === 'string') currentUrl.searchParams.set(key, value)
        }

        const tokens = await authorizationCodeGrant(configuration, currentUrl, {
          expectedState: transaction.state,
          expectedNonce: transaction.nonce,
          pkceCodeVerifier: transaction.codeVerifier,
        })
        const idTokenClaims = tokens.claims()
        if (!idTokenClaims?.sub) throw new Error('OIDC ID Token subject missing')

        let claims: OidcIdentityClaims = idTokenClaims as OidcIdentityClaims
        if (tokens.access_token && configuration.serverMetadata().userinfo_endpoint) {
          const userInfo = await fetchUserInfo(configuration, tokens.access_token, idTokenClaims.sub)
          claims = { ...claims, ...userInfo, sub: idTokenClaims.sub } as OidcIdentityClaims
        }

        const registrationContext = {
          provider: { id: provider.id, issuer: provider.issuer },
          claims,
          tokens: { accessToken: tokens.access_token },
          log: fastify.log,
        }
        let registrationData: unknown
        const resolution = await options.dependencies.oidcIdentity.resolveOidcUser(
          provider.id,
          provider.issuer,
          claims,
          {
            async resolveRegistrationUser() {
              const registrationResolution = await options.dependencies.oidcLifecycle
                .resolveRegistrationUser(registrationContext)
              registrationData = registrationResolution?.data
              return registrationResolution?.userId ?? null
            },
          },
        )
        const lifecycleContext = {
          ...registrationContext,
          user: resolution.user,
          ...(resolution.registered && registrationData !== undefined ? { registrationData } : {}),
        }
        if (resolution.registered) {
          await options.dependencies.oidcLifecycle.runRegisterSuccess(lifecycleContext)
        }
        await options.dependencies.oidcLifecycle.runLoginSuccess(lifecycleContext)

        const user = resolution.user
        const token = transaction.target === 'admin'
          ? fastify.jwt.sign({ sub: user.id, kind: 'person', scope: 'admin' })
          : fastify.jwt.sign({ sub: user.id, kind: 'person' })
        const completion: OidcCompletion = {
          token,
          user,
          target: transaction.target,
          redirect: transaction.redirect,
        }
        const completionCookie = oidcCookie.createCompletion(completion)
        reply.setCookie(completionCookieName, completionCookie.value, cookieOptions(completionCookie.maxAgeSeconds))
        const oidcSession: OidcSession = {
          providerId: provider.id,
          ...(tokens.id_token ? { idToken: tokens.id_token } : {}),
        }
        const sessionCookie = oidcCookie.createSession(oidcSession)
        reply.setCookie(sessionCookieName, sessionCookie.value, cookieOptions(sessionCookie.maxAgeSeconds))
        return reply.redirect(`${publicUrl}/oidc/complete`)
      } catch (error) {
        request.log.warn({ err: error }, '[oidc] callback failed')
        const loginPath = failureTarget === 'admin' ? '/admin/login' : '/login'
        return reply.redirect(`${publicUrl}${loginPath}?oidc_error=login_failed`)
      }
    },
  )

  /** 原子消费登录完成凭据，把 Sabio JWT 交付给现有 Web Auth Store。 */
  fastify.post('/auth/oidc/complete', async (request, reply) => {
    const encryptedCompletion = request.cookies[completionCookieName]
    reply.clearCookie(completionCookieName, clearCookieOptions())
    if (!encryptedCompletion) return reply.code(401).send({ error: 'OIDC completion missing or expired' })

    try {
      return oidcCookie.readCompletion(encryptedCompletion)
    } catch {
      return reply.code(401).send({ error: 'OIDC completion invalid or expired' })
    }
  })

  /** 清理本地 OIDC 状态，并在 Provider 支持时生成标准 End Session URL。 */
  fastify.post<{ Body: { target?: string } }>('/auth/oidc/logout', async (request, reply) => {
    const target: OidcLoginTarget = request.body?.target === 'admin' ? 'admin' : 'chat'
    const finalRedirect = target === 'admin' ? '/admin/login' : '/login'
    const encryptedSession = request.cookies[sessionCookieName]
    reply.clearCookie(sessionCookieName, clearCookieOptions())
    if (!encryptedSession) return { logoutUrl: null, redirect: finalRedirect }

    try {
      const session = oidcCookie.readSession(encryptedSession)
      const provider = providerMap.get(session.providerId)
      if (!provider) return { logoutUrl: null, redirect: finalRedirect }
      const configuration = await getConfiguration(provider)
      if (!configuration.serverMetadata().end_session_endpoint) {
        return { logoutUrl: null, redirect: finalRedirect }
      }

      const state = randomState()
      const logoutState: OidcLogoutState = { state, redirect: finalRedirect }
      const logoutCookie = oidcCookie.createLogoutState(logoutState)
      reply.setCookie(logoutCookieName, logoutCookie.value, cookieOptions(logoutCookie.maxAgeSeconds))
      const logoutUrl = buildEndSessionUrl(configuration, {
        post_logout_redirect_uri: logoutRedirectUrl,
        state,
        ...(session.idToken ? { id_token_hint: session.idToken } : {}),
      })
      return { logoutUrl: logoutUrl.toString(), redirect: finalRedirect }
    } catch (error) {
      request.log.warn({ err: error }, '[oidc] logout preparation failed')
      return { logoutUrl: null, redirect: finalRedirect }
    }
  })

  /** Provider 退出回跳后校验 state，并返回最终的聊天端或管理端登录页。 */
  fastify.post<{ Body: { state?: string } }>('/auth/oidc/logout-complete', async (request, reply) => {
    const encryptedLogoutState = request.cookies[logoutCookieName]
    reply.clearCookie(logoutCookieName, clearCookieOptions())
    if (!encryptedLogoutState) return { redirect: '/login' }

    try {
      const logoutState = oidcCookie.readLogoutState(encryptedLogoutState)
      return { redirect: request.body?.state === logoutState.state ? logoutState.redirect : '/login' }
    } catch {
      return { redirect: '/login' }
    }
  })
}
