<template>
  <!-- DaisyUI modal -->
  <dialog ref="dialogRef" class="modal">
    <div class="modal-box w-full max-w-md">
      <h3 class="font-bold text-lg mb-4 flex items-center gap-2"><Settings :size="18" /> {{ t('settings.title') }}</h3>

      <div class="space-y-5">
        <!-- 消息通知 -->
        <div>
          <label class="label pb-1 cursor-pointer">
            <span class="label-text font-medium">{{ t('settings.notifications') }}</span>
            <input
              type="checkbox"
              class="toggle toggle-primary toggle-sm"
              :checked="settings.notificationsOn"
              @change="onNotificationToggle"
            />
          </label>
          <p class="text-xs text-base-content/50">
            {{ t('settings.notificationsHint') }}
          </p>
        </div>

        <!-- 发送快捷键 -->
        <div>
          <label class="label pb-1">
            <span class="label-text font-medium">{{ t('settings.sendShortcut') }}</span>
          </label>
          <div class="flex gap-2">
            <button
              class="btn btn-sm flex-1"
              :class="settings.sendShortcut === 'ctrl+enter' ? 'btn-primary' : 'btn-ghost'"
              @click="settings = { ...settings, sendShortcut: 'ctrl+enter' }"
            >Ctrl+Enter</button>
            <button
              class="btn btn-sm flex-1"
              :class="settings.sendShortcut === 'enter' ? 'btn-primary' : 'btn-ghost'"
              @click="settings = { ...settings, sendShortcut: 'enter' }"
            >Enter</button>
          </div>
        </div>

        <!-- 明暗模式 -->
        <div>
          <label class="label pb-1">
            <span class="label-text font-medium">{{ t('settings.displayMode') }}</span>
          </label>
          <div class="flex gap-2">
            <button
              class="btn btn-sm flex-1"
              :class="theme === 'light' ? 'btn-primary' : 'btn-ghost'"
              @click="theme !== 'light' && toggleTheme()"
            ><Sun :size="14" /> {{ t('settings.light') }}</button>
            <button
              class="btn btn-sm flex-1"
              :class="theme !== 'light' ? 'btn-primary' : 'btn-ghost'"
              @click="theme === 'light' && toggleTheme()"
            ><Moon :size="14" /> {{ t('settings.dark') }}</button>
          </div>
        </div>

        <!-- 输入框高度 -->
        <div>
          <label class="label pb-1">
            <span class="label-text font-medium">{{ t('settings.inputHeight') }}</span>
            <span class="label-text-alt text-base-content/60">{{ settings.inputHeight }} px</span>
          </label>
          <input
            type="range"
            class="range range-primary range-sm"
            :min="INPUT_MIN_HEIGHT"
            :max="INPUT_MAX_HEIGHT"
            :step="8"
            :value="settings.inputHeight"
            @input="onHeightInput"
          />
          <div class="flex justify-between text-xs text-base-content/40 mt-0.5 px-0.5">
            <span>{{ t('settings.inputMin', { min: INPUT_MIN_HEIGHT }) }}</span>
            <span>{{ t('settings.inputMax', { max: INPUT_MAX_HEIGHT }) }}</span>
          </div>
        </div>

        <!-- 语言 -->
        <div>
          <label class="label pb-1">
            <span class="label-text font-medium">{{ t('settings.language') }}</span>
          </label>
          <div class="flex gap-2">
            <button
              class="btn btn-sm flex-1"
              :class="settings.locale === 'zh-CN' ? 'btn-primary' : 'btn-ghost'"
              @click="switchLocale('zh-CN')"
            >中文</button>
            <button
              class="btn btn-sm flex-1"
              :class="settings.locale === 'en' ? 'btn-primary' : 'btn-ghost'"
              @click="switchLocale('en')"
            >English</button>
          </div>
        </div>
      </div>

      <div class="modal-action mt-6">
        <button class="btn btn-sm btn-ghost" @click="handleReset">{{ t('settings.resetDefaults') }}</button>
        <button class="btn btn-sm btn-primary" @click="close">{{ t('common.done') }}</button>
      </div>
    </div>
    <!-- 点击背景关闭 -->
    <form method="dialog" class="modal-backdrop">
      <button>close</button>
    </form>
  </dialog>
</template>

<script setup lang="ts">
import { ref, computed } from 'vue'
import { useClientSettings } from '@/composables/useClientSettings'
import { Sun, Moon, Settings } from 'lucide-vue-next'
import { useI18n } from 'vue-i18n'
import { loadLocale, type SupportedLocale } from '@/i18n'

const INPUT_MIN_HEIGHT = 112
const INPUT_MAX_HEIGHT = 400

const { t } = useI18n()
const { settings } = useClientSettings()
const theme = computed(() => settings.value.theme)

function toggleTheme(): void {
  settings.value = { ...settings.value, theme: settings.value.theme === 'light' ? 'dracula' : 'light' }
}

async function switchLocale(lang: SupportedLocale): Promise<void> {
  await loadLocale(lang)
  // 同步更新 reactive settings，让 locale computed 保持一致
  settings.value = { ...settings.value, locale: lang }
}

const dialogRef = ref<HTMLDialogElement | null>(null)

function open(): void {
  dialogRef.value?.showModal()
}

function close(): void {
  dialogRef.value?.close()
}

function onHeightInput(e: Event): void {
  const val = Number((e.target as HTMLInputElement).value)
  settings.value = { ...settings.value, inputHeight: val }
}

function onNotificationToggle(e: Event): void {
  const on = (e.target as HTMLInputElement).checked
  settings.value = { ...settings.value, notificationsOn: on }
  if (on) {
    import('@/composables/useNotification').then(({ requestPermission }) => requestPermission())
  }
}

function handleReset(): void {
  settings.value = { ...settings.value, inputHeight: INPUT_MIN_HEIGHT, theme: 'light', sendShortcut: 'ctrl+enter', notificationsOn: true }
}

defineExpose({ open, close })
</script>
