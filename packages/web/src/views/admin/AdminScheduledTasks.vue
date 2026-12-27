<template>
  <div class="w-full h-full flex items-center justify-center" v-if="!wfeUrl">
    <span class="loading loading-spinner loading-md"></span>
  </div>
  <iframe
    v-else
    ref="iframeRef"
    :src="iframeSrc"
    class="w-full h-full border-0"
    allow="clipboard-write"
  />
</template>

<script setup lang="ts">
import { ref, computed, watch, onMounted } from 'vue'
import { useTheme } from '@/composables/useTheme'
import { adminApi } from '@/composables/api'
import { useAuthStore } from '@/stores/auth'

const iframeRef = ref<HTMLIFrameElement | null>(null)
const wfeUrl = ref('')
const { theme } = useTheme()
const auth = useAuthStore()

const wfeTheme = computed(() => theme.value === 'dracula' ? 'dark' : 'light')

const iframeSrc = computed(() => {
  const base = wfeUrl.value.replace(/\/+$/, '')
  const params = new URLSearchParams()
  params.set('theme', wfeTheme.value)
  if (auth.adminViewerKind) params.set('viewer_kind', auth.adminViewerKind)
  if (auth.adminUser?.id) params.set('viewer_id', auth.adminUser.id)
  return `${base}/web/reminders?${params.toString()}`
})

watch(wfeTheme, (t) => {
  iframeRef.value?.contentWindow?.postMessage({ type: 'theme-change', theme: t }, '*')
})

onMounted(async () => {
  const list = await adminApi.get<{ key: string; value: string }[]>('/admin/configs')
  wfeUrl.value = list.find(c => c.key === 'wfe.public_url')?.value ?? ''
})
</script>
