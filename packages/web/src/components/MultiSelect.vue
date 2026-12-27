<template>
  <div class="relative w-full" ref="rootRef">
    <!-- 触发器 -->
    <div
      class="input input-bordered input-sm w-full flex items-center gap-1 flex-wrap cursor-pointer h-auto min-h-8 py-1 pr-14"
      :class="{ 'opacity-60 cursor-not-allowed': disabled }"
      @click="!disabled && toggleDropdown()"
    >
      <span v-if="modelValue.length === 0" class="opacity-60 text-sm leading-none select-none">
        {{ placeholder || t('component.selectPlaceholder') }}
      </span>
      <template v-else>
        <span
          v-for="item in modelValue"
          :key="getKey(item)"
          class="badge badge-primary badge-sm gap-1"
        >
          {{ getLabel(item) }}
          <button type="button" class="leading-none" @click.stop="removeItem(getKey(item))"><X :size="10" /></button>
        </span>
      </template>
    </div>

    <!-- 右侧：清除 + 箭头 -->
    <div class="absolute right-2 top-1/2 -translate-y-1/2 flex items-center gap-1 pointer-events-none">
      <button
        v-if="modelValue.length > 0 && !disabled"
        type="button"
        class="pointer-events-auto opacity-40 hover:opacity-80 p-0.5 rounded text-xs"
        @click.stop="$emit('update:modelValue', [])"
      ><X :size="10" /></button>
      <span class="opacity-40 text-xs">{{ open ? '▲' : '▼' }}</span>
    </div>
  </div>

  <!-- 下拉面板默认挂到 body；原生 dialog 场景可改挂到 dialog，确保处于同一 top layer。 -->
  <Teleport :to="teleportTarget">
    <div
      v-if="open"
      ref="dropdownRef"
      class="fixed z-[9999] border border-base-300 rounded-lg bg-base-100 shadow-lg max-h-52 overflow-y-auto"
      :style="dropdownStyle"
    >
      <!-- 搜索框 -->
      <div class="p-2 border-b border-base-300">
        <input
          v-model="search"
          type="text"
          class="input input-bordered input-xs w-full"
          :placeholder="t('component.searchPlaceholder')"
          @click.stop
          ref="searchInput"
        />
      </div>

      <!-- 选项列表 -->
      <div v-if="loading" class="flex justify-center py-4">
        <span class="loading loading-spinner loading-sm"></span>
      </div>
      <div v-else-if="filteredOptions.length === 0" class="py-3 text-center text-sm text-base-content/40">
        {{ t('component.noOptions') }}
      </div>
      <label
        v-for="item in filteredOptions"
        :key="getKey(item)"
        class="flex items-center gap-2 px-3 py-2 hover:bg-base-200 cursor-pointer transition-colors"
        @click.stop
      >
        <input
          type="checkbox"
          class="checkbox checkbox-primary checkbox-sm"
          :checked="isSelected(getKey(item))"
          @change="toggleItem(item)"
        />
        <span class="text-sm">{{ getLabel(item) }}</span>
        <span v-if="subLabelKey" class="text-xs text-base-content/40 ml-auto">
          {{ (item as Record<string, unknown>)[subLabelKey] }}
        </span>
      </label>
    </div>
  </Teleport>
</template>

<script setup lang="ts" generic="T extends Record<string, unknown>">
import { X } from 'lucide-vue-next'
import { ref, computed, onMounted, onUnmounted, nextTick } from 'vue'
import { useI18n } from 'vue-i18n'

const { t } = useI18n()

// 下拉浮层位置（相对 viewport，Teleport 到 body 后使用 fixed 定位）
const dropdownStyle = ref<{ top?: string; bottom?: string; left: string; width: string }>({
  top: '0px', left: '0px', width: '0px',
})

// 下拉面板最大高度（px），与模板中 max-h-52 = 208px 保持一致
const DROPDOWN_MAX_H = 208

function updateDropdownPosition(): void {
  if (!rootRef.value) return
  const rect = rootRef.value.getBoundingClientRect()
  const spaceBelow = window.innerHeight - rect.bottom
  const spaceAbove = rect.top

  if (spaceBelow >= DROPDOWN_MAX_H + 8 || spaceBelow >= spaceAbove) {
    // 下方空间足够，或下方空间比上方多 → 向下展开
    dropdownStyle.value = {
      top:    `${rect.bottom + 4}px`,
      bottom: undefined,
      left:   `${rect.left}px`,
      width:  `${rect.width}px`,
    }
  } else {
    // 下方空间不足且上方更宽裕 → 向上展开
    dropdownStyle.value = {
      top:    undefined,
      bottom: `${window.innerHeight - rect.top + 4}px`,
      left:   `${rect.left}px`,
      width:  `${rect.width}px`,
    }
  }
}

const props = withDefaults(defineProps<{
  modelValue: T[]
  options: T[]
  labelKey?: string
  valueKey?: string
  subLabelKey?: string
  placeholder?: string
  loading?: boolean
  disabled?: boolean
  teleportTarget?: string | HTMLElement
}>(), {
  labelKey: 'name',
  valueKey: 'id',
  // placeholder default handled via t() in template; keep empty string as default so parent can pass t() value
  placeholder: '',
  loading: false,
  disabled: false,
  teleportTarget: 'body',
})

const emit = defineEmits<{
  'update:modelValue': [value: T[]]
}>()

const open        = ref(false)
const search      = ref('')
const rootRef     = ref<HTMLElement | null>(null)
const dropdownRef = ref<HTMLElement | null>(null)
const searchInput = ref<HTMLInputElement | null>(null)

function getKey(item: T): string {
  return String(item[props.valueKey!])
}

function getLabel(item: T): string {
  return String(item[props.labelKey!])
}

const selectedKeys = computed(() => new Set(props.modelValue.map(getKey)))

function isSelected(key: string): boolean {
  return selectedKeys.value.has(key)
}

const filteredOptions = computed(() => {
  const q = search.value.trim().toLowerCase()
  if (!q) return props.options
  return props.options.filter(item =>
    getLabel(item).toLowerCase().includes(q) ||
    getKey(item).toLowerCase().includes(q)
  )
})

function toggleDropdown(): void {
  open.value = !open.value
  if (open.value) {
    search.value = ''
    updateDropdownPosition()
    nextTick(() => searchInput.value?.focus())
  }
}

function toggleItem(item: T): void {
  const key = getKey(item)
  if (isSelected(key)) {
    emit('update:modelValue', props.modelValue.filter(i => getKey(i) !== key))
  } else {
    emit('update:modelValue', [...props.modelValue, item])
  }
}

function removeItem(key: string): void {
  emit('update:modelValue', props.modelValue.filter(i => getKey(i) !== key))
}

function onDocClick(e: MouseEvent): void {
  const target = e.target as Node
  const inRoot     = rootRef.value?.contains(target)
  const inDropdown = dropdownRef.value?.contains(target)
  if (!inRoot && !inDropdown) {
    open.value = false
  }
}

onMounted(() => document.addEventListener('click', onDocClick, true))
onUnmounted(() => document.removeEventListener('click', onDocClick, true))
</script>
