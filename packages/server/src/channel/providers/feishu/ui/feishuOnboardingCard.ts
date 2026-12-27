/**
 * 飞书渠道 — Onboarding 交互卡片构造 helper (Card JSON 2.0)
 *
 * 只做协议翻译:把 Sabio onboarding meta 中的 GuideMessage 载荷 (渠道无关)
 * 转换成飞书 Interactive Card 2.0 JSON。领域层不感知飞书协议;
 * FeishuChannelAdapter 出站发送 onboarding 消息时调用本模块。
 *
 * Card 2.0 关键结构 (来源: open.feishu.cn/document/feishu-cards/*):
 *  - 顶层 { schema: "2.0", config, header, body }
 *    · config.update_multi 在 v2 里恒定 true (共享卡片,同一 message 在多端一致)
 *  - body.elements 里放组件;富文本用 tag: "markdown",内容在 content
 *  - form 容器:{ tag: "form", name, elements: [...] };elements 可直接嵌 input/button/select_static 等
 *  - 提交按钮:{ tag: "button", form_action_type: "submit", behaviors: [{ type: "callback", value }] }
 *  - 回调事件:
 *      · form 提交 → event.action.form_value 是 { <子控件 name>: <值> }
 *      · button 单独点击 → event.action.value 是 behavior 的 value 对象
 *      · select 不在 form 内变更 → event.action.option (单选) / options (多选)
 */

interface OnboardingGuideField {
  id: string
  label: string
  placeholder?: string
  initial?: string
}

interface OnboardingGuidePayload {
  sessionId: string
  step: string
  text?: string
  input_type: 'select' | 'multi_select' | 'tree_multi_select' | 'text' | 'multi_text' | 'confirm' | 'done'
  options?: Array<{ id: string; label: string; description?: string }>
  tree?: unknown
  fields?: OnboardingGuideField[]
  summary?: Record<string, string>
  placeholder?: string
  action_url?: string
  action_label?: string
  allow_edit?: boolean
  confirm_label?: string
}

interface CardElement {
  tag: string
  [key: string]: unknown
}

/** 飞书卡片回调中用于区分 onboarding 流程的协议标识。 */
export const FEISHU_ONBOARDING_CARD_PROTOCOL = 'onboarding'

export interface FeishuInteractiveCard {
  schema: '2.0'
  config: {
    update_multi: true
  }
  header?: {
    title: { tag: 'plain_text'; content: string }
    template?: string
  }
  body: {
    direction?: 'vertical' | 'horizontal'
    padding?: string
    elements: CardElement[]
  }
}

const STEP_TITLES: Record<string, string> = {
  welcome: 'Agent OnBoarding',
  select_departments: 'Agent OnBoarding — 选择部门',
  select_visibility_mode: 'Agent OnBoarding — 成员可见性',
  set_role_desc: 'Agent OnBoarding — 设置职责',
  select_template: 'Agent OnBoarding — 选择模板',
  feishu_manage_permission: 'Agent OnBoarding — 飞书应用管理权限',
  feishu_group_collaboration: 'Agent OnBoarding — 飞书群协作能力',
  confirm: 'Agent OnBoarding — 确认配置',
}

function buildHeader(step: string): FeishuInteractiveCard['header'] {
  return {
    title: { tag: 'plain_text', content: STEP_TITLES[step] ?? 'Agent OnBoarding' },
    template: 'blue',
  }
}

/** 包装最终顶层结构。config.update_multi=true 是 v2 硬性要求;padding 与搭建工具默认一致。 */
function wrapCard(step: string, elements: CardElement[]): FeishuInteractiveCard {
  return {
    schema: '2.0',
    config: { update_multi: true },
    header: buildHeader(step),
    body: { direction: 'vertical', padding: '12px 12px 12px 12px', elements },
  }
}

/**
 * form_submit 按钮:必须包在 column_set/column 里,直接作为 form.elements 子元素会被服务端拒绝
 * (降级为"请升级至最新版本客户端"占位卡)。搭建工具的样例即用 column_set 包一层。
 */
function formSubmitButtonRow(label: string, value: Record<string, unknown>): CardElement {
  const callbackValue = { ...value, protocol: FEISHU_ONBOARDING_CARD_PROTOCOL }
  return {
    tag: 'column_set',
    columns: [
      {
        tag: 'column',
        width: 'auto',
        vertical_align: 'top',
        elements: [{
          tag: 'button',
          name: `submit_${Math.abs(hashString(JSON.stringify(callbackValue))).toString(36)}`,
          form_action_type: 'submit',
          text: { tag: 'plain_text', content: label },
          type: 'primary',
          width: 'default',
          behaviors: [{ type: 'callback', value: callbackValue }],
        }],
      },
    ],
  }
}

/** 稳定的短 hash,只用于给同一 form 内的按钮生成互不冲突的 name。 */
function hashString(s: string): number {
  let h = 0
  for (let i = 0; i < s.length; i++) {
    h = ((h << 5) - h) + s.charCodeAt(i)
    h |= 0
  }
  return h
}

/** 非 form 内的普通回调按钮:点击后 event.action.value 就是这里的 value。 */
function callbackButton(label: string, style: 'primary' | 'default', value: Record<string, unknown>): CardElement {
  return {
    tag: 'button',
    text: { tag: 'plain_text', content: label },
    type: style,
    behaviors: [{ type: 'callback', value: { ...value, protocol: FEISHU_ONBOARDING_CARD_PROTOCOL } }],
  }
}

/** 打开外部页面的按钮，不触发 onboarding 状态机回调。 */
function openUrlButton(label: string, url: string): CardElement {
  return {
    tag: 'button',
    text: { tag: 'plain_text', content: label },
    type: 'primary',
    behaviors: [{ type: 'open_url', default_url: url }],
  }
}

// ── 各 input_type 卡片构造 ──────────────────────────────────────────────

/**
 * 单选卡片:select_static + 确认按钮 都放 form 里,form_value.selected 即为选中的 option value。
 * behavior value 里带上 labels 映射,让回调阶段能把 value 翻译回可读的 option label。
 */
function buildSelectCard(text: string, guide: OnboardingGuidePayload): FeishuInteractiveCard {
  const options = (guide.options ?? []).map(o => ({
    text: { tag: 'plain_text' as const, content: o.label },
    value: o.id,
  }))
  const labels: Record<string, string> = Object.fromEntries(
    (guide.options ?? []).map(o => [o.id, o.label]),
  )

  const elements: CardElement[] = [
    { tag: 'markdown', content: text },
    {
      tag: 'form',
      name: 'onboarding_select_form',
      elements: [
        {
          tag: 'select_static',
          name: 'selected',
          placeholder: { tag: 'plain_text', content: '请选择' },
          options,
        },
        formSubmitButtonRow('确认', {
          step: guide.step, session_id: guide.sessionId, action: 'submit_select', labels,
        }),
      ],
    },
  ]

  return wrapCard(guide.step, elements)
}

/**
 * 多选卡片:multi_select_static 原生多选下拉 + 确认按钮,共用一个 form。
 * form_value.selected 是选中的 value 数组;labels 映射用于回调把 id 翻译回 label。
 * tree_multi_select 也回落到此(领域层已把 tree 展平成 options)。
 */
function buildMultiSelectCard(text: string, guide: OnboardingGuidePayload): FeishuInteractiveCard {
  const options = (guide.options ?? []).map(o => ({
    text: { tag: 'plain_text' as const, content: o.label },
    value: o.id,
  }))
  const labels: Record<string, string> = Object.fromEntries(
    (guide.options ?? []).map(o => [o.id, o.label]),
  )

  const elements: CardElement[] = [
    { tag: 'markdown', content: text },
    {
      tag: 'form',
      name: 'onboarding_multi_select_form',
      elements: [
        {
          tag: 'multi_select_static',
          name: 'selected',
          placeholder: { tag: 'plain_text', content: '可选择多项' },
          options,
        },
        formSubmitButtonRow('提交', {
          step: guide.step, session_id: guide.sessionId, action: 'submit_multi', labels,
        }),
      ],
    },
  ]

  return wrapCard(guide.step, elements)
}

/**
 * 单行文本输入卡片:input + 提交按钮,共用一个 form。
 * form_value.text_input 即为用户输入。
 */
function buildTextInputCard(text: string, guide: OnboardingGuidePayload): FeishuInteractiveCard {
  const elements: CardElement[] = [
    { tag: 'markdown', content: text },
    {
      tag: 'form',
      name: 'onboarding_text_input_form',
      elements: [
        {
          tag: 'input',
          name: 'text_input',
          placeholder: { tag: 'plain_text', content: guide.placeholder ?? '请输入...' },
        },
        formSubmitButtonRow('提交', {
          step: guide.step, session_id: guide.sessionId, action: 'submit_text',
        }),
      ],
    },
  ]

  return wrapCard(guide.step, elements)
}

/**
 * 多字段文本卡片 (multi_text):每个 field 一个 input,共用同一 form。
 * input.name 用 `field:<id>` 前缀,回调解析时按此前缀提取 field id 与文本。
 */
function buildMultiTextCard(text: string, guide: OnboardingGuidePayload): FeishuInteractiveCard {
  const fields = guide.fields ?? []
  const inputElements: CardElement[] = fields.map(f => ({
    tag: 'input',
    name: `field:${f.id}`,
    label: { tag: 'plain_text', content: f.label },
    default_value: f.initial ?? '',
    placeholder: { tag: 'plain_text', content: f.placeholder ?? '请输入...' },
  }))
  const labels: Record<string, string> = Object.fromEntries(
    fields.map(f => [f.id, f.label]),
  )

  const elements: CardElement[] = [
    { tag: 'markdown', content: text },
    {
      tag: 'form',
      name: 'onboarding_multi_text_form',
      elements: [
        ...inputElements,
        formSubmitButtonRow('提交', {
          step: guide.step, session_id: guide.sessionId, action: 'submit_multi_text', labels,
        }),
      ],
    },
  ]

  return wrapCard(guide.step, elements)
}

/** 确认卡片：按 guide 配置生成跳转、确认及可选的配置修改按钮。 */
function buildConfirmCard(text: string, guide: OnboardingGuidePayload): FeishuInteractiveCard {
  const summaryLines = Object.entries(guide.summary ?? {})
    .map(([k, v]) => `**${k}**\n${v}`)
    .join('\n\n')
  const actionLink = guide.action_url
    ? `\n\n[${guide.action_label ?? '打开操作页面'}](${guide.action_url})`
    : ''
  const content = [text, summaryLines].filter(Boolean).join('\n\n') + actionLink
  const columns: CardElement[] = []
  if (guide.action_url) {
    columns.push({
      tag: 'column',
      elements: [openUrlButton(guide.action_label ?? '打开操作页面', guide.action_url)],
    })
  }
  columns.push({
    tag: 'column',
    elements: [callbackButton(guide.confirm_label ?? '确认', guide.action_url ? 'default' : 'primary', {
      step: guide.step, session_id: guide.sessionId, action: 'confirm_yes',
    })],
  })

  if (guide.allow_edit !== false) {
    columns.push(
      {
        tag: 'column',
        elements: [callbackButton('修改部门', 'default', {
          step: guide.step, session_id: guide.sessionId, action: 'edit', target: 'select_departments',
        })],
      },
      {
        tag: 'column',
        elements: [callbackButton('修改可见性', 'default', {
          step: guide.step, session_id: guide.sessionId, action: 'edit', target: 'select_visibility_mode',
        })],
      },
      {
        tag: 'column',
        elements: [callbackButton('修改模板', 'default', {
          step: guide.step, session_id: guide.sessionId, action: 'edit', target: 'select_template',
        })],
      },
    )
  }

  const elements: CardElement[] = [
    { tag: 'markdown', content },
    {
      tag: 'column_set',
      columns,
    },
  ]

  return wrapCard(guide.step, elements)
}

/**
 * 终态卡片 (done):只 markdown,无控件。
 */
function buildDoneCard(text: string, guide: OnboardingGuidePayload): FeishuInteractiveCard {
  return wrapCard(guide.step, [{ tag: 'markdown', content: text }])
}

/**
 * 根据 Sabio 消息文本 + onboarding meta 载荷构造飞书交互卡片。
 * `text` 是从消息 content 剥离 meta 后的纯正文;`guide` 是 meta.fields.d 反序列化后的结构。
 */
export function buildOnboardingCard(text: string, guide: OnboardingGuidePayload): FeishuInteractiveCard {
  switch (guide.input_type) {
    case 'select':
      return buildSelectCard(text, guide)
    case 'multi_select':
    case 'tree_multi_select':
      return buildMultiSelectCard(text, guide)
    case 'text':
      return buildTextInputCard(text, guide)
    case 'multi_text':
      return buildMultiTextCard(text, guide)
    case 'confirm':
      return buildConfirmCard(text, guide)
    case 'done':
      return buildDoneCard(text, guide)
  }
}

/**
 * 已提交只读快照卡片:替换掉原交互卡,把用户填的内容以只读文本回显,
 * 让用户无法再改动已经提交的表单。step 从 behavior value 拿,summary 由调用方生成。
 */
export function buildSubmittedSnapshotCard(step: string, summaryText: string): FeishuInteractiveCard {
  return wrapCard(step, [{ tag: 'markdown', content: summaryText }])
}

/**
 * 把飞书卡片交互回调翻译为等价的用户回复,同时生成用于替换原卡的只读快照。
 * 领域层只关心 replyText;渲染层用 ackCard 作为 card.action.trigger 的 ACK payload,
 * 让飞书用新卡替换原卡,禁止用户再修改已提交的表单。
 *
 * Card 2.0 回调事件里:
 *  - form 提交按钮 → actionValue.form_value 是 { <控件 name>: <value> },
 *    actionValue.value 是按钮 behavior 上的 value(含 action/step 等元信息)
 *  - 非 form 按钮点击 → actionValue.value 是 behavior 的 value
 *
 * 返回 null 表示无法识别的交互,由调用方丢弃(此时不 ACK 卡片更新)。
 */
export interface FeishuCardActionResult {
  /** 翻译成 Sabio 消息的正文 (ParsedInput JSON)。 */
  replyText: string
  /**
   * 卡片 2.0 回调 ACK 时,回给飞书用来替换原卡的只读快照。
   * 若为 null 表示保持原卡不变 (如 confirm/edit 步骤,后续会由领域层推送新卡)。
   */
  ackCard: FeishuInteractiveCard | null
}

/**
 * 各步骤在只读快照卡片里的可读标题;比 STEP_TITLES 更聚焦"做了什么"。
 */
const STEP_SUMMARY_TITLES: Record<string, string> = {
  welcome: '欢迎',
  select_departments: '选择部门',
  select_visibility_mode: '设置成员可见性',
  set_role_desc: '设置职责',
  select_template: '选择模板',
  feishu_manage_permission: '申请飞书应用管理权限',
  feishu_group_collaboration: '配置飞书群协作能力',
  confirm: '确认配置',
}

/** 修改目标步骤名 → 用户可读中文名。 */
const EDIT_TARGET_LABELS: Record<string, string> = {
  select_departments: '部门',
  select_visibility_mode: '成员可见性',
  set_role_desc: '职责',
  select_template: '模板',
}

export function feishuCardActionToReply(actionValue: Record<string, unknown> | undefined): FeishuCardActionResult | null {
  const value = actionValue?.value as Record<string, unknown> | undefined
  const action = value?.action as string | undefined
  const step = (value?.step as string | undefined) ?? 'welcome'
  const labels = (value?.labels as Record<string, string> | undefined) ?? {}
  const formValue = actionValue?.form_value as Record<string, unknown> | undefined

  const stepTitle = STEP_SUMMARY_TITLES[step] ?? STEP_TITLES[step] ?? 'Agent OnBoarding'
  const submitted = (summary: string): FeishuCardActionResult['ackCard'] =>
    buildSubmittedSnapshotCard(step, `**已完成:${stepTitle}**\n\n${summary}`)

  // 尝试用 labels 映射把 id 翻译成可读标签;没有映射时回退到原始 id。
  const display = (id: string): string => labels[id] ?? id

  // 确认按钮 → { type: 'confirm_yes' }
  if (action === 'confirm_yes') {
    return {
      replyText: JSON.stringify({ type: 'confirm_yes' }),
      ackCard: submitted('已确认全部配置,正在为你启动 agent…'),
    }
  }

  // "修改<字段>" 按钮 → { type: 'confirm_edit', edit_target }
  if (action === 'edit') {
    const target = value?.target as string | undefined
    if (!target) return null
    const targetLabel = EDIT_TARGET_LABELS[target] ?? target
    return {
      replyText: JSON.stringify({ type: 'confirm_edit', edit_target: target }),
      ackCard: submitted(`已选择重新修改「${targetLabel}」,请在新卡片中重新填写。`),
    }
  }

  // 单选提交:form_value.selected 是选中的 option value
  if (action === 'submit_select') {
    const selected = formValue?.selected
    if (typeof selected !== 'string' || !selected) return null
    return {
      replyText: JSON.stringify({ type: 'select', values: [selected] }),
      ackCard: submitted(`已选择:**${display(selected)}**`),
    }
  }

  // 多选提交:form_value.selected 是选中的 value 数组
  if (action === 'submit_multi') {
    const selected = formValue?.selected
    if (!Array.isArray(selected)) return null
    const values = selected.filter((v): v is string => typeof v === 'string' && !!v)
    if (values.length === 0) return null
    const summary = `已选择 ${values.length} 项:\n${values.map(v => `- **${display(v)}**`).join('\n')}`
    return {
      replyText: JSON.stringify({ type: 'multi_select', values }),
      ackCard: submitted(summary),
    }
  }

  // 文本提交:form_value.text_input 是用户输入的字符串
  if (action === 'submit_text') {
    const text = formValue?.text_input
    if (typeof text !== 'string' || !text.trim()) return null
    return {
      replyText: JSON.stringify({ type: 'text', text }),
      ackCard: submitted(`已填写:\n> ${text.replace(/\n/g, '\n> ')}`),
    }
  }

  // 多字段文本提交:form_value 里所有 `field:<id>` 键组合成 ParsedInput.multi_text.texts
  if (action === 'submit_multi_text') {
    if (!formValue) return null
    const texts: Record<string, string> = {}
    for (const [k, v] of Object.entries(formValue)) {
      if (!k.startsWith('field:')) continue
      if (typeof v !== 'string') continue
      const trimmed = v.trim()
      if (trimmed) texts[k.slice('field:'.length)] = trimmed
    }
    if (Object.keys(texts).length === 0) return null
    const summary = Object.entries(texts)
      .map(([id, text]) => `- **${display(id)}**:${text}`)
      .join('\n')
    return {
      replyText: JSON.stringify({ type: 'multi_text', texts }),
      ackCard: submitted(`已填写 ${Object.keys(texts).length} 项:\n${summary}`),
    }
  }

  return null
}

/**
 * @deprecated 使用 feishuCardActionToReply,同时拿到 replyText 和 ackCard。
 * 保留兼容签名给可能的旧调用方。
 */
export function feishuCardActionToText(actionValue: Record<string, unknown> | undefined): string | null {
  return feishuCardActionToReply(actionValue)?.replyText ?? null
}

/**
 * 解析 sabio://onboarding meta 中的 `d` 字段为强类型载荷。
 * 解析失败返回 null,交由调用方 fallback。
 */
export function parseOnboardingMeta(rawData: string | undefined): OnboardingGuidePayload | null {
  if (!rawData) return null
  try {
    const parsed = JSON.parse(rawData) as unknown
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null
    const p = parsed as Record<string, unknown>
    if (typeof p.sessionId !== 'string' || typeof p.step !== 'string' || typeof p.input_type !== 'string') return null
    return parsed as OnboardingGuidePayload
  } catch {
    return null
  }
}
