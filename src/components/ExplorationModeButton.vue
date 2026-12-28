<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import ExplorationPlanet from './ExplorationPlanet.vue'
import { player, playerState } from '@/core/player'
import { appStore, updateSetting } from '@/core/store'
withDefaults(defineProps<{ overlay?: boolean }>(), { overlay: false })
const enabled = computed(() => playerState.explorationMode)
const launch = ref(0)
const discovering = computed(() => playerState.currentMusic?.meta?._enjoExploration === true)
const title = computed(() => {
  if (!enabled.value) return '开启探索模式'
  if (!discovering.value) return '探索已开启 · 点击关闭'
  const tag = playerState.currentMusic?.meta?._enjoExplorationTag
  return '探索歌曲' + (typeof tag === 'string' && tag ? ' · ' + tag : '') + ' · 点击关闭探索模式'
})
watch(enabled, active => { if (active) launch.value++ })
watch(() => appStore.settings['player.explorationMode'], active => player.setExplorationMode(Boolean(active)), { immediate: true })
function toggle() { const next = !enabled.value; player.setExplorationMode(next); void updateSetting({ 'player.explorationMode': next }) }
</script>
<template>
  <button type="button" class="ms-player-tool ms-icon-btn shrink-0" data-exploration-toggle="true" :style="{ color: enabled ? (overlay ? '#fcd34d' : '#f59e0b') : (overlay ? 'rgba(252,211,77,.55)' : 'rgba(217,119,6,.65)'), background: enabled ? 'rgba(251,191,36,.1)' : undefined }" :title="title" :aria-label="enabled ? '关闭探索模式' : '开启探索模式'" :aria-pressed="enabled" @click="toggle">
    <ExplorationPlanet class="w-[18px] h-[18px]" :launch="launch" :discovering="enabled && discovering" :orbiting="enabled && discovering && playerState.status === 'playing'" />
  </button>
</template>
