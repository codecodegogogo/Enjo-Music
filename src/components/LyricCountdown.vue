<script setup lang="ts">
import { computed } from 'vue'
import { playerState } from '@/core/player'

const props = defineProps<{ start: number; end: number }>()
const remaining = computed(() => {
  const now = playerState.currentTime * 1000 + playerState.lyricOffsetMs
  const duration = Math.min(4000, props.end - props.start)
  return (props.end - now) * 4 / duration
})
</script>

<template>
  <span class="inline-flex items-center gap-[0.32em] h-[1.28em]" aria-label="等待歌词">
    <span
      v-for="dot in 4"
      :key="dot"
      class="w-[0.32em] h-[0.32em] rounded-full bg-white"
      :style="{ opacity: Math.min(1, Math.max(0, (remaining - dot + 1) * 2)) }"
    />
  </span>
</template>
