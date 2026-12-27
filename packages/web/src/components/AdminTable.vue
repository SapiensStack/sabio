<template>
  <div class="admin-table-shell">
    <div class="admin-table-scroll" :style="{ maxHeight }">
      <table :class="tableClass">
        <slot />
      </table>
    </div>
    <slot name="footer" />
  </div>
</template>

<script setup lang="ts">
withDefaults(defineProps<{
  maxHeight?: string
  tableClass?: string
}>(), {
  maxHeight: 'calc(100vh - 260px)',
  tableClass: 'table table-sm',
})
</script>

<style scoped>
.admin-table-shell {
  min-width: 0;
}

.admin-table-scroll {
  width: 100%;
  overflow: auto;
  overscroll-behavior: contain;
}

.admin-table-scroll table {
  width: max-content;
  min-width: 100%;
}

.admin-table-scroll :deep(thead th) {
  position: sticky;
  top: 0;
  z-index: 2;
  background-color: var(--fallback-b1, oklch(var(--b1) / 1)) !important;
  box-shadow: 0 1px 0 var(--fallback-b3, oklch(var(--b3) / 1));
}

/* 操作列横向滚动时固定在表格右侧，避免长列表中失去操作入口。 */
.admin-table-scroll :deep(.admin-table-actions) {
  position: sticky;
  right: 0;
  z-index: 3;
  min-width: 7rem;
  background-color: var(--fallback-b1, oklch(var(--b1) / 1));
  box-shadow: -8px 0 12px -12px hsl(var(--bc) / 0.65);
}

/* 首列横向滚动时固定在表格左侧，保证批量选择始终可用。 */
.admin-table-scroll :deep(.admin-table-select) {
  position: sticky;
  left: 0;
  z-index: 3;
  width: 3rem;
  min-width: 3rem;
  max-width: 3rem;
  background-color: var(--fallback-b1, oklch(var(--b1) / 1));
}

/* 第二列可与选择列一起固定，适用于横向滚动时需要持续识别当前行的场景。 */
.admin-table-scroll :deep(.admin-table-name) {
  position: sticky;
  left: 3rem;
  z-index: 3;
  min-width: 10rem;
  background-color: var(--fallback-b1, oklch(var(--b1) / 1));
  box-shadow: 8px 0 12px -12px hsl(var(--bc) / 0.65);
}

.admin-table-scroll :deep(thead th.admin-table-actions),
.admin-table-scroll :deep(thead th.admin-table-select),
.admin-table-scroll :deep(thead th.admin-table-name) {
  z-index: 4;
}

.admin-table-scroll :deep(tbody tr:hover .admin-table-actions) {
  background-color: var(--fallback-b2, oklch(var(--b2) / 1));
}

/* 更多菜单展开时提升当前操作单元格，确保菜单位于页面其他浮层之上。 */
.admin-table-scroll :deep(.admin-table-actions:has(.admin-table-more[open])) {
  z-index: 9999;
}

.admin-table-scroll :deep(tbody tr:hover .admin-table-select) {
  background-color: var(--fallback-b2, oklch(var(--b2) / 1));
}

.admin-table-scroll :deep(tbody tr:hover .admin-table-name) {
  background-color: var(--fallback-b2, oklch(var(--b2) / 1));
}
</style>
