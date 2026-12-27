<template>
  <div class="min-w-0 space-y-3">
    <div class="flex items-center gap-2 font-semibold">
      <Bot :size="17" class="text-primary" />
      <span>{{ t('temporaryTaskNotice.title') }}</span>
    </div>
    <div class="min-w-0 space-y-1 text-sm leading-5">
      <div class="break-all">{{ t('temporaryTaskNotice.workflow', { id: notice.workflowInstanceId }) }}</div>
      <div class="break-words">{{ t('temporaryTaskNotice.assignment', {
        agent: notice.temporaryAgentName || notice.temporaryAgentId,
        step: notice.stepId,
      }) }}</div>
    </div>
    <RouterLink
      class="flex min-w-0 items-center gap-3 rounded-lg bg-primary px-3 py-2.5 text-primary-content transition-colors hover:bg-primary/90"
      :to="`/chat/group/${encodeURIComponent(notice.taskGroupId)}`"
    >
      <span class="grid size-8 shrink-0 place-items-center rounded-md bg-primary-content/15">
        <MessageSquare :size="16" />
      </span>
      <span class="min-w-0 flex-1 text-left">
        <span class="block text-xs leading-4 opacity-80">{{ t('temporaryTaskNotice.openGroup') }}</span>
        <span
          class="block truncate text-sm font-medium leading-5"
          :title="notice.taskGroupName || notice.taskGroupId"
        >{{ notice.taskGroupName || notice.taskGroupId }}</span>
      </span>
      <ChevronRight :size="16" class="shrink-0 opacity-70" />
    </RouterLink>
  </div>
</template>

<script setup lang="ts">
import { Bot, ChevronRight, MessageSquare } from 'lucide-vue-next'
import { useI18n } from 'vue-i18n'
import type { TemporaryTaskNoticeMeta } from '@/utils/temporaryTaskNotice'

/** Sabio 内展示临时成员轻量任务，并提供任务小群的直接入口。 */
defineProps<{ notice: TemporaryTaskNoticeMeta }>()

const { t } = useI18n()
</script>
