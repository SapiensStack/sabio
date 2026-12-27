export const DEFAULT_LOCALE = 'zh-CN'
export const FALLBACK_LOCALE = 'en'
export const SUPPORTED_LOCALES = [DEFAULT_LOCALE, FALLBACK_LOCALE] as const

export type SupportedLocale = typeof SUPPORTED_LOCALES[number]

export function isSupportedLocale(locale: unknown): locale is SupportedLocale {
  return SUPPORTED_LOCALES.includes(locale as SupportedLocale)
}

export const DEFAULT_AGENT_LANG = 'zh'
export const AGENT_LANGS = [DEFAULT_AGENT_LANG, 'en'] as const
export type AgentLang = typeof AGENT_LANGS[number]

export const AGENT_LANG_OPTIONS: Array<{ value: AgentLang; labelKey: string }> = [
  { value: DEFAULT_AGENT_LANG, labelKey: 'userForm.langPrefZh' },
  { value: 'en', labelKey: 'userForm.langPrefEn' },
]

export function isAgentLang(lang: unknown): lang is AgentLang {
  return AGENT_LANGS.includes(lang as AgentLang)
}
