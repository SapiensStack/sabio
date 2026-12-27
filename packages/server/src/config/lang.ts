export const ZH_AGENT_LANG = 'zh'
export const EN_AGENT_LANG = 'en'
export const DEFAULT_AGENT_LANG = ZH_AGENT_LANG
export const AGENT_LANGS = [ZH_AGENT_LANG, EN_AGENT_LANG] as const

export type AgentLang = typeof AGENT_LANGS[number]

export function isAgentLang(lang: unknown): lang is AgentLang {
  return AGENT_LANGS.includes(lang as AgentLang)
}
