/** OIDC 短时 Cookie 的领域模型、加密和完整性保护服务。 */
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'crypto'
import type { SabioOidcUser } from './oidcIdentity.js'

const OIDC_COOKIE_KEY_CONTEXT = 'sabio:oidc-cookie:v1\0'
const TRANSACTION_TTL_MS = 5 * 60 * 1000
const COMPLETION_TTL_MS = 60 * 1000
const SESSION_TTL_MS = 8 * 60 * 60 * 1000
const LOGOUT_TTL_MS = 5 * 60 * 1000

/** OIDC 登录目标。 */
export type OidcLoginTarget = 'chat' | 'admin'

/** Authorization 请求与 Callback 之间保存的登录交易。 */
export interface OidcTransaction {
  providerId: string
  state: string
  nonce: string
  codeVerifier: string
  target: OidcLoginTarget
  redirect: string
}

/** Callback 验证完成后交付给 Web 的一次性 Sabio 会话。 */
export interface OidcCompletion {
  token: string
  user: SabioOidcUser
  target: OidcLoginTarget
  redirect: string
}

/** 用于发起 Provider End Session 的本地 OIDC 会话。 */
export interface OidcSession {
  providerId: string
  idToken?: string
}

/** Provider 退出回跳时校验的状态。 */
export interface OidcLogoutState {
  state: string
  redirect: string
}

/** 待写入浏览器的加密 Cookie 和 Max-Age。 */
export interface OidcSealedCookie {
  value: string
  maxAgeSeconds: number
}

interface OidcCookieEnvelope<T> {
  purpose: string
  expiresAt: number
  value: T
}

/** 从 JWT Secret 做用途隔离，派生固定长度 AES-256 密钥。 */
function deriveKey(secret: string): Buffer {
  return createHash('sha256').update(OIDC_COOKIE_KEY_CONTEXT, 'utf8').update(secret, 'utf8').digest()
}

/** 创建集中管理密钥、用途和有效期的 OIDC Cookie 服务。 */
export function createOidcCookieService(secret: string, now: () => number = Date.now) {
  const key = deriveKey(secret)

  /** 加密带用途和过期时间的 Cookie 内容。 */
  function seal<T>(purpose: string, value: T, ttlMs: number): OidcSealedCookie {
    const iv = randomBytes(12)
    const cipher = createCipheriv('aes-256-gcm', key, iv)
    const payload: OidcCookieEnvelope<T> = {
      purpose,
      expiresAt: now() + ttlMs,
      value,
    }
    const ciphertext = Buffer.concat([
      cipher.update(JSON.stringify(payload), 'utf8'),
      cipher.final(),
    ])
    return {
      value: [iv, cipher.getAuthTag(), ciphertext].map(part => part.toString('base64url')).join('.'),
      maxAgeSeconds: ttlMs / 1000,
    }
  }

  /** 解密并校验 Cookie 的用途、完整性和有效期。 */
  function open<T>(purpose: string, token: string): T {
    const parts = token.split('.')
    if (parts.length !== 3) throw new Error('OIDC cookie format invalid')

    const [ivValue, tagValue, ciphertextValue] = parts
    const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(ivValue, 'base64url'))
    decipher.setAuthTag(Buffer.from(tagValue, 'base64url'))
    const plaintext = Buffer.concat([
      decipher.update(Buffer.from(ciphertextValue, 'base64url')),
      decipher.final(),
    ]).toString('utf8')
    const envelope = JSON.parse(plaintext) as OidcCookieEnvelope<T>
    if (envelope.purpose !== purpose) throw new Error('OIDC cookie purpose invalid')
    if (!Number.isFinite(envelope.expiresAt) || envelope.expiresAt < now()) {
      throw new Error('OIDC cookie expired')
    }
    return envelope.value
  }

  return {
    createTransaction: (value: OidcTransaction) => seal('oidc-transaction', value, TRANSACTION_TTL_MS),
    readTransaction: (token: string) => open<OidcTransaction>('oidc-transaction', token),
    createCompletion: (value: OidcCompletion) => seal('oidc-completion', value, COMPLETION_TTL_MS),
    readCompletion: (token: string) => open<OidcCompletion>('oidc-completion', token),
    createSession: (value: OidcSession) => seal('oidc-session', value, SESSION_TTL_MS),
    readSession: (token: string) => open<OidcSession>('oidc-session', token),
    createLogoutState: (value: OidcLogoutState) => seal('oidc-logout', value, LOGOUT_TTL_MS),
    readLogoutState: (token: string) => open<OidcLogoutState>('oidc-logout', token),
  }
}

/** OIDC Cookie 服务公开类型。 */
export type OidcCookieService = ReturnType<typeof createOidcCookieService>
