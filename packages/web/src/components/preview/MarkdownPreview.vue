<template>
  <div class="w-full max-w-none">
    <div v-if="loading" class="flex justify-center py-12">
      <span class="loading loading-spinner loading-md text-base-content/40"></span>
    </div>
    <div
      v-else
      class="min-h-full bg-base-100 p-6 prose prose-sm max-w-none"
    >
      <MarkdownBody :content="content" />
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, onMounted } from 'vue'
import { useI18n } from 'vue-i18n'
import MarkdownBody from '@/components/MarkdownBody.vue'

const props = defineProps<{
  url: string
}>()

const emit = defineEmits<{
  (e: 'error', message: string): void
}>()

const loading = ref(true)
const content = ref('')
const { t } = useI18n()

onMounted(async () => {
  try {
    const token = localStorage.getItem('tc_token') ?? ''
    const headers: Record<string, string> = {}
    if (token) headers['Authorization'] = `Bearer ${token}`
    const res = await fetch(props.url, { headers })
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    content.value = await res.text()
  } catch (e: unknown) {
    const reason = e instanceof Error ? e.message : String(e)
    emit('error', t('preview.markdownLoadFailed', { reason }))
  } finally {
    loading.value = false
  }
})
</script>
