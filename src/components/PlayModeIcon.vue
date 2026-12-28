<script setup lang="ts">
import { Repeat, Repeat1, Shuffle } from 'lucide-vue-next'
defineProps<{ mode: string }>()
</script>
<template>
  <Repeat1 v-if="mode === 'singleLoop'" :stroke-width="1.65" aria-hidden="true" />
  <Shuffle v-else-if="mode === 'random'" :stroke-width="1.65" aria-hidden="true" />
  <svg v-else-if="mode === 'list'" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 8h15m-4-4 4 4-4 4M4 16h15m-4-4 4 4-4 4" /></svg>
  <Repeat v-else :stroke-width="1.65" aria-hidden="true" />
</template>
