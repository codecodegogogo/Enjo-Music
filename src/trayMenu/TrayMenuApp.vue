<script setup lang="ts">
import { computed, onMounted, onUnmounted, reactive, ref } from 'vue'
import {
  Play,
  Pause,
  SkipBack,
  SkipForward,
  Heart,
  Repeat,
  Repeat1,
  Shuffle,
  Volume2,
  Volume1,
  VolumeX,
  Lock,
  Unlock,
  Settings,
  AppWindow,
  Power,
  Loader2,
} from 'lucide-vue-next'
import {
  tauriApi,
  isTauriRuntime,
  type TrayMenuStatePayload,
} from '@/services/tauri'
import type { UnlistenFn } from '@tauri-apps/api/event'

const state = reactive<TrayMenuStatePayload>({
  status: 'idle',
  songName: '',
  singer: '',
  picUrl: '',
  hasMusic: false,
  isLoved: false,
  playMode: 'listLoop',
  volume: 0.8,
  isMute: false,
  desktopLyricOpen: false,
  desktopLyricLocked: false,
  resolvedTheme: resolveSystemTheme(),
  accentColor: '',
})

type ThemeMode = 'auto' | 'dark' | 'light'

const themeMode = ref<ThemeMode>('auto')
const isDraggingVolume = ref(false)
const localVolume = ref(0.8)
let unlistenSync: UnlistenFn | null = null
let unlistenSettings: UnlistenFn | null = null
let unlistenLyricState: UnlistenFn | null = null
let systemThemeMedia: MediaQueryList | null = null

function resolveSystemTheme(): 'dark' | 'light' {
  if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
    return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
  }
  return 'dark'
}

function normalizeThemeMode(raw: unknown): ThemeMode {
  if (raw === 'light' || raw === 'dark' || raw === 'auto') return raw
  return 'auto'
}

const effectiveVolume = computed(() =>
  isDraggingVolume.value ? localVolume.value : state.isMute ? 0 : state.volume,
)
const volumePercent = computed(() => Math.round(effectiveVolume.value * 100))

const playModeLabel = computed(() => {
  switch (state.playMode) {
    case 'singleLoop':
      return '单曲循环'
    case 'random':
      return '随机播放'
    case 'list':
      return '顺序播放'
    case 'listLoop':
    default:
      return '列表循环'
  }
})

const trackTooltip = computed(() => {
  if (!state.hasMusic || !state.songName) return '打开 Enjo Music 主界面'
  return state.singer ? `${state.songName} - ${state.singer}` : state.songName
})

function hexToRgbTuple(hex: string): [number, number, number] | null {
  const cleaned = hex.trim().replace(/^#/, '')
  if (!/^[0-9a-fA-F]{6}$/.test(cleaned)) return null
  return [
    parseInt(cleaned.slice(0, 2), 16),
    parseInt(cleaned.slice(2, 4), 16),
    parseInt(cleaned.slice(4, 6), 16),
  ]
}

function applyAppearance(theme: 'dark' | 'light', accentColor: string) {
  const root = document.documentElement
  root.classList.toggle('dark', theme === 'dark')
  root.classList.toggle('light', theme === 'light')
  root.style.colorScheme = theme

  const trimmed = (accentColor || '').trim()
  if (!trimmed) {
    root.style.removeProperty('--ms-accent')
    root.style.removeProperty('--ms-accent-hover')
    root.style.removeProperty('--ms-accent-soft')
    root.style.removeProperty('--ms-accent-ring')
    return
  }
  const rgb = hexToRgbTuple(trimmed)
  if (!rgb) return
  const [r, g, b] = rgb
  root.style.setProperty('--ms-accent', trimmed)
  root.style.setProperty('--ms-accent-hover', trimmed)
  root.style.setProperty(
    '--ms-accent-soft',
    `rgba(${r}, ${g}, ${b}, ${theme === 'dark' ? '0.18' : '0.12'})`,
  )
  root.style.setProperty(
    '--ms-accent-ring',
    `rgba(${r}, ${g}, ${b}, ${theme === 'dark' ? '0.42' : '0.28'})`,
  )
}

function applySettingsAppearance(settings: Record<string, unknown> | null | undefined) {
  if (!settings || typeof settings !== 'object') return
  if ('common.theme' in settings) {
    themeMode.value = normalizeThemeMode(settings['common.theme'])
    state.resolvedTheme =
      themeMode.value === 'auto' ? resolveSystemTheme() : themeMode.value
  }
  if ('common.accentColor' in settings) {
    state.accentColor = String(settings['common.accentColor'] || '')
  }
  if ('desktopLyric.enable' in settings) {
    state.desktopLyricOpen = Boolean(settings['desktopLyric.enable'])
  }
  if ('desktopLyric.isLock' in settings) {
    state.desktopLyricLocked = Boolean(settings['desktopLyric.isLock'])
  }
  applyAppearance(state.resolvedTheme, state.accentColor)
}

function handleSystemThemeChange() {
  if (themeMode.value === 'auto') {
    state.resolvedTheme = resolveSystemTheme()
    applyAppearance(state.resolvedTheme, state.accentColor)
  }
}

async function refreshSnapshot() {
  if (!isTauriRuntime()) return
  try {
    const [settings, latest] = await Promise.all([
      tauriApi.getSettings().catch(() => null),
      tauriApi.trayMenuGetLatest().catch(() => null),
    ])
    // Apply playback snapshot first, then overlay canonical persisted settings so stale
    // tray payloads can never overwrite the latest desktop lyric open/lock state.
    applySnapshot(latest)
    applySettingsAppearance(settings)
  } catch {
    // ignore refresh error
  }
}

function handleWindowFocus() {
  void refreshSnapshot()
}

function handleVisibilityChange() {
  if (document.visibilityState === 'visible') {
    void refreshSnapshot()
  }
}

function applySnapshot(payload: Partial<TrayMenuStatePayload> | null | undefined) {
  if (!payload || typeof payload !== 'object') return
  if (payload.status) state.status = payload.status
  if (typeof payload.songName === 'string') state.songName = payload.songName
  if (typeof payload.singer === 'string') state.singer = payload.singer
  if (typeof payload.picUrl === 'string') state.picUrl = payload.picUrl
  if (typeof payload.hasMusic === 'boolean') state.hasMusic = payload.hasMusic
  if (typeof payload.isLoved === 'boolean') state.isLoved = payload.isLoved
  if (
    payload.playMode === 'listLoop' ||
    payload.playMode === 'singleLoop' ||
    payload.playMode === 'random' ||
    payload.playMode === 'list'
  ) {
    state.playMode = payload.playMode
  }
  if (typeof payload.volume === 'number' && Number.isFinite(payload.volume)) {
    state.volume = Math.max(0, Math.min(1, payload.volume))
    if (!isDraggingVolume.value) {
      localVolume.value = state.isMute ? 0 : state.volume
    }
  }
  if (typeof payload.isMute === 'boolean') {
    state.isMute = payload.isMute
    if (!isDraggingVolume.value) {
      localVolume.value = state.isMute ? 0 : state.volume
    }
  }
  if (typeof payload.desktopLyricOpen === 'boolean') {
    state.desktopLyricOpen = payload.desktopLyricOpen
  }
  if (typeof payload.desktopLyricLocked === 'boolean') {
    state.desktopLyricLocked = payload.desktopLyricLocked
  }
  if (payload.resolvedTheme === 'dark' || payload.resolvedTheme === 'light') {
    state.resolvedTheme = payload.resolvedTheme
  }
  if (typeof payload.accentColor === 'string') {
    state.accentColor = payload.accentColor
  }
  applyAppearance(state.resolvedTheme, state.accentColor)
}

function dispatchAction(action: string, payload: Record<string, unknown> = {}) {
  if (!isTauriRuntime()) return
  void tauriApi.trayMenuAction(action, payload).catch(() => {})
}

function onVolumeInput(e: Event) {
  const val = Math.max(0, Math.min(1, Number((e.target as HTMLInputElement).value)))
  isDraggingVolume.value = true
  localVolume.value = val
  state.volume = val
  state.isMute = val <= 0
  dispatchAction('volume', { volume: val, persist: false })
}

function onVolumeCommit(e: Event) {
  const val = Math.max(0, Math.min(1, Number((e.target as HTMLInputElement).value)))
  isDraggingVolume.value = false
  localVolume.value = val
  state.volume = val
  state.isMute = val <= 0
  dispatchAction('volume', { volume: val, persist: true })
}

function onVolumeWheel(e: WheelEvent) {
  const step = e.deltaY < 0 ? 0.05 : -0.05
  const base = state.isMute ? 0 : state.volume
  const next = Math.round(Math.max(0, Math.min(1, base + step)) * 100) / 100
  localVolume.value = next
  state.volume = next
  state.isMute = next <= 0
  dispatchAction('volume', { volume: next, persist: true })
}

function handleToggleMute() {
  dispatchAction('mute')
}

function handleToggleLove() {
  if (!state.hasMusic) return
  state.isLoved = !state.isLoved
  dispatchAction('toggleLove')
}

function handleCyclePlayMode() {
  dispatchAction('cyclePlayMode')
}

function handleToggleLyric() {
  dispatchAction('toggleDesktopLyric')
}

function handleToggleLyricLock() {
  dispatchAction('toggleDesktopLyricLock')
}

function handleOpenSettings() {
  if (!isTauriRuntime()) return
  void tauriApi.trayOpenSettings().catch(() => {})
}

function handleShowMain() {
  if (!isTauriRuntime()) return
  void tauriApi.trayShowMain().catch(() => {})
}

function handleQuit() {
  if (!isTauriRuntime()) return
  void tauriApi.trayQuitApp().catch(() => {})
}

function handleKeydown(e: KeyboardEvent) {
  if (e.key === 'Escape' && isTauriRuntime()) {
    void tauriApi.trayMenuHide().catch(() => {})
  }
}

onMounted(async () => {
  window.addEventListener('keydown', handleKeydown)
  window.addEventListener('focus', handleWindowFocus)
  document.addEventListener('visibilitychange', handleVisibilityChange)
  if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
    systemThemeMedia = window.matchMedia('(prefers-color-scheme: dark)')
    if (typeof systemThemeMedia.addEventListener === 'function') {
      systemThemeMedia.addEventListener('change', handleSystemThemeChange)
    } else if (typeof systemThemeMedia.addListener === 'function') {
      systemThemeMedia.addListener(handleSystemThemeChange)
    }
  }
  applyAppearance(state.resolvedTheme, state.accentColor)

  if (!isTauriRuntime()) return
  // Register listeners BEFORE fetching initial snapshots to avoid missing syncs in flight
  try {
    unlistenSync = await tauriApi.listenEvent<Partial<TrayMenuStatePayload>>(
      'lx://tray-menu-sync',
      (payload) => applySnapshot(payload),
    )
  } catch {
    // ignore
  }
  try {
    unlistenSettings = await tauriApi.listenEvent<Record<string, unknown>>(
      'lx://settings-updated',
      (settings) => applySettingsAppearance(settings),
    )
  } catch {
    // ignore
  }
  try {
    unlistenLyricState = await tauriApi.listenEvent<{ open?: boolean; locked?: boolean }>(
      'lx://desktop-lyric-state',
      (evt) => {
        if (typeof evt?.open === 'boolean') state.desktopLyricOpen = evt.open
        if (typeof evt?.locked === 'boolean') state.desktopLyricLocked = evt.locked
      },
    )
  } catch {
    // ignore
  }
  await refreshSnapshot()
})

onUnmounted(() => {
  window.removeEventListener('keydown', handleKeydown)
  window.removeEventListener('focus', handleWindowFocus)
  document.removeEventListener('visibilitychange', handleVisibilityChange)
  if (systemThemeMedia) {
    if (typeof systemThemeMedia.removeEventListener === 'function') {
      systemThemeMedia.removeEventListener('change', handleSystemThemeChange)
    } else if (typeof systemThemeMedia.removeListener === 'function') {
      systemThemeMedia.removeListener(handleSystemThemeChange)
    }
    systemThemeMedia = null
  }
  unlistenSync?.()
  unlistenSync = null
  unlistenSettings?.()
  unlistenSettings = null
  unlistenLyricState?.()
  unlistenLyricState = null
})
</script>

<template>
  <div
    class="w-full h-full p-[8px] flex flex-col justify-end bg-transparent select-none"
    @contextmenu.prevent
  >
    <div
      class="tray-card w-full rounded-[12px] flex flex-col"
      :class="state.resolvedTheme === 'dark' ? 'tray-card-dark' : 'tray-card-light'"
    >
      <!-- Top Transport & Now-Playing Header -->
      <div class="tray-header relative rounded-t-[11px] px-[10px] pt-[10px] pb-[6px] shrink-0">
        <!-- Circular Transport Controls: Prev / Play-Pause / Next -->
        <div class="flex items-center justify-center gap-[12px]">
          <button
            type="button"
            class="tray-transport-btn w-[28px] h-[28px]"
            title="上一首"
            @click="dispatchAction('prev')"
          >
            <SkipBack class="w-[13px] h-[13px] fill-current" />
          </button>

          <button
            type="button"
            class="tray-play-btn w-[34px] h-[34px]"
            :title="state.status === 'playing' ? '暂停' : '播放'"
            @click="dispatchAction('togglePlay')"
          >
            <Loader2 v-if="state.status === 'loading'" class="w-[16px] h-[16px] animate-spin" />
            <Pause
              v-else-if="state.status === 'playing'"
              class="w-[16px] h-[16px] fill-current"
            />
            <Play v-else class="w-[16px] h-[16px] fill-current ml-0.5" />
          </button>

          <button
            type="button"
            class="tray-transport-btn w-[28px] h-[28px]"
            title="下一首"
            @click="dispatchAction('next')"
          >
            <SkipForward class="w-[13px] h-[13px] fill-current" />
          </button>
        </div>

        <!-- Secondary Row: Heart — Song Title — Play Mode -->
        <div class="mt-[6px] h-[22px] flex items-center justify-between gap-[4px]">
          <button
            type="button"
            class="tray-mini-btn w-[22px] h-[22px] shrink-0 disabled:opacity-35 disabled:pointer-events-none"
            :style="state.isLoved ? { color: 'var(--ms-accent)' } : undefined"
            :disabled="!state.hasMusic"
            :title="state.isLoved ? '取消收藏' : '收藏'"
            @click="handleToggleLove"
          >
            <Heart
              class="w-[13px] h-[13px]"
              :class="state.isLoved ? 'fill-current' : ''"
            />
          </button>

          <button
            type="button"
            class="flex-1 min-w-0 px-[2px] text-center truncate text-[12px] leading-[16px] font-medium text-[var(--ms-text)] hover:text-[var(--ms-accent)] transition-colors cursor-pointer"
            :title="trackTooltip"
            @click="handleShowMain"
          >
            {{ state.songName || '未在播放' }}
          </button>

          <button
            type="button"
            class="tray-mini-btn w-[22px] h-[22px] shrink-0"
            :title="`${playModeLabel}（点击切换）`"
            @click="handleCyclePlayMode"
          >
            <Repeat v-if="state.playMode === 'listLoop'" class="w-[13px] h-[13px]" />
            <Repeat1 v-else-if="state.playMode === 'singleLoop'" class="w-[13px] h-[13px]" />
            <Shuffle v-else-if="state.playMode === 'random'" class="w-[13px] h-[13px]" />
            <svg
              v-else
              class="w-[13px] h-[13px]"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="2"
              stroke-linecap="round"
              stroke-linejoin="round"
              aria-hidden="true"
            >
              <path d="M4 7h15" />
              <path d="m16 4 3 3-3 3" />
              <path d="M4 12h12" />
              <path d="M4 17h12" />
            </svg>
          </button>
        </div>
      </div>

      <!-- Volume Slider Row -->
      <div
        class="h-[28px] px-[10px] flex items-center gap-[6px] shrink-0"
        @wheel.prevent="onVolumeWheel"
      >
        <button
          type="button"
          class="tray-mini-btn w-[22px] h-[22px] shrink-0"
          :title="state.isMute || effectiveVolume === 0 ? '取消静音' : '静音'"
          @click="handleToggleMute"
        >
          <VolumeX v-if="state.isMute || effectiveVolume === 0" class="w-[13px] h-[13px]" />
          <Volume1 v-else-if="effectiveVolume < 0.5" class="w-[13px] h-[13px]" />
          <Volume2 v-else class="w-[13px] h-[13px]" />
        </button>

        <div class="group relative flex-1 h-[18px] flex items-center">
          <div class="relative w-full h-[3.5px] rounded-full bg-[var(--ms-press)]">
            <div
              class="absolute inset-y-0 left-0 rounded-full"
              :style="{
                width: `${volumePercent}%`,
                background: 'var(--ms-accent)',
              }"
            />
            <div
              class="tray-vol-thumb absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-[10px] h-[10px] rounded-full pointer-events-none transition-transform duration-100 group-hover:scale-110"
              :style="{ left: `${volumePercent}%` }"
            />
          </div>
          <input
            type="range"
            min="0"
            max="1"
            step="0.01"
            :value="effectiveVolume"
            aria-label="音量"
            class="absolute inset-0 w-full h-full opacity-0 cursor-pointer"
            @input="onVolumeInput"
            @change="onVolumeCommit"
          />
        </div>

        <span class="w-[26px] text-right text-[10.5px] leading-none font-medium tnum text-[var(--ms-muted)] shrink-0">
          {{ volumePercent }}%
        </span>
      </div>

      <!-- Menu Items (no horizontal dividers) -->
      <div class="px-[5px] pt-[2px] pb-[6px] flex flex-col gap-[1px] shrink-0">
        <button type="button" class="tray-menu-item" @click="handleToggleLyric">
          <span
            class="w-[16px] text-center text-[12px] font-bold leading-none shrink-0"
            :style="state.desktopLyricOpen ? { color: 'var(--ms-accent)' } : undefined"
          >
            词
          </span>
          <span class="flex-1 text-left truncate">
            {{ state.desktopLyricOpen ? '关闭桌面歌词' : '开启桌面歌词' }}
          </span>
          <span
            v-if="state.desktopLyricOpen"
            class="w-[5px] h-[5px] rounded-full shrink-0"
            style="background: var(--ms-accent)"
          />
        </button>

        <button type="button" class="tray-menu-item" @click="handleToggleLyricLock">
          <span class="w-[16px] flex items-center justify-center shrink-0">
            <Unlock
              v-if="state.desktopLyricLocked"
              class="w-[13.5px] h-[13.5px]"
              style="color: var(--ms-accent)"
            />
            <Lock v-else class="w-[13.5px] h-[13.5px]" />
          </span>
          <span class="flex-1 text-left truncate">
            {{ state.desktopLyricLocked ? '解锁桌面歌词' : '锁定桌面歌词' }}
          </span>
          <span
            v-if="state.desktopLyricLocked"
            class="text-[9.5px] leading-none font-medium px-[5px] py-[2px] rounded-full shrink-0"
            style="background: var(--ms-accent-soft); color: var(--ms-accent)"
          >
            已锁定
          </span>
        </button>

        <button type="button" class="tray-menu-item mt-[3px]" @click="handleOpenSettings">
          <span class="w-[16px] flex items-center justify-center shrink-0">
            <Settings class="w-[13.5px] h-[13.5px]" />
          </span>
          <span class="flex-1 text-left truncate">设置</span>
        </button>

        <button type="button" class="tray-menu-item" @click="handleShowMain">
          <span class="w-[16px] flex items-center justify-center shrink-0">
            <AppWindow class="w-[13.5px] h-[13.5px]" />
          </span>
          <span class="flex-1 text-left truncate">显示主界面</span>
        </button>

        <button
          type="button"
          class="tray-menu-item tray-menu-item-danger mt-[3px]"
          @click="handleQuit"
        >
          <span class="w-[16px] flex items-center justify-center shrink-0 text-rose-500">
            <Power class="w-[13.5px] h-[13.5px]" />
          </span>
          <span class="flex-1 text-left truncate">退出 Enjo Music</span>
        </button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.tray-card {
  color: var(--ms-text);
  transition:
    background-color 0.16s ease,
    border-color 0.16s ease,
    color 0.16s ease;
}

.tray-card-light {
  background: rgba(252, 252, 254, 0.97);
  border: 1px solid rgba(0, 0, 0, 0.1);
  box-shadow:
    0 10px 24px -4px rgba(0, 0, 0, 0.16),
    0 2px 6px rgba(0, 0, 0, 0.08);
}

.tray-card-dark {
  background: rgba(30, 30, 34, 0.96);
  border: 1px solid rgba(255, 255, 255, 0.11);
  box-shadow:
    0 12px 26px -4px rgba(0, 0, 0, 0.52),
    0 2px 8px rgba(0, 0, 0, 0.28);
}

.tray-header {
  background: linear-gradient(
    180deg,
    var(--ms-accent-soft) 0%,
    transparent 100%
  );
}

.tray-transport-btn {
  border-radius: 9999px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  color: var(--ms-text);
  background: var(--ms-surface);
  border: 1px solid var(--ms-hairline);
  transition:
    background-color 0.15s ease,
    border-color 0.15s ease,
    transform 0.12s ease;
  cursor: pointer;
}

.tray-card-light .tray-transport-btn {
  background: rgba(0, 0, 0, 0.04);
  border-color: rgba(0, 0, 0, 0.09);
}

.tray-transport-btn:hover {
  background: var(--ms-hover);
  border-color: var(--ms-popover-edge);
}

.tray-card-light .tray-transport-btn:hover {
  background: rgba(0, 0, 0, 0.08);
  border-color: rgba(0, 0, 0, 0.14);
}

.tray-transport-btn:active {
  transform: scale(0.92);
}

.tray-play-btn {
  border-radius: 9999px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  color: var(--ms-on-accent);
  background: var(--ms-accent);
  box-shadow: 0 4px 12px -2px var(--ms-accent-ring);
  transition:
    filter 0.15s ease,
    transform 0.12s ease;
  cursor: pointer;
}

.tray-play-btn:hover {
  filter: brightness(1.06);
}

.tray-play-btn:active {
  transform: scale(0.92);
}

.tray-mini-btn {
  border-radius: 9999px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  color: var(--ms-muted);
  transition:
    color 0.15s ease,
    background-color 0.15s ease,
    transform 0.12s ease;
  cursor: pointer;
}

.tray-mini-btn:hover {
  color: var(--ms-text);
  background: var(--ms-hover);
}

.tray-mini-btn:active {
  transform: scale(0.9);
}

.tray-vol-thumb {
  background: #ffffff;
  border: 2px solid var(--ms-accent);
  box-shadow: 0 1px 4px rgba(0, 0, 0, 0.24);
}

.tray-menu-item {
  height: 28px;
  padding: 0 8px;
  border-radius: 7px;
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 12px;
  line-height: 1;
  font-weight: 450;
  color: var(--ms-text);
  transition:
    background-color 0.13s ease,
    color 0.13s ease;
  cursor: pointer;
}

.tray-menu-item > span:first-child {
  color: var(--ms-muted);
  transition: color 0.13s ease;
}

.tray-menu-item:hover {
  background: var(--ms-hover);
}

.tray-menu-item:hover > span:first-child {
  color: var(--ms-text);
}

.tray-menu-item:active {
  background: var(--ms-press);
}

.tray-menu-item-danger > span:first-child {
  color: #f43f5e;
}

.tray-menu-item-danger:hover {
  background: rgba(244, 63, 94, 0.12);
  color: #f43f5e;
}

.tray-card-light .tray-menu-item-danger:hover {
  background: rgba(244, 63, 94, 0.09);
  color: #e11d48;
}

.tray-card-light .tray-menu-item-danger > span:first-child,
.tray-card-light .tray-menu-item-danger:hover > span:first-child {
  color: #e11d48;
}

.tray-menu-item-danger:hover > span:first-child {
  color: #f43f5e;
}
</style>
