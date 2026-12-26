import type { CSSProperties } from 'vue'

export type DesktopLyricAlign = 'left' | 'center' | 'right'
export type DesktopLyricLayout = 'single' | 'double'
export type DesktopLyricDisplayStyle = 'karaoke' | 'dissolve' | 'fade' | 'alternate'
export type DesktopLyricFontKey = 'system' | 'yahei' | 'songti' | 'kaiti' | 'rounded' | (string & {})

export const DESKTOP_LYRIC_DISPLAY_STYLE_OPTIONS: Array<{
  id: DesktopLyricDisplayStyle
  label: string
}> = [
  { id: 'karaoke', label: '默认扫光' },
  { id: 'dissolve', label: '消散' },
  { id: 'fade', label: '淡入淡出' },
  { id: 'alternate', label: '双行交替' },
]

export interface DesktopLyricConfig {
  enable: boolean
  isLock: boolean
  isAlwaysOnTop: boolean
  fontSize: number
  fontFamily: DesktopLyricFontKey
  fontWeight: number
  opacity: number
  playedColor: string
  unplayColor: string
  strokeColor: string
  strokeWidth: number
  shadow: boolean
  align: DesktopLyricAlign
  layout: DesktopLyricLayout
  displayStyle: DesktopLyricDisplayStyle
  hideOnPause: boolean
  showTranslation: boolean
  showRoma: boolean
  hoverBg: boolean
}

export interface DesktopLyricWord {
  text: string
  start: number
  duration: number
}

export interface DesktopLyricSyncPayload {
  status: string
  name: string
  singer: string
  lineKey?: string
  lyricLineText: string
  lyricTranslation?: string
  lyricRoma?: string
  nextLineText?: string
  lineProgress?: number
  lineStartMs?: number
  lineDurationMs?: number
  lineWords?: DesktopLyricWord[]
  progress: number
  duration: number
}

export const DEFAULT_DESKTOP_LYRIC_CONFIG: DesktopLyricConfig = {
  enable: false,
  isLock: false,
  isAlwaysOnTop: true,
  fontSize: 28,
  fontFamily: 'system',
  fontWeight: 700,
  opacity: 96,
  playedColor: '#fa3a51',
  unplayColor: '#ffffff',
  strokeColor: '#000000',
  strokeWidth: 1.5,
  shadow: true,
  align: 'center',
  layout: 'double',
  displayStyle: 'karaoke',
  hideOnPause: false,
  showTranslation: true,
  showRoma: false,
  hoverBg: true,
}

export const DESKTOP_LYRIC_FONT_OPTIONS: Array<{
  key: DesktopLyricFontKey
  label: string
  css: string
}> = [
  {
    key: 'system',
    label: '系统默认',
    css: "'PingFang SC', 'Segoe UI Variable', 'Microsoft YaHei UI', 'Microsoft YaHei', sans-serif",
  },
  {
    key: 'yahei',
    label: '微软雅黑',
    css: "'Microsoft YaHei UI', 'Microsoft YaHei', sans-serif",
  },
  {
    key: 'songti',
    label: '优雅宋体',
    css: "'Source Han Serif SC', 'Noto Serif SC', 'STSong', 'SimSun', serif",
  },
  {
    key: 'kaiti',
    label: '古典楷体',
    css: "'Kaiti SC', 'STKaiti', 'KaiTi', serif",
  },
  {
    key: 'rounded',
    label: '圆润黑体',
    css: "'YouYuan', 'PingFang SC', 'Hiragino Maru Gothic ProN', 'Microsoft YaHei UI', sans-serif",
  },
]

export const DESKTOP_LYRIC_WEIGHT_OPTIONS: Array<{ value: number; label: string }> = [
  { value: 400, label: '常规' },
  { value: 500, label: '中等' },
  { value: 700, label: '粗体' },
  { value: 800, label: '特粗' },
]

export interface DesktopLyricColorPreset {
  id: string
  name: string
  playedColor: string
  unplayColor: string
  strokeColor: string
}

export const DESKTOP_LYRIC_COLOR_PRESETS: DesktopLyricColorPreset[] = [
  {
    id: 'crimson',
    name: '绯红心动',
    playedColor: '#fa3a51',
    unplayColor: '#ffffff',
    strokeColor: '#000000',
  },
  {
    id: 'emerald',
    name: '翡翠森绿',
    playedColor: '#1ed760',
    unplayColor: '#f8fafc',
    strokeColor: '#04120a',
  },
  {
    id: 'sky',
    name: '晴空湛蓝',
    playedColor: '#38bdf8',
    unplayColor: '#f8fafc',
    strokeColor: '#061524',
  },
  {
    id: 'gold',
    name: '鎏金暖阳',
    playedColor: '#fbbf24',
    unplayColor: '#fffbeb',
    strokeColor: '#1c1104',
  },
  {
    id: 'violet',
    name: '星夜紫罗兰',
    playedColor: '#c084fc',
    unplayColor: '#faf5ff',
    strokeColor: '#170826',
  },
  {
    id: 'sakura',
    name: '樱花粉黛',
    playedColor: '#fb7185',
    unplayColor: '#fff1f2',
    strokeColor: '#240710',
  },
  {
    id: 'pure',
    name: '极简霜白',
    playedColor: '#ffffff',
    unplayColor: '#cbd5e1',
    strokeColor: '#000000',
  },
]

function clamp(val: number, min: number, max: number): number {
  if (!Number.isFinite(val)) return min
  return Math.max(min, Math.min(max, val))
}

function normalizeFontKey(raw: unknown): DesktopLyricFontKey {
  if (typeof raw === 'string' && raw.trim().length > 0) {
    return raw.trim()
  }
  return 'system'
}

function normalizeAlign(raw: unknown): DesktopLyricAlign {
  if (raw === 'left' || raw === 'right' || raw === 'center') return raw
  return 'center'
}

function normalizeLayout(raw: unknown): DesktopLyricLayout {
  if (raw === 'single' || raw === 'double') return raw
  return 'double'
}

function normalizeDisplayStyle(raw: unknown): DesktopLyricDisplayStyle {
  if (raw === 'karaoke' || raw === 'dissolve' || raw === 'fade' || raw === 'alternate') {
    return raw
  }
  return 'karaoke'
}

export function extractDesktopLyricConfig(
  settings: Record<string, unknown> | null | undefined,
): DesktopLyricConfig {
  const s = settings || {}
  const d = DEFAULT_DESKTOP_LYRIC_CONFIG
  return {
    enable: Boolean(s['desktopLyric.enable'] ?? d.enable),
    isLock: Boolean(s['desktopLyric.isLock'] ?? d.isLock),
    isAlwaysOnTop: Boolean(s['desktopLyric.isAlwaysOnTop'] ?? d.isAlwaysOnTop),
    fontSize: clamp(Number(s['desktopLyric.fontSize'] ?? d.fontSize), 16, 52),
    fontFamily: normalizeFontKey(s['desktopLyric.fontFamily'] ?? d.fontFamily),
    fontWeight: clamp(Number(s['desktopLyric.fontWeight'] ?? d.fontWeight), 400, 900),
    opacity: clamp(Number(s['desktopLyric.opacity'] ?? d.opacity), 30, 100),
    playedColor: String(s['desktopLyric.playedColor'] || d.playedColor),
    unplayColor: String(s['desktopLyric.unplayColor'] || d.unplayColor),
    strokeColor: String(s['desktopLyric.strokeColor'] || d.strokeColor),
    strokeWidth: clamp(Number(s['desktopLyric.strokeWidth'] ?? d.strokeWidth), 0, 3),
    shadow: Boolean(s['desktopLyric.shadow'] ?? d.shadow),
    align: normalizeAlign(s['desktopLyric.align'] ?? d.align),
    layout: normalizeLayout(s['desktopLyric.layout'] ?? d.layout),
    displayStyle: normalizeDisplayStyle(s['desktopLyric.displayStyle'] ?? d.displayStyle),
    hideOnPause: Boolean(s['desktopLyric.hideOnPause'] ?? d.hideOnPause),
    showTranslation: Boolean(s['desktopLyric.showTranslation'] ?? d.showTranslation),
    showRoma: Boolean(s['desktopLyric.showRoma'] ?? d.showRoma),
    hoverBg: Boolean(s['desktopLyric.hoverBg'] ?? d.hoverBg),
  }
}

export function buildDesktopLyricResetPatch(): Record<string, unknown> {
  const d = DEFAULT_DESKTOP_LYRIC_CONFIG
  return {
    'desktopLyric.isAlwaysOnTop': d.isAlwaysOnTop,
    'desktopLyric.fontSize': d.fontSize,
    'desktopLyric.fontFamily': d.fontFamily,
    'desktopLyric.fontWeight': d.fontWeight,
    'desktopLyric.opacity': d.opacity,
    'desktopLyric.playedColor': d.playedColor,
    'desktopLyric.unplayColor': d.unplayColor,
    'desktopLyric.strokeColor': d.strokeColor,
    'desktopLyric.strokeWidth': d.strokeWidth,
    'desktopLyric.shadow': d.shadow,
    'desktopLyric.align': d.align,
    'desktopLyric.layout': d.layout,
    'desktopLyric.displayStyle': d.displayStyle,
    'desktopLyric.hideOnPause': d.hideOnPause,
    'desktopLyric.showTranslation': d.showTranslation,
    'desktopLyric.showRoma': d.showRoma,
    'desktopLyric.hoverBg': d.hoverBg,
    'desktopLyric.x': null,
    'desktopLyric.y': null,
    'desktopLyric.width': 840,
    'desktopLyric.height': 168,
  }
}

export function resolveDesktopLyricFontFamily(key: DesktopLyricFontKey): string {
  const preset = DESKTOP_LYRIC_FONT_OPTIONS.find((opt) => opt.key === key)
  if (preset) return preset.css
  const safe = String(key || '').replace(/['"\\;{}]/g, '').trim()
  if (safe) {
    return `'${safe}', ${DESKTOP_LYRIC_FONT_OPTIONS[0].css}`
  }
  return DESKTOP_LYRIC_FONT_OPTIONS[0].css
}

/**
 * Computes normalized 0..1 karaoke progress for the current lyric line,
 * supporting both word-by-word (`lxlyric`) timing and line-level interpolation.
 */
export function computeLyricLineProgress(
  nowMs: number,
  lineStartMs: number,
  lineDurationMs: number,
  words?: DesktopLyricWord[],
): number {
  const elapsed = Math.max(0, nowMs - lineStartMs)

  if (words && words.length > 0) {
    let totalChars = 0
    for (const w of words) {
      totalChars += Math.max(1, w.text.length)
    }
    let passedChars = 0
    for (const w of words) {
      const wLen = Math.max(1, w.text.length)
      const wDur = Math.max(1, w.duration)
      const wEnd = w.start + wDur
      if (elapsed >= wEnd) {
        passedChars += wLen
      } else if (elapsed > w.start) {
        passedChars += wLen * ((elapsed - w.start) / wDur)
        break
      } else {
        break
      }
    }
    return clamp(passedChars / Math.max(1, totalChars), 0, 1)
  }

  const span = Math.max(600, Math.min(15000, lineDurationMs || 4000))
  return clamp(elapsed / span, 0, 1)
}

/**
 * Lightweight, GPU-friendly crisp outline + soft drop shadow via CSS `text-shadow`.
 * Avoids chaining 9× `filter: drop-shadow(...)` passes that cause WebView2 frame drops.
 */
export function buildLyricTextShadow(
  config: DesktopLyricConfig,
  maxStroke = 3,
  includeDropShadow = true,
): string {
  const shadows: string[] = []
  const w = clamp(config.strokeWidth, 0, maxStroke)
  if (w > 0.05) {
    const r = Number((w * 0.85).toFixed(2))
    const c = config.strokeColor || '#000000'
    shadows.push(
      `${r}px 0 0 ${c}`,
      `${-r}px 0 0 ${c}`,
      `0 ${r}px 0 ${c}`,
      `0 ${-r}px 0 ${c}`,
    )
    if (w >= 1.1) {
      const d = Number((r * 0.72).toFixed(2))
      shadows.push(
        `${d}px ${d}px 0 ${c}`,
        `${-d}px ${-d}px 0 ${c}`,
        `${d}px ${-d}px 0 ${c}`,
        `${-d}px ${d}px 0 ${c}`,
      )
    }
  }
  if (includeDropShadow && config.shadow) {
    shadows.push('0 3px 10px rgba(0, 0, 0, 0.78)')
  }
  return shadows.length > 0 ? shadows.join(', ') : 'none'
}

/**
 * Kept for backwards compatibility (used in SettingsView static preview).
 */
export function buildLyricDropFilter(config: DesktopLyricConfig): string {
  const filters: string[] = []
  const w = clamp(config.strokeWidth, 0, 3)
  if (w > 0.05) {
    const r = Number((w * 0.85).toFixed(2))
    const c = config.strokeColor || '#000000'
    filters.push(
      `drop-shadow(${r}px 0 0 ${c})`,
      `drop-shadow(${-r}px 0 0 ${c})`,
      `drop-shadow(0 ${r}px 0 ${c})`,
      `drop-shadow(0 ${-r}px 0 ${c})`,
    )
  }
  if (config.shadow) {
    filters.push('drop-shadow(0 3px 8px rgba(0, 0, 0, 0.75))')
  }
  return filters.length > 0 ? filters.join(' ') : 'none'
}

/**
 * Base (unplayed) layer style for GPU-composited two-layer karaoke rendering.
 */
export function buildPrimaryBaseStyle(
  config: DesktopLyricConfig,
  fontScale = 1,
): CSSProperties {
  const size = Math.round(config.fontSize * fontScale)
  return {
    fontFamily: resolveDesktopLyricFontFamily(config.fontFamily),
    fontSize: `${size}px`,
    fontWeight: config.fontWeight,
    lineHeight: 1.24,
    color: config.unplayColor,
    textShadow: buildLyricTextShadow(config),
  }
}

/**
 * Played overlay layer style revealed smoothly via GPU-composited counter-transform.
 * Omits drop-shadow blur because the base layer directly underneath already casts it.
 */
export function buildPrimaryPlayedStyle(
  config: DesktopLyricConfig,
  fontScale = 1,
): CSSProperties {
  const size = Math.round(config.fontSize * fontScale)
  return {
    fontFamily: resolveDesktopLyricFontFamily(config.fontFamily),
    fontSize: `${size}px`,
    fontWeight: config.fontWeight,
    lineHeight: 1.24,
    color: config.playedColor,
    textShadow: buildLyricTextShadow(config, 3, false),
  }
}

export function buildPrimaryLyricStyle(
  config: DesktopLyricConfig,
  lineProgress = 0.62,
  fontScale = 1,
): CSSProperties {
  const pct = clamp(lineProgress, 0, 1) * 100
  const edge = Math.min(100, pct + 1.5)
  const size = Math.round(config.fontSize * fontScale)
  return {
    fontFamily: resolveDesktopLyricFontFamily(config.fontFamily),
    fontSize: `${size}px`,
    fontWeight: config.fontWeight,
    lineHeight: 1.24,
    backgroundImage: `linear-gradient(90deg, ${config.playedColor} 0%, ${config.playedColor} ${pct.toFixed(1)}%, ${config.unplayColor} ${edge.toFixed(1)}%, ${config.unplayColor} 100%)`,
    WebkitBackgroundClip: 'text',
    backgroundClip: 'text',
    color: 'transparent',
    WebkitTextFillColor: 'transparent',
    filter: buildLyricDropFilter(config),
  }
}

export function buildSecondaryLyricStyle(
  config: DesktopLyricConfig,
  fontScale = 1,
): CSSProperties {
  const size = Math.max(12, Math.round(config.fontSize * 0.56 * fontScale))
  return {
    fontFamily: resolveDesktopLyricFontFamily(config.fontFamily),
    fontSize: `${size}px`,
    fontWeight: Math.max(400, config.fontWeight - 100),
    lineHeight: 1.32,
    color: config.unplayColor,
    opacity: 0.88,
    textShadow: buildLyricTextShadow(config, 1.2),
  }
}
