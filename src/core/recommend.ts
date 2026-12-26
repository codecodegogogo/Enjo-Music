import type { MusicInfo } from '@/types/lx'
import { dayStart, songKey, type Listen } from './listening'

export function preferences(rows: Listen[], recent: MusicInfo[], loved: MusicInfo[], now: number) {
  const artists = new Map<string, number>()
  const played = new Set<string>()
  const skips = new Set<string>()
  const fresh = new Set(recent.slice(0, 12).map(songKey))
  function vote(singer: string, weight: number) {
    if (singer && !['未知歌手', '未知', 'Unknown'].includes(singer)) {
      artists.set(singer, (artists.get(singer) || 0) + weight)
    }
  }
  const cutoff = dayStart(now, -29)
  for (const row of rows) {
    if (row.start < cutoff) continue
    const key = songKey(row)
    const age = (now - row.start) / 86400000
    const decay = age < 3 ? 1 : age < 7 ? 0.8 : age < 15 ? 0.5 : 0.3
    played.add(key)
    if (age < 1) fresh.add(key)
    const fraction = row.duration ? row.seconds / row.duration : 0
    if (row.skipped && row.seconds < 15 && fraction < 0.9) {
      skips.add(key)
      vote(row.singer, -2 * decay)
    } else if (row.seconds >= 15 || fraction >= 0.9) {
      skips.delete(key)
      vote(row.singer, decay * (fraction >= 0.9 ? 5 : fraction >= 0.5 ? 3 : 1))
    }
  }
  recent.slice(0, 60).forEach((track, i) => {
    if (!played.has(songKey(track))) vote(track.singer, 2 / (1 + i / 10))
  })
  for (const track of loved) vote(track.singer, 0.75)
  const top = [...artists].filter(([,score]) => score > 0).sort((a,b) => b[1] - a[1]).map(([name]) => name)
  return { top, fresh, skips }
}

export interface Picked { track: MusicInfo; reason: string }
export function selectTracks(pool: Picked[], profile: ReturnType<typeof preferences>, blocked: Set<string>, previous: Set<string>, seed: number) {
  const unique = new Map<string, Picked>()
  const ids = new Set<string>()
  for (const entry of pool) {
    const { track } = entry
    if (!track.id || !track.name || ids.has(track.id)) continue
    const key = songKey(track)
    if (blocked.has(key) || profile.skips.has(key) || unique.has(key)) continue
    ids.add(track.id)
    unique.set(key, entry)
  }
  const favorites = new Map(profile.top.slice(0, 12).map((name, i) => [name, 8 / (1 + i)]))
  const ranked = [...unique].map(([key, item]) => {
    let hash = seed | 0
    for (const char of key) hash = Math.imul(hash ^ char.charCodeAt(0), 16777619)
    const bonus = favorites.get(item.track.singer) || 0
    const score = bonus + (hash >>> 0) / 4294967296 * 6 - (previous.has(key) ? 16 : 0) - (profile.fresh.has(key) ? 32 : 0)
    return { item, score, key }
  }).sort((a,b) => b.score - a.score)
  const counts = new Map<string,number>()
  const picks: Picked[] = []
  for (const {item, key} of ranked) {
    const singer = item.track.singer
    const n = counts.get(singer) || 0
    if (n >= 3 || (profile.fresh.has(key) && picks.length >= 10)) continue
    counts.set(singer, n + 1)
    picks.push(item)
    if (picks.length === 30) break
  }
  return picks
}
