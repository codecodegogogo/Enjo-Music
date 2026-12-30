import type { MusicInfo } from '@/types/lx'

export interface UpcomingLink { url: string; quality: string; cached?: boolean; isLocalFile?: boolean; switchedFrom?: MusicInfo }
interface Entry { music: MusicInfo; link?: UpcomingLink; expires: number; retryAt: number; revision: string; audio?: HTMLAudioElement; release?: () => void }
export interface UpcomingOptions {
  resolve: (music: MusicInfo, signal: AbortSignal, refresh: boolean) => Promise<UpcomingLink>
  createAudio: (music: MusicInfo, link: UpcomingLink) => HTMLAudioElement
  rejectAudio: (music: MusicInfo, link: UpcomingLink, duration: number) => boolean
}
export function upcomingTrackKey(music: MusicInfo) { return JSON.stringify([music.source, music.id, music.meta?.songmid, music.meta?.hash, music.name, music.singer]) }
export function isSourceRateLimit(error: unknown) { return /(?:\b429\b|too many requests|rate.?limit|quota|限流|频繁|请求过多|额度|访问次数)/i.test(String(error)) }

/** One background address request at a time, followed by metadata for the next track only. */
export class UpcomingTracks {
  private entries = new Map<string, Entry>()
  private targets: MusicInfo[] = []
  private scope = ''
  private source = ''
  private revision = ''
  private playing = false
  private bufferNext = false
  private readyAt = 0
  private nextRequestAt = 0
  private timer?: ReturnType<typeof setTimeout>
  private active?: { key: string; scope: string; controller: AbortController; promise: Promise<UpcomingLink> }
  private cooldown = new Map<string, number>()

  constructor(private options: UpcomingOptions) {}

  update(targets: MusicInfo[], scope: string, source: string, revision: string, playing: boolean, bufferNext: boolean) {
    const wasPlaying = this.playing
    if (scope !== this.scope) { this.suspend(); this.clear(); this.scope = scope }
    if (revision !== this.revision || (!wasPlaying && playing)) this.readyAt = Date.now() + 1800
    this.revision = revision
    this.source = source
    this.playing = playing
    this.bufferNext = bufferNext
    const seen = new Set<string>()
    this.targets = targets.filter(track => { const key = upcomingTrackKey(track); if (seen.has(key)) return false; seen.add(key); return true }).slice(0, 3)
    const wanted = new Set(this.targets.map(upcomingTrackKey))
    if (this.active && !wanted.has(this.active.key)) this.active.controller.abort()
    for (const [key, entry] of this.entries) {
      if (!wanted.has(key)) { this.dispose(entry); this.entries.delete(key) }
      else if (!bufferNext || key !== upcomingTrackKey(this.targets[0])) this.dispose(entry)
    }
    if (!playing) { this.suspend(); return }
    this.buffer()
    this.schedule()
  }

  suspend() {
    this.playing = false
    clearTimeout(this.timer)
    this.timer = undefined
    this.active?.controller.abort()
    for (const entry of this.entries.values()) this.dispose(entry)
  }

  hold() {
    this.playing = false
    clearTimeout(this.timer); this.timer = undefined
    for (const entry of this.entries.values()) this.dispose(entry)
  }
  async waitForActive(music: MusicInfo, scope: string): Promise<UpcomingLink | undefined> {
    const active = this.active
    if (!active) return
    try {
      const link = await active.promise
      if (!active.controller.signal.aborted && this.scope === scope && active.scope === scope && active.key === upcomingTrackKey(music)) return link
    } catch { /* Foreground preparation can recover after the background request ends. */ }
  }

  getLink(music: MusicInfo, scope: string): UpcomingLink | undefined {
    const entry = scope === this.scope ? this.entries.get(upcomingTrackKey(music)) : undefined
    return entry?.link && entry.expires > Date.now() ? { ...entry.link, cached: true } : undefined
  }

  take(music: MusicInfo, scope: string): { audio: HTMLAudioElement; link: UpcomingLink } | undefined {
    const entry = scope === this.scope ? this.entries.get(upcomingTrackKey(music)) : undefined
    if (!entry?.audio || !entry.link || entry.expires <= Date.now()) return
    if (this.options.rejectAudio(music, entry.link, entry.audio.duration)) { this.dispose(entry); this.entries.delete(upcomingTrackKey(music)); return }
    const audio = entry.audio
    entry.release?.()
    entry.release = undefined
    entry.audio = undefined
    this.entries.delete(upcomingTrackKey(music))
    return { audio, link: entry.link }
  }

  private clear() { for (const entry of this.entries.values()) this.dispose(entry); this.entries.clear() }
  private dispose(entry: Entry) {
    entry.release?.(); entry.release = undefined
    if (entry.audio) { entry.audio.pause(); entry.audio.removeAttribute('src'); entry.audio.load(); entry.audio = undefined }
  }
  private buffer() {
    if (!this.playing || !this.bufferNext || !this.targets[0] || (this.cooldown.get(this.source) || 0) > Date.now()) return
    const entry = this.entries.get(upcomingTrackKey(this.targets[0]))
    if (!entry?.link || entry.expires <= Date.now() || entry.audio) return
    const audio = this.options.createAudio(entry.music, entry.link)
    entry.audio = audio
    const invalid = () => {
      if (entry.audio !== audio) return
      this.dispose(entry); entry.link = undefined; entry.retryAt = Date.now() + 30_000
    }
    const metadata = () => { if (this.options.rejectAudio(entry.music, entry.link!, audio.duration)) invalid() }
    audio.addEventListener('error', invalid)
    audio.addEventListener('loadedmetadata', metadata)
    entry.release = () => { audio.removeEventListener('error', invalid); audio.removeEventListener('loadedmetadata', metadata) }
    audio.src = entry.link.url
    audio.load()
  }
  private schedule() {
    if (!this.playing || this.active || this.timer || !this.targets.length) return
    const wait = Math.max(0, this.readyAt - Date.now(), this.nextRequestAt - Date.now(), (this.cooldown.get(this.source) || 0) - Date.now())
    this.timer = setTimeout(() => { this.timer = undefined; void this.pump() }, wait)
  }
  private async pump() {
    if (!this.playing || this.active) return
    const now = Date.now()
    if (now < Math.max(this.readyAt, this.nextRequestAt, this.cooldown.get(this.source) || 0)) { this.schedule(); return }
    const music = this.targets.find((track, index) => {
      const entry = this.entries.get(upcomingTrackKey(track))
      if (!entry) return true
      if (entry.retryAt > now) return false
      if (!entry.link) return true
      return entry.expires <= now + (index === 0 && this.bufferNext ? 8000 : 0) && (entry.revision !== this.revision || (index === 0 && this.bufferNext))
    })
    if (!music) { this.buffer(); return }
    const key = upcomingTrackKey(music), scope = this.scope, revision = this.revision, source = this.source
    const old = this.entries.get(key)
    const controller = new AbortController()
    const promise = Promise.resolve().then(() => this.options.resolve(music, controller.signal, !!old?.link))
    this.active = { key, scope, controller, promise }
    this.nextRequestAt = now + 900
    try {
      const link = await promise
      if (controller.signal.aborted || scope !== this.scope || !this.playing || !this.targets.some(track => upcomingTrackKey(track) === key)) return
      if (old) this.dispose(old)
      this.entries.set(key, { music, link, expires: Date.now() + 45_000, retryAt: 0, revision })
      this.buffer()
    } catch (error) {
      if (!controller.signal.aborted && scope === this.scope && this.targets.some(track => upcomingTrackKey(track) === key)) {
        if (old) this.dispose(old)
        if (isSourceRateLimit(error)) { this.cooldown.set(source, Date.now() + 60_000); for (const entry of this.entries.values()) this.dispose(entry) }
        this.entries.set(key, { music, expires: 0, retryAt: Date.now() + 30_000, revision })
      }
    } finally { this.active = undefined; this.schedule() }
  }
}
