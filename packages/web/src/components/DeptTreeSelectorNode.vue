<template>
  <div>
    <!-- 行：视觉对齐 AdminOrgTree 的 OrgTreeNode，加入复选框 -->
    <div
      class="flex items-center gap-1.5 px-2 py-1.5 rounded cursor-pointer select-none transition-colors text-sm hover:bg-base-200"
      @click.stop="handleRowClick"
    >
      <!-- 展开/收起箭头（与 AdminOrgTree 保持一致：▾/▸） -->
      <button
        v-if="node.children.length > 0"
        type="button"
        class="w-4 h-4 flex items-center justify-center shrink-0 opacity-60"
        @click.stop="expanded = !expanded"
      >{{ expanded ? '▾' : '▸' }}</button>
      <span v-else class="w-4 shrink-0"></span>

      <!-- 复选框（父节点用 indeterminate 表示部分选中） -->
      <input
        ref="checkboxRef"
        type="checkbox"
        class="checkbox checkbox-primary checkbox-xs shrink-0"
        :checked="isChecked"
        @click.stop
        @change="onCheckboxChange(($event.target as HTMLInputElement).checked)"
      />

      <span class="truncate flex-1">{{ node.name }}</span>
    </div>

    <!-- 子节点递归（与 AdminOrgTree 一致：pl-4 递进） -->
    <div v-if="expanded && node.children.length > 0" class="pl-4">
      <DeptTreeSelectorNode
        v-for="child in node.children"
        :key="child.id"
        :node="child"
        :selected="selected"
        @toggle="(id, checked) => emit('toggle', id, checked)"
      />
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, watch } from 'vue'
import type { DeptTreeNode } from './DeptTreeSelector.vue'

// 递归组件需要显式命名，模板里才能通过 <DeptTreeSelectorNode> 自引用
defineOptions({ name: 'DeptTreeSelectorNode' })

const props = defineProps<{
  node: DeptTreeNode
  selected: string[]
}>()

const emit = defineEmits<{
  (e: 'toggle', id: string, checked: boolean): void
}>()

// 默认展开有子节点的层，与 AdminOrgTree/OrgTreeNode 的初始展开策略一致
const expanded = ref(props.node.children.length > 0)
const checkboxRef = ref<HTMLInputElement | null>(null)

const selectedSet = computed(() => new Set(props.selected))

// 收集本节点子树所有节点 id（含自身），便于父节点勾选时联动
function collectSubtreeIds(n: DeptTreeNode, acc: string[] = []): string[] {
  acc.push(n.id)
  for (const c of n.children) collectSubtreeIds(c, acc)
  return acc
}

const subtreeIds = computed(() => collectSubtreeIds(props.node))

const isChecked = computed(() => selectedSet.value.has(props.node.id))

const hasDescendantSelected = computed(() => {
  for (const id of subtreeIds.value) {
    if (id === props.node.id) continue
    if (selectedSet.value.has(id)) return true
  }
  return false
})

// 部分选中态：自身未选但有后代选中 → indeterminate
watch(
  [isChecked, hasDescendantSelected],
  ([checked, hasDesc]) => {
    if (checkboxRef.value) {
      checkboxRef.value.indeterminate = !checked && hasDesc
    }
  },
  { immediate: true },
)

function onCheckboxChange(checked: boolean) {
  // 父节点勾选/取消时联动整棵子树；叶子只切换自身
  if (props.node.children.length > 0) {
    for (const id of subtreeIds.value) emit('toggle', id, checked)
  } else {
    emit('toggle', props.node.id, checked)
  }
}

function handleRowClick() {
  onCheckboxChange(!isChecked.value)
}
</script>
