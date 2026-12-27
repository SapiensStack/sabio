<template>
  <div class="p-6">
    <div class="flex items-center justify-between mb-5">
      <h1 class="text-xl font-bold">{{ t('companies.title') }}</h1>
      <button @click="openCreate" class="btn btn-primary btn-sm">{{ t('companies.addBtn') }}</button>
    </div>

    <!-- 筛选栏 -->
    <div class="flex items-center gap-2 mb-4 flex-wrap">
      <input
        v-model="keyword"
        type="text"
        class="input input-bordered input-sm w-56"
        :placeholder="t('companies.searchPlaceholder')"
        @keyup.enter="search"
      />
      <!-- admin 才能按创建人筛选 -->
      <select
        v-if="isAdmin"
        v-model="filterOwnerId"
        class="select select-bordered select-sm w-48"
      >
        <option value="">{{ t('companies.allOwners') }}</option>
        <option v-for="p in personList" :key="p.id" :value="p.id">{{ p.name }}</option>
      </select>
      <button class="btn btn-primary btn-sm" @click="search">{{ t('common.search') }}</button>
      <button class="btn btn-ghost btn-sm" @click="resetSearch">{{ t('common.reset') }}</button>
    </div>

    <!-- 列表 -->
    <div class="card bg-base-100 shadow">
      <div class="card-body p-0">
        <div v-if="loading" class="flex justify-center py-12">
          <span class="loading loading-spinner loading-md"></span>
        </div>
        <AdminTable v-else max-height="calc(100vh - 250px)">
          <thead>
            <tr>
              <th>{{ t('companies.colId') }}</th>
              <th>{{ t('companies.colName') }}</th>
              <th>{{ t('companies.colOwner') }}</th>
              <th>{{ t('companies.colDefault') }}</th>
              <th>{{ t('companies.colCreatedAt') }}</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="c in companies" :key="c.id" class="hover">
              <td class="font-mono text-xs opacity-60">{{ c.id }}</td>
              <td class="font-medium">{{ c.name }}</td>
              <td class="text-sm">{{ c.owner_name }}</td>
              <td>
                <span v-if="c.is_default" class="badge badge-success badge-sm">{{ t('companies.isDefault') }}</span>
                <span v-else class="text-base-content/30 text-xs">{{ t('common.noData') }}</span>
              </td>
              <td class="text-xs text-base-content/50">{{ formatTime(c.created_at) }}</td>
            </tr>
            <tr v-if="companies.length === 0">
              <td colspan="5" class="text-center text-base-content/40 py-8">{{ t('companies.noData') }}</td>
            </tr>
          </tbody>
        </AdminTable>
      </div>
    </div>

    <!-- 新建公司弹层 -->
    <div :class="['modal', showCreate && 'modal-open']">
      <div class="modal-box w-96">
        <h3 class="font-bold text-lg mb-4">{{ t('companies.createTitle') }}</h3>
        <form novalidate autocomplete="off" @submit.prevent="handleCreate">
          <div class="form-control mb-3">
            <label class="label label-text">{{ t('companies.nameLabel') }} <span class="text-error ml-1">*</span></label>
            <input v-model="form.name" type="text" class="input input-bordered input-sm" :placeholder="t('companies.namePlaceholder')" autocomplete="off" />
          </div>
          <!-- admin 需要选归属 person -->
          <div v-if="isAdmin" class="form-control mb-3">
            <label class="label label-text">{{ t('companies.colOwner') }} <span class="text-error ml-1">*</span></label>
            <select v-model="form.owner_id" class="select select-bordered select-sm">
              <option value="">— {{ t('common.confirm') }} —</option>
              <option v-for="p in personList" :key="p.id" :value="p.id">{{ p.name }}</option>
            </select>
          </div>
          <div v-if="createError" class="alert alert-error py-2 text-sm mb-3">{{ createError }}</div>
          <div class="modal-action">
            <button type="button" @click="showCreate = false" class="btn btn-ghost btn-sm">{{ t('common.cancel') }}</button>
            <button class="btn btn-primary btn-sm" :disabled="creating">{{ t('common.create') }}</button>
          </div>
        </form>
      </div>
      <div class="modal-backdrop" @click="showCreate = false"></div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, onMounted } from 'vue'
import { useI18n } from 'vue-i18n'
import { viewerAdminApi as adminApi } from '@/composables/api'
import { useApiError } from '@/composables/useApiError'
import { useAuthStore } from '@/stores/auth'
import AdminTable from '@/components/AdminTable.vue'
import type { Company } from '@/types'

const { t } = useI18n()
const { apiErrorMessage } = useApiError()
const auth    = useAuthStore()
const isAdmin = computed(() => auth.adminViewerKind === 'admin')

const loading      = ref(false)
const companies    = ref<Company[]>([])
const keyword      = ref('')
const filterOwnerId = ref('')

// 新建
const showCreate  = ref(false)
const creating    = ref(false)
const createError = ref('')
const form        = ref({ name: '', owner_id: '' })

// person 用户列表（admin 筛选用）
const personList = ref<{ id: string; name: string }[]>([])

async function loadCompanies() {
  loading.value = true
  try {
    const params = new URLSearchParams()
    if (keyword.value)       params.set('keyword',   keyword.value)
    if (filterOwnerId.value) params.set('owner_id',  filterOwnerId.value)
    companies.value = await adminApi.get<Company[]>(`/admin/companies?${params.toString()}`)
  } finally {
    loading.value = false
  }
}

async function loadPersonList() {
  if (!isAdmin.value) return
  const res = await adminApi.get<{ list: { id: string; name: string; kind: string }[] }>('/admin/users/paged?pageSize=200')
  personList.value = res.list.filter(u => u.kind === 'person')
}

function search()      { loadCompanies() }
function resetSearch() { keyword.value = ''; filterOwnerId.value = ''; loadCompanies() }

function openCreate() {
  form.value    = { name: '', owner_id: '' }
  createError.value = ''
  showCreate.value  = true
}

async function handleCreate() {
  createError.value = ''
  creating.value    = true
  try {
    if (!form.value.name.trim()) {
      createError.value = t('companies.nameRequired')
      return
    }
    if (isAdmin.value && !form.value.owner_id) {
      createError.value = t('companies.ownerRequired')
      return
    }
    await adminApi.post('/admin/companies', { ...form.value, name: form.value.name.trim() })
    showCreate.value = false
    await loadCompanies()
  } catch (e) {
    createError.value = apiErrorMessage(e)
  } finally {
    creating.value = false
  }
}

function formatTime(ts: number): string {
  return new Date(ts).toLocaleDateString('zh-CN')
}

onMounted(() => {
  loadCompanies()
  loadPersonList()
})
</script>
