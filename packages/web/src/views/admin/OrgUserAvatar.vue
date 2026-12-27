<template>
  <div
    class="rounded-full bg-base-300 flex items-center justify-center overflow-hidden shrink-0 font-semibold text-base-content/70"
    :class="sizeClass"
  >
    <img v-if="user.avatar" :src="user.avatar" class="w-full h-full object-cover" :alt="user.name" />
    <span v-else class="leading-none" :class="textClass">{{ initial }}</span>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import type { OrgMember } from '@/types'

const props = defineProps<{
  user: OrgMember
  size?: 'sm' | 'md'
}>()

const sizeClass = computed(() => props.size === 'md' ? 'w-8 h-8' : 'w-6 h-6')
const textClass = computed(() => props.size === 'md' ? 'text-xs' : 'text-[10px]')
const initial   = computed(() => props.user.name?.charAt(0)?.toUpperCase() ?? '?')
</script>
