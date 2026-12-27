<template>
  <template v-if="feishuEnabled || providers.length">
    <div class="divider text-xs">{{ t('login.or', '或') }}</div>
    <div v-if="error" class="alert alert-error py-2 text-sm">{{ error }}</div>
    <div class="grid grid-cols-1 gap-2">
      <button
        v-if="feishuEnabled"
        type="button"
        class="btn btn-outline w-full"
        :disabled="disabled || busy"
        @click="startFeishuLogin"
      >
        {{ t('login.feishuQR') }}
      </button>
      <button
        v-for="provider in providers"
        :key="provider.id"
        type="button"
        class="btn btn-outline w-full"
        :class="{ loading: loadingProviderId === provider.id }"
        :disabled="disabled || busy"
        @click="startOidcLogin(provider.id, target, redirect)"
      >
        {{ provider.buttonText }}
      </button>
    </div>
    <Teleport to="body">
      <div v-if="showModal" class="modal modal-open" role="dialog" aria-modal="true" aria-labelledby="feishu-title">
        <div class="modal-box relative flex flex-col items-center gap-4">
          <button type="button" class="btn btn-sm btn-circle btn-ghost absolute right-2 top-2" :aria-label="t('common.close')" @click="closeModal">✕</button>
          <h3 id="feishu-title" class="font-bold text-lg">{{ t('login.feishuQR') }}</h3>
          <div id="feishu-qr-container" class="w-[280px] h-[280px]"></div>
        </div>
        <div class="modal-backdrop" @click="closeModal"></div>
      </div>
    </Teleport>
  </template>
</template>

<script setup lang="ts">
import { computed, onMounted, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useFeishuLogin } from '@/composables/useFeishuLogin'
import { useOidcProviders } from '@/composables/useOidc'

const props = defineProps<{ target: 'chat' | 'admin'; redirect: string; disabled: boolean }>()
const emit = defineEmits<{ busy: [value: boolean] }>()
const { t } = useI18n()
const { providers, loadingProviderId, fetchProviders, startOidcLogin } = useOidcProviders()
const { feishuEnabled, showModal, loading, error, fetchFeishuConfig, startFeishuLogin, closeModal } =
  useFeishuLogin({ target: props.target })
const busy = computed(() => loading.value || showModal.value || !!loadingProviderId.value)
watch(busy, value => emit('busy', value))

onMounted(() => {
  void fetchFeishuConfig()
  void fetchProviders()
})
</script>
