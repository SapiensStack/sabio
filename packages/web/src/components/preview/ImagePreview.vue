<template>
  <div class="max-w-full max-h-[80vh] overflow-auto">
    <img
      :src="url"
      :alt="fileName"
      class="max-w-full max-h-[80vh] object-contain rounded shadow"
      @error="emit('error', '图片加载失败，请检查文件是否存在或已有访问权限。')"
    />
  </div>
</template>

<script setup lang="ts">
defineProps<{
  url: string
  fileName: string
}>()

const emit = defineEmits<{
  (e: 'error', message: string): void
}>()
</script>