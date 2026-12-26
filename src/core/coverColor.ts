import { reactive, watch } from 'vue'
import { playerState } from './player'

export interface CoverPalette {
  /** Deep shadow/base gradient stops (RGB strings e.g. '42, 22, 34') */
  deep1: string
  deep2: string
  deep3: string
  /** Vivid billowing fog stops (RGB strings) */
  fog1: string
  fog2: string
  fog3: string
  /** High-contrast light accent for glow & active highlights (RGB string) */
  accent: string
  /** Raw tint hex for quick subtle page washes */
  tintHex: string
}

const DEFAULT_PALETTE: CoverPalette = {
  deep1: '26, 22, 34',
  deep2: '18, 22, 32',
  deep3: '34, 18, 28',
  fog1: '96, 48, 72',
  fog2: '52, 68, 108',
  fog3: '124, 46, 66',
  accent: '250, 92, 112',
  tintHex: '#7c2e42',
}

/**
 * Curated Apple-Music-grade atmospheric fallback palettes used whenever a remote
 * album cover does not permit CORS pixel inspection on <canvas>.
 */
const CURATED_FALLBACKS: CoverPalette[] = [
  {
    deep1: '42, 18, 28',
    deep2: '20, 22, 38',
    deep3: '54, 24, 30',
    fog1: '154, 46, 74',
    fog2: '66, 62, 128',
    fog3: '186, 72, 86',
    accent: '255, 118, 134',
    tintHex: '#9a2e4a',
  },
  {
    deep1: '18, 30, 48',
    deep2: '28, 20, 44',
    deep3: '16, 40, 52',
    fog1: '48, 102, 168',
    fog2: '94, 58, 152',
    fog3: '46, 136, 156',
    accent: '126, 184, 255',
    tintHex: '#3066a8',
  },
  {
    deep1: '44, 26, 16',
    deep2: '26, 18, 26',
    deep3: '52, 34, 18',
    fog1: '168, 86, 42',
    fog2: '124, 48, 74',
    fog3: '192, 124, 54',
    accent: '255, 178, 108',
    tintHex: '#a8562a',
  },
  {
    deep1: '18, 36, 34',
    deep2: '18, 24, 40',
    deep3: '26, 44, 36',
    fog1: '44, 126, 112',
    fog2: '54, 86, 138',
    fog3: '72, 148, 106',
    accent: '122, 226, 198',
    tintHex: '#2c7e70',
  },
  {
    deep1: '36, 20, 46',
    deep2: '20, 22, 42',
    deep3: '48, 22, 40',
    fog1: '124, 56, 162',
    fog2: '64, 72, 156',
    fog3: '166, 62, 122',
    accent: '216, 148, 255',
    tintHex: '#7c38a2',
  },
  {
    deep1: '36, 28, 24',
    deep2: '22, 26, 32',
    deep3: '44, 34, 26',
    fog1: '132, 92, 72',
    fog2: '78, 92, 118',
    fog3: '154, 114, 84',
    accent: '240, 194, 156',
    tintHex: '#845c48',
  },
]

const paletteCache = new Map<string, CoverPalette>()
const MAX_CACHE = 48

function hashString(input: string): number {
  let h = 2166136261
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return Math.abs(h)
}

function rgbToHex(r: number, g: number, b: number): string {
  const clamp = (n: number) => Math.max(0, Math.min(255, Math.round(n)))
  return (
    '#' +
    [clamp(r), clamp(g), clamp(b)].map((v) => v.toString(16).padStart(2, '0')).join('')
  )
}

function rgbStr(r: number, g: number, b: number): string {
  return `${Math.round(Math.max(0, Math.min(255, r)))}, ${Math.round(Math.max(0, Math.min(255, g)))}, ${Math.round(Math.max(0, Math.min(255, b)))}`
}

function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
  const rn = r / 255
  const gn = g / 255
  const bn = b / 255
  const max = Math.max(rn, gn, bn)
  const min = Math.min(rn, gn, bn)
  const l = (max + min) / 2
  if (max === min) return [0, 0, l]
  const d = max - min
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min)
  let h = 0
  if (max === rn) h = ((gn - bn) / d + (gn < bn ? 6 : 0)) / 6
  else if (max === gn) h = ((bn - rn) / d + 2) / 6
  else h = ((rn - gn) / d + 4) / 6
  return [h, s, l]
}

function hslToRgb(h: number, s: number, l: number): [number, number, number] {
  const hue2rgb = (p: number, q: number, t: number) => {
    let tt = t
    if (tt < 0) tt += 1
    if (tt > 1) tt -= 1
    if (tt < 1 / 6) return p + (q - p) * 6 * tt
    if (tt < 1 / 2) return q
    if (tt < 2 / 3) return p + (q - p) * (2 / 3 - tt) * 6
    return p
  }
  if (s === 0) {
    const v = Math.round(l * 255)
    return [v, v, v]
  }
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s
  const p = 2 * l - q
  return [
    Math.round(hue2rgb(p, q, h + 1 / 3) * 255),
    Math.round(hue2rgb(p, q, h) * 255),
    Math.round(hue2rgb(p, q, h - 1 / 3) * 255),
  ]
}

function buildPaletteFromSeeds(seeds: [number, number, number][]): CoverPalette {
  const c1 = seeds[0] || [140, 56, 78]
  const c2 = seeds[1] || c1
  const c3 = seeds[2] || c2

  const shapeColor = (rgb: [number, number, number], targetL: number, minS: number, maxS: number) => {
    const [h, s] = rgbToHsl(rgb[0], rgb[1], rgb[2])
    const ns = Math.max(minS, Math.min(maxS, s * 1.18))
    return hslToRgb(h, ns, targetL)
  }

  const d1 = shapeColor(c1, 0.14, 0.24, 0.65)
  const d2 = shapeColor(c2, 0.11, 0.22, 0.60)
  const d3 = shapeColor(c3, 0.16, 0.25, 0.68)

  const f1 = shapeColor(c1, 0.36, 0.36, 0.82)
  const f2 = shapeColor(c2, 0.32, 0.32, 0.78)
  const f3 = shapeColor(c3, 0.39, 0.36, 0.82)

  const acc = shapeColor(c1, 0.72, 0.52, 0.92)

  return {
    deep1: rgbStr(...d1),
    deep2: rgbStr(...d2),
    deep3: rgbStr(...d3),
    fog1: rgbStr(...f1),
    fog2: rgbStr(...f2),
    fog3: rgbStr(...f3),
    accent: rgbStr(...acc),
    tintHex: rgbToHex(...f1),
  }
}

function sampleImagePalette(url: string): Promise<CoverPalette | null> {
  return new Promise((resolve) => {
    const img = new Image()
    img.crossOrigin = 'anonymous'
    let settled = false

    const finish = (result: CoverPalette | null, abortLoad = false) => {
      if (settled) return
      settled = true
      window.clearTimeout(timer)
      img.onload = null
      img.onerror = null
      if (abortLoad) {
        img.src = ''
      }
      resolve(result)
    }

    const timer = window.setTimeout(() => finish(null, true), 3500)

    img.onload = () => {
      try {
        const size = 28
        const canvas = document.createElement('canvas')
        canvas.width = size
        canvas.height = size
        const ctx = canvas.getContext('2d', { willReadFrequently: true })
        if (!ctx) {
          finish(null)
          return
        }
        ctx.drawImage(img, 0, 0, size, size)
        const data = ctx.getImageData(0, 0, size, size).data

        // 12 hue buckets weighted by saturation & mid-lightness (vivid colors win over gray/white/black)
        const buckets = Array.from({ length: 12 }, () => ({
          r: 0,
          g: 0,
          b: 0,
          w: 0,
        }))

        let totalR = 0
        let totalG = 0
        let totalB = 0
        let totalCount = 0

        for (let i = 0; i < data.length; i += 4) {
          const a = data[i + 3]
          if (a < 180) continue
          const r = data[i]
          const g = data[i + 1]
          const b = data[i + 2]
          totalR += r
          totalG += g
          totalB += b
          totalCount++

          const [h, s, l] = rgbToHsl(r, g, b)
          if (l < 0.08 || l > 0.92) continue
          const lightnessWeight = 1 - Math.abs(l - 0.48) * 1.4
          const weight = Math.max(0.02, (s * s * 2.4 + 0.08) * Math.max(0.15, lightnessWeight))
          const idx = Math.min(11, Math.floor(h * 12))
          buckets[idx].r += r * weight
          buckets[idx].g += g * weight
          buckets[idx].b += b * weight
          buckets[idx].w += weight
        }

        const ranked = buckets
          .filter((bk) => bk.w > 0.25)
          .sort((a, b) => b.w - a.w)
          .slice(0, 3)
          .map((bk): [number, number, number] => [bk.r / bk.w, bk.g / bk.w, bk.b / bk.w])

        if (ranked.length === 0) {
          if (totalCount > 0) {
            ranked.push([totalR / totalCount, totalG / totalCount, totalB / totalCount])
          } else {
            finish(null)
            return
          }
        }
        while (ranked.length < 3) {
          const base = ranked[0]
          const [h, s, l] = rgbToHsl(base[0], base[1], base[2])
          const shifted = hslToRgb((h + 0.08 * ranked.length) % 1, Math.max(0.28, s), l)
          ranked.push(shifted)
        }

        finish(buildPaletteFromSeeds(ranked))
      } catch {
        // Canvas tainted by cross-origin cover — gracefully fall back
        finish(null)
      }
    }

    img.onerror = () => {
      finish(null)
    }

    img.src = url
  })
}

export function fallbackPaletteForKey(key: string): CoverPalette {
  if (!key) return DEFAULT_PALETTE
  return CURATED_FALLBACKS[hashString(key) % CURATED_FALLBACKS.length]
}

export const coverTheme = reactive<{
  palette: CoverPalette
}>({
  palette: { ...DEFAULT_PALETTE },
})

let extractSeq = 0

export async function updateCoverPalette(picUrl: string, fallbackKey: string) {
  const seq = ++extractSeq
  const cacheKey = picUrl || `fallback:${fallbackKey}`
  const cached = paletteCache.get(cacheKey)
  if (cached) {
    coverTheme.palette = cached
    return
  }

  if (!picUrl) {
    coverTheme.palette = fallbackPaletteForKey(fallbackKey)
    return
  }

  const sampled = await sampleImagePalette(picUrl)
  if (seq !== extractSeq) return

  const resolved = sampled || fallbackPaletteForKey(fallbackKey || picUrl)
  if (paletteCache.size >= MAX_CACHE) {
    const firstKey = paletteCache.keys().next().value
    if (firstKey) paletteCache.delete(firstKey)
  }
  paletteCache.set(cacheKey, resolved)
  coverTheme.palette = resolved
}

// Keep coverTheme reactive to active playing track (keeps previous cover colors while loading next cover)
watch(
  () => [playerState.picUrl, playerState.currentMusic?.id, playerState.currentMusic?.name] as const,
  ([pic, id, name]) => {
    if (!id && !pic) return
    const key = `${id || ''}:${name || ''}`
    if (pic) {
      void updateCoverPalette(pic, key)
    } else if (id) {
      // Only switch to fallback if the song has no cover at all after initial set
      coverTheme.palette = fallbackPaletteForKey(key)
    }
  },
  { immediate: true },
)
