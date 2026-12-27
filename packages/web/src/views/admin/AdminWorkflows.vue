<template>
  <div class="w-full h-full min-h-0" :class="{ 'h-screen': route.params.id }">
    <div v-if="error" class="p-6">
      <div class="alert alert-error">{{ error }}</div>
      <button class="btn btn-sm mt-4" @click="loadContext">重试</button>
    </div>
    <div v-else-if="!wfeUrl" class="flex h-full items-center justify-center" role="status">
      <span class="loading loading-spinner loading-md"></span>
    </div>
    <iframe v-else ref="iframeRef" :src="iframeSrc" class="w-full h-full border-0"
            title="工作流执行" allow="clipboard-write" @load="syncIframeContext" />
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import { useTheme } from '@/composables/useTheme'
import { adminApi } from '@/composables/api'
import { useAuthStore } from '@/stores/auth'

const route = useRoute()
const auth = useAuthStore()
const { theme } = useTheme()
const iframeRef = ref<HTMLIFrameElement | null>(null)
const wfeUrl = ref('')
const error = ref('')
const members = ref<{ id: string; name: string }[]>([])
const wfeTheme = computed(() => theme.value === 'dracula' ? 'dark' : 'light')
const iframeSrc = computed(() => {
  const path = route.params.id ? `/web/instances/${encodeURIComponent(String(route.params.id))}` : '/web/instances'
  return `${wfeUrl.value}${path}?theme=${wfeTheme.value}`
})

function postToWfe(message: Record<string, unknown>) {
  if (!wfeUrl.value) return
  iframeRef.value?.contentWindow?.postMessage(message, new URL(wfeUrl.value).origin)
}

function syncIframeContext() {
  postToWfe({ type: 'theme-change', theme: wfeTheme.value })
  postToWfe({ type: 'workflow-auth', token: auth.adminToken, kind: auth.adminViewerKind, id: auth.adminUser?.id ?? null, members: members.value.map(member => ({ ...member })) })
}

function handleMessage(event: MessageEvent) {
  if (!wfeUrl.value || event.source !== iframeRef.value?.contentWindow || event.origin !== new URL(wfeUrl.value).origin) return
  if (event.data?.type === 'wfe-ready') syncIframeContext()
}

async function loadContext() {
  error.value = ''
  try {
    const configs = await adminApi.get<{ key: string; value: string }[]>('/admin/configs')
    const configured = configs.find(config => config.key === 'wfe.public_url')?.value.trim()
    if (!configured) throw new Error('未配置 WFE 公开地址，请联系管理员设置 wfe.public_url')
    const url = new URL(configured, window.location.origin)
    if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new Error('WFE 公开地址必须使用 HTTP 或 HTTPS')
    wfeUrl.value = url.href.replace(/\/+$/, '')
    if (auth.adminViewerKind === 'person') {
      const users = await adminApi.get<{ id: string; name: string; kind: string; company_id: string | null }[]>('/admin/users')
      members.value = users.filter(user => user.kind !== 'system' && user.company_id !== null).map(user => ({ id: user.id, name: user.name }))
      syncIframeContext()
    }
  } catch (err) {
    error.value = err instanceof Error ? err.message : String(err)
  }
}

watch([wfeTheme, () => auth.adminToken, () => auth.adminViewerKind], syncIframeContext)
onMounted(() => {
  window.addEventListener('message', handleMessage)
  loadContext()
})
onUnmounted(() => window.removeEventListener('message', handleMessage))
</script>
