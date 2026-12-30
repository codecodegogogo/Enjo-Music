<script setup lang="ts">
import PlayerVolumeIcon from '@/components/PlayerVolumeIcon.vue'
import PlayerTransportIcon from '@/components/PlayerTransportIcon.vue'
import DesktopLyricButton from '@/components/DesktopLyricButton.vue'
import FavoriteButton from '@/components/FavoriteButton.vue'
import CommentButton from '@/components/CommentButton.vue'
import CurrentSongMenu from '@/components/CurrentSongMenu.vue'
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import {
  ListMusic,
  ChevronUp,
  Music,
  Loader2,
} from 'lucide-vue-next'
import PlayModeButton from '@/components/PlayModeButton.vue'
import ExplorationModeButton from '@/components/ExplorationModeButton.vue'
import GlassLayer from '@/components/liquid-glass/GlassLayer.vue'
import { followGlass, type GlassOptics } from '@/components/liquid-glass/glass-layer'
import { formatPlayTime } from '@/shims/utils-index'
import QualityButton from '@/components/QualityButton.vue'
import { player, playerState } from '@/core/player'
import {
  appStore,
  triggerGlobalSearch,
  updateSetting,
} from '@/core/store'

const props = withDefaults(defineProps<{ stage?: boolean }>(), { stage: false })
const songMenu = ref<InstanceType<typeof CurrentSongMenu>>()
const isLiquidGlass = computed(() => !props.stage && appStore.uiStyle === 'liquid-glass')
const playbarHostRef = ref<HTMLElement | null>(null)
let glassRefreshTimer: number | null = null

const PLAYBAR_OPTICS: GlassOptics = {
  outlineColor: '#000000',
  outlineAlpha: 0.1,
  outlineWidth: 0.8,
  frostMix: 0.82,
  frostEdge: 0.52,
  clearBlur: 18,
  clearBlurEdge: 26,
  refraction: 0.38,
  bendDepth: 0.58,
  dispersion: 0.05,
  inner: 0.2,
  reflection: 0.22,
  caustic: 0.12,
  rim: 0.58,
  mirror: 0.14,
  saturation: 1.4,
  shadow: 1.25,
  shadowSoftness: 2.6,
  shadowOffset: 1.15,
  shadowFlush: false,
  dark: {
    tint: 0.84,
    tintColor: '#191a20',
    outlineColor: '#ffffff',
    outlineAlpha: 0.14,
  },
}

const VOLUME_POPOVER_OPTICS: GlassOptics = {
  outlineColor: '#000000',
  outlineAlpha: 0.1,
  outlineWidth: 0.8,
  frostMix: 0.84,
  frostEdge: 0.54,
  clearBlur: 18,
  clearBlurEdge: 24,
  refraction: 0.34,
  bendDepth: 0.55,
  dispersion: 0.04,
  inner: 0.18,
  reflection: 0.18,
  caustic: 0.1,
  rim: 0.54,
  mirror: 0.14,
  saturation: 1.32,
  shadow: 1.2,
  shadowSoftness: 2.5,
  shadowOffset: 1.1,
  shadowFlush: false,
  dark: {
    tint: 0.86,
    tintColor: '#1b1c22',
    outlineColor: '#ffffff',
    outlineAlpha: 0.15,
  },
}

function scheduleGlassRefresh() {
  if (!isLiquidGlass.value) return
  const trigger = () => {
    playbarHostRef.value?.dispatchEvent(new Event('glass-measure'))
  }
  void nextTick(trigger)
  if (glassRefreshTimer) window.clearTimeout(glassRefreshTimer)
  glassRefreshTimer = window.setTimeout(() => {
    glassRefreshTimer = null
    trigger()
  }, 180)
}

watch(
  () => [
    appStore.activeTab,
    appStore.activeListId,
    appStore.resolvedTheme,
    appStore.vibrancy,
    appStore.uiStyle,
  ],
  () => {
    scheduleGlassRefresh()
  },
)

const isDraggingProgress = ref(false)
const dragProgressValue = ref(0)
const volumePopoverOpen = ref(false)
const volumePopoverRef = ref<HTMLElement | null>(null)


const wheelHintVisible = ref(false)
let wheelHintTimer: number | null = null

// Independent marquee tracking for fixed-width Title & Artist lines
const MARQUEE_GAP_PX = 28

const titleViewportRef = ref<HTMLElement | null>(null)
const titleMeasureRef = ref<HTMLElement | null>(null)
const isTitleOverflowing = ref(false)
const titleShiftPx = ref(0)
const titleDurationSec = ref(8)

const artistViewportRef = ref<HTMLElement | null>(null)
const artistMeasureRef = ref<HTMLElement | null>(null)
const isArtistOverflowing = ref(false)
const artistShiftPx = ref(0)
const artistDurationSec = ref(8)

let textResizeObserver: ResizeObserver | null = null

const subtitleText = computed(() => {
  if (playerState.status !== 'error' && playerState.statusText) {
    return playerState.statusText
  }
  if (playerState.status !== 'error' && playerState.explorationStatusText) {
    return playerState.explorationStatusText
  }
  return playerState.currentMusic?.singer || '未知歌手'
})
let explorationNoticeTimer: ReturnType<typeof setTimeout> | undefined
watch(() => [subtitleText.value, playerState.explorationStatusText, playerState.explorationPending, playerState.status], () => {
  clearTimeout(explorationNoticeTimer)
  const notice = playerState.explorationStatusText
  if (!notice || playerState.explorationPending || playerState.status === 'error' || subtitleText.value !== notice) return
  explorationNoticeTimer = setTimeout(() => {
    if (playerState.explorationStatusText === notice) playerState.explorationStatusText = ''
  }, 5000)
}, { immediate: true })

function measureMarquee(
  viewport: HTMLElement | null,
  measure: HTMLElement | null,
): { overflowing: boolean; shift: number; duration: number } {
  if (!viewport || !measure || !playerState.currentMusic) {
    return { overflowing: false, shift: 0, duration: 8 }
  }
  const viewportW = viewport.clientWidth
  const textW = Math.ceil(measure.scrollWidth)
  if (viewportW > 0 && textW - viewportW > 2) {
    const shift = textW + MARQUEE_GAP_PX
    const duration = Math.max(5.5, Math.min(26, Number((shift / 28).toFixed(2))))
    return { overflowing: true, shift, duration }
  }
  return { overflowing: false, shift: 0, duration: 8 }
}

function updateMarquees() {
  const t = measureMarquee(titleViewportRef.value, titleMeasureRef.value)
  isTitleOverflowing.value = t.overflowing
  titleShiftPx.value = t.shift
  titleDurationSec.value = t.duration

  const a = measureMarquee(artistViewportRef.value, artistMeasureRef.value)
  isArtistOverflowing.value = a.overflowing
  artistShiftPx.value = a.shift
  artistDurationSec.value = a.duration
}

watch(
  () => [
    playerState.currentMusic?.id,
    playerState.currentMusic?.name,
    subtitleText.value,
  ],
  async () => {
    await nextTick()
    updateMarquees()
  },
)

const displayedProgress = computed(() =>
  isDraggingProgress.value ? dragProgressValue.value : playerState.currentTime,
)

const progressPercent = computed(() => {
  if (!playerState.duration || playerState.duration <= 0) return 0
  return Math.min(100, Math.max(0, (displayedProgress.value / playerState.duration) * 100))
})

const effectiveVolume = computed(() => (playerState.isMute ? 0 : playerState.volume))
const volumePercent = computed(() => Math.round(effectiveVolume.value * 100))

function onSeekInput(e: Event) {
  isDraggingProgress.value = true
  dragProgressValue.value = Number((e.target as HTMLInputElement).value)
}

function onSeekCommit(e: Event) {
  const val = Number((e.target as HTMLInputElement).value)
  isDraggingProgress.value = false
  player.seek(val)
}

function onVolumeInput(e: Event) {
  const val = Number((e.target as HTMLInputElement).value)
  player.setVolume(val)
}

function onVolumeCommit() {
  void updateSetting({ 'player.volume': playerState.volume, 'player.isMute': playerState.isMute })
}

function onSpeakerWheel(e: WheelEvent) {
  e.preventDefault()
  const step = e.deltaY < 0 ? 0.05 : -0.05
  const base = playerState.isMute ? 0 : playerState.volume
  const next = Math.round(Math.max(0, Math.min(1, base + step)) * 100) / 100
  player.setVolume(next)
  onVolumeCommit()

  wheelHintVisible.value = true
  if (wheelHintTimer) window.clearTimeout(wheelHintTimer)
  wheelHintTimer = window.setTimeout(() => {
    wheelHintVisible.value = false
  }, 1100)
}

function handleDocumentClick(e: MouseEvent) {
  if (
    volumePopoverOpen.value &&
    volumePopoverRef.value &&
    !volumePopoverRef.value.contains(e.target as Node)
  ) {
    volumePopoverOpen.value = false
  }
}

onMounted(() => {
  document.addEventListener('mousedown', handleDocumentClick)
  if (typeof ResizeObserver !== 'undefined') {
    textResizeObserver = new ResizeObserver(() => {
      updateMarquees()
    })
    if (titleViewportRef.value) textResizeObserver.observe(titleViewportRef.value)
    if (artistViewportRef.value) textResizeObserver.observe(artistViewportRef.value)
  }
  void nextTick().then(() => updateMarquees())
})

watch([titleViewportRef, artistViewportRef], ([tEl, aEl], [prevT, prevA]) => {
  if (!textResizeObserver) return
  if (prevT) textResizeObserver.unobserve(prevT)
  if (prevA) textResizeObserver.unobserve(prevA)
  if (tEl) textResizeObserver.observe(tEl)
  if (aEl) textResizeObserver.observe(aEl)
  void nextTick().then(() => updateMarquees())
})

onUnmounted(() => {
  clearTimeout(explorationNoticeTimer)
  document.removeEventListener('mousedown', handleDocumentClick)
  if (textResizeObserver) {
    textResizeObserver.disconnect()
    textResizeObserver = null
  }
  if (wheelHintTimer) window.clearTimeout(wheelHintTimer)
  if (glassRefreshTimer) window.clearTimeout(glassRefreshTimer)
})
</script>

<template>
  <footer
    :class="
      stage
        ? 'playbar-stage relative z-20 w-full h-[84px] px-5 select-none'
        : isLiquidGlass
        ? 'absolute bottom-3 left-4 right-4 z-20 pointer-events-none flex justify-center select-none'
        : 'absolute bottom-0 left-0 right-0 z-20 h-[84px] px-5 ms-glass-edge border-t border-[var(--ms-hairline)] select-none'
    "
  >
    <!-- Outer wrapper in Liquid Glass holds the real-time frosted backdrop OUTSIDE data-glass-host's isolation:isolate Backdrop Root -->
    <div
      :class="
        isLiquidGlass
          ? 'pointer-events-auto relative w-full max-w-[1040px] h-[74px] rounded-[26px]'
          : 'h-full w-full'
      "
    >
      <div
        v-if="isLiquidGlass"
        aria-hidden="true"
        class="pointer-events-none absolute inset-0 rounded-[26px] bg-white/76 dark:bg-[#191a20]/80 backdrop-blur-2xl backdrop-saturate-[180%] shadow-[0_14px_38px_-10px_rgba(0,0,0,0.22)] dark:shadow-[0_18px_44px_-10px_rgba(0,0,0,0.58)] ring-1 ring-inset ring-black/[0.08] dark:ring-white/[0.12]"
      />
      <div
        ref="playbarHostRef"
        :data-glass-host="isLiquidGlass ? '' : undefined"
        :data-glass-playbar="isLiquidGlass ? 'true' : undefined"
        :class="
          isLiquidGlass
            ? 'relative z-[1] w-full h-full px-4 rounded-[26px]'
            : 'h-full w-full'
        "
      >
        <!-- First child MUST be GlassLayer when liquid-glass style is active -->
        <GlassLayer
          backdrop=".ms-workspace-shell"
          v-if="isLiquidGlass"
          material="tinted"
          surface="hybrid"
          floating
          :tint="0.86"
          :blur="18"
          :swell="false"
          :rest-height="74"
          :optics="PLAYBAR_OPTICS"
        />

        <div class="playbar-layout relative z-[1] h-full">
        <!-- Left: Cover + Flexible Independent Scrolling Title/Artist -->
        <div class="playbar-track min-w-0 flex items-center gap-2">
          <template v-if="!playerState.currentMusic">
            <div
              class="bg-[var(--ms-hover)] flex items-center justify-center shrink-0"
              :class="isLiquidGlass ? 'w-[46px] h-[46px] rounded-[12px]' : 'w-12 h-12 rounded-[8px]'"
            >
              <Music class="w-[18px] h-[18px] text-[var(--ms-faint)]" />
            </div>
            <span class="text-[13px] text-[var(--ms-muted)] truncate pl-3">未在播放</span>
          </template>

          <template v-else>
            <div
              class="group flex items-center gap-3 min-w-0 flex-1 text-left cursor-pointer"
              role="group"
              aria-label="正在播放"
              title="打开正在播放"
              @click="appStore.showPlayDetail = true"
              @contextmenu.prevent.stop="songMenu?.open($event)"
            >
              <!-- Album Cover -->
              <div
                data-playbar-cover="true"
                class="relative overflow-hidden shrink-0 bg-[var(--ms-hover)] flex items-center justify-center transition-transform duration-200 ease-out group-hover:scale-[1.04] group-active:scale-[0.93]"
                :class="isLiquidGlass ? 'w-[46px] h-[46px] rounded-[12px]' : 'w-12 h-12 rounded-[8px]'"
                style="box-shadow: 0 2px 8px var(--ms-card-shade)"
              >
                <img
                  v-if="playerState.cachedPicUrl || playerState.picUrl"
                  :src="playerState.cachedPicUrl || playerState.picUrl"
                  alt="cover"
                  class="w-full h-full object-cover"
                />
                <Music v-else class="w-[18px] h-[18px] text-[var(--ms-faint)]" />
                <div
                  class="absolute inset-0 bg-black/38 opacity-0 group-hover:opacity-100 flex items-center justify-center transition-opacity duration-150"
                >
                  <ChevronUp class="w-[18px] h-[18px] text-white translate-y-0.5 group-hover:translate-y-0 transition-transform duration-200" />
                </div>
              </div>

              <!-- Two-Row Track Meta expands into available space, up to the marked title width -->
              <div class="relative flex-1 min-w-0 max-w-[220px] flex flex-col justify-center gap-0.5">
                <!-- Row 1: Song Title (independent marquee on overflow) -->
                <div
                  ref="titleViewportRef"
                  class="relative w-full overflow-hidden whitespace-nowrap leading-[1.3]"
                  :class="isTitleOverflowing ? 'playbar-marquee-mask' : ''"
                >
                  <div
                    :key="`t-${playerState.currentMusic.id}-${playerState.currentMusic.name}`"
                    class="inline-flex items-baseline whitespace-nowrap"
                    :class="isTitleOverflowing ? 'playbar-marquee-track' : ''"
                    :style="
                      isTitleOverflowing
                        ? {
                            '--marquee-shift': `${titleShiftPx}px`,
                            '--marquee-duration': `${titleDurationSec}s`,
                          }
                        : undefined
                    "
                  >
                    <span
                      ref="titleMeasureRef"
                      class="text-[13.5px] font-semibold text-[var(--ms-text)] group-hover:opacity-85 transition-opacity whitespace-nowrap"
                    >
                      {{ playerState.currentMusic.name }}
                    </span>
                    <span
                      v-if="isTitleOverflowing"
                      aria-hidden="true"
                      class="text-[13.5px] font-semibold text-[var(--ms-text)] group-hover:opacity-85 transition-opacity whitespace-nowrap"
                      :style="{ paddingLeft: `${MARQUEE_GAP_PX}px` }"
                    >
                      {{ playerState.currentMusic.name }}
                    </span>
                  </div>
                </div>

                <!-- Row 2: Singer or Buffering Status (independent marquee on overflow) -->
                <div
                  class="relative w-full min-w-0 flex items-center gap-1.5 whitespace-nowrap leading-[1.3]"
                >
                  <div
                    ref="artistViewportRef"
                    class="relative min-w-0 flex-[0_1_auto] overflow-hidden whitespace-nowrap"
                  >
                    <div
                      :key="`a-${playerState.currentMusic.id}-${subtitleText}`"
                      class="inline-flex items-baseline whitespace-nowrap"
                      :class="isArtistOverflowing ? 'playbar-marquee-track' : ''"
                      :style="
                        isArtistOverflowing
                          ? {
                              '--marquee-shift': `${artistShiftPx}px`,
                              '--marquee-duration': `${artistDurationSec}s`,
                            }
                          : undefined
                      "
                    >
                      <span
                        v-if="!playerState.currentMusic || subtitleText !== playerState.currentMusic.singer"
                        ref="artistMeasureRef"
                        class="text-[12px] font-normal text-[var(--ms-muted)] whitespace-nowrap"
                      >
                        {{ subtitleText }}
                      </span>
                      <button
                        v-else
                        ref="artistMeasureRef"
                        type="button"
                        class="text-[12px] font-normal text-[var(--ms-muted)] whitespace-nowrap hover:text-[var(--ms-accent)] focus-visible:text-[var(--ms-accent)] outline-none transition-colors cursor-pointer"
                        :title="`搜索歌手：${playerState.currentMusic.singer}`"
                        :aria-label="`搜索歌手：${playerState.currentMusic.singer}`"
                        @click.stop="triggerGlobalSearch(playerState.currentMusic.singer)"
                      >
                        {{ subtitleText }}
                      </button>
                      <span
                        v-if="isArtistOverflowing"
                        aria-hidden="true"
                        class="text-[12px] font-normal text-[var(--ms-muted)] whitespace-nowrap"
                        :style="{ paddingLeft: `${MARQUEE_GAP_PX}px` }"
                      >
                        {{ subtitleText }}
                      </span>
                    </div>
                  </div>

                  <QualityButton :overlay="stage" class="pl-1" />
                </div>
              </div>
            </div>
          </template>
        </div>

        <!-- Center: Focused Transport Controls + Glowing Comet Scrubber -->
        <div class="playbar-transport w-full min-w-0 flex flex-col items-center justify-center gap-1">
          <div class="flex items-center justify-center">
            <div class="flex items-center justify-center gap-3">
              <!-- Previous (Double Left-Pointing Solid Arrows) -->
              <button
                type="button"
                class="ms-icon-btn w-9 h-9 text-[var(--ms-text)] cursor-pointer"
                title="上一首"
                aria-label="上一首"
                @click="player.prev()"
              >
                <PlayerTransportIcon action="previous" class="w-5 h-5" />
              </button>

              <!-- Play / Pause (Clean bold rounded bars / triangle) -->
              <button
                type="button"
                class="ms-icon-btn w-11 h-11 text-[var(--ms-text)] cursor-pointer"
                title="播放 / 暂停 (Space)"
                aria-label="播放 / 暂停"
                @click="player.togglePlay()"
              >
                <Loader2 v-if="playerState.status === 'loading'" class="w-6 h-6 animate-spin" />
                <PlayerTransportIcon action="pause" v-else-if="playerState.status === 'playing'" class="w-7 h-7" />
                <PlayerTransportIcon action="play" v-else class="w-7 h-7 ml-0.5" />
              </button>

              <!-- Next (Double Right-Pointing Solid Arrows) -->
              <button
                type="button"
                class="ms-icon-btn w-9 h-9 text-[var(--ms-text)] cursor-pointer"
                title="下一首"
                aria-label="下一首"
                @click="player.next()"
              >
                <PlayerTransportIcon action="next" class="w-5 h-5" />
              </button>
            </div>

          </div>

          <!-- Scrubber Row -->
          <div class="w-full flex items-center gap-2.5">
            <span class="w-[34px] text-right text-[11px] tnum text-[var(--ms-faint)] shrink-0">
              {{ formatPlayTime(displayedProgress) }}
            </span>

            <div class="group relative flex-1 h-[14px] flex items-center">
              <!-- Track -->
              <div
                class="relative w-full h-[4px] group-hover:h-[5.5px] rounded-full bg-[var(--ms-press)] transition-all duration-150"
              >
                <!-- Filled progress (Accent comet trail while playing) -->
                <div
                  class="absolute inset-y-0 left-0 rounded-full transition-[width] duration-75"
                  :style="{
                    width: progressPercent + '%',
                    background:
                      playerState.status === 'playing'
                        ? 'linear-gradient(90deg, color-mix(in srgb, var(--ms-accent) 42%, transparent), var(--ms-accent))'
                        : 'color-mix(in srgb, var(--ms-text) 72%, transparent)',
                  }"
                />
                <!-- Ambient Soft Comet Glow + White Playhead Spark while playing -->
                <div
                  v-if="playerState.status === 'playing' && progressPercent > 0.4"
                  class="absolute top-1/2 -translate-y-1/2 -translate-x-1/2 pointer-events-none group-hover:opacity-0 transition-opacity"
                  :style="{ left: progressPercent + '%' }"
                >
                  <div
                    class="absolute -top-5 -left-6 w-12 h-8 rounded-full blur-md opacity-45"
                    :style="{ background: 'var(--ms-accent)' }"
                  />
                  <div
                    class="relative w-[6px] h-[6px] rounded-full bg-white"
                    :style="{ boxShadow: '0 0 10px 2px var(--ms-accent)' }"
                  />
                </div>
                <!-- Hover/Drag Knob -->
                <div
                  class="absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-[12px] h-[12px] rounded-full bg-[var(--ms-text)] shadow-md pointer-events-none opacity-0 scale-75 group-hover:opacity-100 group-hover:scale-100 transition-all duration-150"
                  :class="isDraggingProgress ? '!opacity-100 !scale-100' : ''"
                  :style="{ left: progressPercent + '%' }"
                />
              </div>

              <input
                type="range"
                min="0"
                :max="playerState.duration || 100"
                step="0.2"
                :value="displayedProgress"
                :disabled="!playerState.currentMusic"
                aria-label="播放进度"
                class="absolute inset-0 w-full h-full opacity-0 cursor-pointer disabled:cursor-default"
                @input="onSeekInput"
                @change="onSeekCommit"
              />
            </div>

            <span class="w-[34px] text-left text-[11px] tnum text-[var(--ms-faint)] shrink-0">
              {{ formatPlayTime(playerState.duration) }}
            </span>
          </div>

        </div>

        <!-- Right: Favorite / Play Mode / Exploration / Comments / Lyrics / Volume / Queue -->
        <div class="playbar-tools flex items-center justify-end gap-1" role="group" aria-label="播放辅助功能">
          <FavoriteButton :music="playerState.currentMusic" compact data-playbar-heart="true" />
          <PlayModeButton variant="bar" />
          <ExplorationModeButton />

          <CommentButton />
          <DesktopLyricButton :overlay="stage" />

          <!-- Volume Button + Vertical Liquid Glass Popover + Wheel Support -->
          <div ref="volumePopoverRef" class="relative flex items-center shrink-0" @wheel="onSpeakerWheel">
            <button
              type="button"
              class="ms-player-tool ms-icon-btn cursor-pointer"
              :data-active="volumePopoverOpen"
              :title="`音量 ${volumePercent}%（滚轮调节）`"
              aria-label="音量"
              :aria-expanded="volumePopoverOpen"
              @click="volumePopoverOpen = !volumePopoverOpen"
            >
              <PlayerVolumeIcon class="w-[18px] h-[18px]" :volume="playerState.volume" :muted="playerState.isMute" />
            </button>

            <!-- Wheel Percentage Hint Pill -->
            <Transition name="popover-pop">
              <div
                v-if="wheelHintVisible && !volumePopoverOpen"
                class="absolute bottom-full left-1/2 -translate-x-1/2 mb-2 px-2 py-[3px] rounded-[7px] ms-popover-panel text-[11px] font-medium tnum text-[var(--ms-text)] pointer-events-none whitespace-nowrap z-40"
              >
                {{ volumePercent }}%
              </div>
            </Transition>

            <!-- Vertical Volume Popover -->
            <Transition
              name="popover-pop"
              @enter="(el) => isLiquidGlass && followGlass(el)"
            >
              <div
                v-if="volumePopoverOpen"
                :class="
                  isLiquidGlass
                    ? 'absolute bottom-full left-1/2 -translate-x-1/2 mb-3.5 w-[54px] rounded-[20px] z-40'
                    : 'absolute bottom-full left-1/2 -translate-x-1/2 mb-3 w-[52px] py-3 rounded-[12px] ms-popover-panel flex flex-col items-center gap-2.5 z-40'
                "
              >
                <div
                  v-if="isLiquidGlass"
                  aria-hidden="true"
                  class="pointer-events-none absolute inset-0 rounded-[20px] bg-white/78 dark:bg-[#1b1c22]/82 backdrop-blur-2xl backdrop-saturate-[180%] shadow-[0_12px_32px_-6px_rgba(0,0,0,0.22)] dark:shadow-[0_14px_36px_-6px_rgba(0,0,0,0.56)] ring-1 ring-inset ring-black/[0.08] dark:ring-white/[0.12]"
                />
                <div
                  :data-glass-host="isLiquidGlass ? '' : undefined"
                  :class="
                    isLiquidGlass
                      ? 'relative z-[1] w-full py-3 rounded-[20px] flex flex-col items-center gap-2.5'
                      : 'w-full flex flex-col items-center gap-2.5'
                  "
                >
                  <GlassLayer
                    backdrop=".ms-workspace-shell"
                    v-if="isLiquidGlass"
                    material="tinted"
                    surface="hybrid"
                    floating
                    :tint="0.88"
                    :blur="18"
                    :swell="false"
                    :rest-height="196"
                    :optics="VOLUME_POPOVER_OPTICS"
                  />
                  <span class="relative z-[1] text-[11px] font-medium tnum text-[var(--ms-muted)]">
                    {{ volumePercent }}%
                  </span>

                  <!-- Vertical Accent Slider -->
                  <div class="relative z-[1] w-6 h-[112px] flex items-center justify-center">
                    <div class="relative w-[4px] h-full rounded-full bg-[var(--ms-press)]">
                      <div
                        class="absolute bottom-0 inset-x-0 rounded-full"
                        :style="{
                          height: volumePercent + '%',
                          background: 'var(--ms-accent)',
                        }"
                      />
                      <div
                        class="absolute left-1/2 -translate-x-1/2 translate-y-1/2 w-[16px] h-[16px] rounded-full bg-white border border-black/10 shadow-md pointer-events-none"
                        :style="{ bottom: volumePercent + '%' }"
                      />
                    </div>
                    <input
                      type="range"
                      min="0"
                      max="1"
                      step="0.01"
                      :value="effectiveVolume"
                      aria-label="音量"
                      class="absolute w-[112px] h-6 -rotate-90 opacity-0 cursor-pointer"
                      @input="onVolumeInput"
                      @change="onVolumeCommit"
                    />
                  </div>

                  <button
                    type="button"
                    class="relative z-[1] ms-icon-btn w-7 h-7 text-[var(--ms-muted)] hover:text-[var(--ms-text)] cursor-pointer"
                    :title="playerState.isMute ? '取消静音' : '静音'"
                    @click="player.toggleMute(); onVolumeCommit()"
                   :aria-label="playerState.isMute ? '取消静音' : '静音'">
                    <PlayerVolumeIcon class="w-4 h-4" :volume="playerState.volume" :muted="playerState.isMute" />
                  </button>
                </div>
              </div>
            </Transition>
          </div>
          <!-- Queue Drawer Toggle -->
          <button
            type="button"
            class="ms-player-tool ms-icon-btn shrink-0 cursor-pointer"
            :data-active="appStore.showQueueDrawer"
            :title="
              playerState.queue.length > 0
                ? `播放队列（${playerState.queue.length} 首）`
                : '播放队列'
            "
            aria-label="播放队列"
            :aria-expanded="appStore.showQueueDrawer"
            @click="appStore.showQueueDrawer = !appStore.showQueueDrawer"
          >
            <ListMusic class="w-[18px] h-[18px]" :stroke-width="1.65" />
          </button>
        </div>
      </div>
      </div>
    </div>
  </footer>
  <CurrentSongMenu ref="songMenu" />
</template>

<style scoped>
.playbar-stage {
  --ms-text: #fff;
  --ms-muted: rgba(255, 255, 255, .65);
  --ms-faint: rgba(255, 255, 255, .4);
  --ms-hover: rgba(255, 255, 255, .08);
  --ms-press: rgba(255, 255, 255, .16);
  --ms-hairline: rgba(255, 255, 255, .12);
  --ms-popover: #25252c;
  --ms-popover-edge: rgba(255, 255, 255, .15);
}

.playbar-layout {
  display: grid;
  grid-template-columns: minmax(148px, 1fr) minmax(210px, 1.65fr) minmax(248px, 1fr);
  gap: 16px;
}

.playbar-tools :deep(.ms-player-tool) {
  width: 32px;
  height: 32px;
  border-radius: 9px;
  color: var(--ms-muted) !important;
  background: transparent !important;
  border: 0;
  box-shadow: none !important;
}

.playbar-tools :deep(.ms-player-tool:hover) {
  color: var(--ms-text) !important;
}

.playbar-tools :deep(.ms-player-tool[data-active='true']),
.playbar-tools :deep(.ms-player-tool[aria-pressed='true']) {
  color: var(--ms-accent) !important;
}

.playbar-tools :deep([data-exploration-toggle='true'][aria-pressed='true']) {
  color: #eab308 !important;
}

@media (max-width: 980px) {
  .playbar-layout { gap: 10px; }
}

.playbar-marquee-mask {
  mask-image: linear-gradient(90deg, transparent 0%, #000 6%, #000 88%, transparent 100%);
  -webkit-mask-image: linear-gradient(90deg, transparent 0%, #000 6%, #000 88%, transparent 100%);
}

.playbar-marquee-track {
  animation: playbar-title-marquee var(--marquee-duration, 8s) linear infinite;
  will-change: transform;
}

.group:hover .playbar-marquee-track {
  animation-play-state: paused;
}

@keyframes playbar-title-marquee {
  0%,
  16% {
    transform: translate3d(0, 0, 0);
  }
  100% {
    transform: translate3d(calc(-1 * var(--marquee-shift, 0px)), 0, 0);
  }
}
</style>
