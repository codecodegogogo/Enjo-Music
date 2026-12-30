<script setup lang="ts">
import PlaybackAtmosphere from '@/components/PlaybackAtmosphere.vue'
import { createMusicDynamics, fillAmbientSpectrum, getMusicVisualProfile } from '@/core/musicDynamics'
import ExplorationModeButton from '@/components/ExplorationModeButton.vue'
import PlayerVolumeIcon from '@/components/PlayerVolumeIcon.vue'
import FavoriteButton from '@/components/FavoriteButton.vue'
import CommentButton from '@/components/CommentButton.vue'
import PlayerTransportIcon from '@/components/PlayerTransportIcon.vue'
import PlayBar from '@/components/PlayBar.vue'
import CurrentSongMenu from '@/components/CurrentSongMenu.vue'
import DanmakuView from '@/components/DanmakuView.vue'
import DanmakuSettings from '@/components/DanmakuSettings.vue'
import { normalizePlaybackPageMode, type PlaybackPageMode } from '@/core/danmaku'
import { computed, nextTick, onMounted, onUnmounted, reactive, ref, watch } from 'vue'
import { getCurrentWindow } from '@tauri-apps/api/window'
import {
  ChevronDown,
  ChevronRight,
  Check,
  Copy,
  Plus,
  ListPlus,
  ListMusic,
  Music,
  GripHorizontal,
  Loader2,
  Minus,
  Maximize,
  Minimize,
  MoveVertical,
  RotateCcw,
  Search,
  Type,
  ArrowLeft,
  ArrowRight,
  X,
} from 'lucide-vue-next'
import DetailDesktopLyricButton from '@/components/DetailDesktopLyricButton.vue'
import PlayModeButton from '@/components/PlayModeButton.vue'
import LyricSearchModal from '@/components/LyricSearchModal.vue'
import LyricCopyModal from '@/components/LyricCopyModal.vue'
import LyricCountdown from '@/components/LyricCountdown.vue'
import { formatPlayTime } from '@/shims/utils-index'
import {
  DESKTOP_LYRIC_FONT_OPTIONS,
  DESKTOP_LYRIC_WEIGHT_OPTIONS,
  resolveDesktopLyricFontFamily,
} from '@/core/desktopLyric'
import QualityButton from '@/components/QualityButton.vue'
import { isTauriRuntime } from '@/services/tauri'
import { player, playerState } from '@/core/player'
import { coverTheme } from '@/core/coverColor'
import {
  appStore,
  pushToast,
  triggerGlobalSearch,
  toggleDesktopLyric,
  updateSetting,
} from '@/core/store'

type NowPlayingTab = PlaybackPageMode
const songMenu = ref<InstanceType<typeof CurrentSongMenu>>()
const normalizePlayDetailTab = normalizePlaybackPageMode

const activeTab = computed<NowPlayingTab>({
  get: () => normalizePlayDetailTab(appStore.settings['playDetail.activeTab']),
  set: (value) => {
    void updateSetting({ 'playDetail.activeTab': normalizePlayDetailTab(value) })
  },
})
const lyricContainerRef = ref<HTMLElement | null>(null)
const splitCanvasRef = ref<HTMLCanvasElement | null>(null)
const stageCanvasRef = ref<HTMLCanvasElement | null>(null)
const atmosphereHostRef = ref<HTMLElement | null>(null)
const isWindowFullscreen = ref(false)
const headerToolsExpanded = ref(false)
let desktopLyricWasOpenBeforeFullscreen = false
let fullscreenResizeUnlisten: (() => void) | null = null

const showTranslation = computed({
  get: () => appStore.settings['player.isShowLyricTranslation'] !== false,
  set: (v: boolean) => {
    void updateSetting({ 'player.isShowLyricTranslation': v })
  },
})
const showRomaji = computed({
  get: () => Boolean(appStore.settings['player.isShowLyricRoma'] ?? false),
  set: (v: boolean) => {
    void updateSetting({ 'player.isShowLyricRoma': v })
  },
})
const showVisualizer = computed({
  get: () => appStore.settings['playDetail.showVisualizer'] !== false,
  set: (value: boolean) => {
    void updateSetting({ 'playDetail.showVisualizer': value })
  },
})

// ── PlayDetail Lyric Typography & Context Menu State ──
const DEFAULT_LYRIC_FONT_SIZE = 28
const DEFAULT_LYRIC_LINE_GAP = 20
const DEFAULT_LYRIC_FONT_FAMILY = ''
const DEFAULT_LYRIC_FONT_WEIGHT = 800

const lyricFontSize = computed(() => {
  const n = Number(appStore.settings['playDetail.lyricFontSize'])
  return Number.isFinite(n) && n >= 16 && n <= 48 ? Math.round(n) : DEFAULT_LYRIC_FONT_SIZE
})

const lyricLineGap = computed(() => {
  const n = Number(appStore.settings['playDetail.lyricLineGap'])
  return Number.isFinite(n) && n >= 4 && n <= 48 ? Math.round(n) : DEFAULT_LYRIC_LINE_GAP
})

const lyricFontFamilyKey = computed(() => {
  const raw = appStore.settings['playDetail.lyricFontFamily']
  return typeof raw === 'string' ? raw.trim() : DEFAULT_LYRIC_FONT_FAMILY
})

const lyricFontWeight = computed(() => {
  const n = Number(appStore.settings['playDetail.lyricFontWeight'])
  return Number.isFinite(n) && n >= 300 && n <= 900 ? Math.round(n) : DEFAULT_LYRIC_FONT_WEIGHT
})

const resolvedLyricFontFamily = computed(() =>
  resolveDesktopLyricFontFamily(lyricFontFamilyKey.value || 'system'),
)

const translationFontSize = computed(() => {
  const stored = Number(appStore.settings['playDetail.translationFontSize'])
  return Number.isFinite(stored) && stored >= 10 && stored <= 36
    ? Math.round(stored)
    : Math.max(12, Math.round(lyricFontSize.value * 0.56))
})

const romajiFontSize = computed(() => {
  const stored = Number(appStore.settings['playDetail.romajiFontSize'])
  return Number.isFinite(stored) && stored >= 8 && stored <= 30
    ? Math.round(stored)
    : Math.max(10, Math.round(lyricFontSize.value * 0.44))
})

const hasTranslationLyric = computed(() => playerState.lyricLines.some(line => line.translation))
const hasRomajiLyric = computed(() => playerState.lyricLines.some(line => line.romaji))

const formattedLyricOffset = computed(() => {
  const sec = playerState.lyricOffsetMs / 1000
  if (Math.abs(sec) < 0.01) return '0.0s'
  return `${sec > 0 ? '+' : ''}${sec.toFixed(1)}s`
})

const lyricMenu = reactive({
  open: false,
  x: 0,
  y: 0,
})
const lyricMenuRef = ref<HTMLElement | null>(null)
const settingsButton = ref<HTMLButtonElement | null>(null)
const settingsPanel = ref<HTMLElement | null>(null)
const settingsPosition = ref<{ left: number; top: number } | null>(null)
const showLyricSettings = ref(false)
const showLyricCopy = ref(false)
const showFontSettingsModal = ref(false)
const showLyricSearchModal = ref(false)
const availableSystemFonts = ref<string[]>([])
const loadingSystemFonts = ref(false)
const customFontInput = ref('')

const CURATED_FALLBACK_FONTS = [
  'Microsoft YaHei UI',
  'PingFang SC',
  'DengXian',
  'SimHei',
  'SimSun',
  'KaiTi',
  'FangSong',
  'YouYuan',
  'Segoe UI',
  'HarmonyOS Sans SC',
  'MiSans',
  'Source Han Sans SC',
  'Noto Sans SC',
]

function setLyricFontSize(next: number) {
  const clamped = Math.max(16, Math.min(48, Math.round(next)))
  void updateSetting({ 'playDetail.lyricFontSize': clamped })
}

function adjustLyricFontSize(delta: number) {
  setLyricFontSize(lyricFontSize.value + delta)
}

function setTranslationFontSize(next: number) {
  void updateSetting({ 'playDetail.translationFontSize': Math.max(10, Math.min(36, Math.round(next))) })
}

function adjustTranslationFontSize(delta: number) {
  setTranslationFontSize(translationFontSize.value + delta)
}

function setRomajiFontSize(next: number) {
  void updateSetting({ 'playDetail.romajiFontSize': Math.max(8, Math.min(30, Math.round(next))) })
}

function adjustRomajiFontSize(delta: number) {
  setRomajiFontSize(romajiFontSize.value + delta)
}

function setLyricLineGap(next: number) {
  const clamped = Math.max(4, Math.min(48, Math.round(next)))
  void updateSetting({ 'playDetail.lyricLineGap': clamped })
}

function adjustLyricLineGap(delta: number) {
  setLyricLineGap(lyricLineGap.value + delta)
}

function setLyricFontFamily(key: string) {
  void updateSetting({ 'playDetail.lyricFontFamily': key === 'system' ? '' : key.trim() })
}

function setLyricFontWeight(weight: number) {
  void updateSetting({ 'playDetail.lyricFontWeight': weight })
}

function resetLyricStyle() {
  void updateSetting({
    'playDetail.lyricFontSize': DEFAULT_LYRIC_FONT_SIZE,
    'playDetail.translationFontSize': Math.max(12, Math.round(DEFAULT_LYRIC_FONT_SIZE * 0.56)),
    'playDetail.romajiFontSize': Math.max(10, Math.round(DEFAULT_LYRIC_FONT_SIZE * 0.44)),
    'playDetail.lyricLineGap': DEFAULT_LYRIC_LINE_GAP,
    'playDetail.lyricFontFamily': DEFAULT_LYRIC_FONT_FAMILY,
    'playDetail.lyricFontWeight': DEFAULT_LYRIC_FONT_WEIGHT,
  })
  pushToast('info', '已恢复默认歌词样式')
}

function adjustLyricTimeOffset(deltaMs: number) {
  player.adjustLyricOffset(deltaMs)
}

function resetLyricTimeOffset() {
  if (playerState.lyricOffsetMs === 0) return
  player.setLyricOffset(0)
  pushToast('info', '已重置歌词时间偏移')
}

function openLyricContextMenu(e: MouseEvent) {
  lyricMenu.x = Math.max(8, Math.min(e.clientX, window.innerWidth - 152))
  lyricMenu.y = Math.max(8, Math.min(e.clientY, window.innerHeight - 56))
  lyricMenu.open = true
}

function closeLyricContextMenu() {
  lyricMenu.open = false
}

function positionSettings(left: number, top: number) {
  const panel = settingsPanel.value
  if (!panel) return
  settingsPosition.value = {
    left: Math.max(8, Math.min(left, window.innerWidth - panel.offsetWidth - 8)),
    top: Math.max(8, Math.min(top, window.innerHeight - panel.offsetHeight - 8)),
  }
}

function fitSettings() {
  const position = settingsPosition.value
  const button = settingsButton.value?.getBoundingClientRect()
  positionSettings(position?.left ?? (button?.right ?? window.innerWidth) - 248, position?.top ?? 52)
}

async function toggleLyricSettings() {
  showLyricSettings.value = !showLyricSettings.value
  if (!showLyricSettings.value) return
  await nextTick()
  fitSettings()
}

function dragSettings(event: PointerEvent) {
  if (event.button !== 0 || !settingsPosition.value) return
  const handle = event.currentTarget as HTMLElement
  const offsetX = event.clientX - settingsPosition.value.left
  const offsetY = event.clientY - settingsPosition.value.top
  handle.setPointerCapture(event.pointerId)
  handle.onpointermove = move => positionSettings(move.clientX - offsetX, move.clientY - offsetY)
  handle.onlostpointercapture = () => { handle.onpointermove = null }
}

async function loadSystemFontsIfNeeded() {
  if (availableSystemFonts.value.length > 0 || loadingSystemFonts.value) return
  loadingSystemFonts.value = true
  try {
    const queryLocalFonts = (window as any).queryLocalFonts
    if (typeof queryLocalFonts === 'function') {
      const list = await queryLocalFonts()
      if (Array.isArray(list) && list.length > 0) {
        const families = new Set<string>()
        for (const item of list) {
          if (item && typeof item.family === 'string' && item.family.trim()) {
            families.add(item.family.trim())
          }
        }
        availableSystemFonts.value = Array.from(families).sort((a, b) => a.localeCompare(b, 'zh-CN'))
        return
      }
    }
    availableSystemFonts.value = CURATED_FALLBACK_FONTS
  } catch {
    availableSystemFonts.value = CURATED_FALLBACK_FONTS
  } finally {
    loadingSystemFonts.value = false
  }
}

function openFontSettingsModal() {
  closeLyricContextMenu()
  const key = lyricFontFamilyKey.value
  const isPreset = !key || DESKTOP_LYRIC_FONT_OPTIONS.some((o) => o.key === key)
  customFontInput.value = isPreset ? '' : key
  showFontSettingsModal.value = true
  void loadSystemFontsIfNeeded()
}

function applyCustomFontInput() {
  const trimmed = customFontInput.value.trim()
  setLyricFontFamily(trimmed || 'system')
}

function openLyricSearchModal() {
  closeLyricContextMenu()
  if (!playerState.currentMusic) {
    pushToast('info', '请先播放一首歌曲后再搜索歌词')
    return
  }
  showLyricSearchModal.value = true
}

function openLyricCopy() {
  closeLyricContextMenu()
  showLyricCopy.value = true
}

function toggleTranslationFromMenu() {
  if (!hasTranslationLyric.value) return
  showTranslation.value = !showTranslation.value
  closeLyricContextMenu()
}

function toggleRomajiFromMenu() {
  if (!hasRomajiLyric.value) return
  showRomaji.value = !showRomaji.value
  closeLyricContextMenu()
}

function onGlobalPointerDown(e: MouseEvent) {
  const target = e.target as Node | null
  if (lyricMenu.open && !lyricMenuRef.value?.contains(target)) closeLyricContextMenu()
  if (showLyricSettings.value && !settingsPanel.value?.contains(target) && !settingsButton.value?.contains(target)) {
    showLyricSettings.value = false
  }
}

function onGlobalKeyDown(e: KeyboardEvent) {
  if (showLyricCopy.value) {
    e.stopImmediatePropagation()
    if (e.key === 'Escape') showLyricCopy.value = false
    return
  }
  if (e.key !== 'Escape') return
  if (showLyricSearchModal.value) {
    e.stopImmediatePropagation()
    showLyricSearchModal.value = false
    return
  }
  if (showFontSettingsModal.value) {
    e.stopImmediatePropagation()
    showFontSettingsModal.value = false
    return
  }
  if (lyricMenu.open) {
    e.stopImmediatePropagation()
    closeLyricContextMenu()
  } else if (showLyricSettings.value) {
    e.stopImmediatePropagation()
    showLyricSettings.value = false
  }
}

const isDraggingProgress = ref(false)
const dragProgressValue = ref(0)
const userScrollingLyrics = ref(false)
const isSheetTransitioning = ref(false)
let lyricScrollReleaseTimer: number | null = null

// ── macOS Genie Effect ("神奇效果") Engine ──
interface GenieAnchor {
  cL: number
  cR: number
  cT: number
  cB: number
  cxPx: number
  cyPx: number
}

let genieRafId = 0
let currentGenieU = 0
let lastGenieAnchor: GenieAnchor | null = null

const clamp01 = (v: number) => Math.max(0, Math.min(1, v))
const lerp = (a: number, b: number, t: number) => a + (b - a) * t
const easeOutQuad = (t: number) => 1 - (1 - t) * (1 - t)
const easeOutCubic = (t: number) => 1 - Math.pow(1 - t, 3)
const easeOutQuart = (t: number) => 1 - Math.pow(1 - t, 4)
const easeInOutCubic = (t: number) =>
  t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2

function measureGenieAnchor(): GenieAnchor {
  const vw = Math.max(1, window.innerWidth)
  const vh = Math.max(1, window.innerHeight)
  const coverEl = document.querySelector('[data-playbar-cover="true"]') as HTMLElement | null
  if (coverEl) {
    const r = coverEl.getBoundingClientRect()
    if (r.width > 8 && r.height > 8) {
      const anchor: GenieAnchor = {
        cL: clamp01(r.left / vw),
        cR: clamp01(r.right / vw),
        cT: clamp01(r.top / vh),
        cB: clamp01(r.bottom / vh),
        cxPx: r.left + r.width * 0.5,
        cyPx: r.top + r.height * 0.5,
      }
      lastGenieAnchor = anchor
      return anchor
    }
  }
  if (lastGenieAnchor) return lastGenieAnchor
  return {
    cL: 0.22,
    cR: 0.265,
    cT: 0.905,
    cB: 0.97,
    cxPx: vw * 0.242,
    cyPx: vh * 0.938,
  }
}

function buildGeniePolygon(uRaw: number, anchor: GenieAnchor): string {
  const u = clamp01(uRaw)
  const { cL, cR, cT, cB } = anchor

  // Phase 1 (0 -> 0.58): Top shoots up from the cover slit to the ceiling while fanning wide,
  // while the bottom stays pinched narrow at the album cover slit.
  const rise = easeOutCubic(clamp01(u / 0.58))
  const topExpand = easeOutQuart(clamp01(u / 0.62))
  const slitOpen = easeOutQuad(clamp01(u / 0.34))

  // Phase 2 (0.38 -> 1.0): Pinched bottom funnel neck widens outward and settles to bottom edge.
  const neckPhase = clamp01((u - 0.38) / 0.62)
  const neckExpand = easeInOutCubic(neckPhase)
  const botDrop = easeOutCubic(neckPhase)

  const slitBottom = Math.min(1, cT + 0.016)
  const yTop = lerp(cT, 0, rise)
  const yBotBase = lerp(slitBottom, cB, slitOpen)
  const yBot = lerp(yBotBase, 1, botDrop)

  const topLeft = lerp(cL, 0, topExpand)
  const topRight = lerp(cR, 1, topExpand)
  const botLeft = lerp(cL, 0, neckExpand)
  const botRight = lerp(cR, 1, neckExpand)

  const steps = 14
  const leftEdge: string[] = []
  const rightEdge: string[] = []

  for (let i = 0; i <= steps; i++) {
    const s = i / steps
    // Classic macOS Genie cosine S-curve inflection between top and pinched neck
    const curve = 0.5 - 0.5 * Math.cos(Math.PI * s)
    const yPct = (lerp(yTop, yBot, s) * 100).toFixed(2)
    const xLeftPct = (lerp(topLeft, botLeft, curve) * 100).toFixed(2)
    const xRightPct = (lerp(topRight, botRight, curve) * 100).toFixed(2)
    leftEdge.push(`${xLeftPct}% ${yPct}%`)
    rightEdge.unshift(`${xRightPct}% ${yPct}%`)
  }

  return `polygon(${leftEdge.join(',')},${rightEdge.join(',')})`
}

function applyGenieFrame(el: HTMLElement, uRaw: number, anchor: GenieAnchor) {
  const u = clamp01(uRaw)
  currentGenieU = u

  el.style.clipPath = buildGeniePolygon(u, anchor)
  el.style.opacity = clamp01(u / 0.1).toFixed(3)

  const content = el.querySelector<HTMLElement>('[data-genie-content]')
  if (content) {
    const sx = lerp(0.32, 1, easeOutQuart(u))
    const sy = lerp(0.18, 1, easeOutCubic(u))
    const ty = lerp(34, 0, easeOutCubic(u))
    content.style.transformOrigin = `${anchor.cxPx.toFixed(1)}px ${anchor.cyPx.toFixed(1)}px`
    content.style.transform = `translate3d(0, ${ty.toFixed(2)}px, 0) scale(${sx.toFixed(4)}, ${sy.toFixed(4)})`
    content.style.opacity = clamp01((u - 0.04) / 0.34).toFixed(3)
  }
}

function clearGenieStyles(el: HTMLElement) {
  el.style.clipPath = ''
  el.style.opacity = ''
  el.style.willChange = ''
  const content = el.querySelector<HTMLElement>('[data-genie-content]')
  if (content) {
    content.style.transform = ''
    content.style.transformOrigin = ''
    content.style.opacity = ''
  }
}

let genieCompletedNaturally = false

function cancelGenieRaf() {
  if (genieRafId) {
    cancelAnimationFrame(genieRafId)
    genieRafId = 0
  }
}

function runGenieAnimation(
  el: HTMLElement,
  fromU: number,
  toU: number,
  baseDurationMs: number,
  done: () => void,
) {
  cancelGenieRaf()
  genieCompletedNaturally = false
  const anchor = measureGenieAnchor()
  const dist = Math.abs(toU - fromU)
  const duration = Math.max(90, baseDurationMs * Math.max(0.25, dist))
  let startTime: number | undefined

  el.style.willChange = 'clip-path, opacity'
  applyGenieFrame(el, fromU, anchor)

  const step = (now: number) => {
    startTime ??= now
    const rawT = clamp01((now - startTime) / duration)
    // Gentle global pacing; directional curves live inside buildGeniePolygon
    const paced = fromU < toU ? easeOutQuad(rawT) : rawT
    const u = lerp(fromU, toU, paced)
    applyGenieFrame(el, u, anchor)

    if (rawT < 1) {
      genieRafId = requestAnimationFrame(step)
    } else {
      genieRafId = 0
      currentGenieU = toU
      if (toU >= 1) {
        clearGenieStyles(el)
      }
      genieCompletedNaturally = true
      done()
    }
  }

  genieRafId = requestAnimationFrame(step)
}

function setPlayDetailBackdropLock(locked: boolean) {
  const wasLocked = document.documentElement.classList.contains('play-detail-open')
  document.documentElement.classList.toggle('play-detail-open', locked)
  if (wasLocked && !locked && appStore.uiStyle === 'liquid-glass') {
    document.querySelectorAll('.ms-workspace-shell [data-glass-host]').forEach(host => {
      host.dispatchEvent(new Event('glass-backdrop-refresh'))
    })
  }
}

function onGenieBeforeEnter(rawEl: Element) {
  const el = rawEl as HTMLElement
  isSheetTransitioning.value = true
  setPlayDetailBackdropLock(false)
  stopVisualizer()
  const startU = currentGenieU > 0.02 && currentGenieU < 0.98 ? currentGenieU : 0
  const anchor = measureGenieAnchor()
  applyGenieFrame(el, startU, anchor)
}

function onGenieEnter(rawEl: Element, done: () => void) {
  const el = rawEl as HTMLElement
  const startU = currentGenieU > 0.02 && currentGenieU < 0.98 ? currentGenieU : 0
  runGenieAnimation(el, startU, 1, 520, done)
}

function onGenieAfterEnter(rawEl: Element) {
  clearGenieStyles(rawEl as HTMLElement)
  const completed = genieCompletedNaturally
  genieCompletedNaturally = false
  if (!completed) {
    cancelGenieRaf()
    setPlayDetailBackdropLock(false)
    return
  }
  currentGenieU = 1
  isSheetTransitioning.value = false
  if (appStore.showPlayDetail) {
    setPlayDetailBackdropLock(true)
  }
  if (
    appStore.showPlayDetail &&
    showVisualizer.value &&
    playerState.status === 'playing'
  ) {
    startVisualizer()
  }
}

function onGenieEnterCancelled() {
  cancelGenieRaf()
  genieCompletedNaturally = false
  setPlayDetailBackdropLock(false)
}

function onGenieBeforeLeave() {
  isSheetTransitioning.value = true
  setPlayDetailBackdropLock(false)
  stopVisualizer()
}

function onGenieLeave(rawEl: Element, done: () => void) {
  const el = rawEl as HTMLElement
  const startU = currentGenieU > 0.02 && currentGenieU < 0.98 ? currentGenieU : 1
  runGenieAnimation(el, startU, 0, 410, done)
}

function onGenieAfterLeave(rawEl: Element) {
  clearGenieStyles(rawEl as HTMLElement)
  const completed = genieCompletedNaturally
  genieCompletedNaturally = false
  if (completed) {
    currentGenieU = 0
    isSheetTransitioning.value = false
  } else {
    // Re-opened mid-leave: stop the old leave RAF and preserve currentGenieU for smooth reversal
    cancelGenieRaf()
  }
  setPlayDetailBackdropLock(false)
}

function onGenieLeaveCancelled() {
  cancelGenieRaf()
  genieCompletedNaturally = false
  setPlayDetailBackdropLock(false)
}

const isPlaying = computed(() => playerState.status === 'playing')


const displayedProgress = computed(() =>
  isDraggingProgress.value ? dragProgressValue.value : playerState.currentTime,
)

const progressPercent = computed(() => {
  if (!playerState.duration || playerState.duration <= 0) return 0
  return Math.min(100, Math.max(0, (displayedProgress.value / playerState.duration) * 100))
})

const remainingTime = computed(() =>
  Math.max(0, (playerState.duration || 0) - displayedProgress.value),
)

const effectiveVolume = computed(() => (playerState.isMute ? 0 : playerState.volume))
const volumePercent = computed(() => Math.round(effectiveVolume.value * 100))

const palette = computed(() => coverTheme.palette)

const countdown = computed(() => {
  const index = playerState.activeLyricIndex + 1
  const upcoming = playerState.lyricLines[index]
  if (!upcoming) return null
  const start = index === 0 ? 0 : upcoming.waitStart
  if (start == null || upcoming.time - start < 400) return null
  if (index > 0 && playerState.currentTime * 1000 + playerState.lyricOffsetMs < start) return null
  return { start, end: upcoming.time }
})

const activeLyricLine = computed(() => {
  const idx = playerState.activeLyricIndex
  if (idx >= 0 && idx < playerState.lyricLines.length) {
    return playerState.lyricLines[idx]
  }
  return playerState.lyricLines[0] || null
})

const prevLyricLine = computed(() => {
  const idx = playerState.activeLyricIndex
  if (idx > 0 && idx < playerState.lyricLines.length) {
    return playerState.lyricLines[idx - 1]
  }
  return null
})

const nextLyricLine = computed(() => {
  const idx = playerState.activeLyricIndex
  if (idx >= 0 && idx + 1 < playerState.lyricLines.length) {
    return playerState.lyricLines[idx + 1]
  }
  if (idx < 0 && playerState.lyricLines.length > 1) {
    return playerState.lyricLines[1]
  }
  return null
})

const backdropStyle = computed(() => {
  const p = palette.value
  return {
    background: `linear-gradient(140deg, rgb(${p.deep1}) 0%, rgb(${p.deep2}) 52%, rgb(${p.deep3}) 100%)`,
  }
})

const fogAStyle = computed(() => {
  const p = palette.value
  return {
    background: `radial-gradient(circle at 30% 35%, rgba(${p.fog1}, 0.68) 0%, rgba(${p.fog2}, 0.28) 46%, transparent 72%)`,
  }
})

const fogBStyle = computed(() => {
  const p = palette.value
  return {
    background: `radial-gradient(circle at 72% 68%, rgba(${p.fog3}, 0.64) 0%, rgba(${p.fog1}, 0.24) 48%, transparent 74%)`,
  }
})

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
  player.setVolume(Number((e.target as HTMLInputElement).value))
}

function onVolumeCommit() {
  void updateSetting({ 'player.volume': playerState.volume, 'player.isMute': playerState.isMute })
}

function onVolumeWheel(e: WheelEvent) {
  e.preventDefault()
  const step = e.deltaY < 0 ? 0.05 : -0.05
  const base = playerState.isMute ? 0 : playerState.volume
  player.setVolume(Math.round(Math.max(0, Math.min(1, base + step)) * 100) / 100)
  onVolumeCommit()
}

function onLyricLineClick(timeMs: number) {
  closeLyricContextMenu()
  userScrollingLyrics.value = false
  player.seek(Math.max(0, (timeMs - playerState.lyricOffsetMs) / 1000))
}

function onLyricWheel() {
  userScrollingLyrics.value = true
  if (lyricScrollReleaseTimer) window.clearTimeout(lyricScrollReleaseTimer)
  lyricScrollReleaseTimer = window.setTimeout(() => {
    userScrollingLyrics.value = false
  }, 3600)
}

function scrollActiveLyric(behavior: ScrollBehavior = 'smooth') {
  const container = lyricContainerRef.value
  if (!container) return
  const activeEl = container.querySelector('[data-active-lyric="true"]') as HTMLElement | null
  if (!activeEl) return
  const targetOffset =
    activeEl.offsetTop - container.offsetTop - container.clientHeight * 0.34 + activeEl.offsetHeight * 0.5
  container.scrollTo({
    top: Math.max(0, targetOffset),
    behavior,
  })
}

async function minimizeWin() {
  if (!isTauriRuntime()) return
  await getCurrentWindow().minimize()
}

async function closeWin() {
  if (!isTauriRuntime()) return
  await getCurrentWindow().close()
}

function applyFullscreenState(next: boolean) {
  if (next === isWindowFullscreen.value) return
  isWindowFullscreen.value = next
  if (next) {
    desktopLyricWasOpenBeforeFullscreen = appStore.desktopLyricOpen
    if (desktopLyricWasOpenBeforeFullscreen) void toggleDesktopLyric(false)
    return
  }
  if (desktopLyricWasOpenBeforeFullscreen) void toggleDesktopLyric(true)
  desktopLyricWasOpenBeforeFullscreen = false
}

async function syncFullscreenState() {
  if (!isTauriRuntime()) return
  try {
    applyFullscreenState(await getCurrentWindow().isFullscreen())
  } catch {
    // The window can be disposed while its fullscreen state is being read.
  }
}

async function toggleWindowFullscreen() {
  if (!isTauriRuntime()) return
  const next = !isWindowFullscreen.value
  try {
    await getCurrentWindow().setFullscreen(next)
    applyFullscreenState(next)
  } catch {
    pushToast('error', '切换全屏失败')
  }
}

// ── FFT Spectrum Visualizer (cover-accent tinted, lazy Web Audio graph) ──
let rafId = 0
let dataArray: Uint8Array<ArrayBuffer> | null = null

function stopVisualizer() {
  if (rafId) {
    cancelAnimationFrame(rafId)
    rafId = 0
  }
  atmosphereHostRef.value?.style.setProperty('--music-energy', '0')
  atmosphereHostRef.value?.style.setProperty('--music-pulse', '0')
  for (let band = 0; band < 24; band++) atmosphereHostRef.value?.style.setProperty('--music-band-' + band, '0')
}

function startVisualizer() {
  stopVisualizer()
  if (
    isSheetTransitioning.value ||
    !appStore.showPlayDetail ||
    !showVisualizer.value ||
    playerState.status !== 'playing'
  ) {
    return
  }
  const canvas = activeTab.value !== 'lyrics' ? stageCanvasRef.value : splitCanvasRef.value
  if (!canvas) return
  const ctx = canvas.getContext('2d')
  if (!ctx) return

  const analyser = player.ensureAudioGraph()
  if (analyser && (!dataArray || dataArray.length !== analyser.frequencyBinCount)) {
    dataArray = new Uint8Array(analyser.frequencyBinCount)
  }
  const profile = getMusicVisualProfile(playerState.currentMusic)
  const ambientSpectrum = new Uint8Array(128)
  const dynamics = createMusicDynamics(profile)
  atmosphereHostRef.value?.style.setProperty('--music-drive', String(profile.base))
  atmosphereHostRef.value?.style.setProperty('--music-orbit-period', profile.period + 's')
  let previousFrame = performance.now()
  const smoothedBars = new Float32Array(activeTab.value !== 'lyrics' ? 64 : 30)

  const draw = () => {
    if (!appStore.showPlayDetail || !showVisualizer.value || playerState.status !== 'playing') {
      stopVisualizer()
      return
    }
    const activeCanvas = activeTab.value !== 'lyrics' ? stageCanvasRef.value : splitCanvasRef.value
    if (!activeCanvas || activeCanvas !== canvas) {
      stopVisualizer()
      return
    }
    rafId = requestAnimationFrame(draw)
    if (analyser && dataArray) {
      analyser.getByteFrequencyData(dataArray)
    }

    const w = canvas.width
    const h = canvas.height
    ctx.clearRect(0, 0, w, h)

    const isStage = activeTab.value !== 'lyrics'
    const barCount = isStage ? 64 : 30
    const gap = isStage ? 4 : 3.5
    const barWidth = (w - gap * (barCount - 1)) / barCount
    const accentRgb = coverTheme.palette.accent
    const t = performance.now() / 1000
    const spectrum = analyser && dataArray ? dataArray : fillAmbientSpectrum(t, profile, ambientSpectrum)

    for (let i = 0; i < barCount; i++) {
      // Symmetrical gentle frequency curve in Stage mode
      const mirrorIdx = isStage
        ? Math.abs(i - (barCount - 1) / 2) / ((barCount - 1) / 2)
        : i / barCount
      let val: number
      if (spectrum.length) {
        const binIdx = Math.min(spectrum.length - 1, 1 + Math.floor(Math.pow(mirrorIdx, 1.8) * spectrum.length * .55))
        const nextBin = Math.min(spectrum.length - 1, binIdx + 2)
        val = (spectrum[binIdx] + spectrum[nextBin]) / 510
      } else {
        // Organic ambient motion fallback for non-CORS online streams
        const waveA = Math.sin(t * 3.1 + i * 0.42) * 0.5 + 0.5
        const waveB = Math.cos(t * 1.9 - i * 0.27) * 0.5 + 0.5
        const envelope = 1 - mirrorIdx * 0.55
        val = Math.max(0.08, Math.min(0.88, (waveA * 0.55 + waveB * 0.45) * envelope))
      }
      smoothedBars[i] += (val - smoothedBars[i]) * (val > smoothedBars[i] ? .22 : .09)
      val = smoothedBars[i]
      const baseline = isStage ? h * .72 : h
      const barHeight = Math.max(2.5, val * (isStage ? h * .66 : h - 4))
      const x = i * (barWidth + gap)
      const y = baseline - barHeight

      const grad = ctx.createLinearGradient(0, y, 0, baseline)
      if (isStage) {
        grad.addColorStop(0, 'rgba(255, 255, 255, 1)')
        grad.addColorStop(.35, 'rgba(' + accentRgb + ', 1)')
        grad.addColorStop(1, 'rgba(' + accentRgb + ', .4)')
      } else {
        grad.addColorStop(0, 'rgba(' + accentRgb + ', .85)')
        grad.addColorStop(1, 'rgba(255, 255, 255, .18)')
      }
      ctx.fillStyle = grad

      ctx.beginPath()
      ctx.roundRect(x, y, barWidth, barHeight, 999)
      ctx.fill()
      if (isStage) {
        ctx.fillStyle = 'rgba(' + accentRgb + ', .18)'
        ctx.beginPath()
        ctx.roundRect(x, baseline + 4, barWidth, Math.max(1, barHeight * .22), 999)
        ctx.fill()
      }
    }
    const now = performance.now()
    const motion = dynamics.update(spectrum, now - previousFrame)
    previousFrame = now
    if (isStage) {
      atmosphereHostRef.value?.style.setProperty('--music-energy', motion.energy.toFixed(3))
      atmosphereHostRef.value?.style.setProperty('--music-pulse', motion.pulse.toFixed(3))
      atmosphereHostRef.value?.style.setProperty('--music-drive', motion.drive.toFixed(3))
      const bands = 24
      for (let band = 0; band < bands; band++) {
        let sum = 0
        const begin = Math.floor(band / bands * spectrum.length * .5)
        const end = Math.max(begin + 1, Math.floor((band + 1) / bands * spectrum.length * .5))
        for (let bin = begin; bin < Math.min(end, spectrum.length); bin++) sum += spectrum[bin] / 255
        atmosphereHostRef.value?.style.setProperty('--music-band-' + band, (sum / (end - begin)).toFixed(3))
      }
    }
  }
  rafId = requestAnimationFrame(draw)
}

watch(
  () => [lyricFontSize.value, translationFontSize.value, romajiFontSize.value, lyricLineGap.value] as const,
  async () => {
    if (!appStore.showPlayDetail || activeTab.value !== 'lyrics' || userScrollingLyrics.value) return
    await nextTick()
    scrollActiveLyric('auto')
  },
)

watch(
  () => [playerState.activeLyricIndex, appStore.showPlayDetail, activeTab.value, !!countdown.value] as const,
  async ([, open, tab], prev) => {
    if (!open || tab !== 'lyrics') return
    if (userScrollingLyrics.value && prev && prev[1] === open && prev[2] === tab) return
    await nextTick()
    const instant = !prev || !prev[1] || prev[2] !== tab
    scrollActiveLyric(instant ? 'auto' : 'smooth')
  },
)

watch(
  () => [
    appStore.showPlayDetail,
    playerState.status,
    playerState.currentMusic?.id,
    showVisualizer.value,
    activeTab.value,
  ],
  async () => {
    if (
      appStore.showPlayDetail &&
      showVisualizer.value &&
      playerState.status === 'playing'
    ) {
      await nextTick()
      startVisualizer()
    } else {
      stopVisualizer()
    }
  },
)

watch(() => playerState.lyricLines, () => {
  showLyricCopy.value = false
  closeLyricContextMenu()
})

watch(
  () => appStore.showPlayDetail,
  (open) => {
    if (!open) {
      closeLyricContextMenu()
      showLyricSettings.value = false
      showLyricCopy.value = false
      showFontSettingsModal.value = false
      showLyricSearchModal.value = false
    }
  },
)

watch(activeTab, (mode) => {
  showLyricSettings.value = false
  closeLyricContextMenu()
  if (mode === 'bubble') headerToolsExpanded.value = true
}, { immediate: true })

let disposed = false
onMounted(() => {
  window.addEventListener('mousedown', onGlobalPointerDown, true)
  window.addEventListener('keydown', onGlobalKeyDown, true)
  window.addEventListener('resize', closeLyricContextMenu)
  window.addEventListener('resize', fitSettings)
  window.addEventListener('blur', closeLyricContextMenu)
  if (isTauriRuntime()) {
    void syncFullscreenState()
    void getCurrentWindow().onResized(() => { void syncFullscreenState() }).then((unlisten) => {
      if (disposed) unlisten()
      else fullscreenResizeUnlisten = unlisten
    })
  }
})

onUnmounted(() => {
  disposed = true
  window.removeEventListener('mousedown', onGlobalPointerDown, true)
  window.removeEventListener('keydown', onGlobalKeyDown, true)
  window.removeEventListener('resize', closeLyricContextMenu)
  window.removeEventListener('resize', fitSettings)
  window.removeEventListener('blur', closeLyricContextMenu)
  fullscreenResizeUnlisten?.()
  fullscreenResizeUnlisten = null
  cancelGenieRaf()
  stopVisualizer()
  setPlayDetailBackdropLock(false)
  if (lyricScrollReleaseTimer) window.clearTimeout(lyricScrollReleaseTimer)
})
</script>

<template>
  <Teleport to="body">
  <Transition
    :css="false"
    @before-enter="onGenieBeforeEnter"
    @enter="onGenieEnter"
    @after-enter="onGenieAfterEnter"
    @enter-cancelled="onGenieEnterCancelled"
    @before-leave="onGenieBeforeLeave"
    @leave="onGenieLeave"
    @after-leave="onGenieAfterLeave"
    @leave-cancelled="onGenieLeaveCancelled"
  >
    <div
      v-if="appStore.showPlayDetail"
      class="fixed inset-0 z-40 flex flex-col overflow-hidden bg-[#09090b] text-white select-none"
      @contextmenu.prevent="closeLyricContextMenu()"
    >
      <!-- ── Layered Dynamic Cover-Color Atmospheric Backdrop ── -->
      <div ref="atmosphereHostRef" class="absolute inset-0 pointer-events-none overflow-hidden">
        <!-- Deep base cover wash -->
        <div
          class="absolute inset-0 transition-colors duration-1000 ease-out"
          :style="backdropStyle"
        />

        <!-- Faint blurred cover artwork layer (disabled during Genie flight to stay locked 60/120fps) -->
        <div
          v-if="playerState.picUrl && !isSheetTransitioning"
          class="absolute inset-0 bg-cover bg-center blur-[44px] scale-[1.2] opacity-[0.22] transform-gpu"
          :style="{ backgroundImage: `url(${playerState.picUrl})` }"
        />

        <!-- Drifting Ambient Fog Cloud A (radial-gradient is already soft — no heavy CSS blur pass) -->
        <div
          class="absolute -inset-[22%] mix-blend-screen ms-fog-a transform-gpu"
          :class="!isPlaying || isSheetTransitioning ? 'ms-fog-paused' : ''"
          :style="fogAStyle"
        />

        <!-- Drifting Ambient Fog Cloud B -->
        <div
          class="absolute -inset-[22%] mix-blend-screen ms-fog-b transform-gpu"
          :class="!isPlaying || isSheetTransitioning ? 'ms-fog-paused' : ''"
          :style="fogBStyle"
        />

        <PlaybackAtmosphere :mode="activeTab === 'bubble' ? 'stage' : activeTab" :playing="isPlaying && !isSheetTransitioning" :accent="palette.accent" :secondary="palette.fog3" />

        <!-- Edge vignette for crisp white typography -->
        <div
          class="absolute inset-0"
          style="
            background: radial-gradient(
              ellipse at 50% 42%,
              rgba(0, 0, 0, 0.06) 0%,
              rgba(0, 0, 0, 0.56) 100%
            );
          "
        />
      </div>

      <!-- ── Genie Flowing Foreground Container ── -->
      <div
        data-genie-content
        class="relative z-10 flex-1 min-h-0 flex flex-col w-full h-full will-change-transform"
      >
      <!-- ── Top Translucent Header Bar ── -->
      <header
        data-tauri-drag-region
        class="relative z-10 h-[56px] px-5 lg:px-7 shrink-0 flex items-center justify-between gap-4"
      >
        <!-- Left: Collapse Back Pill -->
        <div class="flex-1 basis-0 flex items-center" data-tauri-drag-region>
          <button
            data-tauri-drag-region="false"
            type="button"
            class="w-7 h-7 rounded-full flex items-center justify-center text-white/75 hover:text-white hover:bg-white/10 transition-colors"
            title="收起播放页 (Esc)"
            aria-label="收起播放页"
            @click="appStore.showPlayDetail = false"
          >
            <ChevronDown class="w-4 h-4" />
          </button>
        </div>

        <!-- Center: 3-Tab Pill Switcher (歌词 | 律动 | 冒泡) -->
        <div
          data-tauri-drag-region="false"
          class="inline-flex items-center p-[2px] rounded-full bg-white/[0.08] border border-white/[0.08] backdrop-blur-xl"
        >
          <button
            v-for="tab in [
              { id: 'lyrics' as const, label: '歌词' },
              { id: 'stage' as const, label: '律动' },
              { id: 'bubble' as const, label: '冒泡' },
            ]"
            :key="tab.id"
            class="h-7 px-4 rounded-full text-[12.5px] font-semibold transition-all duration-200"
            :class="
              activeTab === tab.id
                ? 'bg-white/[0.20] text-white shadow-sm'
                : 'text-white/55 hover:text-white/90'
            "
            @click="activeTab = tab.id"
          >
            {{ tab.label }}
          </button>
        </div>

        <!-- Right: Lyric Utilities & Minimal Window Controls -->
        <div
          class="flex-1 basis-0 flex items-center justify-end"
          data-tauri-drag-region
        >
          <div class="inline-flex items-center gap-1" data-tauri-drag-region="false">
          <template v-if="headerToolsExpanded">
          <button
            class="h-6 px-2 rounded-full text-[10px] font-normal border flex items-center gap-1 transition-colors"
            :class="
              showVisualizer
                ? 'bg-white/[0.18] text-white border-white/[0.18]'
                : 'bg-white/[0.05] text-white/50 border-transparent hover:text-white/85 hover:bg-white/[0.1]'
            "
            title="音频频谱律动（关闭可进一步降低 CPU 占用）"
            @click="showVisualizer = !showVisualizer"
          >
            律动
          </button>
          <button
            ref="settingsButton"
            class="h-6 px-2 rounded-full text-[10px] font-normal border flex items-center gap-1 transition-colors"
            :class="
              showLyricSettings
                ? 'bg-white/[0.18] text-white border-white/[0.18]'
                : 'bg-white/[0.05] text-white/50 border-transparent hover:text-white/85 hover:bg-white/[0.1]'
            "
            :title="activeTab === 'bubble' ? '冒泡设置' : '歌词设置'"
            :aria-expanded="showLyricSettings"
            @click="toggleLyricSettings"
          >
            设置
          </button>
          </template>

          <button
            type="button"
            class="w-7 h-7 rounded-full flex items-center justify-center text-white/75 hover:text-white hover:bg-white/10 transition-colors"
            :title="headerToolsExpanded ? '收起播放工具' : '展开播放工具'"
            :aria-label="headerToolsExpanded ? '收起播放工具' : '展开播放工具'"
            :aria-expanded="headerToolsExpanded"
            @click="headerToolsExpanded = !headerToolsExpanded; showLyricSettings = false"
          >
            <ChevronRight class="w-4 h-4 transition-transform" :class="headerToolsExpanded ? 'rotate-180' : ''" />
          </button>

          <template v-if="isTauriRuntime()">
            <div class="w-px h-3.5 bg-white/15 mx-1" />
            <button
              class="w-7 h-7 rounded-[7px] flex items-center justify-center text-white/55 hover:text-white hover:bg-white/10 transition-colors"
              :title="isWindowFullscreen ? '退出全屏' : '全屏'"
              :aria-label="isWindowFullscreen ? '退出全屏' : '全屏'"
              :aria-pressed="isWindowFullscreen"
              @click="toggleWindowFullscreen"
            >
              <Minimize v-if="isWindowFullscreen" class="w-3.5 h-3.5" />
              <Maximize v-else class="w-3.5 h-3.5" />
            </button>
            <button
              class="w-7 h-7 rounded-[7px] flex items-center justify-center text-white/55 hover:text-white hover:bg-white/10 transition-colors"
              title="最小化"
              @click="minimizeWin"
            >
              <Minus class="w-3.5 h-3.5" />
            </button>
            <button
              class="w-7 h-7 rounded-[7px] flex items-center justify-center text-white/55 hover:text-white hover:bg-[#e81123] transition-colors"
              title="关闭（最小化到托盘）"
              @click="closeWin"
            >
              <X class="w-3.5 h-3.5" />
            </button>
          </template>
          </div>
        </div>
      </header>

      <!-- ══════════════════════════════════════════════════════════════════ -->
      <!-- MODE 1 & 3: SPLIT LAYOUT (歌词)                            -->
      <!-- ══════════════════════════════════════════════════════════════════ -->
      <div
        v-if="activeTab === 'lyrics'"
        class="relative z-10 flex-1 min-h-0 w-full max-w-[1180px] mx-auto px-8 lg:px-14 pb-8 pt-2 grid grid-cols-1 md:grid-cols-[minmax(290px,360px)_1fr] lg:grid-cols-[390px_1fr] gap-8 lg:gap-16 items-center"
      >
        <!-- ── Left Column: Album Art + Metadata + Scrubber + Transport + Volume ── -->
        <div class="flex flex-col items-center justify-center w-full max-w-[360px] mx-auto">
          <!-- Breathing Album Artwork (scale 1.0 playing -> 0.91 paused) -->
          <div class="np-anim-cover w-full max-w-[328px] aspect-square flex items-center justify-center mb-6" @contextmenu.prevent.stop="songMenu?.open($event)">
            <div
              class="w-full h-full rounded-[16px] overflow-hidden ring-1 ring-white/[0.12] bg-white/[0.06] flex items-center justify-center transition-[transform,opacity] duration-500 ease-out transform-gpu"
              :class="isPlaying ? 'scale-100 opacity-100' : 'scale-[0.91] opacity-90'"
              style="
                box-shadow:
                  0 28px 64px rgba(0, 0, 0, 0.54),
                  0 10px 24px rgba(0, 0, 0, 0.32);
              "
            >
              <img
                v-if="playerState.picUrl"
                :src="playerState.picUrl"
                alt="album cover"
                class="w-full h-full object-cover"
              />
              <Music v-else class="w-20 h-20 text-white/25" />
            </div>
          </div>

          <!-- Track Title / Artist + Quick Action Icons -->
          <div class="np-anim-meta w-full max-w-[328px] flex flex-col items-center">
          <div class="w-full min-w-0 mb-4">
              <h2 class="text-[21px] font-semibold tracking-[-0.02em] text-white truncate leading-tight" @contextmenu.prevent.stop="songMenu?.open($event)">
                {{ playerState.currentMusic?.name || '未在播放' }}
              </h2>
              <div class="flex items-center justify-between gap-2 min-w-0 mt-1">
                <p class="min-w-0 flex-1 text-[14px] text-white/62 truncate">
                  <button v-if="playerState.currentMusic" type="button" class="hover:text-white focus-visible:text-white outline-none transition-colors cursor-pointer" :title="`搜索歌手：${playerState.currentMusic.singer}`" @click.stop="triggerGlobalSearch(playerState.currentMusic.singer)">{{ playerState.currentMusic.singer }}</button>
                  <span v-else>—</span>
                  <span v-if="playerState.currentMusic?.meta?.albumName" class="text-white/42">
                    · {{ playerState.currentMusic.meta.albumName }}
                  </span>
                </p>
                <div class="flex items-center gap-2 shrink-0">
                <QualityButton overlay />
                <button
                  v-if="playerState.currentMusic"
                  type="button"
                  class="w-8 h-8 shrink-0 rounded-full flex items-center justify-center text-white/68 hover:text-white hover:bg-white/[0.12] transition-all active:scale-90"
                  title="加入歌单"
                  aria-label="加入歌单"
                  @click="appStore.addToListTarget = [playerState.currentMusic]"
                >
                  <ListPlus class="w-[18px] h-[18px]" :stroke-width="1.65" />
                </button>
                </div>
              </div>
          </div>

          <!-- Interactive Scrubber -->
          <div class="w-full max-w-[328px] mb-3">
            <div class="group relative h-[16px] flex items-center">
              <div
                class="relative w-full h-[4px] group-hover:h-[6px] rounded-full bg-white/[0.18] transition-all duration-150"
              >
                <div
                  class="absolute inset-y-0 left-0 rounded-full transition-[width] duration-75"
                  :style="{
                    width: progressPercent + '%',
                    background: isPlaying
                      ? `linear-gradient(90deg, rgba(${palette.accent}, 0.72), #ffffff)`
                      : 'rgba(255,255,255,0.72)',
                  }"
                />
                <div
                  v-if="isPlaying && progressPercent > 0.5"
                  class="absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-[7px] h-[7px] rounded-full bg-white pointer-events-none group-hover:opacity-0 transition-opacity"
                  :style="{
                    left: progressPercent + '%',
                    boxShadow: `0 0 12px 2px rgba(${palette.accent}, 0.9)`,
                  }"
                />
                <div
                  class="absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-[13px] h-[13px] rounded-full bg-white shadow-lg pointer-events-none opacity-0 scale-75 group-hover:opacity-100 group-hover:scale-100 transition-all duration-150"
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

            <div class="flex items-center justify-between text-[11px] tnum text-white/48 mt-0.5">
              <span>{{ formatPlayTime(displayedProgress) }}</span>
              <span>-{{ formatPlayTime(remainingTime) }}</span>
            </div>
          </div>

          <!-- Borderless Transport Controls -->
          <div class="w-full max-w-[328px] flex items-center justify-center gap-6 mb-2">

            <button
              class="w-10 h-10 rounded-full flex items-center justify-center text-white/90 hover:text-white hover:bg-white/[0.1] transition-all active:scale-90"
              title="上一首"
              @click="player.prev()"
             aria-label="上一首">
              <PlayerTransportIcon action="previous" class="w-[22px] h-[22px] fill-current" />
            </button>

            <button
              class="w-13 h-13 rounded-full flex items-center justify-center text-white hover:bg-white/[0.12] transition-all active:scale-90"
              title="播放 / 暂停 (Space)"
              @click="player.togglePlay()"
             :aria-label="isPlaying ? '暂停' : '播放'">
              <Loader2 v-if="playerState.status === 'loading'" class="w-7 h-7 animate-spin" />
              <PlayerTransportIcon action="pause" v-else-if="isPlaying" class="w-[30px] h-[30px] fill-current" />
              <PlayerTransportIcon action="play" v-else class="w-[30px] h-[30px] fill-current ml-0.5" />
            </button>

            <button
              class="w-10 h-10 rounded-full flex items-center justify-center text-white/90 hover:text-white hover:bg-white/[0.1] transition-all active:scale-90"
              title="下一首"
              @click="player.next()"
             aria-label="下一首">
              <PlayerTransportIcon action="next" class="w-[22px] h-[22px] fill-current" />
            </button>

          </div>

          <!-- Secondary controls share a row with a compact volume slider. -->
          <div class="np-secondary-controls w-full max-w-[328px] flex items-center gap-2">
            <div class="flex items-center gap-0.5 shrink-0" role="group" aria-label="播放辅助功能">
              <FavoriteButton :music="playerState.currentMusic" overlay />
              <PlayModeButton variant="detail" />
              <ExplorationModeButton overlay />
              <CommentButton />
              <DetailDesktopLyricButton :accent="palette.accent" />
            </div>
          <div
            class="min-w-0 flex-1 max-w-[112px] flex items-center gap-1.5 text-white/50"
            @wheel="onVolumeWheel"
          >
            <button
              class="ms-player-tool ms-icon-btn shrink-0"
              :title="playerState.isMute ? '取消静音' : '静音'"
              @click="player.toggleMute(); onVolumeCommit()"
             :aria-label="playerState.isMute ? '取消静音' : '静音'">
              <PlayerVolumeIcon class="w-[18px] h-[18px]" :volume="playerState.volume" :muted="playerState.isMute" />
            </button>

            <div class="group relative min-w-0 flex-1 h-[14px] flex items-center">
              <div
                class="relative w-full h-[4px] group-hover:h-[5px] rounded-full bg-white/[0.18] transition-all"
              >
                <div
                  class="absolute inset-y-0 left-0 rounded-full bg-white/85"
                  :style="{ width: volumePercent + '%' }"
                />
                <div
                  class="absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-[11px] h-[11px] rounded-full bg-white shadow opacity-0 group-hover:opacity-100 transition-opacity pointer-events-none"
                  :style="{ left: volumePercent + '%' }"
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

          </div>
            <button
              type="button"
              class="ms-player-tool ms-icon-btn shrink-0"
              :data-active="appStore.showQueueDrawer"
              :title="playerState.queue.length ? `播放队列（${playerState.queue.length} 首）` : '播放队列'"
              aria-label="播放队列"
              :aria-expanded="appStore.showQueueDrawer"
              @click="appStore.showQueueDrawer = !appStore.showQueueDrawer"
            >
              <ListMusic class="w-[18px] h-[18px]" :stroke-width="1.65" />
            </button>
          </div>

          <!-- Subtle Accent-Tinted FFT Visualizer -->
          <div
            v-if="showVisualizer && activeTab === 'lyrics'"
            class="w-full max-w-[264px] h-9 mt-4 flex items-end justify-center opacity-85"
          >
            <canvas ref="splitCanvasRef" width="264" height="36" class="w-full h-full" />
          </div>
          </div>
        </div>

        <!-- ── Right Column: Synced Lyrics (tab === 'lyrics') ── -->
        <div
          v-if="activeTab === 'lyrics'"
          ref="lyricContainerRef"
          class="np-anim-lyrics h-full overflow-y-auto px-3 lg:px-5 py-[32vh] flex flex-col scroll-smooth"
          :style="{
            rowGap: `${lyricLineGap}px`,
            fontFamily: resolvedLyricFontFamily,
            maskImage: 'linear-gradient(transparent 0%, black 13%, black 84%, transparent 100%)',
          }"
          @wheel.passive="onLyricWheel"
          @contextmenu.prevent.stop="openLyricContextMenu($event)"
        >
          <div
            v-if="playerState.lyricLines.length === 0"
            class="h-full flex flex-col items-center justify-center text-center gap-3 text-white/45"
          >
            <Music class="w-10 h-10 opacity-40" />
            <p class="text-[16px] font-medium">
              <template v-if="!playerState.currentMusic">选择一首歌曲开始聆听</template>
              <template v-else-if="playerState.lyricLoading">正在匹配歌词…</template>
              <template v-else-if="playerState.currentMusic.source === 'local' && !appStore.localMusicMatch">未找到本地歌词，自动匹配未开启</template>
              <template v-else>暂无歌词或纯音乐，请静心欣赏</template>
            </p>
            <button
              v-if="playerState.currentMusic"
              type="button"
              class="mt-1 h-8 px-4 rounded-full bg-white/[0.1] hover:bg-white/[0.18] border border-white/[0.12] text-[12.5px] font-medium text-white/85 hover:text-white flex items-center gap-1.5 transition-all cursor-pointer active:scale-95"
              @click="openLyricSearchModal"
            >
              <Search class="w-3.5 h-3.5" />
              搜索匹配歌词
            </button>
          </div>

          <div
            v-if="countdown && playerState.activeLyricIndex < 0"
            data-active-lyric="true"
            class="flex px-4 py-2"
            :style="{ fontSize: `${lyricFontSize}px` }"
          >
            <LyricCountdown v-bind="countdown" />
          </div>
          <div
            v-for="(line, idx) in playerState.lyricLines"
            :key="idx"
            :data-active-lyric="idx === playerState.activeLyricIndex ? 'true' : undefined"
            class="cursor-pointer rounded-[14px] px-4 py-2 transition-[transform,opacity,background-color] duration-300 ease-out origin-left hover:bg-white/[0.06] will-change-transform"
            :class="
              idx === playerState.activeLyricIndex
                ? 'opacity-100 scale-100'
                : 'opacity-[0.28] scale-[0.9] hover:opacity-[0.65]'
            "
            @click="onLyricLineClick(line.time)"
          >
            <div
              class="leading-[1.28] tracking-[-0.02em] text-white"
              :style="{
                fontSize: `${lyricFontSize}px`,
                fontWeight: lyricFontWeight,
                ...(idx === playerState.activeLyricIndex
                  ? { textShadow: `0 4px 28px rgba(${palette.accent}, 0.34)` }
                  : {}),
              }"
            >
              <LyricCountdown v-if="countdown && idx === playerState.activeLyricIndex" v-bind="countdown" />
              <template v-else>{{ line.text }}</template>
            </div>
            <div
              v-if="showTranslation && line.translation && !(countdown && idx === playerState.activeLyricIndex)"
              class="mt-1.5 font-semibold leading-snug transition-colors duration-300"
              :style="{ fontSize: `${translationFontSize}px` }"
              :class="
                idx === playerState.activeLyricIndex
                  ? 'text-white/76'
                  : 'text-white/55'
              "
            >
              {{ line.translation }}
            </div>
            <div
              v-if="showRomaji && line.romaji && !(countdown && idx === playerState.activeLyricIndex)"
              class="mt-1 text-white/48 leading-snug"
              :style="{ fontSize: `${romajiFontSize}px` }"
            >
              {{ line.romaji }}
            </div>
          </div>
        </div>

      </div>

      <!-- ══════════════════════════════════════════════════════════════════ -->
      <!-- MODE 2 & 3: STAGE / DANMAKU VIEW (律动舞台 — MySpotify ui_stage.go)      -->
      <!-- ══════════════════════════════════════════════════════════════════ -->
      <div v-else class="relative z-10 flex-1 min-h-0 flex flex-col justify-between">
        <!-- Centered Expressive Stage Lyric -->
        <DanmakuView v-if="activeTab === 'bubble'" :music="playerState.currentMusic" :playing="isPlaying && !isSheetTransitioning" />
<div v-else
          class="flex-1 min-h-0 flex flex-col items-center justify-center px-10 lg:px-20 text-center"
          :style="{ fontFamily: resolvedLyricFontFamily }"
          @contextmenu.prevent.stop="openLyricContextMenu($event)"
        >
          <LyricCountdown v-if="countdown" v-bind="countdown" class="text-[42px]" />
          <template v-else-if="activeLyricLine">
            <!-- Previous Lyric Whisper -->
            <p
              class="text-[14px] lg:text-[16px] font-medium text-white/24 mb-5 max-w-2xl truncate min-h-[24px] transition-opacity duration-300"
            >
              {{ prevLyricLine?.text || '' }}
            </p>

            <!-- Active Kinetic Hero Line -->
            <div
              :key="playerState.activeLyricIndex + '-' + activeLyricLine.text"
              class="ms-stage-line-enter max-w-4xl"
            >
              <h1
                class="tracking-[-0.03em] leading-[1.2] text-white"
                :style="{
                  fontSize: `clamp(${Math.max(24, lyricFontSize + 2)}px, 4.5vw, ${Math.min(68, lyricFontSize + 26)}px)`,
                  fontWeight: lyricFontWeight,
                  textShadow: `0 8px 44px rgba(${palette.accent}, 0.42)`,
                }"
              >
                {{ activeLyricLine.text }}
              </h1>
              <p
                v-if="showTranslation && activeLyricLine.translation"
                class="mt-4 font-semibold text-white/74 leading-snug"
                :style="{ fontSize: `${translationFontSize}px` }"
              >
                {{ activeLyricLine.translation }}
              </p>
              <p
                v-if="showRomaji && activeLyricLine.romaji"
                class="mt-2 text-white/48"
                :style="{ fontSize: `${romajiFontSize}px` }"
              >
                {{ activeLyricLine.romaji }}
              </p>
            </div>

            <!-- Next Lyric Preview -->
            <p
              class="text-[14.5px] lg:text-[16.5px] font-medium text-white/32 mt-8 max-w-2xl truncate min-h-[24px] transition-opacity duration-300"
            >
              {{ nextLyricLine?.text || '' }}
            </p>
          </template>

          <!-- Instrumental / No Lyric Stage Centerpiece -->
          <template v-else>
            <div
              class="w-56 h-56 rounded-[18px] overflow-hidden ring-1 ring-white/15 bg-white/[0.06] flex items-center justify-center mb-6 transition-transform duration-500"
              @contextmenu.prevent.stop="songMenu?.open($event)"
              :class="isPlaying ? 'scale-100' : 'scale-95 opacity-90'"
              style="box-shadow: 0 28px 64px rgba(0, 0, 0, 0.5)"
            >
              <img
                v-if="playerState.picUrl"
                :src="playerState.picUrl"
                alt="album cover"
                class="w-full h-full object-cover"
              />
              <Music v-else class="w-16 h-16 text-white/30" />
            </div>
            <h1 class="text-[30px] font-extrabold tracking-[-0.025em] text-white" @contextmenu.prevent.stop="songMenu?.open($event)">
              {{ playerState.currentMusic?.name || '未在播放' }}
            </h1>
            <button v-if="playerState.currentMusic" type="button" class="text-[16px] text-white/60 mt-1.5 hover:text-white focus-visible:text-white outline-none transition-colors cursor-pointer" :title="`搜索歌手：${playerState.currentMusic.singer}`" @click.stop="triggerGlobalSearch(playerState.currentMusic.singer)">{{ playerState.currentMusic.singer }}</button>
            <p v-else class="text-[16px] text-white/60 mt-1.5">暂无歌词或纯音乐</p>
            <button
              v-if="playerState.currentMusic"
              type="button"
              class="mt-4 h-8 px-4 rounded-full bg-white/[0.1] hover:bg-white/[0.18] border border-white/[0.12] text-[12.5px] font-medium text-white/85 hover:text-white flex items-center gap-1.5 transition-all cursor-pointer active:scale-95"
              @click="openLyricSearchModal"
            >
              <Search class="w-3.5 h-3.5" />
              搜索匹配歌词
            </button>
          </template>
        </div>

        <!-- Symmetrical Subtle Stage Spectrum Ribbon -->
        <div
          v-if="showVisualizer"
          class="w-full max-w-[960px] h-[104px] mx-auto px-10 mb-2 flex items-end justify-center opacity-90 pointer-events-none"
        >
          <canvas ref="stageCanvasRef" width="960" height="128" class="w-full h-full" :style="{ filter: 'drop-shadow(0 0 5px rgba(' + palette.accent + ', .5))' }" />
        </div>

        <!-- Reuse the main bottom bar so stage controls stay consistent. -->
        <div class="w-full max-w-[1040px] mx-auto px-4 pb-6 pt-1 shrink-0">
          <PlayBar stage />
        </div>
      </div>
      </div>
    </div>
  </Transition>

  <CurrentSongMenu ref="songMenu" />
  <!-- ── Custom Lyric Right-Click Context Menu ── -->
  <Transition
    enter-active-class="transition duration-120 ease-out"
    enter-from-class="opacity-0 scale-[0.96]"
    enter-to-class="opacity-100 scale-100"
    leave-active-class="transition duration-90 ease-in"
    leave-from-class="opacity-100 scale-100"
    leave-to-class="opacity-0 scale-[0.97]"
  >
    <div
      v-if="lyricMenu.open && appStore.showPlayDetail"
      ref="lyricMenuRef"
      class="fixed z-[66] w-[144px] p-1 rounded-xl bg-[#18181d]/95 backdrop-blur-2xl border border-white/10 text-white shadow-xl"
      :style="{ left: `${lyricMenu.x}px`, top: `${lyricMenu.y}px` }"
      @contextmenu.prevent
    >
      <button
        class="w-full h-9 px-3 rounded-lg flex items-center gap-2 text-[13px] hover:bg-white/10 disabled:opacity-40"
        :disabled="!playerState.lyricLines.length"
        @click="openLyricCopy"
      >
        <Copy class="w-3.5 h-3.5" />复制歌词
      </button>
    </div>
  </Transition>

  <LyricCopyModal
    v-if="showLyricCopy"
    :lines="playerState.lyricLines"
    :current="playerState.activeLyricIndex"
    :show-translation="showTranslation"
    :show-romaji="showRomaji"
    @close="showLyricCopy = false"
  />

  <Transition name="popover-pop">
    <div
      v-if="showLyricSettings"
      ref="settingsPanel"
      role="dialog"
      :aria-label="activeTab === 'bubble' ? '冒泡设置' : '歌词设置'"
      class="fixed z-[65] w-[248px] max-h-[calc(100vh-16px)] overflow-y-auto py-1.5 rounded-xl bg-[#18181d]/95 backdrop-blur-2xl border border-white/[0.12] text-white shadow-[0_22px_56px_rgba(0,0,0,0.55)] select-none"
      :style="{ left: `${settingsPosition?.left ?? 0}px`, top: `${settingsPosition?.top ?? 0}px` }"
      @contextmenu.prevent
    >
      <div class="flex items-center border-b border-white/10 mb-1 px-3">
        <div class="flex-1 flex items-center gap-2 h-9 text-[13px] font-semibold cursor-move touch-none" @pointerdown="dragSettings">
          <GripHorizontal class="w-4 h-4 text-white/50" />{{ activeTab === 'bubble' ? '冒泡设置' : '歌词设置' }}
        </div>
        <button class="p-1 rounded-md text-white/60 hover:bg-white/10 hover:text-white" title="关闭设置" @click="showLyricSettings = false">
          <X class="w-4 h-4" />
        </button>
      </div>
      <DanmakuSettings v-if="activeTab === 'bubble'" />
      <template v-else>
      <!-- Font Size Row -->
      <div
        class="h-9 px-3 flex items-center justify-between gap-2 text-[13px]"
      >
        <div class="flex items-center gap-2.5 min-w-0">
          <span class="w-4 h-4 flex items-center justify-center text-white/55 shrink-0">
            <Type class="w-3.5 h-3.5" />
          </span>
          <span class="text-white/92 font-medium">主歌词字号</span>
          <span class="text-[11px] text-white/38 tnum">{{ lyricFontSize }}</span>
        </div>
        <div class="inline-flex items-center rounded-[5px] border border-white/[0.24] overflow-hidden shrink-0">
          <button
            type="button"
            class="w-[26px] h-[22px] flex items-center justify-center text-white/78 hover:text-white hover:bg-white/[0.14] disabled:opacity-35 transition-colors cursor-pointer disabled:cursor-default"
            :disabled="lyricFontSize <= 16"
            title="减小字体"
            @click="adjustLyricFontSize(-2)"
          >
            <Minus class="w-3 h-3" />
          </button>
          <div class="w-[1px] h-[22px] bg-white/[0.2]" />
          <button
            type="button"
            class="w-[26px] h-[22px] flex items-center justify-center text-white/78 hover:text-white hover:bg-white/[0.14] disabled:opacity-35 transition-colors cursor-pointer disabled:cursor-default"
            :disabled="lyricFontSize >= 48"
            title="增大字体"
            @click="adjustLyricFontSize(2)"
          >
            <Plus class="w-3 h-3" />
          </button>
        </div>
      </div>

      <!-- Translation Font Size Row -->
      <div class="h-9 px-3 flex items-center justify-between gap-2 text-[13px]">
        <div class="flex items-center gap-2.5 min-w-0">
          <span class="w-4 h-4 flex items-center justify-center text-white/55 shrink-0">
            <Type class="w-3.5 h-3.5" />
          </span>
          <span class="text-white/92 font-medium">翻译字号</span>
          <span class="text-[11px] text-white/38 tnum">{{ translationFontSize }}</span>
        </div>
        <div class="inline-flex items-center rounded-[5px] border border-white/[0.24] overflow-hidden shrink-0">
          <button
            type="button"
            class="w-[26px] h-[22px] flex items-center justify-center text-white/78 hover:text-white hover:bg-white/[0.14] disabled:opacity-35 transition-colors cursor-pointer disabled:cursor-default"
            :disabled="translationFontSize <= 10"
            title="减小翻译字号"
            @click="adjustTranslationFontSize(-2)"
          >
            <Minus class="w-3 h-3" />
          </button>
          <div class="w-[1px] h-[22px] bg-white/[0.2]" />
          <button
            type="button"
            class="w-[26px] h-[22px] flex items-center justify-center text-white/78 hover:text-white hover:bg-white/[0.14] disabled:opacity-35 transition-colors cursor-pointer disabled:cursor-default"
            :disabled="translationFontSize >= 36"
            title="增大翻译字号"
            @click="adjustTranslationFontSize(2)"
          >
            <Plus class="w-3 h-3" />
          </button>
        </div>
      </div>

      <!-- Romaji Font Size Row -->
      <div class="h-9 px-3 flex items-center justify-between gap-2 text-[13px]">
        <div class="flex items-center gap-2.5 min-w-0">
          <span class="w-4 h-4 flex items-center justify-center text-white/55 shrink-0">
            <Type class="w-3.5 h-3.5" />
          </span>
          <span class="text-white/92 font-medium">音译字号</span>
          <span class="text-[11px] text-white/38 tnum">{{ romajiFontSize }}</span>
        </div>
        <div class="inline-flex items-center rounded-[5px] border border-white/[0.24] overflow-hidden shrink-0">
          <button
            type="button"
            class="w-[26px] h-[22px] flex items-center justify-center text-white/78 hover:text-white hover:bg-white/[0.14] disabled:opacity-35 transition-colors cursor-pointer disabled:cursor-default"
            :disabled="romajiFontSize <= 8"
            title="减小音译字号"
            @click="adjustRomajiFontSize(-2)"
          >
            <Minus class="w-3 h-3" />
          </button>
          <div class="w-[1px] h-[22px] bg-white/[0.2]" />
          <button
            type="button"
            class="w-[26px] h-[22px] flex items-center justify-center text-white/78 hover:text-white hover:bg-white/[0.14] disabled:opacity-35 transition-colors cursor-pointer disabled:cursor-default"
            :disabled="romajiFontSize >= 30"
            title="增大音译字号"
            @click="adjustRomajiFontSize(2)"
          >
            <Plus class="w-3 h-3" />
          </button>
        </div>
      </div>

      <!-- Line Spacing Row -->
      <div
        class="h-9 px-3 flex items-center justify-between gap-2 text-[13px]"
      >
        <div class="flex items-center gap-2.5 min-w-0">
          <span class="w-4 h-4 flex items-center justify-center text-white/55 shrink-0">
            <MoveVertical class="w-3.5 h-3.5" />
          </span>
          <span class="text-white/92 font-medium">行距</span>
          <span class="text-[11px] text-white/38 tnum">{{ lyricLineGap }}</span>
        </div>
        <div class="inline-flex items-center rounded-[5px] border border-white/[0.24] overflow-hidden shrink-0">
          <button
            type="button"
            class="w-[26px] h-[22px] flex items-center justify-center text-white/78 hover:text-white hover:bg-white/[0.14] disabled:opacity-35 transition-colors cursor-pointer disabled:cursor-default"
            :disabled="lyricLineGap <= 4"
            title="减小行距"
            @click="adjustLyricLineGap(-4)"
          >
            <Minus class="w-3 h-3" />
          </button>
          <div class="w-[1px] h-[22px] bg-white/[0.2]" />
          <button
            type="button"
            class="w-[26px] h-[22px] flex items-center justify-center text-white/78 hover:text-white hover:bg-white/[0.14] disabled:opacity-35 transition-colors cursor-pointer disabled:cursor-default"
            :disabled="lyricLineGap >= 48"
            title="增大行距"
            @click="adjustLyricLineGap(4)"
          >
            <Plus class="w-3 h-3" />
          </button>
        </div>
      </div>

      <!-- Font Settings Row -->
      <button
        type="button"
        class="w-full h-9 px-3 flex items-center gap-2.5 text-[13px] text-white/92 hover:bg-white/[0.09] transition-colors cursor-pointer text-left"
        @click="openFontSettingsModal"
      >
        <span class="w-4 h-4 shrink-0" />
        <span class="font-medium flex-1">字体设置</span>
      </button>

      <!-- Time Offset Row -->
      <div
        class="h-9 px-3 flex items-center justify-between gap-2 text-[13px]"
      >
        <div class="flex items-center gap-2.5 min-w-0">
          <span class="w-4 h-4 shrink-0" />
          <span class="text-white/92 font-medium">时间偏移</span>
          <button
            v-if="playerState.lyricOffsetMs !== 0"
            type="button"
            class="px-1.5 py-[1px] rounded bg-white/[0.12] hover:bg-white/[0.2] text-[10.5px] text-white/80 tnum transition-colors cursor-pointer"
            title="点击重置时间偏移"
            @click="resetLyricTimeOffset"
          >
            {{ formattedLyricOffset }}
          </button>
        </div>
        <div class="inline-flex items-center gap-1 shrink-0">
          <button
            type="button"
            class="w-[26px] h-[22px] rounded-[5px] flex items-center justify-center text-white/78 hover:text-white hover:bg-white/[0.14] transition-colors cursor-pointer"
            title="延后 0.5 秒"
            @click="adjustLyricTimeOffset(-500)"
          >
            <ArrowLeft class="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            class="w-[26px] h-[22px] rounded-[5px] flex items-center justify-center text-white/78 hover:text-white hover:bg-white/[0.14] transition-colors cursor-pointer"
            title="提前 0.5 秒"
            @click="adjustLyricTimeOffset(500)"
          >
            <ArrowRight class="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      <button
        type="button"
        class="w-full h-9 px-3 flex items-center gap-2.5 text-[13px] text-white/90 hover:bg-white/[0.09] transition-colors"
        @click="resetLyricStyle"
      >
        <RotateCcw class="w-4 h-4 text-white/55" />重置歌词样式
      </button>

      <div class="my-1.5 mx-3 h-[1px] bg-white/[0.1]" />

      <!-- Translation Lyric Toggle -->
      <button
        type="button"
        class="w-full h-9 px-3 flex items-center justify-between gap-2.5 text-[13px] transition-colors text-left"
        :class="
          hasTranslationLyric
            ? 'text-white/92 hover:bg-white/[0.09] cursor-pointer'
            : 'text-white/32 cursor-default'
        "
        :disabled="!hasTranslationLyric"
        @click="toggleTranslationFromMenu"
      >
        <div class="flex items-center gap-2.5">
          <span class="w-4 h-4 flex items-center justify-center shrink-0">
            <Check v-if="hasTranslationLyric && showTranslation" class="w-3.5 h-3.5 text-white" />
          </span>
          <span class="font-medium">翻译歌词</span>
        </div>
      </button>

      <!-- Romaji Lyric Toggle -->
      <button
        type="button"
        class="w-full h-9 px-3 flex items-center justify-between gap-2.5 text-[13px] transition-colors text-left"
        :class="
          hasRomajiLyric
            ? 'text-white/92 hover:bg-white/[0.09] cursor-pointer'
            : 'text-white/32 cursor-default'
        "
        :disabled="!hasRomajiLyric"
        @click="toggleRomajiFromMenu"
      >
        <div class="flex items-center gap-2.5">
          <span class="w-4 h-4 flex items-center justify-center shrink-0">
            <Check v-if="hasRomajiLyric && showRomaji" class="w-3.5 h-3.5 text-white" />
          </span>
          <span class="font-medium">音译歌词</span>
        </div>
      </button>

      <!-- Direct Search Lyric Entry -->
      <button
        type="button"
        class="w-full h-9 px-3 flex items-center gap-2.5 text-[13px] text-white/92 hover:bg-white/[0.09] transition-colors cursor-pointer text-left"
        @click="openLyricSearchModal"
      >
        <span class="w-4 h-4 flex items-center justify-center text-white/60 shrink-0">
          <Search class="w-3.5 h-3.5" />
        </span>
        <span class="font-medium">搜索歌词</span>
      </button>
      </template>
    </div>
  </Transition>

  <!-- ── Lyric Font & Layout Settings Modal ── -->
  <Transition
    enter-active-class="transition duration-180 ease-out"
    enter-from-class="opacity-0"
    enter-to-class="opacity-100"
    leave-active-class="transition duration-140 ease-in"
    leave-from-class="opacity-100"
    leave-to-class="opacity-0"
  >
    <div
      v-if="showFontSettingsModal && appStore.showPlayDetail"
      class="fixed inset-0 z-[70] flex items-center justify-center p-5 bg-black/58 backdrop-blur-md select-none"
      @click.self="showFontSettingsModal = false"
      @contextmenu.prevent
    >
      <div
        class="w-full max-w-[460px] rounded-[18px] bg-[#17171d]/96 border border-white/[0.12] text-white shadow-[0_28px_80px_rgba(0,0,0,0.72)] overflow-hidden"
      >
        <div class="px-5 py-4 border-b border-white/[0.08] flex items-center justify-between">
          <h3 class="text-[15.5px] font-bold flex items-center gap-2">
            <Type class="w-4 h-4 text-white/75" />
            歌词字体设置
          </h3>
          <button
            type="button"
            class="w-8 h-8 rounded-full flex items-center justify-center text-white/60 hover:text-white hover:bg-white/[0.1] transition-colors cursor-pointer"
            @click="showFontSettingsModal = false"
          >
            <X class="w-4 h-4" />
          </button>
        </div>

        <div class="p-5 space-y-5 max-h-[72vh] overflow-y-auto">
          <!-- Live Preview Card -->
          <div
            class="rounded-[12px] px-4 py-4 bg-white/[0.05] border border-white/[0.08] flex flex-col justify-center overflow-hidden"
            :style="{ fontFamily: resolvedLyricFontFamily, rowGap: `${Math.min(28, lyricLineGap)}px` }"
          >
            <div
              class="text-white leading-[1.28] truncate"
              :style="{
                fontSize: `${Math.min(34, lyricFontSize)}px`,
                fontWeight: lyricFontWeight,
              }"
            >
              {{ activeLyricLine?.text || '记得四哥发哥都已见过面' }}
            </div>
            <div
              class="text-white/42 leading-[1.28] truncate"
              :style="{
                fontSize: `${Math.min(34, lyricFontSize)}px`,
                fontWeight: lyricFontWeight,
              }"
            >
              {{ nextLyricLine?.text || '后来荣升主角太突然' }}
            </div>
          </div>

          <!-- Preset Font Families -->
          <div class="space-y-2">
            <div class="text-[12.5px] font-medium text-white/65">常用字体</div>
            <div class="grid grid-cols-3 gap-2">
              <button
                v-for="opt in DESKTOP_LYRIC_FONT_OPTIONS"
                :key="opt.key"
                type="button"
                class="h-9 px-2.5 rounded-[9px] text-[12.5px] border transition-all truncate cursor-pointer"
                :style="{ fontFamily: opt.css }"
                :class="
                  (opt.key === 'system' && !lyricFontFamilyKey) || lyricFontFamilyKey === opt.key
                    ? 'bg-white/[0.18] border-white/35 text-white font-semibold'
                    : 'bg-white/[0.05] border-white/[0.08] text-white/75 hover:bg-white/[0.1]'
                "
                @click="setLyricFontFamily(opt.key); customFontInput = ''"
              >
                {{ opt.label }}
              </button>
            </div>
          </div>

          <!-- System Installed Font Dropdown / Custom Input -->
          <div class="space-y-2">
            <div class="flex items-center justify-between">
              <span class="text-[12.5px] font-medium text-white/65">系统字体 / 自定义字体名称</span>
              <span v-if="loadingSystemFonts" class="text-[11px] text-white/40">读取中...</span>
            </div>
            <div class="flex items-center gap-2">
              <select
                class="ms-select-solid flex-1" aria-label="歌词字体"
                :value="availableSystemFonts.includes(lyricFontFamilyKey) ? lyricFontFamilyKey : ''"
                @change="
                  (e) => {
                    const val = (e.target as HTMLSelectElement).value
                    if (val) {
                      customFontInput = val
                      setLyricFontFamily(val)
                    }
                  }
                "
              >
                <option value="">选择系统已安装字体...</option>
                <option v-for="font in availableSystemFonts" :key="font" :value="font">
                  {{ font }}
                </option>
              </select>
            </div>
            <div class="flex items-center gap-2">
              <input
                v-model="customFontInput"
                type="text"
                placeholder="或手动输入字体名，如 HarmonyOS Sans SC"
                class="flex-1 h-8.5 px-3 rounded-[9px] bg-white/[0.06] border border-white/[0.1] text-[12.5px] text-white placeholder:text-white/32 outline-none focus:border-white/30 select-text"
                @keyup.enter="applyCustomFontInput"
                @contextmenu.stop
              />
              <button
                type="button"
                class="h-8.5 px-3 rounded-[9px] bg-white/[0.12] hover:bg-white/[0.2] text-[12px] font-medium text-white transition-colors cursor-pointer shrink-0"
                @click="applyCustomFontInput"
              >
                应用
              </button>
            </div>
          </div>

          <!-- Font Weight -->
          <div class="space-y-2">
            <div class="text-[12.5px] font-medium text-white/65">字重</div>
            <div class="grid grid-cols-4 gap-2">
              <button
                v-for="w in DESKTOP_LYRIC_WEIGHT_OPTIONS"
                :key="w.value"
                type="button"
                class="h-8.5 rounded-[9px] text-[12.5px] border transition-all cursor-pointer"
                :style="{ fontWeight: w.value }"
                :class="
                  lyricFontWeight === w.value
                    ? 'bg-white/[0.18] border-white/35 text-white'
                    : 'bg-white/[0.05] border-white/[0.08] text-white/75 hover:bg-white/[0.1]'
                "
                @click="setLyricFontWeight(w.value)"
              >
                {{ w.label }}
              </button>
            </div>
          </div>

          <!-- Font Size & Line Gap Sliders -->
          <div class="grid grid-cols-2 gap-4 pt-1">
            <div class="space-y-1.5">
              <div class="flex items-center justify-between text-[12.5px]">
                <span class="text-white/65">主歌词字号</span>
                <span class="tnum text-white/85 font-medium">{{ lyricFontSize }}px</span>
              </div>
              <input
                type="range"
                min="16"
                max="48"
                step="1"
                :value="lyricFontSize"
                class="w-full accent-white cursor-pointer"
                @input="(e) => setLyricFontSize(Number((e.target as HTMLInputElement).value))"
              />
            </div>

            <div class="space-y-1.5">
              <div class="flex items-center justify-between text-[12.5px]">
                <span class="text-white/65">翻译字号</span>
                <span class="tnum text-white/85 font-medium">{{ translationFontSize }}px</span>
              </div>
              <input
                type="range"
                min="10"
                max="36"
                step="1"
                :value="translationFontSize"
                class="w-full accent-white cursor-pointer"
                @input="(e) => setTranslationFontSize(Number((e.target as HTMLInputElement).value))"
              />
            </div>

            <div class="space-y-1.5">
              <div class="flex items-center justify-between text-[12.5px]">
                <span class="text-white/65">音译字号</span>
                <span class="tnum text-white/85 font-medium">{{ romajiFontSize }}px</span>
              </div>
              <input
                type="range"
                min="8"
                max="30"
                step="1"
                :value="romajiFontSize"
                class="w-full accent-white cursor-pointer"
                @input="(e) => setRomajiFontSize(Number((e.target as HTMLInputElement).value))"
              />
            </div>

            <div class="space-y-1.5">
              <div class="flex items-center justify-between text-[12.5px]">
                <span class="text-white/65">行距</span>
                <span class="tnum text-white/85 font-medium">{{ lyricLineGap }}px</span>
              </div>
              <input
                type="range"
                min="4"
                max="48"
                step="2"
                :value="lyricLineGap"
                class="w-full accent-white cursor-pointer"
                @input="(e) => setLyricLineGap(Number((e.target as HTMLInputElement).value))"
              />
            </div>
          </div>
        </div>

        <div class="px-5 py-3.5 border-t border-white/[0.08] flex items-center justify-between">
          <button
            type="button"
            class="h-8 px-3 rounded-[9px] text-[12.5px] text-white/68 hover:text-white hover:bg-white/[0.08] flex items-center gap-1.5 transition-colors cursor-pointer"
            @click="resetLyricStyle(); customFontInput = ''"
          >
            <RotateCcw class="w-3.5 h-3.5" />
            恢复默认
          </button>
          <button
            type="button"
            class="h-8 px-4 rounded-[9px] text-[12.5px] font-semibold bg-white text-[#121216] hover:bg-white/90 transition-colors cursor-pointer"
            @click="showFontSettingsModal = false"
          >
            完成
          </button>
        </div>
      </div>
    </div>
  </Transition>

  <!-- ── Lyric Search & Match Modal ── -->
  <LyricSearchModal
    :open="showLyricSearchModal && appStore.showPlayDetail"
    :music="playerState.currentMusic"
    @close="showLyricSearchModal = false"
  />
  </Teleport>
</template>

<style scoped>
.np-secondary-controls :deep(.ms-player-tool) {
  width: 32px;
  height: 32px;
  color: rgba(255, 255, 255, .65) !important;
  background: transparent !important;
  border: 0;
  box-shadow: none !important;
}

.np-secondary-controls :deep(.ms-player-tool:hover) {
  color: white !important;
}

.np-secondary-controls :deep(.ms-player-tool[data-active='true']),
.np-secondary-controls :deep(.ms-player-tool[aria-pressed='true']) {
  color: var(--ms-accent) !important;
}

.np-secondary-controls :deep([data-exploration-toggle='true'][aria-pressed='true']) {
  color: #eab308 !important;
}
</style>
