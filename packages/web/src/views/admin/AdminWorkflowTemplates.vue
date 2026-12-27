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
    @load="syncIframeContext"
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
  return `${base}/web/templates?theme=${wfeTheme.value}`
})

watch(wfeTheme, (t) => {
  postToWfe({ type: 'theme-change', theme: t })
})

/** 仅向当前配置的 WFE 来源发送跨窗消息。 */
function postToWfe(message: { type: string; [key: string]: unknown }) {
  if (!wfeUrl.value) return
  const targetOrigin = new URL(wfeUrl.value, window.location.origin).origin
  iframeRef.value?.contentWindow?.postMessage(message, targetOrigin)
}

/** iframe 加载完成后同步主题和管理员凭据，凭据不进入 URL 或持久化存储。 */
function syncIframeContext() {
  postToWfe({ type: 'theme-change', theme: wfeTheme.value })
  postToWfe({
    type: 'admin-auth',
    token: auth.adminViewerKind === 'admin' ? auth.adminToken : '',
  })
}

onMounted(async () => {
  const list = await adminApi.get<{ key: string; value: string }[]>('/admin/configs')
  wfeUrl.value = list.find(c => c.key === 'wfe.public_url')?.value ?? ''
})
</script>
