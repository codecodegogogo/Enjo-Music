<script setup lang="ts">
import PlayModeIcon from '@/components/PlayModeIcon.vue'
import { computed, onUnmounted, ref } from 'vue'
import { player, playerState } from '@/core/player'
import { updateSetting } from '@/core/store'
import type { PlayMode } from '@/types/lx'

const props = withDefaults(
  defineProps<{
    variant?: 'bar' | 'detail' | 'stage'
  }>(),
  {
    variant: 'bar',
  },
)

const hintVisible = ref(false)
let hintTimer: number | null = null

const normalizedMode = computed<Exclude<PlayMode, 'none'>>(() => {
  if (
    playerState.playMode === 'listLoop' ||
    playerState.playMode === 'singleLoop' ||
    playerState.playMode === 'random' ||
    playerState.playMode === 'list'
  ) {
    return playerState.playMode
  }
  return 'listLoop'
})

const modeMeta = computed(() => {
  switch (normalizedMode.value) {
    case 'listLoop':
      return { label: '列表循环' }
    case 'singleLoop':
      return { label: '单曲循环' }
    case 'random':
      return { label: '随机播放' }
    case 'list':
      return { label: '顺序播放' }
  }
})

const buttonClass = computed(() => 'ms-player-tool ms-icon-btn' + (props.variant === 'bar' ? ' ms-player-tool--compact' : ' ms-player-tool--overlay'))
const iconClass = computed(() => props.variant === 'bar' ? 'w-4 h-4' : 'w-[18px] h-[18px]')

function handleCycle() {
  const next = player.cyclePlayMode()
  void updateSetting({ 'player.togglePlayMethod': next })

  hintVisible.value = true
  if (hintTimer) window.clearTimeout(hintTimer)
  hintTimer = window.setTimeout(() => {
    hintVisible.value = false
  }, 1200)
}

onUnmounted(() => {
  if (hintTimer) window.clearTimeout(hintTimer)
})
</script>

<template>
  <div class="relative inline-flex items-center justify-center">
    <button
      type="button"
      :class="buttonClass"
      :title="`${modeMeta.label}（点击切换播放模式）`"
      :aria-label="`${modeMeta.label}（点击切换播放模式）`"
      @click="handleCycle"
    >
      <PlayModeIcon :mode="normalizedMode" :class="iconClass" />
    </button>

    <Transition name="popover-pop">
      <div
        v-if="hintVisible"
        class="absolute bottom-full left-1/2 -translate-x-1/2 mb-2 px-2.5 py-[3px] rounded-[7px] text-[11px] font-medium whitespace-nowrap pointer-events-none z-40"
        :class="
          props.variant === 'bar'
            ? 'ms-popover-panel text-[var(--ms-text)]'
            : 'bg-black/75 border border-white/15 text-white backdrop-blur-md shadow-lg'
        "
      >
        {{ modeMeta.label }}
      </div>
    </Transition>
  </div>
</template>
