<template>
  <div class="p-6 max-w-2xl mx-auto">
    <h1 class="text-xl font-bold mb-2">{{ t('channelPriority.title') }}</h1>
    <p class="text-sm text-base-content/50 mb-6">{{ t('channelPriority.subtitle') }}</p>

    <div v-if="loading" class="flex justify-center py-16">
      <span class="loading loading-spinner loading-md"></span>
    </div>

    <template v-else>
      <div class="card bg-base-100 shadow-sm">
        <div class="card-body p-5">

          <!-- 渠道列表 -->
          <div class="space-y-3">
            <div
              v-for="(ch, idx) in availableChannels"
              :key="ch.key"
              class="flex items-center gap-3 px-4 py-3 rounded-lg border border-base-300"
              :class="isEnabled(ch.key) ? 'border-primary/30 bg-primary/5' : 'bg-base-200/50 opacity-60'"
            >
              <!-- 拖拽排序序号 -->
              <span v-if="isEnabled(ch.key)" class="w-5 text-center text-xs font-mono text-base-content/40 shrink-0">
                {{ enabledOrder.indexOf(ch.key) + 1 }}
              </span>
              <span v-else class="w-5 shrink-0"></span>

              <!-- 渠道名称 -->
              <div class="flex-1 flex items-center gap-2">
                <Radio :size="15" class="text-primary shrink-0" />
                <span class="text-sm font-medium">{{ ch.label }}</span>
                <span class="font-mono text-xs text-base-content/40">{{ ch.key }}</span>
              </div>

              <!-- 上移/下移 -->
              <div v-if="isEnabled(ch.key)" class="flex gap-1">
                <button
                  class="btn btn-ghost btn-xs"
                  :disabled="enabledOrder.indexOf(ch.key) === 0"
                  @click="moveUp(ch.key)"
                >
                  <ChevronUp :size="13" />
                </button>
                <button
                  class="btn btn-ghost btn-xs"
                  :disabled="enabledOrder.indexOf(ch.key) === enabledOrder.length - 1"
                  @click="moveDown(ch.key)"
                >
                  <ChevronDown :size="13" />
                </button>
              </div>

              <!-- 启用 toggle -->
              <input
                type="checkbox"
                class="toggle toggle-sm toggle-primary"
                :checked="isEnabled(ch.key)"
                @change="toggleChannel(ch.key)"
              />
            </div>
          </div>

          <!-- 说明：sabio 兜底 -->
          <div class="mt-4 flex items-start gap-2 text-xs text-base-content/40 px-1">
            <Info :size="13" class="shrink-0 mt-0.5" />
            <span>{{ t('channelPriority.fallbackHint') }}</span>
          </div>

          <!-- 保存 -->
          <div class="flex items-center justify-end gap-3 mt-5">
            <span v-if="savedTip" class="text-sm text-success flex items-center gap-1">
              <Check :size="13" /> {{ t('channelPriority.savedTip') }}
            </span>
            <button
              class="btn btn-primary btn-sm"
              :class="{ loading: saving }"
              :disabled="saving"
              @click="save"
            >{{ t('channelPriority.saveBtn') }}</button>
          </div>

        </div>
      </div>
    </template>
  </div>
</template>

<script setup lang="ts">
import { ref, onMounted } from 'vue'
import { useI18n } from 'vue-i18n'
import { adminApi } from '@/composables/api'
import { Radio, ChevronUp, ChevronDown, Check, Info } from 'lucide-vue-next'

const { t } = useI18n()

// 目前支持的渠道列表（后续扩展渠道在此处加）
const availableChannels = [
  { key: 'feishu', label: '飞书' },
]

const loading    = ref(true)
const saving     = ref(false)
const savedTip   = ref(false)
// enabledOrder: 已启用的渠道 key 列表，按优先级排序（排越前优先级越高）
const enabledOrder = ref<string[]>([])

function isEnabled(key: string): boolean {
  return enabledOrder.value.includes(key)
}

function toggleChannel(key: string): void {
  if (isEnabled(key)) {
    enabledOrder.value = enabledOrder.value.filter(k => k !== key)
  } else {
    enabledOrder.value = [...enabledOrder.value, key]
  }
}

function moveUp(key: string): void {
  const idx = enabledOrder.value.indexOf(key)
  if (idx <= 0) return
  const arr = [...enabledOrder.value]
  ;[arr[idx - 1], arr[idx]] = [arr[idx], arr[idx - 1]]
  enabledOrder.value = arr
}

function moveDown(key: string): void {
  const idx = enabledOrder.value.indexOf(key)
  if (idx < 0 || idx >= enabledOrder.value.length - 1) return
  const arr = [...enabledOrder.value]
  ;[arr[idx], arr[idx + 1]] = [arr[idx + 1], arr[idx]]
  enabledOrder.value = arr
}

async function load(): Promise<void> {
  loading.value = true
  try {
    const row = await adminApi.get<{ key: string; value: string }>('/admin/configs/channel_priority')
    try {
      enabledOrder.value = JSON.parse(row.value || '[]')
    } catch {
      enabledOrder.value = []
    }
  } finally {
    loading.value = false
  }
}

async function save(): Promise<void> {
  saving.value = true
  try {
    await adminApi.put('/admin/configs/channel_priority', {
      value: JSON.stringify(enabledOrder.value),
    })
    savedTip.value = true
    setTimeout(() => { savedTip.value = false }, 3000)
  } finally {
    saving.value = false
  }
}

onMounted(load)
</script>