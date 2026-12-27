<template>
  <div class="flex flex-col h-full overflow-hidden">
    <!-- 标题栏 -->
    <div class="px-6 pt-6 pb-0 shrink-0">
      <div class="flex items-center justify-between mb-2">
        <h1 class="text-xl font-bold">{{ t('skillMarket.title') }}</h1>
        <button class="btn btn-primary btn-sm gap-1" @click="openUploadModal">
          <span class="text-lg leading-none">+</span> {{ t('skillMarket.addBtn') }}
        </button>
      </div>
      <p class="text-sm text-base-content/50 mb-4">
        {{ t('skillMarketExtra.subtitle') }}
      </p>

      <!-- 搜索栏 -->
      <div class="card bg-base-100 shadow mb-4">
        <div class="card-body py-4">
          <div class="flex flex-wrap gap-3 items-end">
            <div class="form-control">
              <label class="label label-text text-xs">{{ t('skillMarketExtra.filterKeyword') }}</label>
              <input
                v-model="filterQ"
                type="text"
                class="input input-bordered input-sm w-52"
                :placeholder="t('skillMarketExtra.filterKeywordPlaceholder')"
                @keyup.enter="onFilter"
              />
            </div>
            <div class="form-control">
              <label class="label label-text text-xs">{{ t('skillMarketExtra.filterStatus') }}</label>
              <select v-model="filterEnabled" class="select select-bordered select-sm w-32">
                <option value="">{{ t('skillMarketExtra.filterAll') }}</option>
                <option value="1">{{ t('skillMarketExtra.filterEnabled') }}</option>
                <option value="0">{{ t('skillMarketExtra.filterDisabled') }}</option>
              </select>
            </div>
            <button class="btn btn-primary btn-sm" @click="onFilter">{{ t('common.search') }}</button>
            <button class="btn btn-ghost btn-sm" @click="resetFilter">{{ t('common.reset') }}</button>
          </div>
        </div>
      </div>
    </div>

    <!-- 可滚动内容区 -->
    <div class="flex-1 overflow-y-auto px-6 pb-6">
      <!-- 加载中 -->
      <div v-if="loading" class="flex justify-center py-16">
        <span class="loading loading-spinner loading-md"></span>
      </div>

      <!-- 空状态 -->
      <div
        v-else-if="skills.length === 0"
        class="text-center py-16 text-base-content/40 border border-dashed border-base-300 rounded-xl"
      >
        {{ t('skillMarketExtra.noData') }}
      </div>

      <!-- 技能卡片列表 -->
      <div v-else class="grid grid-cols-4 gap-4">
        <div
          v-for="skill in skills"
          :key="skill.id"
          class="card bg-base-100 shadow-sm"
          :class="{ 'opacity-50': !skill.enabled }"
        >
          <div class="card-body p-4 flex flex-col gap-3">
            <!-- 标题 + 状态 -->
            <div>
              <div class="flex items-center gap-2 mb-1">
                <span
                  class="text-base font-semibold truncate flex-1 min-w-0"
                  :title="skill.name"
                >{{ skill.name }}</span>
                <span
                  class="badge badge-sm shrink-0"
                  :class="skill.dependencies.length > 0 ? 'badge-info badge-outline' : 'badge-ghost'"
                >
                  {{ t('skillMarketExtra.dependenciesCount', { count: skill.dependencies.length }) }}
                </span>
                <span :class="skill.enabled ? 'text-success' : 'text-base-content/40'" class="text-xs shrink-0">
                  {{ skill.enabled ? t('skillMarketExtra.enabledBadge') : t('skillMarketExtra.disabledBadge') }}
                </span>
              </div>
              <p v-if="skill.description" class="text-xs text-base-content/50 line-clamp-3">{{ skill.description }}</p>
              <p v-else class="text-xs text-base-content/30 italic">{{ t('skillMarketExtra.noDesc') }}</p>
            </div>
            <!-- 操作按钮 -->
            <div class="flex items-center justify-between gap-2 mt-auto">
              <div class="flex items-center gap-1 shrink-0">
                <span
                  class="badge badge-sm"
                  :class="skill.source === 'builtin' ? 'badge-primary' : 'badge-ghost'"
                >{{ skill.source }}</span>
                <span
                  v-if="skill.source_version"
                  class="badge badge-sm badge-outline font-mono"
                  :title="t('skillMarketExtra.versionLabel')"
                >{{ skill.source_version }}</span>
              </div>
              <div class="flex items-center gap-2 justify-end">
                <button
                  class="btn btn-ghost btn-xs"
                  @click="openDetailModal(skill)"
                >{{ t('skillMarketExtra.detailBtn') }}</button>
                <button
                  class="btn btn-xs"
                  :class="skill.enabled ? 'btn-ghost text-error' : 'btn-ghost text-success'"
                  @click="toggleSkill(skill)"
                >{{ skill.enabled ? t('skillMarketExtra.disableBtn') : t('skillMarketExtra.enableBtn') }}</button>
                <button
                  class="btn btn-ghost btn-xs text-error"
                  @click="confirmDelete(skill)"
                >{{ t('skillMarketExtra.deleteBtn') }}</button>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>

    <!-- 技能内容与依赖配置弹层 -->
    <dialog ref="detailDialog" class="modal">
      <div class="modal-box w-[90vw] max-w-[90vw] h-[82vh] flex flex-col overflow-hidden">
        <h3 class="font-bold text-base shrink-0">
          {{ t('skillMarketExtra.detailTitle', { name: detailTarget?.name ?? '' }) }}
        </h3>

        <div v-if="detailLoading" class="flex flex-1 items-center justify-center">
          <span class="loading loading-spinner loading-md"></span>
        </div>
        <div v-else class="flex flex-1 min-h-0 flex-col gap-4 mt-4">
          <div class="form-control shrink-0">
            <div class="flex items-center justify-between gap-2 mb-1">
              <label class="label label-text text-xs py-0">{{ t('skillMarketExtra.dependenciesLabel') }}</label>
              <button
                class="btn btn-outline btn-info btn-xs"
                :class="{ loading: dependencyAnalyzing }"
                :disabled="detailLoading || dependencyAnalyzing || !detailLoaded"
                @click="analyzeDependencies"
              >{{ dependencyAnalyzing ? t('skillMarketExtra.analyzingDependencies') : t('skillMarketExtra.analyzeDependencies') }}</button>
            </div>
            <MultiSelect
              v-model="selectedDependencies"
              :options="dependencyOptions"
              :placeholder="t('skillMarketExtra.dependenciesPlaceholder')"
              :teleport-target="detailDialog ?? 'body'"
            />
            <p class="mt-1 text-xs text-base-content/40">{{ t('skillMarketExtra.dependenciesHint') }}</p>
          </div>

          <div class="flex flex-1 min-h-0 flex-col gap-2">
            <div class="text-xs font-medium text-base-content/70 shrink-0">{{ t('skillMarketExtra.contentLabel') }}</div>
            <LogEditor class="flex-1 min-h-0" :lines="detailLines" word-wrap />
          </div>
          <div v-if="detailError" class="text-xs text-error shrink-0">{{ detailError }}</div>
        </div>

        <div class="modal-action shrink-0">
          <button class="btn btn-ghost btn-sm" @click="closeDetailModal">{{ t('common.cancel') }}</button>
          <button
            class="btn btn-primary btn-sm"
            :class="{ loading: detailSaving }"
            :disabled="detailLoading || detailSaving || !detailLoaded"
            @click="saveDependencies"
          >{{ t('common.save') }}</button>
        </div>
      </div>
      <div class="modal-backdrop" @click="closeDetailModal"></div>
    </dialog>

    <!-- 上传弹层 -->
    <dialog ref="uploadDialog" class="modal">
      <div class="modal-box max-w-lg">
        <h3 class="font-bold text-base mb-4">{{ t('skillMarketExtra.uploadTitle') }}</h3>
        <p class="text-xs text-base-content/50 mb-4">
          {{ t('skillMarketExtra.uploadSubtitle') }}
        </p>

        <div class="form-control mb-4">
          <label class="label cursor-pointer justify-start gap-3 border border-dashed border-base-300 rounded-lg p-6 hover:bg-base-200/50 transition-colors">
            <Package :size="24" class="text-base-content/40" />
            <div class="flex-1">
              <span class="label-text font-medium block">{{ selectedFile ? selectedFile.name : t('skillMarketExtra.selectFile') }}</span>
              <span class="text-xs text-base-content/50">{{ selectedFile ? `${(selectedFile.size / 1024).toFixed(1)} KB` : t('skillMarketExtra.fileSizeHint') }}</span>
            </div>
            <input
              type="file"
              accept=".zip,.tar,.tar.gz,.tgz"
              class="hidden"
              @change="handleFileSelect"
            />
          </label>
        </div>

        <div v-if="uploadError" class="alert alert-error py-2 text-xs mb-4">{{ uploadError }}</div>

        <div class="modal-action">
          <button class="btn btn-ghost btn-sm" @click="closeUploadModal">{{ t('common.cancel') }}</button>
          <button
            class="btn btn-primary btn-sm"
            :class="{ loading: uploading }"
            :disabled="!selectedFile || uploading"
            @click="doUpload"
          >{{ uploading ? t('skillMarketExtra.uploading') : t('skillMarketExtra.uploadBtn') }}</button>
        </div>
      </div>
      <div class="modal-backdrop" @click="closeUploadModal"></div>
    </dialog>

    <!-- 删除确认弹层 -->
    <dialog ref="deleteDialog" class="modal">
      <div class="modal-box max-w-sm">
        <h3 class="font-bold text-base mb-2">{{ t('skillMarketExtra.deleteTitle') }}</h3>
        <p class="text-sm text-base-content/70 mb-4">
          {{ t('skillMarketExtra.deleteConfirm', { name: deleteTarget?.name ?? '' }) }}
        </p>
        <div class="modal-action">
          <button class="btn btn-ghost btn-sm" @click="closeDeleteModal">{{ t('common.cancel') }}</button>
          <button
            class="btn btn-error btn-sm"
            :class="{ loading: deleting }"
            :disabled="deleting"
            @click="doDelete"
          >{{ t('skillMarketExtra.deleteBtn') }}</button>
        </div>
      </div>
      <div class="modal-backdrop" @click="closeDeleteModal"></div>
    </dialog>
  </div>
</template>

<script setup lang="ts">
import { computed, ref, onMounted } from 'vue'
import { useI18n } from 'vue-i18n'
import { adminApi } from '@/composables/api'
import { useApiError } from '@/composables/useApiError'
import { useToast } from '@/composables/useToast'
import LogEditor from '@/components/LogEditor.vue'
import MultiSelect from '@/components/MultiSelect.vue'

/** 技能市场列表项。dependencies 保存直接依赖的技能 ID。 */
interface SkillItem {
  id: string
  name: string
  description: string
  source: 'upload' | 'builtin'
  source_version: string
  dependencies: string[]
  enabled: boolean
  created_at: number
}

/** 技能详情接口返回的正文与依赖配置。 */
interface SkillDetail {
  id: string
  name: string
  description: string
  dependencies: string[]
  content: string
}

const { t } = useI18n()
const { apiErrorMessage } = useApiError()
const toast = useToast()
const loading = ref(true)
const skills = ref<SkillItem[]>([])
const allSkills = ref<SkillItem[]>([])
const filterQ = ref('')
const filterEnabled = ref('')

const detailDialog = ref<HTMLDialogElement>()
const detailTarget = ref<SkillItem | null>(null)
const detailContent = ref('')
const detailLoading = ref(false)
const detailLoaded = ref(false)
const detailSaving = ref(false)
const dependencyAnalyzing = ref(false)
const detailError = ref('')
const selectedDependencies = ref<SkillItem[]>([])
const dependencyOptions = computed(() => allSkills.value.filter(skill => skill.id !== detailTarget.value?.id))
const detailLines = computed(() => detailContent.value.split('\n'))

const uploadDialog = ref<HTMLDialogElement>()
const selectedFile = ref<File | null>(null)
const uploading = ref(false)
const uploadError = ref('')

const deleteDialog = ref<HTMLDialogElement>()
const deleteTarget = ref<SkillItem | null>(null)
const deleting = ref(false)

// ── 加载 ──────────────────────────────────────────────────

async function loadSkills() {
  loading.value = true
  try {
    const params = new URLSearchParams()
    if (filterQ.value.trim()) params.set('q', filterQ.value.trim())
    if (filterEnabled.value !== '') params.set('enabled', filterEnabled.value)
    const qs = params.toString()
    if (qs) {
      const [filteredSkills, completeSkills] = await Promise.all([
        adminApi.get<SkillItem[]>(`/admin/skills?${qs}`),
        adminApi.get<SkillItem[]>('/admin/skills'),
      ])
      skills.value = filteredSkills
      allSkills.value = completeSkills
    } else {
      const completeSkills = await adminApi.get<SkillItem[]>('/admin/skills')
      skills.value = completeSkills
      allSkills.value = completeSkills
    }
  } finally {
    loading.value = false
  }
}

function onFilter() { loadSkills() }
function resetFilter() {
  filterQ.value = ''
  filterEnabled.value = ''
  loadSkills()
}

// ── 技能详情与依赖 ──────────────────────────────────────────

/** 加载技能正文，并打开依赖配置弹层。 */
async function openDetailModal(skill: SkillItem): Promise<void> {
  detailTarget.value = skill
  detailContent.value = ''
  detailError.value = ''
  detailLoading.value = true
  detailLoaded.value = false
  selectedDependencies.value = []
  detailDialog.value?.showModal()
  try {
    const detail = await adminApi.get<SkillDetail>(`/admin/skills/${skill.id}`)
    detailContent.value = detail.content
    selectedDependencies.value = allSkills.value.filter(item => detail.dependencies.includes(item.id))
    detailLoaded.value = true
  } catch (error) {
    detailError.value = apiErrorMessage(error)
  } finally {
    detailLoading.value = false
  }
}

/** 关闭详情弹层并清理上一次加载状态。 */
function closeDetailModal(): void {
  detailDialog.value?.close()
  detailTarget.value = null
  detailContent.value = ''
  selectedDependencies.value = []
  detailError.value = ''
  detailLoaded.value = false
}

/** 保存当前技能选择的直接依赖关系。 */
async function saveDependencies(): Promise<void> {
  if (!detailTarget.value) return
  detailSaving.value = true
  detailError.value = ''
  try {
    const dependencyIds = selectedDependencies.value.map(skill => skill.id)
    await adminApi.put(`/admin/skills/${detailTarget.value.id}/dependencies`, {
      dependencies: dependencyIds,
    })
    detailTarget.value.dependencies = dependencyIds
    const completeTarget = allSkills.value.find(skill => skill.id === detailTarget.value?.id)
    if (completeTarget) completeTarget.dependencies = dependencyIds
    closeDetailModal()
  } catch (error) {
    detailError.value = apiErrorMessage(error)
  } finally {
    detailSaving.value = false
  }
}

/** 手动调用分析 Agent，并用返回结果刷新当前技能的依赖选择。 */
async function analyzeDependencies(): Promise<void> {
  if (!detailTarget.value) return
  const targetId = detailTarget.value.id
  dependencyAnalyzing.value = true
  detailError.value = ''
  try {
    const result = await adminApi.post<{ dependencies: string[] }>(
      `/admin/skills/${targetId}/analyze-dependencies`,
      {},
    )
    const listTarget = skills.value.find(skill => skill.id === targetId)
    if (listTarget) listTarget.dependencies = result.dependencies
    const completeTarget = allSkills.value.find(skill => skill.id === targetId)
    if (completeTarget) completeTarget.dependencies = result.dependencies
    // 仅当用户仍停留在同一个技能弹层时刷新多选框，避免覆盖后来打开的其它技能。
    if (detailTarget.value?.id === targetId) {
      selectedDependencies.value = allSkills.value.filter(skill => result.dependencies.includes(skill.id))
    }
  } catch (error) {
    const message = apiErrorMessage(error)
    toast.error(message)
    if (detailTarget.value?.id === targetId) detailError.value = message
  } finally {
    dependencyAnalyzing.value = false
  }
}

// ── 启用/禁用 ──────────────────────────────────────────────

async function toggleSkill(skill: SkillItem) {
  const next = !skill.enabled
  await adminApi.put(`/admin/skills/${skill.id}/enabled`, { enabled: next })
  skill.enabled = next
}

// ── 上传 ──────────────────────────────────────────────────

function openUploadModal() {
  selectedFile.value = null
  uploadError.value = ''
  uploadDialog.value?.showModal()
}

function closeUploadModal() {
  uploadDialog.value?.close()
  selectedFile.value = null
  uploadError.value = ''
}

function handleFileSelect(e: Event) {
  const input = e.target as HTMLInputElement
  const file = input.files?.[0]
  if (!file) return
  const lowerName = file.name.toLowerCase()
  if (!['.zip', '.tar', '.tar.gz', '.tgz'].some(ext => lowerName.endsWith(ext))) {
    uploadError.value = t('skillMarketExtra.formatError')
    selectedFile.value = null
    input.value = ''
    return
  }
  if (file.size > 10 * 1024 * 1024) {
    uploadError.value = t('skillMarketExtra.sizeError')
    selectedFile.value = null
    input.value = ''
    return
  }
  uploadError.value = ''
  selectedFile.value = file
}

async function doUpload() {
  if (!selectedFile.value) return
  uploading.value = true
  uploadError.value = ''
  try {
    const fd = new FormData()
    fd.append('file', selectedFile.value)
    await adminApi.upload('/admin/skills/upload', fd)
    closeUploadModal()
    await loadSkills()
  } catch (e) {
    uploadError.value = apiErrorMessage(e)
  } finally {
    uploading.value = false
  }
}

// ── 删除 ──────────────────────────────────────────────────

function confirmDelete(skill: SkillItem) {
  deleteTarget.value = skill
  deleteDialog.value?.showModal()
}

function closeDeleteModal() {
  deleteDialog.value?.close()
  deleteTarget.value = null
}

async function doDelete() {
  if (!deleteTarget.value) return
  deleting.value = true
  try {
    await adminApi.delete(`/admin/skills/${deleteTarget.value.id}`)
    closeDeleteModal()
    await loadSkills()
  } catch (e) {
    alert(apiErrorMessage(e))
  } finally {
    deleting.value = false
  }
}

onMounted(loadSkills)
</script>
