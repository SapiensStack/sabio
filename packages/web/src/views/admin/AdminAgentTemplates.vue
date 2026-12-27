<template>
  <div class="p-6">
    <div class="flex items-center justify-between mb-5">
      <h1 class="text-xl font-bold">{{ t('agentTemplates.title') }}</h1>
      <button @click="openCreate" class="btn btn-primary btn-sm">{{ t('agentTemplates.addBtn') }}</button>
    </div>

    <!-- 加载中 -->
    <div v-if="loading" class="flex justify-center py-16">
      <span class="loading loading-spinner loading-md"></span>
    </div>

    <!-- 空状态 -->
    <div v-else-if="templates.length === 0" class="text-center py-16 text-base-content/40">
      <Bot :size="40" class="mx-auto mb-3 opacity-30" />
      <p class="text-sm">{{ t('agentTemplates.noData') }}</p>
    </div>

    <!-- 模版列表 -->
    <div v-else class="grid grid-cols-1 gap-4 lg:grid-cols-2 xl:grid-cols-3">
      <div
        v-for="tpl in templates"
        :key="tpl.id"
        class="card bg-base-100 shadow hover:shadow-md transition-shadow"
      >
        <div class="card-body p-5">
          <div class="flex items-start justify-between gap-2">
            <div class="flex-1 min-w-0">
              <div class="flex items-center gap-2">
                <h2 class="font-semibold text-base truncate">{{ tpl.name }}</h2>
                <span v-if="tpl.isDefault" class="badge badge-primary badge-sm shrink-0">{{ t('agentTemplates.defaultBadge') }}</span>
              </div>
              <p v-if="tpl.description" class="text-xs text-base-content/50 mt-0.5 line-clamp-2">{{ tpl.description }}</p>
            </div>
            <div class="flex gap-1 shrink-0">
              <button @click="openView(tpl)" class="btn btn-ghost btn-xs">{{ t('agentTemplates.viewBtn') }}</button>
              <button v-if="canEdit(tpl)" @click="openEdit(tpl)" class="btn btn-ghost btn-xs">{{ t('agentTemplates.editBtn') }}</button>
              <button v-if="canEdit(tpl)" @click="deleteTemplate(tpl)" class="btn btn-ghost btn-xs text-error">{{ t('agentTemplates.deleteBtn') }}</button>
            </div>
          </div>

          <!-- 摘要信息 -->
          <div class="mt-3 space-y-2">
            <div class="flex items-center gap-2">
              <span class="text-xs font-medium text-base-content/60 w-12 shrink-0">{{ t('agentTemplates.personaLabel') }}</span>
              <span v-if="tpl.persona" class="text-xs text-base-content/70 line-clamp-1 flex-1">{{ tpl.persona.slice(0, 60) }}{{ tpl.persona.length > 60 ? '…' : '' }}</span>
              <span v-else class="text-xs text-base-content/30 italic">{{ t('agentTemplates.inheritDefault') }}</span>
            </div>
            <div class="flex items-center gap-2">
              <span class="text-xs font-medium text-base-content/60 w-12 shrink-0">{{ t('agentTemplates.toolLabel') }}</span>
              <span v-if="tpl.toolkits && tpl.toolkits.length > 0" class="text-xs text-base-content/70">{{ t('agentTemplates.toolCount', { count: tpl.toolkits.length }) }}</span>
              <span v-else class="text-xs text-base-content/30 italic">{{ t('agentTemplates.noTools') }}</span>
            </div>
            <div class="flex items-center gap-2">
              <span class="text-xs font-medium text-base-content/60 w-12 shrink-0">{{ t('agentTemplates.skillLabel') }}</span>
              <span v-if="tpl.skills && tpl.skills.length > 0" class="text-xs text-base-content/70">{{ t('agentTemplates.skillCount', { count: tpl.skills.length }) }}</span>
              <span v-else class="text-xs text-base-content/30 italic">{{ t('agentTemplates.noSkills') }}</span>
            </div>
            <div class="flex items-center gap-2">
              <span class="text-xs font-medium text-base-content/60 w-12 shrink-0">{{ t('templateForm.creatorLabel') }}</span>
              <span v-if="tpl.created_by_name" class="text-xs text-base-content/70">{{ tpl.created_by_name }}</span>
              <span v-else class="text-xs text-base-content/30 italic">admin</span>
            </div>
          </div>
        </div>
      </div>
    </div>

    <!-- 编辑/新建弹层 -->
    <div v-if="showEdit" class="modal modal-open">
      <div class="modal-box w-11/12 max-w-4xl h-[85vh] flex flex-col p-0 overflow-hidden">

        <!-- 头部 -->
        <div class="flex items-center justify-between px-6 py-4 border-b border-base-300 shrink-0">
          <h3 class="font-bold text-base">{{ viewOnly ? t('templateForm.viewTitle') : (editForm.id ? t('templateForm.editTitle') : t('templateForm.createTitle')) }}</h3>
          <button class="btn btn-ghost btn-sm btn-square" @click="showEdit = false"><X :size="14" /></button>
        </div>

        <!-- Tab 栏 -->
        <div class="px-6 pt-3 shrink-0 border-b border-base-300">
          <div role="tablist" class="tabs tabs-bordered">
            <button role="tab" class="tab" :class="{ 'tab-active': editTab === 'basic' }" @click="editTab = 'basic'"><ClipboardList :size="13" class="mr-1" /> {{ t('templateForm.tabBasic') }}</button>
            <button role="tab" class="tab" :class="{ 'tab-active': editTab === 'persona' }" @click="editTab = 'persona'; $nextTick(() => markdownRef?.refresh())"><Bot :size="13" class="mr-1" /> {{ t('templateForm.tabPersona') }}</button>
            <button role="tab" class="tab" :class="{ 'tab-active': editTab === 'tools' }" @click="editTab = 'tools'">
              <Wrench :size="13" class="mr-1" /> {{ t('templateForm.tabTools') }}
              <span v-if="editForm.functions.length > 0" class="badge badge-sm badge-primary ml-1">{{ editForm.functions.length }}</span>
            </button>
            <button role="tab" class="tab" :class="{ 'tab-active': editTab === 'toolkitParams' }" @click="editTab = 'toolkitParams'; loadTemplateToolkitConfigs()">
              <Settings :size="13" class="mr-1" /> {{ t('templateForm.tabToolkitParams') }}
            </button>
            <button role="tab" class="tab" :class="{ 'tab-active': editTab === 'skills' }" @click="editTab = 'skills'; loadSkills()">
              <Sparkles :size="13" class="mr-1" /> Skill
              <span v-if="editForm.skills.length > 0" class="badge badge-sm badge-primary ml-1">{{ editForm.skills.length }}</span>
            </button>
          </div>
        </div>

        <!-- 内容区 -->
        <form class="flex-1 overflow-hidden flex flex-col" novalidate autocomplete="off" @submit.prevent="handleSave">
          <div class="flex-1 overflow-y-auto px-6 py-4">
            <!-- 基本信息 -->
            <div v-show="editTab === 'basic'" class="space-y-4">
              <div class="form-control">
                <label class="label label-text">{{ t('templateForm.nameLabel') }} <span class="text-error ml-0.5">*</span></label>
                <input v-model="editForm.name" type="text" class="input input-bordered input-sm" :placeholder="t('templateForm.namePlaceholder')" :disabled="viewOnly" autocomplete="off" />
              </div>
              <div class="form-control">
                <label class="label label-text">{{ t('templateForm.descLabel') }} <span class="text-base-content/40 text-xs ml-1">{{ t('templateForm.descHint') }}</span></label>
                <textarea v-model="editForm.description" class="textarea textarea-bordered textarea-sm" rows="3" :placeholder="t('templateForm.descPlaceholder')" :disabled="viewOnly" autocomplete="off" />
              </div>
              <label class="flex items-start gap-3 rounded-lg border border-base-300 p-3">
                <input v-model="editForm.isDefault" type="checkbox" class="checkbox checkbox-primary checkbox-sm mt-0.5" :disabled="viewOnly" />
                <span>
                  <span class="block text-sm font-medium">{{ t('templateForm.defaultLabel') }}</span>
                  <span class="block text-xs text-base-content/50 mt-0.5">{{ t('templateForm.defaultHint') }}</span>
                </span>
              </label>
              <div v-if="saveError" class="alert alert-error py-2 text-sm">{{ saveError }}</div>
            </div>

            <!-- 人设 -->
            <div v-show="editTab === 'persona'" class="flex flex-col h-full">
              <div class="flex items-center justify-between mb-2">
                <p class="text-xs text-base-content/40">{{ t('templateForm.personaHint') }}</p>
                <button
                  v-if="!viewOnly"
                  type="button"
                  class="btn btn-xs btn-ghost text-warning"
                  @click="resetPersonaToDefault"
                >{{ t('templateForm.restoreDefault') }}</button>
              </div>
              <MarkdownEditor
                ref="markdownRef"
                v-model="editForm.persona"
                :height="430"
                :placeholder="t('templateForm.personaPlaceholder')"
                :readonly="viewOnly"
              />
            </div>

            <!-- Skill 多选 -->
            <div v-show="editTab === 'skills'">
              <p class="text-xs text-base-content/40 mb-3">{{ t('templateForm.skillsHint') }}</p>
              <div v-if="skillsLoading" class="flex justify-center py-8">
                <span class="loading loading-spinner loading-sm"></span>
              </div>
              <div v-else-if="enabledSkills.length === 0" class="text-center py-8 text-base-content/40 text-sm">
                {{ t('templateForm.noSkills') }}
              </div>
              <div v-else>
                <!-- 过滤条件 -->
                <div class="flex items-center gap-2 flex-wrap mb-3">
                  <input
                    v-model="skillFilterQ"
                    type="text"
                    class="input input-bordered input-xs w-52"
                    :placeholder="t('templateForm.skillFilterPlaceholder')"
                  />
                  <button type="button" class="btn btn-ghost btn-xs" @click="resetSkillFilter">{{ t('templateForm.resetFilter') }}</button>
                  <span class="text-xs text-base-content/40 ml-auto">
                    {{ t('templateForm.skillCount', { filtered: filteredSkills.length, total: enabledSkills.length }) }}
                  </span>
                </div>
                <!-- 全选/清空 -->
                <div class="flex items-center gap-3 pb-2 mb-2 border-b border-base-300">
                  <span class="text-xs text-base-content/50">
                    {{ t('templateForm.selectedSkills', { selected: editForm.skills.length, total: enabledSkills.length }) }}
                  </span>
                  <button type="button" class="btn btn-xs btn-ghost" :disabled="viewOnly" @click="selectAllSkills">{{ t('templateForm.selectAll') }}</button>
                  <button type="button" class="btn btn-xs btn-ghost" :disabled="viewOnly" @click="clearAllSkills">{{ t('templateForm.clearAll') }}</button>
                </div>
                <!-- 技能网格 -->
                <div v-if="filteredSkills.length === 0" class="text-center py-8 text-base-content/40 text-sm">
                  {{ t('templateForm.noFilteredSkills') }}
                </div>
                <div v-else class="grid grid-cols-2 gap-2">
                  <label
                    v-for="sk in filteredSkills"
                    :key="sk.id"
                    class="flex items-start gap-3 p-3 rounded-lg border border-base-300 cursor-pointer hover:bg-base-200/50 transition-colors"
                    :class="{ 'bg-primary/5 border-primary/30': editForm.skills.includes(sk.id) }"
                  >
                    <input
                      type="checkbox"
                      class="checkbox checkbox-sm checkbox-primary mt-0.5 shrink-0"
                      :checked="editForm.skills.includes(sk.id)"
                      :disabled="viewOnly"
                      @change="toggleSkill(sk.id)"
                    />
                    <div class="flex-1 min-w-0">
                      <p class="text-sm font-medium truncate">{{ sk.name }}</p>
                      <p v-if="sk.description" class="text-xs text-base-content/50 mt-0.5 line-clamp-2">{{ sk.description }}</p>
                    </div>
                  </label>
                </div>
              </div>
            </div>

            <!-- 工具函数多选 -->
            <div v-show="editTab === 'tools'">
              <p class="text-xs text-base-content/40 mb-3">{{ t('templateForm.toolsHint') }}</p>
              <div v-if="toolkitsLoading" class="flex justify-center py-8">
                <span class="loading loading-spinner loading-sm"></span>
              </div>
              <div v-else-if="enabledToolkits.length === 0" class="text-center py-8 text-base-content/40 text-sm">
                {{ t('templateForm.noTools') }}
              </div>
              <div v-else class="space-y-3">
                <!-- 过滤条件 -->
                <div class="flex items-center gap-2 flex-wrap">
                  <input
                    v-model="toolFilterQ"
                    type="text"
                    class="input input-bordered input-xs w-44"
                    :placeholder="t('templateForm.toolFilterPlaceholder')"
                  />
                  <select v-model="toolFilterSource" class="select select-bordered select-xs w-32">
                    <option value="">{{ t('templateForm.toolFilterAllSources') }}</option>
                    <option value="agno">agno</option>
                    <option value="mcp">mcp</option>
                    <option value="custom">custom</option>
                  </select>
                  <select v-model="toolFilterEnabled" class="select select-bordered select-xs w-32">
                    <option value="">{{ t('templateForm.toolFilterAllEnabled') }}</option>
                    <option value="enabled">{{ t('templateForm.toolFilterEnabled') }}</option>
                    <option value="disabled">{{ t('templateForm.toolFilterDisabled') }}</option>
                  </select>
                  <button type="button" class="btn btn-ghost btn-xs" @click="resetToolFilter">{{ t('templateForm.resetFilter') }}</button>
                  <span class="text-xs text-base-content/40 ml-auto">
                    {{ t('templateForm.toolkitCount', { filtered: filteredToolkits.length, total: enabledToolkits.length }) }}
                  </span>
                </div>

                <!-- 全选/全不选 -->
                <div class="flex items-center gap-3 pb-2 border-b border-base-300">
                  <span class="text-xs text-base-content/50">
                    {{ t('templateForm.selectedFunctions', { selected: editForm.functions.length, total: totalEnabledFunctions }) }}
                  </span>
                  <button type="button" class="btn btn-xs btn-ghost" :disabled="viewOnly" @click="selectAllFunctions">{{ t('templateForm.selectAll') }}</button>
                  <button type="button" class="btn btn-xs btn-ghost" :disabled="viewOnly" @click="clearAllFunctions">{{ t('templateForm.clearAll') }}</button>
                  <span class="flex-1"></span>
                  <button type="button" class="btn btn-xs btn-ghost" @click="expandAllToolkits">{{ t('templateForm.expandAll') }}</button>
                  <button type="button" class="btn btn-xs btn-ghost" @click="collapseAllToolkits">{{ t('templateForm.collapseAll') }}</button>
                </div>

                <!-- toolkit 折叠块 -->
                <div
                  v-for="tk in filteredToolkits"
                  :key="tk.id"
                  class="border border-base-300 rounded-lg overflow-hidden"
                >
                  <!-- toolkit 头部：全选该 toolkit 下所有 function -->
                  <div
                    class="flex items-center gap-3 px-4 py-3 bg-base-200 cursor-pointer select-none"
                    @click="toggleToolkitExpand(tk.id)"
                  >
                    <span class="text-sm font-medium flex-1">{{ tk.name }}</span>
                    <span class="badge badge-xs" :class="tk.source === 'mcp' ? 'badge-accent' : 'badge-neutral'">{{ tk.source }}</span>
                    <span class="text-xs text-base-content/50">
                      {{ selectedCountInToolkit(tk) }} / {{ tk.functions.length }}
                    </span>
                    <!-- toolkit 级全选 checkbox -->
                    <input
                      type="checkbox"
                      class="checkbox checkbox-sm checkbox-primary"
                      :checked="isToolkitAllSelected(tk)"
                      :indeterminate="isToolkitPartialSelected(tk)"
                      :disabled="viewOnly"
                      @change.stop="toggleToolkitAll(tk)"
                      @click.stop
                    />
                    <span class="text-base-content/40 text-xs">{{ expandedToolkits.has(tk.id) ? '▲' : '▼' }}</span>
                  </div>

                  <!-- function 列表 -->
                  <div v-show="expandedToolkits.has(tk.id)" class="divide-y divide-base-300">
                    <label
                      v-for="fn in tk.functions"
                      :key="fn.id"
                      class="flex items-start gap-3 px-4 py-2.5 cursor-pointer hover:bg-base-100 transition-colors"
                      :class="{ 'bg-primary/5': editForm.functions.includes(fn.id) }"
                    >
                      <input
                        type="checkbox"
                        class="checkbox checkbox-sm checkbox-primary mt-0.5"
                        :checked="editForm.functions.includes(fn.id)"
                        :disabled="viewOnly"
                        @change="toggleFunction(fn.id)"
                      />
                      <div class="flex-1 min-w-0">
                        <p class="text-sm font-medium">{{ fn.name }}</p>
                        <p v-if="fn.description" class="text-xs text-base-content/50 mt-0.5 line-clamp-2">{{ fn.description }}</p>
                      </div>
                    </label>
                  </div>
                </div>
              </div>
            </div>

            <!-- 工具参数默认值 -->
            <div v-show="editTab === 'toolkitParams'">
              <div v-if="!editForm.id" class="text-center py-8 text-base-content/40 text-sm">
                {{ t('templateForm.toolkitParamsSaveFirst') }}
              </div>
              <div v-else-if="editForm.functions.length === 0" class="text-center py-8 text-base-content/40 text-sm">
                {{ t('templateForm.noSelectedToolsForParams') }}
              </div>
              <div v-else-if="templateToolkitLoading" class="flex justify-center py-8">
                <span class="loading loading-spinner loading-md"></span>
              </div>
              <div v-else-if="templateToolkitConfigs.length === 0" class="text-center py-8 text-base-content/40 text-sm">
                {{ t('templateForm.noToolkitParams') }}
              </div>
              <ToolkitParamsForm
                v-else
                :toolkits="templateToolkitConfigs"
                :readonly="viewOnly"
                show-source
              />
              <div v-if="templateToolkitError" class="alert alert-error py-2 text-sm mt-3">{{ templateToolkitError }}</div>
            </div>

          </div>

          <!-- 底部操作 -->
          <div class="shrink-0 flex items-center justify-end gap-2 px-6 py-3 border-t border-base-300 bg-base-100">
            <button type="button" class="btn btn-ghost btn-sm" @click="showEdit = false">{{ viewOnly ? t('templateForm.closeBtn') : t('common.cancel') }}</button>
            <button v-if="!viewOnly" type="submit" class="btn btn-primary btn-sm" :class="{ loading: saving }" :disabled="saving">{{ t('templateForm.saveBtn') }}</button>
          </div>
        </form>

      </div>
      <div class="modal-backdrop" @click="showEdit = false"></div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, onMounted } from 'vue'
import { useI18n } from 'vue-i18n'
import { viewerAdminApi } from '@/composables/api'
import { useApiError } from '@/composables/useApiError'
import { useAuthStore } from '@/stores/auth'
import type { AgentTemplate, ToolkitConfigEntry } from '@/types'

const { t } = useI18n()
const { apiErrorMessage } = useApiError()
const auth = useAuthStore()
const viewerKind = computed(() => auth.adminViewerKind)
// person 以管理后台身份登录时，用户信息在 auth.adminUser
const currentUserId = computed(() => auth.adminUser?.id ?? '')
import MarkdownEditor from '@/components/MarkdownEditor.vue'
import ToolkitParamsForm from '@/components/ToolkitParamsForm.vue'
import { Bot, ClipboardList, Wrench, Sparkles, Settings, X } from 'lucide-vue-next'

interface ToolFunction {
  id:          string
  name:        string
  description: string
  enabled:     boolean
}

interface ToolkitWithFunctions {
  id:          string
  name:        string
  description: string
  enabled:     boolean
  source:      'agno' | 'mcp' | 'custom'
  functions:   ToolFunction[]
}

interface SkillItem {
  id:          string
  name:        string
  description: string
  enabled:     boolean
}

interface EditForm {
  id:          string   // 空=新建
  name:        string
  description: string
  persona:     string
  functions:   string[]  // function_id[]，存入 DB 的 toolkits 字段
  toolkit_configs: Record<string, Record<string, any>> | null
  skills:      string[]  // skill_id[]
  isDefault:   boolean
}

const markdownRef = ref<InstanceType<typeof MarkdownEditor>>()
const viewOnly = ref(false)  // true = 只读查看模式

const templates       = ref<AgentTemplate[]>([])
const allToolkits     = ref<ToolkitWithFunctions[]>([])
const allSkills       = ref<SkillItem[]>([])
const personaDefault  = ref('')
const loading         = ref(true)
const toolkitsLoading = ref(false)
const skillsLoading   = ref(false)
const showEdit        = ref(false)
const saving          = ref(false)
const saveError       = ref('')
const editTab         = ref<'basic' | 'persona' | 'tools' | 'toolkitParams' | 'skills'>('basic')
const expandedToolkits = ref<Set<string>>(new Set())
const toolFilterQ      = ref('')
const toolFilterSource = ref('')
const toolFilterEnabled = ref('')
const skillFilterQ      = ref('')
const templateToolkitConfigs = ref<ToolkitConfigEntry[]>([])
const templateToolkitLoading = ref(false)
const templateToolkitError   = ref('')

const editForm = ref<EditForm>({ id: '', name: '', description: '', persona: '', functions: [], toolkit_configs: null, skills: [], isDefault: false })

// 只保留已启用的 toolkit（且其 functions 也只含已启用的）
const enabledToolkits = computed<ToolkitWithFunctions[]>(() =>
  allToolkits.value
    .filter(tk => tk.enabled)
    .map(tk => ({ ...tk, functions: tk.functions.filter(fn => fn.enabled) }))
    .filter(tk => tk.functions.length > 0)
)

const totalEnabledFunctions = computed(() =>
  enabledToolkits.value.reduce((sum, tk) => sum + tk.functions.length, 0)
)

// 工具 tab 过滤后的列表
const filteredToolkits = computed<ToolkitWithFunctions[]>(() => {
  const q = toolFilterQ.value.trim().toLowerCase()
  const src = toolFilterSource.value
  const enabled = toolFilterEnabled.value
  return enabledToolkits.value
    .filter(tk => !src || tk.source === src)
    .filter(tk => {
      if (!enabled) return true
      const selected = tk.functions.some(fn => editForm.value.functions.includes(fn.id))
      return enabled === 'enabled' ? selected : !selected
    })
    .map(tk => {
      if (!q) return tk
      // 工具包名 / 描述命中，或者有 function 名 / 描述命中，则保留（只展示命中的 fn）
      const tkMatch = tk.name.toLowerCase().includes(q) || (tk.description ?? '').toLowerCase().includes(q)
      const matchedFns = tk.functions.filter(
        fn => fn.name.toLowerCase().includes(q) || (fn.description ?? '').toLowerCase().includes(q)
      )
      if (tkMatch) return tk
      if (matchedFns.length > 0) return { ...tk, functions: matchedFns }
      return null
    })
    .filter((tk): tk is ToolkitWithFunctions => tk !== null)
})

function resetToolFilter(): void {
  toolFilterQ.value = ''
  toolFilterSource.value = ''
  toolFilterEnabled.value = ''
}

// ── 工具包展开/折叠 ─────────────────────────────────────────

function toggleToolkitExpand(id: string): void {
  if (expandedToolkits.value.has(id)) expandedToolkits.value.delete(id)
  else expandedToolkits.value.add(id)
}

// ── 函数选择 ────────────────────────────────────────────────

function toggleFunction(id: string): void {
  const idx = editForm.value.functions.indexOf(id)
  if (idx >= 0) editForm.value.functions.splice(idx, 1)
  else          editForm.value.functions.push(id)
}

function selectedCountInToolkit(tk: ToolkitWithFunctions): number {
  return tk.functions.filter(fn => editForm.value.functions.includes(fn.id)).length
}

function isToolkitAllSelected(tk: ToolkitWithFunctions): boolean {
  return tk.functions.length > 0 && tk.functions.every(fn => editForm.value.functions.includes(fn.id))
}

function isToolkitPartialSelected(tk: ToolkitWithFunctions): boolean {
  const count = selectedCountInToolkit(tk)
  return count > 0 && count < tk.functions.length
}

function toggleToolkitAll(tk: ToolkitWithFunctions): void {
  if (isToolkitAllSelected(tk)) {
    // 全部取消
    const ids = new Set(tk.functions.map(fn => fn.id))
    editForm.value.functions = editForm.value.functions.filter(id => !ids.has(id))
  } else {
    // 全选
    const existing = new Set(editForm.value.functions)
    for (const fn of tk.functions) existing.add(fn.id)
    editForm.value.functions = [...existing]
  }
}

function selectAllFunctions(): void {
  const all = enabledToolkits.value.flatMap(tk => tk.functions.map(fn => fn.id))
  editForm.value.functions = [...new Set(all)]
}

function clearAllFunctions(): void {
  editForm.value.functions = []
}

function expandAllToolkits(): void {
  for (const tk of filteredToolkits.value) expandedToolkits.value.add(tk.id)
}

function collapseAllToolkits(): void {
  for (const tk of filteredToolkits.value) expandedToolkits.value.delete(tk.id)
}

// ── Skill 选择 ───────────────────────────────────────────────

const enabledSkills = computed<SkillItem[]>(() =>
  allSkills.value
    .filter(sk => sk.enabled)
    .sort((a, b) => a.name.localeCompare(b.name))
)

const filteredSkills = computed<SkillItem[]>(() => {
  const q = skillFilterQ.value.trim().toLowerCase()
  if (!q) return enabledSkills.value
  return enabledSkills.value.filter(sk =>
    sk.name.toLowerCase().includes(q) || (sk.description ?? '').toLowerCase().includes(q)
  )
})

function resetSkillFilter(): void {
  skillFilterQ.value = ''
}

function toggleSkill(id: string): void {
  const idx = editForm.value.skills.indexOf(id)
  if (idx >= 0) editForm.value.skills.splice(idx, 1)
  else          editForm.value.skills.push(id)
}

function selectAllSkills(): void {
  editForm.value.skills = enabledSkills.value.map(sk => sk.id)
}

function clearAllSkills(): void {
  editForm.value.skills = []
}

// ── 人设 ────────────────────────────────────────────────────

function resetPersonaToDefault(): void {
  editForm.value.persona = personaDefault.value
  markdownRef.value?.forceSet(personaDefault.value)
}

// ── 数据加载 ────────────────────────────────────────────────

async function loadTemplates(): Promise<void> {
  loading.value = true
  try {
    templates.value = await viewerAdminApi.get<AgentTemplate[]>('/admin/agent-templates')
  } finally {
    loading.value = false
  }
}

async function loadToolkits(): Promise<void> {
  if (allToolkits.value.length > 0) return
  toolkitsLoading.value = true
  try {
    allToolkits.value = await viewerAdminApi.get<ToolkitWithFunctions[]>('/admin/agent-tools')
    // 默认展开所有已启用的 toolkit
    for (const tk of allToolkits.value) {
      if (tk.enabled) expandedToolkits.value.add(tk.id)
    }
  } finally {
    toolkitsLoading.value = false
  }
}

async function loadSkills(): Promise<void> {
  if (allSkills.value.length > 0) return
  skillsLoading.value = true
  try {
    allSkills.value = await viewerAdminApi.get<SkillItem[]>('/admin/skills?enabled=1')
  } finally {
    skillsLoading.value = false
  }
}

async function loadPersonaDefault(): Promise<void> {
  // person 身份此接口可能无权限，安静失败
  try {
    const res = await viewerAdminApi.get<{ key: string; value: string }>('/admin/configs/persona.default')
    personaDefault.value = res.value ?? ''
  } catch {
    personaDefault.value = ''
  }
}

async function loadTemplateToolkitConfigs(): Promise<void> {
  if (!editForm.value.id) {
    templateToolkitConfigs.value = []
    return
  }
  templateToolkitLoading.value = true
  templateToolkitError.value = ''
  try {
    const res = await viewerAdminApi.get<{ toolkits: ToolkitConfigEntry[] }>(`/admin/agent-templates/${editForm.value.id}/toolkit-configs`)
    for (const tk of res.toolkits) {
      for (const p of tk.constructor_params) {
        if (tk.values[p.name] === undefined) tk.values[p.name] = p.default ?? undefined
      }
    }
    templateToolkitConfigs.value = res.toolkits
  } catch (e) {
    templateToolkitError.value = apiErrorMessage(e)
    templateToolkitConfigs.value = []
  } finally {
    templateToolkitLoading.value = false
  }
}

function collectToolkitConfigs(toolkits: ToolkitConfigEntry[]): Record<string, Record<string, any>> | null {
  const payload: Record<string, Record<string, any>> = {}
  for (const tk of toolkits) {
    const values: Record<string, any> = {}
    for (const p of tk.constructor_params) {
      const v = tk.values[p.name]
      if (v === undefined || v === null || v === '') continue
      if (JSON.stringify(v) === JSON.stringify(p.default)) continue
      values[p.name] = v
    }
    if (Object.keys(values).length > 0) payload[tk.id] = values
  }
  return Object.keys(payload).length > 0 ? payload : null
}

// ── 弹层操作 ────────────────────────────────────────────────

async function openCreate(): Promise<void> {
  // 确保人设默认值已加载
  if (!personaDefault.value) await loadPersonaDefault()
  editForm.value = { id: '', name: '', description: '', persona: personaDefault.value, functions: [], toolkit_configs: null, skills: [], isDefault: false }
  templateToolkitConfigs.value = []
  templateToolkitError.value = ''
  resetSkillFilter()
  saveError.value = ''
  editTab.value   = 'basic'
  viewOnly.value  = false
  showEdit.value  = true
  loadToolkits()
}

function openEdit(tpl: AgentTemplate): void {
  editForm.value = {
    id:          tpl.id,
    name:        tpl.name,
    description: tpl.description ?? '',
    persona:     tpl.persona     ?? '',
    functions:   (tpl.toolkits ?? []).map(t => t.function_id),  // 解包 { function_id } 对象
    toolkit_configs: tpl.toolkit_configs ?? null,
    skills:      tpl.skills ?? [],
    isDefault:   tpl.isDefault,
  }
  templateToolkitConfigs.value = []
  templateToolkitError.value = ''
  resetSkillFilter()
  saveError.value = ''
  editTab.value   = 'basic'
  viewOnly.value  = false
  showEdit.value  = true
  loadToolkits()
}

function openView(tpl: AgentTemplate): void {
  editForm.value = {
    id:          tpl.id,
    name:        tpl.name,
    description: tpl.description ?? '',
    persona:     tpl.persona     ?? '',
    functions:   (tpl.toolkits ?? []).map(t => t.function_id),
    toolkit_configs: tpl.toolkit_configs ?? null,
    skills:      tpl.skills ?? [],
    isDefault:   tpl.isDefault,
  }
  templateToolkitConfigs.value = []
  templateToolkitError.value = ''
  resetSkillFilter()
  editTab.value  = 'basic'
  viewOnly.value = true
  showEdit.value = true
  loadToolkits()
  loadSkills()
}

async function handleSave(): Promise<void> {
  saveError.value = ''
  saving.value    = true
  try {
    if (!editForm.value.name.trim()) {
      saveError.value = t('templateForm.nameRequired')
      editTab.value = 'basic'
      return
    }
    const body = {
      name:        editForm.value.name.trim(),
      description: editForm.value.description.trim() || null,
      persona:     editForm.value.persona.trim()     || null,
      toolkits:    editForm.value.functions.map(id => ({ function_id: id })),  // 包装成 { function_id } 对象
      toolkit_configs: templateToolkitConfigs.value.length > 0 ? collectToolkitConfigs(templateToolkitConfigs.value) : editForm.value.toolkit_configs,
      skills:      editForm.value.skills,
      isDefault:   editForm.value.isDefault,
    }
    if (editForm.value.id) {
      await viewerAdminApi.put(`/admin/agent-templates/${editForm.value.id}`, body)
    } else {
      await viewerAdminApi.post('/admin/agent-templates', body)
    }
    showEdit.value = false
    await loadTemplates()
  } catch (e) {
    saveError.value = apiErrorMessage(e)
    editTab.value   = 'basic'
  } finally {
    saving.value = false
  }
}

async function deleteTemplate(tpl: AgentTemplate): Promise<void> {
  if (!confirm(t('agentTemplates.confirmDelete', { name: tpl.name }))) return
  await viewerAdminApi.delete(`/admin/agent-templates/${tpl.id}`)
  await loadTemplates()
}

/** 当前 viewer 是否可编辑该模版 */
function canEdit(tpl: AgentTemplate): boolean {
  if (viewerKind.value === 'admin') return true
  return (tpl as AgentTemplate & { created_by?: string }).created_by === currentUserId.value
}

onMounted(() => { loadTemplates(); loadPersonaDefault() })
</script>
