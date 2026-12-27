<template>
  <ChatWindow kind="direct" :peerId="(route.params.id as string)" :key="`direct:${route.params.id}`" />
</template>

<script setup lang="ts">
import { useRoute } from 'vue-router'
import ChatWindow from '@/components/ChatWindow.vue'
const route = useRoute()
</script>
