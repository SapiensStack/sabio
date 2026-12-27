import { defineStore } from 'pinia'
import { ref, computed } from 'vue'
import { teamchat } from '@/composables/useTeamchat'
import { api } from '@/composables/api'
import { logoutOidc } from '@/composables/useOidc'
import type { AuthUser, AdminUser, AdminLoginResponse } from '@/types'

/**
 * localStorage key 约定（严格不混用）：
 *   tc_token      — 聊天平台 person JWT
 *   tc_user       — 聊天平台登录用户信息（AuthUser）
 *   tc_admin_token — 管理后台 JWT（admin 或 person scope=admin）
 *   tc_admin      — 管理后台登录用户信息（AdminUser | AuthUser，都有 id/name）
 *                   区分方式：AuthUser 有 kind='person'，AdminUser 没有 kind 字段
 */
export const useAuthStore = defineStore('auth', () => {
  // ── 聊天平台 session ──────────────────────────────────────
  const token = ref<string>(localStorage.getItem('tc_token') ?? '')
  const user = ref<AuthUser | null>(
    JSON.parse(localStorage.getItem('tc_user') ?? 'null') as AuthUser | null
  )

  // ── 管理后台 session ──────────────────────────────────────
  const adminToken = ref<string>(localStorage.getItem('tc_admin_token') ?? '')
  // admin 字段复用 tc_admin，存 AdminUser（admin 登录）或 AuthUser（person 登录）
  const admin = ref<AdminUser | null>(
    JSON.parse(localStorage.getItem('tc_admin') ?? 'null') as AdminUser | null
  )

  // ── computed ──────────────────────────────────────────────

  /** 是否已登录（聊天平台） */
  const isLoggedIn = computed<boolean>(() => !!token.value)

  /** 是否已登录（管理后台） */
  const isAdmin = computed<boolean>(() => !!adminToken.value)

  /**
   * 当前管理后台身份：'admin' | 'person' | null
   * 与聊天平台 tc_token 完全隔离，只看 tc_admin_token 是否存在。
   * 区分方式：AuthUser 有 kind 字段且值为 'person'；AdminUser 没有 kind 字段。
   */
  const adminViewerKind = computed<'admin' | 'person' | null>(() => {
    if (!adminToken.value) return null
    return (admin.value as (AdminUser & { kind?: string }) | null)?.kind === 'person'
      ? 'person'
      : 'admin'
  })

  /**
   * 管理后台当前登录用户信息（id / name），admin 和 person 共用。
   * 组件取名字用 auth.adminUser?.name，取 ID 用 auth.adminUser?.id。
   */
  const adminUser = computed(() => admin.value as (AdminUser & { id: string; name: string; default_company_id?: string | null }) | null)

  // ── actions ───────────────────────────────────────────────

  /** 聊天平台登录（通过 SDK，只影响聊天平台 session） */
  async function login(id: string, password: string): Promise<void> {
    const userInfo = await teamchat.login(id, password)
    const jwt = teamchat.currentToken!
    token.value = jwt
    user.value = userInfo as AuthUser
    localStorage.setItem('tc_token', jwt)
    localStorage.setItem('tc_user', JSON.stringify(userInfo))
  }

  /** 管理后台登录（支持 admin 账号和 person 账号，只影响管理后台 session） */
  async function adminLogin(id: string, password: string): Promise<void> {
    const res = await api.post<AdminLoginResponse>('/admin/auth/login', { id, password })
    adminToken.value = res.token
    localStorage.setItem('tc_admin_token', res.token)
    // admin 和 person 都存到 tc_admin，区分靠 kind 字段
    const info = res.kind === 'admin' ? res.admin! : res.user!
    admin.value = info as AdminUser
    localStorage.setItem('tc_admin', JSON.stringify(info))
  }

  /** 聊天平台退出（只清聊天平台 session） */
  async function logout(): Promise<void> {
    teamchat.disconnect()
    token.value = ''
    user.value = null
    localStorage.removeItem('tc_token')
    localStorage.removeItem('tc_user')
    for (const key of Object.keys(localStorage)) {
      if (key.startsWith('tc_draft:')) localStorage.removeItem(key)
    }
    await logoutOidc('chat')
  }

  /** 管理后台退出（只清管理后台 session） */
  async function adminLogout(): Promise<void> {
    adminToken.value = ''
    admin.value = null
    localStorage.removeItem('tc_admin_token')
    localStorage.removeItem('tc_admin')
    await logoutOidc('admin')
  }

  return {
    token, adminToken, user, admin, adminUser,
    isLoggedIn, isAdmin, adminViewerKind,
    login, adminLogin, logout, adminLogout,
  }
})
