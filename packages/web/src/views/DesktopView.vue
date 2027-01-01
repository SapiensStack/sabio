<template>
  <section ref="panel" class="desktop-panel fixed inset-0 z-[100] bg-neutral text-neutral-content flex flex-col">
    <header class="flex items-center gap-3 px-4 py-3 flex-wrap">
      <Monitor :size="18" />
      <strong>{{ status }}</strong>
      <span class="grow text-xs">{{ mode === 'control' ? 'Agent 仍可读取浏览器页面和截图，关闭窗口将自动交还控制权' : '仅观看' }}</span>
      <div v-if="mode === 'control' && connected" class="flex gap-1">
        <input v-model="draft" class="input input-sm text-base-content" maxlength="256"
          :disabled="typing" placeholder="将覆盖远端剪贴板" aria-label="桌面文本" autocomplete="off" />
        <button class="btn btn-sm" :disabled="typing || !draft" @click="sendText">粘贴文本</button>
      </div>
      <button v-if="mayControl" class="btn btn-sm btn-primary" :disabled="!connected" @click="change(mode === 'control')">
        {{ mode === 'control' ? '交还 Agent' : '接管操作' }}
      </button>
      <button v-if="mayControl && mode === 'paused'" class="btn btn-sm" :disabled="!connected" @click="change(true)">交还 Agent</button>
      <button v-if="retry" class="btn btn-sm" @click="connect">重新连接</button>
      <button class="btn btn-sm btn-ghost" title="全屏" @click="fullscreen"><Maximize :size="17" /></button>
      <button class="btn btn-sm btn-ghost" title="关闭" @click="close"><X :size="18" /></button>
    </header>
    <div ref="screen" class="grow min-h-0 bg-black overflow-hidden" />
  </section>
</template>

<script setup lang="ts">
import { ref, onMounted, onUnmounted, watch } from 'vue'
import { Monitor, Maximize, X } from 'lucide-vue-next'
import { useAuthStore } from '@/stores/auth'
import type RFB from '@novnc/novnc/lib/rfb.js'

const props = defineProps<{ agent: string }>()
const auth = useAuthStore()
const retry = ref(false)
const mode = ref('')
const connected = ref(false)
const mayControl = ref(false)
const status = ref('')
const screen = ref<HTMLElement>()
const panel = ref<HTMLElement>()
let control: WebSocket | undefined
let data: WebSocket | undefined
let rfb: RFB | undefined
let request: AbortController | undefined
let deadline: number
let switching = false
let reconnectTimer: number | undefined
let attempts = 0
let hadConnection = false
function waitForScreen() {
  window.clearTimeout(deadline)
  deadline = window.setTimeout(() => failed('桌面连接超时'), 30000)
}
const endpoint = (path: string) => new URL('/ws/desktop/' + path, location.origin.replace(/^http/, 'ws'))

const draft = ref('')
const typing = ref(false)

let pasteTimer: number
function sendText() {
  if (!draft.value || typing.value || !connected.value || mode.value !== 'control' ||
      control?.readyState !== WebSocket.OPEN) return
  typing.value = true
  control.send('paste:' + draft.value)
  draft.value = ''
  rfb?.focus()
  pasteTimer = window.setTimeout(() => failed('文本发送超时，请核对内容'), 5000)
}

function clearScreen() {
  window.clearTimeout(pasteTimer)
  draft.value = ''
  typing.value = false
  connected.value = false
  const old = data
  data = undefined
  if (old?.readyState === WebSocket.OPEN) rfb?.disconnect()
  rfb = undefined
  old?.close()
  screen.value?.replaceChildren()
}
function disconnect() {
  window.clearTimeout(reconnectTimer)
  reconnectTimer = undefined
  request?.abort()
  window.clearTimeout(deadline)
  clearScreen()
  const old = control
  control = undefined
  old?.close()
  mode.value = ''
  mayControl.value = false
  retry.value = true
}
function leave() {
  // Signal intent before closing either socket. Transport failures must stay paused.
  if (control?.readyState === WebSocket.OPEN) control.send('leave')
  disconnect()
}
function close() {
  leave()
  window.close()
  status.value = '桌面已关闭'
}
function failed(reason: string, reconnect = true) {
  disconnect()
  status.value = reason
  if (!reconnect) return
  const seconds = Math.min(2 ** Math.min(attempts++, 5), 30)
  status.value += '，' + seconds + ' 秒后重连'
  reconnectTimer = window.setTimeout(connect, seconds * 1000)
}
async function connect() {
  disconnect()
  retry.value = false
  status.value = '正在连接'
  const { signal } = request = new AbortController()
  waitForScreen()
  try {
    const response = await fetch('/api/desktop/' + encodeURIComponent(props.agent) + '?viewer=1', {
      headers: { Authorization: 'Bearer ' + auth.token }, cache: 'no-store', signal,
    })
    if (signal.aborted) return
    if (response.status === 401 || response.status === 403) return failed('登录已失效或无访问权限', false)
    if (!response.ok) throw Error()
    const info = await response.json()
    if (signal.aborted) return
    if (info.disabled) return failed('远程桌面未启用', false)
    if (!info.available || !info.session) return failed('桌面暂不可用')
    mayControl.value = info.control
    open(info.session)
  } catch {
    if (!signal.aborted) failed('无法连接桌面')
  }
}
function open(session: string) {
  switching = false
  const ws = control = new WebSocket(endpoint('view'))
  ws.onopen = () => ws.send(JSON.stringify({ agent: props.agent, token: auth.token, session }))
  ws.onclose = event => {
    if (control !== ws) return
    if (event.code === 4009) return failed('已有窗口正在观看', hadConnection && attempts < 5)
    if (event.code === 4003) return failed('会话校验失败', attempts < 2)
    failed('连接已结束')
  }
  ws.onmessage = async event => {
    if (control !== ws) return
    const msg = JSON.parse(event.data)
    if (typeof msg.pasted === 'boolean') {
      window.clearTimeout(pasteTimer)
      typing.value = false
      if (!switching) status.value = msg.pasted ? '真人接管中' : '粘贴失败，请检查文本和远端焦点'
      return
    }
    mode.value = msg.mode
    if (!msg.ticket) {
      status.value = msg.mode === 'paused' ? '等待人工协助' : '虚拟桌面'
      return
    }
    clearScreen()
    switching = false
    try {
      const { default: Client } = await import('@novnc/novnc/lib/rfb.js')
      if (control !== ws) return
      const channel = data = new WebSocket(endpoint('data'))
      channel.binaryType = 'arraybuffer'
      channel.onopen = () => channel.send(JSON.stringify({ agent: props.agent, ticket: msg.ticket }))
      channel.onclose = () => { if (data === channel && !switching) failed('画面连接失败') }
      channel.onmessage = frame => {
        if (data !== channel || !screen.value || frame.data !== 'ready') return
        const client = rfb = new Client(screen.value, channel)
        client.scaleViewport = true
        client.viewOnly = mode.value !== 'control'
        client.addEventListener('connect', () => {
          if (rfb !== client) return
          window.clearTimeout(deadline)
          attempts = 0
          hadConnection = true
          connected.value = true
          status.value = mode.value === 'control' ? '真人接管中' : mode.value === 'paused' ? '等待人工协助' : '虚拟桌面'
        })
        client.addEventListener('disconnect', () => { if (data === channel && !switching) failed('画面已断开') })
      }
    } catch { if (control === ws) failed('无法加载虚拟桌面') }
  }
}
function change(release: boolean) {
  window.clearTimeout(pasteTimer)
  switching = true
  waitForScreen()
  connected.value = false
  if (rfb) rfb.viewOnly = true
  status.value = release ? '正在交还' : '正在接管桌面'
  control?.send(release ? 'release' : 'take')
}
function fullscreen() {
  if (document.fullscreenElement) void document.exitFullscreen()
  else void panel.value?.requestFullscreen()
}
function offline() {
  if (control || !retry.value) failed('网络已断开')
}
function online() {
  if (reconnectTimer !== undefined) void connect()
}
function restore(event: PageTransitionEvent) {
  if (event.persisted) void connect()
}
function logout() {
  disconnect()
  window.close()
}
function accountChanged(event: StorageEvent) {
  if (event.key === 'tc_token' || event.key === null) logout()
}
watch(() => auth.token, logout)
watch(() => props.agent, agent => {
  hadConnection = false
  attempts = 0
  document.title = '虚拟桌面 · ' + agent
  void connect()
}, { immediate: true })
onMounted(() => {
  window.addEventListener('online', online)
  window.addEventListener('offline', offline)
  window.addEventListener('pageshow', restore)
  window.addEventListener('pagehide', leave)
  window.addEventListener('storage', accountChanged)
})
onUnmounted(() => {
  window.removeEventListener('online', online)
  window.removeEventListener('offline', offline)
  window.removeEventListener('pageshow', restore)
  window.removeEventListener('pagehide', leave)
  window.removeEventListener('storage', accountChanged)
  disconnect()
})
</script>
