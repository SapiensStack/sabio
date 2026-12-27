<template>
  <div class="p-6 max-w-5xl mx-auto">
    <h1 class="text-xl font-bold mb-2">{{ t('configStorage.title') }}</h1>
    <p class="text-sm text-base-content/50 mb-6">{{ t('configStorage.subtitle') }}</p>

    <div v-if="loading" class="flex justify-center py-16">
      <span class="loading loading-spinner loading-md"></span>
    </div>

    <template v-else>
      <!-- 基础路径 -->
      <div class="card bg-base-100 shadow-sm mb-4">
        <div class="card-body p-5">
          <h2 class="card-title text-base mb-3">{{ t('configStorageExtra.basePathTitle') }}</h2>
          <p class="text-sm text-base-content/50 mb-4">
            {{ t('configStorageExtra.basePathSubtitle') }}
          </p>
          <label class="form-control">
            <div class="label">
              <span class="label-text font-medium">{{ t('configStorageExtra.basePathLabel') }}<span class="text-error">*</span></span>
            </div>
            <input
              v-model="form.basePath"
              type="text"
              class="input input-bordered w-full font-mono"
              placeholder="/mnt/agent/share"
              autocomplete="off"
            />
            <div v-if="errors.basePath" class="label">
              <span class="label-text-alt text-error">{{ errors.basePath }}</span>
            </div>
          </label>
        </div>
      </div>

      <!-- 子目录配置 -->
      <div class="card bg-base-100 shadow-sm mb-4">
        <div class="card-body p-5">
          <h2 class="card-title text-base mb-1">{{ t('configStorageExtra.subDirTitle') }}</h2>
          <p class="text-sm text-base-content/50 mb-4">
            {{ t('configStorageExtra.subDirSubtitle') }}
          </p>

          <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
            <!-- 成员头像 -->
            <div class="form-control">
              <label class="label">
                <span class="label-text font-medium">{{ t('configStorageExtra.avatarDirLabel') }} <span class="text-error">*</span></span>
              </label>
              <input
                v-model="form.avatar"
                type="text"
                class="input input-bordered w-full font-mono"
                placeholder="avatar"
                autocomplete="off"
              />
              <div class="label">
                <span class="label-text-alt text-base-content/50">{{ t('configStorageExtra.fullPathHint', { path: fullPath(form.avatar) }) }}</span>
              </div>
              <div v-if="errors.avatar" class="label">
                <span class="label-text-alt text-error">{{ errors.avatar }}</span>
              </div>
            </div>

            <!-- 聊天附件 -->
            <div class="form-control">
              <label class="label">
                <span class="label-text font-medium">{{ t('configStorageExtra.attachmentsDirLabel') }} <span class="text-error">*</span></span>
              </label>
              <input
                v-model="form.attachments"
                type="text"
                class="input input-bordered w-full font-mono"
                placeholder="session/attachments"
                autocomplete="off"
              />
              <div class="label">
                <span class="label-text-alt text-base-content/50">{{ t('configStorageExtra.fullPathHint', { path: fullPath(form.attachments) }) }}</span>
              </div>
              <div v-if="errors.attachments" class="label">
                <span class="label-text-alt text-error">{{ errors.attachments }}</span>
              </div>
            </div>

            <!-- 技能文件 -->
            <div class="form-control">
              <label class="label">
                <span class="label-text font-medium">{{ t('configStorageExtra.skillsDirLabel') }} <span class="text-error">*</span></span>
              </label>
              <input
                v-model="form.skills"
                type="text"
                class="input input-bordered w-full font-mono"
                placeholder="skills"
                autocomplete="off"
              />
              <div class="label">
                <span class="label-text-alt text-base-content/50">{{ t('configStorageExtra.fullPathHint', { path: fullPath(form.skills) }) }}</span>
              </div>
              <div v-if="errors.skills" class="label">
                <span class="label-text-alt text-error">{{ errors.skills }}</span>
              </div>
            </div>

          </div>
        </div>
      </div>

      <!-- 保存按钮 -->
      <div class="flex items-center justify-end gap-3">
        <span v-if="savedTip" class="text-sm text-success"><Check :size="13" class="text-success" /> {{ t('configStorageExtra.savedTip') }}</span>
        <button
          class="btn btn-primary btn-sm"
          :class="{ loading: saving }"
          :disabled="saving"
          @click="save"
        >{{ t('configStorageExtra.saveBtn') }}</button>
      </div>
    </template>
  </div>
</template>

<script setup lang="ts">
import { Check } from 'lucide-vue-next'
import { ref, reactive, onMounted, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { adminApi } from '@/composables/api'

interface StorageForm {
  basePath: string
  avatar: string
  attachments: string
  skills: string
}

const { t } = useI18n()
const loading = ref(true)
const saving = ref(false)
const savedTip = ref(false)

const form = reactive<StorageForm>({
  basePath: '/mnt/agent/share',
  avatar: 'avatar',
  attachments: 'session/attachments',
  skills: 'skills',
})

const errors = reactive<Record<keyof StorageForm, string>>({
  basePath: '',
  avatar: '',
  attachments: '',
  skills: '',
})

const KEY_MAP: Record<keyof StorageForm, string> = {
  basePath: 'storage.base_path',
  avatar: 'storage.dir.avatar',
  attachments: 'storage.dir.attachments',
  skills: 'storage.dir.skills',
}

/** 计算完整绝对路径 */
function fullPath(subDir: string): string {
  const base = form.basePath.trim().replace(/\/$/, '')
  const sub = subDir.trim().replace(/^\//, '')
  if (!base) return `/${sub}`
  return `${base}/${sub}`
}

/** 前端校验 */
function validate(): boolean {
  let ok = true
  // 重置错误
  ;(Object.keys(errors) as (keyof StorageForm)[]).forEach(k => { errors[k] = '' })

  const bp = form.basePath.trim()
  if (!bp) {
    errors.basePath = t('configStorageExtra.required')
    ok = false
  } else if (!bp.startsWith('/')) {
    errors.basePath = t('configStorageExtra.mustBeAbsolute')
    ok = false
  } else if (bp.includes('..')) {
    errors.basePath = t('configStorageExtra.noDoubleDot')
    ok = false
  }

  ;(['avatar', 'attachments', 'skills'] as const).forEach(k => {
    const v = form[k].trim()
    if (!v) {
      errors[k] = t('configStorageExtra.required')
      ok = false
    } else if (v.startsWith('/')) {
      errors[k] = t('configStorageExtra.mustBeRelative')
      ok = false
    } else if (v.includes('..')) {
      errors[k] = t('configStorageExtra.noDoubleDot')
      ok = false
    }
  })

  return ok
}

async function load() {
  loading.value = true
  try {
    const list = await adminApi.get<{ key: string; value: string }[]>('/admin/configs')
    for (const item of list) {
      if (item.key === KEY_MAP.basePath) form.basePath = item.value
      if (item.key === KEY_MAP.avatar) form.avatar = item.value
      if (item.key === KEY_MAP.attachments) form.attachments = item.value
      if (item.key === KEY_MAP.skills) form.skills = item.value
    }
  } finally {
    loading.value = false
  }
}

async function save() {
  if (!validate()) return

  saving.value = true
  try {
    const entries = (Object.keys(KEY_MAP) as (keyof StorageForm)[]).map(k => ({
      key: KEY_MAP[k],
      value: form[k].trim(),
    }))
    await Promise.all(
      entries.map(e => adminApi.put(`/admin/configs/${e.key}`, { value: e.value })),
    )
    savedTip.value = true
    setTimeout(() => { savedTip.value = false }, 3000)
  } finally {
    saving.value = false
  }
}

onMounted(load)
</script>
