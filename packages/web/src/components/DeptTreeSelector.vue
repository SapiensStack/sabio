<template>
  <!-- 只读回显：将已选节点按 path 排列展示 -->
  <div v-if="readonly" class="flex flex-wrap gap-1.5">
    <span
      v-for="p in selectedPaths"
      :key="p.id"
      class="badge badge-sm badge-primary badge-outline text-xs"
    >{{ p.path }}</span>
    <span v-if="selectedPaths.length === 0" class="text-xs opacity-40">未选择</span>
  </div>

  <!-- 交互态：直接展开的树面板,不再套一层下拉触发器 -->
  <div v-else class="w-full">
    <!-- 顶部公司名(不可切换),风格与 AdminOrgTree 一致 -->
    <div
      v-if="companyName"
      class="px-3 py-1.5 border border-base-300 border-b-0 rounded-t-lg text-xs text-base-content/60 bg-base-200/50"
    >
      <Building2 :size="12" class="inline mr-1 opacity-60" />
      {{ companyName }}
    </div>

    <!-- 树面板 -->
    <div
      class="border border-base-300 bg-base-100 max-h-72 overflow-y-auto p-2"
      :class="companyName ? 'rounded-b-lg' : 'rounded-lg'"
    >
      <div v-if="tree.length === 0" class="text-center text-base-content/40 py-4 text-sm">
        无可选部门
      </div>
      <DeptTreeSelectorNode
        v-for="node in tree"
        :key="node.id"
        :node="node"
        :selected="selected"
        @toggle="toggle"
      />
    </div>

    <!-- 已选摘要:仅当有选中项时展示,便于用户确认当前选择 -->
    <div v-if="selectedPaths.length > 0" class="mt-2 flex flex-wrap gap-1">
      <span
        v-for="p in selectedPaths"
        :key="p.id"
        class="badge badge-sm badge-primary gap-1 max-w-full"
      >
        <span class="truncate">{{ p.path }}</span>
        <span
          class="cursor-pointer opacity-70 hover:opacity-100"
          @click.stop="toggle(p.id, false)"
        >×</span>
      </span>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { Building2 } from 'lucide-vue-next'
import DeptTreeSelectorNode from './DeptTreeSelectorNode.vue'

export interface DeptTreeNode {
  id: string
  name: string
  path: string
  children: DeptTreeNode[]
}

const props = defineProps<{
  tree: DeptTreeNode[]
  modelValue: string[]
  readonly?: boolean
  placeholder?: string
  companyName?: string
}>()

const emit = defineEmits<{
  (e: 'update:modelValue', ids: string[]): void
}>()

const selected = computed<string[]>(() => props.modelValue ?? [])

// 扁平索引：id -> path，用于渲染已选徽章的完整路径
const flatIndex = computed<Map<string, string>>(() => {
  const m = new Map<string, string>()
  const walk = (nodes: DeptTreeNode[]) => {
    for (const n of nodes) {
      m.set(n.id, n.path)
      if (n.children.length) walk(n.children)
    }
  }
  walk(props.tree ?? [])
  return m
})

const selectedPaths = computed<{ id: string; path: string }[]>(() =>
  selected.value
    .filter(id => flatIndex.value.has(id))
    .map(id => ({ id, path: flatIndex.value.get(id)! }))
)

function toggle(id: string, checked: boolean) {
  const next = new Set(selected.value)
  if (checked) next.add(id)
  else next.delete(id)
  emit('update:modelValue', Array.from(next))
}
</script>
