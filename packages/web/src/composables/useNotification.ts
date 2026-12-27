/**
 * useNotification
 * 封装 Browser Notification API。
 * - requestPermission(): 申请授权（首次调用会弹浏览器弹窗）
 * - notify(): 弹出通知
 * - isGranted(): 当前是否已授权
 */

export function isSupported(): boolean {
  return typeof window !== 'undefined' && 'Notification' in window
}

export function isGranted(): boolean {
  return isSupported() && Notification.permission === 'granted'
}

export async function requestPermission(): Promise<boolean> {
  if (!isSupported()) return false
  if (Notification.permission === 'granted') return true
  if (Notification.permission === 'denied') return false
  const result = await Notification.requestPermission()
  return result === 'granted'
}

export interface NotifyOptions {
  body?:    string
  icon?:    string
  onClick?: () => void
}

export function notify(title: string, opts: NotifyOptions = {}): void {
  if (!isGranted()) return
  const n = new Notification(title, {
    body: opts.body,
    icon: opts.icon ?? '/favicon.ico',
  })
  if (opts.onClick) {
    n.onclick = () => {
      window.focus()
      opts.onClick!()
    }
  }
}
