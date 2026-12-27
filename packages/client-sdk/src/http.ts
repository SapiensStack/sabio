import type { FetchFactory } from './types.js'

type AuthMode =
  | { kind: 'none' }
  | { kind: 'jwt'; token: string }
  | { kind: 'api-token'; token: string }

/**
 * 轻量 HTTP 客户端，封装 fetch
 * 支持两种认证模式：
 * - jwt: Authorization: Bearer <token>（person）
 * - api-token: x-api-token: <token>（agent）
 *
 * 可通过 fetchFactory 注入自定义 fetch 实现（小程序、旧 Node.js、测试 Mock 等）。
 */
export class HttpClient {
  private baseUrl: string
  private auth: AuthMode = { kind: 'none' }
  private _fetch: FetchFactory
  private _runtime: string | null = null
  private _runtimeVersion: string | null = null

  constructor(baseUrl: string, fetchFactory?: FetchFactory) {
    // 去掉末尾斜杠
    this.baseUrl = baseUrl.replace(/\/$/, '')
    // 默认使用 globalThis.fetch（运行时查找，支持单元测试替换 globalThis.fetch）
    this._fetch = fetchFactory ?? ((...args: Parameters<FetchFactory>) => (globalThis as unknown as { fetch: FetchFactory }).fetch(...args))
  }

  setJwt(token: string | null): void {
    this.auth = token ? { kind: 'jwt', token } : { kind: 'none' }
  }

  setApiToken(token: string | null): void {
    this.auth = token ? { kind: 'api-token', token } : { kind: 'none' }
  }

  /** 设置运行时信息，agent 请求时带入 x-runtime / x-runtime-version header */
  setRuntime(runtime: string | null, version: string | null): void {
    this._runtime = runtime
    this._runtimeVersion = version
  }

  private async _request<T>(method: string, path: string, body?: unknown): Promise<T> {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
    }
    if (this.auth.kind === 'jwt') {
      headers['Authorization'] = `Bearer ${this.auth.token}`
    } else if (this.auth.kind === 'api-token') {
      headers['x-api-token'] = this.auth.token
    }
    // 运行时 header（agent 请求时带入）
    if (this._runtime)        headers['x-runtime']         = this._runtime
    if (this._runtimeVersion) headers['x-runtime-version'] = this._runtimeVersion

    const res = await this._fetch(`${this.baseUrl}${path}`, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    })

    if (!res.ok) {
      let message = `HTTP ${res.status}`
      try {
        const err = await res.json() as { error?: string }
        if (err.error) message = err.error
      } catch { /* ignore */ }
      throw new Error(message)
    }

    return res.json() as Promise<T>
  }

  get<T>(path: string): Promise<T> {
    return this._request<T>('GET', path)
  }

  post<T>(path: string, body: unknown): Promise<T> {
    return this._request<T>('POST', path, body)
  }

  /** 发送 multipart/form-data，Content-Type 由运行时自动附加 boundary。 */
  async postFormData<T>(path: string, formData: FormData): Promise<T> {
    const headers: Record<string, string> = {}
    if (this.auth.kind === 'jwt') headers.Authorization = `Bearer ${this.auth.token}`
    if (this.auth.kind === 'api-token') headers['x-api-token'] = this.auth.token
    if (this._runtime) headers['x-runtime'] = this._runtime
    if (this._runtimeVersion) headers['x-runtime-version'] = this._runtimeVersion

    const response = await this._fetch(`${this.baseUrl}${path}`, { method: 'POST', headers, body: formData })
    if (!response.ok) {
      let message = `HTTP ${response.status}`
      try {
        const error = await response.json() as { error?: string }
        if (error.error) message = error.error
      } catch { /* ignore non-JSON error responses */ }
      throw new Error(message)
    }
    return response.json() as Promise<T>
  }

  delete<T = void>(path: string): Promise<T> {
    return this._request<T>('DELETE', path)
  }
}
