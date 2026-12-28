<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { Heart } from 'lucide-vue-next'
import { appStore, toggleLoveMusic } from '@/core/store'
import type { MusicInfo } from '@/types/lx'
const props = withDefaults(defineProps<{ music: MusicInfo | null; overlay?: boolean; compact?: boolean }>(), { overlay: false, compact: false })
const loved = computed(() => Boolean(props.music && appStore.loveIds.has(props.music.id)))
const celebrating = ref(false)
const animationKey = ref(0)
watch([() => props.music?.id, loved], ([id, active], [previousId, previousActive]) => {
  if (id === previousId && active && !previousActive) { celebrating.value = true; animationKey.value++ }
  else if (id !== previousId || !active) celebrating.value = false
})
</script>
<template>
  <button type="button" class="relative ms-player-tool ms-icon-btn shrink-0" :class="{ 'ms-player-tool--overlay': overlay, 'ms-player-tool--compact': compact }" :data-active="loved" :disabled="!music" :title="loved ? '取消收藏' : '收藏'" :aria-label="loved ? '取消收藏' : '收藏'" :aria-pressed="loved" @click.stop="music && toggleLoveMusic(music)">
    <span v-if="celebrating" :key="animationKey" class="heart-particles absolute inset-0 pointer-events-none" aria-hidden="true"><i /><i /><i /><span class="heart-ring" /></span>
    <Heart :key="animationKey" :class="[compact ? 'w-4 h-4' : 'w-[18px] h-[18px]', loved ? 'fill-current' : '', celebrating ? 'heart-celebrate' : '']" @animationend="celebrating = false" />
  </button>
</template>
<style scoped>
.heart-celebrate { animation: heart-celebrate 720ms cubic-bezier(.2,.8,.2,1); }
.heart-ring { position: absolute; inset: 4px; border: 1.5px solid currentColor; border-radius: 50%; animation: heart-ring 680ms ease-out both; }
.heart-particles i { position: absolute; left: 50%; top: 50%; width: 4px; height: 4px; border-radius: 50%; background: currentColor; animation: heart-particle 700ms ease-out both; --particle-x: -22px; --particle-y: -18px; }
.heart-particles i:nth-child(2) { --particle-x: 21px; --particle-y: -21px; }
.heart-particles i:nth-child(3) { --particle-x: 17px; --particle-y: 20px; }
@keyframes heart-celebrate { 0% { transform: scale(.65); } 40% { transform: scale(1.65); } 70% { transform: scale(.9); } 100% { transform: scale(1); } }
@keyframes heart-ring { 0% { transform: scale(.4); opacity: .8; } 100% { transform: scale(1.9); opacity: 0; } }
@keyframes heart-particle { 0% { transform: translate(-50%, -50%) scale(.5); opacity: 0; } 25% { opacity: .85; } 100% { transform: translate(var(--particle-x), var(--particle-y)) scale(.4); opacity: 0; } }
@media (prefers-reduced-motion: reduce) {
  .heart-celebrate, .heart-ring, .heart-particles i { animation: none; }
  .heart-particles { display: none; }
}
:global(html.reduce-effects) .heart-celebrate { animation: none; }
:global(html.reduce-effects) .heart-particles { display: none; }
</style>
