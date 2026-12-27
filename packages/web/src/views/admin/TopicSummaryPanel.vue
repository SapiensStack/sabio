<template>
  <div class="h-full flex flex-col overflow-hidden">
    <!-- 空状态 -->
    <div v-if="!topic" class="flex-1 flex items-center justify-center text-base-content/40 text-sm">
      {{ t('topicGraph.clickToView') }}
    </div>

    <!-- 摘要内容 -->
    <div v-else class="flex-1 overflow-y-auto p-4 space-y-4">
      <!-- 标题 -->
      <h2 class="text-base font-bold leading-snug">{{ topic.title }}</h2>

      <!-- 关键词 -->
      <div v-if="topic.keywords.length" class="flex flex-wrap gap-1.5">
        <span
          v-for="kw in topic.keywords"
          :key="kw"
          class="badge badge-sm badge-primary badge-outline"
        >{{ kw }}</span>
      </div>

      <!-- 统计信息 -->
      <div class="flex gap-4 text-xs text-base-content/50">
        <button
          class="hover:text-primary hover:underline cursor-pointer transition-colors"
          @click="openMessages"
        >
          {{ t('topicGraph.messageCount', { count: topic.messageCount }) }}
        </button>
      </div>

      <!-- 摘要正文 -->
      <div v-if="topic.summary" class="prose prose-sm max-w-none">
        <MarkdownBody :content="topic.summary" />
      </div>
      <div v-else class="text-sm text-base-content/40 italic">暂无摘要</div>
    </div>
  </div>

  <!-- 消息列表弹层 -->
  <TopicMessagesModal
    v-if="topic"
    ref="messagesModal"
    :topic-id="topic.id"
    :topic-title="topic.title"
  />
</template>

<script setup lang="ts">
import { ref } from 'vue'
import { useI18n } from 'vue-i18n'
import MarkdownBody from '@/components/MarkdownBody.vue'
import TopicMessagesModal from './TopicMessagesModal.vue'
import type { TopicNode } from '@/types'

defineProps<{
  topic: TopicNode | null
}>()

const { t } = useI18n()
const messagesModal = ref<InstanceType<typeof TopicMessagesModal> | null>(null)

function openMessages(): void {
  messagesModal.value?.open()
}
</script>
