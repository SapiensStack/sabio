import { createI18n } from 'vue-i18n'
import zhCN from './locales/zh-CN'
import en from './locales/en'
import {
  DEFAULT_LOCALE,
  FALLBACK_LOCALE,
  isSupportedLocale,
  type SupportedLocale,
} from './constants'
import { CLIENT_SETTINGS_KEY } from '@/composables/clientSettingsConstants'

export type { SupportedLocale } from './constants'

/** 从 settings 里读语言，默认中文 */
function getInitialLocale(): SupportedLocale {
  try {
    const raw = localStorage.getItem(CLIENT_SETTINGS_KEY)
    if (raw) {
      const parsed = JSON.parse(raw) as { locale?: string }
      if (isSupportedLocale(parsed.locale)) {
        return parsed.locale
      }
    }
  } catch { /* ignore */ }
  return DEFAULT_LOCALE
}

export const i18n = createI18n({
  legacy: false,
  locale: getInitialLocale(),
  fallbackLocale: FALLBACK_LOCALE,
  messages: {
    [DEFAULT_LOCALE]:  zhCN,
    [FALLBACK_LOCALE]: en,
  },
})

/**
 * 切换语言，同步持久化到 sabio:client-settings。
 */
export async function loadLocale(lang: SupportedLocale): Promise<void> {
  ;(i18n.global.locale as unknown as { value: string }).value = lang
  document.documentElement.setAttribute('lang', lang)

  // 同步写回 settings（局部更新，不覆盖其他字段）
  try {
    const raw  = localStorage.getItem(CLIENT_SETTINGS_KEY)
    const prev = raw ? (JSON.parse(raw) as Record<string, unknown>) : {}
    localStorage.setItem(CLIENT_SETTINGS_KEY, JSON.stringify({ ...prev, locale: lang }))
  } catch { /* ignore */ }
}
