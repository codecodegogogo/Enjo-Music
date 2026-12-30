<script setup lang="ts">
// GlassSearch.vue — Vue 3 port of bilalgursen/liquid-glass `glass-search.tsx` (MIT),
// tailored for Enjo Music's desktop TitleBar:
// - Unified WebGL2 liquid-glass body that springs open downward into History, Hot Search & Live Suggestions
// - Up to 4 circular platform droplets that bud off the resting pill on hover with gooey metaball bridges
// - Inline ghost autocomplete (Tab / ArrowRight) & flowing marquee placeholder when narrowed
// - Automatically degrades to lightweight CSS when `appStore.reduceEffects` or reduced-motion is active

import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { Flame, History, Loader2, RefreshCw, Search, Trash2, X } from 'lucide-vue-next'
import { getHotSearch, getSearchTips } from '@/core/music'
import {
  appStore,
  clearSearchHistory,
  removeSearchHistoryItem,
  triggerGlobalSearch,
} from '@/core/store'
import { shortcutStatus } from '@/core/shortcuts'
import { visualEffectsLimited } from '@/core/visualPerformance'
import {
  ONLINE_SOURCES,
  SOURCE_META,
  type OnlineSourceId,
  type SearchSourceId,
} from '@/types/lx'
import { getGlassEngine, stepSpring, type GlassTempo, type Spring } from './engine'
import GlassLayer from './GlassLayer.vue'
import { useGlassTempo, type GlassMaterial, type GlassOptics } from './glass-layer'
import { DEFAULT_SURFACE, injectGlassSurface, type GlassSurface } from './glass-surface'

const props = withDefaults(
  defineProps<{
    placeholder?: string
    layersAfter?: number
    material?: GlassMaterial
    surface?: GlassSurface
    tint?: number
    blur?: number
    optics?: GlassOptics
    tempo?: GlassTempo
  }>(),
  {
    placeholder: '搜索歌曲、歌手或专辑',
    layersAfter: 450,
    material: 'clear',
    tempo: 'quick',
  },
)

// Proportioned for Enjo Music's 56px TitleBar (original library is 48px)
const HEIGHT = 36
const DROPLETS = 4

const SEARCH_QUICK = {
  opening: { mass: 1, stiffness: 545, damping: 47 },
  closing: { mass: 1, stiffness: 841, damping: 58 },
  rowMs: 250,
  rowBackMs: 200,
}

const SEARCH = {
  gap: 6,
  bodyMin: 128,
  opening: { mass: 7, stiffness: 586, damping: 132 },
  closing: { mass: 4, stiffness: 307, damping: 132 },
  meltMs: 91,
  rowMs: 500,
  rowBackMs: 248,
  iconFrom: 0.7,
  iconTo: 0.99,
  iconScale: 0.4,
  iconBlur: 7,
  flowSpeed: 42,
  flowGap: 36,
}

const FLOW_FADE =
  'linear-gradient(to right,transparent,#000 12px,#000 calc(100% - 12px),transparent)'

const OPTICS: GlassOptics = {
  outlineColor: '#000000',
  outlineAlpha: 0.1,
  outlineWidth: 0.8,
  refraction: 0.34,
  bendDepth: 0.62,
  dispersion: 0.04,
  inner: 0.16,
  reflection: 0.18,
  caustic: 0.12,
  rim: 0.52,
  mirror: 0.14,
  saturation: 1.22,
  shadow: 1.15,
  shadowSoftness: 2.8,
  shadowOffset: 1.2,
  shadowFlush: true,
}

const FALLBACK_CLASSES: Record<GlassMaterial, string> = {
  clear:
    'ring-1 ring-inset ring-black/[0.11] bg-white/88 text-[var(--ms-text)] shadow-[0_8px_28px_-6px_rgba(0,0,0,0.16)] backdrop-blur-xl dark:ring-white/[0.14] dark:bg-[#232328]/92 dark:text-[#f5f5f7] dark:shadow-[0_12px_32px_-6px_rgba(0,0,0,0.45)] data-[glass-tone=dark]:text-[#f5f5f7] data-[glass-tone=light]:text-[#1d1d1f]',
  tinted: '',
}

interface DropletSource {
  id: OnlineSourceId
  label: string
  glyph: string
  color: string
}

const DROPLET_SOURCES: DropletSource[] = [
  { id: 'kw', label: SOURCE_META.kw.name, glyph: '酷', color: SOURCE_META.kw.color },
  { id: 'kg', label: SOURCE_META.kg.name, glyph: '狗', color: SOURCE_META.kg.color },
  { id: 'tx', label: SOURCE_META.tx.name, glyph: 'Q', color: SOURCE_META.tx.color },
  { id: 'wy', label: SOURCE_META.wy.name, glyph: '云', color: SOURCE_META.wy.color },
]

const sourceTabs: Array<{ id: SearchSourceId; label: string }> = [
  { id: 'all', label: '聚合' },
  ...ONLINE_SOURCES.map((id) => ({
    id,
    label: SOURCE_META[id].name.replace(/音乐$/, ''),
  })),
]

const HOT_CACHE_TTL_MS = 5 * 60 * 1000
const hotCache = new Map<OnlineSourceId, { list: string[]; ts: number }>()

const containerRef = ref<HTMLElement | null>(null)
const hostRef = ref<HTMLDivElement | null>(null)
const clipRef = ref<HTMLDivElement | null>(null)
const bodyRef = ref<HTMLDivElement | null>(null)
const inputRef = ref<HTMLInputElement | null>(null)
const room2Ref = ref<HTMLDivElement | null>(null)
const sizerRef = ref<HTMLSpanElement | null>(null)

const localQuery = ref(appStore.searchQuery)
const panelOpen = ref(false)
const leaving = ref(false)
const hovered = ref(false)
const rested = ref(false)
const melting = ref(false)
const activeSuggestionIndex = ref(-1)

const bodyHeight = ref(0)
const hostWidth = ref(0)
const flowWidth = ref(0)

const hotKeywords = ref<string[]>([])
const hotLoading = ref(false)
const tipKeywords = ref<string[]>([])
const tipLoading = ref(false)

let hotReqSeq = 0
let tipReqSeq = 0
let tipDebounceTimer: ReturnType<typeof setTimeout> | null = null
let restTimer: ReturnType<typeof setTimeout> | null = null
let meltTimer: ReturnType<typeof setTimeout> | null = null
let releaseSpringLoop: (() => void) | null = null
let bodyResizeObserver: ResizeObserver | null = null
let placeholderResizeObserver: ResizeObserver | null = null

const tallSpring: Spring = { x: HEIGHT, v: 0 }

const tempoRef = useGlassTempo(() => props.tempo)
const quick = computed(() => tempoRef.value === 'quick')
const timing = computed(() => (quick.value ? SEARCH_QUICK : SEARCH))

const inheritedSurface = injectGlassSurface()
const madeSurface = computed<GlassSurface>(
  () =>
    props.surface ??
    inheritedSurface ??
    (props.tint === undefined && props.blur === undefined && !props.optics
      ? DEFAULT_SURFACE
      : 'liquid'),
)
const effectiveTint = computed(() => props.tint ?? 0.8)
const effectiveBlur = computed(() => props.blur ?? 5)
const mergedOptics = computed<GlassOptics>(() => ({
  ...OPTICS,
  ...props.optics,
  dark: { ...OPTICS.dark, ...props.optics?.dark },
}))

const trimmedQuery = computed(() => localQuery.value.trim())

const chosenSource = computed(() => {
  if (appStore.searchSource === 'all') return null
  const id = appStore.searchSource as OnlineSourceId
  return {
    id,
    label: SOURCE_META[id].name.replace(/音乐$/, ''),
    color: SOURCE_META[id].color,
  }
})

const activeHotSource = computed<OnlineSourceId>(() =>
  appStore.searchSource === 'all' ? 'kw' : (appStore.searchSource as OnlineSourceId),
)

const matchedHistory = computed(() => {
  const q = trimmedQuery.value.toLowerCase()
  if (!q) return []
  return appStore.searchHistory
    .filter((item) => item.toLowerCase().includes(q) && item.toLowerCase() !== q)
    .slice(0, 3)
})

interface SuggestionItem {
  text: string
  kind: 'direct' | 'history' | 'tip'
}

const suggestionItems = computed<SuggestionItem[]>(() => {
  const q = trimmedQuery.value
  if (!q) return []

  const items: SuggestionItem[] = [{ text: q, kind: 'direct' }]
  const seen = new Set<string>([q.toLowerCase()])

  for (const h of matchedHistory.value) {
    const key = h.toLowerCase()
    if (!seen.has(key)) {
      seen.add(key)
      items.push({ text: h, kind: 'history' })
    }
  }

  for (const tip of tipKeywords.value) {
    const key = tip.toLowerCase()
    if (!seen.has(key)) {
      seen.add(key)
      items.push({ text: tip, kind: 'tip' })
    }
  }

  return items
})

// Letters compare without case or accents for inline ghost autocomplete
function fold(text: string): string {
  return text
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/ı/g, 'i')
    .toLowerCase()
}

// Inline ghost completion from the top matching history or search tip
const topCompletionTarget = computed(() => {
  const raw = localQuery.value
  if (!raw || raw.length >= 32) return null
  const foldedRaw = fold(raw)
  const candidates = suggestionItems.value.filter((i) => i.kind !== 'direct')
  for (const c of candidates) {
    if (c.text.length > raw.length && fold(c.text.slice(0, raw.length)) === foldedRaw) {
      return c
    }
  }
  return null
})

const completionSuffix = computed(() => {
  const target = topCompletionTarget.value
  if (!target) return ''
  return target.text.slice(localQuery.value.length)
})

// Droplet layout: up to 4 circular platform buttons that bud off the right end when resting empty under hover
const fitCount = computed(() =>
  Math.min(DROPLETS, Math.floor((hostWidth.value - SEARCH.bodyMin) / (HEIGHT + SEARCH.gap))),
)
const droplets = computed(() => (fitCount.value > 1 ? DROPLET_SOURCES.slice(0, fitCount.value) : []))

const waitable = computed(
  () => hovered.value && !panelOpen.value && localQuery.value === '' && droplets.value.length > 0,
)

watch(waitable, (canWait) => {
  if (restTimer) {
    clearTimeout(restTimer)
    restTimer = null
  }
  if (!canWait) {
    rested.value = false
    return
  }
  restTimer = setTimeout(() => {
    restTimer = null
    rested.value = true
  }, Math.max(0, props.layersAfter))
})

const apart = computed(() => waitable.value && rested.value)
const dropletRoom = computed(() => droplets.value.length * (HEIGHT + SEARCH.gap))
const focusExpr = `(var(--glass-drop-out, 1) - ${SEARCH.iconFrom}) / ${Math.max(0.01, SEARCH.iconTo - SEARCH.iconFrom)}`

watch(apart, (isApart, wasApart) => {
  if (wasApart === isApart) return
  if (!isApart) {
    melting.value = true
    if (meltTimer) clearTimeout(meltTimer)
    meltTimer = setTimeout(() => {
      meltTimer = null
      melting.value = false
    }, SEARCH.meltMs)
  } else {
    if (meltTimer) {
      clearTimeout(meltTimer)
      meltTimer = null
    }
    melting.value = false
  }
})

// Keep content mounted while the glass body springs shut so the bottom edge cleanly curtains over it
watch(panelOpen, (isOpen, wasOpen) => {
  if (wasOpen !== isOpen) {
    leaving.value = !isOpen
  }
  if (isOpen) {
    if (trimmedQuery.value) {
      scheduleLoadTips(trimmedQuery.value)
    } else {
      void loadHotKeywords(false)
    }
  }
})

// Target total height of the single liquid glass body
const goalHeight = computed(() => HEIGHT + (panelOpen.value && !melting.value ? bodyHeight.value : 0))

function isReducedMotion(): boolean {
  if (appStore.reduceEffects || visualEffectsLimited.value) return true
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  )
}

function stopSpringAnimation() {
  if (releaseSpringLoop) {
    releaseSpringLoop()
    releaseSpringLoop = null
  }
}

function animateHostHeight() {
  stopSpringAnimation()
  const el = hostRef.value
  const inside = clipRef.value
  if (!el || !inside) return

  const goal = goalHeight.value
  const isOpen = panelOpen.value
  const currentTime = timing.value

  const land = () => {
    tallSpring.x = goal
    tallSpring.v = 0
    el.style.height = inside.style.height = `${goal}px`
    el.dispatchEvent(new Event('glass-measure'))
    if (!isOpen) leaving.value = false
  }

  if (isReducedMotion()) {
    land()
    return
  }

  // Already open and settled: resize immediately as results arrive while typing
  const growing = Math.abs(tallSpring.v) > 0.5
  if (isOpen && !growing && tallSpring.x > HEIGHT + 0.5) {
    land()
    return
  }

  const advance = (dt: number) => {
    const { mass, stiffness, damping } = isOpen ? currentTime.opening : currentTime.closing
    const m = Math.max(0.05, mass)
    const k = Math.max(1, stiffness)
    const moving = stepSpring(
      tallSpring,
      goal,
      {
        omega: Math.sqrt(k / m),
        zeta: Math.max(0.05, damping) / (2 * Math.sqrt(k * m)),
      },
      Math.min(dt, 1 / 30),
    )
    // Clip stays 1 frame behind the host so content never protrudes past the glass edge
    inside.style.height = el.style.height
    el.style.height = `${Math.max(HEIGHT * 0.85, tallSpring.x).toFixed(2)}px`
    el.dispatchEvent(new Event('glass-measure'))
    if (!moving) land()
    return moving
  }

  let done = false
  const engine = appStore.reduceEffects || visualEffectsLimited.value ? null : getGlassEngine()
  if (engine) {
    const release = engine.drive((dt) => !done && advance(dt))
    releaseSpringLoop = () => {
      done = true
      release()
    }
    return
  }

  let raf = 0
  let lastTs = 0
  const tick = (now: number) => {
    if (done) return
    const dt = lastTs ? (now - lastTs) / 1000 : 1 / 60
    lastTs = now
    if (advance(dt)) raf = requestAnimationFrame(tick)
  }
  raf = requestAnimationFrame(tick)
  releaseSpringLoop = () => {
    done = true
    cancelAnimationFrame(raf)
  }
}

watch([goalHeight, panelOpen, timing], () => {
  animateHostHeight()
})

// Keep localQuery synced with external store mutations
watch(
  () => appStore.searchQuery,
  (val) => {
    if (val !== localQuery.value) {
      localQuery.value = val
    }
  },
)

watch(
  () => appStore.showPlayDetail,
  (open) => {
    if (open) closePanel(true)
  },
)

watch(trimmedQuery, (q) => {
  if (!panelOpen.value) return
  if (q) {
    scheduleLoadTips(q)
  } else {
    scheduleLoadTips('')
    void loadHotKeywords(false)
  }
})

watch(
  () => appStore.searchSource,
  () => {
    if (!panelOpen.value) return
    if (trimmedQuery.value) {
      scheduleLoadTips(trimmedQuery.value)
    } else {
      void loadHotKeywords(false)
    }
  },
)

watch(suggestionItems, (items) => {
  if (activeSuggestionIndex.value >= items.length) {
    activeSuggestionIndex.value = -1
  }
})

async function loadHotKeywords(force = false) {
  const src = activeHotSource.value
  if (!force) {
    const cached = hotCache.get(src)
    if (cached && Date.now() - cached.ts < HOT_CACHE_TTL_MS && cached.list.length > 0) {
      hotKeywords.value = cached.list
      hotLoading.value = false
      return
    }
  }

  const seq = ++hotReqSeq
  hotLoading.value = true
  try {
    const list = await getHotSearch(src)
    if (seq !== hotReqSeq) return
    hotKeywords.value = list
    if (list.length > 0) {
      hotCache.set(src, { list, ts: Date.now() })
    }
  } catch {
    if (seq !== hotReqSeq) return
    hotKeywords.value = []
  } finally {
    if (seq === hotReqSeq) {
      hotLoading.value = false
    }
  }
}

function scheduleLoadTips(keyword: string) {
  if (tipDebounceTimer) {
    clearTimeout(tipDebounceTimer)
    tipDebounceTimer = null
  }
  const q = keyword.trim()
  if (!q) {
    tipReqSeq += 1
    tipKeywords.value = []
    tipLoading.value = false
    return
  }

  tipLoading.value = true
  tipDebounceTimer = setTimeout(async () => {
    const seq = ++tipReqSeq
    try {
      const list = await getSearchTips(q, appStore.searchSource)
      if (seq !== tipReqSeq) return
      tipKeywords.value = list
    } catch {
      if (seq !== tipReqSeq) return
      tipKeywords.value = []
    } finally {
      if (seq === tipReqSeq) {
        tipLoading.value = false
      }
    }
  }, 180)
}

function selectSource(src: SearchSourceId) {
  if (appStore.searchSource === src) return
  appStore.searchSource = src
  if (trimmedQuery.value) {
    scheduleLoadTips(trimmedQuery.value)
  } else {
    void loadHotKeywords(false)
  }
}

function pickDroplet(src: OnlineSourceId) {
  // Clicking the active platform droplet toggles back to aggregated search
  appStore.searchSource = appStore.searchSource === src ? 'all' : src
  openPanel()
  inputRef.value?.focus()
}

function openPanel() {
  panelOpen.value = true
}

function closePanel(blurInput = false) {
  panelOpen.value = false
  activeSuggestionIndex.value = -1
  if (blurInput) {
    inputRef.value?.blur()
  }
}

function executeSearch(keyword: string) {
  const q = keyword.trim()
  if (!q) {
    openPanel()
    return
  }
  localQuery.value = q
  closePanel(true)
  triggerGlobalSearch(q)
}

function submitSearch() {
  if (
    panelOpen.value &&
    activeSuggestionIndex.value >= 0 &&
    activeSuggestionIndex.value < suggestionItems.value.length
  ) {
    executeSearch(suggestionItems.value[activeSuggestionIndex.value].text)
    return
  }
  executeSearch(localQuery.value)
}

function handleKeydown(e: KeyboardEvent) {
  const input = e.currentTarget as HTMLInputElement
  const atEnd =
    input.selectionStart === localQuery.value.length &&
    input.selectionEnd === localQuery.value.length

  if (
    completionSuffix.value &&
    topCompletionTarget.value &&
    ((e.key === 'Tab' && !e.shiftKey) || (e.key === 'ArrowRight' && atEnd))
  ) {
    e.preventDefault()
    localQuery.value = topCompletionTarget.value.text
    activeSuggestionIndex.value = -1
    return
  }

  if (e.key === 'Backspace' && !localQuery.value && chosenSource.value) {
    e.preventDefault()
    selectSource('all')
    return
  }

  if (e.key === 'Escape') {
    e.preventDefault()
    closePanel(true)
    return
  }

  if (e.key === 'ArrowDown') {
    if (!panelOpen.value) {
      openPanel()
      return
    }
    if (suggestionItems.value.length > 0) {
      e.preventDefault()
      activeSuggestionIndex.value =
        (activeSuggestionIndex.value + 1) % suggestionItems.value.length
    }
    return
  }

  if (e.key === 'ArrowUp') {
    if (panelOpen.value && suggestionItems.value.length > 0) {
      e.preventDefault()
      activeSuggestionIndex.value =
        activeSuggestionIndex.value <= 0
          ? suggestionItems.value.length - 1
          : activeSuggestionIndex.value - 1
    }
    return
  }

  if (e.key === 'Enter') {
    e.preventDefault()
    submitSearch()
  }
}

function handleInput() {
  activeSuggestionIndex.value = -1
  if (!panelOpen.value) {
    openPanel()
  }
}

function clearSearch() {
  localQuery.value = ''
  appStore.searchQuery = ''
  activeSuggestionIndex.value = -1
  panelOpen.value = true
  inputRef.value?.focus()
}

function handleHostPointerDown(e: PointerEvent) {
  const target = e.target as Element | null
  if (target && target.closest('button, input, [role="option"]')) return
  e.preventDefault()
  openPanel()
  inputRef.value?.focus()
}

function handlePointerEnter(e: PointerEvent) {
  if (e.pointerType === 'mouse') {
    hovered.value = true
  }
}

function handlePointerLeave() {
  hovered.value = false
}

function handleGlobalPointerDown(e: PointerEvent) {
  if (!panelOpen.value) return
  const target = e.target as Node | null
  if (target && containerRef.value?.contains(target)) {
    return
  }
  closePanel(true)
}

function handleGlobalSearchShortcut(e: KeyboardEvent) {
  if (shortcutStatus.recording) return
  if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'k') {
    e.preventDefault()
    if (appStore.showPlayDetail) appStore.showPlayDetail = false
    openPanel()
    inputRef.value?.focus()
    inputRef.value?.select()
  }
}

function splitHighlight(text: string, keyword: string): Array<{ part: string; match: boolean }> {
  const q = keyword.trim()
  if (!q) return [{ part: text, match: false }]
  const lowerText = text.toLowerCase()
  const lowerQ = q.toLowerCase()
  const idx = lowerText.indexOf(lowerQ)
  if (idx < 0) return [{ part: text, match: false }]

  const segments: Array<{ part: string; match: boolean }> = []
  if (idx > 0) segments.push({ part: text.slice(0, idx), match: false })
  segments.push({ part: text.slice(idx, idx + q.length), match: true })
  if (idx + q.length < text.length) {
    segments.push({ part: text.slice(idx + q.length), match: false })
  }
  return segments
}

onMounted(() => {
  window.addEventListener('pointerdown', handleGlobalPointerDown, true)
  window.addEventListener('keydown', handleGlobalSearchShortcut)

  const bodyEl = bodyRef.value
  const hostEl = hostRef.value
  if (bodyEl && hostEl) {
    bodyResizeObserver = new ResizeObserver(() => {
      bodyHeight.value = bodyEl.offsetHeight
      hostWidth.value = hostEl.offsetWidth
    })
    bodyResizeObserver.observe(bodyEl)
    bodyResizeObserver.observe(hostEl)
    bodyHeight.value = bodyEl.offsetHeight
    hostWidth.value = hostEl.offsetWidth
  }

  const boxEl = room2Ref.value
  const textEl = sizerRef.value
  if (boxEl && textEl) {
    const measurePlaceholder = () => {
      flowWidth.value = textEl.offsetWidth > boxEl.clientWidth + 0.5 ? textEl.offsetWidth : 0
    }
    placeholderResizeObserver = new ResizeObserver(measurePlaceholder)
    placeholderResizeObserver.observe(boxEl)
    placeholderResizeObserver.observe(textEl)
    measurePlaceholder()
  }
})

onBeforeUnmount(() => {
  window.removeEventListener('pointerdown', handleGlobalPointerDown, true)
  window.removeEventListener('keydown', handleGlobalSearchShortcut)
  stopSpringAnimation()
  bodyResizeObserver?.disconnect()
  placeholderResizeObserver?.disconnect()
  if (tipDebounceTimer) clearTimeout(tipDebounceTimer)
  if (restTimer) clearTimeout(restTimer)
  if (meltTimer) clearTimeout(meltTimer)
})
</script>

<template>
  <div
    ref="containerRef"
    data-tauri-drag-region="false"
    :class="['relative h-[36px] w-[264px] sm:w-[284px] md:w-[304px] max-w-[calc(100vw-230px)] shrink-0', panelOpen || leaving ? 'z-40' : 'z-20']"
    @pointerenter="handlePointerEnter"
    @pointerleave="handlePointerLeave"
  >
    <div
      ref="hostRef"
      data-glass-host=""
      :data-state="panelOpen ? 'open' : 'closed'"
      :class="['group/glass absolute inset-x-0 top-0 h-[36px] cursor-text rounded-[18px]', FALLBACK_CLASSES[material]]"
      @pointerdown="handleHostPointerDown"
    >
      <!-- First child MUST be GlassLayer; restHeight keeps optics proportioned to the 36px pill -->
      <GlassLayer
        backdrop=".ms-workspace-shell"
        :material="material"
        :surface="madeSurface"
        :tint="effectiveTint"
        :blur="effectiveBlur"
        :swell="false"
        :droplet="apart ? 'apart' : 'merged'"
        :rest-height="HEIGHT"
        :optics="mergedOptics"
      />

      <!-- Clipped Interior: Top Search Input Row + Expanding Unified Discovery / Suggestions Body -->
      <div
        ref="clipRef"
        class="absolute inset-x-0 top-0 h-[36px] overflow-hidden rounded-[inherit]"
      >
        <!-- Top Search Bar Row (36px) -->
        <div
          class="flex h-[36px] items-center gap-2 pl-3 transition-[padding] ease-[cubic-bezier(.2,.8,.2,1)] motion-reduce:transition-none"
          :style="{
            paddingRight: `${apart ? dropletRoom + 8 : 10}px`,
            transitionDuration: `${apart ? timing.rowMs : timing.rowBackMs}ms`,
          }"
        >
          <Search class="w-[14px] h-[14px] shrink-0 opacity-60" />

          <!-- Selected Platform Chip -->
          <button
            v-if="chosenSource"
            type="button"
            :title="`仅搜索 ${SOURCE_META[chosenSource.id].name}（点击或按退格恢复聚合）`"
            class="inline-flex h-[22px] shrink-0 cursor-pointer items-center gap-1 rounded-full bg-current/10 pl-2 pr-1.5 text-[11px] font-medium outline-none select-none hover:bg-current/16 transition-colors"
            @mousedown.prevent
            @click.stop="selectSource('all')"
          >
            <span
              class="w-1.5 h-1.5 rounded-full shrink-0"
              :style="{ backgroundColor: chosenSource.color }"
            />
            <span>{{ chosenSource.label }}</span>
            <X class="w-2.5 h-2.5 opacity-60" />
          </button>

          <!-- Input + Marquee Placeholder + Inline Ghost Autocomplete -->
          <div ref="room2Ref" class="relative h-full min-w-0 flex-1">
            <input
              ref="inputRef"
              v-model="localQuery"
              type="text"
              data-top-search="true"
              aria-label="搜索歌曲、歌手或专辑"
              :aria-expanded="panelOpen"
              :placeholder="placeholder"
              autocomplete="off"
              autocorrect="off"
              spellcheck="false"
              enterkeyhint="search"
              class="relative h-full w-full bg-transparent text-[12.5px] font-medium outline-none placeholder:text-transparent"
              @focus="openPanel"
              @input="handleInput"
              @keydown="handleKeydown"
            />

            <!-- Flowing Placeholder (auto-marquees when droplets narrow the field) -->
            <span
              v-if="placeholder"
              aria-hidden="true"
              class="pointer-events-none absolute inset-0 flex items-center overflow-hidden whitespace-pre text-[12.5px] opacity-55"
              :style="flowWidth && !localQuery ? { maskImage: FLOW_FADE, WebkitMaskImage: FLOW_FADE } : undefined"
            >
              <span ref="sizerRef" class="invisible absolute text-[12.5px]">{{ placeholder }}</span>
              <template v-if="!localQuery">
                <span
                  v-if="flowWidth"
                  data-glass-marquee=""
                  class="flex w-max"
                  :style="{
                    '--glass-marquee-duration': `${((flowWidth + SEARCH.flowGap) / Math.max(1, SEARCH.flowSpeed)).toFixed(2)}s`,
                  }"
                >
                  <span :style="{ paddingRight: `${SEARCH.flowGap}px` }">{{ placeholder }}</span>
                  <span :style="{ paddingRight: `${SEARCH.flowGap}px` }">{{ placeholder }}</span>
                </span>
                <span v-else>{{ placeholder }}</span>
              </template>
            </span>

            <!-- Inline Ghost Autocomplete (Tab or ArrowRight to accept) -->
            <span
              v-if="completionSuffix"
              aria-hidden="true"
              class="pointer-events-none absolute inset-0 flex items-center overflow-hidden text-[12.5px] font-medium whitespace-pre"
            >
              <span class="invisible">{{ localQuery }}</span>
              <span class="rounded-[4px] bg-current/12 px-[1px] opacity-80">{{ completionSuffix }}</span>
              <span class="ml-1.5 px-1 py-[0.5px] rounded text-[9.5px] font-normal bg-current/10 opacity-55">
                Tab
              </span>
            </span>
          </div>

          <!-- Clear Query Button -->
          <button
            v-if="localQuery && !apart"
            type="button"
            class="w-5 h-5 rounded-full flex items-center justify-center opacity-55 hover:opacity-100 hover:bg-current/10 transition-all shrink-0"
            title="清除"
            @mousedown.prevent
            @click.stop="clearSearch"
          >
            <X class="w-3.5 h-3.5" />
          </button>
        </div>

        <!-- Unified Expanding Body (measured by ResizeObserver) -->
        <div ref="bodyRef">
          <template v-if="panelOpen || leaving">
            <!-- Soft Divider (fades out immediately on close) -->
            <div
              aria-hidden="true"
              :class="[
                'mx-3.5 h-px bg-current/10 transition-opacity duration-200 ease-out',
                panelOpen ? 'opacity-100' : 'opacity-0',
              ]"
            />

            <!-- Platform Filter Strip -->
            <div
              class="px-3 pt-2.5 pb-2 border-b border-current/[0.07] flex items-center gap-1.5 flex-wrap"
            >
              <button
                v-for="tab in sourceTabs"
                :key="tab.id"
                type="button"
                :tabindex="panelOpen ? 0 : -1"
                :class="[
                  'h-[24px] px-2.5 rounded-full text-[11.5px] font-medium transition-all duration-120 select-none',
                  appStore.searchSource === tab.id
                    ? 'bg-[var(--ms-text)] text-[var(--ms-bg-solid)] font-semibold'
                    : 'bg-current/[0.08] opacity-75 hover:opacity-100 hover:bg-current/[0.14]',
                ]"
                @mousedown.prevent
                @click="selectSource(tab.id)"
              >
                {{ tab.label }}
              </button>
            </div>

            <!-- Scrollable Discovery / Live Suggestions Area -->
            <div class="max-h-[min(430px,calc(100vh-165px))] overflow-y-auto overscroll-contain">
              <!-- Mode A: Live Search Suggestions when typing -->
              <div v-if="trimmedQuery" class="p-1.5 space-y-0.5">
                <button
                  v-for="(item, idx) in suggestionItems"
                  :key="`${item.kind}-${item.text}`"
                  type="button"
                  role="option"
                  :aria-selected="activeSuggestionIndex === idx"
                  :tabindex="panelOpen ? 0 : -1"
                  :class="[
                    'w-full h-[35px] px-2.5 rounded-[10px] flex items-center gap-2.5 text-left text-[12.5px] transition-colors select-none',
                    activeSuggestionIndex === idx
                      ? 'bg-current/[0.12]'
                      : 'hover:bg-current/[0.07]',
                  ]"
                  @mouseenter="activeSuggestionIndex = idx"
                  @mousedown.prevent
                  @click="executeSearch(item.text)"
                >
                  <History
                    v-if="item.kind === 'history'"
                    class="w-3.5 h-3.5 opacity-45 shrink-0"
                  />
                  <Search
                    v-else
                    class="w-3.5 h-3.5 shrink-0"
                    :class="item.kind === 'direct' ? '' : 'opacity-45'"
                    :style="item.kind === 'direct' ? { color: 'var(--ms-accent)' } : undefined"
                  />

                  <span v-if="item.kind === 'direct'" class="truncate flex-1 min-w-0">
                    <span class="opacity-65">搜索</span>
                    <span class="font-semibold ml-1">“{{ item.text }}”</span>
                  </span>

                  <span v-else class="truncate flex-1 min-w-0">
                    <template
                      v-for="(seg, sIdx) in splitHighlight(item.text, trimmedQuery)"
                      :key="sIdx"
                    >
                      <span
                        v-if="seg.match"
                        class="font-semibold"
                        style="color: var(--ms-accent)"
                      >{{ seg.part }}</span>
                      <span v-else>{{ seg.part }}</span>
                    </template>
                  </span>

                  <span
                    v-if="item.kind === 'history'"
                    class="text-[10.5px] opacity-45 shrink-0"
                  >
                    历史
                  </span>
                </button>

                <div
                  v-if="tipLoading"
                  class="px-2.5 py-2 flex items-center gap-2 text-[11.5px] opacity-55"
                >
                  <Loader2 class="w-3.5 h-3.5 animate-spin" style="color: var(--ms-accent)" />
                  <span>正在匹配相关搜索…</span>
                </div>
              </div>

              <!-- Mode B: Empty Query -> Search History + Ranked Hot Search Board -->
              <div v-else class="py-2.5 space-y-3">
                <!-- Search History -->
                <div v-if="appStore.searchHistory.length > 0" class="px-3 space-y-2">
                  <div class="flex items-center justify-between">
                    <div class="flex items-center gap-1.5 opacity-70">
                      <History class="w-3.5 h-3.5" />
                      <span class="text-[11.5px] font-semibold">搜索历史</span>
                    </div>
                    <button
                      type="button"
                      class="w-6 h-6 rounded-md flex items-center justify-center opacity-50 hover:opacity-100 hover:bg-current/10 transition-all"
                      title="清空搜索历史"
                      @mousedown.prevent
                      @click="clearSearchHistory"
                    >
                      <Trash2 class="w-3.5 h-3.5" />
                    </button>
                  </div>

                  <div class="flex flex-wrap gap-1.5">
                    <div
                      v-for="kw in appStore.searchHistory.slice(0, 12)"
                      :key="kw"
                      class="group inline-flex items-center h-[26px] pl-2.5 pr-1 rounded-full bg-current/[0.08] hover:bg-current/[0.14] text-[12px] transition-colors max-w-full"
                    >
                      <button
                        type="button"
                        class="pr-1 truncate max-w-[148px]"
                        @mousedown.prevent
                        @click="executeSearch(kw)"
                      >
                        {{ kw }}
                      </button>
                      <button
                        type="button"
                        class="w-4 h-4 rounded-full flex items-center justify-center opacity-45 group-hover:opacity-90 transition-opacity shrink-0"
                        title="移除"
                        @mousedown.prevent
                        @click.stop="removeSearchHistoryItem(kw)"
                      >
                        <X class="w-2.5 h-2.5" />
                      </button>
                    </div>
                  </div>
                </div>

                <div
                  v-if="appStore.searchHistory.length > 0"
                  class="mx-3 h-px bg-current/[0.08]"
                />

                <!-- Hot Search Ranked List -->
                <div class="space-y-1">
                  <div class="px-3 pb-0.5 flex items-center justify-between">
                    <div class="flex items-center gap-1.5">
                      <Flame class="w-3.5 h-3.5" style="color: var(--ms-accent)" />
                      <span class="text-[11.5px] font-semibold opacity-70">热搜榜</span>
                    </div>
                    <button
                      type="button"
                      class="w-6 h-6 rounded-md flex items-center justify-center opacity-50 hover:opacity-100 hover:bg-current/10 transition-all"
                      title="刷新热搜"
                      @mousedown.prevent
                      @click="loadHotKeywords(true)"
                    >
                      <RefreshCw
                        class="w-3.5 h-3.5"
                        :class="hotLoading ? 'animate-spin' : ''"
                      />
                    </button>
                  </div>

                  <div
                    v-if="hotLoading && hotKeywords.length === 0"
                    class="px-4 py-7 flex items-center justify-center gap-2 text-[12px] opacity-65"
                  >
                    <Loader2 class="w-4 h-4 animate-spin" style="color: var(--ms-accent)" />
                    <span>加载热搜榜…</span>
                  </div>

                  <div v-else-if="hotKeywords.length > 0" class="px-1.5">
                    <button
                      v-for="(kw, idx) in hotKeywords"
                      :key="`${activeHotSource}-${kw}-${idx}`"
                      type="button"
                      class="group w-full h-[36px] px-2.5 rounded-[10px] flex items-center gap-2.5 text-left hover:bg-current/[0.08] active:bg-current/[0.13] transition-colors select-none"
                      @mousedown.prevent
                      @click="executeSearch(kw)"
                    >
                      <span
                        class="w-5 text-center text-[12.5px] tnum shrink-0"
                        :class="idx < 3 ? 'font-bold' : 'font-semibold opacity-45'"
                        :style="idx < 3 ? { color: 'var(--ms-accent)' } : undefined"
                      >
                        {{ idx + 1 }}
                      </span>

                      <span
                        class="flex-1 min-w-0 truncate text-[12.5px]"
                        :class="idx < 3 ? 'font-semibold' : 'font-normal'"
                      >
                        {{ kw }}
                      </span>

                      <span
                        v-if="idx === 0"
                        class="px-1.5 py-[1px] rounded text-[9.5px] font-bold tracking-wide shrink-0"
                        style="background: var(--ms-accent-soft); color: var(--ms-accent)"
                      >
                        HOT
                      </span>

                      <Search
                        class="w-3.5 h-3.5 opacity-0 group-hover:opacity-50 transition-opacity shrink-0"
                      />
                    </button>
                  </div>

                  <div
                    v-else
                    class="px-4 py-7 text-center text-[12px] opacity-45"
                  >
                    暂无热搜数据
                  </div>
                </div>
              </div>
            </div>
          </template>
        </div>
      </div>

      <!-- Budding Liquid Glass Platform Droplets (direct children of data-glass-host with data-glass-drop) -->
      <button
        v-for="(d, i) in droplets"
        :key="d.id"
        type="button"
        data-glass-drop=""
        :aria-label="`仅搜索 ${d.label}`"
        :title="`仅搜索 ${d.label}`"
        :aria-pressed="appStore.searchSource === d.id"
        :aria-hidden="!apart || undefined"
        :tabindex="apart ? 0 : -1"
        :style="{
          right: `${(droplets.length - 1 - i) * (HEIGHT + SEARCH.gap)}px`,
          translate: 'var(--glass-drop-x, 0px) 0',
          scale: 'var(--glass-drop-size, 1)',
        }"
        :class="[
          'absolute top-0 grid size-[36px] cursor-pointer place-items-center rounded-full outline-none focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-2 focus-visible:outline-[#3291FF]',
          apart ? '' : 'pointer-events-none [[data-glass-host]:not([data-glass-ready])_&]:opacity-0',
        ]"
        @mousedown.prevent
        @click.stop="pickDroplet(d.id)"
      >
        <span
          aria-hidden="true"
          data-glass-fallback=""
          class="absolute inset-0 -z-10 rounded-full border border-black/10 bg-white/85 backdrop-blur-md dark:border-white/15 dark:bg-[#232328]/90"
        />
        <span
          aria-hidden="true"
          class="grid place-items-center text-[12px] font-bold leading-none select-none"
          :style="{
            color: appStore.searchSource === d.id ? d.color : undefined,
            opacity: `clamp(0, ${focusExpr}, 1)`,
            scale: `calc(${SEARCH.iconScale} + ${1 - SEARCH.iconScale} * clamp(0, ${focusExpr}, 1))`,
            filter: `blur(calc((1 - clamp(0, ${focusExpr}, 1)) * ${SEARCH.iconBlur}px))`,
          }"
        >
          <span
            class="w-[22px] h-[22px] rounded-full flex items-center justify-center transition-colors"
            :style="
              appStore.searchSource === d.id
                ? { backgroundColor: `${d.color}24`, color: d.color }
                : undefined
            "
          >
            {{ d.glyph }}
          </span>
        </span>
      </button>
    </div>
  </div>
</template>
