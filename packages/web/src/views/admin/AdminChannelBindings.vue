<template>
  <div class="p-6 space-y-4">
    <div class="flex items-center justify-between">
      <h1 class="text-xl font-bold">{{ t('channelBindings.title') }}</h1>
      <button class="btn btn-xs btn-ghost" @click="loadBindings">{{ t('channelBindings.refresh') }}</button>
    </div>

    <form class="card bg-base-100 shadow" @submit.prevent="applyFilters">
      <div class="card-body p-4 flex flex-col gap-3 md:flex-row md:items-end">
        <label class="form-control w-full md:max-w-64">
          <span class="label-text text-xs mb-1">{{ t('channelBindings.filterOwnerType') }}</span>
          <select v-model="filters.ownerType" class="select select-bordered select-sm">
            <option value="">{{ t('channelBindings.filterAll') }}</option>
            <option value="agent">{{ t('channelBindings.ownerAgent') }}</option>
            <option value="person">{{ t('channelBindings.ownerPerson') }}</option>
            <option value="group">{{ t('channelBindings.ownerGroup') }}</option>
          </select>
        </label>
        <label class="form-control w-full md:max-w-64">
          <span class="label-text text-xs mb-1">{{ t('channelBindings.filterChannel') }}</span>
          <select v-model="filters.channel" class="select select-bordered select-sm">
            <option value="">{{ t('channelBindings.filterAll') }}</option>
            <option v-for="channel in channelOptions" :key="channel" :value="channel">{{ channel }}</option>
          </select>
        </label>
        <div class="flex gap-2 md:ml-auto">
          <button type="button" class="btn btn-sm btn-ghost" :disabled="loading" @click="resetFilters">
            {{ t('channelBindings.reset') }}
          </button>
          <button type="submit" class="btn btn-sm btn-primary" :disabled="loading">
            {{ t('channelBindings.query') }}
          </button>
        </div>
      </div>
    </form>

    <div class="card bg-base-100 shadow">
      <div class="card-body p-0">
        <div v-if="loading" class="flex justify-center py-12">
          <span class="loading loading-spinner loading-md"></span>
        </div>
        <div v-else-if="bindings.length === 0" class="text-center text-base-content/40 py-12 text-sm">
          {{ t('channelBindings.noData') }}
        </div>
        <AdminTable v-else max-height="calc(100vh - 310px)">
          <thead>
            <tr>
              <th>{{ t('channelBindings.colOwnerName') }}</th>
              <th>{{ t('channelBindings.colOwnerId') }}</th>
              <th>{{ t('channelBindings.colOwnerType') }}</th>
              <th>{{ t('channelBindings.colChannel') }}</th>
              <th>{{ t('channelBindings.colAppName') }}</th>
              <th>{{ t('channelBindings.colExternalId') }}</th>
              <th>{{ t('channelBindings.colBotUnionId') }}</th>
              <th>{{ t('channelBindings.colCreatedAt') }}</th>
              <th>{{ t('channelBindings.colUpdatedAt') }}</th>
              <th>{{ t('channelBindings.colActions') }}</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="binding in bindings" :key="binding.id" class="hover">
              <td class="font-medium">{{ binding.owner_name ?? '-' }}</td>
              <td class="font-mono text-xs">{{ binding.owner_id }}</td>
              <td><span class="badge badge-sm badge-ghost">{{ ownerTypeLabel(binding.owner_type) }}</span></td>
              <td><span class="badge badge-sm badge-outline">{{ binding.channel }}</span></td>
              <td>{{ binding.app_name ?? '-' }}</td>
              <td class="font-mono text-xs max-w-[28rem] break-all">{{ binding.external_id }}</td>
              <td class="font-mono text-xs max-w-[28rem] break-all">{{ binding.bot_union_id ?? '-' }}</td>
              <td class="text-xs text-base-content/60 whitespace-nowrap">{{ formatTime(binding.created_at) }}</td>
              <td class="text-xs text-base-content/60 whitespace-nowrap">{{ formatTime(binding.updated_at) }}</td>
              <td>
                <button type="button" class="btn btn-xs btn-outline" @click="openDetails(binding)">
                  {{ t('channelBindings.details') }}
                </button>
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

    <div v-if="detailBinding" class="modal modal-open">
      <div class="modal-box w-11/12 max-w-3xl">
        <div class="flex items-center justify-between gap-4">
          <h3 class="font-bold text-base">{{ t('channelBindings.detailsTitle') }}</h3>
          <button type="button" class="btn btn-sm btn-ghost btn-square" @click="closeDetails">✕</button>
        </div>
        <div class="mt-4 grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
          <span class="text-base-content/60">{{ t('channelBindings.colOwnerName') }}</span>
          <span>{{ detailBinding.owner_name ?? '-' }}</span>
          <span class="text-base-content/60">{{ t('channelBindings.colOwnerId') }}</span>
          <span class="font-mono break-all">{{ detailBinding.owner_id }}</span>
        </div>
        <div class="mt-4">
          <p class="mb-2 text-xs font-medium text-base-content/70">{{ t('channelBindings.configJson') }}</p>
          <pre class="max-h-[55vh] overflow-auto rounded-lg bg-base-200 p-4 text-xs whitespace-pre-wrap break-all">{{ detailConfigJson }}</pre>
        </div>
        <div class="modal-action">
          <button type="button" class="btn btn-sm" @click="closeDetails">{{ t('common.close') }}</button>
        </div>
      </div>
      <div class="modal-backdrop" @click="closeDetails"></div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import AdminPagination from '@/components/AdminPagination.vue'
import AdminTable from '@/components/AdminTable.vue'
import { adminApi } from '@/composables/api'
import { useToast } from '@/composables/useToast'

/** 系统诊断列表使用的渠道绑定展示模型，config 已由服务端递归脱敏。 */
interface ChannelBindingDiagnostic {
  id: string
  owner_type: 'agent' | 'person' | 'group'
  owner_id: string
  owner_name: string | null
  channel: string
  external_id: string
  bot_union_id: string | null
  app_name: string | null
  config: unknown
  created_at: number
  updated_at: number
}

const { t } = useI18n()
const toast = useToast()
const loading = ref(false)
const bindings = ref<ChannelBindingDiagnostic[]>([])
const total = ref(0)
const page = ref(1)
const pageSize = ref(20)
const channelOptions = ref<string[]>([])
const filters = ref({ ownerType: '', channel: '' })
const detailBinding = ref<ChannelBindingDiagnostic | null>(null)

/** 将脱敏后的绑定配置格式化为详情弹层 JSON。 */
const detailConfigJson = computed(() => JSON.stringify(detailBinding.value?.config ?? {}, null, 2))

/** 将渠道绑定对象类型转换为本地化标签。 */
function ownerTypeLabel(ownerType: ChannelBindingDiagnostic['owner_type']): string {
  return t(`channelBindings.owner${ownerType.charAt(0).toUpperCase()}${ownerType.slice(1)}`)
}

/** 格式化诊断记录时间。 */
function formatTime(timestamp: number): string {
  return new Date(timestamp).toLocaleString()
}

/** 加载当前页渠道绑定记录。 */
async function loadBindings(): Promise<void> {
  loading.value = true
  try {
    const params = new URLSearchParams({ page: String(page.value), pageSize: String(pageSize.value) })
    if (filters.value.ownerType) params.set('ownerType', filters.value.ownerType)
    if (filters.value.channel) params.set('channel', filters.value.channel)
    const result = await adminApi.get<{ items: ChannelBindingDiagnostic[]; total: number; channels: string[] }>(
      `/admin/diagnostics/channel-bindings?${params.toString()}`,
    )
    const lastPage = Math.max(1, Math.ceil(result.total / pageSize.value))
    if (page.value > lastPage) {
      page.value = lastPage
      await loadBindings()
      return
    }
    bindings.value = result.items
    total.value = result.total
    channelOptions.value = result.channels
  } catch (error) {
    toast.error(t('channelBindings.loadFailed', { message: error instanceof Error ? error.message : String(error) }))
  } finally {
    loading.value = false
  }
}

/** 应用当前筛选条件并回到第一页。 */
function applyFilters(): void {
  page.value = 1
  loadBindings()
}

/** 清空筛选条件并重新查询。 */
function resetFilters(): void {
  filters.value = { ownerType: '', channel: '' }
  page.value = 1
  loadBindings()
}

/** 切换页码并重新查询。 */
function goPage(nextPage: number): void {
  page.value = nextPage
  loadBindings()
}

/** 修改每页数量后从第一页查询。 */
function changePageSize(nextPageSize: number): void {
  pageSize.value = nextPageSize
  page.value = 1
  loadBindings()
}

/** 打开指定渠道绑定的 JSON 详情。 */
function openDetails(binding: ChannelBindingDiagnostic): void {
  detailBinding.value = binding
}

/** 关闭渠道绑定详情弹层。 */
function closeDetails(): void {
  detailBinding.value = null
}

onMounted(loadBindings)
</script>
