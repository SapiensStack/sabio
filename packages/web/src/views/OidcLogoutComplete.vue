<template>
  <div class="min-h-screen flex items-center justify-center bg-base-200">
    <span class="loading loading-spinner loading-md text-primary"></span>
  </div>
</template>

<script setup lang="ts">
import { onMounted } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { api } from '@/composables/api'

const route = useRoute()
const router = useRouter()

/** 校验 Provider 返回的 logout state，再进入对应登录页。 */
onMounted(async () => {
  const state = typeof route.query.state === 'string' ? route.query.state : ''
  const result = await api.post<{ redirect: string }>('/auth/oidc/logout-complete', { state })
    .catch(() => ({ redirect: '/login' }))
  await router.replace(result.redirect)
})
</script>
