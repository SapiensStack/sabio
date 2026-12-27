/**
 * useFeishuLogin
 * 飞书扫码登录 composable，封装：
 *   - 拉取后端飞书配置（是否启用、appId）
 *   - 动态加载飞书 QRLogin JS SDK
 *   - 弹窗状态管理（showModal）
 *   - postMessage 监听 → 换 sabio token → 写入 auth store
 *
 * LoginView.vue 只需调用此 composable，不关心任何飞书细节。
 */

import { ref, onUnmounted } from 'vue'
import { api } from '@/composables/api'

// 飞书 QRLogin JS SDK CDN 地址
const FEISHU_QR_SDK_URL =
  'https://lf-package-cn.feishucdn.com/obj/feishu-static/lark/passport/qrcode/LarkSSOSDKWebQRCode-1.0.3.js'

interface FeishuLoginOptions {
  target?: 'chat' | 'admin'
}

function extractFeishuCode(data: unknown): string {
  if (typeof data === 'string') {
    const raw = data.trim()
    if (!raw) return ''
    try {
      const parsed = JSON.parse(raw) as unknown
      const code = extractFeishuCode(parsed)
      return code || raw
    } catch {
      return raw
    }
  }

  if (data && typeof data === 'object') {
    const payload = data as {
      code?: unknown
      loginTmpCode?: unknown
      tmp_code?: unknown
      data?: unknown
    }
    for (const value of [payload.code, payload.loginTmpCode, payload.tmp_code]) {
      if (typeof value === 'string' && value.trim()) return value.trim()
    }
    return extractFeishuCode(payload.data)
  }

  return ''
}

export function useFeishuLogin(options: FeishuLoginOptions = {}) {
  const target = options.target ?? 'chat'

  // ── 状态 ────────────────────────────────────────────────
  const feishuEnabled = ref(false)
  const feishuAppId   = ref('')
  const showModal     = ref(false)   // 控制 LoginView 中弹窗的显隐
  const loading       = ref(false)
  const error         = ref('')

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let qrLoginObj: any = null

  // ── SDK 加载（只加载一次）────────────────────────────────
  function loadFeishuSdk(): Promise<void> {
    return new Promise((resolve, reject) => {
      if ((window as any).QRLogin) { resolve(); return }
      if (document.getElementById('feishu-qr-sdk')) {
        // script 标签已插入但还未 load，等它
        const existing = document.getElementById('feishu-qr-sdk') as HTMLScriptElement
        existing.addEventListener('load',  () => resolve())
        existing.addEventListener('error', () => reject(new Error('飞书 SDK 加载失败')))
        return
      }
      const script    = document.createElement('script')
      script.id       = 'feishu-qr-sdk'
      script.src      = FEISHU_QR_SDK_URL
      script.onload   = () => resolve()
      script.onerror  = () => {
        script.remove()
        reject(new Error('飞书 SDK 加载失败，请检查网络'))
      }
      document.head.appendChild(script)
    })
  }

  // ── 拉取飞书配置 ─────────────────────────────────────────
  async function fetchFeishuConfig(): Promise<void> {
    try {
      const res = await api.get<{ enabled: boolean; appId?: string }>('/auth/feishu-config')
      feishuEnabled.value = res.enabled
      feishuAppId.value   = res.appId ?? ''
    } catch {
      feishuEnabled.value = false
    }
  }

  // ── postMessage 回调 ─────────────────────────────────────
  function handleQRMessage(event: MessageEvent): void {
    if (!qrLoginObj?.matchOrigin(event.origin)) return
    const loginTmpCode = extractFeishuCode(event.data)
    if (!loginTmpCode) return

    // QRLogin 返回的是 tmp_code，需要带回飞书 authorize URL 换取真正的 authorization code。
    window.removeEventListener('message', handleQRMessage)
    showModal.value = false
    loading.value   = true
    error.value     = ''
    window.location.href = `${buildAuthorizeUrl()}&tmp_code=${encodeURIComponent(loginTmpCode)}`
  }

  function buildAuthorizeUrl(): string {
    const redirectUri = encodeURIComponent(`${location.origin}/api/auth/feishu-callback`)
    const state = encodeURIComponent(target === 'admin' ? 'sabio_login_admin' : 'sabio_login_chat')
    return `https://passport.feishu.cn/suite/passport/oauth/authorize?client_id=${feishuAppId.value}&redirect_uri=${redirectUri}&response_type=code&state=${state}`
  }

  // ── 打开弹窗并初始化 QRLogin ─────────────────────────────
  async function openModal(): Promise<void> {
    error.value   = ''
    showModal.value = true

    try {
      await loadFeishuSdk()
      if (!showModal.value) return
    } catch (e: any) {
      error.value = e.message
      showModal.value = false
      return
    }

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const QRLogin = (window as any).QRLogin
    if (!QRLogin) {
      error.value = '飞书 SDK 未就绪，请刷新重试'
      showModal.value = false
      return
    }

    const authorizeUrl = buildAuthorizeUrl()
    const goto = authorizeUrl
    if (import.meta.env.DEV) {
      console.debug('[feishu-login] redirectUri:', `${location.origin}/api/auth/feishu-callback`)
      console.debug('[feishu-login] goto:', goto)
    }

    qrLoginObj = QRLogin({
      id:     'feishu-qr-container',
      goto,
      width:  '280',
      height: '280',
    })

    window.addEventListener('message', handleQRMessage)
  }

  // ── 关闭弹窗 ─────────────────────────────────────────────
  function closeModal(): void {
    showModal.value = false
    error.value     = ''
    window.removeEventListener('message', handleQRMessage)
    qrLoginObj = null
  }

  // ── 对外暴露的主入口 ─────────────────────────────────────
  // LoginView 只需调用 startFeishuLogin，不感知弹窗细节
  async function startFeishuLogin(): Promise<void> {
    await openModal()
  }

  // 组件卸载时清理监听
  onUnmounted(closeModal)

  return {
    feishuEnabled,
    showModal,
    loading,
    error,
    fetchFeishuConfig,
    startFeishuLogin,
    closeModal,
  }
}
