<script setup lang="ts">
import { computed, onUnmounted, ref } from 'vue'
import { Repeat, Repeat1, Shuffle } from 'lucide-vue-next'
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

const buttonClass = computed(() => {
  if (props.variant === 'detail') {
    return 'w-9 h-9 rounded-full flex items-center justify-center text-white/75 hover:text-white hover:bg-white/[0.1] transition-all active:scale-90'
  }
  if (props.variant === 'stage') {
    return 'w-8 h-8 rounded-full flex items-center justify-center text-white/72 hover:text-white hover:bg-white/[0.1] transition-colors'
  }
  return 'ms-icon-btn w-8 h-8 text-[var(--ms-muted)] hover:text-[var(--ms-text)]'
})

const iconClass = computed(() => {
  if (props.variant === 'detail') return 'w-[16px] h-[16px]'
  if (props.variant === 'stage') return 'w-[14.5px] h-[14.5px]'
  return 'w-[15px] h-[15px]'
})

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
      <Repeat v-if="normalizedMode === 'listLoop'" :class="iconClass" />
      <Repeat1 v-else-if="normalizedMode === 'singleLoop'" :class="iconClass" />
      <Shuffle v-else-if="normalizedMode === 'random'" :class="iconClass" />
      <!-- QQ Music style Sequential Play (顺序播放) icon -->
      <svg
        v-else
        :class="iconClass"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        stroke-width="2"
        stroke-linecap="round"
        stroke-linejoin="round"
        aria-hidden="true"
      >
        <path d="M4 8h15" />
        <path d="m15 4 4 4-4 4" />
        <path d="M4 16h15" />
        <path d="m15 12 4 4-4 4" />
      </svg>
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
