<template>
  <div class="min-h-screen flex items-center justify-center bg-base-200">
    <div class="card w-96 bg-base-100 shadow-xl">
      <div class="card-body items-center text-center">
        <span class="loading loading-spinner loading-md text-primary"></span>
        <h1 class="card-title">{{ t('login.oidcSigningIn', '正在登录') }}</h1>
        <p class="text-sm text-base-content/60">{{ t('login.oidcPleaseWait', '请稍候…') }}</p>
        <div v-if="error" class="alert alert-error mt-3 text-sm">{{ error }}</div>
        <RouterLink v-if="error" to="/login" class="btn btn-ghost btn-sm mt-2">
          {{ t('login.backToLogin', '返回登录页') }}
        </RouterLink>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { RouterLink, useRouter } from 'vue-router'
import { useI18n } from 'vue-i18n'
import { api } from '@/composables/api'
import { useApiError } from '@/composables/useApiError'
import { useAuthStore } from '@/stores/auth'
import type { AdminUser, AuthUser } from '@/types'

interface OidcCompletion {
  token: string
  user: AuthUser & AdminUser
  target: 'chat' | 'admin'
  redirect: string
}

const { t } = useI18n()
const { apiErrorMessage } = useApiError()
const router = useRouter()
const auth = useAuthStore()
const error = ref('')

/** 一次性领取 Sabio JWT，并写入现有聊天端或管理端认证存储。 */
onMounted(async () => {
  try {
    const result = await api.post<OidcCompletion>('/auth/oidc/complete', {})
    if (result.target === 'admin') {
      auth.adminToken = result.token
      auth.admin = result.user
      localStorage.setItem('tc_admin_token', result.token)
      localStorage.setItem('tc_admin', JSON.stringify(result.user))
    } else {
      auth.token = result.token
      auth.user = result.user
      localStorage.setItem('tc_token', result.token)
      localStorage.setItem('tc_user', JSON.stringify(result.user))
    }
    await router.replace(result.redirect)
  } catch (exception) {
    error.value = apiErrorMessage(exception)
  }
})
</script>
