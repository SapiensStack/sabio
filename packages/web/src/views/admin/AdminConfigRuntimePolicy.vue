<template>
  <div class="p-6 max-w-5xl mx-auto">
    <h1 class="text-xl font-bold mb-2">{{ t('configRuntimePolicy.title') }}</h1>
    <p class="text-sm text-base-content/50 mb-6">{{ t('configRuntimePolicy.subtitle') }}</p>

    <div v-if="loading" class="flex justify-center py-16">
      <span class="loading loading-spinner loading-md"></span>
    </div>

    <div v-else class="card bg-base-100 shadow-sm">
      <div class="card-body p-5">
        <div class="flex items-start justify-between gap-4 mb-4">
          <div>
            <h2 class="font-semibold text-base mb-1">{{ t('configRuntimePolicy.overwriteTitle') }}</h2>
            <p class="text-xs text-base-content/50">
              {{ t('configRuntimePolicy.overwriteSubtitle') }}
            </p>
          </div>
          <button
            class="btn btn-primary btn-sm"
            :class="{ loading: saving }"
            :disabled="saving"
            @click="save"
          >{{ t('configRuntimePolicy.saveBtn') }}</button>
        </div>

        <div class="border border-base-200 rounded-lg">
          <AdminTable max-height="18rem" table-class="table table-sm">
            <thead>
              <tr class="text-xs text-base-content/50">
                <th class="w-12"></th>
                <th>{{ t('configRuntimePolicy.colRuntime') }}</th>
                <th>{{ t('configRuntimePolicy.colEffect') }}</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="runtime in runtimeTypes" :key="runtime.id" class="hover">
                <td>
                  <input
                    type="checkbox"
                    class="checkbox checkbox-xs"
                    :checked="selectedRuntimeTypes.includes(runtime.id)"
                    @change="toggleRuntime(runtime.id)"
                  />
                </td>
                <td>
                  <div class="font-mono text-sm">{{ runtime.id }}</div>
                </td>
                <td class="text-xs text-base-content/60">
                  {{ selectedRuntimeTypes.includes(runtime.id) ? t('configRuntimePolicy.effectOverwrite') : t('configRuntimePolicy.effectStrict') }}
                </td>
              </tr>
            </tbody>
          </AdminTable>
        </div>

        <div class="flex items-center justify-end mt-3">
          <span v-if="savedTip" class="text-xs text-success">
            <Check :size="13" class="text-success" /> {{ t('configRuntimePolicy.savedTip') }}
          </span>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { Check } from 'lucide-vue-next'
import { onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { adminApi } from '@/composables/api'
import AdminTable from '@/components/AdminTable.vue'

const CONFIG_KEY = 'agent.runtime.skip_version_check_runtimes'

/** 服务端运行时目录中的最小展示结构。 */
interface AgentRuntimeDefinition {
  id: string
  label: string
}

const { t } = useI18n()
const loading = ref(true)
const saving = ref(false)
const savedTip = ref(false)
const runtimeTypes = ref<AgentRuntimeDefinition[]>([])
const selectedRuntimeTypes = ref<string[]>([])

function parseSelectedRuntimeTypes(value: string): string[] {
  if (!value?.trim()) return []
  try {
    const parsed = JSON.parse(value)
    if (Array.isArray(parsed)) return parsed.filter(v => typeof v === 'string')
    if (parsed && typeof parsed === 'object') {
      return Object.entries(parsed as Record<string, unknown>)
        .filter(([, enabled]) => enabled === true)
        .map(([id]) => id)
    }
  } catch {
    return []
  }
  return []
}

async function load() {
  loading.value = true
  try {
    const [configs, runtimes] = await Promise.all([
      adminApi.get<{ key: string; value: string }[]>('/admin/configs'),
      adminApi.get<AgentRuntimeDefinition[]>('/admin/agent-runtimes'),
    ])
    runtimeTypes.value = runtimes.filter(runtime => runtime.id !== 'paseo')
    const runtimeIds = new Set(runtimes.map(runtime => runtime.id))
    const rawValue = configs.find(item => item.key === CONFIG_KEY)?.value ?? '[]'
    selectedRuntimeTypes.value = parseSelectedRuntimeTypes(rawValue)
      .filter(runtime => runtimeIds.has(runtime))
  } finally {
    loading.value = false
  }
}

function toggleRuntime(runtime: string) {
  const idx = selectedRuntimeTypes.value.indexOf(runtime)
  if (idx >= 0) {
    selectedRuntimeTypes.value.splice(idx, 1)
  } else {
    selectedRuntimeTypes.value.push(runtime)
  }
}

async function save() {
  saving.value = true
  try {
    await adminApi.put(`/admin/configs/${CONFIG_KEY}`, {
      value: JSON.stringify(selectedRuntimeTypes.value),
    })
    savedTip.value = true
    setTimeout(() => { savedTip.value = false }, 3000)
  } finally {
    saving.value = false
  }
}

onMounted(load)
</script>
