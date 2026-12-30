<script setup lang="ts">
import PlayerTransportIcon from '@/components/PlayerTransportIcon.vue'
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import { listen, type UnlistenFn } from '@tauri-apps/api/event'
import { invoke } from '@tauri-apps/api/core'
import { getCurrentWindow } from '@tauri-apps/api/window'
import {
  Lock,
  Unlock,
  X,
  Move,
  Minus,
  Plus,
  Settings,
  Loader2,
} from 'lucide-vue-next'
import {
  DEFAULT_DESKTOP_LYRIC_CONFIG,
  buildPrimaryBaseStyle,
  buildPrimaryPlayedStyle,
  buildSecondaryLyricStyle,
  extractDesktopLyricConfig,
  type DesktopLyricConfig,
  type DesktopLyricSyncPayload,
  type DesktopLyricWord,
} from '@/core/desktopLyric'

const isTauri = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window

const status = ref('idle')
const songName = ref('Enjo Music')
const singer = ref('')
const lyricLine = ref('等待播放歌曲...')
const lyricTranslation = ref('')
const lyricRoma = ref('')
const nextLine = ref('')
const config = ref<DesktopLyricConfig>({ ...DEFAULT_DESKTOP_LYRIC_CONFIG })

// Auto-hide control bar state (default hidden -> pure lyrics only)
const controlsVisible = ref(false)
const pointerInToolbar = ref(false)
const isDragging = ref(false)
const lockedHovered = ref(false)
const unlockBtnRef = ref<HTMLElement | null>(null)
const unlockPending = ref(false)
const unlockFailed = ref(false)
let reportedUnlockZone = ''
let autoHideTimer: number | null = null
let settingsLoaded = false
let pendingLockedHover: boolean | null = null

// GPU-compositor counter-transform Web Animations API karaoke engine (zero JS per-frame cost)
const karaokeMaskRef = ref<HTMLElement | null>(null)
const karaokeInnerRef = ref<HTMLElement | null>(null)
let maskAnim: Animation | null = null
let innerAnim: Animation | null = null
let activeLineKey = ''
let activeLineTotalDurationMs = 0
let karaokeSessionId = 0
let lastSyncPayload: Partial<DesktopLyricSyncPayload> | null = null

// Dissolve mode: char-by-char reveal + previous line floats upward & dissolves
interface DissolveCharItem {
  char: string
  startMs: number
  revealMs: number
}
const dissolveChars = ref<DissolveCharItem[]>([])
const dissolveCharRefs = ref<HTMLElement[]>([])
const dissolveExitingLine = ref('')
const dissolveExitSeq = ref(0)
let dissolveAnims: Animation[] = []
let dissolveExitTimer: number | null = null

// Fade mode: pure in-place crossfade without any movement
const fadeLineSeq = ref(0)
const fadeExitingLine = ref('')
const fadeExitSeq = ref(0)
let fadeExitTimer: number | null = null

// Alternate two-line mode: A/B slots alternate between active full-size karaoke & smaller next-line preview
const altActiveSlot = ref<0 | 1>(0)
const altSlots = ref<[string, string]>(['等待播放歌曲...', ''])
let altTrackSignature = ''
let altLastPrimaryText = ''

const displayStyle = computed(() => config.value.displayStyle || 'karaoke')

const unlisteners: UnlistenFn[] = []

function clearAutoHideTimer() {
  if (autoHideTimer !== null) {
    window.clearTimeout(autoHideTimer)
    autoHideTimer = null
  }
}

function hideControlsNow() {
  clearAutoHideTimer()
  pointerInToolbar.value = false
  controlsVisible.value = false
}

function scheduleAutoHide(delayMs = 1800) {
  clearAutoHideTimer()
  autoHideTimer = window.setTimeout(() => {
    autoHideTimer = null
    if (!isDragging.value && !pointerInToolbar.value) {
      controlsVisible.value = false
    }
  }, delayMs)
}

function revealControls() {
  if (config.value.isLock || isDragging.value) return
  controlsVisible.value = true
  if (!pointerInToolbar.value) {
    scheduleAutoHide(1800)
  } else {
    clearAutoHideTimer()
  }
}

function onRootPointerEnter() {
  revealControls()
}

function onRootPointerMove() {
  revealControls()
}

function onRootPointerLeave() {
  if (isDragging.value) return
  hideControlsNow()
}

function onToolbarPointerEnter() {
  if (config.value.isLock) return
  pointerInToolbar.value = true
  controlsVisible.value = true
  clearAutoHideTimer()
}

function onToolbarPointerLeave() {
  pointerInToolbar.value = false
  if (controlsVisible.value && !isDragging.value) {
    scheduleAutoHide(1400)
  }
}

function reportUnlockZone() {
  if (!isTauri) return
  const el = unlockBtnRef.value
  if (!el) return
  const rect = el.getBoundingClientRect()
  if (rect.width > 10 && rect.height > 10) {
    const zone = {
      x: rect.left,
      y: rect.top,
      width: rect.width,
      height: rect.height,
      pixelRatio: window.devicePixelRatio,
    }
    const signature = JSON.stringify(zone)
    if (signature === reportedUnlockZone) return
    reportedUnlockZone = signature
    void invoke<boolean>('set_desktop_lyric_unlock_zone', zone).then(hovered => {
      // Recover an initial hover event that arrived before listeners were mounted.
      if (hovered && config.value.isLock) lockedHovered.value = true
    }).catch(() => {
      if (reportedUnlockZone === signature) reportedUnlockZone = ''
    })
  }
}

watch(lockedHovered, (hovered) => {
  if (hovered) {
    void nextTick(() => reportUnlockZone())
  }
})

async function onDragMouseDown(e: MouseEvent) {
  if (e.button !== 0 || !isTauri || config.value.isLock) return
  // Ignore clicks on buttons inside the toolbar
  const target = e.target as HTMLElement | null
  if (target?.closest('button')) return

  isDragging.value = true
  clearAutoHideTimer()
  try {
    await getCurrentWindow().startDragging()
  } catch {
    // ignore drag errors
  } finally {
    isDragging.value = false
    pointerInToolbar.value = false
    // Windows often drops mouseleave after native Win32 drag; auto-hide cleanly
    if (!document.hasFocus()) {
      hideControlsNow()
    } else {
      scheduleAutoHide(1200)
    }
  }
}

function cancelKaraokeAnimations() {
  if (maskAnim) {
    maskAnim.cancel()
    maskAnim = null
  }
  if (innerAnim) {
    innerAnim.cancel()
    innerAnim = null
  }
  activeLineTotalDurationMs = 0
}

function cancelDissolveAnimations() {
  for (const anim of dissolveAnims) {
    anim.cancel()
  }
  dissolveAnims = []
}

function clearTransitionExitTimers() {
  if (dissolveExitTimer !== null) {
    window.clearTimeout(dissolveExitTimer)
    dissolveExitTimer = null
  }
  if (fadeExitTimer !== null) {
    window.clearTimeout(fadeExitTimer)
    fadeExitTimer = null
  }
}

function buildDissolveChars(
  text: string,
  lineDurationMs: number,
  words?: DesktopLyricWord[],
): DissolveCharItem[] {
  const safeDuration = Math.max(600, Math.min(15000, lineDurationMs || 4000))
  const items: DissolveCharItem[] = []

  if (words && words.length > 0) {
    for (const w of words) {
      const chars = Array.from(w.text || '')
      if (chars.length === 0) continue
      const wStart = Math.max(0, w.start)
      const wDur = Math.max(80, w.duration)
      const step = wDur / chars.length
      for (let i = 0; i < chars.length; i++) {
        items.push({
          char: chars[i],
          startMs: Math.round(wStart + step * i),
          revealMs: Math.max(220, Math.min(420, Math.round(step * 1.4))),
        })
      }
    }
    if (items.length > 0) return items
  }

  const chars = Array.from(text || '')
  if (chars.length === 0) return []
  const revealSpan = Math.max(400, safeDuration * 0.82)
  const step = chars.length > 1 ? revealSpan / chars.length : 0
  for (let i = 0; i < chars.length; i++) {
    items.push({
      char: chars[i],
      startMs: Math.round(step * i),
      revealMs: 320,
    })
  }
  return items
}

function startDissolveAnimation(elapsedMs: number, playing: boolean) {
  cancelDissolveAnimations()
  const els = dissolveCharRefs.value
  const items = dissolveChars.value
  if (!els.length || !items.length) return

  const len = Math.min(els.length, items.length)
  for (let i = 0; i < len; i++) {
    const el = els[i]
    const item = items[i]
    if (!el || !item) continue
    const anim = el.animate(
      [
        {
          opacity: 0,
          transform: 'translate3d(0, 10px, 0) scale(0.94)',
          filter: 'blur(4px)',
        },
        {
          opacity: 1,
          transform: 'translate3d(0, 0, 0) scale(1)',
          filter: 'blur(0px)',
        },
      ],
      {
        duration: item.revealMs,
        delay: item.startMs,
        easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
        fill: 'both',
      },
    )
    anim.currentTime = Math.max(0, elapsedMs)
    if (!playing) {
      anim.pause()
    }
    dissolveAnims.push(anim)
  }
}

function setDissolveStaticVisible() {
  cancelDissolveAnimations()
  for (const el of dissolveCharRefs.value) {
    if (!el) continue
    el.style.opacity = '1'
    el.style.transform = 'translate3d(0, 0, 0) scale(1)'
    el.style.filter = 'none'
  }
}

function triggerDissolveExit(prevText: string) {
  if (!prevText || prevText === '等待播放歌曲...') return
  if (dissolveExitTimer !== null) {
    window.clearTimeout(dissolveExitTimer)
    dissolveExitTimer = null
  }
  dissolveExitingLine.value = prevText
  dissolveExitSeq.value += 1
  dissolveExitTimer = window.setTimeout(() => {
    dissolveExitingLine.value = ''
    dissolveExitTimer = null
  }, 480)
}

function triggerFadeExit(prevText: string) {
  if (!prevText || prevText === '等待播放歌曲...') return
  if (fadeExitTimer !== null) {
    window.clearTimeout(fadeExitTimer)
    fadeExitTimer = null
  }
  fadeExitingLine.value = prevText
  fadeExitSeq.value += 1
  fadeExitTimer = window.setTimeout(() => {
    fadeExitingLine.value = ''
    fadeExitTimer = null
  }, 360)
}

function updateAlternateSlots(
  trackSig: string,
  primaryText: string,
  upcomingText: string,
  isNewLine: boolean,
) {
  const previewText = upcomingText && upcomingText !== primaryText ? upcomingText : ''
  if (trackSig !== altTrackSignature || !altLastPrimaryText) {
    altTrackSignature = trackSig
    altLastPrimaryText = primaryText
    altActiveSlot.value = 0
    altSlots.value = [primaryText, previewText]
    return
  }

  const active = altActiveSlot.value
  const inactive: 0 | 1 = active === 0 ? 1 : 0

  if (isNewLine && primaryText !== altLastPrimaryText) {
    // Normal sequential lyric progression: promote inactive slot in place & load next line into old slot
    if (altSlots.value[inactive] && altSlots.value[inactive] === primaryText) {
      altActiveSlot.value = inactive
      const nextSlots: [string, string] = [...altSlots.value] as [string, string]
      nextSlots[inactive] = primaryText
      nextSlots[active] = previewText
      altSlots.value = nextSlots
    } else {
      // Jump/seek: keep clean alternation by flipping slot
      altActiveSlot.value = inactive
      const nextSlots: [string, string] = [...altSlots.value] as [string, string]
      nextSlots[inactive] = primaryText
      nextSlots[active] = previewText
      altSlots.value = nextSlots
    }
    altLastPrimaryText = primaryText
    return
  }

  // Same line heartbeat: keep upcoming preview fresh
  const nextSlots: [string, string] = [...altSlots.value] as [string, string]
  nextSlots[active] = primaryText
  nextSlots[inactive] = previewText
  altSlots.value = nextSlots
}

function setStaticKaraokeProgress(progress: number) {
  const clamped = Math.max(0, Math.min(1, Number.isFinite(progress) ? progress : 1))
  const shiftPct = ((1 - clamped) * 100).toFixed(4)
  if (karaokeMaskRef.value) {
    karaokeMaskRef.value.style.transform = `translate3d(-${shiftPct}%, 0, 0)`
  }
  if (karaokeInnerRef.value) {
    karaokeInnerRef.value.style.transform = `translate3d(${shiftPct}%, 0, 0)`
  }
}

function buildKaraokeKeyframes(
  lineDurationMs: number,
  words?: DesktopLyricWord[],
): { totalDurationMs: number; maskFrames: Keyframe[]; innerFrames: Keyframe[] } {
  const pushPoint = (
    pts: Array<{ time: number; progress: number }>,
    time: number,
    progress: number,
  ) => {
    const t = Math.max(0, time)
    const p = Math.max(0, Math.min(1, progress))
    const prev = pts[pts.length - 1]
    if (!prev) {
      pts.push({ time: t, progress: p })
      return
    }
    if (t <= prev.time) {
      prev.progress = Math.max(prev.progress, p)
      return
    }
    pts.push({ time: t, progress: Math.max(prev.progress, p) })
  }

  let totalDurationMs = Math.max(600, Math.min(15000, lineDurationMs || 4000))
  const points: Array<{ time: number; progress: number }> = []

  if (words && words.length > 0) {
    let totalChars = 0
    for (const w of words) totalChars += Math.max(1, w.text.length)

    let maxWordEnd = 0
    for (const w of words) {
      const end = Math.max(0, w.start) + Math.max(1, w.duration)
      if (end > maxWordEnd) maxWordEnd = end
    }
    totalDurationMs = Math.max(200, maxWordEnd || totalDurationMs)

    pushPoint(points, 0, 0)
    let passedChars = 0
    for (const w of words) {
      const wLen = Math.max(1, w.text.length)
      const wStart = Math.max(0, w.start)
      const wEnd = wStart + Math.max(1, w.duration)
      const pStart = passedChars / Math.max(1, totalChars)
      const pEnd = (passedChars + wLen) / Math.max(1, totalChars)
      pushPoint(points, wStart, pStart)
      pushPoint(points, wEnd, pEnd)
      passedChars += wLen
    }
    pushPoint(points, totalDurationMs, 1)
  } else {
    pushPoint(points, 0, 0)
    pushPoint(points, totalDurationMs, 1)
  }

  const maskFrames: Keyframe[] = []
  const innerFrames: Keyframe[] = []
  let lastOffset = -1

  for (let i = 0; i < points.length; i++) {
    const pt = points[i]
    let offset = i === 0 ? 0 : i === points.length - 1 ? 1 : pt.time / totalDurationMs
    offset = Math.max(0, Math.min(1, offset))
    if (offset <= lastOffset && i < points.length - 1) continue
    if (offset < lastOffset) offset = lastOffset

    const shiftPct = ((1 - pt.progress) * 100).toFixed(4)
    const mFrame: Keyframe = { offset, transform: `translate3d(-${shiftPct}%, 0, 0)` }
    const iFrame: Keyframe = { offset, transform: `translate3d(${shiftPct}%, 0, 0)` }

    if (offset === 1 && lastOffset === 1 && maskFrames.length > 0) {
      maskFrames[maskFrames.length - 1] = mFrame
      innerFrames[innerFrames.length - 1] = iFrame
    } else {
      maskFrames.push(mFrame)
      innerFrames.push(iFrame)
    }
    lastOffset = offset
  }

  if (maskFrames.length < 2) {
    return {
      totalDurationMs,
      maskFrames: [
        { offset: 0, transform: 'translate3d(-100%, 0, 0)' },
        { offset: 1, transform: 'translate3d(0%, 0, 0)' },
      ],
      innerFrames: [
        { offset: 0, transform: 'translate3d(100%, 0, 0)' },
        { offset: 1, transform: 'translate3d(0%, 0, 0)' },
      ],
    }
  }

  return { totalDurationMs, maskFrames, innerFrames }
}

function startKaraokeAnimation(
  lineDurationMs: number,
  elapsedMs: number,
  playing: boolean,
  words?: DesktopLyricWord[],
) {
  cancelKaraokeAnimations()
  const maskEl = karaokeMaskRef.value
  const innerEl = karaokeInnerRef.value
  if (!maskEl || !innerEl) return

  const { totalDurationMs, maskFrames, innerFrames } = buildKaraokeKeyframes(lineDurationMs, words)
  activeLineTotalDurationMs = totalDurationMs
  const clampedElapsed = Math.max(0, Math.min(totalDurationMs, elapsedMs))

  const timing: KeyframeAnimationOptions = {
    duration: totalDurationMs,
    easing: 'linear',
    fill: 'forwards',
  }

  maskAnim = maskEl.animate(maskFrames, timing)
  innerAnim = innerEl.animate(innerFrames, timing)
  maskAnim.currentTime = clampedElapsed
  innerAnim.currentTime = clampedElapsed

  if (!playing) {
    maskAnim.pause()
    innerAnim.pause()
  }
}

async function applySyncPayload(
  p: Partial<DesktopLyricSyncPayload> | null | undefined,
  forceRebuild = false,
) {
  if (!p || typeof p !== 'object') return
  lastSyncPayload = { ...p }

  const prevLyricText = lyricLine.value
  if (typeof p.status === 'string') status.value = p.status || 'idle'
  if (typeof p.name === 'string') songName.value = p.name || 'Enjo Music'
  if (typeof p.singer === 'string') singer.value = p.singer || ''
  if (typeof p.lyricLineText === 'string' || typeof p.name === 'string') {
    const fallbackTitle = p.name ? `${p.name}${p.singer ? ` - ${p.singer}` : ''}` : '等待播放歌曲...'
    lyricLine.value = p.lyricLineText || fallbackTitle
  }
  lyricTranslation.value = typeof p.lyricTranslation === 'string' ? p.lyricTranslation : ''
  lyricRoma.value = typeof p.lyricRoma === 'string' ? p.lyricRoma : ''
  nextLine.value = typeof p.nextLineText === 'string' ? p.nextLineText : ''

  const hasAnchor =
    typeof p.lineStartMs === 'number' &&
    Number.isFinite(p.lineStartMs) &&
    typeof p.lineDurationMs === 'number' &&
    Number.isFinite(p.lineDurationMs) &&
    p.lineDurationMs > 0

  const nextLineKey = p.lineKey || `${songName.value}:${lyricLine.value}:${p.lineStartMs ?? -1}`
  const playing = status.value === 'playing'
  const styleMode = displayStyle.value
  const isNewLine = forceRebuild || nextLineKey !== activeLineKey
  const trackSig = `${songName.value}::${singer.value}`

  // Keep alternate A/B slots synced
  const upcomingForAlt =
    nextLine.value ||
    (config.value.showTranslation && lyricTranslation.value ? lyricTranslation.value : '')
  updateAlternateSlots(trackSig, lyricLine.value, upcomingForAlt, isNewLine)

  // Handle Dissolve mode (char-by-char reveal + upward dissolve exit)
  if (styleMode === 'dissolve') {
    cancelKaraokeAnimations()
    if (!hasAnchor) {
      karaokeSessionId += 1
      if (isNewLine && !forceRebuild && prevLyricText && prevLyricText !== lyricLine.value) {
        triggerDissolveExit(prevLyricText)
      }
      activeLineKey = nextLineKey
      dissolveCharRefs.value = []
      dissolveChars.value = Array.from(lyricLine.value).map((char) => ({
        char,
        startMs: 0,
        revealMs: 260,
      }))
      await nextTick()
      setDissolveStaticVisible()
      return
    }

    const nowMs =
      typeof p.progress === 'number' && Number.isFinite(p.progress) ? p.progress * 1000 : p.lineStartMs!
    const elapsedMs = Math.max(0, nowMs - p.lineStartMs!)

    if (!isNewLine && dissolveAnims.length > 0) {
      for (const anim of dissolveAnims) {
        if (playing) {
          if (anim.playState !== 'running') anim.play()
        } else if (anim.playState !== 'paused') {
          anim.pause()
        }
        const cur = typeof anim.currentTime === 'number' ? anim.currentTime : 0
        if (Math.abs(elapsedMs - cur) >= 220) {
          anim.currentTime = elapsedMs
        }
      }
      return
    }

    if (!forceRebuild && prevLyricText && prevLyricText !== lyricLine.value) {
      triggerDissolveExit(prevLyricText)
    }
    activeLineKey = nextLineKey
    const sessionId = ++karaokeSessionId
    const receivedAtPerf = performance.now()
    const durationMs = p.lineDurationMs!
    const words = Array.isArray(p.lineWords) && p.lineWords.length > 0 ? p.lineWords : undefined
    cancelDissolveAnimations()
    dissolveCharRefs.value = []
    dissolveChars.value = buildDissolveChars(lyricLine.value, durationMs, words)
    await nextTick()
    if (sessionId !== karaokeSessionId) return
    const compensatedElapsed = playing
      ? elapsedMs + Math.max(0, performance.now() - receivedAtPerf)
      : elapsedMs
    startDissolveAnimation(compensatedElapsed, status.value === 'playing')
    return
  }

  // Non-dissolve modes clean up any leftover dissolve animations
  cancelDissolveAnimations()

  // Trigger in-place fade transition when switching lines in Fade mode
  if (styleMode === 'fade' && isNewLine && !forceRebuild) {
    if (prevLyricText && prevLyricText !== lyricLine.value) {
      triggerFadeExit(prevLyricText)
    }
    fadeLineSeq.value += 1
  }

  if (!hasAnchor) {
    karaokeSessionId += 1
    activeLineKey = nextLineKey
    cancelKaraokeAnimations()
    const pct =
      typeof p.lineProgress === 'number' && Number.isFinite(p.lineProgress) ? p.lineProgress : 1
    await nextTick()
    setStaticKaraokeProgress(pct)
    return
  }

  const nowMs =
    typeof p.progress === 'number' && Number.isFinite(p.progress) ? p.progress * 1000 : p.lineStartMs!
  const elapsedMs = Math.max(0, nowMs - p.lineStartMs!)

  const isSameLine =
    !isNewLine &&
    maskAnim !== null &&
    innerAnim !== null &&
    activeLineTotalDurationMs > 0

  if (isSameLine && maskAnim && innerAnim) {
    // Same line periodic heartbeat or play/pause toggle: NEVER recreate animation
    if (playing) {
      if (maskAnim.playState !== 'running') {
        maskAnim.play()
        innerAnim.play()
      }
    } else if (maskAnim.playState !== 'paused') {
      maskAnim.pause()
      innerAnim.pause()
    }

    // Only correct animation clock when real seek/drift exceeds 220ms
    const targetTime = Math.max(0, Math.min(activeLineTotalDurationMs, elapsedMs))
    const currentAnimTime = typeof maskAnim.currentTime === 'number' ? maskAnim.currentTime : 0
    if (Math.abs(targetTime - currentAnimTime) >= 220) {
      maskAnim.currentTime = targetTime
      innerAnim.currentTime = targetTime
    }
    return
  }

  // Brand-new lyric line: start a clean GPU-composited sweep after DOM updates
  activeLineKey = nextLineKey
  const sessionId = ++karaokeSessionId
  const receivedAtPerf = performance.now()
  const durationMs = p.lineDurationMs!
  const words = Array.isArray(p.lineWords) && p.lineWords.length > 0 ? p.lineWords : undefined

  cancelKaraokeAnimations()
  setStaticKaraokeProgress(0)
  await nextTick()
  if (sessionId !== karaokeSessionId) return

  const compensatedElapsed = playing
    ? elapsedMs + Math.max(0, performance.now() - receivedAtPerf)
    : elapsedMs
  startKaraokeAnimation(durationMs, compensatedElapsed, status.value === 'playing', words)
}

watch(displayStyle, () => {
  dissolveExitingLine.value = ''
  fadeExitingLine.value = ''
  clearTransitionExitTimers()
  if (lastSyncPayload) {
    void applySyncPayload(lastSyncPayload, true)
  } else {
    void nextTick(() => {
      if (displayStyle.value === 'dissolve') {
        dissolveChars.value = Array.from(lyricLine.value).map((char) => ({
          char,
          startMs: 0,
          revealMs: 260,
        }))
        void nextTick(() => setDissolveStaticVisible())
      } else {
        setStaticKaraokeProgress(1)
      }
    })
  }
})

const secondaryLineText = computed(() => {
  if (config.value.layout === 'single') return ''
  if (config.value.showTranslation && lyricTranslation.value) return lyricTranslation.value
  if (config.value.showRoma && lyricRoma.value) return lyricRoma.value
  if (nextLine.value && nextLine.value !== lyricLine.value) return nextLine.value
  if (singer.value && !controlsVisible.value) return `${songName.value} · ${singer.value}`
  return ''
})

const alignClass = computed(() => {
  if (config.value.align === 'left') return 'items-start text-left'
  if (config.value.align === 'right') return 'items-end text-right'
  return 'items-center text-center'
})

const showHoverBackdrop = computed(
  () => controlsVisible.value && config.value.hoverBg && !config.value.isLock,
)

const primaryBaseStyle = computed(() => buildPrimaryBaseStyle(config.value, 1))
const primaryPlayedStyle = computed(() => buildPrimaryPlayedStyle(config.value, 1))
const secondaryStyle = computed(() => buildSecondaryLyricStyle(config.value, 1))
const altInactiveStyle = computed(() => ({
  ...buildSecondaryLyricStyle(config.value, 1),
  fontSize: `${Math.max(12, Math.round(config.value.fontSize * 0.72))}px`,
  opacity: 0.66,
}))
const containerOpacity = computed(() => Math.max(0.3, Math.min(1, config.value.opacity / 100)))

async function sendControl(action: string) {
  if (!pointerInToolbar.value) scheduleAutoHide(2200)
  if (!isTauri) return
  try {
    // Route directly through Rust backend -> main window of this exact process
    await invoke('desktop_lyric_control', { action })
  } catch {
    // ignore
  }
}

async function stepFontSize(delta: number) {
  if (!pointerInToolbar.value) scheduleAutoHide(2400)
  const nextSize = Math.max(16, Math.min(52, config.value.fontSize + delta))
  if (nextSize === config.value.fontSize) return
  config.value = { ...config.value, fontSize: nextSize }
  if (!isTauri) return
  try {
    await invoke('update_settings', {
      patch: { 'desktopLyric.fontSize': nextSize },
    })
  } catch {
    // ignore
  }
}

async function openSettings() {
  hideControlsNow()
  if (!isTauri) return
  try {
    await invoke('open_desktop_lyric_settings')
  } catch {
    // ignore
  }
}

async function lockWindow() {
  hideControlsNow()
  lockedHovered.value = false
  config.value = { ...config.value, isLock: true }
  if (!isTauri) return
  try {
    await invoke('set_desktop_lyric_lock', { locked: true })
  } catch {
    // ignore
  }
}

function onUnlockPointerDown(event: PointerEvent) {
  if (event.button === 0) void unlockWindow()
}

async function unlockWindow() {
  if (unlockPending.value || !config.value.isLock) return
  unlockPending.value = true
  unlockFailed.value = false
  try {
    if (isTauri) await invoke('set_desktop_lyric_lock', { locked: false })
  } catch {
    unlockFailed.value = true
    return
  } finally { unlockPending.value = false }
  lockedHovered.value = false
  config.value = { ...config.value, isLock: false }
  controlsVisible.value = true
  scheduleAutoHide(2200)
}

async function hideWindow() {
  hideControlsNow()
  lockedHovered.value = false
  if (!isTauri) return
  try {
    await invoke('toggle_desktop_lyric', { show: false })
  } catch {
    // ignore
  }
}

function handleWindowBlur() {
  hideControlsNow()
}

function handleDocumentMouseLeave() {
  if (!isDragging.value) {
    hideControlsNow()
  }
}

function handleVisibilityChange() {
  if (document.hidden) {
    hideControlsNow()
    lockedHovered.value = false
  }
}

function handleWindowResize() {
  if (lockedHovered.value || config.value.isLock) {
    reportUnlockZone()
  }
}

onMounted(async () => {
  window.addEventListener('blur', handleWindowBlur)
  window.addEventListener('pointercancel', handleWindowBlur)
  window.addEventListener('resize', handleWindowResize)
  document.addEventListener('mouseleave', handleDocumentMouseLeave)
  document.addEventListener('visibilitychange', handleVisibilityChange)

  if (!isTauri) {
    songName.value = '晴天'
    singer.value = '周杰伦'
    lyricLine.value = '刮风这天 我试过握着你手'
    lyricTranslation.value = 'On this windy day, I tried to hold your hand'
    await nextTick()
    setStaticKaraokeProgress(0.64)
    return
  }

  try {
    // Register event listeners FIRST before fetching initial snapshot so no updates are dropped
    unlisteners.push(
      await listen<DesktopLyricSyncPayload>('lx://desktop-lyric-sync', (evt) => {
        void applySyncPayload(evt.payload)
      }),
    )

    unlisteners.push(
      await listen<Record<string, unknown>>('lx://settings-updated', (evt) => {
        if (evt.payload && typeof evt.payload === 'object') {
          settingsLoaded = true
          config.value = extractDesktopLyricConfig(evt.payload)
          if (!config.value.isLock) {
            pendingLockedHover = null
            lockedHovered.value = false
          } else if (pendingLockedHover !== null) {
            const hovered = pendingLockedHover
            pendingLockedHover = null
            lockedHovered.value = hovered
            if (hovered) {
              void nextTick(() => reportUnlockZone())
            }
          }
          if (config.value.isLock || !document.hasFocus()) {
            hideControlsNow()
          }
        }
      }),
    )

    unlisteners.push(
      await listen<{ open?: boolean; locked?: boolean }>('lx://desktop-lyric-state', (evt) => {
        if (typeof evt.payload?.locked === 'boolean') {
          settingsLoaded = true
          config.value = { ...config.value, isLock: evt.payload.locked }
          if (!evt.payload.locked) {
            pendingLockedHover = null
            lockedHovered.value = false
          } else if (pendingLockedHover !== null) {
            const hovered = pendingLockedHover
            pendingLockedHover = null
            lockedHovered.value = hovered
            if (hovered) {
              void nextTick(() => reportUnlockZone())
            }
          }
        }
        if (evt.payload?.locked || evt.payload?.open === false) {
          hideControlsNow()
        }
        if (evt.payload?.open === false) {
          pendingLockedHover = null
          lockedHovered.value = false
        } else if (evt.payload?.open === true) {
          void invoke<DesktopLyricSyncPayload | null>('desktop_lyric_get_latest')
            .then((latest) => {
              if (latest) void applySyncPayload(latest)
            })
            .catch(() => {})
        }
      }),
    )

    unlisteners.push(
      await listen<{ hovered?: boolean }>('lx://desktop-lyric-locked-hover', (evt) => {
        const rawHovered = Boolean(evt.payload?.hovered)
        if (!settingsLoaded && !config.value.isLock) {
          pendingLockedHover = rawHovered
          return
        }
        const hovered = rawHovered && config.value.isLock
        lockedHovered.value = hovered
        if (hovered) {
          void nextTick(() => reportUnlockZone())
        }
      }),
    )

    const [settings, latest] = await Promise.all([
      invoke<Record<string, unknown>>('get_settings').catch(() => null),
      invoke<DesktopLyricSyncPayload | null>('desktop_lyric_get_latest').catch(() => null),
    ])
    settingsLoaded = true
    if (settings) {
      config.value = extractDesktopLyricConfig(settings)
    }
    if (pendingLockedHover !== null) {
      const hovered = pendingLockedHover && config.value.isLock
      pendingLockedHover = null
      lockedHovered.value = hovered
    }
    if (latest) {
      void applySyncPayload(latest)
    } else {
      await nextTick()
      setStaticKaraokeProgress(1)
    }
    await nextTick()
    reportUnlockZone()
  } catch {
    // ignore outside Tauri
  }
})

onUnmounted(() => {
  cancelKaraokeAnimations()
  cancelDissolveAnimations()
  clearTransitionExitTimers()
  clearAutoHideTimer()
  window.removeEventListener('blur', handleWindowBlur)
  window.removeEventListener('pointercancel', handleWindowBlur)
  window.removeEventListener('resize', handleWindowResize)
  document.removeEventListener('mouseleave', handleDocumentMouseLeave)
  document.removeEventListener('visibilitychange', handleVisibilityChange)
  for (const fn of unlisteners) {
    fn()
  }
  unlisteners.length = 0
})
</script>

<template>
  <div
    class="relative w-full h-full flex flex-col justify-center px-5 py-3 select-none rounded-[20px] transition-[background-color,border-color,box-shadow] duration-200 overflow-hidden"
    :class="
      showHoverBackdrop
        ? 'bg-[rgba(18,18,22,0.68)] backdrop-blur-xl border border-white/[0.14] shadow-[0_14px_34px_rgba(0,0,0,0.42)]'
        : 'bg-transparent border border-transparent shadow-none'
    "
    @pointerenter="onRootPointerEnter"
    @pointermove="onRootPointerMove"
    @pointerleave="onRootPointerLeave"
    @mousedown="onDragMouseDown"
  >
    <!-- Locked-State Hover Unlock Capsule (localized hit-test zone managed by Rust monitor) -->
    <div
      class="absolute top-2 left-1/2 -translate-x-1/2 z-30 transition-opacity duration-150 ease-out"
      :class="
        config.isLock && lockedHovered
          ? 'opacity-100 pointer-events-auto'
          : 'opacity-0 pointer-events-none'
      "
    >
      <button
        ref="unlockBtnRef"
        type="button"
        class="w-8 h-8 rounded-full inline-flex items-center justify-center text-white bg-[rgba(18,18,22,0.88)] hover:bg-[rgba(28,28,34,0.96)] border border-white/[0.18] shadow-[0_6px_20px_rgba(0,0,0,0.45)] backdrop-blur-md transition-colors cursor-pointer disabled:opacity-60"
        :title="unlockFailed ? '解锁失败，请重试' : '解除桌面歌词锁定'"
        aria-label="解除桌面歌词锁定"
        :disabled="unlockPending"
        @pointerdown.stop="onUnlockPointerDown"
        @mousedown.stop
        @click.stop="unlockWindow"
      >
        <Unlock class="w-3.5 h-3.5 text-amber-300 shrink-0" />
      </button>
    </div>

    <!-- Floating Auto-Hide Control Capsule (never shifts lyric position) -->
    <div
      class="absolute top-2 left-1/2 -translate-x-1/2 z-20 flex items-center gap-1 px-2 py-1 rounded-full bg-[rgba(18,18,22,0.82)] backdrop-blur-md border border-white/[0.14] shadow-[0_6px_20px_rgba(0,0,0,0.38)] transition-all duration-200 ease-out"
      :class="
        controlsVisible && !config.isLock
          ? 'opacity-100 translate-y-0 scale-100 pointer-events-auto'
          : 'opacity-0 -translate-y-1.5 scale-95 pointer-events-none'
      "
      @pointerenter="onToolbarPointerEnter"
      @pointerleave="onToolbarPointerLeave"
    >
      <div
        class="px-2 py-0.5 rounded-full text-white/85 text-[11px] font-medium flex items-center gap-1.5 cursor-move"
        title="按住拖拽歌词位置"
      >
        <Move class="w-3 h-3 pointer-events-none text-white/60" />
        <span class="pointer-events-none max-w-[136px] truncate">{{ songName }}</span>
      </div>

      <span class="w-px h-3.5 bg-white/[0.14] mx-0.5" />

      <button
        type="button"
        class="ms-icon-btn w-7 h-7 text-white/85 hover:text-white"
        title="上一首"
        @mousedown.stop
        @click.stop="sendControl('prev')"
      >
        <PlayerTransportIcon action="previous" class="w-3.5 h-3.5 fill-current" />
      </button>

      <button
        type="button"
        class="w-7 h-7 rounded-full flex items-center justify-center text-white transition-all duration-150 active:scale-90 hover:brightness-110"
        :class="
          status === 'playing'
            ? 'shadow-[0_2px_10px_rgba(0,0,0,0.35)]'
            : 'border border-white/30 bg-white/15 hover:bg-white/25'
        "
        :style="
          status === 'playing' || status === 'loading'
            ? { background: config.playedColor || '#fa3a51' }
            : undefined
        "
        :title="status === 'playing' ? '暂停' : status === 'loading' ? '加载中…' : '播放'"
        :aria-pressed="status === 'playing'"
        @mousedown.stop
        @click.stop="sendControl('togglePlay')"
      >
        <Loader2 v-if="status === 'loading'" class="w-3.5 h-3.5 animate-spin" />
        <PlayerTransportIcon action="pause" v-else-if="status === 'playing'" class="w-3.5 h-3.5 fill-current" />
        <PlayerTransportIcon action="play" v-else class="w-3.5 h-3.5 fill-current translate-x-[0.5px]" />
      </button>

      <button
        type="button"
        class="ms-icon-btn w-7 h-7 text-white/85 hover:text-white"
        title="下一首"
        @mousedown.stop
        @click.stop="sendControl('next')"
      >
        <PlayerTransportIcon action="next" class="w-3.5 h-3.5 fill-current" />
      </button>

      <span class="w-px h-3.5 bg-white/[0.14] mx-0.5" />

      <button
        type="button"
        class="ms-icon-btn w-6 h-6 text-white/75 hover:text-white"
        title="减小字号"
        @mousedown.stop
        @click.stop="stepFontSize(-2)"
      >
        <Minus class="w-3.5 h-3.5" />
      </button>

      <span class="text-[10.5px] font-mono text-white/70 w-6 text-center tabular-nums">
        {{ config.fontSize }}
      </span>

      <button
        type="button"
        class="ms-icon-btn w-6 h-6 text-white/75 hover:text-white"
        title="增大字号"
        @mousedown.stop
        @click.stop="stepFontSize(2)"
      >
        <Plus class="w-3.5 h-3.5" />
      </button>

      <span class="w-px h-3.5 bg-white/[0.14] mx-0.5" />

      <button
        type="button"
        class="ms-icon-btn w-7 h-7 text-white/75 hover:text-white"
        title="桌面歌词设置"
        @mousedown.stop
        @click.stop="openSettings"
      >
        <Settings class="w-3.5 h-3.5" />
      </button>

      <button
        type="button"
        class="ms-icon-btn w-7 h-7 text-white/75 hover:text-amber-300"
        title="锁定鼠标穿透（悬停可一键解锁）"
        @mousedown.stop
        @click.stop="lockWindow"
      >
        <Lock class="w-3.5 h-3.5" />
      </button>

      <button
        type="button"
        class="ms-icon-btn w-7 h-7 text-white/75 hover:text-[#fa3a51]"
        title="关闭桌面歌词"
        @mousedown.stop
        @click.stop="hideWindow"
      >
        <X class="w-3.5 h-3.5" />
      </button>
    </div>

    <!-- Pure Draggable Lyric Stage -->
    <div
      class="w-full flex flex-col px-3 pt-4 transition-opacity duration-150"
      :class="[alignClass, config.isLock ? 'cursor-default' : 'cursor-move']"
      :style="{ opacity: containerOpacity }"
    >
      <!-- Mode 1: Dissolve (逐字浮现，唱完向上消散) -->
      <template v-if="displayStyle === 'dissolve'">
        <div class="relative max-w-full pointer-events-none select-none min-h-[1.6em]">
          <!-- Exiting line floats upward & dissolves -->
          <div
            v-if="dissolveExitingLine"
            :key="'dexit-' + dissolveExitSeq"
            class="absolute inset-0 flex items-center max-w-full lx-dissolve-exit pointer-events-none"
            :class="
              config.align === 'left'
                ? 'justify-start'
                : config.align === 'right'
                  ? 'justify-end'
                  : 'justify-center'
            "
          >
            <span
              class="px-2 py-1.5 whitespace-nowrap truncate tracking-[-0.015em]"
              :style="primaryPlayedStyle"
            >
              {{ dissolveExitingLine }}
            </span>
          </div>

          <!-- Entering line reveals character-by-character -->
          <div
            class="inline-flex items-baseline max-w-full overflow-hidden px-2 py-1.5 whitespace-nowrap tracking-[-0.015em]"
            :style="primaryPlayedStyle"
          >
            <span
              v-for="(item, idx) in dissolveChars"
              :key="activeLineKey + ':' + idx"
              :ref="
                (el) => {
                  if (el) dissolveCharRefs[idx] = el as HTMLElement
                }
              "
              class="inline-block will-change-transform"
            >
              {{ item.char === ' ' ? '\u00A0' : item.char }}
            </span>
          </div>
        </div>

        <p
          v-if="secondaryLineText"
          class="max-w-full truncate mt-1 pointer-events-none select-none"
          :style="secondaryStyle"
        >
          {{ secondaryLineText }}
        </p>
      </template>

      <!-- Mode 2: Alternate Two-Line (一行正在唱，另一行较小字号显示下一句，上下交替) -->
      <template v-else-if="displayStyle === 'alternate'">
        <div class="w-full flex flex-col gap-1 pointer-events-none select-none" :class="alignClass">
          <div
            v-for="slotIdx in ([0, 1] as const)"
            :key="slotIdx"
            class="max-w-full transition-all duration-300 ease-out"
          >
            <!-- Active Singing Slot (Full Size + GPU Karaoke Sweep) -->
            <div
              v-if="altActiveSlot === slotIdx"
              class="relative inline-grid grid-cols-[minmax(0,auto)] max-w-full"
            >
              <span
                class="col-start-1 row-start-1 min-w-0 px-2 py-0.5 whitespace-nowrap truncate tracking-[-0.015em]"
                :style="primaryBaseStyle"
              >
                {{ altSlots[slotIdx] }}
              </span>
              <div
                :ref="
                  (el) => {
                    karaokeMaskRef = (el as HTMLElement) || null
                  }
                "
                aria-hidden="true"
                class="col-start-1 row-start-1 min-w-0 overflow-hidden will-change-transform"
                style="transform: translate3d(-100%, 0, 0)"
              >
                <span
                  :ref="
                    (el) => {
                      karaokeInnerRef = (el as HTMLElement) || null
                    }
                  "
                  class="block w-full px-2 py-0.5 whitespace-nowrap truncate tracking-[-0.015em] will-change-transform"
                  :style="primaryPlayedStyle"
                  style="transform: translate3d(100%, 0, 0)"
                >
                  {{ altSlots[slotIdx] }}
                </span>
              </div>
            </div>

            <!-- Inactive Preview Slot (Smaller Next Line) -->
            <p
              v-else
              class="max-w-full truncate px-2 py-0.5 min-h-[1.35em] transition-opacity duration-300"
              :style="altInactiveStyle"
            >
              {{ altSlots[slotIdx] || '\u00A0' }}
            </p>
          </div>
        </div>
      </template>

      <!-- Mode 3: In-Place Fade (整句原地淡入淡出不移动) & Default Karaoke Sweep -->
      <template v-else>
        <div class="relative inline-grid grid-cols-[minmax(0,auto)] max-w-full pointer-events-none select-none">
          <!-- Exiting Line for In-Place Fade -->
          <span
            v-if="displayStyle === 'fade' && fadeExitingLine"
            :key="'fexit-' + fadeExitSeq"
            class="col-start-1 row-start-1 min-w-0 px-2 py-1.5 whitespace-nowrap truncate tracking-[-0.015em] lx-fade-exit"
            :style="primaryPlayedStyle"
          >
            {{ fadeExitingLine }}
          </span>

          <!-- Active Line Wrapper (in-place fade-in when in fade mode) -->
          <div
            :key="displayStyle === 'fade' ? 'fade-' + fadeLineSeq : 'karaoke'"
            class="col-start-1 row-start-1 relative inline-grid grid-cols-[minmax(0,auto)] max-w-full"
            :class="displayStyle === 'fade' ? 'lx-fade-enter' : ''"
          >
            <!-- Base (Unplayed) Layer -->
            <span
              class="col-start-1 row-start-1 min-w-0 px-2 py-1.5 whitespace-nowrap truncate tracking-[-0.015em]"
              :style="primaryBaseStyle"
            >
              {{ lyricLine }}
            </span>
            <!-- Played Layer (100% GPU compositor counter-transform via Web Animations API) -->
            <div
              ref="karaokeMaskRef"
              aria-hidden="true"
              class="col-start-1 row-start-1 min-w-0 overflow-hidden will-change-transform"
              style="transform: translate3d(-100%, 0, 0)"
            >
              <span
                ref="karaokeInnerRef"
                class="block w-full px-2 py-1.5 whitespace-nowrap truncate tracking-[-0.015em] will-change-transform"
                :style="primaryPlayedStyle"
                style="transform: translate3d(100%, 0, 0)"
              >
                {{ lyricLine }}
              </span>
            </div>
          </div>
        </div>

        <p
          v-if="secondaryLineText"
          class="max-w-full truncate mt-1 pointer-events-none select-none"
          :style="secondaryStyle"
        >
          {{ secondaryLineText }}
        </p>
      </template>
    </div>
  </div>
</template>

<style scoped>
@keyframes lx-lyric-dissolve-out {
  0% {
    opacity: 1;
    transform: translate3d(0, 0, 0);
    filter: blur(0px);
  }
  100% {
    opacity: 0;
    transform: translate3d(0, -18px, 0);
    filter: blur(6px);
  }
}

@keyframes lx-lyric-fade-out {
  0% {
    opacity: 1;
  }
  100% {
    opacity: 0;
  }
}

@keyframes lx-lyric-fade-in {
  0% {
    opacity: 0;
  }
  100% {
    opacity: 1;
  }
}

.lx-dissolve-exit {
  animation: lx-lyric-dissolve-out 460ms cubic-bezier(0.22, 1, 0.36, 1) forwards;
}

.lx-fade-exit {
  animation: lx-lyric-fade-out 340ms ease-out forwards;
}

.lx-fade-enter {
  animation: lx-lyric-fade-in 380ms ease-in-out both;
}
</style>
