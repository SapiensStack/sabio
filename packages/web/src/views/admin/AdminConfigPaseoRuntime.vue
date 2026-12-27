<template>
  <div class="p-6 max-w-5xl mx-auto">
    <h1 class="text-xl font-bold mb-2">{{ t('configPaseoRuntime.title') }}</h1>
    <p class="text-sm text-base-content/50 mb-6">{{ t('configPaseoRuntime.subtitle') }}</p>

    <div v-if="loading" class="flex justify-center py-16">
      <span class="loading loading-spinner loading-md"></span>
    </div>

    <template v-else>

      <!-- 镜像地址 -->
      <div class="card bg-base-100 shadow-sm mb-6">
        <div class="card-body p-5">
          <h2 class="font-semibold text-base mb-1">{{ t('configRuntimeExtra.imageTitle') }}</h2>
          <p class="text-xs text-base-content/50 mb-3">
            {{ t('configRuntimeExtra.imageSubtitle') }}
          </p>
          <div class="flex gap-2 items-center">
            <input
              v-model="imageVal"
              type="text"
              class="input input-bordered input-sm flex-1 font-mono text-sm"
              placeholder="registry.example.com/namespace/paseo-agent:latest"
              autocomplete="off"
            />
            <button
              class="btn btn-primary btn-sm"
              :class="{ loading: savingImage }"
              :disabled="savingImage"
              @click="saveImage"
            >{{ t('configRuntimeExtra.saveBtn') }}</button>
          </div>
          <span v-if="savedTip === 'image'" class="text-xs text-success mt-1"><Check :size="13" class="text-success" /> {{ t('configRuntimeExtra.savedTip') }}</span>
        </div>
      </div>

      <!-- 环境变量 -->
      <div class="card bg-base-100 shadow-sm">
        <div class="card-body p-5">
          <h2 class="font-semibold text-base mb-1">{{ t('configRuntimeExtra.envTitle') }}</h2>
          <p class="text-xs text-base-content/50 mb-4">
            {{ t('configRuntimeExtra.envSubtitle') }}
          </p>

          <!-- 变量列表 -->
          <div v-if="envVars.length > 0" class="mb-3">
            <AdminTable max-height="24rem" table-class="table table-sm">
              <thead>
                <tr class="text-xs text-base-content/50">
                  <th class="w-64">{{ t('configRuntimeExtra.colKey') }}</th>
                  <th>{{ t('configRuntimeExtra.colValue') }}</th>
                  <th class="w-20 text-center">{{ t('configRuntimeExtra.colSecret') }}</th>
                  <th class="w-24 text-center">{{ t('configRuntimeExtra.colDynamic') }}</th>
                  <th class="admin-table-actions w-20"></th>
                </tr>
              </thead>
              <tbody>
                <template v-for="(item, idx) in envVars" :key="idx">
                  <tr class="hover border-b-0">
                    <td>
                      <input
                        v-model="item.key"
                        type="text"
                        class="input input-bordered input-xs w-full font-mono"
                        placeholder="ENV_KEY"
                        autocomplete="off"
                      />
                    </td>
                    <td>
                      <!-- 动态注入开启：value 替换为预设变量下拉 -->
                      <select
                        v-if="item.dynamic"
                        v-model="item.dynamic"
                        class="select select-bordered select-xs w-full"
                      >
                        <option v-for="key in presetEnvVarKeys" :key="key" :value="key">{{ key }}</option>
                      </select>
                      <!-- 静态配置：正常显示 value 输入框 -->
                      <div v-else class="flex items-center gap-1">
                        <input
                          v-model="item.value"
                          :type="item.secret && !item.revealed ? 'password' : 'text'"
                          class="input input-bordered input-xs flex-1 font-mono"
                          placeholder="value"
                          :autocomplete="item.secret ? 'new-password' : 'off'"
                        />
                        <button
                          v-if="item.secret"
                          class="btn btn-ghost btn-xs px-1"
                          :title="item.revealed ? t('configRuntimeExtra.hideBtn') : t('configRuntimeExtra.revealBtn')"
                          @click="item.revealed = !item.revealed"
                        >
                          <EyeOff v-if="item.revealed" :size="13" />
                          <Eye v-else :size="13" />
                        </button>
                      </div>
                    </td>
                    <td class="text-center">
                      <input
                        v-model="item.secret"
                        type="checkbox"
                        class="checkbox checkbox-xs"
                        :disabled="!!item.dynamic"
                        @change="item.revealed = false"
                      />
                    </td>
                    <td class="text-center">
                      <input
                        type="checkbox"
                        class="checkbox checkbox-xs"
                        :checked="!!item.dynamic"
                        @change="onDynamicChange(item)"
                      />
                    </td>
                    <td class="admin-table-actions">
                      <button
                        class="btn btn-ghost btn-xs text-error whitespace-nowrap"
                        @click="removeEnvVar(idx)"
                      >{{ t('configRuntimeExtra.deleteBtn') }}</button>
                    </td>
                  </tr>
                  <!-- 描述行：独占一行，贴近上方主行 -->
                  <tr>
                    <td colspan="5" class="pt-0 pb-2">
                      <input
                        v-model="item.description"
                        type="text"
                        class="input input-bordered input-xs w-full text-xs text-base-content/60 font-normal"
                        :placeholder="t('configRuntimeExtra.descPlaceholder')"
                        autocomplete="off"
                      />
                    </td>
                  </tr>
                </template>
              </tbody>
            </AdminTable>
          </div>

          <div v-else class="text-sm text-base-content/40 py-4 text-center border border-dashed border-base-300 rounded-lg mb-3">
            {{ t('configRuntimeExtra.noEnvVars') }}
          </div>

          <div class="flex items-center justify-between">
            <button class="btn btn-ghost btn-sm gap-1" @click="addEnvVar">
              <span class="text-lg leading-none">+</span> {{ t('configRuntimeExtra.addBtn') }}
            </button>
            <div class="flex items-center gap-3">
              <span v-if="savedTip === 'env'" class="text-xs text-success"><Check :size="13" class="text-success" /> {{ t('configRuntimeExtra.savedTip') }}</span>
              <button
                class="btn btn-primary btn-sm"
                :class="{ loading: savingEnv }"
                :disabled="savingEnv"
                @click="saveEnv"
              >{{ t('configRuntimeExtra.saveEnvBtn') }}</button>
            </div>
          </div>

        </div>
      </div>

    </template>
  </div>
</template>

<script setup lang="ts">
import { Check, Eye, EyeOff } from 'lucide-vue-next'
import { ref, onMounted } from 'vue'
import { useI18n } from 'vue-i18n'
import { adminApi } from '@/composables/api'
import AdminTable from '@/components/AdminTable.vue'
import { isEnvVarDynamic, type EnvVarDynamic } from '@/types'

interface EnvVar {
  key: string
  value: string
  secret: boolean
  dynamic: EnvVarDynamic
  description: string  // 变量描述，可选
  revealed: boolean    // 仅前端状态，不持久化
}

function normalizeEnvVar(value: Partial<EnvVar>): EnvVar {
  return {
    key: typeof value.key === 'string' ? value.key : '',
    value: typeof value.value === 'string' ? value.value : '',
    secret: value.secret === true,
    dynamic: isEnvVarDynamic(value.dynamic) ? value.dynamic : '',
    description: typeof value.description === 'string' ? value.description : '',
    revealed: false,
  }
}

const { t } = useI18n()
const loading     = ref(true)
const imageVal    = ref('')
const envVars     = ref<EnvVar[]>([])
const presetEnvVarKeys = ref<string[]>([])
const savingImage = ref(false)
const savingEnv   = ref(false)
const savedTip    = ref<'image' | 'env' | null>(null)

// ── 加载 ─────────────────────────────────────────────────

async function load() {
  loading.value = true
  try {
    const [list, presets] = await Promise.all([
      adminApi.get<{ key: string; value: string }[]>('/admin/configs'),
      adminApi.get<{ keys: string[] }>('/admin/configs/preset-env-vars'),
    ])
    presetEnvVarKeys.value = presets.keys
    for (const item of list) {
      if (item.key === 'paseo.runtime.image') {
        imageVal.value = item.value ?? ''
      }
      if (item.key === 'paseo.runtime.env') {
        try {
          const parsed: Partial<EnvVar>[] = item.value ? JSON.parse(item.value) : []
          envVars.value = parsed.map(normalizeEnvVar)
        } catch {
          envVars.value = []
        }
      }
    }
  } finally {
    loading.value = false
  }
}

// ── 镜像保存 ──────────────────────────────────────────────

async function saveImage() {
  savingImage.value = true
  try {
    await adminApi.put('/admin/configs/paseo.runtime.image', { value: imageVal.value.trim() })
    showTip('image')
  } finally {
    savingImage.value = false
  }
}

// ── 环境变量操作 ──────────────────────────────────────────

function addEnvVar() {
  envVars.value.push({ key: '', value: '', secret: false, dynamic: '', description: '', revealed: false })
}

// 切换动态注入 checkbox
function onDynamicChange(item: EnvVar) {
  if (!item.dynamic) {
    // 开启：默认选第一个预设变量，清空 value 和保密
    item.dynamic  = presetEnvVarKeys.value[0] ?? ''
    item.value    = ''
    item.secret   = false
    item.revealed = false
  } else {
    // 关闭：清空 dynamic
    item.dynamic = ''
  }
}

function removeEnvVar(idx: number) {
  envVars.value.splice(idx, 1)
}

async function saveEnv() {
  // 过滤掉 key 为空的行；序列化时去掉 revealed 字段
  const toSave = envVars.value
    .filter(v => v.key.trim())
    .map(({ key, value, secret, dynamic, description }) => ({ key: key.trim(), value, secret, dynamic, description }))

  savingEnv.value = true
  try {
    await adminApi.put('/admin/configs/paseo.runtime.env', { value: JSON.stringify(toSave) })
    // 同步回 envVars（去掉了空 key 行）
    envVars.value = toSave.map(v => ({ ...v, description: v.description ?? '', revealed: false }))
    showTip('env')
  } finally {
    savingEnv.value = false
  }
}

// ── 工具 ──────────────────────────────────────────────────

function showTip(type: 'image' | 'env') {
  savedTip.value = type
  setTimeout(() => { savedTip.value = null }, 3000)
}

onMounted(load)
</script>
