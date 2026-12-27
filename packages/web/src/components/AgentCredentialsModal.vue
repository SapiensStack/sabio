<template>
  <div ref="dialogRef" class="modal modal-open outline-none" role="dialog" aria-modal="true" aria-labelledby="credentials-title" tabindex="-1" @keydown.esc="close">
    <div class="modal-box w-11/12 max-w-xl">
      <div class="flex items-center justify-between gap-3">
        <h3 id="credentials-title" class="font-bold text-base flex items-center gap-2">
          <KeyRound :size="18" /> {{ t('credentials.title', { name: user.name }) }}
        </h3>
        <button type="button" class="btn btn-ghost btn-sm btn-square" :disabled="!!provisioningId" :aria-label="t('common.close')" @click="close"><X :size="16" /></button>
      </div>
      <p class="mt-2 text-xs text-base-content/60">{{ t('credentials.hint') }}</p>

      <div v-if="error" class="alert alert-error mt-4 py-2 text-sm" role="alert">{{ error }}</div>
      <div v-if="loading" class="flex justify-center py-10" :aria-label="t('common.loading')">
        <span class="loading loading-spinner loading-md"></span>
      </div>
      <p v-else-if="!entries.length && !error" class="py-10 text-center text-sm text-base-content/50">{{ t('credentials.empty') }}</p>
      <div v-else class="mt-4 max-h-[60vh] space-y-3 overflow-y-auto">
        <div v-for="entry in entries" :key="entry.id" class="rounded-lg border border-base-300 p-4">
          <div class="flex flex-wrap items-center justify-between gap-3">
            <h4 class="font-medium">{{ entry.name }}</h4>
            <div class="flex flex-wrap items-center gap-3">
              <div class="flex items-center gap-2 text-sm">
                <label class="flex items-center gap-2">
                  <span>{{ t('credentials.injectMemory') }}</span>
                  <input type="checkbox" class="toggle toggle-primary toggle-sm" :checked="entry.injectMemory" :disabled="loading || !!provisioningId" @change="setMemoryInjection(entry, $event)" />
                </label>
                <span class="group relative inline-flex">
                  <button type="button" class="inline-flex text-base-content/50 hover:text-base-content focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2" :aria-label="t('credentials.injectMemory')" :aria-describedby="`credential-memory-hint-${entry.id}`">
                    <CircleHelp :size="14" />
                  </button>
                  <span :id="`credential-memory-hint-${entry.id}`" role="tooltip" class="invisible absolute right-0 top-full z-20 w-64 pt-2 opacity-0 group-hover:visible group-hover:opacity-100 group-focus-within:visible group-focus-within:opacity-100">
                    <span class="block rounded-lg bg-neutral p-3 text-xs leading-5 text-neutral-content shadow-lg">{{ t('credentials.memoryHint') }}</span>
                  </span>
                </span>
              </div>
              <span class="badge badge-sm" :class="entry.configured === true ? 'badge-success' : 'badge-ghost'">
                {{ entry.configured === null ? t('credentials.unknown') : entry.configured ? t('credentials.configured') : t('credentials.unconfigured') }}
              </span>
              <button v-if="entry.configured !== true" type="button" class="btn btn-primary btn-sm" :disabled="!!provisioningId || loading || entry.configured !== false" @click="provision(entry)">
                <span v-if="provisioningId === entry.id && !savingMemory" class="loading loading-spinner loading-xs"></span>
                {{ provisioningId === entry.id && !savingMemory ? t('credentials.provisioning') : t('credentials.provision') }}
              </button>
            </div>
          </div>
          <p class="mt-2 text-xs leading-5 text-base-content/65">{{ entry.description }}</p>
          <p v-if="entry.error" class="mt-2 text-xs text-error" role="alert">{{ entry.error }}</p>
        </div>
      </div>

      <div class="modal-action">
        <button type="button" class="btn btn-ghost btn-sm" :disabled="loading || !!provisioningId" @click="load"><RefreshCw :size="14" /> {{ t('credentials.refresh') }}</button>
        <button type="button" class="btn btn-ghost btn-sm" :disabled="!!provisioningId" @click="close">{{ t('common.close') }}</button>
      </div>
    </div>
    <div class="modal-backdrop" @click="close"></div>
  </div>
</template>

<script setup lang="ts">
/** Agent 独立凭据管理弹层，只消费核心凭据协议，不识别具体插件。 */
import { onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { CircleHelp, KeyRound, RefreshCw, X } from 'lucide-vue-next'
import { viewerAdminApi as adminApi } from '@/composables/api'
import { useApiError } from '@/composables/useApiError'
import { useToast } from '@/composables/useToast'
import type { AgentCredentialEntry } from '@/types'

const props = defineProps<{ user: { id: string; name: string } }>()
const emit = defineEmits<{ close: [] }>()
const { t } = useI18n()
const { apiErrorMessage } = useApiError()
const toast = useToast()
const dialogRef = ref<HTMLElement | null>(null)
const entries = ref<AgentCredentialEntry[]>([])
const loading = ref(false)
const provisioningId = ref<string | null>(null)
const savingMemory = ref(false)
const error = ref('')

/** 所有已启用插件都展示，不依赖 Agent 的模板或工具配置。 */
async function load(): Promise<void> {
  loading.value = true
  error.value = ''
  try {
    const response = await adminApi.get<{ credentials: AgentCredentialEntry[] }>(`/admin/users/${encodeURIComponent(props.user.id)}/credentials`)
    entries.value = response.credentials
  } catch (cause) {
    error.value = apiErrorMessage(cause)
  } finally {
    loading.value = false
  }
}

/** 开户即时生效；等待完成期间禁止重复操作和关闭弹层。 */
async function provision(entry: AgentCredentialEntry): Promise<void> {
  if (provisioningId.value || loading.value || entry.configured !== false) return
  provisioningId.value = entry.id
  error.value = ''
  try {
    await adminApi.post(`/admin/users/${encodeURIComponent(props.user.id)}/credentials/${encodeURIComponent(entry.id)}/provision`, {})
    toast.success(t('credentials.success', { name: entry.name }))
    await load()
  } catch (cause) {
    error.value = apiErrorMessage(cause)
  } finally {
    provisioningId.value = null
  }
}

/** 独立保存注入开关；请求期间复用操作锁，失败时恢复服务端状态。 */
async function setMemoryInjection(entry: AgentCredentialEntry, event: Event): Promise<void> {
  const input = event.target as HTMLInputElement
  if (provisioningId.value || loading.value) {
    input.checked = entry.injectMemory
    return
  }
  const enabled = input.checked
  provisioningId.value = entry.id
  savingMemory.value = true
  error.value = ''
  try {
    await adminApi.patch(`/admin/users/${encodeURIComponent(props.user.id)}/credentials/${encodeURIComponent(entry.id)}`, { injectMemory: enabled })
    entry.injectMemory = enabled
  } catch (cause) {
    input.checked = entry.injectMemory
    error.value = apiErrorMessage(cause)
  } finally {
    provisioningId.value = null
    savingMemory.value = false
  }
}

/** 防止开户请求尚未结束时关闭，造成操作结果不明确。 */
function close(): void {
  if (!provisioningId.value) emit('close')
}

onMounted(() => {
  dialogRef.value?.focus()
  void load()
})
</script>
