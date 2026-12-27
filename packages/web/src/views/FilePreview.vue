<template>
  <div class="min-h-screen bg-base-200 flex flex-col">
    <!-- 顶部导航栏 -->
    <div class="navbar bg-base-100 shadow-sm px-4 gap-2">
      <button class="btn btn-ghost btn-sm btn-circle" @click="goBack" title="关闭">
        <X :size="16" />
      </button>
      <div class="flex-1 text-sm font-medium truncate text-base-content/70">{{ fileName }}</div>
    </div>

    <!-- 内容区 -->
    <div
      class="flex-1 flex"
      :class="fileType === 'markdown' ? 'items-stretch justify-start p-0' : 'items-center justify-center p-4'"
    >
      <!-- 加载中 -->
      <div v-if="status === 'loading'" class="flex flex-col items-center gap-3 text-base-content/50">
        <span class="loading loading-spinner loading-lg"></span>
        <span class="text-sm">正在解析预览地址...</span>
      </div>

      <!-- 错误 -->
      <div v-else-if="status === 'error'" class="flex flex-col items-center gap-3 text-base-content/50 max-w-md text-center">
        <FileX :size="48" class="opacity-40" />
        <div class="text-base font-medium text-error">无法预览</div>
        <div class="text-sm">{{ errorMessage }}</div>
        <div v-if="rawUrl" class="text-xs break-all opacity-60">{{ rawUrl }}</div>
      </div>

      <!-- 图片预览 -->
      <ImagePreview
        v-else-if="fileType === 'image'"
        :url="previewUrl!"
        :file-name="fileName"
        @error="onPreviewError"
      />

      <!-- Markdown 预览 -->
      <MarkdownPreview
        v-else-if="fileType === 'markdown'"
        :url="previewUrl!"
        @error="onPreviewError"
      />

      <!-- 不支持的类型 -->
      <div v-else-if="status === 'ready'" class="flex flex-col items-center gap-3 text-base-content/50 max-w-md text-center">
        <FileQuestion :size="48" class="opacity-40" />
        <div class="text-base font-medium">暂不支持此文件格式的预览</div>
        <div class="text-sm opacity-60">{{ fileName }}</div>
        <a
          v-if="previewUrl"
          :href="previewUrl"
          target="_blank"
          rel="noopener noreferrer"
          class="btn btn-sm btn-outline mt-2"
        >
          <ExternalLink :size="14" />
          直接访问原始文件
        </a>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, onMounted } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { X, FileX, FileQuestion, ExternalLink } from 'lucide-vue-next'
import { api } from '@/composables/api'
import ImagePreview from '@/components/preview/ImagePreview.vue'
import MarkdownPreview from '@/components/preview/MarkdownPreview.vue'

const route  = useRoute()
const router = useRouter()

// ── 状态 ──────────────────────────────────────────────────
type Status = 'loading' | 'ready' | 'error'
const status       = ref<Status>('loading')
const errorMessage = ref('')
const previewUrl   = ref<string | null>(null)

// ── 原始 URL（query 参数）────────────────────────────────
const rawUrl = computed(() =>
  (route.query.url as string | undefined) ??
  (route.query.path as string | undefined) ??
  ''
)

// ── 文件名（取 URL 最后一段）────────────────────────────
const fileName = computed(() => {
  const u = previewUrl.value ?? rawUrl.value
  if (!u) return ''
  try {
    const parts = u.split('/')
    return decodeURIComponent(parts[parts.length - 1] || '')
  } catch {
    return u
  }
})

// ── 文件类型判断 ─────────────────────────────────────────
const IMAGE_EXTS = ['.jpg', '.jpeg', '.png', '.gif', '.webp', '.svg', '.bmp', '.ico']
const fileType = computed<'image' | 'markdown' | 'unknown'>(() => {
  const name = fileName.value.toLowerCase()
  if (IMAGE_EXTS.some(ext => name.endsWith(ext))) return 'image'
  if (name.endsWith('.md')) return 'markdown'
  return 'unknown'
})

// ── 返回 ─────────────────────────────────────────────────
function goBack() {
  window.close()
}

// ── 子组件预览失败回调 ────────────────────────────────────
function onPreviewError(message: string) {
  status.value = 'error'
  errorMessage.value = message
}

// ── 初始化：调 resolve 接口 ──────────────────────────────
onMounted(async () => {
  const url = rawUrl.value
  if (!url) {
    status.value = 'error'
    errorMessage.value = '未传入 url 参数。'
    return
  }

  try {
    const res = await api.get<{ ok: boolean; previewUrl?: string; error?: string; error_code?: string }>(
      `/file-preview/resolve?url=${encodeURIComponent(url)}`
    )
    if (!res.ok || !res.previewUrl) {
      status.value = 'error'
      errorMessage.value = res.error ?? '无法解析预览地址。'
      return
    }
    previewUrl.value = res.previewUrl
    status.value = 'ready'
  } catch (e: unknown) {
    status.value = 'error'
    const err = e as Error & { error_code?: string }
    if (err.error_code === 'PATH_NOT_IN_STORAGE') {
      errorMessage.value = '该本地路径不在任何已配置的存储空间中，无法预览。'
    } else if (err.error_code === 'UNSUPPORTED_URL_FORMAT') {
      errorMessage.value = '不支持的 URL 格式，仅支持本地绝对路径和 http(s) 协议的网络地址。'
    } else {
      errorMessage.value = err.message ?? '解析预览地址时出现错误。'
    }
  }
})
</script>
