<template>
  <div class="p-6 max-w-5xl mx-auto">
    <h1 class="text-xl font-bold mb-6">{{ t('configs.title') }}</h1>

    <!-- Tab 切换 -->
    <div role="tablist" class="tabs tabs-bordered mb-6">
      <button
        role="tab"
        class="tab"
        :class="{ 'tab-active': activeTab === 'rules' }"
        @click="switchTab('rules')"
      ><ClipboardList :size="13" class="mr-1" /> {{ t('configsExtra.tabRules') }}</button>
      <button
        role="tab"
        class="tab"
        :class="{ 'tab-active': activeTab === 'persona' }"
        @click="switchTab('persona')"
      ><Bot :size="13" class="mr-1" /> {{ t('configsExtra.tabPersona') }}</button>
    </div>

    <div v-if="loading" class="flex justify-center py-16">
      <span class="loading loading-spinner loading-md"></span>
    </div>

    <template v-else>
      <!-- 工作守则 -->
      <div v-show="activeTab === 'rules'">
        <p class="text-sm text-base-content/50 mb-3">
          {{ t('configsExtra.rulesSubtitle') }}
        </p>
        <MarkdownEditor
          v-model="rulesVal"
          :height="520"
          :placeholder="t('configsExtra.rulesPlaceholder')"
        />
        <div class="flex items-center justify-end gap-3 mt-3">
          <span v-if="savedTip === 'rules'" class="text-sm text-success"><Check :size="13" class="text-success" /> {{ t('configsExtra.savedTip') }}</span>
          <button
            class="btn btn-primary btn-sm"
            :class="{ loading: saving }"
            :disabled="saving"
            @click="save('rules.default', rulesVal)"
          >{{ t('configsExtra.saveBtn') }}</button>
        </div>
      </div>

      <!-- Agent 人设 -->
      <div v-show="activeTab === 'persona'">
        <p class="text-sm text-base-content/50 mb-3">
          {{ t('configsExtra.personaSubtitle') }}
        </p>
        <MarkdownEditor
          v-model="personaVal"
          :height="520"
          :placeholder="t('configsExtra.personaPlaceholder')"
        />
        <div class="flex items-center justify-end gap-3 mt-3">
          <span v-if="savedTip === 'persona'" class="text-sm text-success"><Check :size="13" class="text-success" /> {{ t('configsExtra.savedTip') }}</span>
          <button
            class="btn btn-primary btn-sm"
            :class="{ loading: saving }"
            :disabled="saving"
            @click="save('persona.default', personaVal)"
          >{{ t('configsExtra.saveBtn') }}</button>
        </div>
      </div>
    </template>
  </div>
</template>

<script setup lang="ts">
import { ref, onMounted } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute } from 'vue-router'
import { adminApi } from '@/composables/api'
import MarkdownEditor from '@/components/MarkdownEditor.vue'
import { ClipboardList, Bot , Check } from 'lucide-vue-next'

type Tab = 'rules' | 'persona'

const { t } = useI18n()
const route      = useRoute()
const activeTab  = ref<Tab>((route.query.tab as Tab) === 'persona' ? 'persona' : 'rules')
const rulesVal   = ref('')
const personaVal = ref('')
const loading    = ref(true)
const saving     = ref(false)
const savedTip   = ref<Tab | null>(null)

async function loadAll() {
  loading.value = true
  try {
    const list = await adminApi.get<{ key: string; value: string }[]>('/admin/configs')
    for (const item of list) {
      if (item.key === 'rules.default')   rulesVal.value   = item.value
      if (item.key === 'persona.default') personaVal.value = item.value
    }
  } finally {
    loading.value = false
  }
}

function switchTab(tab: Tab) {
  activeTab.value = tab
  savedTip.value  = null
}

async function save(key: string, value: string) {
  saving.value = true
  try {
    await adminApi.put(`/admin/configs/${key}`, { value })
    savedTip.value = activeTab.value
    setTimeout(() => { savedTip.value = null }, 3000)
  } finally {
    saving.value = false
  }
}

onMounted(loadAll)
</script>
