/**
 * 飞书渠道 Paseo permission 卡片协议翻译。
 *
 * 本模块只负责原始 Paseo request/response 与 Card 2.0 JSON 之间的转换，
 * 不参与 permission 生命周期管理。
 */

interface PermissionAction {
  id: string
  label: string
  behavior: 'allow' | 'deny'
  variant?: 'primary' | 'secondary' | 'danger'
}

interface PermissionQuestion {
  id?: string
  header: string
  question: string
  options?: Array<{ label: string; description?: string }>
  multiSelect?: boolean
  isOther?: boolean
  allowOther?: boolean
  isSecret?: boolean
  allowEmpty?: boolean
  placeholder?: string
  dismissLabel?: string
}

export interface PaseoPermissionPayload {
  id: string
  kind: string
  title?: string
  description?: string
  input?: Record<string, unknown> & { questions?: PermissionQuestion[] }
  detail?: Record<string, unknown>
  actions?: PermissionAction[]
}

interface CardElement {
  tag: string
  [key: string]: unknown
}

export interface FeishuPermissionCard {
  schema: '2.0'
  config: { update_multi: true }
  header: {
    title: { tag: 'plain_text'; content: string }
    template: string
  }
  body: { elements: CardElement[] }
}

export interface FeishuPermissionActionResult {
  replyText: string
  ackCard: FeishuPermissionCard
}

/** 飞书卡片回调中用于区分 Paseo permission 流程的协议标识。 */
export const FEISHU_PERMISSION_CARD_PROTOCOL = 'paseo_permission'

/** 安全解析 sabio meta 中的原始 permission。 */
export function parsePermissionMeta(rawData: string | undefined): PaseoPermissionPayload | null {
  if (!rawData) return null
  try {
    const parsed = JSON.parse(rawData) as Record<string, unknown>
    if (!parsed || Array.isArray(parsed) || typeof parsed.id !== 'string' || typeof parsed.kind !== 'string') return null
    return parsed as unknown as PaseoPermissionPayload
  } catch {
    return null
  }
}

/** 构造可交互的 Paseo permission 飞书卡片。 */
export function buildPermissionCard(permission: PaseoPermissionPayload): FeishuPermissionCard {
  const elements: CardElement[] = []
  if (permission.description) elements.push({ tag: 'markdown', content: permission.description })

  if (permission.kind === 'question') {
    elements.push(...buildQuestionForm(permission))
  } else {
    const detail = permissionDetail(permission)
    if (detail) elements.push({ tag: 'markdown', content: `\`\`\`\n${detail}\n\`\`\`` })
    elements.push({
      tag: 'column_set',
      columns: permissionActions(permission).map(action => ({
        tag: 'column',
        width: 'weighted',
        weight: 1,
        elements: [{
          tag: 'button',
          text: { tag: 'plain_text', content: action.label },
          type: action.behavior === 'deny' ? 'danger' : 'primary',
          width: 'fill',
          behaviors: [{
            type: 'callback',
            value: {
              protocol: FEISHU_PERMISSION_CARD_PROTOCOL,
              action: 'submit_action',
              requestId: permission.id,
              selectedActionId: action.id,
              behavior: action.behavior,
              label: action.label,
              summary: [permission.description, detail].filter(Boolean).join('\n\n'),
            },
          }],
        }],
      })),
    })
  }

  return wrapPermissionCard(permission.title || (permission.kind === 'question' ? '需要你的回答' : '需要你的授权'), elements)
}

/** 将状态通知转换为原卡片的只读快照。 */
export function buildReadonlyPermissionCard(
  permission: PaseoPermissionPayload,
  state: string,
  response?: Record<string, unknown>,
): FeishuPermissionCard {
  const lines = [permission.description, permissionDetail(permission)].filter(Boolean) as string[]
  const summary = responseSummary(permission, response)
  if (summary) lines.push(`**用户回复：** ${summary}`)
  lines.push(state === 'abandoned' ? '✅ 已通过普通文本继续处理' : '✅ 该请求已处理')
  return wrapPermissionCard(permission.title || '交互请求', [{ tag: 'markdown', content: lines.join('\n\n') }], 'green')
}

/** 把 permission 卡片回调转换为 Paseo 原生结构化回复。 */
export function feishuPermissionActionToReply(actionValue: Record<string, unknown> | undefined): FeishuPermissionActionResult | null {
  const value = actionValue?.value as Record<string, unknown> | undefined
  if (value?.protocol !== FEISHU_PERMISSION_CARD_PROTOCOL || typeof value.requestId !== 'string') return null

  if (value.action === 'submit_action' && (value.behavior === 'allow' || value.behavior === 'deny')) {
    const response = {
      behavior: value.behavior,
      selectedActionId: value.selectedActionId,
    }
    return {
      replyText: JSON.stringify({ requestId: value.requestId, response }),
      ackCard: wrapPermissionCard('交互请求', [{
        tag: 'markdown',
        content: [value.summary, `✅ 已选择：**${String(value.label || value.behavior)}**`].filter(Boolean).join('\n\n'),
      }], 'green'),
    }
  }

  if (value.action === 'dismiss_questions') {
    const emptyAnswerHeaders = Array.isArray(value.emptyAnswerHeaders)
      ? value.emptyAnswerHeaders.filter((header): header is string => typeof header === 'string')
      : []
    const response = emptyAnswerHeaders.length > 0
      ? { behavior: 'allow', updatedInput: { answers: Object.fromEntries(emptyAnswerHeaders.map(header => [header, ''])) } }
      : { behavior: 'deny', message: 'Denied by user' }
    return {
      replyText: JSON.stringify({ requestId: value.requestId, response }),
      ackCard: wrapPermissionCard('问题回复', [{ tag: 'markdown', content: '✅ 已取消回答' }], 'grey'),
    }
  }

  if (value.action === 'submit_questions') {
    const questions = Array.isArray(value.questions)
      ? value.questions.flatMap((item) => {
          if (!item || typeof item !== 'object' || Array.isArray(item)) return []
          const question = item as Record<string, unknown>
          return typeof question.fieldKey === 'string' && typeof question.header === 'string'
            ? [{
                fieldKey: question.fieldKey,
                header: question.header,
                multiSelect: question.multiSelect === true,
                isSecret: question.isSecret === true,
                allowEmpty: question.allowEmpty === true,
              }]
            : []
        })
      : []
    const formValue = actionValue?.form_value as Record<string, unknown> | undefined
    if (!formValue || questions.length === 0) return null
    const answers: Record<string, string> = {}
    for (const question of questions) {
      const custom = formValue[`custom_${question.fieldKey}`]
      const selected = formValue[`answer_${question.fieldKey}`]
      const answer = typeof custom === 'string' && custom.trim()
        ? custom.trim()
        : Array.isArray(selected)
          ? selected.filter((item): item is string => typeof item === 'string' && Boolean(item)).join(', ')
          : typeof selected === 'string' ? selected : ''
      if (!answer && !question.allowEmpty) return null
      answers[question.header] = answer
    }
    const response = { behavior: 'allow', updatedInput: { answers } }
    return {
      replyText: JSON.stringify({ requestId: value.requestId, response }),
      ackCard: wrapPermissionCard('问题回复', [{
        tag: 'markdown',
        content: `✅ 已提交回答\n\n${questions.map(question => (
          `- **${question.header}：** ${question.isSecret ? '••••••••' : answers[question.header]}`
        )).join('\n')}`,
      }], 'green'),
    }
  }

  return null
}

/** 构造多问题表单，每个问题支持单选下拉框和自由文本。 */
function buildQuestionForm(permission: PaseoPermissionPayload): CardElement[] {
  const questions = permission.input?.questions ?? []
  const formElements: CardElement[] = []
  const questionFields = questions.map((question, index) => ({
    question,
    fieldKey: `q_${index}`,
  }))
  for (const { question, fieldKey } of questionFields) {
    formElements.push({ tag: 'markdown', content: `**${question.header}**\n${question.question}` })
    if (question.options?.length) {
      formElements.push({
        tag: question.multiSelect ? 'multi_select_static' : 'select_static',
        name: `answer_${fieldKey}`,
        placeholder: { tag: 'plain_text', content: '请选择' },
        options: question.options.map(option => ({
          text: { tag: 'plain_text', content: option.description ? `${option.label} — ${option.description}` : option.label },
          value: option.label,
        })),
      })
    }
    if (allowsFreeformAnswer(question)) {
      formElements.push({
        tag: 'input',
        name: `custom_${fieldKey}`,
        input_type: question.isSecret ? 'password' : 'text',
        placeholder: { tag: 'plain_text', content: question.placeholder ?? '也可以输入其他答案' },
      })
    }
  }
  formElements.push(buildQuestionSubmitButton(permission, questionFields))
  return [{ tag: 'form', name: 'paseo_permission_form', elements: formElements }]
}

/**
 * 构造 Card 2.0 form submit 按钮。
 * 飞书要求 form 内的提交按钮通过 column_set/column 承载，不能直接作为 form 子元素。
 */
function buildQuestionSubmitButton(
  permission: PaseoPermissionPayload,
  questionFields: Array<{ question: PermissionQuestion; fieldKey: string }>,
): CardElement {
  return {
    tag: 'column_set',
    columns: [
      {
        tag: 'column',
        width: 'auto',
        vertical_align: 'top',
        elements: [{
          tag: 'button',
          text: { tag: 'plain_text', content: questionFields.find(({ question }) => question.dismissLabel)?.question.dismissLabel ?? '取消' },
          type: 'default',
          width: 'default',
          behaviors: [{
            type: 'callback',
            value: {
              protocol: FEISHU_PERMISSION_CARD_PROTOCOL,
              action: 'dismiss_questions',
              requestId: permission.id,
              emptyAnswerHeaders: questionFields.every(({ question }) => question.allowEmpty === true && !question.options?.length)
                ? questionFields.map(({ question }) => question.header)
                : [],
            },
          }],
        }],
      },
      {
        tag: 'column',
        width: 'auto',
        vertical_align: 'top',
        elements: [{
          tag: 'button',
          name: 'submit_permission',
          text: { tag: 'plain_text', content: '提交回答' },
          type: 'primary',
          width: 'default',
          form_action_type: 'submit',
          behaviors: [{
            type: 'callback',
            value: {
              protocol: FEISHU_PERMISSION_CARD_PROTOCOL,
              action: 'submit_questions',
              requestId: permission.id,
              questions: questionFields.map(({ question, fieldKey }) => ({
                fieldKey,
                header: question.header,
                multiSelect: question.multiSelect === true,
                isSecret: question.isSecret === true,
                allowEmpty: question.allowEmpty === true,
              })),
            },
          }],
        }],
      },
    ],
  }
}

/** 无预设选项的问题必须允许输入；有选项时遵循 provider 的显式自由输入开关。 */
function allowsFreeformAnswer(question: PermissionQuestion): boolean {
  return !question.options?.length || question.isOther === true || question.allowOther === true
}

/** 返回请求动作；未声明动作时提供通用允许/拒绝。 */
function permissionActions(permission: PaseoPermissionPayload): PermissionAction[] {
  return permission.actions?.length
    ? permission.actions
    : [
        { id: 'allow', label: '允许', behavior: 'allow' },
        { id: 'deny', label: '拒绝', behavior: 'deny' },
      ]
}

/** 提取工具详情，优先使用 provider 已准备的 detail。 */
function permissionDetail(permission: PaseoPermissionPayload): string {
  const detail = permission.detail
  if (detail) {
    const text = detailText(detail)
    if (text) return text
  }
  return permission.input && Object.keys(permission.input).length > 0 ? JSON.stringify(permission.input, null, 2) : ''
}

/** 将 Paseo ToolCallDetail 的全部协议类型转换为渠道可读文本。 */
function detailText(detail: Record<string, unknown>): string {
  const stringValue = (key: string): string => typeof detail[key] === 'string' ? detail[key] : ''
  const serialized = (value: unknown): string => value === undefined ? '' : JSON.stringify(value, null, 2)
  switch (detail.type) {
    case 'shell': return [stringValue('command'), stringValue('cwd') && `cwd: ${stringValue('cwd')}`].filter(Boolean).join('\n')
    case 'read': return [stringValue('filePath'), stringValue('content')].filter(Boolean).join('\n\n')
    case 'edit': return [stringValue('filePath'), stringValue('unifiedDiff') || [stringValue('oldString'), stringValue('newString')].filter(Boolean).join('\n→\n')].filter(Boolean).join('\n\n')
    case 'write': return [stringValue('filePath'), stringValue('content')].filter(Boolean).join('\n\n')
    case 'search': return [stringValue('query'), stringValue('content'), serialized(detail.filePaths ?? detail.webResults)].filter(Boolean).join('\n\n')
    case 'fetch': return [stringValue('url'), stringValue('prompt'), stringValue('result')].filter(Boolean).join('\n\n')
    case 'worktree_setup': return [stringValue('worktreePath'), stringValue('branchName'), stringValue('log')].filter(Boolean).join('\n\n')
    case 'sub_agent': return [stringValue('description'), stringValue('log')].filter(Boolean).join('\n\n')
    case 'plain_text':
    case 'plan': return stringValue('text')
    case 'unknown': return serialized(detail.input)
    default: return stringValue('text') || [stringValue('command'), stringValue('cwd') && `cwd: ${stringValue('cwd')}`].filter(Boolean).join('\n')
  }
}

/** 从 resolved response 中生成用户可读摘要。 */
function responseSummary(permission: PaseoPermissionPayload, response?: Record<string, unknown>): string {
  if (!response) return ''
  const updatedInput = response.updatedInput as Record<string, unknown> | undefined
  const answers = updatedInput?.answers as Record<string, unknown> | undefined
  if (permission.kind === 'question' && answers) {
    const questions = permission.input?.questions ?? []
    return Object.entries(answers).map(([header, answer]) => {
      const isSecret = questions.find(question => question.header === header)?.isSecret === true
      return `${header}：${isSecret ? '••••••••' : String(answer)}`
    }).join('；')
  }
  const selected = permissionActions(permission).find(action => action.id === response.selectedActionId)
  return selected?.label ?? (response.behavior === 'allow' ? '允许' : response.behavior === 'deny' ? '拒绝' : '')
}

/** 包装 Card 2.0 公共结构。 */
function wrapPermissionCard(title: string, elements: CardElement[], template = 'blue'): FeishuPermissionCard {
  return {
    schema: '2.0',
    config: { update_multi: true },
    header: { title: { tag: 'plain_text', content: title }, template },
    body: { elements },
  }
}
