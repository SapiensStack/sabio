<template>
  <div class="flex-1 flex items-center justify-center text-base-content/40">
    <div class="text-center">
      <MessageSquare :size="48" class="mx-auto mb-4 opacity-30" />
      <div class="text-lg">{{ t('chat.welcome') }}</div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { MessageSquare } from 'lucide-vue-next'
import { useI18n } from 'vue-i18n'

const { t } = useI18n()
</script>