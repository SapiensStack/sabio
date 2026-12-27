<template>
  <RouterView />
  <AppToast v-if="!route.matched.some(record => record.path === '/embed/chat')" />
</template>

<script setup lang="ts">
import { RouterView, useRoute } from 'vue-router'
import AppToast from '@/components/AppToast.vue'
import { useClientSettings } from '@/composables/useClientSettings'

const route = useRoute()

// 全局激活主题监听，确保登录页等所有页面都能生效主题
useClientSettings()
</script>
