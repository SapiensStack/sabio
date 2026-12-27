/**
 * 飞书租户访问凭证服务。
 *
 * 按飞书应用 appId 缓存 tenant_access_token，并在凭证临近过期时自动刷新。
 */

const FEISHU_TENANT_TOKEN_URL = 'https://open.feishu.cn/open-apis/auth/v3/tenant_access_token/internal'
const TOKEN_REFRESH_ADVANCE_MS = 5 * 60 * 1000
const DEFAULT_TOKEN_EXPIRE_SECONDS = 7200

/** 飞书应用凭据。 */
export interface FeishuAppCredentials {
  appId: string
  appSecret: string
}

interface FeishuTenantTokenResponse {
  code: number
  msg?: string
  tenant_access_token?: string
  expire?: number
}

interface CachedTenantToken {
  token: string
  expiresAt: number
}

/** 创建飞书租户访问凭证服务。 */
export function createFeishuTenantTokenService() {
  const tokenCache = new Map<string, CachedTenantToken>()
  const refreshTasks = new Map<string, Promise<string>>()

  /** 清除指定应用的 TAT 缓存，供上游认证失败后强制刷新。 */
  function invalidateFeishuTenantAccessToken(appId: string): void {
    tokenCache.delete(appId)
  }

  /** 获取指定飞书应用的 TAT；同一应用的并发刷新只执行一次。 */
  async function getFeishuTenantAccessToken(credentials: FeishuAppCredentials): Promise<string> {
    const appId = credentials.appId.trim()
    const appSecret = credentials.appSecret.trim()
    if (!appId || !appSecret) throw new Error('Feishu appId and appSecret are required')

    const cached = tokenCache.get(appId)
    if (cached && cached.expiresAt > Date.now() + TOKEN_REFRESH_ADVANCE_MS) return cached.token

    const runningTask = refreshTasks.get(appId)
    if (runningTask) return runningTask

    const refreshTask = requestFeishuTenantAccessToken({ appId, appSecret })
      .finally(() => refreshTasks.delete(appId))
    refreshTasks.set(appId, refreshTask)
    return refreshTask
  }

  /** 向飞书申请新的 TAT 并更新内存缓存。 */
  async function requestFeishuTenantAccessToken(credentials: FeishuAppCredentials): Promise<string> {
    const response = await fetch(FEISHU_TENANT_TOKEN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        app_id: credentials.appId,
        app_secret: credentials.appSecret,
      }),
      signal: AbortSignal.timeout(10_000),
    })
    const result = await response.json() as FeishuTenantTokenResponse
    if (!response.ok || result.code !== 0 || !result.tenant_access_token) {
      throw new Error(`Feishu tenant_access_token request failed: ${result.msg ?? response.statusText} (code=${result.code})`)
    }

    tokenCache.set(credentials.appId, {
      token: result.tenant_access_token,
      expiresAt: Date.now() + (result.expire ?? DEFAULT_TOKEN_EXPIRE_SECONDS) * 1000,
    })
    return result.tenant_access_token
  }

  return {
    invalidateFeishuTenantAccessToken,
    getFeishuTenantAccessToken,
  }
}

/** 飞书租户访问凭证服务公开 API。 */
export type FeishuTenantTokenService = ReturnType<typeof createFeishuTenantTokenService>
