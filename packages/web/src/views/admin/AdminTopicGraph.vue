<template>
  <div class="flex flex-col h-full overflow-hidden">
    <!-- 顶部工具栏 -->
    <div class="flex-shrink-0 flex items-center gap-6 px-4 py-2 bg-base-100 border-b border-base-200">
      <!-- 视角切换 -->
      <div class="flex items-center gap-3">
        <span class="text-xs font-semibold text-base-content/50 uppercase tracking-wider">{{ t('topicGraph.perspective') }}</span>
        <label class="flex items-center gap-1.5 cursor-pointer">
          <input type="radio" class="radio radio-xs radio-primary" value="system" v-model="viewMode" />
          <span class="text-sm">{{ t('topicGraph.objective') }}</span>
        </label>
        <label class="flex items-center gap-1.5 cursor-pointer">
          <input type="radio" class="radio radio-xs radio-primary" value="agent" v-model="viewMode" />
          <span class="text-sm">{{ t('topicGraph.subjective') }}</span>
        </label>
        <!-- Agent 下拉，仅主观模式显示 -->
        <select
          v-if="viewMode === 'agent'"
          v-model="selectedAgentId"
          class="select select-bordered select-xs"
        >
          <option value="">{{ t('topicGraph.selectAgent') }}</option>
          <option v-for="a in agents" :key="a.id" :value="a.id">{{ a.name }}</option>
        </select>
      </div>

      <!-- 分隔线 -->
      <div class="w-px h-5 bg-base-200"></div>

      <!-- 图例（阈值从服务端动态加载） -->
      <div class="flex items-center gap-4">
        <span class="text-xs font-semibold text-base-content/50 uppercase tracking-wider">{{ t('topicGraph.legend') }}</span>
        <template v-if="bands">
          <div class="flex items-center gap-1.5">
            <div class="w-6 h-[3px] bg-[#a855f7] rounded"></div>
            <span class="text-xs text-base-content/60">{{ t('topicGraph.sameEvent') }} (≥{{ bands.sameEvent.min }})</span>
          </div>
          <div class="flex items-center gap-1.5">
            <div class="w-6 h-0.5 bg-[#4f87ff]"></div>
            <span class="text-xs text-base-content/60">{{ t('topicGraph.highlyRelated') }} ({{ bands.highlyRelated.min }}–{{ bands.sameEvent.min }})</span>
          </div>
          <div class="flex items-center gap-1.5">
            <div class="w-6 h-0.5 bg-[#94a3b8]"></div>
            <span class="text-xs text-base-content/60">{{ t('topicGraph.medium') }} ({{ bands.mediumRelated.min }}–{{ bands.highlyRelated.min }})</span>
          </div>
          <div class="flex items-center gap-1.5">
            <div class="w-6 border-t border-dashed border-[#94a3b8]"></div>
            <span class="text-xs text-base-content/60">{{ t('topicGraph.weak') }} (&lt;{{ bands.mediumRelated.min }})</span>
          </div>
        </template>
        <span v-else class="text-xs text-base-content/30">{{ t('topicGraph.loading') }}</span>
      </div>

      <!-- 分隔线 -->
      <div class="w-px h-5 bg-base-200"></div>

      <!-- 边过滤 slider -->
      <div class="flex items-center gap-2">
        <span class="text-xs font-semibold text-base-content/50 uppercase tracking-wider whitespace-nowrap">{{ t('topicGraphExtra.minWeightLabel') }}</span>
        <input
          type="range"
          min="0" max="0.9" step="0.05"
          v-model.number="minEdgeWeight"
          class="range range-xs range-primary w-24"
        />
        <span class="text-xs text-base-content/60 w-6 text-right">{{ minEdgeWeight.toFixed(2) }}</span>
      </div>

      <!-- 分隔线 -->
      <div class="w-px h-5 bg-base-200"></div>

      <!-- 节点数/边数/实时状态 -->
      <div class="flex items-center gap-3 text-xs text-base-content/40 ml-auto">
        <span>{{ t('topicGraphExtra.nodeCount', { count: graphData.nodes.length }) }}</span>
        <span>{{ t('topicGraphExtra.edgeCount', { count: graphData.edges.length }) }}</span>
        <span :class="wsConnected ? 'text-success' : 'text-error'">
          {{ wsConnected ? t('topicGraphExtra.realtimeStatus') : t('topicGraphExtra.offlineStatus') }}
        </span>
      </div>

      <!-- 刷新按钮 -->
      <button
        class="btn btn-sm btn-ghost gap-1"
        :class="{ 'loading loading-spinner': refreshing }"
        :disabled="refreshing || (viewMode === 'agent' && !selectedAgentId)"
        @click="refreshGraph"
        :title="t('topicGraphExtra.refreshTitle')"
      >
        <svg v-if="!refreshing" xmlns="http://www.w3.org/2000/svg" class="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2">
          <path stroke-linecap="round" stroke-linejoin="round" d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
        </svg>
        {{ t('topicGraphExtra.refreshBtn') }}
      </button>

      <!-- 清理按鈕 -->
      <button
        class="btn btn-sm btn-error btn-outline gap-1"
        :class="{ 'loading loading-spinner': clearing }"
        :disabled="clearing || refreshing || (viewMode === 'agent' && !selectedAgentId)"
        @click="confirmClear"
        :title="t('topicGraphExtra.cleanTitle')"
      >
        <svg v-if="!clearing" xmlns="http://www.w3.org/2000/svg" class="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2">
          <path stroke-linecap="round" stroke-linejoin="round" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
        </svg>
        {{ t('topicGraphExtra.cleanBtn') }}
      </button>
    </div>

    <!-- 清理确认对话框 -->
    <dialog ref="clearDialogEl" class="modal modal-bottom sm:modal-middle">
      <div class="modal-box">
        <h3 class="font-bold text-lg text-error flex items-center gap-1.5"><AlertTriangle :size="18" /> {{ t('topicGraphExtra.dangerTitle') }}</h3>
        <template v-if="viewMode === 'system'">
          <p class="py-3">{{ t('topicGraphExtra.cleanAllConfirmPre') }}</p>
          <ul class="list-disc list-inside text-sm text-base-content/70 space-y-1 mb-4">
            <li>{{ t('topicGraphExtra.cleanAllItem1') }}</li>
            <li>{{ t('topicGraphExtra.cleanAllItem2') }}</li>
            <li>{{ t('topicGraphExtra.cleanAllItem3') }}</li>
            <li>{{ t('topicGraphExtra.cleanAllItem4') }}</li>
          </ul>
        </template>
        <template v-else>
          <p class="py-3">{{ t('topicGraphExtra.cleanAgentConfirmPre', { name: agents.find(a => a.id === selectedAgentId)?.name ?? selectedAgentId }) }}</p>
          <ul class="list-disc list-inside text-sm text-base-content/70 space-y-1 mb-4">
            <li>{{ t('topicGraphExtra.cleanAgentItem1') }}</li>
            <li>{{ t('topicGraphExtra.cleanAgentItem2') }}</li>
            <li>{{ t('topicGraphExtra.cleanAgentItem3') }}</li>
          </ul>
          <p class="text-sm text-base-content/50">{{ t('topicGraphExtra.cleanAgentNote') }}</p>
        </template>
        <p class="text-sm font-semibold text-error mt-2">{{ t('topicGraphExtra.cleanIrreversible') }}</p>
        <div class="modal-action">
          <button class="btn btn-ghost" @click="clearDialogEl?.close()">{{ t('common.cancel') }}</button>
          <button class="btn btn-error" @click="doClean">{{ t('topicGraphExtra.cleanConfirmBtn') }}</button>
        </div>
      </div>
      <div class="modal-backdrop" @click="clearDialogEl?.close()"></div>
    </dialog>

    <!-- 主体区域 -->
    <div class="flex flex-1 overflow-hidden">
      <!-- 画布 -->
      <div class="flex-1 overflow-hidden">
        <!-- 主观视角未选 agent：空状态提示 -->
        <div v-if="viewMode === 'agent' && !selectedAgentId"
          class="flex flex-col items-center justify-center h-full gap-2 text-base-content/30">
          <svg xmlns="http://www.w3.org/2000/svg" class="w-12 h-12" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="1">
            <path stroke-linecap="round" stroke-linejoin="round" d="M17 20h5v-2a4 4 0 00-4-4h-1M9 20H4v-2a4 4 0 014-4h1m4-4a4 4 0 100-8 4 4 0 000 8zm6 4a2 2 0 100-4 2 2 0 000 4zM3 18a2 2 0 100-4 2 2 0 000 4z" />
          </svg>
          <span class="text-sm">{{ t('topicGraphExtra.selectAgentHint') }}</span>
        </div>

        <div v-else-if="loading" class="flex items-center justify-center h-full">
          <span class="loading loading-spinner loading-lg"></span>
        </div>

        <TopicGraphCanvas
          v-else
          ref="canvas"
          :nodes="graphData.nodes"
          :edges="graphData.edges"
          :bands="bands ?? undefined"
          :min-weight="minEdgeWeight"
          @node-click="onNodeClick"
          @node-deselect="selectedNode = null"
        />
      </div>

      <!-- 左拖拽条 -->
      <div
        class="w-1 flex-shrink-0 cursor-col-resize bg-base-200 hover:bg-primary/40 active:bg-primary/60 transition-colors select-none"
        @mousedown="startResize"
      />

      <!-- 右侧摘要面板 -->
      <aside :style="{ width: panelWidth + 'px' }" class="flex-shrink-0 bg-base-100 border-l border-base-200 overflow-hidden">
        <TopicSummaryPanel :topic="selectedNode" />
      </aside>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, reactive, watch, onMounted, onBeforeUnmount } from 'vue'
import { useI18n } from 'vue-i18n'
import { AlertTriangle } from 'lucide-vue-next'
import TopicGraphCanvas from './TopicGraphCanvas.vue'
import TopicSummaryPanel from './TopicSummaryPanel.vue'
import { adminApi } from '@/composables/api'
import { useAdminWebSocket } from '@/composables/useAdminWebSocket'
import type { TopicNode, TopicEdge, AdminUserFull, TopicWsSnapshot } from '@/types'

// ── State ──────────────────────────────────────────────────────────────────


interface SimilarityBand { min: number; max: number }
interface SimilarityBands {
  sameEvent:     SimilarityBand
  highlyRelated: SimilarityBand
  mediumRelated: SimilarityBand
  weaklyRelated: SimilarityBand
  unrelated:     SimilarityBand
}

const { t } = useI18n()
const bands           = ref<SimilarityBands | null>(null)
const minEdgeWeight   = ref<number>(0)
const viewMode        = ref<'system' | 'agent'>('system')
const selectedAgentId = ref<string>('')
const agents          = ref<AdminUserFull[]>([])
const loading         = ref<boolean>(false)
const refreshing      = ref<boolean>(false)
const clearing        = ref<boolean>(false)
const clearDialogEl   = ref<HTMLDialogElement | null>(null)
const selectedNode    = ref<TopicNode | null>(null)
const canvas          = ref<InstanceType<typeof TopicGraphCanvas> | null>(null)

// ── 右侧面板拖拽调宽 ────────────────────────────────────────────────
const PANEL_MIN  = 200
const PANEL_MAX  = 600
const PANEL_DEFAULT = 288  // 等于原 w-72
const panelWidth = ref<number>(PANEL_DEFAULT)
let   resizing   = false
let   startX     = 0
let   startWidth = 0

function startResize(e: MouseEvent): void {
  resizing    = true
  startX      = e.clientX
  startWidth  = panelWidth.value
  document.addEventListener('mousemove', onResize)
  document.addEventListener('mouseup', stopResize)
  document.body.style.cursor    = 'col-resize'
  document.body.style.userSelect = 'none'
}

function onResize(e: MouseEvent): void {
  if (!resizing) return
  // 拖拽条在面板左侧，向左拉大山右变小
  const delta = startX - e.clientX
  panelWidth.value = Math.min(PANEL_MAX, Math.max(PANEL_MIN, startWidth + delta))
}

function stopResize(): void {
  resizing = false
  document.removeEventListener('mousemove', onResize)
  document.removeEventListener('mouseup', stopResize)
  document.body.style.cursor    = ''
  document.body.style.userSelect = ''
}

onBeforeUnmount(() => stopResize())

const graphData = reactive<{ nodes: TopicNode[]; edges: TopicEdge[] }>({
  nodes: [],
  edges: [],
})

// ── Admin WS ──────────────────────────────────────────────────────────────

const { connected: wsConnected, onMessage } = useAdminWebSocket()

onMessage((msg) => {
  if (msg.type === 'topic_created' || msg.type === 'topic_updated') {
    patchTopicFromSnapshot(msg.topic, msg.type === 'topic_created')
  }
})

function patchTopicFromSnapshot(snapshot: TopicWsSnapshot, isNew: boolean): void {
  const isSystem   = viewMode.value === 'system'
  const agentMatch = !isSystem && snapshot.agentId === selectedAgentId.value
  if (!isSystem && !agentMatch) return

  if (isNew) {
    graphData.nodes.push({
      id:           snapshot.id,
      title:        snapshot.title,
      keywords:     snapshot.keywords,
      summary:      '',
      messageCount: 0,
      status:       'active',
    })
  } else {
    const idx = graphData.nodes.findIndex(n => n.id === snapshot.id)
    if (idx >= 0) {
      graphData.nodes[idx] = { ...graphData.nodes[idx], title: snapshot.title, keywords: snapshot.keywords }
    }
    for (const we of snapshot.weightEdges) {
      const edgeIdx = graphData.edges.findIndex(e => {
        const src = typeof e.source === 'string' ? e.source : (e.source as TopicNode).id
        const tgt = typeof e.target === 'string' ? e.target : (e.target as TopicNode).id
        return src === snapshot.id && tgt === we.target
      })
      if (edgeIdx >= 0) {
        graphData.edges[edgeIdx] = { ...graphData.edges[edgeIdx], weight: we.weight }
      } else {
        graphData.edges.push({ source: snapshot.id, target: we.target, weight: we.weight, relation: 'auto' })
      }
    }
  }

  canvas.value?.restartSimulation(0.1)
}

// ── Data Loading ──────────────────────────────────────────────────────────

async function loadGraph(): Promise<void> {
  loading.value = true
  selectedNode.value = null
  try {
    const agentId = viewMode.value === 'system' ? '__system__' : selectedAgentId.value
    const data = await adminApi.get<{ nodes: TopicNode[]; edges: TopicEdge[] }>(
      `/admin/topics/graph?agentId=${encodeURIComponent(agentId)}`
    )
    graphData.nodes = data.nodes
    graphData.edges = data.edges
  } catch (e) {
    console.error('[AdminTopicGraph] loadGraph error:', e)
  } finally {
    loading.value = false
  }
}

async function loadAgents(): Promise<void> {
  try {
    const users = await adminApi.get<AdminUserFull[]>('/admin/users')
    agents.value = users.filter(u => u.kind === 'agent')
  } catch {
    // ignore
  }
}

async function loadBands(): Promise<void> {
  try {
    const data = await adminApi.get<{ similarityBands: SimilarityBands }>('/admin/topics/config')
    bands.value = data.similarityBands
  } catch (e) {
    console.error('[AdminTopicGraph] loadBands error:', e)
    throw new Error(t('topicGraphExtra.configLoadFailed'))
  }
  // 默认最低权重 = 强关联阈值 min
  minEdgeWeight.value = bands.value!.highlyRelated.min
}

function onNodeClick(node: TopicNode): void {
  selectedNode.value = node
}

function confirmClear(): void {
  clearDialogEl.value?.showModal()
}

async function doClean(): Promise<void> {
  clearDialogEl.value?.close()
  if (clearing.value) return
  clearing.value = true
  try {
    const agentId = viewMode.value === 'system' ? '__system__' : selectedAgentId.value
    await adminApi.delete(`/admin/topics/all?agentId=${encodeURIComponent(agentId)}`)
    // 清空本地图数据
    graphData.nodes = []
    graphData.edges = []
    selectedNode.value = null
  } catch (e) {
    console.error('[AdminTopicGraph] clean error:', e)
  } finally {
    clearing.value = false
  }
}

async function refreshGraph(): Promise<void> {
  if (refreshing.value) return
  refreshing.value = true
  try {
    const agentId = viewMode.value === 'system' ? '__system__' : selectedAgentId.value
    await adminApi.post(`/admin/topics/refresh?agentId=${encodeURIComponent(agentId)}`, {})
    // WS 会推送变更进行增量渲染；引擎完成后再 reload 一次确保全量最新
    await loadGraph()
  } catch (e) {
    console.error('[AdminTopicGraph] refreshGraph error:', e)
  } finally {
    refreshing.value = false
  }
}

// ── Watchers ──────────────────────────────────────────────────────────────

watch(viewMode, () => {
  selectedNode.value = null
  selectedAgentId.value = ''   // 切换视角时重置 agent 选择
  graphData.nodes = []
  graphData.edges = []
  if (viewMode.value === 'system') loadGraph()
})

watch(selectedAgentId, (val) => {
  if (viewMode.value === 'agent' && val) loadGraph()
})

// ── Lifecycle ─────────────────────────────────────────────────────────────

onMounted(async () => {
  await Promise.all([loadAgents(), loadBands()])
  await loadGraph()
})
</script>
