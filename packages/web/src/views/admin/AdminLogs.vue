<template>
  <div class="flex flex-col h-full overflow-hidden p-4 gap-3">
    <!-- 顶部工具栏 -->
    <div class="flex items-center gap-3 flex-shrink-0">
      <!-- tab 切换 -->
      <div class="tabs tabs-boxed">
        <button
          class="tab"
          :class="{ 'tab-active': activeTab === 'out' }"
          @click="switchTab('out')"
        >{{ t('logs.tabOut') }}</button>
        <button
          class="tab"
          :class="{ 'tab-active': activeTab === 'error' }"
          @click="switchTab('error')"
        >{{ t('logs.tabError') }}</button>
        <button
          v-if="!isWorkflowLogs"
          class="tab"
          :class="{ 'tab-active': activeTab === 'engine' }"
          @click="switchTab('engine')"
        >{{ t('logs.tabEngine') }}</button>
      </div>

      <div class="ml-auto flex items-center gap-2 text-xs text-base-content/40">
        <span v-if="total > 0">{{ t('logs.loadedLines', { loaded: displayLines.length, total }) }}</span>
        <span v-if="loadingOlder" class="loading loading-spinner loading-xs"></span>
        <button
          class="btn btn-xs btn-ghost"
          :title="t('logs.search')"
          :disabled="loading || displayLines.length === 0"
          @click="openSearch"
        >
          <Search :size="12" />
          {{ t('logs.search') }}
        </button>
        <button class="btn btn-xs btn-ghost" @click="reload" :disabled="loading">
          <svg xmlns="http://www.w3.org/2000/svg" class="w-3 h-3" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2">
            <path stroke-linecap="round" stroke-linejoin="round" d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
          </svg>
          {{ t('logs.refresh') }}
        </button>
      </div>
    </div>

    <!-- 日志内容 -->
    <div class="flex-1 overflow-hidden flex flex-col min-h-0">
      <div v-if="loading" class="flex justify-center items-center h-32">
        <span class="loading loading-spinner loading-md"></span>
      </div>

      <div v-else-if="displayLines.length === 0" class="flex justify-center items-center h-32 text-base-content/30 text-sm">
        {{ t('logs.noLogs') }}
      </div>

      <LogEditor
        v-else
        ref="logEditorRef"
        class="flex-1"
        :lines="displayLines"
        @reach-top="loadOlderLogs"
      />
    </div>
  </div>
</template>

<script setup lang="ts">
import { Search } from 'lucide-vue-next'
import { ref, computed, nextTick, onBeforeUnmount, onMounted, watch } from 'vue'
import { useRoute } from 'vue-router'
import { useI18n } from 'vue-i18n'
import { adminApi } from '@/composables/api'
import { wfeApi } from '@/composables/useWfeApi'
import LogEditor from '@/components/LogEditor.vue'

const { t } = useI18n()
const route = useRoute()
type TabType = 'out' | 'engine' | 'error'
interface LogsResult {
  lines: string[]
  total: number
  page: number
  pageSize: number
  pages: number
}

const LOG_PAGE_SIZE = 200
const POLL_INTERVAL_MS = 5000

const activeTab = ref<TabType>('out')
const lines     = ref<string[]>([])
const total     = ref(0)
const pages     = ref(1)
const loading   = ref(false)
const loadingOlder = ref(false)
const loadedOldestPage = ref(0)
const isWorkflowLogs = computed(() => route.path === '/admin/workflow-logs')
const logEditorRef = ref<InstanceType<typeof LogEditor> | null>(null)
let pollTimer: ReturnType<typeof window.setInterval> | null = null

// 当前 tab 展示的行列表
const displayLines = computed<string[]>(() => lines.value)

function normalizeLines(apiLines: string[]): string[] {
  return [...apiLines].reverse()
}

async function fetchLogPage(p: number): Promise<LogsResult> {
  if (isWorkflowLogs.value) {
    return wfeApi.getLogs({
      type: activeTab.value === 'error' ? 'error' : 'out',
      page: p,
      pageSize: LOG_PAGE_SIZE,
    })
  }

  const url = activeTab.value === 'engine'
    ? `/admin/logs/engine?page=${p}&pageSize=${LOG_PAGE_SIZE}`
    : `/admin/logs?type=${activeTab.value === 'error' ? 'error' : 'out'}&page=${p}&pageSize=${LOG_PAGE_SIZE}`
  return adminApi.get<LogsResult>(url)
}

async function fetchLogs(): Promise<void> {
  loading.value = true
  try {
    const data = await fetchLogPage(1)
    lines.value = normalizeLines(data.lines)
    total.value = data.total
    pages.value = data.pages
    loadedOldestPage.value = data.lines.length > 0 ? 1 : 0
    loading.value = false
    await nextTick()
    logEditorRef.value?.scrollToBottom()
    await fillHistoryIfNeeded()
  } catch (e) {
    console.error('[AdminLogs] fetch error:', e)
    loading.value = false
  }
}

function switchTab(tab: TabType): void {
  if (isWorkflowLogs.value && tab === 'engine') tab = 'out'
  activeTab.value = tab
  void fetchLogs()
}

function reload(): void {
  void fetchLogs()
}

function openSearch(): void {
  logEditorRef.value?.openFind()
}

async function loadOlderLogs(): Promise<void> {
  if (loading.value || loadingOlder.value) return
  if (loadedOldestPage.value <= 0 || loadedOldestPage.value >= pages.value) return

  loadingOlder.value = true
  const previousScrollTop = logEditorRef.value?.getScrollTop() ?? 0
  const lineHeight = logEditorRef.value?.getLineHeight() ?? 20
  try {
    const nextPage = loadedOldestPage.value + 1
    const data = await fetchLogPage(nextPage)
    const olderLines = normalizeLines(data.lines)
    total.value = data.total
    pages.value = data.pages
    loadedOldestPage.value = nextPage
    if (olderLines.length === 0) return

    lines.value = [...olderLines, ...lines.value]
    await nextTick()
    logEditorRef.value?.setScrollTop(previousScrollTop + olderLines.length * lineHeight)
  } catch (e) {
    console.error('[AdminLogs] load older error:', e)
  } finally {
    loadingOlder.value = false
  }
}

async function fillHistoryIfNeeded(): Promise<void> {
  await nextTick()
  if (logEditorRef.value?.hasVerticalScroll()) return
  if (loadedOldestPage.value <= 0 || loadedOldestPage.value >= pages.value) return
  await loadOlderLogs()
}

async function pollLatestLogs(): Promise<void> {
  if (loading.value || loadingOlder.value) return
  try {
    const data = await fetchLogPage(1)
    const latestLines = normalizeLines(data.lines)
    total.value = data.total
    pages.value = data.pages

    if (lines.value.length === 0) {
      lines.value = latestLines
      loadedOldestPage.value = latestLines.length > 0 ? 1 : 0
      await nextTick()
      logEditorRef.value?.scrollToBottom()
      return
    }

    const lastLine = lines.value[lines.value.length - 1]
    const lastIndex = latestLines.lastIndexOf(lastLine)
    if (lastIndex < 0) {
      lines.value = latestLines
      loadedOldestPage.value = latestLines.length > 0 ? 1 : 0
    } else {
      const newLines = latestLines.slice(lastIndex + 1)
      if (newLines.length === 0) return
      lines.value = [...lines.value, ...newLines]
    }

    await nextTick()
    logEditorRef.value?.scrollToBottomIfSticky()
  } catch (e) {
    console.error('[AdminLogs] poll latest error:', e)
  }
}

function startPolling(): void {
  stopPolling()
  pollTimer = window.setInterval(() => {
    void pollLatestLogs()
  }, POLL_INTERVAL_MS)
}

function stopPolling(): void {
  if (pollTimer === null) return
  window.clearInterval(pollTimer)
  pollTimer = null
}

function handleKeydown(event: KeyboardEvent): void {
  if (!(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== 'f') return
  if (displayLines.value.length === 0) return
  event.preventDefault()
  openSearch()
}

watch(isWorkflowLogs, (workflowLogs) => {
  activeTab.value = 'out'
  void fetchLogs()
})

onMounted(() => {
  window.addEventListener('keydown', handleKeydown)
  activeTab.value = 'out'
  void fetchLogs()
  startPolling()
})

onBeforeUnmount(() => {
  stopPolling()
  window.removeEventListener('keydown', handleKeydown)
})
</script>
