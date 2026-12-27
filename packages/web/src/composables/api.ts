/**
 * 简单 fetch 封装，自动带上 token
 */
const BASE = '/api'

/** 嵌入页注入的瞬时 person JWT，不写入浏览器持久化存储。 */
interface SessionAuth {
  kind: 'person'
  token: string
}

let sessionAuth: SessionAuth | null = null

/** 设置当前页面生命周期内使用的认证信息。 */
export function setSessionAuth(auth: SessionAuth): void {
  sessionAuth = auth
}

/** 清除当前页面生命周期内使用的认证信息。 */
export function clearSessionAuth(): void {
  sessionAuth = null
}

function getToken(): string {
  if (sessionAuth?.kind === 'person') return sessionAuth.token
  return localStorage.getItem('tc_token') ?? ''
}

/** 为普通聊天 API 写入当前 person JWT。 */
function applyChatAuthHeaders(headers: Record<string, string>): void {
  const token = getToken()
  if (token) headers.Authorization = `Bearer ${token}`
}

function getAdminToken(): string {
  return localStorage.getItem('tc_admin_token') ?? ''
}

/**
 * 管理后台 token：无论 admin 还是 person 经由管理后台登录，统一存在 tc_admin_token
 */
function getViewerToken(): string {
  return localStorage.getItem('tc_admin_token') ?? ''
}

/**
 * 通用 HTTP 请求方法
 * @param method HTTP 方法
 * @param path API 路径（不含 /api 前缀）
 * @param body 请求体（可选）
 * @param isAdmin 是否使用管理员 token
 */
async function request<T = unknown>(
  method: string,
  path: string,
  body: unknown = null,
  isAdmin = false
): Promise<T> {
  const headers: Record<string, string> = {}
  if (body) headers['Content-Type'] = 'application/json'
  if (isAdmin) {
    const token = getAdminToken()
    if (token) headers.Authorization = `Bearer ${token}`
  } else {
    applyChatAuthHeaders(headers)
  }

  const res = await fetch(`${BASE}${path}`, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined,
  })

  if (!res.ok) {
    const err = await res.json().catch(() => ({ error: res.statusText })) as { error?: string; error_code?: string }
    throw Object.assign(new Error(err.error ?? 'Request failed'), { status: res.status, error_code: err.error_code })
  }

  return res.json() as Promise<T>
}

/**
 * 文件上传（multipart/form-data）
 * 不设置 Content-Type，让浏览器自动带 boundary
 */
async function upload<T = unknown>(
  path: string,
  formData: FormData,
  isAdmin = false
): Promise<T> {
  const headers: Record<string, string> = {}
  if (isAdmin) {
    const token = getAdminToken()
    if (token) headers.Authorization = `Bearer ${token}`
  } else {
    applyChatAuthHeaders(headers)
  }

  const res = await fetch(`${BASE}${path}`, {
    method: 'POST',
    headers,
    body: formData,
  })

  if (!res.ok) {
    const err = await res.json().catch(() => ({ error: res.statusText })) as { error?: string; error_code?: string }
    throw Object.assign(new Error(err.error ?? 'Upload failed'), { status: res.status, error_code: err.error_code })
  }

  return res.json() as Promise<T>
}

export const api = {
  get: <T = unknown>(path: string, isAdmin = false): Promise<T> =>
    request<T>('GET', path, null, isAdmin),
  post: <T = unknown>(path: string, body: unknown, isAdmin = false): Promise<T> =>
    request<T>('POST', path, body, isAdmin),
  delete: <T = unknown>(path: string, isAdmin = false): Promise<T> =>
    request<T>('DELETE', path, null, isAdmin),
  upload: {
    /**
     * 上传聊天附件，返回可访问 URL 和服务端识别的文件信息。
     * @param file     任意非空文件
     * @param session  会话信息，用于服务端按 session 分目录存储
     */
    image: (file: File, session: { kind: string; from: string; to: string }): Promise<{
      url: string
      name: string
      kind: 'image' | 'file'
    }> => {
      const formData = new FormData()
      formData.append('file', file)
      formData.append('kind', session.kind)
      formData.append('from', session.from)
      formData.append('to', session.to)
      return upload('/chat-upload/attachment', formData)
    },
  },
}

export const adminApi = {
  get: <T = unknown>(path: string): Promise<T> =>
    request<T>('GET', path, null, true),
  post: <T = unknown>(path: string, body: unknown): Promise<T> =>
    request<T>('POST', path, body, true),
  put: <T = unknown>(path: string, body: unknown): Promise<T> =>
    request<T>('PUT', path, body, true),
  patch: <T = unknown>(path: string, body: unknown): Promise<T> =>
    request<T>('PATCH', path, body, true),
  delete: <T = unknown>(path: string): Promise<T> =>
    request<T>('DELETE', path, null, true),
  upload: <T = unknown>(path: string, formData: FormData): Promise<T> =>
    upload<T>(path, formData, true),
}

/**
 * 管理后台自适应 API：自动选择 admin token 或 person token
 * person 进入管理后台时用此 api 访问模板、部门、监控、工作流等接口
 */
async function viewerRequest<T = unknown>(
  method: string,
  path: string,
  body: unknown = null,
): Promise<T> {
  const token = getViewerToken()
  const headers: Record<string, string> = {}
  if (body) headers['Content-Type'] = 'application/json'
  if (token) headers['Authorization'] = `Bearer ${token}`

  const res = await fetch(`${BASE}${path}`, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined,
  })

  if (!res.ok) {
    const err = await res.json().catch(() => ({ error: res.statusText })) as { error?: string; error_code?: string }
    throw Object.assign(new Error(err.error ?? 'Request failed'), { status: res.status, error_code: err.error_code })
  }

  return res.json() as Promise<T>
}

async function viewerUpload<T = unknown>(path: string, formData: FormData): Promise<T> {
  const token = getViewerToken()
  const headers: Record<string, string> = {}
  if (token) headers['Authorization'] = `Bearer ${token}`

  const res = await fetch(`${BASE}${path}`, {
    method: 'POST',
    headers,
    body: formData,
  })

  if (!res.ok) {
    const err = await res.json().catch(() => ({ error: res.statusText })) as { error?: string; error_code?: string }
    throw Object.assign(new Error(err.error ?? 'Upload failed'), { status: res.status, error_code: err.error_code })
  }

  return res.json() as Promise<T>
}

export const viewerAdminApi = {
  get: <T = unknown>(path: string): Promise<T> =>
    viewerRequest<T>('GET', path),
  post: <T = unknown>(path: string, body: unknown): Promise<T> =>
    viewerRequest<T>('POST', path, body),
  put: <T = unknown>(path: string, body: unknown): Promise<T> =>
    viewerRequest<T>('PUT', path, body),
  patch: <T = unknown>(path: string, body: unknown): Promise<T> =>
    viewerRequest<T>('PATCH', path, body),
  delete: <T = unknown>(path: string): Promise<T> =>
    viewerRequest<T>('DELETE', path),
  upload: <T = unknown>(path: string, formData: FormData): Promise<T> =>
    viewerUpload<T>(path, formData),
}
