<template>
  <div class="flex h-screen w-full max-w-full bg-base-100 overflow-hidden">
    <!-- 移动端遮罩 -->
    <div
      v-if="sidebarOpen"
      class="fixed inset-0 z-20 bg-black/40 md:hidden"
      @click="sidebarOpen = false"
    />

    <!-- 侧边导航 -->
    <aside :class="[
      'shrink-0 w-64 flex flex-col bg-base-200 text-base-content transition-transform duration-200 overflow-hidden border-r border-base-300',
      'md:relative md:translate-x-0',
      'max-md:fixed max-md:inset-y-0 max-md:left-0 max-md:z-30',
      sidebarOpen ? 'max-md:translate-x-0' : 'max-md:-translate-x-full',
    ]">
      <div class="px-5 py-4 border-b border-base-300">
        <div class="font-bold text-base tracking-tight">Sabio</div>
        <div class="text-xs opacity-40 mt-0.5">{{ t('adminLayout.subtitle') }}</div>
      </div>

      <nav class="admin-nav flex-1 px-3 py-3 overflow-y-auto">
        <ul class="menu menu-sm gap-0">

          <!-- 组织管理 -->
          <li v-if="isGroupVisible('org')">
            <details :open="isGroupOpen('org')">
              <summary class="font-medium text-sm opacity-60">
                <Building2 :size="14" /> {{ t('adminLayout.org') }}
              </summary>
              <ul>
                <li v-if="isVisible('/admin/companies')">
                  <RouterLink to="/admin/companies" active-class="active" @click="sidebarOpen = false">
                    <Landmark :size="14" /> {{ t('adminLayout.companies') }}
                  </RouterLink>
                </li>
                <li v-if="isVisible('/admin/org-tree')">
                  <RouterLink to="/admin/org-tree" active-class="active" @click="sidebarOpen = false">
                    <GitFork :size="14" /> {{ t('adminLayout.deptTree') }}
                  </RouterLink>
                </li>
                <li v-if="isVisible('/admin/users')">
                  <RouterLink to="/admin/users" active-class="active" @click="sidebarOpen = false">
                    <Users :size="14" /> {{ t('adminLayout.members') }}
                  </RouterLink>
                </li>
              </ul>
            </details>
          </li>

          <!-- 沟通管理 -->
          <li v-if="isGroupVisible('comm')">
            <details :open="isGroupOpen('comm')">
              <summary class="font-medium text-sm opacity-60">
                <MessageSquare :size="14" /> {{ t('adminLayout.comm') }}
              </summary>
              <ul>
                <li v-if="isVisible('/admin/monitor')">
                  <RouterLink to="/admin/monitor" active-class="active" @click="sidebarOpen = false">
                    <BarChart2 :size="14" /> {{ t('adminLayout.monitor') }}
                  </RouterLink>
                </li>
                <li v-if="isVisible('/admin/groups')">
                  <RouterLink to="/admin/groups" active-class="active" @click="sidebarOpen = false">
                    <Layers :size="14" /> {{ t('adminLayout.groups') }}
                  </RouterLink>
                </li>
                <li v-if="isVisible('/admin/broadcast')">
                  <RouterLink to="/admin/broadcast" active-class="active" @click="sidebarOpen = false">
                    <Megaphone :size="14" /> {{ t('adminLayout.broadcast') }}
                  </RouterLink>
                </li>
              </ul>
            </details>
          </li>

          <!-- 智能分析 -->
          <li v-if="isGroupVisible('ai')">
            <details :open="isGroupOpen('ai')">
              <summary class="font-medium text-sm opacity-60">
                <BrainCircuit :size="14" /> {{ t('adminLayout.ai') }}
              </summary>
              <ul>
                <li v-if="isVisible('/admin/topic-graph')">
                  <RouterLink to="/admin/topic-graph" active-class="active" @click="sidebarOpen = false">
                    <Network :size="14" /> {{ t('adminLayout.topicGraph') }}
                  </RouterLink>
                </li>
              </ul>
            </details>
          </li>

          <!-- 工作管理 -->
          <li v-if="isGroupVisible('work')">
            <details :open="isGroupOpen('work')">
              <summary class="font-medium text-sm opacity-60">
                <ClipboardList :size="14" /> {{ t('adminLayout.work') }}
              </summary>
              <ul>
                <li v-if="isVisible('/admin/workflows')">
                  <RouterLink to="/admin/workflows" active-class="active" @click="sidebarOpen = false">
                    <GitBranch :size="14" /> {{ t('adminLayout.workflows') }}
                  </RouterLink>
                </li>
                <li v-if="isVisible('/admin/workflow-templates')">
                  <RouterLink to="/admin/workflow-templates" active-class="active" @click="sidebarOpen = false">
                    <FileText :size="14" /> {{ t('adminLayout.workflowTemplates') }}
                  </RouterLink>
                </li>
                <li v-if="isVisible('/admin/scheduled-tasks')">
                  <RouterLink to="/admin/scheduled-tasks" active-class="active" @click="sidebarOpen = false">
                    <Clock :size="14" /> {{ t('adminLayout.scheduledTasks') }}
                  </RouterLink>
                </li>
              </ul>
            </details>
          </li>

          <!-- 配置管理 -->
          <li v-if="isGroupVisible('config')">
            <details :open="isGroupOpen('config')">
              <summary class="font-medium text-sm opacity-60">
                <Settings :size="14" /> {{ t('adminLayout.config') }}
              </summary>
              <ul>
                <li v-if="isVisible('/admin/configs/rules')">
                  <RouterLink to="/admin/configs/rules" active-class="active" @click="sidebarOpen = false">
                    <FileText :size="14" /> {{ t('adminLayout.rules') }}
                  </RouterLink>
                </li>
                <li v-if="isVisible('/admin/configs/persona')">
                  <RouterLink to="/admin/configs/persona" active-class="active" @click="sidebarOpen = false">
                    <Bot :size="14" /> {{ t('adminLayout.persona') }}
                  </RouterLink>
                </li>
                <li v-if="isVisible('/admin/configs/agent-runtime')">
                  <RouterLink to="/admin/configs/agent-runtime" active-class="active" @click="sidebarOpen = false">
                    <Monitor :size="14" /> {{ t('adminLayout.agentRuntime') }}
                  </RouterLink>
                </li>
                <li v-if="isVisible('/admin/configs/k8s-runtime')">
                  <RouterLink to="/admin/configs/k8s-runtime" active-class="active" @click="sidebarOpen = false">
                    <Network :size="14" /> {{ t('adminLayout.k8sRuntime') }}
                  </RouterLink>
                </li>
                <li v-if="isVisible('/admin/configs/runtime-policy')">
                  <RouterLink to="/admin/configs/runtime-policy" active-class="active" @click="sidebarOpen = false">
                    <ShieldCheck :size="14" /> {{ t('adminLayout.runtimePolicy') }}
                  </RouterLink>
                </li>
                <li v-if="isVisible('/admin/configs/storage')">
                  <RouterLink to="/admin/configs/storage" active-class="active" @click="sidebarOpen = false">
                    <HardDrive :size="14" /> {{ t('adminLayout.storage') }}
                  </RouterLink>
                </li>
                <li v-if="isVisible('/admin/configs/workflow')">
                  <RouterLink to="/admin/configs/workflow" active-class="active" @click="sidebarOpen = false">
                    <GitBranch :size="14" /> {{ t('adminLayout.workflowConfig') }}
                  </RouterLink>
                </li>
                <li v-if="isVisible('/admin/configs/workspace')">
                  <RouterLink to="/admin/configs/workspace" active-class="active" @click="sidebarOpen = false">
                    <FolderOpen :size="14" /> {{ t('adminLayout.workspace') }}
                  </RouterLink>
                </li>
                <li v-if="isVisible('/admin/configs/tool-market')">
                  <RouterLink to="/admin/configs/tool-market" active-class="active" @click="sidebarOpen = false">
                    <Wrench :size="14" /> {{ t('adminLayout.toolMarket') }}
                  </RouterLink>
                </li>
                <li v-if="isVisible('/admin/configs/skill-market')">
                  <RouterLink to="/admin/configs/skill-market" active-class="active" @click="sidebarOpen = false">
                    <Sparkles :size="14" /> {{ t('adminLayout.skillMarket') }}
                  </RouterLink>
                </li>
                <li v-if="isVisible('/admin/configs/channel-priority')">
                  <RouterLink to="/admin/configs/channel-priority" active-class="active" @click="sidebarOpen = false">
                    <Radio :size="14" /> {{ t('adminLayout.channelPriority') }}
                  </RouterLink>
                </li>
                <li v-if="isVisible('/admin/configs/temporary-agent-feishu')">
                  <RouterLink to="/admin/configs/temporary-agent-feishu" active-class="active" @click="sidebarOpen = false">
                    <MessageSquare :size="14" /> {{ t('adminLayout.temporaryAgentFeishu') }}
                  </RouterLink>
                </li>
              </ul>
            </details>
          </li>

          <!-- 模版管理 -->
          <li v-if="isGroupVisible('tmpl')">
            <details :open="isGroupOpen('tmpl')">
              <summary class="font-medium text-sm opacity-60">
                <Package :size="14" /> {{ t('adminLayout.tmpl') }}
              </summary>
              <ul>
                <li v-if="isVisible('/admin/templates/agents')">
                  <RouterLink to="/admin/templates/agents" active-class="active" @click="sidebarOpen = false">
                    <Bot :size="14" /> {{ t('adminLayout.agentTemplates') }}
                  </RouterLink>
                </li>
              </ul>
            </details>
          </li>

          <!-- 系统诊断 -->
          <li v-if="isGroupVisible('sys')">
            <details :open="isGroupOpen('sys')">
              <summary class="font-medium text-sm opacity-60">
                <SearchCode :size="14" /> {{ t('adminLayout.sys') }}
              </summary>
              <ul>
                <li v-if="isVisible('/admin/logs')">
                  <RouterLink to="/admin/logs" active-class="active" @click="sidebarOpen = false">
                    <ScrollText :size="14" /> {{ t('adminLayout.logs') }}
                  </RouterLink>
                </li>
                <li v-if="isVisible('/admin/workflow-logs')">
                  <RouterLink to="/admin/workflow-logs" active-class="active" @click="sidebarOpen = false">
                    <GitBranch :size="14" /> {{ t('adminLayout.workflowLogs') }}
                  </RouterLink>
                </li>
                <li v-if="isVisible('/admin/restart-jobs')">
                  <RouterLink to="/admin/restart-jobs" active-class="active" @click="sidebarOpen = false">
                    <RefreshCw :size="14" /> {{ t('adminLayout.restartJobs') }}
                  </RouterLink>
                </li>
                <li v-if="isVisible('/admin/channel-bindings')">
                  <RouterLink to="/admin/channel-bindings" active-class="active" @click="sidebarOpen = false">
                    <Link2 :size="14" /> {{ t('adminLayout.channelBindings') }}
                  </RouterLink>
                </li>
                <li v-if="isVisible('/admin/onboarding-sessions')">
                  <RouterLink to="/admin/onboarding-sessions" active-class="active" @click="sidebarOpen = false">
                    <ListRestart :size="14" /> {{ t('adminLayout.onboardingSessions') }}
                  </RouterLink>
                </li>
              </ul>
            </details>
          </li>

        </ul>
      </nav>

      <div class="px-3 py-3 border-t border-base-300 space-y-2">
        <!-- 当前登录用户 -->
        <div class="flex items-center gap-2 px-1 py-1">
          <div class="w-7 h-7 rounded-full bg-base-300 flex items-center justify-center text-sm shrink-0 font-medium">
            {{ viewerName.slice(0, 1).toUpperCase() }}
          </div>
          <div class="flex-1 min-w-0">
            <div class="text-sm font-medium truncate">{{ viewerName }}</div>
            <div class="text-xs opacity-40">
              {{ viewerKind === 'admin' ? t('adminLayout.roleAdmin') : t('adminLayout.roleMember') }}
            </div>
          </div>
        </div>
        <!-- 主题切换 -->
        <div class="flex items-center justify-between px-1">
          <span class="flex items-center gap-1.5 text-xs opacity-50">
            <component :is="theme === 'light' ? Sun : Moon" :size="13" />
            {{ theme === 'light' ? t('settings.light') : t('settings.dark') }}
          </span>
          <input
            type="checkbox"
            class="toggle toggle-xs"
            :checked="theme === 'dracula'"
            @change="toggleTheme"
          />
        </div>
        <!-- 语言切换 -->
        <div class="flex gap-1 px-1">
          <button
            class="btn btn-xs flex-1 opacity-70 hover:opacity-100"
            :class="clientSettings.locale === 'zh-CN' ? 'btn-primary opacity-100' : 'btn-ghost'"
            @click="switchLocale('zh-CN')"
          >中文</button>
          <button
            class="btn btn-xs flex-1 opacity-70 hover:opacity-100"
            :class="clientSettings.locale === 'en' ? 'btn-primary opacity-100' : 'btn-ghost'"
            @click="switchLocale('en')"
          >EN</button>
        </div>
        <button @click="openDocs" class="btn btn-ghost btn-xs w-full gap-1.5 opacity-70 hover:opacity-100">
          <BookOpen :size="13" /> {{ t('adminLayout.docs') }}
        </button>
        <button @click="handleLogout" class="btn btn-ghost btn-xs w-full gap-1.5 opacity-70 hover:opacity-100">
          <LogOut :size="13" /> {{ t('adminLayout.logout') }}
        </button>
      </div>
    </aside>

    <!-- 内容区 -->
    <main class="flex-1 min-w-0 overflow-auto bg-base-200">
      <!-- 小屏汉堡按钮 -->
      <div class="md:hidden flex items-center gap-2 px-3 py-2 border-b border-base-300 bg-base-100 sticky top-0 z-10">
        <button @click="sidebarOpen = true" class="btn btn-ghost btn-sm btn-square">
          <Menu :size="18" />
        </button>
        <span class="text-sm font-medium">Sabio {{ t('adminLayout.subtitle') }}</span>
      </div>
      <RouterView />
    </main>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, onMounted } from 'vue'
import { RouterView, RouterLink, useRouter, useRoute } from 'vue-router'
import { useI18n } from 'vue-i18n'
import { useAuthStore } from '@/stores/auth'
import { useTheme } from '@/composables/useTheme'
import { useClientSettings } from '@/composables/useClientSettings'
import { adminApi } from '@/composables/api'
import { loadLocale, type SupportedLocale } from '@/i18n'
import {
  Building2, Landmark, GitFork, Users,
  MessageSquare, BarChart2, Layers, Megaphone,
  BrainCircuit, Network,
  ClipboardList, GitBranch, Clock,
  Settings, FileText, Bot, Monitor, ShieldCheck, HardDrive, FolderOpen, Wrench, Sparkles, Radio,
  Package,
  SearchCode, ScrollText,
  RefreshCw, Link2, ListRestart,
  Sun, Moon, BookOpen, LogOut, Menu,
} from 'lucide-vue-next'

const { t } = useI18n()
const sidebarOpen = ref<boolean>(false)
const containerRuntimeMode = ref<'docker' | 'k8s' | ''>('')

const { settings: clientSettings } = useClientSettings()

async function switchLocale(lang: SupportedLocale): Promise<void> {
  await loadLocale(lang)
  clientSettings.value = { ...clientSettings.value, locale: lang }
}

const auth = useAuthStore()
const router = useRouter()
const route = useRoute()
const { theme, toggle: toggleTheme } = useTheme()

function openDocs(): void {
  window.open('/doc/', '_blank', 'noopener')
}

/** 当前访问者身份 */
const viewerKind = computed(() => auth.adminViewerKind)
/** 当前显示名称 */
const viewerName = computed(() => auth.admin?.name ?? auth.adminUser?.name ?? '')

/** person 可访问的页面路径前缀列表 */
const USER_ALLOWED_PATHS = [
  '/admin/companies',
  '/admin/users',
  '/admin/templates/agents',
  '/admin/org-tree',
  '/admin/monitor',
  '/admin/workflows',
  '/admin/workflow-templates',
  '/admin/scheduled-tasks',
  '/admin/configs/tool-market',
]

function isVisible(path: string): boolean {
  if (path === '/admin/configs/k8s-runtime' && containerRuntimeMode.value === 'docker') return false
  if (path === '/admin/configs/workspace' && containerRuntimeMode.value === 'k8s') return false
  if (viewerKind.value === 'admin') return true
  return USER_ALLOWED_PATHS.some(p => path.startsWith(p))
}

const groupRoutes: Record<string, string[]> = {
  org:    ['/admin/companies', '/admin/users', '/admin/org-tree'],
  comm:   ['/admin/monitor', '/admin/groups', '/admin/broadcast'],
  ai:     ['/admin/topic-graph'],
  work:   ['/admin/workflows', '/admin/workflow-templates', '/admin/scheduled-tasks'],
  config: ['/admin/configs/rules', '/admin/configs/persona', '/admin/configs/agent-runtime', '/admin/configs/k8s-runtime', '/admin/configs/runtime-policy', '/admin/configs/storage', '/admin/configs/workflow', '/admin/configs/workspace', '/admin/configs/tool-market', '/admin/configs/skill-market', '/admin/configs/channel-priority', '/admin/configs/temporary-agent-feishu'],
  tmpl:   ['/admin/templates/agents'],
  sys:    ['/admin/logs', '/admin/workflow-logs', '/admin/restart-jobs', '/admin/channel-bindings', '/admin/onboarding-sessions'],
}

function isGroupOpen(group: string): boolean {
  return groupRoutes[group]?.some(p => route.path.startsWith(p)) ?? false
}

function isGroupVisible(group: string): boolean {
  return groupRoutes[group]?.some(p => isVisible(p)) ?? false
}

async function handleLogout(): Promise<void> {
  await auth.adminLogout()
}

async function loadContainerRuntimeMode(): Promise<void> {
  try {
    const res = await adminApi.get<{ mode: 'docker' | 'k8s' | '' }>('/admin/configs/runtime-mode')
    containerRuntimeMode.value = res.mode
  } catch {
    containerRuntimeMode.value = ''
  }
}

onMounted(loadContainerRuntimeMode)
</script>
