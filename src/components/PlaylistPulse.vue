<script setup lang="ts">
import { playerState } from '@/core/player'
import { appStore } from '@/core/store'
defineProps<{ listId: string }>()
</script>

<template>
  <span v-if="playerState.currentMusic && playerState.queueListId === listId"
    class="playlist-pulse" :class="{ 'is-moving': playerState.status === 'playing' && !appStore.reduceEffects }"
    :title="playerState.status === 'playing' ? '正在播放' : '当前播放歌单'"
    role="img" :aria-label="playerState.status === 'playing' ? '正在播放' : '当前播放歌单'">
    <i /><i /><i />
  </span>
</template>

<style scoped>
.playlist-pulse { display: inline-flex; align-items: center; justify-content: center; gap: 2px; width: 16px; height: 16px; flex-shrink: 0; color: var(--ms-accent); }
.playlist-pulse i { width: 2px; height: 12px; border-radius: 2px; background: currentColor; transform: scaleY(.35); }
.playlist-pulse i:nth-child(2) { transform: scaleY(.7); }
.playlist-pulse.is-moving i { animation: playlist-beat .8s ease-in-out infinite alternate; }
.playlist-pulse.is-moving i:nth-child(2) { animation-delay: -.3s; }
.playlist-pulse.is-moving i:nth-child(3) { animation-delay: -.6s; }
@keyframes playlist-beat { from { transform: scaleY(.25); } to { transform: scaleY(1); } }
@media (prefers-reduced-motion: reduce) { .playlist-pulse.is-moving i { animation: none; } }
</style>
