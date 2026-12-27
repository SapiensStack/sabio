import { Folder, Crown } from 'lucide-vue-next'
<template>
  <div>
    <!-- 节点行 -->
    <div
      class="flex items-center gap-1.5 px-2 py-1.5 rounded cursor-pointer select-none transition-colors text-sm"
      :class="[
        selectedId === node.id ? 'bg-primary text-primary-content' : 'hover:bg-base-200',
        dropTargetId === node.id ? 'ring-2 ring-primary bg-primary/10' : '',
        draggingId === node.id ? 'opacity-40' : '',
      ]"
      draggable="true"
      @click="$emit('select', node.id)"
      @dragstart.stop="onDragStart"
      @dragover.prevent.stop="$emit('drag-over', node.id)"
      @dragleave.stop="$emit('drag-over', dropTargetId === node.id ? '' : (dropTargetId ?? ''))"
      @dragend.stop="$emit('drag-end')"
      @drop.prevent.stop="$emit('drop', node.id)"
    >
      <!-- 展开/收起 -->
      <button
        v-if="node.children.length > 0"
        class="w-4 h-4 flex items-center justify-center shrink-0 opacity-60"
        @click.stop="expanded = !expanded"
      >
        {{ expanded ? '▾' : '▸' }}
      </button>
      <span v-else class="w-4 shrink-0"></span>

      <span class="truncate flex-1">{{ node.name }}</span>

      <!-- 负责人标记 -->
      <span
        v-if="node.leader"
        class="text-xs opacity-50 shrink-0 max-w-[4rem] truncate"
        :title="node.leader.name"
      ><Crown :size="11" class="text-warning" />{{ node.leader.name }}</span>

      <!-- 成员数 -->
      <span class="text-xs opacity-40 shrink-0">{{ node.members.length }}</span>
    </div>

    <!-- 子节点递归 -->
    <div v-if="expanded && node.children.length > 0" class="pl-4">
      <OrgTreeNode
        v-for="child in node.children"
        :key="child.id"
        :node="child"
        :selected-id="selectedId"
        :dragging-id="draggingId"
        :drop-target-id="dropTargetId"
        @select="$emit('select', $event)"
        @drag-start="$emit('drag-start', $event)"
        @drag-over="$emit('drag-over', $event)"
        @drag-end="$emit('drag-end')"
        @drop="$emit('drop', $event)"
      />
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, watch } from 'vue'
import type { DeptNode } from '@/types'

const props = defineProps<{
  node:         DeptNode
  selectedId:   string | null
  draggingId:   string | null
  dropTargetId: string | null
}>()

const emit = defineEmits<{
  (e: 'select',    id: string): void
  (e: 'drag-start', id: string): void
  (e: 'drag-over',  id: string): void
  (e: 'drag-end'): void
  (e: 'drop',      id: string): void
}>()

// 判断 selectedId 是否在本节点的子树中
function isInSubtree(nodes: DeptNode[], id: string | null): boolean {
  if (!id) return false
  for (const n of nodes) {
    if (n.id === id) return true
    if (isInSubtree(n.children, id)) return true
  }
  return false
}

// 初始展开：有子节点或选中项在子树里
const expanded = ref(
  props.node.children.length > 0 || isInSubtree(props.node.children, props.selectedId)
)

// selectedId 变化时，若选中项在自己子树里则自动展开
watch(() => props.selectedId, (id) => {
  if (isInSubtree(props.node.children, id)) {
    expanded.value = true
  }
})

function onDragStart(evt: DragEvent) {
  evt.dataTransfer?.setData('text/plain', props.node.id)
  emit('drag-start', props.node.id)
}
</script>
