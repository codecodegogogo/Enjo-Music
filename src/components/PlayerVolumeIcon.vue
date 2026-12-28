<script setup lang="ts">
import { Volume1, Volume2, VolumeX } from 'lucide-vue-next'
defineProps<{ volume: number; muted?: boolean }>()
</script>
<template>
  <VolumeX v-if="muted || volume === 0" :stroke-width="1.65" aria-hidden="true" />
  <Volume1 v-else-if="volume < .45" :stroke-width="1.65" aria-hidden="true" />
  <Volume2 v-else :stroke-width="1.65" aria-hidden="true" />
</template>
