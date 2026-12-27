<template>
  <div class="p-6 max-w-5xl mx-auto">
    <h1 class="text-xl font-bold mb-2">{{ t('configPersona.title') }}</h1>
    <p class="text-sm text-base-content/50 mb-5">{{ t('configPersona.subtitle') }}</p>

    <div v-if="loading" class="flex justify-center py-16">
      <span class="loading loading-spinner loading-md"></span>
    </div>

    <template v-else>
      <div class="card bg-base-100 shadow-sm">
        <div class="card-body p-4">
          <MarkdownEditor
            ref="editorRef"
            v-model="value"
            :height="560"
            :placeholder="t('configPersona.placeholder')"
          />
          <div class="flex items-center justify-end gap-3 mt-3">
            <span v-if="savedTip" class="text-sm text-success"><Check :size="13" class="text-success" /> {{ t('configs.savedTip') }}</span>
            <button
              class="btn btn-primary btn-sm"
              :class="{ loading: saving }"
              :disabled="saving"
              @click="save"
            >{{ t('configs.saveBtn') }}</button>
          </div>
        </div>
      </div>
    </template>
  </div>
</template>

<script setup lang="ts">
import { Check } from 'lucide-vue-next'
import { ref, onMounted } from 'vue'
import { useI18n } from 'vue-i18n'
import { adminApi } from '@/composables/api'
import MarkdownEditor from '@/components/MarkdownEditor.vue'

const { t } = useI18n()
const value    = ref('')
const loading  = ref(true)
const saving   = ref(false)
const savedTip = ref(false)
const editorRef = ref<InstanceType<typeof MarkdownEditor>>()

async function load() {
  loading.value = true
  try {
    const res = await adminApi.get<{ key: string; value: string }>('/admin/configs/persona.default')
    value.value = res.value ?? ''
  } finally {
    loading.value = false
  }
}

async function save() {
  saving.value = true
  try {
    const content = editorRef.value?.getValue() ?? value.value
    await adminApi.put('/admin/configs/persona.default', { value: content })
    savedTip.value = true
    setTimeout(() => { savedTip.value = false }, 3000)
  } finally {
    saving.value = false
  }
}

onMounted(load)
</script>