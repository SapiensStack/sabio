<template>
  <div class="p-6">
    <div class="flex items-center justify-between mb-5">
      <h1 class="text-xl font-bold">{{ t('groups.title') }}</h1>
      <button @click="showCreate = true" class="btn btn-primary btn-sm">{{ t('groups.addBtn') }}</button>
    </div>

    <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
      <div v-for="g in groups" :key="g.id" class="card bg-base-100 shadow">
        <div class="card-body py-4">
          <div class="flex items-center justify-between mb-3">
            <div>
              <div class="font-semibold">{{ g.name }}</div>
              <div class="font-mono text-xs text-base-content/40">{{ g.id }}</div>
            </div>
            <button
              @click="confirmDelete(g)"
              class="btn btn-ghost btn-xs text-error"
            >{{ t('groups.deleteBtn') }}</button>
          </div>

          <!-- 群成员 -->
          <div class="mb-2">
            <div class="text-xs font-semibold text-base-content/50 mb-1">{{ t('groups.memberCount', { count: g.members.length }) }}</div>
            <div class="flex flex-wrap gap-1">
              <span
                v-if="g.members.length === 0"
                class="text-xs text-base-content/30 italic"
              >{{ t('groups.noMembers') }}</span>
              <span
                v-for="m in g.members"
                :key="m.id"
                class="badge badge-outline badge-sm gap-1"
              >
                {{ m.name }}
                <button @click="removeMember(g.id, m.id)" class="text-error hover:opacity-80"><X :size="14" /></button>
              </span>
            </div>
          </div>

          <!-- 添加成员 -->
          <div class="flex gap-2 mt-2 items-center">
            <div class="flex-1">
              <MultiSelect
                :model-value="addMemberMap[g.id] ?? []"
                @update:model-value="(v: AdminUserFull[]) => addMemberMap[g.id] = v"
                :options="(nonMembers(g) as Record<string, unknown>[])"
                label-key="name"
                value-key="id"
                sub-label-key="id"
                :placeholder="t('groups.addMemberPlaceholder')"
                :disabled="addingMap[g.id]"
              />
            </div>
            <button
              @click="addMember(g.id)"
              class="btn btn-primary btn-xs shrink-0"
              :disabled="!addMemberMap[g.id]?.length || addingMap[g.id]"
            >
              <span v-if="addingMap[g.id]" class="loading loading-spinner loading-xs"></span>
              添加
            </button>
          </div>
        </div>
      </div>
    </div>

    <!-- 新建群组弹窗 -->
    <div :class="['modal', showCreate && 'modal-open']">
      <div class="modal-box">
        <h3 class="font-bold text-lg mb-4">{{ t('groups.createTitle') }}</h3>
        <form novalidate autocomplete="off" @submit.prevent="handleCreate">
          <div class="form-control mb-3">
            <label class="label label-text">ID</label>
            <input v-model="form.id" type="text" class="input input-bordered input-sm" autocomplete="off" />
          </div>
          <div class="form-control mb-3">
            <label class="label label-text">{{ t('groups.groupName') }}</label>
            <input v-model="form.name" type="text" class="input input-bordered input-sm" :placeholder="t('groups.groupNamePlaceholder')" autocomplete="off" />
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

    <!-- 删除确认弹窗 -->
    <div :class="['modal', deleteTarget && 'modal-open']">
      <div class="modal-box">
        <h3 class="font-bold text-lg mb-2">{{ t('groups.confirmDelete', { name: deleteTarget?.name ?? '' }) }}</h3>
        <div class="modal-action">
          <button @click="deleteTarget = null" class="btn btn-ghost btn-sm">{{ t('common.cancel') }}</button>
          <button @click="handleDelete" class="btn btn-error btn-sm" :disabled="deleting">{{ t('groups.deleteBtn') }}</button>
        </div>
      </div>
      <div class="modal-backdrop" @click="deleteTarget = null"></div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { X } from 'lucide-vue-next'
import { ref, onMounted, reactive, computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { adminApi } from '@/composables/api'
import { useApiError } from '@/composables/useApiError'
import MultiSelect from '@/components/MultiSelect.vue'
import type { GroupWithMembers, GroupMember, AdminUserFull } from '@/types'

interface GroupForm {
  id: string
  name: string
}

const { t } = useI18n()
const { apiErrorMessage } = useApiError()
const groups = ref<GroupWithMembers[]>([])
const allUsers = ref<AdminUserFull[]>([])
/** 每个群组当前选中的“待添加成员”（多选） */
const addMemberMap = reactive<Record<string, AdminUserFull[]>>({})
/** 每个群组添加中状态 */
const addingMap = reactive<Record<string, boolean>>({})
const showCreate = ref<boolean>(false)
const creating = ref<boolean>(false)
const createError = ref<string>('')
const form = ref<GroupForm>({ id: '', name: '' })
const deleteTarget = ref<GroupWithMembers | null>(null)
const deleting = ref<boolean>(false)

async function loadAll(): Promise<void> {
  const [gs, us] = await Promise.all([
    adminApi.get<{ id: string; name: string; created_at: number }[]>('/admin/groups'),
    adminApi.get<AdminUserFull[]>('/admin/users'),
  ])
  allUsers.value = us
  groups.value = await Promise.all(gs.map(async (g) => {
    try {
      const members = await adminApi.get<GroupMember[]>(`/admin/groups/${g.id}/members`)
      return { ...g, members }
    } catch {
      return { ...g, members: [] as GroupMember[] }
    }
  }))
}

/** 过滤出不在群组中的用户 */
function nonMembers(g: GroupWithMembers): AdminUserFull[] {
  const memberIds = new Set((g.members ?? []).map(m => m.id))
  return allUsers.value.filter(u => !memberIds.has(u.id))
}

async function addMember(groupId: string): Promise<void> {
  const selected = addMemberMap[groupId]
  if (!selected?.length) return
  addingMap[groupId] = true
  try {
    for (const u of selected) {
      await adminApi.post(`/admin/groups/${groupId}/members`, { userId: u.id })
    }
    addMemberMap[groupId] = []
    await loadAll()
  } finally {
    addingMap[groupId] = false
  }
}

async function removeMember(groupId: string, userId: string): Promise<void> {
  await adminApi.delete(`/admin/groups/${groupId}/members/${userId}`)
  await loadAll()
}

async function handleCreate(): Promise<void> {
  createError.value = ''
  creating.value = true
  try {
    if (!form.value.id.trim()) {
      createError.value = t('groups.idRequired')
      return
    }
    if (!form.value.name.trim()) {
      createError.value = t('groups.nameRequired')
      return
    }
    await adminApi.post('/admin/groups', { id: form.value.id.trim(), name: form.value.name.trim() })
    showCreate.value = false
    form.value = { id: '', name: '' }
    await loadAll()
  } catch (e) {
    createError.value = apiErrorMessage(e)
  } finally {
    creating.value = false
  }
}

function confirmDelete(g: GroupWithMembers): void {
  deleteTarget.value = g
}

async function handleDelete(): Promise<void> {
  if (!deleteTarget.value) return
  deleting.value = true
  try {
    await adminApi.delete(`/admin/groups/${deleteTarget.value.id}`)
    deleteTarget.value = null
    await loadAll()
  } finally {
    deleting.value = false
  }
}

onMounted(loadAll)
</script>
