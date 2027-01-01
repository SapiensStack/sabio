import { createRouter, createWebHistory, type RouteRecordRaw } from 'vue-router'
import { useAuthStore } from '@/stores/auth'
import { api } from '@/composables/api'
import type { AuthUser } from '@/types'

const routes: RouteRecordRaw[] = [
  // 根路径：由 beforeEach 根据登录状态分发
  { path: '/', component: () => import('@/views/ChatWelcome.vue') },

  // 成员登录
  { path: '/login', component: () => import('@/views/LoginView.vue'), meta: { guest: true } },
  { path: '/oidc/complete', component: () => import('@/views/OidcComplete.vue'), meta: { guest: true } },
  { path: '/oidc/logout-complete', component: () => import('@/views/OidcLogoutComplete.vue'), meta: { guest: true } },

  // 外部应用 iframe 嵌入页，由宿主通过 postMessage 提供瞬时授权。
  { path: '/embed/chat', component: () => import('@/views/EmbedChat.vue'), meta: { guest: true } },

  { path: '/desktop/:agent', component: () => import('@/views/DesktopView.vue'), props: true, meta: { requiresAuth: true } },

  // 聊天主界面
  {
    path: '/chat',
    component: () => import('@/views/ChatLayout.vue'),
    meta: { requiresAuth: true },
    children: [
      { path: '', component: () => import('@/views/ChatWelcome.vue') },
      { path: 'direct/:id', component: () => import('@/views/ChatDirect.vue') },
      { path: 'group/:id', component: () => import('@/views/ChatGroup.vue') },
    ],
  },

  // 管理后台
  { path: '/admin/login', component: () => import('@/views/admin/AdminLogin.vue'), meta: { guest: true } },
  {
    path: '/admin',
    component: () => import('@/views/admin/AdminLayout.vue'),
    meta: { requiresAdminOrUser: true },
    children: [
      { path: '', redirect: '/admin/users' },
      // 以下 4 个页面 admin + person 均可访问
      { path: 'monitor',          component: () => import('@/views/admin/AdminMonitor.vue') },
      { path: 'org-tree',         component: () => import('@/views/admin/AdminOrgTree.vue') },
      { path: 'workflows',        component: () => import('@/views/admin/AdminWorkflows.vue') },
      { path: 'workflow-templates', component: () => import('@/views/admin/AdminWorkflowTemplates.vue') },
      { path: 'scheduled-tasks',  component: () => import('@/views/admin/AdminScheduledTasks.vue') },
      { path: 'templates/agents', component: () => import('@/views/admin/AdminAgentTemplates.vue') },
      { path: 'users',     component: () => import('@/views/admin/AdminUsers.vue') },
      { path: 'companies', component: () => import('@/views/admin/AdminCompanies.vue') },
      // 以下页面仅 admin 可访问
      { path: 'groups',    component: () => import('@/views/admin/AdminGroups.vue'),    meta: { requiresAdmin: true } },
      { path: 'topic-graph', component: () => import('@/views/admin/AdminTopicGraph.vue'), meta: { requiresAdmin: true } },
      { path: 'logs',      component: () => import('@/views/admin/AdminLogs.vue'),      meta: { requiresAdmin: true } },
      { path: 'workflow-logs', component: () => import('@/views/admin/AdminLogs.vue'),  meta: { requiresAdmin: true } },
      { path: 'restart-jobs', component: () => import('@/views/admin/AdminRestartJobs.vue'), meta: { requiresAdmin: true } },
      { path: 'channel-bindings', component: () => import('@/views/admin/AdminChannelBindings.vue'), meta: { requiresAdmin: true } },
      { path: 'onboarding-sessions', component: () => import('@/views/admin/AdminOnboardingSessions.vue'), meta: { requiresAdmin: true } },
      { path: 'broadcast', component: () => import('@/views/admin/AdminBroadcast.vue'), meta: { requiresAdmin: true } },
      { path: 'configs/rules',         component: () => import('@/views/admin/AdminConfigRules.vue'),        meta: { requiresAdmin: true } },
      { path: 'configs/persona',       component: () => import('@/views/admin/AdminConfigPersona.vue'),      meta: { requiresAdmin: true } },
      { path: 'configs/agent-runtime',  component: () => import('@/views/admin/AdminConfigAgentRuntime.vue'),  meta: { requiresAdmin: true } },
      { path: 'configs/paseo-runtime',  component: () => import('@/views/admin/AdminConfigPaseoRuntime.vue'),  meta: { requiresAdmin: true } },
      { path: 'configs/k8s-runtime',     component: () => import('@/views/admin/AdminConfigK8sRuntime.vue'),     meta: { requiresAdmin: true } },
      { path: 'configs/runtime-policy',  component: () => import('@/views/admin/AdminConfigRuntimePolicy.vue'), meta: { requiresAdmin: true } },
      { path: 'configs/storage',       component: () => import('@/views/admin/AdminConfigStorage.vue'),      meta: { requiresAdmin: true } },
      { path: 'configs/workflow',      component: () => import('@/views/admin/AdminConfigWorkflow.vue'),     meta: { requiresAdmin: true } },
      { path: 'configs/workspace',     component: () => import('@/views/admin/AdminConfigWorkspace.vue'),    meta: { requiresAdmin: true } },
      { path: 'configs/tool-market',        component: () => import('@/views/admin/AdminToolMarket.vue') },
      { path: 'configs/skill-market',       component: () => import('@/views/admin/AdminSkillMarket.vue') },
      { path: 'configs/channel-priority',   component: () => import('@/views/admin/AdminConfigChannelPriority.vue'),  meta: { requiresAdmin: true } },
      { path: 'configs/temporary-agent-feishu', component: () => import('@/views/admin/AdminConfigTemporaryAgentFeishu.vue'), meta: { requiresAdmin: true } },
    ],
  },

  // 工作流执行详情（独立页面，新标签页打开）—— admin + person 均可访问
  {
    path: '/admin/workflows/:id',
    component: () => import('@/views/admin/AdminWorkflows.vue'),
    meta: { requiresAdminOrUser: true },
  },

  // 文件预览页（通用，需聊天平台登录）
  {
    path: '/preview',
    component: () => import('@/views/FilePreview.vue'),
    meta: { requiresAuth: true },
  },
]

const router = createRouter({
  history: createWebHistory(),
  routes,
})

router.beforeEach(async (to) => {
  const auth = useAuthStore()

  // 管理后台跳转登录：检测 admin_token 参数（由聊天平台快捷入口调接口后带过来）
  if (to.path.startsWith('/admin') && to.query.admin_token) {
    const adminToken = (to.query.admin_token as string).trim()
    try {
      // 用这个 token 调 /api/auth/me 拿用户信息
      const res = await fetch('/api/auth/me', {
        headers: { Authorization: `Bearer ${adminToken}` },
      })
      if (res.ok) {
        const userInfo = await res.json() as { id: string; name: string; kind: string; avatar: string | null }
        localStorage.setItem('tc_admin_token', adminToken)
        localStorage.setItem('tc_admin', JSON.stringify(userInfo))
        auth.adminToken = adminToken
        auth.admin = userInfo as import('@/types').AdminUser
      }
    } catch { /* ignore, 后端会校验 */ }
    const query = { ...to.query }
    delete query.admin_token
    return { path: to.path, query, replace: true }
  }


  // 第三方自动登录：检测 ext_id 参数
  // 先登录，再移除 ext_id 参数重新导航（不带 ext_id 的第二次导航不会再进入此分支）
  if (!to.meta.requiresAdmin && !to.path.startsWith('/admin') && to.query.ext_id) {
    const externalId = (to.query.ext_id as string).trim()
    try {
      const res = await api.post<{ token: string; user: AuthUser }>(
        '/auth/third-party-login',
        { externalId, name: externalId }
      )
      auth.token = res.token
      auth.user  = res.user
      localStorage.setItem('tc_token', res.token)
      localStorage.setItem('tc_user', JSON.stringify(res.user))
    } catch (e) {
      console.warn('[third-party-login] 自动登录失败:', e)
    }
    // 移除 ext_id 参数，第二次进入 beforeEach 时已无 ext_id，不会重入此分支
    const query = { ...to.query }
    delete query.ext_id
    return { path: to.path, query }
  }

  // 根路径：按登录状态分发
  if (to.path === '/') {
    if (auth.adminToken) return '/admin'
    if (auth.token) return '/chat'
    return '/admin/login'
  }

  // 受保护路由未登录：进入对应登录页，保留原站内地址。
  if (to.meta.requiresAuth && !auth.token) {
    return { path: '/login', query: { redirect: to.fullPath } }
  }
  // 管理后台路由统一看 tc_admin_token，与聊天平台 token 无关
  if ((to.meta.requiresAdminOrUser || to.meta.requiresAdmin) && !auth.adminToken) {
    return { path: '/admin/login', query: { redirect: to.fullPath } }
  }

  // 已登录状态下访问 guest 页面
  if (to.meta.guest && to.path === '/login' && auth.token) return '/chat'
  if (to.meta.guest && to.path === '/admin/login' && auth.adminToken) return '/admin'
})

export default router
