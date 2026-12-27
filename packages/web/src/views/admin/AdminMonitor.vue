<template>
  <div class="p-6">
    <h1 class="text-xl font-bold mb-5">{{ t('monitor.title') }}</h1>

    <!-- 过滤器 -->
    <div class="card bg-base-100 shadow mb-5">
      <div class="card-body py-4">
        <div class="flex flex-wrap gap-3 items-end">
          <!-- 发送方下拉（仅 admin 可见） -->
          <div v-if="viewerKind === 'admin'" class="form-control">
            <label class="label label-text text-xs">{{ t('monitor.filterFrom') }}</label>
            <div class="relative">
              <input
                v-model="filterInput.from"
                type="text"
                class="input input-bordered input-sm w-44"
                :placeholder="t('monitor.filterFromPlaceholder')"
                @input="onInput('from')"
                @focus="onFocus('from')"
                @blur="onBlur('from')"
                autocomplete="off"
              />
              <ul
                v-if="dropdown.from && fromOptions.length"
                class="absolute z-50 mt-1 min-w-[220px] bg-base-100 border border-base-300 rounded-box shadow-lg max-h-48 overflow-y-auto"
              >
                <li
                  v-for="u in fromOptions"
                  :key="u.id"
                  class="px-3 py-1.5 text-sm hover:bg-base-200 cursor-pointer"
                  @mousedown.prevent="selectUser('from', u)"
                >
                  <div class="font-medium">{{ u.name }}</div>
                  <div class="font-mono text-xs text-base-content/40">{{ u.id }}</div>
                </li>
              </ul>
            </div>
          </div>

          <!-- 接收方/群组下拉（仅 admin 可见） -->
          <div v-if="viewerKind === 'admin'" class="form-control">
            <label class="label label-text text-xs">{{ t('monitor.filterTo') }}</label>
            <div class="relative">
              <input
                v-model="filterInput.to"
                type="text"
                class="input input-bordered input-sm w-44"
                :placeholder="t('monitor.filterToPlaceholder')"
                @input="onInput('to')"
                @focus="onFocus('to')"
                @blur="onBlur('to')"
                autocomplete="off"
              />
              <ul
                v-if="dropdown.to && toOptions.length"
                class="absolute z-50 mt-1 min-w-[220px] bg-base-100 border border-base-300 rounded-box shadow-lg max-h-48 overflow-y-auto"
              >
                <li
                  v-for="item in toOptions"
                  :key="item.id"
                  class="px-3 py-1.5 text-sm hover:bg-base-200 cursor-pointer"
                  @mousedown.prevent="selectUser('to', item)"
                >
                  <div class="flex items-center gap-1.5">
                    <span class="font-medium">{{ item.name }}</span>
                    <span v-if="item._kind === 'group'" class="badge badge-xs badge-success">{{ t('monitor.groupBadge') }}</span>
                  </div>
                  <div class="font-mono text-xs text-base-content/40">{{ item.id }}</div>
                </li>
              </ul>
            </div>
          </div>

          <!-- 类型 -->
          <div class="form-control">
            <label class="label label-text text-xs">{{ t('monitor.filterKind') }}</label>
            <select v-model="filter.kind" class="select select-bordered select-sm">
              <option value="">{{ t('monitor.kindAll') }}</option>
              <option value="direct">{{ t('monitor.kindDirect') }}</option>
              <option value="group">{{ t('monitor.kindGroup') }}</option>
            </select>
          </div>

          <!-- 归属 Topic -->
          <div class="form-control">
            <label class="label label-text text-xs">{{ t('monitorExtra.filterTopic') }}</label>
            <select v-model="filter.topicId" class="select select-bordered select-sm w-52">
              <option value="">{{ t('monitorExtra.filterAll') }}</option>
              <option value="__unassigned__">{{ t('monitorExtra.filterUnassigned') }}</option>
              <option v-for="t in allTopics" :key="t.id" :value="t.id">
                {{ t.title || t.id }}
              </option>
            </select>
          </div>

          <button @click="search" class="btn btn-primary btn-sm">{{ t('common.search') }}</button>
          <button @click="resetFilter" class="btn btn-ghost btn-sm">{{ t('common.reset') }}</button>
        </div>
      </div>
    </div>

    <!-- 消息列表 -->
    <div class="card bg-base-100 shadow">
      <div class="card-body p-0">
        <div v-if="loading" class="flex justify-center py-10">
          <span class="loading loading-spinner"></span>
        </div>
        <div v-else-if="!messages.length" class="text-center py-10 text-base-content/40">{{ t('monitor.noData') }}</div>
        <AdminTable v-else max-height="calc(100vh - 330px)">
          <thead>
            <tr>
              <th class="w-36 cursor-pointer select-none hover:bg-base-200" @click="toggleSort">
                <span class="flex items-center gap-1">
                  {{ t('monitor.colTime') }}
                  <span class="text-base-content/40 text-xs">{{ sortOrder === 'desc' ? '↓' : '↑' }}</span>
                </span>
              </th>
              <th class="w-44">{{ t('monitor.colId') }}</th>
              <th class="w-16">{{ t('monitor.colKind') }}</th>
              <th class="w-24">{{ t('monitor.colFrom') }}</th>
              <th class="w-24">{{ t('monitor.colTo') }}</th>
              <th>{{ t('monitor.colContent') }}</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="msg in messages" :key="msg.id" class="hover">
              <td class="text-xs text-base-content/60">{{ formatTime(msg.created_at) }}</td>
              <td class="font-mono text-xs break-all">{{ msg.id }}</td>
              <td>
                <span :class="['badge badge-xs', msg.kind === 'direct' ? 'badge-info' : 'badge-success']">
                  {{ msg.kind === 'direct' ? t('monitor.kindDirect') : t('monitor.kindGroup') }}
                </span>
              </td>
              <td class="font-mono text-xs">{{ msg.from_id }}</td>
              <td class="font-mono text-xs">{{ msg.to_id }}</td>
              <td class="max-w-xs truncate text-sm cursor-pointer hover:text-primary" @click="openDetail(msg)">{{ msg.content }}</td>
            </tr>
          </tbody>
          <template #footer>
            <!-- 分页 -->
            <AdminPagination
              v-if="total > 0"
              :total="total"
              :page="page"
              :page-size="pageSize"
              @goto="goPage"
              @page-size-change="s => { pageSize = s; page = 1; loadMessages() }"
            />
          </template>
        </AdminTable>
      </div>
    </div>
  </div>

  <!-- 消息详情弹窗 -->
  <dialog ref="detailModal" class="modal">
    <div class="modal-box max-w-2xl">
      <div class="flex items-center justify-between mb-3">
        <div class="text-sm text-base-content/50 space-x-3">
          <span class="font-mono">{{ detailMsg?.id }}</span>
          <span>{{ detailMsg?.from_id }}</span>
          <span>→</span>
          <span>{{ detailMsg?.to_id }}</span>
          <span :class="['badge badge-xs', detailMsg?.kind === 'direct' ? 'badge-info' : 'badge-success']">
            {{ detailMsg?.kind === 'direct' ? t('monitor.kindDirect') : t('monitor.kindGroup') }}
          </span>
          <span>{{ detailMsg ? formatTime(detailMsg.created_at) : '' }}</span>
        </div>
        <button class="btn btn-sm btn-ghost" @click="closeDetail"><X :size="14" /></button>
      </div>
      <div role="tablist" class="tabs tabs-bordered mb-3">
        <button
          role="tab"
          :class="['tab tab-sm', detailTab === 'rendered' && 'tab-active']"
          @click="detailTab = 'rendered'"
        >
          {{ t('monitor.detailRendered') }}
        </button>
        <button
          role="tab"
          :class="['tab tab-sm', detailTab === 'raw' && 'tab-active']"
          @click="detailTab = 'raw'"
        >
          {{ t('monitor.detailRaw') }}
        </button>
        <button
          role="tab"
          :class="['tab tab-sm', detailTab === 'metadata' && 'tab-active']"
          @click="detailTab = 'metadata'"
        >
          Metadata
          <span v-if="detailMetaList.length" class="badge badge-xs badge-neutral ml-1">{{ detailMetaList.length }}</span>
        </button>
      </div>
      <div
        v-if="detailTab === 'rendered'"
        class="prose prose-sm max-w-none bg-base-200 rounded-lg p-4 max-h-[60vh] overflow-y-auto"
        v-html="detailHtml"
      ></div>
      <div
        v-else-if="detailTab === 'metadata'"
        class="bg-base-200 rounded-lg p-4 max-h-[60vh] overflow-y-auto space-y-3"
      >
        <div v-if="!detailMetaList.length" class="text-sm text-base-content/40">{{ t('monitor.noMetadata') }}</div>
        <div v-for="(meta, idx) in detailMetaList" :key="idx" class="bg-base-100 rounded-lg p-3">
          <div class="flex items-center gap-2 mb-2">
            <span class="badge badge-sm badge-primary">{{ meta.namespace }}</span>
            <span class="text-xs text-base-content/50">v{{ meta.version }}</span>
          </div>
          <table class="table table-xs table-zebra w-full">
            <thead>
              <tr>
                <th class="w-1/3">Key</th>
                <th>Value</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="(val, key) in meta.fields" :key="key">
                <td class="font-mono text-xs align-top">{{ key }}</td>
                <td class="font-mono text-xs break-all">
                  <pre v-if="tryFormatJson(val)" class="whitespace-pre-wrap m-0 p-0 bg-transparent">{{ tryFormatJson(val) }}</pre>
                  <span v-else>{{ val }}</span>
                </td>
              </tr>
            </tbody>
          </table>
          <details class="mt-2">
            <summary class="text-xs text-base-content/40 cursor-pointer">Raw token</summary>
            <pre class="font-mono text-xs mt-1 whitespace-pre-wrap break-all text-base-content/60">{{ meta.raw }}</pre>
          </details>
        </div>
      </div>
      <pre
        v-else
        class="font-mono text-xs whitespace-pre-wrap break-words bg-base-200 rounded-lg p-4 max-h-[60vh] overflow-y-auto"
      >{{ detailMsg?.content ?? '' }}</pre>
    </div>
    <form method="dialog" class="modal-backdrop" @click="closeDetail"><button>close</button></form>
  </dialog>
</template>

<script setup lang="ts">
import { X } from 'lucide-vue-next'
import { ref, reactive, computed, onMounted } from 'vue'
import { useI18n } from 'vue-i18n'
import AdminPagination from '@/components/AdminPagination.vue'
import AdminTable from '@/components/AdminTable.vue'
import { marked } from 'marked'
import { parseSabioMeta } from '@sanguinius/sabio-client-sdk'
import { viewerAdminApi } from '@/composables/api'
import { useAuthStore } from '@/stores/auth'
import type { AdminUserFull, PaginatedMessages } from '@/types'

const { t } = useI18n()
const auth = useAuthStore()
const viewerKind = computed(() => auth.adminViewerKind)

// 对内部代码透明，直接用别名
const adminApi = viewerAdminApi

// ── 消息类型（后台监控用，含 from_id / to_id 原始字段）────

interface MonitorMessage {
  id: string
  kind: 'direct' | 'group'
  from_id: string
  to_id: string
  content: string
  created_at: number
}

// ── 下拉选项类型 ──────────────────────────────────────────

interface UserOption {
  id: string
  name: string
}

interface ToOption extends UserOption {
  /** 区分用户和群组 */
  _kind: 'user' | 'group'
}

// ── 过滤器字段 ────────────────────────────────────────────

type FilterField = 'from' | 'to'

// ── 状态 ──────────────────────────────────────────────────

const messages = ref<MonitorMessage[]>([])
const loading  = ref<boolean>(false)
const total    = ref<number>(0)
const page     = ref<number>(1)
const pageSize = ref<number>(20)

const totalPages = computed<number>(() => Math.max(1, Math.ceil(total.value / pageSize.value)))

/** 最多显示 5 个页码按钮 */
const pageNumbers = computed<number[]>(() => {
  const tp = totalPages.value
  if (tp <= 5) return Array.from({ length: tp }, (_, i) => i + 1)
  const start = Math.max(1, Math.min(page.value - 2, tp - 4))
  return Array.from({ length: Math.min(5, tp) }, (_, i) => start + i)
})

const allUsers  = ref<UserOption[]>([])
const allGroups = ref<UserOption[]>([])
const allTopics = ref<{ id: string; title: string }[]>([])

/** 筛选已选值（精确 ID） */
const filter    = reactive<{ from: string; to: string; kind: string; topicId: string }>({ from: '', to: '', kind: '', topicId: '' })
const sortOrder = ref<'asc' | 'desc'>('desc')
/** 输入框展示文本（选中后显示 "名称 (id)"，打字时同步） */
const filterInput = reactive<{ from: string; to: string }>({ from: '', to: '' })
/** 实际用于过滤候选列表的关键词（与展示文本分离） */
const searchKw = reactive<{ from: string; to: string }>({ from: '', to: '' })
/** 下拉展开状态 */
const dropdown = reactive<{ from: boolean; to: boolean }>({ from: false, to: false })
const blurTimer: Record<FilterField, ReturnType<typeof setTimeout> | null> = { from: null, to: null }

const fromOptions = computed<UserOption[]>(() => {
  const kw = searchKw.from.toLowerCase()
  if (!kw) return allUsers.value
  return allUsers.value.filter(u =>
    u.id.toLowerCase().includes(kw) || u.name.toLowerCase().includes(kw)
  )
})

const toOptions = computed<ToOption[]>(() => {
  const kw = searchKw.to.toLowerCase()
  const users: ToOption[]  = allUsers.value.map(u => ({ ...u, _kind: 'user' as const }))
  const groups: ToOption[] = allGroups.value.map(g => ({ ...g, _kind: 'group' as const }))
  const all = [...users, ...groups]
  if (!kw) return all
  return all.filter(item =>
    item.id.toLowerCase().includes(kw) || item.name.toLowerCase().includes(kw)
  )
})

function onInput(field: FilterField): void {
  // 打字时：同步搜索关键词，清除已选 ID
  searchKw[field] = filterInput[field]
  filter[field] = ''
}

function selectUser(field: FilterField, item: UserOption): void {
  filter[field] = item.id
  filterInput[field] = `${item.name} (${item.id})`
  searchKw[field] = ''  // 选中后清空搜索词，下次 focus 展示全量列表
  dropdown[field] = false
}

function onFocus(field: FilterField): void {
  if (blurTimer[field] !== null) clearTimeout(blurTimer[field])
  dropdown[field] = true
}

function onBlur(field: FilterField): void {
  blurTimer[field] = setTimeout(() => { dropdown[field] = false }, 200)
}

async function loadMessages(): Promise<void> {
  loading.value = true
  try {
    const params = new URLSearchParams({
      page: String(page.value),
      pageSize: String(pageSize.value),
    })
    if (filter.from)    params.set('from', filter.from)
    if (filter.to)      params.set('to', filter.to)
    if (filter.kind)    params.set('kind', filter.kind)
    if (filter.topicId) params.set('topicId', filter.topicId)
    params.set('order', sortOrder.value)
    const res = await adminApi.get<PaginatedMessages>(`/admin/messages?${params}`)
    // 后台消息保留原始 from_id / to_id 字段
    messages.value = res.items as unknown as MonitorMessage[]
    total.value    = res.total
  } finally {
    loading.value = false
  }
}

function search(): void {
  page.value = 1
  loadMessages()
}

function toggleSort(): void {
  sortOrder.value = sortOrder.value === 'desc' ? 'asc' : 'desc'
  page.value = 1
  loadMessages()
}

function goPage(p: number): void {
  if (p < 1 || p > totalPages.value) return
  page.value = p
  loadMessages()
}

function resetFilter(): void {
  filter.from = ''; filter.to = ''; filter.kind = ''; filter.topicId = ''
  filterInput.from = ''; filterInput.to = ''
  searchKw.from = ''; searchKw.to = ''
  page.value = 1
  loadMessages()
}

function formatTime(ts: number): string {
  return new Date(ts).toLocaleString('zh-CN')
}

function tryFormatJson(val: string): string | null {
  if (!val.startsWith('{') && !val.startsWith('[')) return null
  try { return JSON.stringify(JSON.parse(val), null, 2) } catch { return null }
}

// ── 消息详情弹窗 ──────────────────────────────────────────

const detailModal = ref<HTMLDialogElement | null>(null)
const detailMsg = ref<MonitorMessage | null>(null)
const detailTab = ref<'rendered' | 'raw' | 'metadata'>('rendered')
const detailHtml = computed<string>(() =>
  detailMsg.value ? marked.parse(detailMsg.value.content ?? '') as string : ''
)
const detailMetaList = computed(() =>
  detailMsg.value ? parseSabioMeta(detailMsg.value.content ?? '') : []
)

function openDetail(msg: MonitorMessage): void {
  detailMsg.value = msg
  detailTab.value = 'rendered'
  detailModal.value?.showModal()
}

function closeDetail(): void {
  detailModal.value?.close()
  detailMsg.value = null
}

async function loadMeta(): Promise<void> {
  // person 身份无权限访问 /admin/users 和 /admin/groups，过滤器中不加载候选列表
  if (viewerKind.value === 'admin') {
    const [users, groups, graph] = await Promise.all([
      adminApi.get<AdminUserFull[]>('/admin/users'),
      adminApi.get<UserOption[]>('/admin/groups'),
      adminApi.get<{ nodes: { id: string; title: string }[] }>('/admin/topics/graph?agentId=__system__').catch(() => ({ nodes: [] })),
    ])
    allUsers.value  = users
    allGroups.value = groups
    allTopics.value = graph.nodes
  }
  // person 身份：不加载候选列表，发送方/接收方过滤框隐藏即可
}

onMounted(async () => {
  await loadMeta()
  await loadMessages()
})
</script>
