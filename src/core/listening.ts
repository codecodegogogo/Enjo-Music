import { ref, shallowRef, triggerRef } from 'vue'
import type { MusicInfo } from '@/types/lx'

export type Song = Pick<MusicInfo, 'name' | 'singer'>
export interface Listen extends Song {
  start: number
  seconds: number
  duration: number
  skipped: boolean
}

export function songKey(song: Song) {
  return JSON.stringify([song.name.trim().toLowerCase(), song.singer.trim().toLowerCase()])
}

export function dayStart(time: number, offset = 0) {
  const date = new Date(time)
  date.setHours(0, 0, 0, 0)
  date.setDate(date.getDate() + offset)
  return date.getTime()
}

export const historyRows = shallowRef<Listen[]>([])
export const storageFailed = ref(false)
let db: IDBDatabase | undefined
let loading: Promise<void> | undefined

// Keep progress writes separate from the application settings.
export function loadListening() {
  return loading ??= new Promise<void>((resolve) => {
    const fail = () => {
      storageFailed.value = true
      resolve()
    }
    try {
      const open = indexedDB.open('enjo-listening', 1)
      open.onupgradeneeded = () => open.result.createObjectStore('plays', { keyPath: 'start' })
      open.onerror = open.onblocked = fail
      open.onsuccess = () => {
        db = open.result
        const read = db.transaction('plays').objectStore('plays').getAll(IDBKeyRange.lowerBound(dayStart(Date.now(), -29)))
        read.onerror = fail
        read.onsuccess = () => {
          historyRows.value = [...read.result, ...historyRows.value]
          resolve()
        }
      }
    } catch { fail() }
  })
}

function save(row: Listen) {
  triggerRef(historyRows)
  const write = () => {
    if (!db) return
    try {
      const tx = db.transaction('plays', 'readwrite')
      tx.onabort = () => { storageFailed.value = true }
      tx.objectStore('plays').put(row)
    } catch { storageFailed.value = true }
  }
  if (db) write()
  else void loadListening().then(write)
}

export class ListeningMeter {
  private current?: Listen
  private position = 0
  private last = 0
  private saved = 0
  private running = false

  start(song: Song, audio: HTMLAudioElement) {
    if (!this.current) {
      this.current = { name: song.name, singer: song.singer, start: Date.now(), seconds: 0, duration: 0, skipped: false }
      this.saved = 0
    }
    this.position = audio.currentTime
    this.last = performance.now()
    this.running = true
  }

  // Require actual media progress and exclude jumps in the playback position.
  sample(audio: HTMLAudioElement) {
    const row = this.current
    if (!row || !this.running) return
    const now = performance.now()
    const elapsed = (now - this.last) / 1000
    const progress = (audio.currentTime - this.position) / (audio.playbackRate || 1)
    this.position = audio.currentTime
    this.last = now
    if (audio.seeking || progress <= 0 || progress > elapsed + 1) return
    if (Number.isFinite(audio.duration)) row.duration = audio.duration
    if (!row.seconds) historyRows.value.push(row)
    row.seconds += Math.min(progress, elapsed + 0.05)
    if (row.seconds >= this.saved + 5 || !this.saved || (this.saved < 15 && row.seconds >= 15)) {
      this.saved = row.seconds
      save(row)
    }
  }

  pause(audio?: HTMLAudioElement | null) {
    if (audio) this.sample(audio)
    this.running = false
    if (this.current?.seconds) save(this.current)
  }

  finish(audio?: HTMLAudioElement | null, manual = false) {
    if (this.current) this.current.skipped = manual
    this.pause(audio)
    this.current = undefined
  }
}

export const listening = new ListeningMeter()

export function listenResult(row: Listen) {
  if (row.duration > 0 && row.seconds >= row.duration * 0.9) return '完整收听'
  if (row.seconds >= 15) return '已收听'
  return row.skipped ? '快速跳过' : '试听'
}

export function summarize(rows: Listen[], days: number, now: number) {
  const daily = Array.from({ length: days }, (_, i) => ({ date: dayStart(now, i + 1 - days), seconds: 0 }))
  const byDate = new Map(daily.map(d => [d.date, d]))
  const songs = new Map<string, { name: string; singer: string; plays: number; seconds: number }>()
  const artists = new Map<string, number>()
  let seconds = 0, plays = 0, complete = 0, skips = 0
  for (const row of rows) {
    const day = byDate.get(dayStart(row.start))
    if (!day || !row.seconds) continue
    day.seconds += row.seconds
    seconds += row.seconds
    const result = listenResult(row)
    if (result === '快速跳过') skips++
    if (result === '快速跳过' || result === '试听') continue
    plays++
    if (result === '完整收听') complete++
    const key = songKey(row)
    const item = songs.get(key) ?? { name: row.name, singer: row.singer, plays: 0, seconds: 0 }
    item.seconds += row.seconds
    item.plays++
    songs.set(key, item)
    if (row.singer) artists.set(row.singer, (artists.get(row.singer) ?? 0) + row.seconds)
  }
  return { daily, seconds, plays, complete, skips,
    songs: [...songs.values()].sort((a,b) => b.plays - a.plays || b.seconds - a.seconds),
    artists: [...artists.entries()].sort((a,b) => b[1] - a[1]),
  }
}
