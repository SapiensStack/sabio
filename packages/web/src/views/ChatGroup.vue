<template>
  <ChatWindow kind="group" :peerId="(route.params.id as string)" :key="`group:${route.params.id}`" />
</template>

<script setup lang="ts">
import { useRoute } from 'vue-router'
import ChatWindow from '@/components/ChatWindow.vue'
const route = useRoute()
</script>
