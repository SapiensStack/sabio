/**
 * Onboarding Sabio 消息协议
 *
 * 引导流程只使用一种消息格式：普通 Sabio 消息 + `sabio://onboarding/v1` meta。
 * 领域层出站时通过 encodeGuide 编码 GuideMessage，Web 前端和外部渠道各自解读；
 * 入站时通过 parseUserInput 将用户回复解析为结构化 ParsedInput。
 *
 * 用户回复的两种形态（parseUserInput 按下述顺序识别）：
 *   1. 结构化表单数据（推荐）：引导消息以卡片形式渲染在页面，用户填写表单后
 *      提交结构化 JSON（形如 {"type":"multi_select","values":["1","3"]}），
 *      优先命中此路径以避免自然语言歧义。
 *   2. 自由文本兜底：用户在输入框直接键入回复（如 "1,3" / "跳过" / "修改 部门"），
 *      按启发式规则解析。此路径为兼容通道，后续将引入 LLM 提升鲁棒性。
 *
 * 外部渠道（飞书交互卡片）承担协议翻译职责：
 *   出站：读取 meta → 渲染成本地交互组件
 *   入站：交互回调 → 翻译为结构化 JSON 或等价文本，走 sendMessage 正常入站流程
 */
import { appendSabioMeta } from '@sanguinius/sabio-client-sdk'
import type { GuideMessage, OnboardingStep, ParsedInput } from './types.js'

/** Sabio onboarding meta 命名空间与版本（appendSabioMeta 会写成 sabio://onboarding/v1）。 */
export const ONBOARDING_META_NAMESPACE = 'onboarding'
export const ONBOARDING_META_VERSION = 1

/**
 * 将 GuideMessage 编码为 Sabio 消息 content：
 * 正文为 guide.text，末尾附加 sabio://onboarding meta（字段 d 承载结构化 JSON）。
 */
export function encodeGuide(sessionId: string, guide: GuideMessage): string {
  const data = JSON.stringify({
    sessionId,
    step: guide.step,
    text: guide.text,
    input_type: guide.input_type,
    options: guide.options,
    tree: guide.tree,
    company_name: guide.company_name,
    fields: guide.fields,
    summary: guide.summary,
    placeholder: guide.placeholder,
    action_url: guide.action_url,
    action_label: guide.action_label,
    allow_edit: guide.allow_edit,
    confirm_label: guide.confirm_label,
  })
  return appendSabioMeta(guide.text, {
    namespace: ONBOARDING_META_NAMESPACE,
    fields: { d: data },
  })
}

/**
 * 将用户回复解析为结构化 ParsedInput。
 *
 * 解析顺序：
 *   1. 优先尝试结构化 JSON：卡片表单直接产出的机器可读载荷，无歧义。
 *   2. 回落到自然语言文本：识别确认关键词、逗号分隔的数字序号、"修改 <目标>" 等。
 */
export function parseUserInput(rawContent: string): ParsedInput {
  const content = rawContent.trim()

  // ── 1. 结构化 JSON 优先 ────────────────────────────────────────────────
  // 卡片表单提交时，前端/渠道 adapter 直接发送 ParsedInput 形态的 JSON。
  // 领域层信任卡片来源，只做形态校验，不做语义纠错。
  const structured = tryParseStructuredInput(content)
  if (structured) return structured

  // ── 2. 文本兜底 ─────────────────────────────────────────────────────────
  return parseTextInput(content)
}

/** 尝试将 content 作为 ParsedInput JSON 解析；形态不匹配返回 null。 */
function tryParseStructuredInput(content: string): ParsedInput | null {
  if (!content.startsWith('{') || !content.endsWith('}')) return null
  let obj: unknown
  try { obj = JSON.parse(content) } catch { return null }
  if (!obj || typeof obj !== 'object') return null

  const raw = obj as Record<string, unknown>
  const type = raw.type
  switch (type) {
    case 'confirm_yes':
      return { type }
    case 'select':
    case 'multi_select': {
      const values = Array.isArray(raw.values)
        ? raw.values.filter((v): v is string => typeof v === 'string')
        : []
      if (values.length === 0) return null
      return { type, values }
    }
    case 'text': {
      const text = typeof raw.text === 'string' ? raw.text : ''
      if (!text) return null
      return { type: 'text', text }
    }
    case 'multi_text': {
      // texts 形如 { dept_id: '文本', ... };过滤非字符串值,保留非空文本。
      const src = raw.texts
      if (!src || typeof src !== 'object') return null
      const texts: Record<string, string> = {}
      for (const [id, val] of Object.entries(src as Record<string, unknown>)) {
        if (typeof val !== 'string') continue
        const trimmed = val.trim()
        if (trimmed) texts[id] = trimmed
      }
      if (Object.keys(texts).length === 0) return null
      return { type: 'multi_text', texts }
    }
    case 'confirm_edit': {
      const target = typeof raw.edit_target === 'string'
        ? resolveEditTarget(raw.edit_target) ?? (raw.edit_target as OnboardingStep)
        : undefined
      if (!target) return null
      return { type: 'confirm_edit', edit_target: target }
    }
    default:
      return null
  }
}

/**
 * 自然语言文本兜底解析。
 *
 * TODO(onboarding/nlp): 目前基于关键词 + 正则的启发式方案，只能覆盖极少数固定表达，
 *   遇到"帮我选第一个和第三个"、"改一下模板"这类同义/口语化输入会退化为 text 分支。
 *   后期应替换为 LLM 解析：把 GuideMessage(step/options/summary) 作为上下文，
 *   让模型输出 ParsedInput JSON，本函数保留作为 LLM 不可用时的降级路径。
 */
function parseTextInput(content: string): ParsedInput {
  if (/^(确认|确定|yes|ok|confirm)$/i.test(content)) return { type: 'confirm_yes' }

  const editMatch = content.match(/^(?:修改|edit)\s*(.+)$/i)
  if (editMatch) {
    const target = resolveEditTarget(editMatch[1].trim())
    if (target) return { type: 'confirm_edit', edit_target: target }
  }

  // 逗号/空格分隔的多值：数字序号或直接 ID 都走 multi_select，交由 handler resolveSelectedIds 精细化处理
  const tokens = content.split(/[,，\s]+/).map(s => s.trim()).filter(Boolean)
  if (tokens.length > 0 && tokens.every(t => /^\d+$/.test(t))) {
    return { type: 'multi_select', values: tokens }
  }

  return { type: 'text', text: content }
}

/** 将中英文修改目标关键词映射为对应的引导步骤名。 */
function resolveEditTarget(keyword: string): OnboardingStep | undefined {
  const map: Record<string, OnboardingStep> = {
    '部门': 'select_departments',
    'departments': 'select_departments',
    '可见性': 'select_visibility_mode',
    'visibility': 'select_visibility_mode',
    '职责': 'set_role_desc',
    'role': 'set_role_desc',
    '模板': 'select_template',
    'template': 'select_template',
  }
  return map[keyword.toLowerCase()]
}
