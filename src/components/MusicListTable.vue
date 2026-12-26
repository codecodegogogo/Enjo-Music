<script setup lang="ts">
import { computed, onUnmounted, ref } from 'vue'
import {
  Play,
  Pause,
  Heart,
  Plus,
  Download,
  Trash2,
  ThumbsDown,
  Loader2,
  Music,
  LocateFixed,
  ArrowUp,
} from 'lucide-vue-next'
import TrackContextMenu from '@/components/TrackContextMenu.vue'
import GlassLayer from '@/components/liquid-glass/GlassLayer.vue'
import type { GlassOptics } from '@/components/liquid-glass/glass-layer'
import { player, playerState } from '@/core/player'
import { useWindowedRows } from '@/core/useWindowedRows'
import { appStore, enqueueDownload, toggleLoveMusic } from '@/core/store'
import { SOURCE_META, type MusicInfo, type OnlineSourceId } from '@/types/lx'

const isLiquidGlass = computed(() => appStore.uiStyle === 'liquid-glass')

const FLOAT_BTN_OPTICS: GlassOptics = {
  outlineColor: '#000000',
  outlineAlpha: 0.09,
  outlineWidth: 0.75,
  refraction: 0.36,
  bendDepth: 0.56,
  dispersion: 0.04,
  inner: 0.14,
  reflection: 0.18,
  caustic: 0.09,
  rim: 0.48,
  mirror: 0.12,
  frostMix: 0.52,
  saturation: 1.18,
  shadow: 0.8,
  shadowSoftness: 2.0,
  shadowOffset: 0.8,
  shadowFlush: true,
  dark: {
    tint: 0.80,
    outlineColor: '#ffffff',
    outlineAlpha: 0.14,
  },
}

const tableRootRef = ref<HTMLElement | null>(null)
const locatedTrackId = ref('')
let locateFlashTimer: number | null = null

const props = withDefaults(
  defineProps<{
    tracks: MusicInfo[]
    showRank?: boolean
    showRemove?: boolean
    reasons?: Map<string, string>
    hideHeader?: boolean
    sourceListId?: string
    loading?: boolean
    emptyText?: string
  }>(),
  {
    showRank: false,
    showRemove: false,
    hideHeader: false,
    sourceListId: '',
    loading: false,
    emptyText: '暂无歌曲',
  },
)

const { rowsRef, visibleRows, spacing, centerRow } = useWindowedRows(() => props.tracks, 50)

const emit = defineEmits<{
  (e: 'remove', track: MusicInfo): void
  (e: 'dislike', track: MusicInfo): void
}>()

const contextMenu = ref<{
  visible: boolean
  x: number
  y: number
  track: MusicInfo | null
  rowKey: string
}>({
  visible: false,
  x: 0,
  y: 0,
  track: null,
  rowKey: '',
})

function openContextMenu(e: MouseEvent, track: MusicInfo, rowKey: string) {
  contextMenu.value = {
    visible: true,
    x: e.clientX,
    y: e.clientY,
    track,
    rowKey,
  }
}

function closeContextMenu() {
  contextMenu.value.visible = false
  contextMenu.value.rowKey = ''
}

const hideDuration = computed(() => appStore.hideColumns.includes('duration'))
const hideSource = computed(() => appStore.hideColumns.includes('source'))
const hideQuality = computed(() => appStore.hideColumns.includes('quality'))

const gridColsClass = computed(() =>
  hideDuration.value
    ? 'grid-cols-[40px_minmax(0,2.3fr)_minmax(0,1.15fr)_minmax(0,1.15fr)_124px]'
    : 'grid-cols-[40px_minmax(0,2.3fr)_minmax(0,1.15fr)_minmax(0,1.15fr)_58px_124px]',
)

function isCurrent(track: MusicInfo) {
  return playerState.currentMusic?.id === track.id
}

const hasCurrentInList = computed(() => {
  const curId = playerState.currentMusic?.id
  if (!curId) return false
  return props.tracks.some((t) => t.id === curId)
})

function findScrollContainer(): HTMLElement | null {
  let el: HTMLElement | null = tableRootRef.value
  while (el) {
    const style = window.getComputedStyle(el)
    if (
      (style.overflowY === 'auto' || style.overflowY === 'scroll') &&
      el.scrollHeight > el.clientHeight
    ) {
      return el
    }
    el = el.parentElement
  }
  return tableRootRef.value?.closest('.overflow-y-auto') as HTMLElement | null
}

function scrollToCurrentTrack() {
  const root = tableRootRef.value
  const curId = playerState.currentMusic?.id
  if (!root || !curId) return
  if (!centerRow(props.tracks.findIndex(track => track.id === curId))) {
    const target = root.querySelector<HTMLElement>('[data-current-track="true"]')
    if (!target) return
    target.scrollIntoView({ behavior: 'smooth', block: 'center' })
  }
  locatedTrackId.value = curId
  if (locateFlashTimer !== null) window.clearTimeout(locateFlashTimer)
  locateFlashTimer = window.setTimeout(() => {
    locatedTrackId.value = ''
    locateFlashTimer = null
  }, 1400)
}

function scrollToTop() {
  const scroller = findScrollContainer()
  if (scroller) {
    scroller.scrollTo({ top: 0, behavior: 'smooth' })
  }
}

onUnmounted(() => {
  if (locateFlashTimer !== null) {
    window.clearTimeout(locateFlashTimer)
    locateFlashTimer = null
  }
})

function handlePlay(track: MusicInfo) {
  if (isCurrent(track)) {
    player.togglePlay()
  } else {
    const mode = appStore.settings['player.clickMusicList'] === 'normal' ? 'append' : 'replace'
    void player.playTrack(track, props.tracks, mode)
  }
}

function getBestQualityBadge(track: MusicInfo): { label: string; cls: string } | null {
  if (track.source === 'local') {
    return {
      label: String(track.meta?.ext || 'LOCAL').toUpperCase(),
      cls: 'bg-sky-500/10 text-sky-600 dark:text-sky-400 border-sky-500/20',
    }
  }
  const qs = track.meta?.qualitys || []
  if (qs.some((q) => q.type === 'flac24bit' || q.type === 'hires')) {
    return {
      label: 'Hi-Res',
      cls: 'bg-amber-500/12 text-amber-600 dark:text-amber-400 border-amber-500/22',
    }
  }
  if (qs.some((q) => q.type === 'flac')) {
    return {
      label: 'SQ',
      cls: 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/20',
    }
  }
  if (qs.some((q) => q.type === '320k')) {
    return {
      label: 'HQ',
      cls: 'bg-[var(--ms-press)] text-[var(--ms-muted)] border-[var(--ms-hairline)]',
    }
  }
  return null
}

function getSourceBadge(source: string) {
  if (source === 'local') {
    return {
      short: '本地',
      badgeClass: 'bg-[var(--ms-press)] text-[var(--ms-muted)] border-[var(--ms-hairline)]',
    }
  }
  return (
    SOURCE_META[source as OnlineSourceId] || {
      short: source.toUpperCase(),
      badgeClass: 'bg-[var(--ms-press)] text-[var(--ms-muted)] border-[var(--ms-hairline)]',
    }
  )
}
</script>

<template>
  <div ref="tableRootRef" class="w-full select-none">
    <!-- Loading State -->
    <div
      v-if="loading"
      class="py-20 flex flex-col items-center justify-center gap-3 text-[var(--ms-muted)]"
    >
      <Loader2 class="w-6 h-6 animate-spin" style="color: var(--ms-accent)" />
      <span class="text-[12.5px]">正在加载音乐资源…</span>
    </div>

    <!-- Empty State -->
    <div
      v-else-if="tracks.length === 0"
      class="py-20 flex flex-col items-center justify-center gap-2.5 text-center text-[var(--ms-muted)]"
    >
      <div class="w-11 h-11 rounded-2xl bg-[var(--ms-hover)] flex items-center justify-center">
        <Music class="w-5 h-5 text-[var(--ms-faint)]" />
      </div>
      <span class="text-[13px]">{{ emptyText }}</span>
    </div>

    <!-- Track Table -->
    <div v-else class="flex flex-col">
      <!-- Column Header -->
      <div
        v-if="!hideHeader"
        class="grid items-center gap-3 px-3 pb-2.5 mb-1 text-[11px] font-medium tracking-[0.03em] text-[var(--ms-table-secondary)] border-b border-[var(--ms-hairline)]"
        :class="gridColsClass"
      >
        <span class="text-center">#</span>
        <span>歌曲</span>
        <span>歌手</span>
        <span>{{ reasons ? '推荐理由' : '专辑' }}</span>
        <span v-if="!hideDuration" class="text-right">时长</span>
        <span class="text-right pr-1">操作</span>
      </div>

      <!-- Track Rows -->
      <div ref="rowsRef" class="flex flex-col gap-[2px]" :style="spacing">
        <div
          v-for="{ item: track, index: idx } in visibleRows"
          :key="track.id + '_' + idx"
          :data-current-track="isCurrent(track) ? 'true' : undefined"
          class="group grid items-center gap-3 px-3 h-[48px] rounded-[10px] transition-all duration-150 cursor-default"
          :class="[
            gridColsClass,
            locatedTrackId && locatedTrackId === track.id
              ? 'bg-[var(--ms-accent-soft)] ring-1 ring-[var(--ms-accent-ring)]'
              : isCurrent(track)
                ? 'bg-[var(--ms-press)]'
                : contextMenu.visible && contextMenu.rowKey === track.id + '_' + idx
                  ? 'bg-[var(--ms-hover)] ring-1 ring-[var(--ms-accent)]/35'
                  : 'hover:bg-[var(--ms-hover)]',
          ]"
          @dblclick="handlePlay(track)"
          @contextmenu.prevent="openContextMenu($event, track, track.id + '_' + idx)"
        >
          <!-- Index / Equalizer / Play Button -->
          <div class="flex items-center justify-center">
            <button
              class="w-7 h-7 rounded-full flex items-center justify-center transition-colors"
              :style="{ color: isCurrent(track) ? 'var(--ms-accent)' : undefined }"
              @click="handlePlay(track)"
            >
              <!-- Loading -->
              <Loader2
                v-if="isCurrent(track) && playerState.status === 'loading'"
                class="w-4 h-4 animate-spin"
              />

              <!-- Active Playing: Equalizer Bars (swaps to Pause on hover) -->
              <template v-else-if="isCurrent(track) && playerState.status === 'playing'">
                <span class="flex items-end gap-[2px] h-3.5 group-hover:hidden">
                  <span
                    class="w-[2.5px] h-3 rounded-full ms-eq-bar"
                    style="background: var(--ms-accent)"
                  />
                  <span
                    class="w-[2.5px] h-3 rounded-full ms-eq-bar ms-eq-bar-2"
                    style="background: var(--ms-accent)"
                  />
                  <span
                    class="w-[2.5px] h-3 rounded-full ms-eq-bar ms-eq-bar-3"
                    style="background: var(--ms-accent)"
                  />
                </span>
                <Pause class="w-3.5 h-3.5 hidden group-hover:block fill-current" />
              </template>

              <!-- Idle / Paused: Index number (swaps to Play on hover) -->
              <template v-else>
                <Play
                  class="w-3.5 h-3.5 hidden group-hover:block fill-current"
                  :class="isCurrent(track) ? '' : 'text-[var(--ms-text)]'"
                />
                <span
                  class="text-[12.5px] tnum group-hover:hidden"
                  :class="[
                    isCurrent(track) ? 'font-bold' : 'text-[var(--ms-table-secondary)]',
                    showRank && idx === 0 && !isCurrent(track) ? '!text-[var(--ms-accent)] font-bold' : '',
                    showRank && idx === 1 && !isCurrent(track) ? '!text-[var(--ms-text)] font-semibold' : '',
                    showRank && idx === 2 && !isCurrent(track) ? '!text-[var(--ms-table-secondary)] font-semibold' : '',
                  ]"
                >
                  {{ idx + 1 }}
                </span>
              </template>
            </button>
          </div>

          <!-- Song Title + Restrained Source & Quality Micro-Pills -->
          <div class="flex items-center gap-2 min-w-0">
            <span
              class="truncate text-[13.5px] font-medium leading-snug"
              :style="{ color: isCurrent(track) ? 'var(--ms-accent)' : 'var(--ms-text)' }"
              :title="track.name"
            >
              {{ track.name }}
            </span>
            <span
              v-if="!hideSource"
              class="shrink-0 px-1.5 py-[1px] text-[9.5px] font-semibold rounded-[5px] border leading-tight"
              :class="getSourceBadge(track.source).badgeClass"
            >
              {{ getSourceBadge(track.source).short }}
            </span>
            <span
              v-if="!hideQuality && getBestQualityBadge(track)"
              class="shrink-0 px-1.5 py-[1px] text-[9.5px] font-semibold rounded-[5px] border leading-tight"
              :class="getBestQualityBadge(track)!.cls"
            >
              {{ getBestQualityBadge(track)!.label }}
            </span>
          </div>

          <!-- Singer -->
          <div
            class="truncate text-[12.5px] text-[var(--ms-table-secondary)]"
            :title="track.singer"
          >
            {{ track.singer }}
          </div>

          <!-- Album -->
          <div
            class="truncate text-[12.5px] text-[var(--ms-table-secondary)]"
            :title="reasons?.get(track.id) ?? String(track.meta?.albumName || '')"
          >
            {{ reasons?.get(track.id) ?? (track.meta?.albumName || '—') }}
          </div>

          <!-- Duration -->
          <div v-if="!hideDuration" class="text-right text-[12px] text-[var(--ms-table-secondary)] tnum">
            {{ track.interval || '--:--' }}
          </div>

          <!-- Row Actions -->
          <div class="flex items-center justify-end gap-0.5">
            <button
              v-if="reasons"
              class="ms-icon-btn w-7 h-7 text-[var(--ms-table-secondary)] hover:text-[var(--ms-accent)]"
              title="不感兴趣"
              @click.stop="emit('dislike', track)"
            >
              <ThumbsDown class="w-3.5 h-3.5" />
            </button>
            <button
              class="ms-icon-btn w-7 h-7 opacity-0 group-hover:opacity-100 text-[var(--ms-table-secondary)] hover:text-[var(--ms-text)] transition-opacity"
              title="添加到歌单"
              @click.stop="appStore.addToListTarget = [track]"
            >
              <Plus class="w-4 h-4" />
            </button>
            <button
              v-if="track.source !== 'local'"
              class="ms-icon-btn w-7 h-7 opacity-0 group-hover:opacity-100 text-[var(--ms-table-secondary)] hover:text-[var(--ms-text)] transition-opacity"
              title="下载歌曲"
              @click.stop="enqueueDownload(track)"
            >
              <Download class="w-3.5 h-3.5" />
            </button>
            <!-- Keep the download column reserved for local recommendations. -->
            <span v-else-if="reasons" aria-hidden="true" class="w-7 shrink-0" />
            <button
              v-if="showRemove"
              class="ms-icon-btn w-7 h-7 opacity-0 group-hover:opacity-100 text-[var(--ms-table-secondary)] hover:text-[var(--ms-accent)] transition-opacity"
              title="从列表移除"
              @click.stop="emit('remove', track)"
            >
              <Trash2 class="w-3.5 h-3.5" />
            </button>
            <button
              class="ms-icon-btn w-7 h-7 transition-colors"
              :class="
                appStore.loveIds.has(track.id)
                  ? 'opacity-100'
                  : 'opacity-100 text-[var(--ms-table-secondary)]/80 hover:text-[var(--ms-accent)]'
              "
              :style="appStore.loveIds.has(track.id) ? { color: 'var(--ms-accent)' } : undefined"
              title="收藏 / 取消收藏"
              @click.stop="toggleLoveMusic(track)"
            >
              <Heart
                class="w-3.5 h-3.5"
                :class="appStore.loveIds.has(track.id) ? 'fill-current' : ''"
              />
            </button>
          </div>
        </div>
      </div>
    </div>

    <TrackContextMenu
      :visible="contextMenu.visible"
      :x="contextMenu.x"
      :y="contextMenu.y"
      :track="contextMenu.track"
      :tracks="tracks"
      :show-remove="showRemove"
      :source-list-id="sourceListId"
      @close="closeContextMenu"
      @remove="emit('remove', $event)"
    />

    <!-- Bottom-Right Floating Locate & Back-to-Top Controls -->
    <div
      v-if="!loading && tracks.length > 0"
      class="fixed right-6 bottom-[106px] z-30 flex flex-col gap-2"
    >
      <div
        v-if="hasCurrentInList"
        class="relative w-9 h-9 rounded-full transition-transform hover:scale-105 active:scale-95"
      >
        <div
          aria-hidden="true"
          :class="
            isLiquidGlass
              ? 'pointer-events-none absolute inset-0 rounded-full bg-white/72 dark:bg-[#1b1c22]/78 backdrop-blur-xl backdrop-saturate-[180%] shadow-[0_8px_22px_-4px_rgba(0,0,0,0.20)] dark:shadow-[0_10px_26px_-4px_rgba(0,0,0,0.52)] ring-1 ring-inset ring-black/[0.08] dark:ring-white/[0.13]'
              : 'pointer-events-none absolute inset-0 rounded-full bg-white/76 dark:bg-[#222228]/78 backdrop-blur-md backdrop-saturate-[160%] border border-black/[0.08] dark:border-white/[0.11] shadow-[0_6px_18px_rgba(0,0,0,0.14)] dark:shadow-[0_8px_22px_rgba(0,0,0,0.42)]'
          "
        />
        <button
          type="button"
          :data-glass-host="isLiquidGlass ? '' : undefined"
          class="relative z-[1] w-full h-full rounded-full flex items-center justify-center text-[var(--ms-accent)] transition-colors cursor-pointer"
          :class="isLiquidGlass ? '' : 'hover:bg-black/[0.04] dark:hover:bg-white/[0.06]'"
          title="定位当前歌曲"
          aria-label="定位当前歌曲"
          @click="scrollToCurrentTrack"
        >
          <GlassLayer
            v-if="isLiquidGlass"
            material="tinted"
            surface="hybrid"
            floating
            :tint="0.82"
            :blur="14"
            :swell="false"
            :rest-height="36"
            :optics="FLOAT_BTN_OPTICS"
          />
          <LocateFixed class="relative z-[1] w-4 h-4" />
        </button>
      </div>

      <div
        class="relative w-9 h-9 rounded-full transition-transform hover:scale-105 active:scale-95"
      >
        <div
          aria-hidden="true"
          :class="
            isLiquidGlass
              ? 'pointer-events-none absolute inset-0 rounded-full bg-white/72 dark:bg-[#1b1c22]/78 backdrop-blur-xl backdrop-saturate-[180%] shadow-[0_8px_22px_-4px_rgba(0,0,0,0.20)] dark:shadow-[0_10px_26px_-4px_rgba(0,0,0,0.52)] ring-1 ring-inset ring-black/[0.08] dark:ring-white/[0.13]'
              : 'pointer-events-none absolute inset-0 rounded-full bg-white/76 dark:bg-[#222228]/78 backdrop-blur-md backdrop-saturate-[160%] border border-black/[0.08] dark:border-white/[0.11] shadow-[0_6px_18px_rgba(0,0,0,0.14)] dark:shadow-[0_8px_22px_rgba(0,0,0,0.42)]'
          "
        />
        <button
          type="button"
          :data-glass-host="isLiquidGlass ? '' : undefined"
          class="relative z-[1] w-full h-full rounded-full flex items-center justify-center text-[var(--ms-text)] transition-colors cursor-pointer"
          :class="isLiquidGlass ? '' : 'hover:bg-black/[0.04] dark:hover:bg-white/[0.06]'"
          title="返回顶部"
          aria-label="返回顶部"
          @click="scrollToTop"
        >
          <GlassLayer
            v-if="isLiquidGlass"
            material="tinted"
            surface="hybrid"
            floating
            :tint="0.82"
            :blur="14"
            :swell="false"
            :rest-height="36"
            :optics="FLOAT_BTN_OPTICS"
          />
          <ArrowUp class="relative z-[1] w-4 h-4" />
        </button>
      </div>
    </div>
  </div>
</template>
