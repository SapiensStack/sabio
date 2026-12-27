<template>
  <div class="p-6 space-y-4">
    <div class="flex items-center justify-between">
      <h1 class="text-xl font-bold">{{ t('restartJobs.title') }}</h1>
      <div class="flex items-center gap-2">
        <button
          class="btn btn-xs btn-ghost text-error"
          :disabled="requesting || clearing"
          @click="handleClearHistory"
        >{{ t('restartJobs.btnClearHistory') }}</button>
        <button class="btn btn-xs btn-ghost" :disabled="requesting || clearing" @click="loadJobs">
          {{ t('restartJobs.refresh') }}
        </button>
      </div>
    </div>

    <!-- 筛选区 -->
    <div class="flex flex-wrap items-end gap-3">
      <div class="form-control">
        <label class="label"><span class="label-text text-xs">{{ t('restartJobs.filterStatus') }}</span></label>
        <select v-model="filterStatus" class="select select-bordered select-sm w-40" @change="searchJobs">
          <option value="">{{ t('restartJobs.filterStatusAll') }}</option>
          <option v-for="s in ALL_STATUSES" :key="s" :value="s">{{ statusLabel(s) }}</option>
        </select>
      </div>
      <div class="form-control">
        <label class="label"><span class="label-text text-xs">{{ t('restartJobs.filterAgent') }}</span></label>
        <input
          v-model.trim="filterAgentId"
          class="input input-bordered input-sm w-52"
          :placeholder="t('restartJobs.filterAgentPlaceholder')"
          @keyup.enter="searchJobs"
        />
      </div>
    </div>

    <!-- 任务列表 -->
    <div class="card bg-base-100 shadow">
      <div class="card-body p-0">
        <div v-if="loading" class="flex justify-center py-12">
          <span class="loading loading-spinner loading-md"></span>
        </div>
        <div v-else-if="jobs.length === 0" class="text-center text-base-content/40 py-12 text-sm">
          {{ t('restartJobs.noData') }}
        </div>
        <AdminTable v-else max-height="calc(100vh - 300px)">
          <thead>
            <tr>
              <th>{{ t('restartJobs.colAgent') }}</th>
              <th>{{ t('restartJobs.colType') }}</th>
              <th>{{ t('restartJobs.colStatus') }}</th>
              <th>{{ t('restartJobs.colAttempts') }}</th>
              <th>{{ t('restartJobs.colReasons') }}</th>
              <th>{{ t('restartJobs.colError') }}</th>
              <th>{{ t('restartJobs.colCreatedAt') }}</th>
              <th>{{ t('restartJobs.colUpdatedAt') }}</th>
              <th class="admin-table-actions">{{ t('restartJobs.colActions') }}</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="job in jobs" :key="job.id" class="hover">
              <td class="font-mono text-xs">{{ job.agent_id }}</td>
              <td>
                <span
                  class="badge badge-sm"
                  :class="job.restart_type === 'container' ? 'badge-warning' : 'badge-info'"
                >
                  {{ job.restart_type === 'container' ? t('restartJobs.typeContainer') : t('restartJobs.typeService') }}
                </span>
              </td>
              <td>
                <span class="badge badge-sm" :class="statusBadgeClass(job.status)">
                  {{ statusLabel(job.status) }}
                </span>
              </td>
              <td class="text-center">{{ job.attempts }}</td>
              <td>
                <span
                  v-if="job.reasons?.length"
                  class="text-xs cursor-pointer underline decoration-dotted text-info"
                  @click="showReasons(job.reasons)"
                >
                  {{ t('restartJobs.reasonCount', { count: job.reasons.length }) }}
                </span>
                <span v-else class="text-base-content/30">—</span>
              </td>
              <td class="max-w-[12rem] truncate text-xs text-error" :title="job.last_error ?? ''">
                {{ job.last_error ?? '—' }}
              </td>
              <td class="text-xs text-base-content/60 whitespace-nowrap">{{ formatTime(job.created_at) }}</td>
              <td class="text-xs text-base-content/60 whitespace-nowrap">{{ formatTime(job.updated_at) }}</td>
              <td class="admin-table-actions space-x-1">
                <button
                  v-if="isCancellable(job.status)"
                  class="btn btn-xs btn-ghost text-warning"
                  :disabled="actionLoading[job.id]"
                  @click="handleCancel(job)"
                >{{ t('restartJobs.btnCancel') }}</button>
                <button
                  v-if="job.status === 'failed'"
                  class="btn btn-xs btn-ghost text-info"
                  :disabled="actionLoading[job.id]"
                  @click="handleRetry(job)"
                >{{ t('restartJobs.btnRetry') }}</button>
              </td>
            </tr>
          </tbody>
          <template #footer>
            <AdminPagination
              v-if="total > 0"
              :total="total"
              :page="page"
              :page-size="pageSize"
              @goto="goPage"
              @page-size-change="changePageSize"
            />
          </template>
        </AdminTable>
      </div>
    </div>

    <!-- 变更原因弹窗 -->
    <dialog ref="reasonsDialog" class="modal">
      <div class="modal-box max-w-lg">
        <h3 class="font-bold mb-3">{{ t('restartJobs.colReasons') }}</h3>
        <pre class="bg-base-200 rounded p-3 text-xs overflow-auto max-h-80 whitespace-pre-wrap">{{ reasonsText }}</pre>
        <div class="modal-action">
          <form method="dialog"><button class="btn btn-sm">{{ t('restartJobs.btnClose') }}</button></form>
        </div>
      </div>
      <form method="dialog" class="modal-backdrop"><button>close</button></form>
    </dialog>
  </div>
</template>

<script setup lang="ts">
import { ref, onBeforeUnmount, onMounted } from 'vue'
import { useI18n } from 'vue-i18n'
import { adminApi } from '@/composables/api'
import { useToast } from '@/composables/useToast'
import AdminPagination from '@/components/AdminPagination.vue'
import AdminTable from '@/components/AdminTable.vue'

const { t } = useI18n()
const toast = useToast()

const POLL_INTERVAL_MS = 5000
const ALL_STATUSES = ['pending', 'waiting_busy', 'executing', 'succeeded', 'failed', 'cancelled', 'skipped'] as const
const CANCELLABLE = new Set(['pending', 'waiting_busy', 'executing'])

interface RestartJob {
  id: string
  agent_id: string
  active_agent_id: string | null
  restart_type: string
  reasons: object[]
  config_revision: number
  status: string
  attempts: number
  next_run_at: number
  last_error: string | null
  created_at: number
  updated_at: number
}

const loading = ref(false)
const requesting = ref(false)
const clearing = ref(false)
const jobs = ref<RestartJob[]>([])
const total = ref(0)
const page = ref(1)
const pageSize = ref(20)
const filterStatus = ref('')
const filterAgentId = ref('')
const actionLoading = ref<Record<string, boolean>>({})
const reasonsDialog = ref<HTMLDialogElement>()
const reasonsText = ref('')
let pollTimer: ReturnType<typeof setInterval> | null = null
function isCancellable(status: string): boolean {
  return CANCELLABLE.has(status)
}

function showReasons(reasons: object[]): void {
  reasonsText.value = JSON.stringify(reasons, null, 2)
  reasonsDialog.value?.showModal()
}

function statusLabel(status: string): string {
  const map: Record<string, string> = {
    pending:      t('restartJobs.statusPending'),
    waiting_busy: t('restartJobs.statusWaitingBusy'),
    executing:    t('restartJobs.statusExecuting'),
    succeeded:    t('restartJobs.statusSucceeded'),
    failed:       t('restartJobs.statusFailed'),
    cancelled:    t('restartJobs.statusCancelled'),
    skipped:      t('restartJobs.statusSkipped'),
  }
  return map[status] ?? status
}

function statusBadgeClass(status: string): string {
  const map: Record<string, string> = {
    pending:      'badge-outline',
    waiting_busy: 'badge-outline badge-warning',
    executing:    'badge-info',
    succeeded:    'badge-success',
    failed:       'badge-error',
    cancelled:    'badge-ghost',
    skipped:      'badge-ghost',
  }
  return map[status] ?? ''
}

function formatTime(ts: number): string {
  return new Date(ts).toLocaleString('zh-CN', {
    month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit',
  })
}

/** 加载任务列表，并区分前台加载与后台静默刷新。 */
async function fetchJobs(showLoading: boolean): Promise<void> {
  if (requesting.value) return
  requesting.value = true
  if (showLoading) loading.value = true
  try {
    const params = new URLSearchParams()
    if (filterStatus.value) params.set('status', filterStatus.value)
    if (filterAgentId.value) params.set('agent_id', filterAgentId.value)
    params.set('page', String(page.value))
    params.set('pageSize', String(pageSize.value))
    const qs = params.toString()
    const res = await adminApi.get<{ items: RestartJob[]; total: number }>(`/admin/restart-jobs${qs ? `?${qs}` : ''}`)
    const lastPage = Math.max(1, Math.ceil(res.total / pageSize.value))
    if (page.value > lastPage) {
      page.value = lastPage
      requesting.value = false
      await fetchJobs(showLoading)
    } else {
      jobs.value = res.items
      total.value = res.total
    }
  } finally {
    requesting.value = false
    if (showLoading) loading.value = false
  }
}

/** 手动操作时以前台加载态刷新任务列表。 */
function loadJobs(): Promise<void> {
  return fetchJobs(true)
}

/** 筛选条件变化后从第一页重新查询。 */
function searchJobs(): void {
  page.value = 1
  loadJobs()
}

/** 切换当前页并重新加载任务。 */
function goPage(nextPage: number): void {
  page.value = nextPage
  loadJobs()
}

/** 修改每页条数后回到第一页。 */
function changePageSize(nextPageSize: number): void {
  pageSize.value = nextPageSize
  page.value = 1
  loadJobs()
}

async function handleCancel(job: RestartJob): Promise<void> {
  if (!confirm(t('restartJobs.cancelConfirm'))) return
  actionLoading.value[job.id] = true
  try {
    await adminApi.post(`/admin/restart-jobs/${job.id}/cancel`, {})
    await loadJobs()
  } finally {
    actionLoading.value[job.id] = false
  }
}

async function handleRetry(job: RestartJob): Promise<void> {
  if (!confirm(t('restartJobs.retryConfirm'))) return
  actionLoading.value[job.id] = true
  try {
    await adminApi.post(`/admin/restart-jobs/${job.id}/retry`, {})
    await loadJobs()
  } finally {
    actionLoading.value[job.id] = false
  }
}

/** 二次确认后清理所有已结束的重启历史任务。 */
async function handleClearHistory(): Promise<void> {
  if (!confirm(t('restartJobs.clearHistoryConfirm'))) return
  clearing.value = true
  try {
    const result = await adminApi.delete<{ deletedCount: number }>('/admin/restart-jobs/history')
    toast.success(t('restartJobs.clearHistorySuccess', { count: result.deletedCount }))
    page.value = 1
    await loadJobs()
  } catch (error) {
    toast.error(t('restartJobs.clearHistoryFailed', { message: error instanceof Error ? error.message : String(error) }))
  } finally {
    clearing.value = false
  }
}

/** 启动页面自动轮询，并避免与正在执行的请求并发。 */
function startPolling(): void {
  stopPolling()
  pollTimer = setInterval(() => {
    if (requesting.value) return
    void fetchJobs(false).catch(error => console.error('[AdminRestartJobs] polling error:', error))
  }, POLL_INTERVAL_MS)
}

/** 停止页面自动轮询。 */
function stopPolling(): void {
  if (pollTimer === null) return
  clearInterval(pollTimer)
  pollTimer = null
}

onMounted(() => {
  void loadJobs()
  startPolling()
})
onBeforeUnmount(stopPolling)
</script>
