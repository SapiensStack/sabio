<template>
  <div class="rounded-lg border border-base-300 overflow-hidden" :class="cardClass">
    <!-- 折叠头部 -->
    <button
      class="w-full flex items-center gap-2 px-3 py-2 text-left text-sm hover:bg-base-200/50 transition-colors"
      @click="toggle"
    >
      <svg
        xmlns="http://www.w3.org/2000/svg"
        class="w-3.5 h-3.5 shrink-0 transition-transform duration-150"
        :class="expanded ? 'rotate-90' : ''"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        stroke-width="2.5"
        stroke-linecap="round"
        stroke-linejoin="round"
      >
        <path d="M9 18l6-6-6-6"/>
      </svg>
      <span class="truncate">{{ summary }}</span>
    </button>
    <!-- 展开内容 -->
    <div v-if="expanded" class="px-3 pb-3 pt-0">
      <pre class="text-xs bg-base-200/60 rounded-md p-2.5 overflow-x-auto whitespace-pre-wrap break-all font-mono leading-relaxed">{{ formattedJson }}</pre>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, computed } from 'vue'
import { useI18n } from 'vue-i18n'
import type { StreamEventTypeEnum } from '@/types'
import { getContextWindowUsagePercent, getContextWindowUsedTokens } from '@/utils/streamMeta'

const { t } = useI18n()

const props = defineProps<{
  event_type: StreamEventTypeEnum | ''
  data: Record<string, unknown>
}>()

const expanded = ref(false)

/** run_completed 的 usage 有完整窗口信息时，展示当前上下文占用百分比。 */
const contextWindowUsagePercent = computed(() => getContextWindowUsagePercent(props.data.usage))
const contextWindowUsedTokens = computed(() => getContextWindowUsedTokens(props.data.usage))

function toggle(): void {
  expanded.value = !expanded.value
}

const summary = computed(() => {
  switch (props.event_type) {
    case 'run_started':
      return t('streamEvent.runStarted')
    case 'tool_call_started':
      return t('streamEvent.toolCallStarted', { tool: String(props.data.tool_name ?? 'tool') })
    case 'tool_call_completed':
      return t('streamEvent.toolCallCompleted', { tool: String(props.data.tool_name ?? 'tool') })
    case 'run_error':
      return t('streamEvent.runError')
    case 'run_completed':
      if (contextWindowUsagePercent.value !== null) {
        return t('streamEvent.runCompletedWithContextUsage', { percent: contextWindowUsagePercent.value })
      }
      return contextWindowUsedTokens.value === null
        ? t('streamEvent.runCompleted')
        : t('streamEvent.runCompletedWithContextUsedTokens', {
            tokens: contextWindowUsedTokens.value.toLocaleString(),
          })
    default:
      return props.event_type
  }
})

const cardClass = computed(() => {
  switch (props.event_type) {
    case 'run_started':
      return 'bg-info/10 border-info/30'
    case 'tool_call_started':
      return 'bg-success/10 border-success/30'
    case 'tool_call_completed':
    case 'run_completed':
      return 'bg-success/10 border-success/30'
    case 'run_error':
      return 'bg-error/10 border-error/30 text-error'
    default:
      return 'bg-base-200/50'
  }
})

const formattedJson = computed(() => {
  try {
    return JSON.stringify(props.data, null, 2)
  } catch {
    return String(props.data)
  }
})
</script>
