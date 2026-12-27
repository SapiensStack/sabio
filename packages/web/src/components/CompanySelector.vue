<template>
  <!-- person 模式：普通下拉 -->
  <select
    v-if="mode === 'person'"
    :value="modelValue"
    class="select select-bordered select-sm w-full"
    :required="required"
    @change="emit('update:modelValue', ($event.target as HTMLSelectElement).value || null)"
  >
    <option v-if="!required" value="">{{ placeholder }}</option>
    <option v-for="c in companies" :key="c.id" :value="c.id">{{ c.name }}</option>
  </select>

  <!-- admin 模式：一体化级联下拉 -->
  <template v-else>
    <div class="relative" ref="cascaderRef">
      <!-- 触发按鈕 -->
      <button
        type="button"
        class="input input-bordered input-sm w-full text-left flex items-center justify-between cursor-pointer"
        @click="cascaderOpen = !cascaderOpen"
      >
        <span :class="selectedLabel ? '' : 'text-base-content/40'">
          {{ selectedLabel || placeholder || t('component.selectCompanyDefault') }}
        </span>
        <svg class="w-3 h-3 ml-1 shrink-0 opacity-50" viewBox="0 0 10 6" fill="none">
          <path d="M1 1l4 4 4-4" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/>
        </svg>
      </button>

      <!-- 下拉面板 -->
      <div
        v-if="cascaderOpen"
        class="absolute z-50 top-full left-0 mt-1 flex bg-base-100 border border-base-300 rounded-lg shadow-lg min-w-[320px] max-h-72 overflow-hidden"
      >
        <!-- 左列：owner -->
        <ul class="w-36 shrink-0 overflow-y-auto border-r border-base-300 py-1">
          <li
            v-for="g in byOwner"
            :key="g.owner_id"
            class="px-3 py-1.5 text-sm cursor-pointer flex items-center justify-between gap-1 hover:bg-base-200"
            :class="{ 'bg-base-200 font-medium': adminOwnerSel === g.owner_id }"
            @click="adminOwnerSel = g.owner_id"
          >
            <span class="truncate">{{ g.owner_name }}</span>
            <svg class="w-3 h-3 shrink-0 opacity-40" viewBox="0 0 6 10" fill="none">
              <path d="M1 1l4 4-4 4" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/>
            </svg>
          </li>
        </ul>
        <!-- 右列：company -->
        <ul class="flex-1 overflow-y-auto py-1">
          <li
            v-if="!adminOwnerSel"
            class="px-3 py-1.5 text-sm text-base-content/40 italic"
          >{{ t('component.selectOwnerFirst') }}</li>
          <template v-else>
            <li
              v-if="!required"
              class="px-3 py-1.5 text-sm cursor-pointer hover:bg-base-200"
              :class="{ 'bg-primary/10 text-primary font-medium': adminCompanySel === null }"
              @click="selectCompany(null)"
            >{{ t('component.noCompany') }}</li>
            <li
              v-for="c in currentOwnerCompanies"
              :key="c.id"
              class="px-3 py-1.5 text-sm cursor-pointer hover:bg-base-200"
              :class="{ 'bg-primary/10 text-primary font-medium': adminCompanySel === c.id }"
              @click="selectCompany(c.id)"
            >{{ c.name }}</li>
          </template>
        </ul>
      </div>
    </div>
  </template>
</template>

<script setup lang="ts">
import { ref, computed, watch, onMounted, onBeforeUnmount } from 'vue'
import { useI18n } from 'vue-i18n'

const { t } = useI18n()
import { viewerAdminApi as adminApi } from '@/composables/api'
import type { Company, CompanyByOwner } from '@/types'

const props = defineProps<{
  modelValue:   string | null
  mode:         'person' | 'admin'
  placeholder?: string
  required?:    boolean
}>()

const emit = defineEmits<{
  (e: 'update:modelValue', val: string | null): void
}>()

// ── person 模式 ────────────────────────────────────────────
const companies = ref<Company[]>([])

// ── admin 模式（级联下拉） ────────────────────────────────
const byOwner         = ref<CompanyByOwner[]>([])
const adminOwnerSel   = ref('')
const adminCompanySel = ref<string | null>(null)
const cascaderOpen    = ref(false)
const cascaderRef     = ref<HTMLElement | null>(null)

const currentOwnerCompanies = computed(() => {
  if (!adminOwnerSel.value) return []
  return byOwner.value.find(g => g.owner_id === adminOwnerSel.value)?.companies ?? []
})

// 触发按钮显示文字
const selectedLabel = computed(() => {
  if (!adminCompanySel.value) return ''
  for (const g of byOwner.value) {
    const c = g.companies.find(c => c.id === adminCompanySel.value)
    if (c) return `${g.owner_name} / ${c.name}`
  }
  return ''
})

function selectCompany(id: string | null) {
  adminCompanySel.value = id
  emit('update:modelValue', id)
  cascaderOpen.value = false
}

function onClickOutside(e: MouseEvent) {
  if (cascaderRef.value && !cascaderRef.value.contains(e.target as Node)) {
    cascaderOpen.value = false
  }
}

// 当外部 modelValue 改变时同步内部状态
watch(() => props.modelValue, (val) => {
  if (props.mode !== 'admin') return
  if (!val) {
    adminOwnerSel.value   = ''
    adminCompanySel.value = null
    return
  }
  for (const g of byOwner.value) {
    const found = g.companies.find(c => c.id === val)
    if (found) {
      adminOwnerSel.value   = g.owner_id
      adminCompanySel.value = val
      break
    }
  }
}, { immediate: true })

async function loadData() {
  if (props.mode === 'person') {
    companies.value = await adminApi.get<Company[]>('/admin/companies')
  } else {
    byOwner.value = await adminApi.get<CompanyByOwner[]>('/admin/companies/all-by-owner')
    if (props.modelValue) {
      for (const g of byOwner.value) {
        const found = g.companies.find(c => c.id === props.modelValue)
        if (found) {
          adminOwnerSel.value   = g.owner_id
          adminCompanySel.value = props.modelValue
          break
        }
      }
    }
  }
}

onMounted(() => {
  loadData()
  document.addEventListener('click', onClickOutside)
})
onBeforeUnmount(() => {
  document.removeEventListener('click', onClickOutside)
})

/** 供父组件调用刷新列表 */
defineExpose({ reload: loadData })
</script>
