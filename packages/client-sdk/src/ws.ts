import type { WebSocketLike, WsFactory, ReconnectOptions } from './types.js'

const DEFAULT_RECONNECT: Required<ReconnectOptions> = {
  baseDelay: 1000,
  maxDelay: 30000,
  maxAttempts: Infinity,
}

const PING_INTERVAL_MS = 30_000

interface WsManagerOptions {
  url: string
  wsFactory?: WsFactory
  reconnect: false | ReconnectOptions
  /** 日志前缀，默认 '[sabio-sdk]'；设为 null 禁用所有日志 */
  logPrefix?: string | null
  /** 每次 ping 时调用，返回的字段合并进 ping 帧 */
  pingExtra?: () => Record<string, string>
  onOpen: () => void
  onClose: () => void
  onMessage: (data: string) => void
  onError: (err: Error) => void
  onReconnecting: (attempt: number) => void
}

/**
 * WebSocket 连接管理器
 * 负责连接、断线重连（指数退避）、消息收发
 */
export class WsManager {
  private ws: WebSocketLike | null = null
  private opts: WsManagerOptions
  private attempt = 0
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null
  private pingTimer: ReturnType<typeof setInterval> | null = null
  private stopped = false

  private _log(msg: string): void {
    if (this.opts.logPrefix === null) return
    console.log(`${this.opts.logPrefix ?? '[sabio-sdk]'} ${msg}`)
  }

  constructor(opts: WsManagerOptions) {
    this.opts = opts
  }

  connect(): void {
    this.stopped = false
    this.attempt = 0  // 只在主动发起连接时归零
    this._open()
  }

  disconnect(): void {
    this.stopped = true
    this._clearTimer()
    this._clearPing()
    if (this.ws) {
      // 先清除 ws 事件，防止 close() 触发 onclose 回调
      this.ws.onopen = null
      this.ws.onmessage = null
      this.ws.onerror = null
      this.ws.onclose = null
      this.ws.close(1000, 'client disconnect')
      this.ws = null
    }
    // 主动断开时通知上层
    this.opts.onClose()
  }

  send(data: string): void {
    if (this.ws && this.ws.readyState === 1 /* OPEN */) {
      this.ws.send(data)
    } else {
      throw new Error(
        `WebSocket is not open (readyState=${this.ws?.readyState ?? 'no-ws'})`
      )
    }
  }

  private _open(): void {
    const { url, wsFactory } = this.opts
    const ws: WebSocketLike = wsFactory
      ? wsFactory(url)
      : new (globalThis as unknown as { WebSocket: new (url: string) => WebSocketLike }).WebSocket(url)

    this.ws = ws

    ws.onopen = () => {
      // 连接成功：不归零 attempt，让 maxAttempts 语义贯穿整个生命周期
      // attempt 只在 connect() 主动调用时归零
      this._clearTimer()
      this._startPing()
      if (this.attempt > 0) {
        this._log(`reconnected (attempt=${this.attempt})`)
      } else {
        this._log('connected')
      }
      this.opts.onOpen()
    }

    ws.onmessage = (evt) => {
      this.opts.onMessage(evt.data)
    }

    let closeFired = false
    const handleClose = () => {
      if (closeFired || this.stopped) return
      closeFired = true
      this._clearPing()
      this.ws = null
      this._log('disconnected')
      this.opts.onClose()
      this._scheduleReconnect()
    }

    ws.onerror = () => {
      this.opts.onError(new Error('WebSocket error'))
      // Node.js 内置 WebSocket 在连接失败时只触发 onerror，不触发 onclose
      // 主动调用 handleClose 确保重连链路不中断
      handleClose()
    }

    ws.onclose = () => {
      handleClose()
    }
  }

  private _scheduleReconnect(): void {
    const { reconnect } = this.opts
    if (reconnect === false) return

    const cfg = { ...DEFAULT_RECONNECT, ...(reconnect ?? {}) }
    if (this.attempt >= cfg.maxAttempts) return

    this.attempt++
    const delay = Math.min(cfg.baseDelay * Math.pow(2, this.attempt - 1), cfg.maxDelay)

    this._log(`reconnecting in ${delay}ms (attempt=${this.attempt})`)
    this.opts.onReconnecting(this.attempt)
    this.reconnectTimer = setTimeout(() => {
      if (!this.stopped) this._open()
    }, delay)
  }

  private _clearTimer(): void {
    if (this.reconnectTimer !== null) {
      clearTimeout(this.reconnectTimer)
      this.reconnectTimer = null
    }
  }

  private _startPing(): void {
    this._clearPing()
    this.pingTimer = setInterval(() => {
      if (this.ws && this.ws.readyState === 1 /* OPEN */) {
        const frame: Record<string, string> = { type: 'ping' }
        if (this.opts.pingExtra) Object.assign(frame, this.opts.pingExtra())
        this.ws.send(JSON.stringify(frame))
      }
    }, PING_INTERVAL_MS)
  }

  private _clearPing(): void {
    if (this.pingTimer !== null) {
      clearInterval(this.pingTimer)
      this.pingTimer = null
    }
  }
}
