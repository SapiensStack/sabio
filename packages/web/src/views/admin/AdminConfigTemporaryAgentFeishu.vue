<template>
  <div class="p-6 max-w-3xl mx-auto">
    <h1 class="text-xl font-bold mb-2">{{ t('temporaryAgentFeishu.title') }}</h1>
    <p class="text-sm text-base-content/50 mb-6">{{ t('temporaryAgentFeishu.subtitle') }}</p>

    <div v-if="loading" class="flex justify-center py-16">
      <span class="loading loading-spinner loading-md"></span>
    </div>

    <template v-else>
      <div
        v-if="showWarning"
        class="alert alert-warning mb-4 text-sm"
      >
        <AlertTriangle :size="18" />
        <span>{{ t('temporaryAgentFeishu.warning') }}</span>
      </div>

      <div class="card bg-base-100 shadow-sm">
        <div class="card-body p-5">
          <div class="flex items-center justify-between gap-4 mb-4">
            <div>
              <h2 class="card-title text-base">{{ t('temporaryAgentFeishu.sectionTitle') }}</h2>
              <p class="text-xs text-base-content/50 mt-1">{{ t('temporaryAgentFeishu.sectionHint') }}</p>
            </div>
            <input v-model="form.enabled" type="checkbox" class="toggle toggle-primary" />
          </div>

          <div class="grid grid-cols-1 gap-4">
            <label class="form-control">
              <div class="label">
                <span class="label-text font-medium">{{ t('temporaryAgentFeishu.appId') }}</span>
              </div>
              <input
                v-model="form.appId"
                type="text"
                class="input input-bordered w-full font-mono"
                :placeholder="t('temporaryAgentFeishu.appIdPlaceholder')"
                autocomplete="off"
              />
            </label>

            <label class="form-control">
              <div class="label">
                <span class="label-text font-medium">{{ t('temporaryAgentFeishu.appSecret') }}</span>
              </div>
              <input
                v-model="form.appSecret"
                type="password"
                class="input input-bordered w-full font-mono"
                :placeholder="t('temporaryAgentFeishu.appSecretPlaceholder')"
                autocomplete="new-password"
              />
            </label>

            <label class="form-control">
              <div class="label">
                <span class="label-text font-medium">{{ t('temporaryAgentFeishu.botName') }}</span>
              </div>
              <input
                v-model="form.botName"
                type="text"
                class="input input-bordered w-full"
                :placeholder="t('temporaryAgentFeishu.botNamePlaceholder')"
                autocomplete="off"
              />
            </label>
          </div>

          <div v-if="error" class="alert alert-error py-2 text-sm mt-4">{{ error }}</div>
        </div>
      </div>

      <div class="flex items-center justify-end gap-3 mt-4">
        <span v-if="savedTip" class="text-sm text-success flex items-center gap-1">
          <Check :size="13" /> {{ t('temporaryAgentFeishu.savedTip') }}
        </span>
        <button
          class="btn btn-primary btn-sm"
          :class="{ loading: saving }"
          :disabled="saving"
          @click="save"
        >{{ t('temporaryAgentFeishu.saveBtn') }}</button>
      </div>
    </template>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { AlertTriangle, Check } from 'lucide-vue-next'
import { adminApi } from '@/composables/api'
import { useApiError } from '@/composables/useApiError'

const { t } = useI18n()
const { apiErrorMessage } = useApiError()

const CONFIG_KEY = 'temporary_agent.feishu'

type TemporaryAgentFeishuConfig = {
  enabled: boolean
  appId: string
  appSecret: string
  botName: string
}

const loading = ref(true)
const saving = ref(false)
const savedTip = ref(false)
const error = ref('')

const form = reactive({
  enabled: false,
  appId: '',
  appSecret: '',
  botName: '临时成员',
})

const showWarning = computed(() => {
  return form.enabled && (!form.appId.trim() || !form.appSecret.trim())
})

async function load(): Promise<void> {
  loading.value = true
  try {
    const list = await adminApi.get<{ key: string; value: string }[]>('/admin/configs')
    const map = new Map(list.map(row => [row.key, row.value]))
    const config = parseConfig(map.get(CONFIG_KEY))
    form.enabled = config.enabled
    form.appId = config.appId
    form.appSecret = config.appSecret
    form.botName = config.botName
  } finally {
    loading.value = false
  }
}

async function save(): Promise<void> {
  error.value = ''
  if (form.enabled && (!form.appId.trim() || !form.appSecret.trim())) {
    error.value = t('temporaryAgentFeishu.required')
    return
  }

  saving.value = true
  try {
    await adminApi.put(`/admin/configs/${CONFIG_KEY}`, {
      value: JSON.stringify({
        enabled: form.enabled,
        appId: form.appId.trim(),
        appSecret: form.appSecret.trim(),
        botName: form.botName.trim() || '临时成员',
      }),
    })
    savedTip.value = true
    setTimeout(() => { savedTip.value = false }, 3000)
  } catch (e: unknown) {
    error.value = apiErrorMessage(e)
  } finally {
    saving.value = false
  }
}

function parseConfig(value: string | undefined): TemporaryAgentFeishuConfig {
  if (!value?.trim()) return { enabled: false, appId: '', appSecret: '', botName: '临时成员' }
  try {
    const parsed = JSON.parse(value) as Partial<TemporaryAgentFeishuConfig>
    return {
      enabled: parsed.enabled === true,
      appId: typeof parsed.appId === 'string' ? parsed.appId : '',
      appSecret: typeof parsed.appSecret === 'string' ? parsed.appSecret : '',
      botName: typeof parsed.botName === 'string' && parsed.botName.trim() ? parsed.botName : '临时成员',
    }
  } catch {
    return { enabled: false, appId: '', appSecret: '', botName: '临时成员' }
  }
}

onMounted(load)
</script>
