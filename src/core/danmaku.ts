import type { SongComment } from './comments'

export type PlaybackPageMode = 'lyrics' | 'stage' | 'bubble'
export function normalizePlaybackPageMode(value: unknown): PlaybackPageMode {
  if (value === 'bubble' || value === 'danmaku' || value === 'queue') return 'bubble'
  return value === 'stage' ? 'stage' : 'lyrics'
}
export interface DanmakuConfig { color: string; fontSize: number; density: number; speed: number }
export const DEFAULT_DANMAKU: DanmakuConfig = { color: '#ffffff', fontSize: 22, density: 5, speed: 100 }
function bounded(value: unknown, min: number, max: number, fallback: number) {
  if (value == null || value === '') return fallback
  const number = Number(value)
  return Number.isFinite(number) ? Math.max(min, Math.min(max, Math.round(number))) : fallback
}
export function extractDanmakuConfig(settings: Record<string, unknown>): DanmakuConfig {
  const color = settings['playDetail.danmakuColor']
  return {
    color: typeof color === 'string' && /^#[0-9a-f]{6}$/i.test(color) ? color : DEFAULT_DANMAKU.color,
    fontSize: bounded(settings['playDetail.danmakuFontSize'], 16, 40, DEFAULT_DANMAKU.fontSize),
    density: bounded(settings['playDetail.danmakuDensity'], 1, 10, DEFAULT_DANMAKU.density),
    speed: bounded(settings['playDetail.danmakuSpeed'], 40, 220, DEFAULT_DANMAKU.speed),
  }
}
export function topLevelHotComments(items: SongComment[]) {
  const ids = new Set<string>()
  return items.filter(item => {
    if (item.isReply || !item.text.trim() || ids.has(item.id)) return false
    ids.add(item.id)
    return true
  }).sort((a, b) => b.likedCount - a.likedCount)
}
interface BubbleItem {
  id: number; commentId: string; text: string; lane: number; left: number; width: number; height: number
  from: number; to: number; elapsed: number; duration: number; speed: number; held: boolean
}
export interface BubbleFrame extends BubbleItem { y: number; opacity: number; scale: number }
function bubbleY(item: BubbleItem) { return item.from - (item.from - item.to) * item.elapsed / item.duration }
function bubbleFrame(item: BubbleItem): BubbleFrame {
  const fadeIn = Math.min(1, item.elapsed / Math.min(800, item.duration * .2))
  const fadeOut = Math.min(1, (item.duration - item.elapsed) / Math.min(2200, item.duration * .3))
  return { ...item, y: bubbleY(item), opacity: item.held ? 1 : Math.max(0, Math.min(fadeIn, fadeOut)), scale: .93 + .07 * fadeIn }
}
export function createBubbleScheduler() {
  let active: BubbleItem[] = [], serial = 0, cursor = 0, nextLane = 0, clock = 0, lastEmission = -Infinity
  return {
    reset() { active = []; cursor = 0; nextLane = 0; clock = 0; lastEmission = -Infinity },
    hold(id: number, held: boolean) { const item = active.find(item => item.id === id); if (item) item.held = held },
    tick(delta: number, width: number, height: number, config: DanmakuConfig, pool: SongComment[], measure: (text: string) => number, emit = true): BubbleFrame[] {
      const dt = Math.max(0, Math.min(100, delta))
      clock += dt
      const fronts = new Map<number, BubbleItem>()
      for (const item of active.sort((a, b) => a.lane - b.lane || bubbleY(a) - bubbleY(b))) {
        if (!item.held) {
          let elapsed = item.elapsed + dt * config.speed / item.speed
          const front = fronts.get(item.lane)
          if (front) {
            const limit = (item.from - bubbleY(front) - front.height - 18) / (item.from - item.to) * item.duration
            elapsed = Math.max(item.elapsed, Math.min(elapsed, limit))
          }
          item.elapsed = elapsed
        }
        if (item.elapsed < item.duration) fronts.set(item.lane, item)
      }
      active = active.filter(item => item.held || item.elapsed < item.duration)
      const frames = () => active.map(bubbleFrame)
      if (!emit || width <= 64 || height <= 80 || !pool.length || clock - lastEmission < 6000 / config.density) return frames()
      const lanes = Math.max(1, Math.floor((width - 32) / 240))
      if (active.length >= Math.min(16, lanes * 4)) return frames()
      const column = (width - 32) / lanes
      const visibleIds = new Set(active.map(item => item.commentId))
      let comment: SongComment | undefined
      let nextCursor = cursor
      for (let offset = 0; offset < pool.length; offset++) {
        const index = (cursor + offset) % pool.length
        if (!visibleIds.has(pool[index].id)) { comment = pool[index]; nextCursor = (index + 1) % pool.length; break }
      }
      if (!comment) return frames()
      const text = comment.text.replace(/\s+/g, ' ').trim()
      const textWidth = Math.max(1, measure(text))
      const bubbleWidth = Math.min(width - 32, Math.max(140, Math.min(280, column - 20, textWidth + 36)))
      const lines = Math.min(4, Math.max(1, Math.ceil(textWidth / (bubbleWidth - 32))))
      const bubbleHeight = Math.min(height - 32, lines * config.fontSize * 1.45 + 30)
      const from = height - bubbleHeight - 16
      let lane = -1
      for (let offset = 0; offset < lanes; offset++) {
        const candidate = (nextLane + offset) % lanes
        if (active.every(item => item.lane !== candidate || bubbleY(item) + item.height + 18 <= from)) { lane = candidate; break }
      }
      if (lane < 0) return frames()
      const to = Math.max(-bubbleHeight - 24, from - Math.max(140, height * .65))
      active.push({ id: ++serial, commentId: comment.id, text, lane,
        left: 16 + lane * column + (column - bubbleWidth) / 2, width: bubbleWidth, height: bubbleHeight,
        from, to, elapsed: 0, duration: (from - to) / (config.speed * .3) * 1000, speed: config.speed, held: false })
      nextLane = (lane + 1) % lanes
      cursor = nextCursor
      lastEmission = clock
      return frames()
    },
  }
}
