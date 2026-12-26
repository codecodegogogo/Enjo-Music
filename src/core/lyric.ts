import type { LyricInfo } from '@/types/lx'

export interface LyricWord {
  start: number // ms relative to line start
  duration: number // ms
  text: string
}

export interface LyricLine {
  time: number // ms
  text: string
  translation?: string
  romaji?: string
  words?: LyricWord[]
  waitStart?: number
}

const TIME_TAG_RE = /\[(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?\]/g
const OFFSET_TAG_RE = /^\[offset:\s*([+-]?\d+)\s*\]$/i
const LX_MS_LINE_RE = /^\[(\d+),(\d+)\](.*)$/
const LX_TIME_LINE_RE = /^((?:\[\d{1,3}:\d{1,2}(?:[.:]\d{1,3})?\])+)(.*)$/
const LX_WORD_RE = /<(\d+),(\d+)(?:,\d+)?>([^<]*)/g

function parseTimestampMs(minStr: string, secStr: string, msStr?: string): number {
  const m = parseInt(minStr, 10) || 0
  const s = parseInt(secStr, 10) || 0
  let ms = 0
  if (msStr) {
    ms = msStr.length === 1 ? parseInt(msStr, 10) * 100 : msStr.length === 2 ? parseInt(msStr, 10) * 10 : parseInt(msStr.slice(0, 3), 10)
  }
  return m * 60_000 + s * 1000 + ms
}

function extractOffsetMs(raw: string): number {
  for (const line of raw.split(/\r?\n/)) {
    const m = OFFSET_TAG_RE.exec(line.trim())
    if (m) {
      const n = parseInt(m[1], 10)
      if (Number.isFinite(n)) return n
    }
  }
  return 0
}

const WAIT_MARKER = /^(?:[\/／]\s*){2,}$/
const isChinese = (text: string) => /\p{Script=Han}/u.test(text) && !/[\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u.test(text)
const isForeign = (text: string) => !isChinese(text) && /\p{Letter}/u.test(text)

function parsePlainLrc(raw: string, pairs?: Map<number, string>, waits?: Set<number>): Map<number, string> {
  const map = new Map<number, string>()
  if (!raw) return map
  const offsetMs = extractOffsetMs(raw)

  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim()
    if (!trimmed) continue
    const times: number[] = []
    let match: RegExpExecArray | null
    TIME_TAG_RE.lastIndex = 0
    while ((match = TIME_TAG_RE.exec(trimmed)) !== null) {
      times.push(Math.max(0, parseTimestampMs(match[1], match[2], match[3]) - offsetMs))
    }
    if (times.length === 0) continue
    const text = trimmed.replace(TIME_TAG_RE, '').trim()
    if (!text) continue
    for (const time of times) {
      if (WAIT_MARKER.test(text)) {
        waits?.add(time)
        continue
      }
      const previous = map.get(time)
      if (pairs && previous && previous !== text) {
        if (isForeign(previous) && isChinese(text)) {
          pairs.set(time, text)
          continue
        }
        if (isChinese(previous) && isForeign(text)) pairs.set(time, previous)
      }
      map.set(time, text)
    }
  }
  return map
}

function parseLxEnhanced(raw: string, waits: Set<number>): LyricLine[] {
  const lines: LyricLine[] = []
  if (!raw) return lines
  const offsetMs = extractOffsetMs(raw)

  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim()
    if (!trimmed || OFFSET_TAG_RE.test(trimmed)) continue

    let lineTimes: number[] = []
    let body = ''

    const msMatch = LX_MS_LINE_RE.exec(trimmed)
    if (msMatch) {
      lineTimes = [Math.max(0, parseInt(msMatch[1], 10) - offsetMs)]
      body = msMatch[3]
    } else {
      const timeMatch = LX_TIME_LINE_RE.exec(trimmed)
      if (!timeMatch) continue
      const tagsPart = timeMatch[1]
      body = timeMatch[2]
      TIME_TAG_RE.lastIndex = 0
      let tm: RegExpExecArray | null
      while ((tm = TIME_TAG_RE.exec(tagsPart)) !== null) {
        lineTimes.push(Math.max(0, parseTimestampMs(tm[1], tm[2], tm[3]) - offsetMs))
      }
    }

    if (lineTimes.length === 0) continue

    const words: LyricWord[] = []
    let text = ''
    LX_WORD_RE.lastIndex = 0
    let wm: RegExpExecArray | null
    while ((wm = LX_WORD_RE.exec(body)) !== null) {
      const wStart = parseInt(wm[1], 10)
      const wDur = parseInt(wm[2], 10)
      const wText = wm[3]
      words.push({ start: wStart, duration: wDur, text: wText })
      text += wText
    }

    const finalText = (words.length > 0 ? text : body).trim()
    if (!finalText) continue
    for (const startMs of lineTimes) {
      if (WAIT_MARKER.test(finalText)) {
        waits.add(startMs)
        continue
      }
      lines.push({
        time: startMs,
        text: finalText,
        words: words.length > 0 ? words : undefined,
      })
    }
  }
  return lines.sort((a, b) => a.time - b.time)
}

function findClosestValue(map: Map<number, string>, targetMs: number): string | undefined {
  if (map.has(targetMs)) return map.get(targetMs)
  let bestVal: string | undefined
  let bestDiff = 350 // 350ms alignment window
  for (const [t, val] of map) {
    const diff = Math.abs(t - targetMs)
    if (diff < bestDiff) {
      bestDiff = diff
      bestVal = val
    }
  }
  return bestVal
}

export function parseLyrics(info: LyricInfo | null | undefined): LyricLine[] {
  if (!info) return []

  const waits = new Set<number>()
  const pairs = new Map<number, string>()
  const mainMap = parsePlainLrc(info.lyric || '', pairs, waits)
  const tMap = parsePlainLrc(info.tlyric || '')
  const rMap = parsePlainLrc(info.rlyric || '')

  let lines: LyricLine[] = []
  if (info.lxlyric && info.lxlyric.trim()) {
    lines = parseLxEnhanced(info.lxlyric, waits)
  }

  if (lines.length === 0 && info.lyric) {
    lines = Array.from(mainMap.entries())
      .map(([time, text]) => ({ time, text }))
      .sort((a, b) => a.time - b.time)
  }

  const markers = [...waits].sort((left, right) => left - right)
  let marker = 0
  let previousTime = -1
  for (const line of lines) {
    while (marker < markers.length && markers[marker] < line.time) {
      if (markers[marker] > previousTime) line.waitStart ??= markers[marker]
      marker++
    }
    previousTime = line.time
    const plain = mainMap.get(line.time) ?? (info.lxlyric ? findClosestValue(mainMap, line.time) : undefined)
    const alternate = findClosestValue(tMap, line.time) ?? findClosestValue(pairs, line.time)
    const parts = line.text.split(/\s*\/\/\s*|\s+\/\s+/)
    if (parts.length === 2 && ((isForeign(parts[0]) && isChinese(parts[1])) || (isChinese(parts[0]) && isForeign(parts[1])))) {
      line.text = parts.find(isForeign)!
      line.translation = parts.find(isChinese)
      delete line.words
    } else if (isChinese(line.text) && ((plain && isForeign(plain)) || (alternate && isForeign(alternate)))) {
      line.translation = line.text
      line.text = plain && isForeign(plain) ? plain : alternate!
      delete line.words
    } else if (alternate && alternate !== line.text) {
      line.translation = alternate
    } else if (isForeign(line.text) && plain && isChinese(plain)) {
      line.translation = plain
    }
    if (rMap.size > 0) {
      line.romaji = findClosestValue(rMap, line.time)
    }
  }

  return lines
}

export function hasUsableLyrics(info: LyricInfo): boolean {
  return parseLyrics(info).some(line =>
    !/^(?:(?:暂无|没有|无)(?:该歌曲|本歌曲|此歌曲|该曲目|匹配的)?歌词(?:或纯音乐)?|纯音乐|本歌曲为纯音乐|no lyrics(?: available)?|instrumental)(?:[，,。!！\s]*(?:请|敬请)(?:静心)?欣赏)?[。.!！]*$/i.test(line.text.trim()),
  )
}

export function findActiveLyricIndex(lines: LyricLine[], currentTimeSec: number): number {
  if (lines.length === 0) return -1
  const ms = currentTimeSec * 1000 + 80 // slight 80ms visual lead
  let lo = 0
  let hi = lines.length - 1
  let ans = -1
  while (lo <= hi) {
    const mid = (lo + hi) >> 1
    if (lines[mid].time <= ms) {
      ans = mid
      lo = mid + 1
    } else {
      hi = mid - 1
    }
  }
  return ans
}
