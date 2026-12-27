<template>
  <div class="p-6 space-y-4">
    <div class="flex items-center justify-between">
      <h1 class="text-xl font-bold">{{ t('onboardingSessions.title') }}</h1>
      <div class="flex items-center gap-2">
        <button class="btn btn-xs btn-primary" @click="openCreateDialog">{{ t('onboardingSessions.create') }}</button>
        <button class="btn btn-xs btn-ghost" @click="loadSessions">{{ t('onboardingSessions.refresh') }}</button>
      </div>
    </div>

    <div class="form-control w-40">
      <label class="label"><span class="label-text text-xs">{{ t('onboardingSessions.filterStatus') }}</span></label>
      <select v-model="filterStatus" class="select select-bordered select-sm" @change="searchSessions">
        <option value="">{{ t('onboardingSessions.filterAll') }}</option>
        <option v-for="status in ALL_STATUSES" :key="status" :value="status">{{ statusLabel(status) }}</option>
      </select>
    </div>

    <div class="card bg-base-100 shadow">
      <div class="card-body p-0">
        <div v-if="loading" class="flex justify-center py-12">
          <span class="loading loading-spinner loading-md"></span>
        </div>
        <div v-else-if="sessions.length === 0" class="text-center text-base-content/40 py-12 text-sm">
          {{ t('onboardingSessions.noData') }}
        </div>
        <AdminTable v-else max-height="calc(100vh - 270px)">
          <thead>
            <tr>
              <th>{{ t('onboardingSessions.colId') }}</th>
              <th>{{ t('onboardingSessions.colAgent') }}</th>
              <th>{{ t('onboardingSessions.colPerson') }}</th>
              <th>{{ t('onboardingSessions.colStep') }}</th>
              <th>{{ t('onboardingSessions.colStatus') }}</th>
              <th>{{ t('onboardingSessions.colState') }}</th>
              <th>{{ t('onboardingSessions.colCreatedAt') }}</th>
              <th>{{ t('onboardingSessions.colUpdatedAt') }}</th>
              <th class="admin-table-actions">{{ t('onboardingSessions.colActions') }}</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="session in sessions" :key="session.id" class="hover">
              <td class="font-mono text-xs">{{ session.id }}</td>
              <td>
                <div class="font-medium">{{ session.agent_name ?? session.agent_id }}</div>
                <div v-if="session.agent_name" class="font-mono text-xs text-base-content/50">{{ session.agent_id }}</div>
              </td>
              <td>
                <template v-if="session.person_id">
                  <div>{{ session.person_name ?? session.person_id }}</div>
                  <div v-if="session.person_name" class="font-mono text-xs text-base-content/50">{{ session.person_id }}</div>
                </template>
                <span v-else class="text-base-content/30">{{ t('onboardingSessions.unassigned') }}</span>
              </td>
              <td class="font-mono text-xs">{{ session.step }}</td>
              <td><span class="badge badge-sm" :class="statusBadgeClass(session.status)">{{ statusLabel(session.status) }}</span></td>
              <td>
                <button class="btn btn-xs btn-ghost text-info" @click="showState(session)">{{ t('onboardingSessions.viewState') }}</button>
              </td>
              <td class="text-xs text-base-content/60 whitespace-nowrap">{{ formatTime(session.created_at) }}</td>
              <td class="text-xs text-base-content/60 whitespace-nowrap">{{ formatTime(session.updated_at) }}</td>
              <td class="admin-table-actions">
                <button
                  class="btn btn-xs btn-ghost text-warning"
                  :disabled="resettingId === session.id"
                  @click="resetSession(session)"
                >{{ t('onboardingSessions.reset') }}</button>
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

    <dialog ref="createDialog" class="modal">
      <div class="modal-box max-w-lg">
        <h3 class="font-bold">{{ t('onboardingSessions.createTitle') }}</h3>
        <p class="mt-2 text-sm text-base-content/60">{{ t('onboardingSessions.createDescription') }}</p>
        <div class="form-control mt-4">
          <label class="label"><span class="label-text">{{ t('onboardingSessions.selectAgent') }}</span></label>
          <select v-model="selectedAgentId" class="select select-bordered w-full" :disabled="agentsLoading || creating">
            <option value="" disabled>{{ agentsLoading ? t('onboardingSessions.agentsLoading') : t('onboardingSessions.selectAgentPlaceholder') }}</option>
            <option v-for="agent in agents" :key="agent.id" :value="agent.id">
              {{ agent.name }}（{{ agent.id }}）
            </option>
          </select>
          <label v-if="!agentsLoading && agents.length === 0" class="label">
            <span class="label-text-alt text-warning">{{ t('onboardingSessions.noAgents') }}</span>
          </label>
        </div>
        <div class="modal-action">
          <button class="btn btn-ghost" :disabled="creating" @click="closeCreateDialog">{{ t('onboardingSessions.cancel') }}</button>
          <button class="btn btn-primary" :class="{ loading: creating }" :disabled="!selectedAgentId || creating" @click="createSession">
            {{ t('onboardingSessions.createConfirm') }}
          </button>
        </div>
      </div>
      <form method="dialog" class="modal-backdrop"><button>{{ t('onboardingSessions.close') }}</button></form>
    </dialog>

    <dialog ref="stateDialog" class="modal">
      <div class="modal-box max-w-2xl">
        <h3 class="font-bold mb-3">{{ t('onboardingSessions.stateTitle') }}</h3>
        <pre class="bg-base-200 rounded p-3 text-xs overflow-auto max-h-[60vh] whitespace-pre-wrap break-all">{{ stateText }}</pre>
        <div class="modal-action">
          <form method="dialog"><button class="btn btn-sm">{{ t('onboardingSessions.close') }}</button></form>
        </div>
      </div>
      <form method="dialog" class="modal-backdrop"><button>close</button></form>
    </dialog>
  </div>
</template>

<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import AdminPagination from '@/components/AdminPagination.vue'
import AdminTable from '@/components/AdminTable.vue'
import { adminApi } from '@/composables/api'
import { useToast } from '@/composables/useToast'
import type { AdminUserFull } from '@/types'

const ALL_STATUSES = ['pending', 'active', 'completed', 'skipped'] as const
type OnboardingStatus = (typeof ALL_STATUSES)[number]

/** 系统诊断中的 Agent 引导会话展示模型。 */
interface OnboardingSessionDiagnostic {
  id: string
  agent_id: string
  agent_name: string | null
  person_id: string | null
  person_name: string | null
  step: string
  state: Record<string, unknown> | null
  status: OnboardingStatus
  created_at: number
  updated_at: number
}

const { t } = useI18n()
const toast = useToast()
const loading = ref(false)
const sessions = ref<OnboardingSessionDiagnostic[]>([])
const total = ref(0)
const page = ref(1)
const pageSize = ref(20)
const filterStatus = ref('')
const resettingId = ref<string | null>(null)
const createDialog = ref<HTMLDialogElement>()
const agents = ref<AdminUserFull[]>([])
const agentsLoading = ref(false)
const selectedAgentId = ref('')
const creating = ref(false)
const stateDialog = ref<HTMLDialogElement>()
const stateText = ref('')

/** 将引导状态转换为本地化标签。 */
function statusLabel(status: OnboardingStatus): string {
  const key = status.charAt(0).toUpperCase() + status.slice(1)
  return t(`onboardingSessions.status${key}`)
}

/** 返回引导状态对应的徽标样式。 */
function statusBadgeClass(status: OnboardingStatus): string {
  return {
    pending: 'badge-outline',
    active: 'badge-info',
    completed: 'badge-success',
    skipped: 'badge-ghost',
  }[status]
}

/** 格式化诊断记录时间。 */
function formatTime(timestamp: number): string {
  return new Date(timestamp).toLocaleString()
}

/** 在弹窗中展示完整引导状态数据。 */
function showState(session: OnboardingSessionDiagnostic): void {
  stateText.value = JSON.stringify(session.state ?? {}, null, 2)
  stateDialog.value?.showModal()
}

/** 加载可进入引导流程的 Agent 成员。 */
async function loadAgents(): Promise<void> {
  agentsLoading.value = true
  try {
    const users = await adminApi.get<AdminUserFull[]>('/admin/users')
    agents.value = users.filter(user => user.kind === 'agent')
  } catch (error) {
    agents.value = []
    toast.error(t('onboardingSessions.agentsLoadFailed', { message: error instanceof Error ? error.message : String(error) }))
  } finally {
    agentsLoading.value = false
  }
}

/** 打开新建引导会话弹窗并刷新 Agent 候选列表。 */
function openCreateDialog(): void {
  selectedAgentId.value = ''
  createDialog.value?.showModal()
  void loadAgents()
}

/** 关闭新建引导会话弹窗。 */
function closeCreateDialog(): void {
  createDialog.value?.close()
}

/** 为选中的 Agent 创建或复用一条活跃引导会话。 */
async function createSession(): Promise<void> {
  if (!selectedAgentId.value) return
  creating.value = true
  try {
    await adminApi.post(`/agents/${encodeURIComponent(selectedAgentId.value)}/onboarding/start`, {})
    toast.success(t('onboardingSessions.createSuccess'))
    closeCreateDialog()
    page.value = 1
    await loadSessions()
  } catch (error) {
    toast.error(t('onboardingSessions.createFailed', { message: error instanceof Error ? error.message : String(error) }))
  } finally {
    creating.value = false
  }
}

/** 加载当前页 Agent 引导会话。 */
async function loadSessions(): Promise<void> {
  loading.value = true
  try {
    const params = new URLSearchParams({ page: String(page.value), pageSize: String(pageSize.value) })
    if (filterStatus.value) params.set('status', filterStatus.value)
    const result = await adminApi.get<{ items: OnboardingSessionDiagnostic[]; total: number }>(
      `/admin/diagnostics/onboarding-sessions?${params.toString()}`,
    )
    const lastPage = Math.max(1, Math.ceil(result.total / pageSize.value))
    if (page.value > lastPage) {
      page.value = lastPage
      await loadSessions()
      return
    }
    sessions.value = result.items
    total.value = result.total
  } catch (error) {
    toast.error(t('onboardingSessions.loadFailed', { message: error instanceof Error ? error.message : String(error) }))
  } finally {
    loading.value = false
  }
}

/** 状态筛选变化后从第一页查询。 */
function searchSessions(): void {
  page.value = 1
  loadSessions()
}

/** 切换页码并重新查询。 */
function goPage(nextPage: number): void {
  page.value = nextPage
  loadSessions()
}

/** 修改每页数量后从第一页查询。 */
function changePageSize(nextPageSize: number): void {
  pageSize.value = nextPageSize
  page.value = 1
  loadSessions()
}

/** 将选中的引导记录恢复为初始状态。 */
async function resetSession(session: OnboardingSessionDiagnostic): Promise<void> {
  const agent = session.agent_name ?? session.agent_id
  if (!confirm(t('onboardingSessions.resetConfirm', { agent }))) return

  resettingId.value = session.id
  try {
    await adminApi.post(`/admin/diagnostics/onboarding-sessions/${session.id}/reset`, {})
    toast.success(t('onboardingSessions.resetSuccess'))
    await loadSessions()
  } catch (error) {
    toast.error(t('onboardingSessions.resetFailed', { message: error instanceof Error ? error.message : String(error) }))
  } finally {
    resettingId.value = null
  }
}

onMounted(loadSessions)
</script>
