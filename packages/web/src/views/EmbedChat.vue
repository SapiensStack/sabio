<template>
  <div data-embed-chat :data-theme="embedTheme" class="embed-chat h-screen min-h-0 overflow-hidden bg-base-100">
    <ChatWindow
      v-if="status === 'authenticated' && chatTarget"
      :kind="chatTarget.kind"
      :peer-id="chatTarget.peerId"
      :first-message-context="firstMessageContext"
      embedded
    />
    <div v-else class="embed-status h-full flex items-center justify-center bg-base-200 p-6" role="status" aria-live="polite">
      <div class="max-w-sm text-center">
        <span v-if="status !== 'error'" class="loading loading-spinner loading-md text-primary" />
        <div v-else class="text-error text-3xl">!</div>
        <h1 class="mt-3 text-base font-semibold">{{ statusTitle }}</h1>
        <p class="mt-1 text-sm text-base-content/60">{{ statusMessage }}</p>
        <button v-if="status === 'error'" class="btn btn-primary btn-sm mt-4" @click="requestAuthorization">
          重新授权
        </button>
      </div>
    </div>
    <AppToast />
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import ChatWindow from '@/components/ChatWindow.vue'
import AppToast from '@/components/AppToast.vue'
import { clearSessionAuth, setSessionAuth } from '@/composables/api'
import { teamchat } from '@/composables/useTeamchat'
import { useTeamchatStore } from '@/composables/useTeamchatStore'
import { useAuthStore } from '@/stores/auth'
import type {
  EmbedAuthRequestMessage,
  EmbedAuthResponseMessage,
  EmbedChatTarget,
  EmbedStatusMessage,
} from '@/embedTypes'

const AUTH_TIMEOUT_MS = 15_000

type EmbedStatus = 'starting' | 'authorizing' | 'authenticating' | 'authenticated' | 'error'

const auth = useAuthStore()
const teamchatStore = useTeamchatStore()
const { locale } = useI18n()
const status = ref<EmbedStatus>('starting')
const embedTheme = ref<'light' | 'dracula'>('light')
const errorMessage = ref('')
const chatTarget = ref<{ kind: 'direct' | 'group'; peerId: string } | null>(null)
const requestId = ref('')
const firstMessageContext = ref('')
let parentOrigin = ''
let authTimer: ReturnType<typeof setTimeout> | null = null
let appName = ''
let appId = ''
let sessionToken = ''
let temporaryGroupId = ''
let temporaryGroupDismissed = false

/** 根据显式参数或 Referrer 确定唯一可信宿主来源。 */
function resolveParentOrigin(): string {
  const configured = new URLSearchParams(window.location.search).get('parentOrigin')
  const referrerOrigin = document.referrer ? new URL(document.referrer).origin : ''
  if (configured) {
    const configuredOrigin = new URL(configured).origin
    if (referrerOrigin && configuredOrigin !== referrerOrigin) {
      throw new Error('parentOrigin 与实际宿主来源不一致')
    }
    return configuredOrigin
  }
  if (referrerOrigin) return referrerOrigin
  throw new Error('缺少 parentOrigin，且无法从 Referrer 识别宿主来源')
}

/** 从嵌入 URL 读取宿主应用标识，生成仅用于本次会话首条消息的上下文。 */
function resolveApplicationContext(): string {
  const params = new URLSearchParams(window.location.search)
  const normalize = (value: string | null, maxLength: number): string =>
    (value ?? '').replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, maxLength)
  appName = normalize(params.get('appName'), 100)
  appId = normalize(params.get('appId'), 100)
  if (!appName && !appId) return ''

  const displayName = appName || appId
  const identity = appName && appId ? `（应用 ID：${appId}）` : ''
  return `【来源上下文】这是来自“${displayName}”平台${identity}的用户反馈。`
}

/** 页面离开时尽力解散 iframe 创建的临时群。 */
function dismissTemporaryGroup(keepalive: boolean): void {
  if (!temporaryGroupId || temporaryGroupDismissed || !sessionToken) return
  temporaryGroupDismissed = true
  const groupId = temporaryGroupId
  temporaryGroupId = ''
  void fetch(`/api/groups/${encodeURIComponent(groupId)}`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${sessionToken}` },
    keepalive,
  }).catch(() => undefined)
}

/** 仅向已验证的宿主窗口发送协议消息。 */
function postToParent(message: EmbedAuthRequestMessage | EmbedStatusMessage): void {
  window.parent.postMessage(message, parentOrigin)
}

/** 校验宿主响应是否具备嵌入登录所需的最小字段。 */
function isAuthResponse(value: unknown): value is EmbedAuthResponseMessage {
  if (!value || typeof value !== 'object') return false
  const message = value as Partial<EmbedAuthResponseMessage>
  if (message.type !== 'sabio:auth-response' || message.requestId !== requestId.value) return false
  if (!message.chat || !['direct', 'group'].includes(message.chat.kind)) return false
  if (typeof message.chat.peerId !== 'string' || !message.chat.peerId.trim()) return false
  return message.auth?.type === 'person' && typeof message.auth.token === 'string' && message.auth.token.length > 0
}

/** 使用宿主提供的瞬时授权初始化 SDK 和目标会话。 */
async function authenticate(message: EmbedAuthResponseMessage): Promise<void> {
  status.value = 'authenticating'
  if (authTimer) clearTimeout(authTimer)

  embedTheme.value = message.options?.theme === 'dracula' ? 'dracula' : 'light'
  if (message.options?.locale) locale.value = message.options.locale

  sessionToken = message.auth.token
  setSessionAuth({ kind: 'person', token: message.auth.token })
  await teamchat.restoreSession(message.auth.token)

  if (!teamchat.currentUser) throw new Error('无法获取当前登录用户')
  auth.user = teamchat.currentUser
  await teamchat.connect()
  await teamchat.sessions.syncReadStatus().catch(() => undefined)
  teamchatStore.markSynced()

  if (message.chat.kind === 'group') {
    const displayName = appName || appId || '嵌入式聊天'
    const group = await teamchat.groups.createGroup({
      name: `[临时] ${displayName}用户反馈`,
      memberIds: [message.chat.peerId.trim()],
    })
    temporaryGroupId = group.id
    temporaryGroupDismissed = false
    await Promise.all([teamchat.sessions.fetchUsers(), teamchat.sessions.fetchGroups()])
    chatTarget.value = { kind: 'group', peerId: group.id }
  } else {
    await teamchat.sessions.fetchUsers()
    chatTarget.value = { kind: 'direct', peerId: message.chat.peerId.trim() }
  }
  status.value = 'authenticated'
  postToParent({ type: 'sabio:authenticated', requestId: requestId.value })
}

/** 接收唯一宿主窗口对当前授权请求的响应。 */
function handleParentMessage(event: MessageEvent<unknown>): void {
  if (status.value !== 'authorizing') return
  if (event.source !== window.parent || event.origin !== parentOrigin || !isAuthResponse(event.data)) return
  void authenticate(event.data).catch(handleError)
}

/** 向宿主声明就绪并发起一次新的授权请求。 */
function requestAuthorization(): void {
  if (!parentOrigin) return
  if (authTimer) clearTimeout(authTimer)
  dismissTemporaryGroup(false)
  teamchat.disconnect()
  clearSessionAuth()
  auth.user = null
  sessionToken = ''
  chatTarget.value = null
  requestId.value = crypto.randomUUID()
  errorMessage.value = ''
  status.value = 'authorizing'
  postToParent({ type: 'sabio:ready', requestId: requestId.value })
  postToParent({ type: 'sabio:auth-request', requestId: requestId.value })
  authTimer = setTimeout(() => handleError(new Error('宿主应用授权超时')), AUTH_TIMEOUT_MS)
}

/** 统一展示错误并通知宿主。 */
function handleError(error: unknown): void {
  if (authTimer) clearTimeout(authTimer)
  errorMessage.value = error instanceof Error ? error.message : String(error)
  status.value = 'error'
  if (parentOrigin && requestId.value) {
    postToParent({ type: 'sabio:error', requestId: requestId.value, error: errorMessage.value })
  }
}

const statusTitle = computed(() => status.value === 'error' ? '聊天加载失败' : '正在连接 Sabio')
const statusMessage = computed(() => {
  if (status.value === 'authorizing') return '正在等待宿主应用授权…'
  if (status.value === 'authenticating') return '授权成功，正在建立聊天连接…'
  if (status.value === 'error') return errorMessage.value
  return '正在初始化嵌入式聊天…'
})

onMounted(() => {
  try {
    if (window.parent === window) throw new Error('该页面只能通过 iframe 使用')
    parentOrigin = resolveParentOrigin()
    firstMessageContext.value = resolveApplicationContext()
    window.addEventListener('message', handleParentMessage)
    window.addEventListener('pagehide', handlePageHide)
    requestAuthorization()
  } catch (error) {
    handleError(error)
  }
})

/** pagehide 比组件卸载更适合页面关闭场景，keepalive 允许请求在卸载后继续。 */
function handlePageHide(): void {
  dismissTemporaryGroup(true)
}

onBeforeUnmount(() => {
  if (authTimer) clearTimeout(authTimer)
  window.removeEventListener('message', handleParentMessage)
  window.removeEventListener('pagehide', handlePageHide)
  dismissTemporaryGroup(false)
  teamchat.sessions.flushReadStatus()
  teamchat.disconnect()
  clearSessionAuth()
  auth.user = null
})
</script>

<style scoped src="./embed-chat.css"></style>
