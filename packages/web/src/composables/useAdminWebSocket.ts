/**
 * 管理员 WebSocket composable
 * 连接 /ws/admin，只向已认证的管理员推送 topic 事件。
 */
import { ref, onUnmounted } from 'vue'
import type { WsOutgoingMsg } from '@/types'

type MessageHandler = (msg: WsOutgoingMsg) => void

let ws: WebSocket | null = null
let refCount = 0
const connected = ref<boolean>(false)
const handlers = new Set<MessageHandler>()

function getAdminToken(): string {
  return localStorage.getItem('tc_admin_token') ?? ''
}

function getWsUrl(): string {
  const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:'
  const token = getAdminToken()
  return `${proto}//${window.location.host}/ws/admin?token=${encodeURIComponent(token)}`
}

function connect(): void {
  if (ws && ws.readyState <= 1 /* CONNECTING or OPEN */) return

  ws = new WebSocket(getWsUrl())

  ws.onopen = () => {
    connected.value = true
  }

  ws.onclose = () => {
    connected.value = false
    ws = null
    // 重连（若还有使用者）
    if (refCount > 0) {
      setTimeout(connect, 3000)
    }
  }

  ws.onerror = () => {
    ws?.close()
  }

  ws.onmessage = (event: MessageEvent) => {
    try {
      const msg = JSON.parse(event.data as string) as WsOutgoingMsg
      for (const h of handlers) {
        h(msg)
      }
    } catch {
      // ignore parse errors
    }
  }
}

function disconnect(): void {
  ws?.close()
  ws = null
  connected.value = false
}

export function useAdminWebSocket(): {
  connected: typeof connected
  onMessage: (handler: MessageHandler) => () => void
} {
  refCount++
  connect()

  onUnmounted(() => {
    refCount--
    if (refCount <= 0) {
      refCount = 0
      disconnect()
    }
  })

  function onMessage(handler: MessageHandler): () => void {
    handlers.add(handler)
    return () => { handlers.delete(handler) }
  }

  return { connected, onMessage }
}
