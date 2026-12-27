import { readonly, ref } from 'vue'

export type ToastType = 'success' | 'error' | 'info' | 'warning'

export interface ToastItem {
  id: number
  type: ToastType
  message: string
}

const toasts = ref<ToastItem[]>([])
let nextId = 1

function push(type: ToastType, message: string, timeoutMs = 5000): number {
  const id = nextId++
  toasts.value.push({ id, type, message })
  if (timeoutMs > 0) {
    window.setTimeout(() => remove(id), timeoutMs)
  }
  return id
}

function remove(id: number): void {
  toasts.value = toasts.value.filter(item => item.id !== id)
}

export function useToast() {
  return {
    toasts: readonly(toasts),
    success: (message: string, timeoutMs?: number) => push('success', message, timeoutMs),
    error:   (message: string, timeoutMs?: number) => push('error',   message, timeoutMs),
    info:    (message: string, timeoutMs?: number) => push('info',    message, timeoutMs),
    warning: (message: string, timeoutMs?: number) => push('warning', message, timeoutMs),
    remove,
  }
}
