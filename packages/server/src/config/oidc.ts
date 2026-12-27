/**
 * Sabio OIDC Provider 配置。
 *
 * 完整 JSON（包括 Client Secret）由 SABIO_OIDC_PROVIDERS_JSON Secret 注入，
 * 前端只能通过公开接口读取 id、name 和 buttonText。
 */
export type OidcTokenEndpointAuthMethod = 'client_secret_basic' | 'client_secret_post' | 'none'

/** 单个标准 OIDC Provider 的服务端配置。 */
export interface OidcProviderConfig {
  id: string
  name: string
  buttonText: string
  issuer: string
  clientId: string
  clientSecret?: string
  tokenEndpointAuthMethod: OidcTokenEndpointAuthMethod
  scopes: string[]
  enabled: boolean
}

interface RawOidcProviderConfig {
  id?: unknown
  name?: unknown
  buttonText?: unknown
  issuer?: unknown
  clientId?: unknown
  clientSecret?: unknown
  tokenEndpointAuthMethod?: unknown
  scopes?: unknown
  enabled?: unknown
}

const PROVIDER_ID_PATTERN = /^[a-z0-9][a-z0-9_-]{0,31}$/
const AUTH_METHODS = new Set<OidcTokenEndpointAuthMethod>([
  'client_secret_basic',
  'client_secret_post',
  'none',
])

/** 读取必填字符串字段并输出可定位的配置错误。 */
function requiredString(value: unknown, field: string, providerIndex: number): string {
  if (typeof value !== 'string' || !value.trim()) {
    throw new Error(`[oidc] providers[${providerIndex}].${field} 必须是非空字符串`)
  }
  return value.trim()
}

/** 校验并规范化单个 Provider。 */
function parseProvider(raw: RawOidcProviderConfig, index: number): OidcProviderConfig {
  const id = requiredString(raw.id, 'id', index)
  if (!PROVIDER_ID_PATTERN.test(id)) {
    throw new Error(`[oidc] providers[${index}].id 格式非法: ${id}`)
  }

  const issuer = requiredString(raw.issuer, 'issuer', index).replace(/\/+$/, '')
  const issuerUrl = new URL(issuer)
  if (issuerUrl.protocol !== 'https:' && process.env.SABIO_OIDC_ALLOW_INSECURE_HTTP !== 'true') {
    throw new Error(`[oidc] Provider ${id} 的 issuer 必须使用 HTTPS`)
  }

  const tokenEndpointAuthMethod = (raw.tokenEndpointAuthMethod ?? 'client_secret_basic') as OidcTokenEndpointAuthMethod
  if (!AUTH_METHODS.has(tokenEndpointAuthMethod)) {
    throw new Error(`[oidc] Provider ${id} 的 tokenEndpointAuthMethod 不受支持`)
  }

  const clientSecret = typeof raw.clientSecret === 'string' && raw.clientSecret
    ? raw.clientSecret
    : undefined
  if (tokenEndpointAuthMethod !== 'none' && !clientSecret) {
    throw new Error(`[oidc] Provider ${id} 使用 ${tokenEndpointAuthMethod} 时必须配置 clientSecret`)
  }

  const scopes = Array.isArray(raw.scopes)
    ? [...new Set(raw.scopes.filter((scope): scope is string => typeof scope === 'string' && !!scope.trim()).map(scope => scope.trim()))]
    : ['openid', 'profile', 'email']
  if (!scopes.includes('openid')) {
    throw new Error(`[oidc] Provider ${id} 的 scopes 必须包含 openid`)
  }

  const name = requiredString(raw.name, 'name', index)
  return {
    id,
    name,
    buttonText: typeof raw.buttonText === 'string' && raw.buttonText.trim()
      ? raw.buttonText.trim()
      : `使用${name}登录`,
    issuer,
    clientId: requiredString(raw.clientId, 'clientId', index),
    clientSecret,
    tokenEndpointAuthMethod,
    scopes,
    enabled: raw.enabled !== false,
  }
}

/** 解析全部 OIDC Provider；未配置时返回空列表，账号密码登录仍可使用。 */
export function loadOidcProviders(rawValue = process.env.SABIO_OIDC_PROVIDERS_JSON): OidcProviderConfig[] {
  if (!rawValue?.trim()) return []

  let parsed: unknown
  try {
    parsed = JSON.parse(rawValue)
  } catch (error) {
    throw new Error(`[oidc] SABIO_OIDC_PROVIDERS_JSON 不是合法 JSON: ${(error as Error).message}`)
  }
  if (!Array.isArray(parsed)) {
    throw new Error('[oidc] SABIO_OIDC_PROVIDERS_JSON 必须是数组')
  }

  const providers = parsed.map((item, index) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      throw new Error(`[oidc] providers[${index}] 必须是对象`)
    }
    return parseProvider(item as RawOidcProviderConfig, index)
  }).filter(provider => provider.enabled)

  const ids = new Set<string>()
  for (const provider of providers) {
    if (ids.has(provider.id)) throw new Error(`[oidc] Provider id 重复: ${provider.id}`)
    ids.add(provider.id)
  }
  return providers
}

/** 读取用于派生 OIDC Cookie 加密密钥的 JWT Secret。 */
export function getOidcCookieKeyMaterial(rawValue = process.env.SABIO_JWT_SECRET): string {
  const secret = rawValue?.trim()
  if (!secret || secret.length < 32) {
    throw new Error('[oidc] 启用 OIDC 时 SABIO_JWT_SECRET 至少需要 32 个字符')
  }
  return secret
}
