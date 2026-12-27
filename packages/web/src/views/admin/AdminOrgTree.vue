<template>
  <div class="flex h-full gap-0">

    <!-- ══ 左侧：部门树 ══ -->
    <aside :style="{ width: sidebarWidth + 'px' }" class="shrink-0 flex flex-col border-r border-base-300 bg-base-100 relative min-w-[360px] max-w-[600px]">
      <div class="flex flex-col border-b border-base-300">
        <div class="flex items-center justify-between px-4 py-3">
          <span class="font-semibold text-sm">{{ t('orgTree.title') }}</span>
          <div class="flex items-center gap-1">
            <button v-if="viewerKind === 'admin' || viewerKind === 'person'" class="btn btn-xs btn-primary" :disabled="!canCreateRoot" @click="openCreateRoot">{{ t('orgTree.newRoot') }}</button>
          </div>
        </div>
        <!-- 公司切换 -->
        <div class="px-4 pb-3">
          <CompanySelector
            v-model="currentCompanyId"
            :mode="viewerKind === 'admin' ? 'admin' : 'person'"
            :placeholder="t('orgForm.selectCompanyPlaceholder')"
          />
        </div>
      </div>

      <!-- 树列表 -->
      <div class="flex-1 overflow-y-auto p-2">
        <div v-if="loading" class="flex justify-center py-8">
          <span class="loading loading-spinner loading-sm"></span>
        </div>
        <template v-else>
          <div v-if="tree.length === 0" class="text-center text-base-content/40 py-8 text-sm">
            {{ currentCompanyId ? t('orgTree.noDept') : t('orgTree.selectCompany') }}
          </div>
          <OrgTreeNode
            v-for="node in tree"
            :key="node.id"
            :node="node"
            :selected-id="selectedId"
            :dragging-id="draggingId"
            :drop-target-id="dropTargetId"
            @select="selectDept"
            @drag-start="onDragStart"
            @drag-over="onDragOver"
            @drag-end="onDragEnd"
            @drop="onDrop"
          />
        </template>
      </div>

      <!-- 根区域 drop 区 -->
      <div
        class="h-10 flex items-center justify-center text-xs text-base-content/30 border-t border-base-300 border-dashed transition-colors"
        :class="{ 'bg-primary/10 text-primary border-primary': dropTargetId === '__root__' }"
        @dragover.prevent="onRootDragOver"
        @dragleave="dropTargetId = null"
        @drop.prevent="onDrop('__root__')"
      >
        {{ t('orgTree.dropHere') }}
      </div>

      <!-- 拖拽把手（右边界） -->
      <div
        class="absolute top-0 right-0 w-1 h-full cursor-col-resize hover:bg-primary/40 active:bg-primary/60 transition-colors z-10"
        @mousedown.prevent="startResize"
      />
    </aside>

    <!-- ══ 右侧：部门详情 ══ -->
    <main class="flex-1 overflow-y-auto bg-base-200 p-6">
      <div v-if="!selectedDept" class="flex items-center justify-center h-full text-base-content/30 text-sm">
        {{ t('orgForm.selectDeptHint') }}
      </div>

      <template v-else>
        <!-- 标题 + 改名 + 守则 -->
        <div class="mb-6">
          <div class="flex items-center gap-3">
            <template v-if="renaming">
              <input
                v-model="renameVal"
                class="input input-bordered input-sm w-48"
                @keydown.enter="submitRename"
                @keydown.esc="renaming = false"
                autofocus
              />
              <button class="btn btn-sm btn-primary" @click="submitRename">{{ t('orgForm.renameConfirm') }}</button>
              <button class="btn btn-sm btn-ghost" @click="renaming = false">{{ t('common.cancel') }}</button>
            </template>
            <template v-else>
              <h2 class="text-xl font-bold">{{ selectedDept.name }}</h2>
              <button v-if="canWrite(selectedDept.id)" class="btn btn-xs btn-ghost opacity-50 hover:opacity-100" @click="startRename"><Pencil :size="11" /> {{ t('orgForm.rename') }}</button>
              <button v-if="canWrite(selectedDept.id)" class="btn btn-xs btn-ghost opacity-50 hover:opacity-100" @click="openDeptRules"><ScrollText :size="11" /> {{ t('orgForm.deptRulesBtn') }}</button>
            </template>
          </div>
          <p
            v-if="selectedDept.rules"
            class="text-xs text-base-content/50 mt-2 line-clamp-3 whitespace-pre-line cursor-pointer hover:text-base-content/70"
            :title="selectedDept.rules"
            @click="canWrite(selectedDept.id) && openDeptRules()"
          >{{ t('orgForm.deptRulesLabel') }}：{{ selectedDept.rules }}</p>
        </div>

        <!-- 负责人 -->
        <section class="card bg-base-100 shadow-sm mb-4">
          <div class="card-body py-4 px-5">
            <div class="flex items-center justify-between">
              <span class="text-sm font-semibold opacity-60">{{ t('orgForm.leaderLabel') }}</span>
              <div v-if="canWrite(selectedDept.id)" class="flex items-center gap-2">
                <select
                  class="select select-bordered select-xs"
                  :value="selectedDept.leader?.id ?? ''"
                  @change="setLeader(($event.target as HTMLSelectElement).value || null)"
                >
                  <option value="">{{ t('orgForm.noLeaderOption') }}</option>
                  <option v-for="m in selectedDept.members" :key="m.id" :value="m.id">
                    {{ m.name }}（{{ m.kind }}）
                  </option>
                </select>
              </div>
            </div>
            <div v-if="selectedDept.leader" class="flex items-center gap-2 mt-2">
              <UserAvatar :user="selectedDept.leader" size="sm" />
              <span class="text-sm">{{ selectedDept.leader.name }}</span>
              <span class="badge badge-xs badge-ghost">{{ selectedDept.leader.kind }}</span>
              <span
                v-if="selectedDept.leader_role_desc"
                class="text-xs text-base-content/50 truncate flex-1"
                :title="selectedDept.leader_role_desc"
              >{{ selectedDept.leader_role_desc }}</span>
              <span class="flex-1"></span>
              <button
                v-if="canWrite(selectedDept.id)"
                class="btn btn-xs btn-ghost opacity-50 hover:opacity-100"
                :title="t('orgForm.editRoleTitle')"
                @click="openMemberConfig('leader', selectedDept.leader)"
              ><Pencil :size="11" /> {{ t('orgForm.editRole') }}</button>
            </div>
            <div v-else class="text-sm text-base-content/40 mt-1">{{ t('orgForm.noLeader') }}</div>
          </div>
        </section>

        <!-- 成员列表 -->
        <section class="card bg-base-100 shadow-sm mb-4">
          <div class="card-body py-4 px-5">
            <div class="flex items-center justify-between mb-3">
              <span class="text-sm font-semibold opacity-60">{{ t('orgForm.memberCount', { count: selectedDept.members.length }) }}</span>
              <button v-if="canWrite(selectedDept.id)" class="btn btn-xs btn-primary" @click="openAddMember">{{ t('orgTree.addMember') }}</button>
            </div>
            <div v-if="selectedDept.members.length === 0" class="text-sm text-base-content/40">{{ t('orgForm.noMembers') }}</div>
            <ul v-else class="space-y-2">
              <li
                v-for="m in displayedMembers"
                :key="m.id"
                class="flex items-center gap-2"
              >
                <UserAvatar :user="m" size="sm" />
                <span class="text-sm">{{ m.name }}</span>
                <span class="badge badge-xs badge-ghost">{{ m.kind }}</span>
                <span
                  v-if="m.kind === 'agent' && agentTemplateNameMap.get(m.id)"
                  class="badge badge-xs badge-outline whitespace-nowrap"
                >{{ t('orgForm.agentTemplate', { name: agentTemplateNameMap.get(m.id) }) }}</span>
                <span
                  v-if="m.role_desc"
                  class="text-xs text-base-content/50 truncate flex-1"
                  :title="m.role_desc"
                >{{ m.role_desc }}</span>
                <span class="flex-1"></span>
                <button
                  v-if="canWrite(selectedDept.id)"
                  class="btn btn-xs btn-ghost opacity-50 hover:opacity-100"
                  :title="t('orgForm.editRoleTitle')"
                  @click="openMemberConfig('member', m)"
                ><Pencil :size="11" /> {{ t('orgForm.editRole') }}</button>
                <button
                  v-if="canWrite(selectedDept.id)"
                  class="btn btn-xs btn-ghost text-error"
                  :title="t('orgForm.removeMember')"
                  @click="removeMember(m.id)"
                >{{ t('orgForm.removeMember') }}</button>
              </li>
            </ul>
          </div>
        </section>

        <!-- 子部门 -->
        <section class="card bg-base-100 shadow-sm mb-4">
          <div class="card-body py-4 px-5">
            <div class="flex items-center justify-between mb-3">
              <span class="text-sm font-semibold opacity-60">{{ t('orgForm.childDeptCount', { count: selectedDept.children.length }) }}</span>
              <button v-if="canWrite(selectedDept.id)" class="btn btn-xs btn-primary" @click="openCreateSub">{{ t('orgTree.createDept') }}</button>
            </div>
            <div v-if="selectedDept.children.length === 0" class="text-sm text-base-content/40">{{ t('orgForm.noChildDepts') }}</div>
            <ul v-else class="space-y-1">
              <li
                v-for="c in selectedDept.children"
                :key="c.id"
                class="flex items-center gap-2 py-1 px-2 rounded hover:bg-base-200 cursor-pointer"
                @click="selectDept(c.id)"
              >
                <Folder :size="14" class="text-base-content/40 shrink-0" />
                <span class="text-sm flex-1">{{ c.name }}</span>
                <span class="text-xs text-base-content/40">{{ t('orgForm.personCount', { count: c.members.length }) }}</span>
              </li>
            </ul>
          </div>
        </section>

        <!-- 危险区 -->
        <div v-if="canWrite(selectedDept.id)" class="flex justify-end">
          <button
            class="btn btn-sm btn-error btn-outline"
            :disabled="selectedDept.children.length > 0 || selectedDept.members.length > 0"
            :title="(selectedDept.children.length > 0 || selectedDept.members.length > 0) ? t('orgForm.deleteDeptTitle') : ''"
            @click="deleteDept"
          >{{ t('orgTree.deleteDept') }}</button>
        </div>
      </template>
    </main>

    <!-- ══ 新建部门弹层 ══ -->
    <dialog ref="createDialog" class="modal">
      <div class="modal-box w-80">
        <h3 class="font-bold text-base mb-4">
          {{ createParentId ? t('orgTree.createDept') : t('orgTree.createRoot') }}
          <span v-if="createParentName" class="text-sm font-normal opacity-60">{{ t('orgForm.createUnder', { name: createParentName }) }}</span>
        </h3>
        <input
          v-model="createName"
          class="input input-bordered w-full"
          :placeholder="t('orgForm.renamePlaceholder')"
          autocomplete="off"
          @keydown.enter="submitCreate"
        />
        <div class="modal-action mt-4">
          <button class="btn btn-ghost btn-sm" @click="closeCreateDialog">{{ t('common.cancel') }}</button>
          <button class="btn btn-primary btn-sm" :disabled="!createName.trim()" @click="submitCreate">{{ t('common.create') }}</button>
        </div>
      </div>
      <form method="dialog" class="modal-backdrop"><button>close</button></form>
    </dialog>

    <!-- ══ 添加成员弹层 ══ -->
    <dialog ref="memberDialog" class="modal">
      <div class="modal-box w-96">
        <h3 class="font-bold text-base mb-4">{{ t('orgTree.addMember') }}</h3>
        <input v-model="memberSearch" class="input input-bordered input-sm w-full mb-3" :placeholder="t('orgForm.memberSearchPlaceholder')" />
        <div class="max-h-72 overflow-y-auto space-y-3">
          <!-- 当前公司成员 -->
          <template v-if="filteredCompanyUsers.length > 0">
            <p class="text-xs text-base-content/40 px-1 font-semibold">{{ t('orgForm.companyMembersLabel') }}</p>
            <ul class="space-y-1">
              <li
                v-for="u in filteredCompanyUsers"
                :key="u.id"
                class="flex items-center gap-2 py-1.5 px-2 rounded cursor-pointer hover:bg-base-200"
                :class="{ 'opacity-40 pointer-events-none': isMember(u.id) }"
                @click="addMember(u.id)"
              >
                <UserAvatar :user="(u as any)" size="sm" />
                <span class="text-sm flex-1">{{ u.name }}</span>
                <span class="badge badge-xs badge-ghost">{{ u.kind }}</span>
                <span v-if="isMember(u.id)" class="text-xs text-base-content/40">{{ t('orgForm.alreadyInDept') }}</span>
              </li>
            </ul>
          </template>
          <!-- 全局成员 -->
          <template v-if="filteredGlobalUsers.length > 0">
            <p class="text-xs text-base-content/40 px-1 font-semibold">全局成员</p>
            <ul class="space-y-1">
              <li
                v-for="u in filteredGlobalUsers"
                :key="u.id"
                class="flex items-center gap-2 py-1.5 px-2 rounded cursor-pointer hover:bg-base-200"
                :class="{ 'opacity-40 pointer-events-none': isMember(u.id) }"
                @click="addMember(u.id)"
              >
                <UserAvatar :user="(u as any)" size="sm" />
                <span class="text-sm flex-1">{{ u.name }}</span>
                <span class="badge badge-xs badge-ghost">{{ u.kind }}</span>
                <span v-if="isMember(u.id)" class="text-xs text-base-content/40">{{ t('orgForm.alreadyInDept') }}</span>
              </li>
            </ul>
          </template>
          <p v-if="filteredCompanyUsers.length === 0 && filteredGlobalUsers.length === 0" class="text-sm text-base-content/40 text-center py-4">{{ t('orgForm.noAvailableMembers') }}</p>
        </div>
        <div class="modal-action">
          <button class="btn btn-ghost btn-sm" @click="(memberDialog as HTMLDialogElement).close()">{{ t('orgForm.closeBtn') }}</button>
        </div>
      </div>
      <form method="dialog" class="modal-backdrop"><button>close</button></form>
    </dialog>

    <!-- ══ 成员配置弹层（职能描述） ══ -->
    <div v-if="memberConfigOpen" class="modal modal-open">
      <div class="modal-box w-11/12 max-w-2xl flex flex-col p-0 overflow-hidden">

        <!-- 头部 -->
        <div class="flex items-center justify-between px-6 py-4 border-b border-base-300 shrink-0">
          <div>
            <h3 class="font-bold text-base">{{ t('orgForm.memberConfigTitle', { name: memberConfigUser?.name ?? '' }) }}</h3>
            <p class="text-xs text-base-content/40 mt-0.5">{{ t('orgForm.memberConfigSubtitle') }}</p>
          </div>
          <button class="btn btn-ghost btn-sm btn-square" @click="closeMemberConfig"><X :size="14" /></button>
        </div>

        <!-- 内容区 -->
        <div class="flex-1 overflow-hidden px-6 py-4 flex flex-col">
          <p class="text-xs text-base-content/40 mb-2">{{ t('orgForm.roleDescHint') }}</p>
          <textarea
            v-model="memberConfigRoleDesc"
            class="textarea textarea-bordered w-full flex-1 resize-none text-sm"
            :placeholder="t('orgForm.roleDescPlaceholder')"
            autocomplete="off"
          ></textarea>
        </div>

        <!-- 底部操作 -->
        <div class="shrink-0 flex items-center justify-between px-6 py-3 border-t border-base-300 bg-base-100">
          <div class="flex items-center gap-2">
            <button
              v-if="memberConfigRoleDesc"
              class="btn btn-xs btn-ghost text-error btn-outline"
              @click="memberConfigRoleDesc = ''"
            ><X :size="14" /> {{ t('orgForm.clearDesc') }}</button>
            <span v-if="memberConfigSavedTip" class="text-sm text-success"><Check :size="13" class="text-success" /> {{ t('orgForm.savedTip') }}</span>
          </div>
          <div class="flex gap-2">
            <button class="btn btn-ghost btn-sm" @click="closeMemberConfig">{{ t('common.cancel') }}</button>
            <button
              class="btn btn-primary btn-sm"
              :class="{ loading: memberConfigSaving }"
              :disabled="memberConfigSaving"
              @click="submitMemberConfig"
            >{{ t('common.save') }}</button>
          </div>
        </div>

      </div>
      <div class="modal-backdrop" @click="closeMemberConfig"></div>
    </div>

    <!-- ══ 部门守则编辑弹层 ══ -->
    <div v-if="deptRulesOpen" class="modal modal-open">
      <div class="modal-box w-11/12 max-w-3xl h-[70vh] flex flex-col p-0 overflow-hidden">
        <div class="flex items-center justify-between px-6 py-4 border-b border-base-300 shrink-0">
          <div>
            <h3 class="font-bold text-base">{{ t('orgForm.deptRulesTitle', { name: selectedDept?.name ?? '' }) }}</h3>
            <p class="text-xs text-base-content/40 mt-0.5">{{ t('orgForm.deptRulesHint') }}</p>
          </div>
          <button class="btn btn-ghost btn-sm btn-square" @click="deptRulesOpen = false"><X :size="14" /></button>
        </div>
        <div class="flex-1 overflow-hidden px-6 py-4 flex flex-col">
          <MarkdownEditor
            ref="markdownDeptRulesRef"
            v-model="deptRulesVal"
            :height="440"
            :placeholder="t('orgForm.deptRulesPlaceholder')"
          />
        </div>
        <div class="shrink-0 flex items-center justify-between px-6 py-3 border-t border-base-300 bg-base-100">
          <div class="flex items-center gap-2">
            <button
              v-if="deptRulesVal.trim()"
              class="btn btn-xs btn-ghost text-error btn-outline"
              @click="deptRulesVal = ''; markdownDeptRulesRef?.forceSet('')"
            ><X :size="14" /> {{ t('orgForm.clearRules') }}</button>
            <span v-if="deptRulesSavedTip" class="text-sm text-success"><Check :size="13" class="text-success" /> {{ t('orgForm.savedTip') }}</span>
          </div>
          <div class="flex gap-2">
            <button class="btn btn-ghost btn-sm" @click="deptRulesOpen = false">{{ t('common.cancel') }}</button>
            <button
              class="btn btn-primary btn-sm"
              :class="{ loading: deptRulesSaving }"
              :disabled="deptRulesSaving"
              @click="saveDeptRules"
            >{{ t('common.save') }}</button>
          </div>
        </div>
      </div>
      <div class="modal-backdrop" @click="deptRulesOpen = false"></div>
    </div>

  </div>
</template>

<script setup lang="ts">
import { Pencil, X, Check, Folder, ScrollText } from 'lucide-vue-next'
import { ref, computed, watch, onMounted } from 'vue'
import { useI18n } from 'vue-i18n'
import { useAdminSettings } from '@/composables/useAdminSettings'
import { viewerAdminApi } from '@/composables/api'
import { useAuthStore } from '@/stores/auth'
import type { DeptNode, OrgMember, AdminUserFull, Company } from '@/types'

const { t } = useI18n()
const auth = useAuthStore()
const viewerKind = computed(() => auth.adminViewerKind)

const adminApi = viewerAdminApi
import OrgTreeNode from './OrgTreeNode.vue'
import UserAvatar from './OrgUserAvatar.vue'
import MarkdownEditor from '@/components/MarkdownEditor.vue'
import CompanySelector from '@/components/CompanySelector.vue'

const markdownDeptRulesRef = ref<InstanceType<typeof MarkdownEditor>>()
// ── 状态 ──────────────────────────────────────────────────

const loading      = ref(true)
const tree         = ref<DeptNode[]>([])
// ── 左侧宽度拖拽调整 ───────────────────────────────────────
const { settings: adminSettings } = useAdminSettings()
const sidebarWidth = computed({
  get: () => adminSettings.value.orgSidebarWidth,
  set: (val: number) => { adminSettings.value.orgSidebarWidth = val },
})

function startResize(e: MouseEvent): void {
  const startX     = e.clientX
  const startWidth = sidebarWidth.value

  function onMove(ev: MouseEvent) {
    sidebarWidth.value = Math.min(600, Math.max(360, startWidth + ev.clientX - startX))
  }

  function onUp() {
    document.removeEventListener('mousemove', onMove)
    document.removeEventListener('mouseup',   onUp)
    document.body.style.cursor     = ''
    document.body.style.userSelect = ''
  }

  document.body.style.cursor     = 'col-resize'
  document.body.style.userSelect = 'none'
  document.addEventListener('mousemove', onMove)
  document.addEventListener('mouseup',   onUp)
}
const allUsers       = ref<AdminUserFull[]>([])
/** Agent ID 到已绑定模版名称的映射，供部门成员列表展示。 */
const agentTemplateNameMap = computed(() => new Map(
  allUsers.value
    .filter(user => user.kind === 'agent' && user.template)
    .map(user => [user.id, user.template!.name]),
))
const companies      = ref<Company[]>([])
const selectedId     = ref<string | null>(null)
const currentCompanyId = ref<string | null>(null)
const subordinateDeptIds = ref<Set<string>>(new Set())
const draggingId   = ref<string | null>(null)
const dropTargetId = ref<string | null>(null)

// 新建部门
const createDialog     = ref<HTMLDialogElement>()
const createName       = ref('')
const createParentId   = ref<string | null>(null)
const createParentName = ref('')

// 改名
const renaming  = ref(false)
const renameVal = ref('')

// 添加成员
const memberDialog = ref<HTMLDialogElement>()
const memberSearch = ref('')

// 成员配置弹层
const memberConfigOpen     = ref(false)
const memberConfigTarget   = ref<'leader' | 'member'>('member')
const memberConfigUser     = ref<OrgMember | null>(null)
const memberConfigRoleDesc = ref('')
const memberConfigSaving   = ref(false)
const memberConfigSavedTip = ref(false)

// 部门守则
const deptRulesOpen      = ref(false)
const deptRulesVal       = ref('')
const deptRulesSaving    = ref(false)
const deptRulesSavedTip  = ref(false)

// ── 计算 ──────────────────────────────────────────────────

const selectedDept = computed<DeptNode | null>(() => {
  if (!selectedId.value) return null
  return findNode(tree.value, selectedId.value)
})

const displayedMembers = computed(() => {
  const dept = selectedDept.value
  if (!dept) return []
  return dept.members.filter(m => m.id !== dept.leader?.id)
})

// 过滤基础（搜索词 + 非系统 + 非负责人）
const baseFilteredUsers = computed(() => {
  const q        = memberSearch.value.toLowerCase()
  const leaderId = selectedDept.value?.leader?.id
  return allUsers.value.filter(u =>
    u.kind !== 'system' &&
    u.id !== leaderId &&
    (u.name.toLowerCase().includes(q) || u.id.toLowerCase().includes(q))
  )
})

// 当前公司成员（company_id 匹配当前所选公司）
const filteredCompanyUsers = computed(() => {
  if (!currentCompanyId.value) return []
  return baseFilteredUsers.value.filter(u => (u as AdminUserFull).company_id === currentCompanyId.value)
})

// 全局成员（company_id 为 null）
const filteredGlobalUsers = computed(() => {
  return baseFilteredUsers.value.filter(u => !(u as AdminUserFull).company_id)
})

const canCreateRoot = computed(() => {
  if (!currentCompanyId.value) return false
  if (viewerKind.value === 'admin') return true
  return ownsCurrentCompany.value
})

const currentCompany = computed(() => {
  if (!currentCompanyId.value) return null
  return companies.value.find(c => c.id === currentCompanyId.value) ?? null
})

const ownsCurrentCompany = computed(() => {
  if (viewerKind.value === 'admin') return true
  const viewerId = auth.adminUser?.id ?? ''
  return !!viewerId && currentCompany.value?.owner_id === viewerId
})

// ── 工具 ──────────────────────────────────────────────────

function findNode(nodes: DeptNode[], id: string): DeptNode | null {
  for (const n of nodes) {
    if (n.id === id) return n
    const found = findNode(n.children, id)
    if (found) return found
  }
  return null
}

function isMember(userId: string): boolean {
  return selectedDept.value?.members.some(m => m.id === userId) ?? false
}

// ── 数据加载 ──────────────────────────────────────────────

async function loadTree() {
  // admin 未选公司时不加载，直接置空
  if (!currentCompanyId.value) {
    tree.value = []
    subordinateDeptIds.value = new Set()
    loading.value = false
    return
  }
  loading.value = true
  try {
    const qs = `?company_id=${encodeURIComponent(currentCompanyId.value)}`
    tree.value = await adminApi.get<DeptNode[]>(`/admin/org/tree${qs}`)
    refreshSubordinateDeptIds()
  } finally {
    loading.value = false
  }
}

watch(currentCompanyId, () => {
  selectedId.value = null
  loadTree()
})

async function loadUsers() {
  allUsers.value = await adminApi.get<AdminUserFull[]>('/admin/users')
}

async function loadCompanies() {
  if (viewerKind.value !== 'person') {
    companies.value = []
    return
  }
  companies.value = await adminApi.get<Company[]>('/admin/companies')
}

function refreshSubordinateDeptIds() {
  if (viewerKind.value !== 'person') {
    subordinateDeptIds.value = new Set()
    return
  }
  const userId = auth.adminUser?.id ?? ''
  if (!userId) {
    subordinateDeptIds.value = new Set()
    return
  }

  function collect(nodes: DeptNode[], ids: Set<string>) {
    for (const node of nodes) {
      if (node.leader?.id === userId) {
        addSubtree(node, ids)
      } else {
        collect(node.children, ids)
      }
    }
  }

  function addSubtree(node: DeptNode, ids: Set<string>) {
    ids.add(node.id)
    for (const child of node.children) addSubtree(child, ids)
  }

  const ids = new Set<string>()
  collect(tree.value, ids)
  subordinateDeptIds.value = ids
}

/** 当前 viewer 是否可编辑指定部门 */
function canWrite(deptId: string): boolean {
  if (viewerKind.value === 'admin') return true
  return !!deptId && (ownsCurrentCompany.value || subordinateDeptIds.value.has(deptId))
}

onMounted(async () => {
  // person 默认选中自己的默认公司；admin 不预选，等用户手动选
  if (viewerKind.value === 'person') {
    await loadCompanies()
    currentCompanyId.value = auth.adminUser?.default_company_id ?? null
  }
  await loadTree()
  loadUsers()
})

// ── 选中 ──────────────────────────────────────────────────

function selectDept(id: string) {
  selectedId.value = id
  renaming.value   = false
}

watch(selectedDept, (dept) => {
  deptRulesVal.value = dept?.rules ?? ''
  deptRulesSavedTip.value = false
})

function openDeptRules() {
  deptRulesVal.value = selectedDept.value?.rules ?? ''
  deptRulesSavedTip.value = false
  deptRulesOpen.value = true
}

async function saveDeptRules() {
  if (!selectedId.value) return
  deptRulesSaving.value = true
  try {
    const rules = deptRulesVal.value.trim() || null
    await adminApi.patch(`/admin/org/departments/${selectedId.value}`, { rules })
    await loadTree()
    deptRulesSavedTip.value = true
    setTimeout(() => { deptRulesSavedTip.value = false; deptRulesOpen.value = false }, 800)
  } finally {
    deptRulesSaving.value = false
  }
}

// ── 新建部门 ──────────────────────────────────────────────

function openCreateRoot() {
  if (!canCreateRoot.value) return
  createParentId.value   = null
  createParentName.value = ''
  createName.value       = ''
  createDialog.value?.showModal()
}

function openCreateSub() {
  if (!selectedDept.value) return
  if (!canWrite(selectedDept.value.id)) return
  createParentId.value   = selectedDept.value.id
  createParentName.value = selectedDept.value.name
  createName.value       = ''
  createDialog.value?.showModal()
}

function closeCreateDialog() {
  createDialog.value?.close()
}

async function submitCreate() {
  if (!createName.value.trim()) return
  if (createParentId.value) {
    if (!canWrite(createParentId.value)) return
  } else if (!canCreateRoot.value) {
    return
  }
  const newDept = await adminApi.post<{ id: string }>('/admin/org/departments', {
    name:       createName.value.trim(),
    parent_id:  createParentId.value,
    company_id: currentCompanyId.value,
  })
  closeCreateDialog()
  await loadTree()
  if (newDept?.id) selectDept(newDept.id)
}

// ── 改名 ──────────────────────────────────────────────────

function startRename() {
  if (!selectedDept.value) return
  if (!canWrite(selectedDept.value.id)) return
  renameVal.value = selectedDept.value.name
  renaming.value  = true
}

async function submitRename() {
  if (!selectedId.value || !renameVal.value.trim()) return
  await adminApi.patch(`/admin/org/departments/${selectedId.value}`, { name: renameVal.value.trim() })
  renaming.value = false
  await loadTree()
}

// ── 负责人 ────────────────────────────────────────────────

async function setLeader(leaderId: string | null) {
  if (!selectedId.value) return
  if (!canWrite(selectedId.value)) return
  await adminApi.patch(`/admin/org/departments/${selectedId.value}/leader`, { leader_id: leaderId })
  await loadTree()
}

// ── 成员 ──────────────────────────────────────────────────

async function addMember(userId: string) {
  if (!selectedId.value) return
  if (!canWrite(selectedId.value)) return
  await adminApi.post(`/admin/org/departments/${selectedId.value}/members`, { user_id: userId })
  await loadTree()
}

async function removeMember(userId: string) {
  if (!selectedId.value) return
  if (!canWrite(selectedId.value)) return
  await adminApi.delete(`/admin/org/departments/${selectedId.value}/members/${userId}`)
  await loadTree()
}

function openAddMember() {
  if (!selectedId.value || !canWrite(selectedId.value)) return
  memberSearch.value = ''
  memberDialog.value?.showModal()
}

// ── 成员配置弹层（职能描述 + 工作守则） ──────────────────

function closeMemberConfig() {
  memberConfigOpen.value = false
  memberConfigSavedTip.value = false
}

function openMemberConfig(target: 'leader' | 'member', m: OrgMember) {
  memberConfigTarget.value   = target
  memberConfigUser.value     = m
  memberConfigSavedTip.value = false
  // 职能描述：leader 从 selectedDept.leader_role_desc，member 从 m.role_desc
  if (target === 'leader') {
    memberConfigRoleDesc.value = selectedDept.value?.leader_role_desc ?? ''
  } else {
    memberConfigRoleDesc.value = m.role_desc ?? ''
  }
  memberConfigOpen.value = true
}

async function submitMemberConfig() {
  if (!selectedId.value || !memberConfigUser.value) return
  if (!canWrite(selectedId.value)) return
  memberConfigSaving.value = true
  try {
    const userId = memberConfigUser.value.id
    const roleDesc = memberConfigRoleDesc.value.trim() || null
    if (memberConfigTarget.value === 'leader') {
      await adminApi.patch(`/admin/org/departments/${selectedId.value}/leader/role`, { role_desc: roleDesc })
    } else {
      await adminApi.patch(`/admin/org/departments/${selectedId.value}/members/${userId}/role`, { role_desc: roleDesc })
    }

    await loadTree()
    await loadUsers()
    closeMemberConfig()
  } finally {
    memberConfigSaving.value = false
  }
}

// ── 删除部门 ──────────────────────────────────────────────

async function deleteDept() {
  if (!selectedId.value) return
  if (!canWrite(selectedId.value)) return
  if (!confirm(t('orgTree.confirmDelete', { name: selectedDept.value?.name ?? '' }))) return
  await adminApi.delete(`/admin/org/departments/${selectedId.value}`)
  selectedId.value = null
  await loadTree()
}

// ── 拖拽 ──────────────────────────────────────────────────

function onDragStart(id: string) {
  if (!canWrite(id)) return
  draggingId.value   = id
  dropTargetId.value = null
}

function onDragOver(id: string) {
  if (!draggingId.value || !canWrite(draggingId.value) || !canWrite(id)) return
  if (id === draggingId.value) return
  dropTargetId.value = id
}

function onRootDragOver() {
  if (!draggingId.value || !canWrite(draggingId.value)) return
  dropTargetId.value = '__root__'
}

function onDragEnd() {
  draggingId.value   = null
  dropTargetId.value = null
}

async function onDrop(targetId: string) {
  const srcId = draggingId.value
  draggingId.value   = null
  dropTargetId.value = null

  if (!srcId || srcId === targetId) return

  const newParentId = targetId === '__root__' ? null : targetId
  if (!canWrite(srcId)) return
  if (newParentId && !canWrite(newParentId)) return

  try {
    await adminApi.patch(`/admin/org/departments/${srcId}`, { parent_id: newParentId })
    await loadTree()
  } catch (e: unknown) {
    const msg = (e instanceof Error) ? e.message : String(e)
    alert(t('orgForm.moveFailed', { msg }))
  }
}
</script>
