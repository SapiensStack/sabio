<template>
  <div class="min-h-screen flex items-center justify-center bg-base-200">
    <div class="card w-96 bg-base-100 shadow-xl">
      <div class="card-body">
        <h2 class="card-title text-2xl justify-center mb-4">{{ t('login.title') }}</h2>

        <!-- 账号密码登录表单 -->
        <form novalidate @submit.prevent="handleLogin">
          <div class="form-control mb-3">
            <label class="label"><span class="label-text">{{ t('login.account') }}</span></label>
            <input v-model="id" type="text" class="input input-bordered" :placeholder="t('login.accountPlaceholder')" />
          </div>
          <div class="form-control mb-5">
            <label class="label"><span class="label-text">{{ t('login.password') }}</span></label>
            <input v-model="password" type="password" class="input input-bordered" />
          </div>
          <div v-if="error" class="alert alert-error mb-4 py-2 text-sm">
            {{ error }}
          </div>
          <button class="btn btn-primary w-full" :class="{ loading }" :disabled="loading || externalBusy">
            {{ t('login.loginBtn') }}
          </button>
        </form>

        <ExternalLogin target="chat" :redirect="redirectTarget" :disabled="loading" @busy="externalBusy = $event" />

        <div class="divider text-xs">{{ t('login.adminHint') }}</div>
        <RouterLink to="/admin/login" class="btn btn-ghost btn-sm">{{ t('login.toAdmin') }}</RouterLink>
      </div>
    </div>

  </div>
</template>

<script setup lang="ts">
import { computed, ref, onMounted } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useAuthStore } from '@/stores/auth'
import { useI18n } from 'vue-i18n'
import { useApiError } from '@/composables/useApiError'
import { getSafeRedirect } from '@/composables/useOidc'
import ExternalLogin from '@/components/ExternalLogin.vue'

const { t } = useI18n()
const { apiErrorMessage } = useApiError()
const route = useRoute()
const router = useRouter()
const auth = useAuthStore()
const redirectTarget = computed(() => getSafeRedirect(route.query.redirect, '/chat'))

// ── 账号密码登录 ──────────────────────────────────────────
const id       = ref<string>('')
const password = ref<string>('')
const loading  = ref<boolean>(false)
const error    = ref<string>('')
const externalBusy = ref(false)

async function handleLogin(): Promise<void> {
  error.value = ''
  loading.value = true
  try {
    if (!id.value.trim()) {
      error.value = t('login.accountRequired')
      return
    }
    if (!password.value) {
      error.value = t('login.passwordRequired')
      return
    }
    await auth.login(id.value.trim(), password.value)
    router.push(redirectTarget.value)
  } catch (e) {
    error.value = apiErrorMessage(e)
  } finally {
    loading.value = false
  }
}

onMounted(() => {
  if (route.query.oidc_error) error.value = t('login.oidcLoginFailed', '第三方登录失败，请重试')
})
</script>
