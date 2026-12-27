/**
 * useClientSettings
 * 客户端个性化配置，存储在 localStorage，跨会话持久化。
 *
 * 当前配置项：
 *   - theme:             显示主题（'light' | 'dracula'）
 *   - inputHeight:       聊天输入框高度（px）
 *   - sidebarWidth:      左侧会话列表宽度（px）
 *   - notificationsOn:   是否开启浏览器通知（默认 true）
 *   - locale:            界面语言（'en' | 'zh-CN'，默认 'zh-CN'）
 */

import { ref, watch } from 'vue'
import { DEFAULT_LOCALE, type SupportedLocale } from '@/i18n/constants'
import { CLIENT_SETTINGS_KEY } from './clientSettingsConstants'

export type Theme         = 'light' | 'dracula'
export type SendShortcut  = 'enter' | 'ctrl+enter'
export type Locale        = SupportedLocale

export interface ClientSettings {
  theme:             Theme
  inputHeight:       number
  sidebarWidth:      number
  sendShortcut:      SendShortcut
  notificationsOn:   boolean
  locale:            Locale
}

const DEFAULTS: ClientSettings = {
  theme:           'light',
  inputHeight:     112,
  sidebarWidth:    288,
  sendShortcut:    'ctrl+enter',
  notificationsOn: true,
  locale:          DEFAULT_LOCALE,
}

function load(): ClientSettings {
  const result = { ...DEFAULTS }
  try {
    const raw = localStorage.getItem(CLIENT_SETTINGS_KEY)
    if (raw) {
      Object.assign(result, JSON.parse(raw))
    }
  } catch {
    /* ignore */
  }
  return result
}

function save(settings: ClientSettings): void {
  try {
    localStorage.setItem(CLIENT_SETTINGS_KEY, JSON.stringify(settings))
  } catch {
    /* ignore */
  }
}

// 单例：全局共享同一份 reactive 设置
const settings = ref<ClientSettings>(load())

// 自动持久化 + 同步 <html data-theme>
watch(settings, (val) => {
  save(val)
  document.documentElement.setAttribute('data-theme', val.theme)
}, { deep: true, immediate: true })

export function useClientSettings() {
  return { settings }
}
