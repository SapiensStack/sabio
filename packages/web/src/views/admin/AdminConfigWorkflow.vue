<template>
  <div class="p-6 max-w-5xl mx-auto">
    <h1 class="text-xl font-bold mb-2">{{ t('configWorkflow.title') }}</h1>
    <p class="text-sm text-base-content/50 mb-6">{{ t('configWorkflow.subtitle') }}</p>

    <div v-if="loading" class="flex justify-center py-16">
      <span class="loading loading-spinner loading-md"></span>
    </div>

    <template v-else>
      <div class="card bg-base-100 shadow-sm mb-4">
        <div class="card-body p-5">
          <h2 class="card-title text-base mb-3">{{ t('configWorkflowExtra.taskDirTitle') }}</h2>
          <p class="text-sm text-base-content/50 mb-4">
            {{ t('configWorkflowExtra.taskDirSubtitle') }}
          </p>

          <label class="form-control">
            <div class="label">
              <span class="label-text font-medium">
                {{ t('configWorkflowExtra.taskDirLabel') }} <span class="text-error">*</span>
              </span>
            </div>
            <input
              v-model="form.tasksDir"
              type="text"
              class="input input-bordered w-full font-mono"
              placeholder="/mnt/agent/workflow"
              autocomplete="off"
            />
            <div class="label">
              <span class="label-text-alt text-base-content/50">
                {{ t('configWorkflowExtra.pathHint', { path: normalizedPath }) }}
              </span>
            </div>
            <div v-if="errors.tasksDir" class="label">
              <span class="label-text-alt text-error">{{ errors.tasksDir }}</span>
            </div>
          </label>
        </div>
      </div>

      <div class="flex items-center justify-end gap-3">
        <span v-if="savedTip" class="text-sm text-success">
          <Check :size="13" class="text-success inline" /> {{ t('configWorkflowExtra.savedTip') }}
        </span>
        <button
          class="btn btn-primary btn-sm"
          :class="{ loading: saving }"
          :disabled="saving"
          @click="save"
        >{{ t('configWorkflowExtra.saveBtn') }}</button>
      </div>
    </template>
  </div>
</template>

<script setup lang="ts">
import { Check } from 'lucide-vue-next'
import { computed, onMounted, reactive, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { adminApi } from '@/composables/api'
import { useApiError } from '@/composables/useApiError'

const { t } = useI18n()
const { apiErrorMessage } = useApiError()
const loading = ref(true)
const saving = ref(false)
const savedTip = ref(false)

const form = reactive({
  tasksDir: '/mnt/agent/workflow',
})
const errors = reactive({ tasksDir: '' })

const TASKS_KEY = 'wfe.dir.tasks'

const normalizedPath = computed(() => {
  return form.tasksDir.trim().replace(/\/$/, '')
})

function validate(): boolean {
  errors.tasksDir = ''
  const v = form.tasksDir.trim()
  if (!v) {
    errors.tasksDir = t('configWorkflowExtra.required')
    return false
  }
  if (!v.startsWith('/')) {
    errors.tasksDir = t('configWorkflowExtra.mustBeAbsolute')
    return false
  }
  if (v.includes('..')) {
    errors.tasksDir = t('configWorkflowExtra.noDoubleDot')
    return false
  }
  return true
}

async function load() {
  loading.value = true
  try {
    const list = await adminApi.get<{ key: string; value: string }[]>('/admin/configs')
    const tasks = list.find(r => r.key === TASKS_KEY)
    if (tasks?.value) form.tasksDir = tasks.value
  } finally {
    loading.value = false
  }
}

async function save() {
  if (!validate()) return
  saving.value = true
  try {
    await adminApi.put(`/admin/configs/${TASKS_KEY}`, { value: normalizedPath.value })
    savedTip.value = true
    setTimeout(() => { savedTip.value = false }, 3000)
  } catch (e: unknown) {
    const errorCode = (e as Error & { error_code?: string }).error_code
    errors.tasksDir = errorCode === 'WFE_INVALID_TASKS_DIR'
      ? t('configWorkflowExtra.mustBeAbsolute')
      : apiErrorMessage(e)
  } finally {
    saving.value = false
  }
}

onMounted(load)
</script>
