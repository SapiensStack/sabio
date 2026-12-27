<template>
  <div class="p-6 max-w-6xl mx-auto">
    <h1 class="text-xl font-bold mb-2">{{ t('configK8s.title') }}</h1>
    <p class="text-sm text-base-content/50 mb-6">{{ t('configK8s.subtitle') }}</p>

    <div v-if="loading" class="flex justify-center py-16">
      <span class="loading loading-spinner loading-md"></span>
    </div>

    <template v-else>
      <div
        v-for="section in sections"
        :key="section.key"
        class="card bg-base-100 shadow-sm mb-4"
      >
        <div class="card-body p-5">
          <h2 class="card-title text-base mb-1">{{ t(section.titleKey) }}</h2>
          <p class="text-sm text-base-content/50 mb-4">{{ t(section.subtitleKey) }}</p>

          <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
            <label
              v-for="field in section.fields"
              :key="field.key"
              class="form-control"
            >
              <div class="label">
                <span class="label-text font-medium">
                  {{ t(field.labelKey) }}
                  <span v-if="field.required" class="text-error">*</span>
                </span>
              </div>
              <select
                v-if="field.options"
                v-model="form[field.key]"
                class="select select-bordered w-full font-mono"
              >
                <option
                  v-for="option in field.options"
                  :key="option"
                  :value="option"
                >{{ option }}</option>
              </select>
              <input
                v-else
                v-model="form[field.key]"
                type="text"
                class="input input-bordered w-full font-mono"
                :placeholder="field.placeholder"
                autocomplete="off"
              />
              <div class="label">
                <span class="label-text-alt text-base-content/50">{{ field.key }}</span>
              </div>
              <div v-if="errors[field.key]" class="label">
                <span class="label-text-alt text-error">{{ errors[field.key] }}</span>
              </div>
            </label>
          </div>
        </div>
      </div>

      <div v-if="saveError" class="alert alert-error py-2 text-sm mb-4">{{ saveError }}</div>

      <div class="flex items-center justify-end gap-3">
        <span v-if="savedTip" class="text-sm text-success">
          <Check :size="13" class="text-success inline" /> {{ t('configK8s.savedTip') }}
        </span>
        <button
          class="btn btn-primary btn-sm"
          :class="{ loading: saving }"
          :disabled="saving"
          @click="save"
        >{{ t('configK8s.saveBtn') }}</button>
      </div>
    </template>
  </div>
</template>

<script setup lang="ts">
import { Check } from 'lucide-vue-next'
import { onMounted, reactive, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { adminApi } from '@/composables/api'
import { useApiError } from '@/composables/useApiError'

type FieldKey =
  | 'k8s.control_namespace'
  | 'k8s.agent_namespace'
  | 'k8s.server.service_account_name'
  | 'k8s.image_pull_secret'
  | 'k8s.image_pull_policy'
  | 'k8s.init_container.image'
  | 'k8s.storage.pvc'
  | 'k8s.tasks.pvc'
  | 'k8s.workspace.pvc'
  | 'k8s.workspace.mount_path'
  | 'k8s.agent.resources.default_cpu_request'
  | 'k8s.agent.resources.default_memory_request'
  | 'k8s.agent.resources.default_cpu_limit'
  | 'k8s.agent.resources.default_memory_limit'
  | 'k8s.node_selector'
  | 'k8s.security_context.fs_group'
  | 'k8s.security_context.run_as_user'
  | 'k8s.security_context.run_as_group'
  | 'k8s.operation.concurrency'
  | 'k8s.operation.timeout_ms'

interface Field {
  key: FieldKey
  labelKey: string
  placeholder: string
  required: boolean
  kind: 'dns' | 'path' | 'subPath' | 'quantity' | 'positiveInt' | 'nonNegativeInt' | 'text'
  options?: string[]
}

interface Section {
  key: string
  titleKey: string
  subtitleKey: string
  fields: Field[]
}

const DEFAULTS: Record<FieldKey, string> = {
  'k8s.control_namespace': 'sabio-agents',
  'k8s.agent_namespace': 'sabio-agents',
  'k8s.server.service_account_name': 'sabio-server',
  'k8s.image_pull_secret': 'harbor-ops',
  'k8s.image_pull_policy': 'IfNotPresent',
  'k8s.init_container.image': 'busybox:1.36',
  'k8s.storage.pvc': 'sabio-storage',
  'k8s.tasks.pvc': 'sabio-tasks',
  'k8s.workspace.pvc': 'sabio-workspace',
  'k8s.workspace.mount_path': '/mnt/agent/workspace',
  'k8s.agent.resources.default_cpu_request': '250m',
  'k8s.agent.resources.default_memory_request': '512Mi',
  'k8s.agent.resources.default_cpu_limit': '2',
  'k8s.agent.resources.default_memory_limit': '4Gi',
  'k8s.node_selector': 'kd.io/node-pool=app',
  'k8s.security_context.fs_group': '1000',
  'k8s.security_context.run_as_user': '',
  'k8s.security_context.run_as_group': '',
  'k8s.operation.concurrency': '5',
  'k8s.operation.timeout_ms': '60000',
}

const sections: Section[] = [
  {
    key: 'namespace',
    titleKey: 'configK8s.namespaceTitle',
    subtitleKey: 'configK8s.namespaceSubtitle',
    fields: [
      field('k8s.control_namespace', 'controlNamespace', 'dns', true),
      field('k8s.agent_namespace', 'agentNamespace', 'dns', true),
      field('k8s.server.service_account_name', 'serviceAccount', 'dns', true),
    ],
  },
  {
    key: 'image',
    titleKey: 'configK8s.imageTitle',
    subtitleKey: 'configK8s.imageSubtitle',
    fields: [
      field('k8s.image_pull_secret', 'imagePullSecret', 'dns', false),
      field('k8s.image_pull_policy', 'imagePullPolicy', 'text', true, ['IfNotPresent', 'Always', 'Never']),
      field('k8s.init_container.image', 'initContainerImage', 'text', true),
    ],
  },
  {
    key: 'volumes',
    titleKey: 'configK8s.volumeTitle',
    subtitleKey: 'configK8s.volumeSubtitle',
    fields: [
      field('k8s.storage.pvc', 'storagePvc', 'dns', true),
      field('k8s.tasks.pvc', 'tasksPvc', 'dns', true),
      field('k8s.workspace.pvc', 'workspacePvc', 'dns', true),
      field('k8s.workspace.mount_path', 'workspaceMountPath', 'path', true),
    ],
  },
  {
    key: 'resources',
    titleKey: 'configK8s.resourcesTitle',
    subtitleKey: 'configK8s.resourcesSubtitle',
    fields: [
      field('k8s.agent.resources.default_cpu_request', 'cpuRequest', 'quantity', true),
      field('k8s.agent.resources.default_memory_request', 'memoryRequest', 'quantity', true),
      field('k8s.agent.resources.default_cpu_limit', 'cpuLimit', 'quantity', true),
      field('k8s.agent.resources.default_memory_limit', 'memoryLimit', 'quantity', true),
    ],
  },
  {
    key: 'scheduling',
    titleKey: 'configK8s.schedulingTitle',
    subtitleKey: 'configK8s.schedulingSubtitle',
    fields: [
      field('k8s.node_selector', 'nodeSelector', 'text', true),
    ],
  },
  {
    key: 'security',
    titleKey: 'configK8s.securityTitle',
    subtitleKey: 'configK8s.securitySubtitle',
    fields: [
      field('k8s.security_context.fs_group', 'fsGroup', 'nonNegativeInt', false),
      field('k8s.security_context.run_as_user', 'runAsUser', 'nonNegativeInt', false),
      field('k8s.security_context.run_as_group', 'runAsGroup', 'nonNegativeInt', false),
    ],
  },
  {
    key: 'operation',
    titleKey: 'configK8s.operationTitle',
    subtitleKey: 'configK8s.operationSubtitle',
    fields: [
      field('k8s.operation.concurrency', 'operationConcurrency', 'positiveInt', true),
      field('k8s.operation.timeout_ms', 'operationTimeoutMs', 'positiveInt', true),
    ],
  },
]

const { t } = useI18n()
const { apiErrorMessage } = useApiError()
const loading = ref(true)
const saving = ref(false)
const savedTip = ref(false)
const saveError = ref('')
const form = reactive<Record<FieldKey, string>>({ ...DEFAULTS })
const errors = reactive<Record<FieldKey, string>>(Object.fromEntries(
  Object.keys(DEFAULTS).map(k => [k, '']),
) as Record<FieldKey, string>)

function field(
  key: FieldKey,
  label: string,
  kind: Field['kind'],
  required: boolean,
  options?: string[],
): Field {
  return {
    key,
    labelKey: `configK8s.${label}`,
    placeholder: DEFAULTS[key],
    required,
    kind,
    options,
  }
}

function validate(): boolean {
  let ok = true
  for (const key of Object.keys(errors) as FieldKey[]) errors[key] = ''

  for (const section of sections) {
    for (const f of section.fields) {
      const value = form[f.key].trim()
      if (!value) {
        if (f.required) {
          errors[f.key] = t('configK8s.required')
          ok = false
        }
        continue
      }
      if (f.kind === 'dns' && !/^[a-z0-9]([-a-z0-9]*[a-z0-9])?$/.test(value)) {
        errors[f.key] = t('configK8s.invalidDns')
        ok = false
      } else if (f.kind === 'path' && (!value.startsWith('/') || value.includes('..'))) {
        errors[f.key] = t('configK8s.invalidPath')
        ok = false
      } else if (f.kind === 'subPath' && (value.startsWith('/') || value.includes('..'))) {
        errors[f.key] = t('configK8s.invalidSubPath')
        ok = false
      } else if (f.kind === 'quantity' && !/^([0-9]+(\.[0-9]+)?m?|[0-9]+(\.[0-9]+)?[EPTGMK]i?)$/.test(value)) {
        errors[f.key] = t('configK8s.invalidQuantity')
        ok = false
      } else if (f.kind === 'positiveInt' && (!Number.isInteger(Number(value)) || Number(value) <= 0)) {
        errors[f.key] = t('configK8s.invalidPositiveInt')
        ok = false
      } else if (f.kind === 'nonNegativeInt' && (!Number.isInteger(Number(value)) || Number(value) < 0)) {
        errors[f.key] = t('configK8s.invalidNonNegativeInt')
        ok = false
      }
    }
  }
  return ok
}

async function load(): Promise<void> {
  loading.value = true
  try {
    const list = await adminApi.get<{ key: string; value: string }[]>('/admin/configs')
    const byKey = new Map(list.map(item => [item.key, item.value]))
    for (const key of Object.keys(DEFAULTS) as FieldKey[]) {
      form[key] = byKey.get(key) ?? ''
    }
  } finally {
    loading.value = false
  }
}

async function save(): Promise<void> {
  saveError.value = ''
  if (!validate()) return
  saving.value = true
  try {
    await Promise.all((Object.keys(DEFAULTS) as FieldKey[]).map(key => {
      return adminApi.put(`/admin/configs/${key}`, { value: form[key].trim() })
    }))
    savedTip.value = true
    setTimeout(() => { savedTip.value = false }, 3000)
  } catch (err) {
    saveError.value = apiErrorMessage(err)
  } finally {
    saving.value = false
  }
}

onMounted(load)
</script>
