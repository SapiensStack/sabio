<template>
  <button v-if="session" class="btn btn-sm ml-auto" @click="open">
    <Monitor :size="16" />{{ mode === 'paused' ? '等待人工协助' : '虚拟桌面' }}
  </button>
</template>

<script setup lang="ts">
import { onMounted, onUnmounted, ref } from 'vue'
import { Monitor } from 'lucide-vue-next'
import { useAuthStore } from '@/stores/auth'
import { useToast } from '@/composables/useToast'

const props = defineProps<{ agent: string }>()
const auth = useAuthStore()
const toast = useToast()
const session = ref('')
const mode = ref('')
let timer: number
let stopped = false

async function refresh() {
  if (!auth.token || document.hidden) return
  try {
    const response = await fetch('/api/desktop/' + encodeURIComponent(props.agent), {
      headers: { Authorization: 'Bearer ' + auth.token }, cache: 'no-store',
    })
    if (response.status === 404) window.clearInterval(timer)
    if (!response.ok) throw Error()
    const info = await response.json()
    if (info.disabled) window.clearInterval(timer)
    if (stopped) return
    session.value = info.session ?? ''
    mode.value = info.mode
  } catch { session.value = '' }
}

function open() {
  const agent = encodeURIComponent(props.agent)
  // Open synchronously from the click. Reuse the named window without reloading noVNC.
  const popup = window.open('', 'sabio-desktop-' + agent, 'popup,width=1440,height=860,resizable=yes')
  if (!popup) {
    toast.warning('浏览器已拦截桌面窗口，请允许本站弹出窗口后重试')
    return
  }
  const url = new URL('/desktop/' + agent, location.origin)
  try {
    if (popup.location.href !== url.href) popup.location.replace(url.href)
  } catch {
    popup.location.href = url.href
  }
  popup.focus()
}

onMounted(() => {
  timer = window.setInterval(refresh, 5000)
  void refresh()
})
onUnmounted(() => {
  stopped = true
  window.clearInterval(timer)
})
</script>
