<template>
  <div class="space-y-3 min-w-[24rem] w-full">
    <!-- 引导正文 -->
    <p class="text-sm whitespace-pre-wrap">{{ guide.text }}</p>

    <a
      v-if="guide.action_url && !readonly"
      :href="guide.action_url"
      target="_blank"
      rel="noopener noreferrer"
      class="btn btn-outline btn-sm"
    >{{ guide.action_label || '打开操作页面' }}</a>

    <!-- ── 单选 ────────────────────────────────────────────────── -->
    <div
      v-if="guide.input_type === 'select'"
      class="space-y-1 max-h-60 overflow-y-auto"
    >
      <label
        v-for="opt in guide.options ?? []"
        :key="opt.id"
        class="flex items-center gap-2 px-3 py-2 rounded-lg transition-colors"
        :class="[
          readonly ? 'cursor-default' : 'cursor-pointer hover:bg-base-200',
          isOptionSelected(opt.id) ? 'bg-primary/15' : '',
          readonly && !isOptionSelected(opt.id) ? 'opacity-40' : '',
        ]"
      >
        <input
          type="radio"
          name="onboarding-select"
          class="radio radio-primary radio-sm"
          :value="opt.id"
          :disabled="readonly"
          :checked="readonly ? isOptionSelected(opt.id) : selectedSingle === opt.id"
          @change="selectedSingle = opt.id"
        />
        <span class="text-sm">{{ opt.label }}</span>
        <span v-if="opt.description" class="text-xs opacity-40 ml-auto">{{ opt.description }}</span>
      </label>
    </div>

    <!-- ── 多选 ────────────────────────────────────────────────── -->
    <div
      v-else-if="guide.input_type === 'multi_select'"
      class="space-y-1 max-h-60 overflow-y-auto"
    >
      <label
        v-for="opt in guide.options ?? []"
        :key="opt.id"
        class="flex items-center gap-2 px-3 py-2 rounded-lg transition-colors"
        :class="[
          readonly ? 'cursor-default' : 'cursor-pointer hover:bg-base-200',
          isOptionSelected(opt.id) ? 'bg-primary/15' : '',
          readonly && !isOptionSelected(opt.id) ? 'opacity-40' : '',
        ]"
      >
        <input
          type="checkbox"
          class="checkbox checkbox-primary checkbox-sm"
          :value="opt.id"
          :disabled="readonly"
          :checked="readonly ? isOptionSelected(opt.id) : selectedMulti.includes(opt.id)"
          @change="toggleMulti(opt.id, ($event.target as HTMLInputElement).checked)"
        />
        <span class="text-sm">{{ opt.label }}</span>
        <span v-if="opt.description" class="text-xs opacity-40 ml-auto">{{ opt.description }}</span>
      </label>
    </div>

    <!-- ── 树形级联多选（部门选择） ─────────────────────────── -->
    <div v-else-if="guide.input_type === 'tree_multi_select'">
      <DeptTreeSelector
        :tree="guide.tree ?? []"
        :model-value="readonly ? (answer?.selected_ids ?? []) : selectedMulti"
        :readonly="readonly"
        :company-name="guide.company_name"
        placeholder="请选择部门（可多选）"
        @update:model-value="selectedMulti = $event"
      />
    </div>

    <!-- ── 文本 ────────────────────────────────────────────────── -->
    <!-- readonly + 无答案(如 welcome 步骤只是提示语,没有真正的用户输入需要回显):
         整个输入区不渲染,避免出现空占位破折号。 -->
    <div v-else-if="guide.input_type === 'text' && !(readonly && !answer?.text)">
      <div
        v-if="readonly"
        class="text-sm whitespace-pre-wrap px-3 py-2 rounded-lg bg-base-200/50"
      >{{ answer?.text }}</div>
      <textarea
        v-else
        v-model="textInput"
        class="textarea textarea-bordered w-full text-sm"
        rows="3"
        :placeholder="guide.placeholder || '请输入...'"
        @keydown.enter.ctrl="submitText"
      ></textarea>
    </div>

    <!-- ── 多字段文本(按部门分别填写职责) ────────────────────── -->
    <div v-else-if="guide.input_type === 'multi_text'" class="space-y-2">
      <div
        v-for="field in guide.fields ?? []"
        :key="field.id"
        class="space-y-1"
      >
        <div class="text-xs font-medium opacity-70">{{ field.label }}</div>
        <div
          v-if="readonly"
          class="text-sm whitespace-pre-wrap px-3 py-2 rounded-lg bg-base-200/50 min-h-[2rem]"
        >{{ answer?.texts?.[field.id] || field.initial || '—' }}</div>
        <textarea
          v-else
          v-model="multiTextInputs[field.id]"
          class="textarea textarea-bordered w-full text-sm"
          rows="2"
          :placeholder="field.placeholder || '请输入...'"
        ></textarea>
      </div>
    </div>

    <!-- ── 确认摘要 ─────────────────────────────────────────────── -->
    <div
      v-else-if="guide.input_type === 'confirm' && guide.summary"
      class="space-y-2"
    >
      <div
        v-for="(val, key) in guide.summary"
        :key="key"
        class="flex gap-2 text-sm"
      >
        <span class="font-medium opacity-70 min-w-[5rem] shrink-0">{{ key }}:</span>
        <span class="whitespace-pre-wrap break-all">{{ val }}</span>
      </div>
    </div>

    <!-- ── 完成 ────────────────────────────────────────────────── -->
    <div
      v-else-if="guide.input_type === 'done'"
      class="flex items-center gap-2 text-success"
    >
      <Check :size="16" />
      <span class="text-sm font-medium">{{ guide.text }}</span>
    </div>

    <!-- ── 操作按钮(仅可交互卡片) ───────────────────────────── -->
    <div
      v-if="!readonly && guide.input_type !== 'done'"
      class="flex justify-end gap-2 pt-1"
    >
      <template v-if="guide.input_type === 'select'">
        <button class="btn btn-primary btn-sm" :disabled="!selectedSingle" @click="submitSelect">确认</button>
      </template>
      <template v-else-if="guide.input_type === 'multi_select' || guide.input_type === 'tree_multi_select'">
        <button
          class="btn btn-primary btn-sm"
          :disabled="selectedMulti.length === 0"
          @click="submitMultiSelect"
        >确认</button>
      </template>
      <template v-else-if="guide.input_type === 'text'">
        <button class="btn btn-primary btn-sm" :disabled="!textInput.trim()" @click="submitText">提交</button>
      </template>
      <template v-else-if="guide.input_type === 'multi_text'">
        <button
          class="btn btn-primary btn-sm"
          :disabled="!allMultiTextFilled"
          @click="submitMultiText"
        >提交</button>
      </template>
      <template v-else-if="guide.input_type === 'confirm'">
        <button v-if="guide.allow_edit !== false" class="btn btn-outline btn-sm" @click="emit('submit', '修改 部门')">修改部门</button>
        <button v-if="guide.allow_edit !== false" class="btn btn-outline btn-sm" @click="emit('submit', '修改 可见性')">修改可见性</button>
        <button class="btn btn-primary btn-sm" @click="emit('submit', '确认')">{{ guide.confirm_label || '确认' }}</button>
      </template>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, watch } from 'vue'
import { Check } from 'lucide-vue-next'
import type { OnboardingStep } from '@/composables/useOnboardingSession'
import DeptTreeSelector from '@/components/DeptTreeSelector.vue'

interface GuideOption {
  id: string
  label: string
  description?: string
}

interface GuideTreeNode {
  id: string
  name: string
  path: string
  children: GuideTreeNode[]
}

interface GuideTextField {
  id: string
  label: string
  placeholder?: string
  initial?: string
}

export interface OnboardingCardGuide {
  sessionId: string
  step: OnboardingStep
  text: string
  input_type: 'select' | 'multi_select' | 'tree_multi_select' | 'text' | 'multi_text' | 'confirm' | 'done'
  options?: GuideOption[]
  tree?: GuideTreeNode[]
  company_name?: string
  fields?: GuideTextField[]
  summary?: Record<string, string>
  placeholder?: string
  action_url?: string
  action_label?: string
  allow_edit?: boolean
  confirm_label?: string
}

/**
 * 历史卡片的用户答案:由 ChatWindow 从 onboarding_sessions.state 派生后传入。
 * - selected_ids:  select / multi_select 步骤已选选项 id
 * - text:          text 步骤用户填写的文本
 * - texts:         multi_text 步骤,按 field.id 分别填写的文本
 */
export interface OnboardingCardAnswer {
  selected_ids?: string[]
  text?: string
  texts?: Record<string, string>
}

const props = defineProps<{
  guide: OnboardingCardGuide
  readonly: boolean
  answer?: OnboardingCardAnswer
}>()

const emit = defineEmits<{
  submit: [text: string]
}>()

const selectedSingle = ref<string>('')
const selectedMulti = ref<string[]>([])
const textInput = ref('')
// multi_text 每个字段的输入值,key 为 field.id;进入 multi_text 步骤时按 initial 预填。
const multiTextInputs = ref<Record<string, string>>({})

// 切换到新一步时重置本地表单状态(仅交互卡片场景;只读卡片走 props.answer)
watch(
  () => props.guide.step,
  () => {
    selectedSingle.value = ''
    selectedMulti.value = []
    textInput.value = ''
    // multi_text 的初始值来自 guide.fields[].initial(state.role_descs 回填)
    multiTextInputs.value = Object.fromEntries(
      (props.guide.fields ?? []).map(f => [f.id, f.initial ?? '']),
    )
  },
  { immediate: true },
)

// guide.fields 变化(例如切换到该步骤时首次拿到 fields)时同步预填内容。
watch(
  () => props.guide.fields,
  (fields) => {
    if (!fields) return
    multiTextInputs.value = Object.fromEntries(
      fields.map(f => [f.id, multiTextInputs.value[f.id] ?? f.initial ?? '']),
    )
  },
  { immediate: true, deep: true },
)

const allMultiTextFilled = computed<boolean>(() => {
  const fields = props.guide.fields ?? []
  if (fields.length === 0) return false
  return fields.every(f => (multiTextInputs.value[f.id] ?? '').trim().length > 0)
})

function isOptionSelected(optId: string): boolean {
  return props.answer?.selected_ids?.includes(optId) ?? false
}

function toggleMulti(id: string, checked: boolean) {
  if (checked) {
    if (!selectedMulti.value.includes(id)) selectedMulti.value.push(id)
  } else {
    selectedMulti.value = selectedMulti.value.filter(v => v !== id)
  }
}

function submitSelect() {
  if (!selectedSingle.value) return
  emit('submit', selectedSingle.value)
}

function submitMultiSelect() {
  if (selectedMulti.value.length === 0) return
  emit('submit', selectedMulti.value.join(','))
}

function submitText() {
  if (!textInput.value.trim()) return
  emit('submit', textInput.value.trim())
}

function submitMultiText() {
  const texts: Record<string, string> = {}
  for (const f of props.guide.fields ?? []) {
    const t = (multiTextInputs.value[f.id] ?? '').trim()
    if (t) texts[f.id] = t
  }
  if (Object.keys(texts).length === 0) return
  // 走结构化 JSON 通道:tryParseStructuredInput 会解析成 { type:'multi_text', texts }
  emit('submit', JSON.stringify({ type: 'multi_text', texts }))
}
</script>
