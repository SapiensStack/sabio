<template>
  <div class="p-6 max-w-5xl mx-auto">
    <h1 class="text-xl font-bold mb-2">{{ t('configWorkspace.title') }}</h1>
    <p class="text-sm text-base-content/50 mb-6">{{ t('configWorkspace.subtitle') }}</p>

    <div v-if="loading" class="flex justify-center py-16">
      <span class="loading loading-spinner loading-md"></span>
    </div>

    <template v-else-if="runtimeMode === 'k8s'">
      <div class="alert bg-base-100 border border-base-300 shadow-sm">
        <div>
          <h2 class="font-semibold">{{ t('configWorkspaceExtra.k8sUnusedTitle') }}</h2>
          <p class="text-sm text-base-content/60 mt-1">{{ t('configWorkspaceExtra.k8sUnusedText') }}</p>
        </div>
      </div>
    </template>

    <template v-else>
      <!-- 工作区根路径 -->
      <div class="card bg-base-100 shadow-sm mb-4">
        <div class="card-body p-5">
          <h2 class="card-title text-base mb-3">{{ t('configWorkspaceExtra.basePathTitle') }}</h2>
          <p class="text-sm text-base-content/50 mb-4">
            {{ t('configWorkspaceExtra.basePathSubtitle') }}
          </p>
          <label class="form-control">
            <div class="label">
              <span class="label-text font-medium">
                {{ t('configWorkspaceExtra.basePathLabel') }}
              </span>
            </div>
            <input
              v-model="form.basePath"
              type="text"
              class="input input-bordered w-full font-mono"
              placeholder="/workspace"
              autocomplete="off"
            />
            <div v-if="errors.basePath" class="label">
              <span class="label-text-alt text-error">{{ errors.basePath }}</span>
            </div>
          </label>

          <!-- 挂载示例说明 -->
          <div class="mt-4 p-3 bg-base-200 rounded-lg text-sm text-base-content/60 font-mono">
            <div class="mb-1 font-sans font-medium text-base-content/80">{{ t('configWorkspaceExtra.mountExampleTitle') }}</div>
            <div>{{ mountExample }}</div>
          </div>
        </div>
      </div>

      <!-- 保存按钮 -->
      <div class="flex items-center justify-end gap-3">
        <span v-if="savedTip" class="text-sm text-success">
          <Check :size="13" class="text-success inline" /> {{ t('configWorkspaceExtra.savedTip') }}
        </span>
        <button
          class="btn btn-primary btn-sm"
          :class="{ loading: saving }"
          :disabled="saving"
          @click="save"
        >{{ t('configWorkspaceExtra.saveBtn') }}</button>
      </div>
    </template>
  </div>
</template>

<script setup lang="ts">
import { Check } from 'lucide-vue-next'
import { ref, reactive, computed, onMounted } from 'vue'
import { useI18n } from 'vue-i18n'
import { adminApi } from '@/composables/api'

const { t } = useI18n()
const loading = ref(true)
const saving = ref(false)
const savedTip = ref(false)
const runtimeMode = ref<'docker' | 'k8s' | ''>('')

const form = reactive({ basePath: '' })
const errors = reactive({ basePath: '' })

const KEY = 'agent.workspace.base_path'

/** 挂载示意：{basePath}/{agentId} → /workspace */
const mountExample = computed(() => {
  const base = form.basePath.trim().replace(/\/$/, '')
  if (!base) return t('configWorkspaceExtra.mountExampleEmpty')
  return `${base}/{agentId}  →  /workspace`
})

function validate(): boolean {
  errors.basePath = ''
  const bp = form.basePath.trim()
  // 允许空（代表不挂载工作区）
  if (!bp) return true
  if (!bp.startsWith('/')) {
    errors.basePath = t('configWorkspaceExtra.mustBeAbsolute')
    return false
  }
  if (bp.includes('..')) {
    errors.basePath = t('configWorkspaceExtra.noDoubleDot')
    return false
  }
  return true
}

async function load() {
  loading.value = true
  try {
    const runtime = await adminApi.get<{ mode: 'docker' | 'k8s' | '' }>('/admin/configs/runtime-mode')
    runtimeMode.value = runtime.mode
    if (runtime.mode === 'k8s') return

    const list = await adminApi.get<{ key: string; value: string }[]>('/admin/configs')
    const item = list.find(r => r.key === KEY)
    if (item?.value) form.basePath = item.value
  } finally {
    loading.value = false
  }
}

async function save() {
  if (!validate()) return
  saving.value = true
  try {
    await adminApi.put(`/admin/configs/${KEY}`, { value: form.basePath.trim() })
    savedTip.value = true
    setTimeout(() => { savedTip.value = false }, 3000)
  } finally {
    saving.value = false
  }
}

onMounted(load)
</script>
