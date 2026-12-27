<template>
  <div v-if="toasts.length" class="toast toast-top toast-end z-[9999]">
    <div
      v-for="item in toasts"
      :key="item.id"
      class="alert text-sm py-2 shadow-lg cursor-pointer max-w-md"
      :class="alertClass(item.type)"
      @click="remove(item.id)"
    >
      <span class="break-words">{{ item.message }}</span>
    </div>
  </div>
</template>

<script setup lang="ts">
import { useToast, type ToastType } from '@/composables/useToast'

const { toasts, remove } = useToast()

function alertClass(type: ToastType): string {
  switch (type) {
    case 'success': return 'alert-success'
    case 'error': return 'alert-error'
    case 'warning': return 'alert-warning'
    default: return 'alert-info'
  }
}
</script>
