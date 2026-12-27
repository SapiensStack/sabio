<template>
  <div class="flex items-center justify-between px-4 py-3 border-t border-base-200 flex-wrap gap-2">
    <!-- 左侧：总数 + pageSize 选择 -->
    <div class="flex items-center gap-3 text-xs text-base-content/50">
      <span>{{ t('component.paginationTotal', { total, page, pages: totalPages }) }}</span>
      <select
        :value="pageSize"
        class="select select-xs select-bordered"
        @change="onPageSizeChange"
      >
        <option v-for="s in pageSizeOptions" :key="s" :value="s">{{ t('component.paginationPageSize', { size: s }) }}</option>
      </select>
    </div>

    <!-- 右侧：分页按钮 -->
    <div class="join">
      <!-- 首页 -->
      <button class="join-item btn btn-xs" :disabled="page <= 1" @click="emit('goto', 1)">«</button>
      <!-- 上一页 -->
      <button class="join-item btn btn-xs" :disabled="page <= 1" @click="emit('goto', page - 1)">‹</button>
      <!-- 页码 -->
      <button
        v-for="p in pageNumbers"
        :key="p"
        class="join-item btn btn-xs"
        :class="{ 'btn-active': p === page }"
        @click="emit('goto', p)"
      >{{ p }}</button>
      <!-- 下一页 -->
      <button class="join-item btn btn-xs" :disabled="page >= totalPages" @click="emit('goto', page + 1)">›</button>
      <!-- 尾页 -->
      <button class="join-item btn btn-xs" :disabled="page >= totalPages" @click="emit('goto', totalPages)">»</button>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

const { t } = useI18n()

const props = defineProps<{
  total:    number
  page:     number
  pageSize: number
  pageSizeOptions?: number[]
}>()

const emit = defineEmits<{
  goto:         [page: number]
  pageSizeChange: [size: number]
}>()

const pageSizeOptions = computed(() => props.pageSizeOptions ?? [20, 50, 100])

const totalPages = computed(() => Math.max(1, Math.ceil(props.total / props.pageSize)))

const pageNumbers = computed(() => {
  const tp    = totalPages.value
  const start = Math.max(1, Math.min(props.page - 2, tp - 4))
  return Array.from({ length: Math.min(5, tp) }, (_, i) => start + i)
})

function onPageSizeChange(e: Event): void {
  const size = parseInt((e.target as HTMLSelectElement).value, 10)
  emit('pageSizeChange', size)
}
</script>
