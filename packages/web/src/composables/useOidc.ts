/** 标准 OIDC 登录和退出的前端薄封装。 */
import { ref } from 'vue'
import { api } from '@/composables/api'

export interface OidcProvider {
  id: string
  name: string
  buttonText: string
}

/** 只接受当前站点内的绝对路径。 */
export function getSafeRedirect(value: unknown, fallback: string): string {
  const redirect = Array.isArray(value) ? value[0] : value
  if (typeof redirect !== 'string') return fallback
  if (!redirect.startsWith('/') || redirect.startsWith('//')) return fallback
  return redirect
}

/** 提供登录页所需的 Provider 列表和跳转能力。 */
export function useOidcProviders() {
  const providers = ref<OidcProvider[]>([])
  const loadingProviderId = ref('')

  /** 从服务端读取启用的 Provider，不暴露任何 Client 密钥。 */
  async function fetchProviders(): Promise<void> {
    const result = await api.get<{ providers: OidcProvider[] }>('/auth/oidc/providers')
      .catch(() => ({ providers: [] }))
    providers.value = result.providers
  }

  /** 导航到服务端登录入口，由服务端创建 state、nonce 和 PKCE。 */
  function startOidcLogin(providerId: string, target: 'chat' | 'admin', redirect: string): void {
    loadingProviderId.value = providerId
    const params = new URLSearchParams({ provider: providerId, target, redirect })
    window.location.assign(`/api/auth/oidc/login?${params.toString()}`)
  }

  return { providers, loadingProviderId, fetchProviders, startOidcLogin }
}

/** 清理 Provider 会话，并导航到标准 End Session 或本地登录页。 */
export async function logoutOidc(target: 'chat' | 'admin'): Promise<void> {
  const result = await api.post<{ logoutUrl: string | null; redirect: string }>(
    '/auth/oidc/logout',
    { target },
  ).catch(() => ({ logoutUrl: null, redirect: target === 'admin' ? '/admin/login' : '/login' }))
  window.location.assign(result.logoutUrl || result.redirect)
}
