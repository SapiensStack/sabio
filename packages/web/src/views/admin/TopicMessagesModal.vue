<template>
  <!-- 消息列表弹层 -->
  <dialog ref="dialogEl" class="modal modal-bottom sm:modal-middle" @click.self="close">
    <div class="modal-box flex flex-col max-h-[80vh]" style="width:75%;max-width:75%">
      <!-- 标题栏 -->
      <div class="flex items-center justify-between mb-4 flex-shrink-0">
        <h3 class="font-bold text-lg truncate pr-4">{{ title }}</h3>
        <button class="btn btn-sm btn-circle btn-ghost" @click="close"><X :size="14" /></button>
      </div>

      <!-- 消息列表 -->
      <div class="flex-1 min-h-0">
        <div v-if="loading" class="flex justify-center py-8">
          <span class="loading loading-spinner loading-md"></span>
        </div>

        <div v-else-if="!messages.length" class="text-center py-8 text-base-content/40 text-sm">
          {{ t('topicMessages.noMessages') }}
        </div>

        <AdminTable v-else max-height="calc(80vh - 150px)" table-class="table table-sm">
          <thead>
            <tr>
              <th class="w-28">{{ t('topicMessages.colTime') }}</th>
              <th class="w-24">{{ t('topicMessages.colFrom') }}</th>
              <th class="w-16">{{ t('topicMessages.colKind') }}</th>
              <th>{{ t('topicMessages.colContent') }}</th>
            </tr>
          </thead>
          <tbody>
            <tr
              v-for="msg in messages"
              :key="msg.id"
              class="hover cursor-pointer"
              @click="openDetail(msg)"
            >
              <td class="text-xs text-base-content/50 whitespace-nowrap">
                {{ formatTime(msg.created_at) }}
              </td>
              <td class="text-xs font-medium truncate max-w-[6rem]">{{ msg.from_name }}</td>
              <td>
                <span class="badge badge-xs" :class="msg.kind === 'direct' ? 'badge-ghost' : 'badge-primary'">
                  {{ msg.kind === 'direct' ? t('topicMessages.kindDirect') : t('topicMessages.kindGroup') }}
                </span>
              </td>
              <td class="text-sm truncate max-w-xs">{{ msg.content }}</td>
            </tr>
          </tbody>
        </AdminTable>
      </div>

      <!-- 分页 -->
      <AdminPagination
        v-if="total > 0"
        :total="total"
        :page="page"
        :page-size="limit"
        :page-size-options="[20, 50, 100]"
        class="mt-2 flex-shrink-0 border-t-0 px-0 pt-2"
        @goto="goPage"
        @page-size-change="s => { limit = s; goPage(1) }"
      />
    </div>
  </dialog>

  <!-- 消息详情弹层 -->
  <dialog ref="detailDialogEl" class="modal modal-bottom sm:modal-middle" @click.self="closeDetail">
    <div class="modal-box" style="width:75%;max-width:75%">
      <div class="flex items-center justify-between mb-4">
        <h3 class="font-bold text-base">消息详情</h3>
        <button class="btn btn-sm btn-circle btn-ghost" @click="closeDetail"><X :size="14" /></button>
      </div>
      <div v-if="selectedMsg" class="space-y-3 text-sm">
        <div class="grid grid-cols-3 gap-2">
          <div class="text-base-content/50">消息 ID</div>
          <div class="col-span-2 font-mono text-xs break-all">{{ selectedMsg.id }}</div>

          <div class="text-base-content/50">时间</div>
          <div class="col-span-2">{{ formatTimeFull(selectedMsg.created_at) }}</div>

          <div class="text-base-content/50">发送者</div>
          <div class="col-span-2">{{ selectedMsg.from_name }} <span class="text-base-content/40 font-mono text-xs">({{ selectedMsg.from_id }})</span></div>

          <div class="text-base-content/50">接收方</div>
          <div class="col-span-2 font-mono text-xs">{{ selectedMsg.to_id }}</div>

          <div class="text-base-content/50">类型</div>
          <div class="col-span-2">
            <span class="badge badge-sm" :class="selectedMsg.kind === 'direct' ? 'badge-ghost' : 'badge-primary'">
              {{ selectedMsg.kind === 'direct' ? t('topicMessages.kindDirect') : t('topicMessages.kindGroup') }}
            </span>
          </div>
        </div>

        <div class="divider my-1"></div>

        <div class="text-base-content/50 mb-1">消息内容</div>
        <div class="bg-base-200 rounded-lg p-3 whitespace-pre-wrap break-words text-sm leading-relaxed">{{ selectedMsg.content }}</div>
      </div>
    </div>
  </dialog>
</template>

<script setup lang="ts">
import { X } from 'lucide-vue-next'
import { ref, computed, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { adminApi } from '@/composables/api'
import AdminPagination from '@/components/AdminPagination.vue'
import AdminTable from '@/components/AdminTable.vue'

// ── Types ─────────────────────────────────────────────────────────────────

interface TopicMessage {
  id:         string
  kind:       'direct' | 'group'
  from_id:    string
  from_name:  string
  to_id:      string
  content:    string
  created_at: number
}

// ── Props & Emits ─────────────────────────────────────────────────────────

const props = defineProps<{
  topicId:   string | null
  topicTitle: string
}>()

// ── Refs ──────────────────────────────────────────────────────────────────

const { t } = useI18n()
const dialogEl       = ref<HTMLDialogElement | null>(null)
const detailDialogEl = ref<HTMLDialogElement | null>(null)

const loading     = ref(false)
const messages    = ref<TopicMessage[]>([])
const total       = ref(0)
const page        = ref(1)
const pages       = ref(1)
const limit       = ref<number>(20)
const title       = ref('')
const selectedMsg = ref<TopicMessage | null>(null)

// ── Computed ──────────────────────────────────────────────────────────────

const pageRange = computed<number[]>(() => {
  const delta = 2
  const range: number[] = []
  for (let i = Math.max(1, page.value - delta); i <= Math.min(pages.value, page.value + delta); i++) {
    range.push(i)
  }
  return range
})

// ── Methods ───────────────────────────────────────────────────────────────

async function fetchMessages(p = 1): Promise<void> {
  if (!props.topicId) return
  loading.value = true
  try {
    const data = await adminApi.get<{
      title: string
      total: number
      page:  number
      pages: number
      messages: TopicMessage[]
    }>(`/admin/topics/${encodeURIComponent(props.topicId)}/messages?page=${p}&limit=${limit.value}`)
    title.value    = data.title
    total.value    = data.total
    page.value     = data.page
    pages.value    = data.pages
    messages.value = data.messages
  } catch (e) {
    console.error('[TopicMessagesModal] fetch error:', e)
  } finally {
    loading.value = false
  }
}

function goPage(p: number): void {
  if (p < 1 || p > pages.value) return
  fetchMessages(p)
}

function open(): void {
  page.value = 1
  messages.value = []
  fetchMessages(1)
  dialogEl.value?.showModal()
}

function close(): void {
  dialogEl.value?.close()
}

function openDetail(msg: TopicMessage): void {
  selectedMsg.value = msg
  detailDialogEl.value?.showModal()
}

function closeDetail(): void {
  detailDialogEl.value?.close()
}

// ── Helpers ───────────────────────────────────────────────────────────────

function formatTime(ts: number): string {
  const d = new Date(ts < 1e12 ? ts * 1000 : ts)
  return `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}

function formatTimeFull(ts: number): string {
  const d = new Date(ts < 1e12 ? ts * 1000 : ts)
  return d.toLocaleString('zh-CN', { hour12: false })
}

// ── Expose ────────────────────────────────────────────────────────────────

defineExpose({ open })
</script>
