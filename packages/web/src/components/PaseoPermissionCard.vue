<template>
  <div class="space-y-4 text-base-content">
    <div class="flex items-start justify-between gap-3">
      <div>
        <div class="font-semibold text-base">{{ request.title || kindTitle }}</div>
        <div v-if="request.description" class="mt-1 text-sm opacity-70 whitespace-pre-wrap">
          {{ request.description }}
        </div>
      </div>
      <span class="badge badge-outline shrink-0">{{ statusLabel }}</span>
    </div>

    <div v-if="request.kind === 'question'" class="space-y-4">
      <fieldset v-for="question in questions" :key="question.id || question.header" class="space-y-2">
        <legend class="font-medium text-sm">{{ question.header }}</legend>
        <p class="text-sm opacity-70">{{ question.question }}</p>

        <div v-if="readonly" class="rounded-lg bg-base-200/60 px-3 py-2 text-sm whitespace-pre-wrap">
          {{ displayedAnswer(question) }}
        </div>
        <template v-else>
          <label
            v-for="option in question.options || []"
            :key="option.label"
            class="flex cursor-pointer items-start gap-3 rounded-lg border border-base-300 px-3 py-2 hover:bg-base-200/50"
          >
            <input
              v-if="question.multiSelect"
              type="checkbox"
              class="checkbox checkbox-sm mt-0.5"
              :checked="multiAnswers[question.header]?.includes(option.label)"
              @change="toggleMultiAnswer(question.header, option.label, $event)"
            />
            <input v-else v-model="selectedAnswers[question.header]" type="radio" class="radio radio-sm mt-0.5" :value="option.label" />
            <span>
              <span class="block text-sm font-medium">{{ option.label }}</span>
              <span v-if="option.description" class="block text-xs opacity-60">{{ option.description }}</span>
            </span>
          </label>
          <input
            v-if="allowsFreeformAnswer(question)"
            v-model="customAnswers[question.header]"
            :type="question.isSecret ? 'password' : 'text'"
            class="input input-bordered input-sm w-full"
            :placeholder="question.placeholder || `其他答案（${question.header}）`"
          />
        </template>
      </fieldset>

      <div v-if="!readonly" class="flex gap-2">
        <button class="btn btn-outline btn-sm" @click="dismissQuestions">{{ dismissLabel }}</button>
        <button class="btn btn-primary btn-sm" :disabled="!canSubmitQuestions" @click="submitQuestions">提交回答</button>
      </div>
    </div>

    <div v-else class="space-y-3">
      <div v-if="detailText" class="rounded-lg bg-base-200/60 px-3 py-2 font-mono text-xs whitespace-pre-wrap break-all">
        {{ detailText }}
      </div>
      <div v-if="readonly && selectedActionLabel" class="text-sm">
        已选择：<span class="font-medium">{{ selectedActionLabel }}</span>
      </div>
      <div v-if="!readonly" class="flex flex-wrap gap-2">
        <button
          v-for="action in actions"
          :key="action.id"
          class="btn btn-sm"
          :class="actionClass(action)"
          @click="submitAction(action)"
        >
          {{ action.label }}
        </button>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue'

/** Paseo permission 中的可选动作。 */
export interface PaseoPermissionAction {
  id: string
  label: string
  behavior: 'allow' | 'deny'
  variant?: 'primary' | 'secondary' | 'danger'
}

/** Paseo question 中的单个选项。 */
export interface PaseoPermissionOption {
  label: string
  description?: string
}

/** Paseo question 中的单个问题。 */
export interface PaseoPermissionQuestion {
  id?: string
  header: string
  question: string
  options?: PaseoPermissionOption[]
  multiSelect?: boolean
  isOther?: boolean
  allowOther?: boolean
  isSecret?: boolean
  allowEmpty?: boolean
  placeholder?: string
  dismissLabel?: string
}

/** sabio://paseo-permission/v1 的原始请求载荷。 */
export interface PaseoPermissionRequest {
  id: string
  provider?: string
  name?: string
  kind: 'tool' | 'plan' | 'question' | 'mode' | 'other' | string
  title?: string
  description?: string
  input?: Record<string, unknown> & { questions?: PaseoPermissionQuestion[] }
  detail?: Record<string, unknown>
  actions?: PaseoPermissionAction[]
}

/** 卡片只读时展示的权威状态及用户响应。 */
export interface PaseoPermissionDisplayState {
  state: 'resolved' | 'abandoned' | 'submitted'
  response?: Record<string, unknown>
}

const props = defineProps<{
  request: PaseoPermissionRequest
  readonly: boolean
  displayState?: PaseoPermissionDisplayState
}>()

const emit = defineEmits<{
  submit: [content: string]
}>()

const submittedResponse = ref<Record<string, unknown> | undefined>()
const selectedAnswers = reactive<Record<string, string>>({})
const multiAnswers = reactive<Record<string, string[]>>({})
const customAnswers = reactive<Record<string, string>>({})

/** 请求切换时清理未提交的本地表单状态。 */
watch(() => props.request.id, () => {
  submittedResponse.value = undefined
  for (const key of Object.keys(selectedAnswers)) delete selectedAnswers[key]
  for (const key of Object.keys(multiAnswers)) delete multiAnswers[key]
  for (const key of Object.keys(customAnswers)) delete customAnswers[key]
})

const questions = computed<PaseoPermissionQuestion[]>(() => props.request.input?.questions ?? [])
const isLocallySubmitted = computed(() => submittedResponse.value !== undefined)
const readonly = computed(() => props.readonly || isLocallySubmitted.value)
const effectiveResponse = computed(() => props.displayState?.response ?? submittedResponse.value)
const kindTitle = computed(() => props.request.kind === 'question' ? '需要你的回答' : '需要你的授权')

const statusLabel = computed(() => {
  if (!readonly.value) return '待处理'
  if (props.displayState?.state === 'abandoned') return '已通过文本回复'
  if (props.displayState?.state === 'resolved') return '已处理'
  return '已提交'
})

const actions = computed<PaseoPermissionAction[]>(() => props.request.actions?.length
  ? props.request.actions
  : [
      { id: 'allow', label: '允许', behavior: 'allow', variant: 'primary' },
      { id: 'deny', label: '拒绝', behavior: 'deny', variant: 'danger' },
    ])

const displayedAnswers = computed<Record<string, string>>(() => {
  const updatedInput = effectiveResponse.value?.updatedInput
  if (!updatedInput || typeof updatedInput !== 'object' || Array.isArray(updatedInput)) return {}
  const answers = (updatedInput as Record<string, unknown>).answers
  if (!answers || typeof answers !== 'object' || Array.isArray(answers)) return {}
  return Object.fromEntries(Object.entries(answers).map(([key, value]) => [key, String(value)]))
})

/** 密文问题在只读卡片中只展示掩码，避免响应内容二次泄露。 */
function displayedAnswer(question: PaseoPermissionQuestion): string {
  const answer = displayedAnswers.value[question.header]
  if (!answer) return '—'
  return question.isSecret ? '••••••••' : answer
}

const selectedActionLabel = computed(() => {
  const selectedActionId = effectiveResponse.value?.selectedActionId
  const behavior = effectiveResponse.value?.behavior
  return actions.value.find(action => action.id === selectedActionId)?.label
    ?? (behavior === 'allow' ? '允许' : behavior === 'deny' ? '拒绝' : '')
})

const detailText = computed(() => {
  if (props.request.detail) {
    const text = formatPermissionDetail(props.request.detail)
    if (text) return text
  }
  if (!props.request.input || Object.keys(props.request.input).length === 0) return ''
  return JSON.stringify(props.request.input, null, 2)
})

const canSubmitQuestions = computed(() => questions.value.length > 0 && questions.value.every(question =>
  question.allowEmpty === true || Boolean(
    customAnswers[question.header]?.trim()
    || (question.multiSelect ? multiAnswers[question.header]?.length : selectedAnswers[question.header]),
  ),
))
const dismissLabel = computed(() => questions.value.find(question => question.dismissLabel)?.dismissLabel ?? '取消')

/** 生成 Paseo 原生 question response 并交给消息发送链路。 */
function submitQuestions(): void {
  if (!canSubmitQuestions.value) return
  const answers = Object.fromEntries(questions.value.map(question => [
    question.header,
    customAnswers[question.header]?.trim()
      || (question.multiSelect ? multiAnswers[question.header]?.join(', ') : selectedAnswers[question.header])
      || '',
  ]))
  submitResponse({ behavior: 'allow', updatedInput: { answers } })
}

/** 全部问题都允许空值时按跳过提交，否则按 Paseo deny 语义取消问题。 */
function dismissQuestions(): void {
  if (questions.value.length > 0 && questions.value.every(question => question.allowEmpty === true && !question.options?.length)) {
    const answers = Object.fromEntries(questions.value.map(question => [question.header, '']))
    submitResponse({ behavior: 'allow', updatedInput: { answers } })
    return
  }
  submitResponse({ behavior: 'deny', message: 'Denied by user' })
}

/** 多选问题按选项标签维护集合，响应时按 Paseo 约定序列化为逗号分隔字符串。 */
function toggleMultiAnswer(header: string, label: string, event: Event): void {
  const checked = (event.target as HTMLInputElement).checked
  const values = multiAnswers[header] ?? []
  multiAnswers[header] = checked
    ? Array.from(new Set([...values, label]))
    : values.filter(value => value !== label)
}

/** 无预设选项的问题必须允许输入；有选项时遵循 provider 的显式自由输入开关。 */
function allowsFreeformAnswer(question: PaseoPermissionQuestion): boolean {
  return !question.options?.length || question.isOther === true || question.allowOther === true
}

/** 将 Paseo ToolCallDetail 的全部协议类型转换为 Web 卡片文本。 */
function formatPermissionDetail(detail: Record<string, unknown>): string {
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

/** 生成 Paseo 原生 tool permission response。 */
function submitAction(action: PaseoPermissionAction): void {
  submitResponse({ behavior: action.behavior, selectedActionId: action.id })
}

/** 包装 requestId/agentId，确保多个并发 permission 可精确关联。 */
function submitResponse(response: Record<string, unknown>): void {
  submittedResponse.value = response
  emit('submit', JSON.stringify({ requestId: props.request.id, response }))
}

/** 将 Paseo 动作语义映射为现有 daisyUI 按钮样式。 */
function actionClass(action: PaseoPermissionAction): string {
  if (action.variant === 'danger' || action.behavior === 'deny') return 'btn-error btn-outline'
  if (action.variant === 'secondary') return 'btn-outline'
  return 'btn-primary'
}
</script>
