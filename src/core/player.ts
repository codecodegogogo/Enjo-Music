import { reactive, watch } from 'vue'
import { apiSource, userApi } from '@/shims/store-bridge'
import { UpcomingTracks, upcomingTrackKey } from './upcomingTracks'
import { listening } from './listening'
import { explorationInterval, normalizeExplorationBases, normalizeExplorationTags, type ExplorationLevel, type ExplorationBasis, type ExplorationTags } from './exploration'
import { getExplorationCatalogTracks } from './explorationCatalog'
import { explorationSongKey, isExplorationBlocked, loadExplorationFeedback } from './explorationFeedback'
import { isTauriRuntime, tauriApi } from '@/services/tauri'
import type { LyricInfo, MusicInfo, PlayMode } from '@/types/lx'
import { findActiveLyricIndex, parseLyrics, type LyricLine } from './lyric'
import { computeLyricLineProgress } from './desktopLyric'
import type { PlaybackSession } from './playbackSession'
import {
  QualityMissingError,
  durationMismatch,
  rejectMismatchedAudio,
  isLocalMusicMatchEnabled,
  resolveLyric,
  resolveMusicUrl,
  resolvePic,
  searchMusic,
  setLocalMusicMatchEnabled,
  type QualityMissingBehavior,
} from './music'

const EQ_FREQUENCIES = [31, 62, 125, 250, 500, 1000, 2000, 4000, 8000, 16000]

export interface AudioOutputDeviceOption {
  deviceId: string
  label: string
}

export interface PlayerState {
  queue: MusicInfo[]
  queueListId: string
  currentIndex: number
  currentMusic: MusicInfo | null
  picUrl: string
  cachedPicUrl: string
  status: 'idle' | 'loading' | 'playing' | 'paused' | 'error'
  statusText: string
  currentTime: number
  duration: number
  volume: number
  isMute: boolean
  playMode: PlayMode
  explorationMode: boolean
  explorationLevel: ExplorationLevel
  explorationBases: ExplorationBasis[]
  explorationTags: ExplorationTags
  explorationKeyword: string
  explorationStatusText: string
  explorationPending: boolean
  quality: string
  whenQualityMissing: QualityMissingBehavior
  playErrorBehavior: 'pause' | 'skip'
  playErrorRetryDelay: number
  playErrorMaxFailures: number
  crossfadeEnabled: boolean
  crossfadeDuration: number
  audioOutputDevice: string
  whenDeviceRemoved: 'pause' | 'play'
  actualQuality: string
  autoSwitchSource: boolean
  lyricRaw: LyricInfo
  lyricLoading: boolean
  lyricLines: LyricLine[]
  activeLyricIndex: number
  lyricOffsetMs: number
  eqEnabled: boolean
  eqGains: number[]
}

export const playerState = reactive<PlayerState>({
  queue: [],
  queueListId: '',
  currentIndex: -1,
  currentMusic: null,
  picUrl: '',
  cachedPicUrl: '',
  status: 'idle',
  statusText: '',
  currentTime: 0,
  duration: 0,
  volume: 0.8,
  isMute: false,
  playMode: 'listLoop',
  explorationMode: false,
  explorationLevel: 'balanced',
  explorationBases: ['artist'],
  explorationTags: { genre: [], language: [], mood: [], scene: [] },
  explorationKeyword: '',
  explorationStatusText: '',
  explorationPending: false,
  quality: '320k',
  whenQualityMissing: 'lower',
  playErrorBehavior: 'pause',
  playErrorRetryDelay: 5,
  playErrorMaxFailures: 3,
  crossfadeEnabled: false,
  crossfadeDuration: 4,
  audioOutputDevice: '',
  whenDeviceRemoved: 'pause',
  actualQuality: '',
  autoSwitchSource: true,
  lyricRaw: { lyric: '' },
  lyricLoading: false,
  lyricLines: [],
  activeLyricIndex: -1,
  lyricOffsetMs: 0,
  eqEnabled: false,
  eqGains: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
})

const IGNORED_ALBUM_NAMES = new Set(['', '未知专辑', '未知', 'unknown', 'unknown album', 'none'])

function normalizeAlbumName(raw: unknown): string {
  if (typeof raw !== 'string') return ''
  const norm = raw.trim().toLowerCase()
  return IGNORED_ALBUM_NAMES.has(norm) ? '' : norm
}

function normalizeAlbumId(raw: unknown): string {
  if (raw === null || raw === undefined) return ''
  const str = String(raw).trim()
  return str === '0' || str === '' ? '' : str
}

/**
 * Returns true when `next` immediately follows `current` in the queue and belongs
 * to the same album (so seamless album transitions are not overlapped by crossfade).
 */
function isConsecutiveSameAlbum(
  current: MusicInfo,
  next: MusicInfo,
  currentIdx: number,
  nextIdx: number,
): boolean {
  if (nextIdx !== currentIdx + 1) return false
  const currAlbumId = normalizeAlbumId(current.meta?.albumId)
  const nextAlbumId = normalizeAlbumId(next.meta?.albumId)
  if (currAlbumId && nextAlbumId && current.source === next.source) {
    return currAlbumId === nextAlbumId
  }
  const currAlbum = normalizeAlbumName(current.meta?.albumName)
  const nextAlbum = normalizeAlbumName(next.meta?.albumName)
  return Boolean(currAlbum && nextAlbum && currAlbum === nextAlbum)
}

interface PreparedCrossfadeTrack {
  sourceToken: number
  nextIdx: number
  music: MusicInfo
  audio: HTMLAudioElement
  quality: string
  useCors: boolean
  switchedFrom?: { source: string }
}

interface LoadAndPlayOptions {
  resumeAt?: number
  shouldPlay?: boolean
  preserveTrackState?: boolean
  recordPlay?: boolean
  sourceReady?: Promise<void>
}

class AudioPlayerController {
  private restoredTrack: { music: MusicInfo; sourceReady: Promise<void> } | null = null
  private audio: HTMLAudioElement | null = null
  private audioCtx: AudioContext | null = null
  private boundToAudioGraph = false
  private currentAudioCorsSafe = false
  private eqFilters: BiquadFilterNode[] = []
  private analyser: AnalyserNode | null = null
  private loadToken = 0
  private lyricToken = 0
  private failedLoadToken = -1
  private lastSyncTs = 0
  private lastLyricSyncTs = 0
  private lastTimeCommitTs = 0
  private playTickerRafId = 0
  private nextLineTimerId: number | null = null
  private retriedCurrent = false
  private assignedUrl = ''
  private preparationCheckAt = 0
  private preparationApi: unknown
  private preparationApiVersion = 0
  private randomFuture: MusicInfo[] = []
  private randomCurrent = ''
  private upcomingPlanCache?: { queue: MusicInfo[]; current: string; index: number; mode: PlayMode; targets: MusicInfo[] }
  private upcoming = new UpcomingTracks({
    resolve: (music, signal, refresh) => resolveMusicUrl(music, playerState.quality, false, refresh, playerState.whenQualityMissing,
      { playback: true, prefetch: true, signal, active: () => !signal.aborted }),
    createAudio: (music, link) => {
      const audio = new Audio()
      audio.preload = 'metadata'
      audio.volume = 0
      if (music.source === 'local' || link.isLocalFile) audio.crossOrigin = 'anonymous'
      else audio.removeAttribute('crossorigin')
      if (playerState.audioOutputDevice && typeof audio.setSinkId === 'function') void audio.setSinkId(playerState.audioOutputDevice).catch(() => {})
      return audio
    },
    rejectAudio: (music, link, duration) => {
      if (!durationMismatch(music, duration)) return false
      rejectMismatchedAudio(link.url)
      return true
    },
  })
  private retriedLocalNoCors = false
  private consecutiveFailures = 0
  private retryTimerId: number | null = null
  private lastKnownOutputDeviceIds = new Set<string>()
  private deviceListenerBound = false
  private toastFn: ((type: 'success' | 'error' | 'info', msg: string) => void) | null = null
  private clearErrorFn: (() => void) | null = null
  private onAudioOutputDeviceResetFn: (() => void) | null = null
  private onTrackPlayedFn: ((music: MusicInfo) => void) | null = null
  private explorationCandidates: MusicInfo[] = []
  private explorationSearchToken = 0
  private explorationSearching = false
  private explorationOriginalCount = 0

  // Crossfade engine state
  private fadingOutAudio: HTMLAudioElement | null = null
  private fadingOutCtx: AudioContext | null = null
  private crossfadeRafId = 0
  private crossfadeIntervalId: number | null = null
  private crossfadeActive = false
  private crossfadeFadeStartTs = 0
  private crossfadeFadeDurationMs = 0
  private crossfadeInFlight = false
  private crossfadePrepared: PreparedCrossfadeTrack | null = null
  private crossfadePreparingKey = ''
  private crossfadeRandomPick: { sourceToken: number; nextIdx: number; musicId: string } | null = null

  constructor() {
    watch(() => [playerState.status, playerState.statusText, playerState.currentMusic, playerState.currentIndex, playerState.queue,
      playerState.queue.length, ...playerState.queue.slice(Math.max(0, playerState.currentIndex + 1), playerState.currentIndex + 4),
      playerState.playMode, playerState.quality, playerState.whenQualityMissing, playerState.audioOutputDevice,
      playerState.crossfadeEnabled, playerState.explorationMode, playerState.explorationLevel, apiSource.value, userApi.apis], () => {
      this.preparationCheckAt = 0
      this.upcomingPlanCache = undefined
      this.prefetchNext(this.playbackPosition())
    }, { flush: 'post' })
  }

  private preparationScope() {
    if (this.preparationApi !== userApi.apis) { this.preparationApi = userApi.apis; this.preparationApiVersion++ }
    return JSON.stringify([apiSource.value, this.preparationApiVersion, playerState.quality, playerState.whenQualityMissing, playerState.audioOutputDevice])
  }

  private upcomingPlan() {
    const queue = playerState.queue, current = playerState.currentMusic
    if (!current || queue.length < 2 || playerState.playMode === 'singleLoop' || playerState.playMode === 'none') return []
    const currentKey = upcomingTrackKey(current)
    const allowed = (track: MusicInfo) => upcomingTrackKey(track) !== currentKey &&
      (track.meta?._enjoExploration !== true || !isExplorationBlocked(track))
    const cached = this.upcomingPlanCache
    if (cached && cached.queue === queue && cached.current === currentKey && cached.index === playerState.currentIndex &&
        cached.mode === playerState.playMode && cached.targets.every(track => queue.includes(track) && allowed(track))) return cached.targets
    const remember = (targets: MusicInfo[]) => {
      this.upcomingPlanCache = { queue, current: currentKey, index: playerState.currentIndex, mode: playerState.playMode, targets }
      return targets
    }
    if (playerState.playMode === 'random') {
      if (this.randomCurrent !== currentKey) {
        const index = this.randomFuture.findIndex(track => upcomingTrackKey(track) === currentKey)
        this.randomFuture = index < 0 ? [] : this.randomFuture.slice(index + 1)
        this.randomCurrent = currentKey
      }
      this.randomFuture = this.randomFuture.map(track => queue.find(item => upcomingTrackKey(item) === upcomingTrackKey(track)))
        .filter((track): track is MusicInfo => !!track && allowed(track))
      const first = queue[this.pickRandomNextIndex()]
      if (first && allowed(first)) this.randomFuture = [first, ...this.randomFuture.filter(track => upcomingTrackKey(track) !== upcomingTrackKey(first))]
      const used = new Set(this.randomFuture.map(upcomingTrackKey))
      const candidates = queue.filter(track => allowed(track) && !used.has(upcomingTrackKey(track)) && track.meta?._enjoExploration !== true)
      while (this.randomFuture.length < 3 && candidates.length) {
        const [track] = candidates.splice(Math.floor(Math.random() * candidates.length), 1)
        this.randomFuture.push(track)
      }
      return remember(this.randomFuture.slice(0, 3))
    }
    this.randomFuture = []
    this.randomCurrent = ''
    const plan: MusicInfo[] = []
    for (let offset = 1; offset < queue.length && plan.length < 3; offset++) {
      const index = playerState.currentIndex + offset
      if (index >= queue.length && playerState.playMode === 'list') break
      const track = queue[(index + queue.length) % queue.length]
      if (track && allowed(track)) plan.push(track)
    }
    return remember(plan)
  }

  setNotifier(fn: (type: 'success' | 'error' | 'info', msg: string) => void) {
    this.toastFn = fn
  }

  setClearErrorNotifier(fn: () => void) {
    this.clearErrorFn = fn
  }

  setOnAudioOutputDeviceReset(fn: () => void) {
    this.onAudioOutputDeviceResetFn = fn
  }

  setOnTrackPlayed(fn: (music: MusicInfo) => void) {
    this.onTrackPlayedFn = fn
  }

  restorePlaybackSession(session: PlaybackSession, sourceReady: Promise<void>) {
    if (playerState.currentMusic || playerState.queue.length || this.loadToken !== 0) return false
    playerState.queue = session.queue
    playerState.queueListId = session.queueListId || ''
    playerState.currentIndex = session.currentIndex
    const music = session.currentMusic
    if (!music) return true
    playerState.currentMusic = music
    this.restoredTrack = { music: playerState.currentMusic, sourceReady }
    playerState.currentTime = session.position
    playerState.duration = session.duration
    playerState.lyricOffsetMs = session.lyricOffsetMs
    playerState.picUrl = session.picUrl || music.meta.picUrl || ''
    playerState.cachedPicUrl = session.cachedCover || ''
    playerState.status = 'paused'
    this.updateMediaSession(music)
    this.syncStatusToBackend()
    return true
  }

  resumeRestoredTrack() {
    const restored = this.restoredTrack
    if (!restored || restored.music !== playerState.currentMusic || playerState.status === 'loading' ||
        playerState.status === 'playing') return false
    this.consecutiveFailures = 0
    void this.loadAndPlay(restored.music, playerState.status === 'error', false, {
      resumeAt: playerState.currentTime,
      preserveTrackState: true,
      recordPlay: false,
      sourceReady: restored.music.source === 'local' ? undefined : restored.sourceReady,
    })
    return true
  }

  playbackPosition() {
    const time = playerState.status === 'playing' && this.audio && !this.audio.paused
      ? this.audio.currentTime
      : playerState.currentTime
    return Number.isFinite(time) ? Math.max(0, time) : 0
  }

  setPlayErrorSettings(retryDelay: unknown, maxFailures: unknown) {
    const delay = Number(retryDelay)
    const failures = Number(maxFailures)
    playerState.playErrorRetryDelay = Number.isFinite(delay) ? Math.min(3600, Math.max(0, Math.round(delay))) : 5
    playerState.playErrorMaxFailures = Number.isFinite(failures) ? Math.min(99, Math.max(0, Math.round(failures))) : 3
  }

  private clearRetryTimer() {
    if (this.retryTimerId !== null) {
      window.clearTimeout(this.retryTimerId)
      this.retryTimerId = null
    }
  }

  setExplorationMode(enabled: boolean, notify = true) {
    const next = Boolean(enabled)
    if (playerState.explorationMode === next) return
    playerState.explorationMode = next
    this.explorationSearchToken++
    this.explorationOriginalCount = 0
    playerState.explorationStatusText = ''
    playerState.explorationPending = false
    this.clearPreparedCrossfade()
    if (!next) {
      this.explorationCandidates = []
      this.explorationSearching = false
      for (let index = playerState.queue.length - 1; index >= 0; index--) {
        const track = playerState.queue[index]
        const removable = index > playerState.currentIndex || (playerState.playMode === 'random' && index !== playerState.currentIndex && track?.meta?._enjoExplorationPlayed !== true)
        if (removable && track?.meta?._enjoExploration === true) {
          playerState.queue.splice(index, 1)
          if (index < playerState.currentIndex) playerState.currentIndex--
        }
      }
      if (notify) this.toastFn?.('info', '探索模式已关闭')
      return
    }
    if (notify) {
      const levelName = playerState.explorationLevel === 'gentle'
        ? '温和'
        : playerState.explorationLevel === 'adventurous' ? '积极' : '中等'
      this.toastFn?.('info', `探索模式已开启 · ${levelName}`)
    }
    void this.refreshExplorationCandidates()
  }

  configureExploration(level: unknown, basis: unknown, keyword: unknown, tags?: unknown) {
    const nextLevel: ExplorationLevel = level === 'gentle' || level === 'adventurous' ? level : 'balanced'
    const nextBases = normalizeExplorationBases(basis)
    const nextTags = normalizeExplorationTags(tags)
    const nextKeyword = typeof keyword === 'string' ? keyword.trim().slice(0, 80) : ''
    if (playerState.explorationLevel === nextLevel && JSON.stringify(playerState.explorationBases) === JSON.stringify(nextBases) && JSON.stringify(playerState.explorationTags) === JSON.stringify(nextTags) && playerState.explorationKeyword === nextKeyword) return
    const enabled = playerState.explorationMode
    if (enabled) this.setExplorationMode(false, false)
    playerState.explorationLevel = nextLevel
    playerState.explorationBases = nextBases
    playerState.explorationTags = nextTags
    playerState.explorationKeyword = nextKeyword
    if (enabled) this.setExplorationMode(true, false)
  }

  private async refreshExplorationCandidates() {
    if (!playerState.explorationMode || playerState.queue.length < 2 || this.explorationSearching) return
    try { await loadExplorationFeedback() }
    catch { playerState.explorationStatusText = '无法读取探索偏好，请稍后重试'; return }
    if (!playerState.explorationMode || this.explorationSearching) return
    const alreadyMixedAhead = this.hasPendingExplorationTracks()
    if (alreadyMixedAhead) return
    const token = ++this.explorationSearchToken
    this.explorationSearching = true
    playerState.explorationPending = true
    playerState.explorationStatusText = '正在探索歌曲…'
    const queue = playerState.queue
    const orderedSeeds = [
      queue[playerState.currentIndex],
      ...queue.filter((_, index) => index !== playerState.currentIndex),
    ].filter((track): track is MusicInfo => Boolean(track) && !isExplorationBlocked(track))
    const seedBySinger = new Map<string, MusicInfo>()
    for (const track of orderedSeeds) {
      const singer = track.singer.trim()
      if (!singer || /^(未知|unknown|various)/i.test(singer)) continue
      if (!seedBySinger.has(singer)) seedBySinger.set(singer, track)
      if (seedBySinger.size >= 3) break
    }
    const seeds = [...seedBySinger.values()]
    const bases = [...playerState.explorationBases]
    const tags = normalizeExplorationTags(playerState.explorationTags)
    const queries = [...new Set([
      ...(bases.includes('artist') ? seeds.map(seed => seed.singer) : []),
      ...(bases.includes('album') ? [...new Set(orderedSeeds.map(track => String(track.meta?.albumName || '').trim()).filter(name => normalizeAlbumName(name)))].slice(0, 3) : []),
      ...(bases.includes('keyword') ? [playerState.explorationKeyword].filter(Boolean) : []),
    ])]
    const hasCatalogSelection = Object.entries(tags).some(([key, values]) => bases.includes(key as ExplorationBasis) && values.length > 0)
    if (!queries.length && !hasCatalogSelection) {
      if (token === this.explorationSearchToken) this.explorationSearching = false
      playerState.explorationPending = false
      playerState.explorationStatusText = '请选择探索分类或检查歌手信息'
      return
    }

    try {
      // Search across providers. Restricting online tracks to their current
      // provider often returns only songs already present in the source list.
      const requests = queries.map(async (query) =>
        (await searchMusic(query, 'all', 1, 40, 8000)).list,
      )
      if (hasCatalogSelection) requests.push(getExplorationCatalogTracks(bases, tags))
      const settled = await Promise.allSettled(requests)
      if (token !== this.explorationSearchToken || !playerState.explorationMode) return
      const resultLists = settled.flatMap((result) => result.status === 'fulfilled' ? [result.value] : [])
      const queuedIds = new Set(playerState.queue.map((track) => track.id))
      const songKey = (track: MusicInfo) => `${track.name.trim().toLocaleLowerCase()}|${track.singer.trim().toLocaleLowerCase()}`
      const queuedSongs = new Set(playerState.queue.map(songKey))
      const collectCandidates = (tracks: MusicInfo[]) => {
        const seenIds = new Set<string>()
        const seenSongs = new Set<string>()
        return tracks.filter((track) => {
          const key = songKey(track)
          if (!track.id || isExplorationBlocked(track) || queuedIds.has(track.id) || queuedSongs.has(key) || seenIds.has(track.id) || seenSongs.has(key)) return false
          seenIds.add(track.id)
          seenSongs.add(key)
          return true
        })
      }
      let candidates = collectCandidates(resultLists.flat())

      // Singer-only search can rank the current playlist first. Try a more
      // specific current-track query before reporting that no songs matched.
      if (candidates.length === 0 && seeds[0] && bases.includes('artist')) {
        try {
          const query = `${seeds[0].singer} ${seeds[0].name}`.trim()
          const fallback = await searchMusic(query, 'all', 1, 30, 8000)
          if (token !== this.explorationSearchToken || !playerState.explorationMode) return
          candidates = collectCandidates(fallback.list)
        } catch {
          // If the primary requests also failed, report that below.
        }
      }
      if (candidates.length === 0) {
        const allRequestsFailed = settled.every((result) => result.status === 'rejected')
        playerState.explorationStatusText = allRequestsFailed
          ? '探索搜索失败，请检查网络或音源'
          : '暂未找到新的探索歌曲'
        this.toastFn?.('info', allRequestsFailed ? '探索搜索失败，请检查网络或音源' : '本次探索到 0 首新歌')
        this.explorationCandidates = []
        return
      }
      for (let index = candidates.length - 1; index > 0; index--) {
        const swapIndex = Math.floor(Math.random() * (index + 1))
        ;[candidates[index], candidates[swapIndex]] = [candidates[swapIndex], candidates[index]]
      }
      this.explorationCandidates = candidates
      const foundCount = candidates.length
      const mixedCount = this.mixExplorationTracks()
      if (mixedCount > 0) {
        playerState.explorationStatusText = '探索到 ' + foundCount + ' 首，已混入 ' + mixedCount + ' 首'
        this.toastFn?.('info', `本次探索到 ${foundCount} 首，已混入 ${mixedCount} 首`)
      } else {
        playerState.explorationStatusText = `探索到 ${foundCount} 首，等待队列补入`
        this.toastFn?.('info', `本次探索到 ${foundCount} 首，暂未混入队列`)
      }
    } finally {
      if (token === this.explorationSearchToken) {
        this.explorationSearching = false
        playerState.explorationPending = false
      }
    }
  }

  private mixExplorationTracks(): number {
    this.explorationCandidates = this.explorationCandidates.filter(track => !isExplorationBlocked(track))
    if (!playerState.explorationMode || this.explorationCandidates.length === 0) return 0
    const currentIndex = playerState.currentIndex
    const remainingCount = Math.max(0, playerState.queue.length - currentIndex - 1)
    const interval = explorationInterval(playerState.explorationLevel)
    const mixCount = Math.min(this.explorationCandidates.length, 8, Math.max(1, Math.floor((remainingCount + 1) / interval)))
    if (mixCount <= 0) return 0
    let insertAt = Math.max(0, currentIndex + 1)
    this.clearPreparedCrossfade()
    let inserted = 0
    for (let mixed = 0; mixed < mixCount; mixed++) {
      const gap = mixed === 0 ? interval - 1 : interval
      insertAt = Math.min(playerState.queue.length, insertAt + gap)
      const candidate = this.explorationCandidates.shift()
      if (!candidate) break
      playerState.queue.splice(insertAt, 0, {
        ...candidate,
        meta: { ...candidate.meta, _enjoExploration: true },
      })
      insertAt++
      inserted++
    }
    return inserted
  }

  private hasPendingExplorationTracks(): boolean {
    return playerState.queue.some((track, index) => track.meta?._enjoExploration === true &&
      (playerState.playMode === 'random' ? track.meta?._enjoExplorationPlayed !== true && index !== playerState.currentIndex : index > playerState.currentIndex))
  }

  private pickRandomNextIndex(): number {
    const current = playerState.queue[playerState.currentIndex]
    const originalCount = current?.meta?._enjoExploration === true ? 0 : this.explorationOriginalCount + 1
    const explorationIndex = playerState.queue.findIndex((track, index) => index !== playerState.currentIndex && track.meta?._enjoExploration === true && track.meta?._enjoExplorationPlayed !== true)
    if (playerState.explorationMode && originalCount >= explorationInterval(playerState.explorationLevel) && explorationIndex >= 0) return explorationIndex
    const reserved = this.randomFuture[0]
    const reservedIndex = reserved ? playerState.queue.findIndex((track, index) => index !== playerState.currentIndex && upcomingTrackKey(track) === upcomingTrackKey(reserved)) : -1
    if (reservedIndex >= 0) return reservedIndex
    const indices = playerState.queue.map((_, index) => index).filter(index => index !== playerState.currentIndex && (!playerState.explorationMode || playerState.queue[index].meta?._enjoExploration !== true))
    return indices.length ? indices[Math.floor(Math.random() * indices.length)] : (playerState.currentIndex + 1) % playerState.queue.length
  }

  private recordExplorationTransition() {
    if (!playerState.explorationMode) return
    const current = playerState.queue[playerState.currentIndex]
    if (current?.meta?._enjoExploration === true) {
      current.meta._enjoExplorationPlayed = true
      this.explorationOriginalCount = 0
    } else this.explorationOriginalCount++
  }

  async excludeExplorationSong(music: Pick<MusicInfo, 'name' | 'singer'>) {
    const key = explorationSongKey(music)
    this.explorationCandidates = this.explorationCandidates.filter(track => explorationSongKey(track) !== key)
    this.clearPreparedCrossfade()
    const current = playerState.currentMusic
    const skipCurrent = playerState.explorationMode && current && explorationSongKey(current) === key
    // Purge injected exploration tracks only; the user's own playlist remains intact.
    for (let index = playerState.queue.length - 1; index >= 0; index--) {
      const track = playerState.queue[index]
      if (track.meta?._enjoExploration !== true || explorationSongKey(track) !== key) continue
      playerState.queue.splice(index, 1)
      if (index <= playerState.currentIndex) playerState.currentIndex--
    }
    if (!skipCurrent) return
    const available = playerState.queue.map((track, index) => ({ track, index }))
      .filter(({ track }) => explorationSongKey(track) !== key)
    const next = playerState.playMode === 'random'
      ? available[Math.floor(Math.random() * available.length)]
      : available.find(({ index }) => index > playerState.currentIndex) || available[0]
    if (next) {
      playerState.currentIndex = next.index
      await this.loadAndPlay(next.track, false)
      if (!this.hasPendingExplorationTracks()) void this.refreshExplorationCandidates()
    } else {
      this.loadToken++
      this.restoredTrack = null
      this.clearRetryTimer()
      this.cancelAllCrossfade(false)
      this.pause()
      playerState.status = 'paused'
      if (!playerState.queue.length) playerState.queueListId = ''
      this.syncStatusToBackend()
    }
  }

  async listAudioOutputDevices(): Promise<AudioOutputDeviceOption[]> {
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.enumerateDevices) {
      return []
    }
    try {
      const devices = await navigator.mediaDevices.enumerateDevices()
      const outputs = devices
        .filter((d) => d.kind === 'audiooutput')
        .map((d, idx) => ({
          deviceId: d.deviceId,
          label:
            d.label ||
            (d.deviceId === 'default'
              ? '系统默认输出设备'
              : d.deviceId === 'communications'
                ? '默认通信设备'
                : `音频输出设备 ${idx + 1}`),
        }))
      this.lastKnownOutputDeviceIds = new Set(outputs.map((d) => d.deviceId))
      return outputs
    } catch {
      return []
    }
  }

  async setAudioOutputDevice(deviceId: string): Promise<boolean> {
    const targetId = deviceId || ''
    if (targetId) {
      const audio = this.ensureAudio()
      if (typeof (audio as any).setSinkId !== 'function') {
        console.warn('[AudioPlayer] HTMLAudioElement.setSinkId is not supported')
        return false
      }
      try {
        await (audio as any).setSinkId(targetId)
      } catch (err) {
        console.warn('[AudioPlayer] HTMLAudioElement.setSinkId failed:', err)
        return false
      }
    } else if (this.audio && typeof (this.audio as any).setSinkId === 'function') {
      try {
        await (this.audio as any).setSinkId('')
      } catch (err) {
        console.warn('[AudioPlayer] HTMLAudioElement.setSinkId reset failed:', err)
        return false
      }
    }

    if (this.audioCtx && typeof (this.audioCtx as any).setSinkId === 'function') {
      try {
        await (this.audioCtx as any).setSinkId(targetId)
      } catch (err) {
        console.warn('[AudioPlayer] AudioContext.setSinkId failed:', err)
        if (targetId) return false
      }
    }

    if (this.fadingOutAudio && typeof (this.fadingOutAudio as any).setSinkId === 'function') {
      void (this.fadingOutAudio as any).setSinkId(targetId).catch(() => {})
    }
    if (
      this.crossfadePrepared?.audio &&
      typeof (this.crossfadePrepared.audio as any).setSinkId === 'function'
    ) {
      void (this.crossfadePrepared.audio as any).setSinkId(targetId).catch(() => {})
    }

    playerState.audioOutputDevice = targetId
    return true
  }

  ensureDeviceChangeListener() {
    if (
      this.deviceListenerBound ||
      typeof navigator === 'undefined' ||
      !navigator.mediaDevices?.addEventListener
    ) {
      return
    }
    this.deviceListenerBound = true
    void this.listAudioOutputDevices()

    navigator.mediaDevices.addEventListener('devicechange', async () => {
      try {
        const prevIds = new Set(this.lastKnownOutputDeviceIds)
        const currentDevices = await this.listAudioOutputDevices()
        const currentIds = new Set(currentDevices.map((d) => d.deviceId))

        // Detect if the active output device (or any device when following system default) disappeared
        const activeId = playerState.audioOutputDevice
        const isFollowingDefault = !activeId || activeId === 'default'
        const activeRemoved = Boolean(!isFollowingDefault && !currentIds.has(activeId))
        let anyRemoved = false
        if (isFollowingDefault) {
          for (const id of prevIds) {
            if (id && id !== 'default' && id !== 'communications' && !currentIds.has(id)) {
              anyRemoved = true
              break
            }
          }
        }

        if (activeRemoved) {
          await this.setAudioOutputDevice('')
          this.onAudioOutputDeviceResetFn?.()
        }

        if ((activeRemoved || anyRemoved) && playerState.whenDeviceRemoved === 'pause') {
          if (playerState.status === 'playing') {
            this.pause()
            this.toastFn?.('info', '检测到音频输出设备已断开，已自动暂停播放')
          }
        }
      } catch {
        // ignore device enumeration errors
      }
    })
  }

  private clearNextLyricBoundary() {
    if (this.nextLineTimerId !== null) {
      window.clearTimeout(this.nextLineTimerId)
      this.nextLineTimerId = null
    }
  }

  private getEffectiveLyricSec(rawSec?: number): number {
    const baseSec =
      rawSec !== undefined
        ? rawSec
        : this.audio
          ? this.audio.currentTime || 0
          : playerState.currentTime || 0
    return Math.max(0, baseSec + playerState.lyricOffsetMs / 1000)
  }

  private scheduleNextLyricBoundary() {
    this.clearNextLyricBoundary()
    if (!this.audio || this.audio.paused || playerState.status !== 'playing') return
    const lines = playerState.lyricLines
    if (lines.length === 0) return
    const nextIdx = playerState.activeLyricIndex + 1
    if (nextIdx < 0 || nextIdx >= lines.length) return
    const nowMs = this.getEffectiveLyricSec() * 1000
    const rate = this.audio.playbackRate || 1
    const delayMs = (lines[nextIdx].time - 80 - nowMs) / rate
    if (delayMs > 0 && delayMs < 60_000) {
      this.nextLineTimerId = window.setTimeout(() => {
        this.nextLineTimerId = null
        this.syncPlaybackClock(true)
      }, Math.max(16, Math.round(delayMs + 8)))
    }
  }

  private stopPlayTicker() {
    if (this.playTickerRafId) {
      cancelAnimationFrame(this.playTickerRafId)
      this.playTickerRafId = 0
    }
    this.clearNextLyricBoundary()
  }

  private startPlayTicker() {
    this.stopPlayTicker()
    if (!this.audio || this.audio.paused) return
    this.scheduleNextLyricBoundary()

    const tick = () => {
      if (!this.audio || this.audio.paused || playerState.status !== 'playing') {
        this.playTickerRafId = 0
        return
      }
      this.syncPlaybackClock(false)
      this.playTickerRafId = requestAnimationFrame(tick)
    }

    this.playTickerRafId = requestAnimationFrame(tick)
  }

  private syncPlaybackClock(forceCheck: boolean) {
    const audio = this.audio
    if (!audio) return
    const currentSec = audio.currentTime || 0
    const now = performance.now()

    const idx = findActiveLyricIndex(playerState.lyricLines, this.getEffectiveLyricSec(currentSec))
    const lineChanged = idx !== playerState.activeLyricIndex
    if (lineChanged) {
      playerState.activeLyricIndex = idx
    }

    if (forceCheck || lineChanged || now - this.lastTimeCommitTs >= 60) {
      this.lastTimeCommitTs = now
      playerState.currentTime = currentSec
    }

    if (lineChanged) {
      this.lastSyncTs = now
      this.lastLyricSyncTs = now
      this.syncDesktopLyric()
      this.scheduleNextLyricBoundary()
      this.syncOpenApiStatus()
    } else if (now - this.lastLyricSyncTs >= 1500) {
      // Periodic lightweight drift correction (desktop lyric interpolates locally at 60fps)
      this.lastLyricSyncTs = now
      this.syncDesktopLyric()
      if (now - this.lastSyncTs >= 1500) {
        this.lastSyncTs = now
        this.syncOpenApiStatus()
      }
    }

    this.prefetchNext(currentSec)
    if (playerState.crossfadeEnabled) this.checkCrossfade(currentSec)
  }

  private prefetchNext(currentSec: number) {
    if (playerState.crossfadeEnabled && this.crossfadePreparingKey) return
    if (Date.now() - this.preparationCheckAt < 400) return
    this.preparationCheckAt = Date.now()
    const remaining = playerState.duration - currentSec
    this.upcoming.update(this.upcomingPlan(), this.preparationScope(), apiSource.value,
      playerState.currentMusic ? upcomingTrackKey(playerState.currentMusic) : '', playerState.status === 'playing' && playerState.statusText !== '缓冲中...',
      !playerState.crossfadeEnabled && remaining > 0.5 && remaining <= 18)
  }

  // ==================== Crossfade Engine ====================

  private getBaseVolume(): number {
    return playerState.isMute ? 0 : Math.max(0, Math.min(1, playerState.volume))
  }

  private disposeAudioInstance(audio: HTMLAudioElement | null, ctx?: AudioContext | null) {
    if (audio) {
      try {
        audio.pause()
        audio.removeAttribute('src')
        audio.load()
      } catch {
        // ignore cleanup error
      }
    }
    if (ctx) {
      void ctx.close().catch(() => {})
    }
  }

  private stepCrossfadeVolumes() {
    if (!this.crossfadeActive) return
    const now = performance.now()
    const elapsed = Math.max(0, now - this.crossfadeFadeStartTs)
    const t =
      this.crossfadeFadeDurationMs > 0
        ? Math.min(1, elapsed / this.crossfadeFadeDurationMs)
        : 1
    const baseVol = this.getBaseVolume()

    // Equal-power crossfade curve prevents the -3dB mid-point loudness dip
    const outGain = Math.cos(t * Math.PI * 0.5)
    const inGain = Math.sin(t * Math.PI * 0.5)

    if (this.fadingOutAudio) {
      this.fadingOutAudio.volume = Math.max(0, Math.min(1, baseVol * outGain))
    }
    if (this.audio) {
      this.audio.volume = Math.max(0, Math.min(1, baseVol * inGain))
    }

    if (t >= 1 || !this.fadingOutAudio || this.fadingOutAudio.ended) {
      this.stopActiveCrossfade(true)
    }
  }

  private startCrossfadeCurve(
    oldAudio: HTMLAudioElement,
    oldCtx: AudioContext | null,
    durationSec: number,
  ) {
    this.stopActiveCrossfade(false)
    this.fadingOutAudio = oldAudio
    this.fadingOutCtx = oldCtx
    this.crossfadeActive = true
    this.crossfadeFadeStartTs = performance.now()
    this.crossfadeFadeDurationMs = Math.max(300, Math.round(durationSec * 1000))

    const tick = () => {
      if (!this.crossfadeActive) {
        this.crossfadeRafId = 0
        return
      }
      this.stepCrossfadeVolumes()
      if (this.crossfadeActive) {
        this.crossfadeRafId = requestAnimationFrame(tick)
      }
    }

    this.stepCrossfadeVolumes()
    if (this.crossfadeActive) {
      this.crossfadeRafId = requestAnimationFrame(tick)
      // Lightweight timer fallback keeps fade progressing when minimized to system tray
      this.crossfadeIntervalId = window.setInterval(() => {
        this.stepCrossfadeVolumes()
      }, 80)
    }
  }

  private stopActiveCrossfade(restoreCurrentVolume = true) {
    if (this.crossfadeRafId) {
      cancelAnimationFrame(this.crossfadeRafId)
      this.crossfadeRafId = 0
    }
    if (this.crossfadeIntervalId !== null) {
      window.clearInterval(this.crossfadeIntervalId)
      this.crossfadeIntervalId = null
    }
    this.crossfadeActive = false
    if (this.fadingOutAudio || this.fadingOutCtx) {
      const oldAudio = this.fadingOutAudio
      const oldCtx = this.fadingOutCtx
      this.fadingOutAudio = null
      this.fadingOutCtx = null
      this.disposeAudioInstance(oldAudio, oldCtx)
    }
    if (restoreCurrentVolume && this.audio) {
      this.audio.volume = this.getBaseVolume()
    }
  }

  private clearPreparedCrossfade() {
    if (this.crossfadePrepared) {
      const staleAudio = this.crossfadePrepared.audio
      this.crossfadePrepared = null
      this.disposeAudioInstance(staleAudio)
    }
    this.crossfadePreparingKey = ''
    this.crossfadeRandomPick = null
  }

  private cancelAllCrossfade(restoreCurrentVolume = true) {
    this.crossfadeInFlight = false
    this.stopActiveCrossfade(restoreCurrentVolume)
    this.clearPreparedCrossfade()
  }

  private resolveCrossfadeTarget(): { nextIdx: number; music: MusicInfo } | null {
    const len = playerState.queue.length
    const current = playerState.currentMusic
    if (!current || len <= 1) return null
    if (playerState.playMode === 'singleLoop' || playerState.playMode === 'none') return null

    let nextIdx: number
    if (playerState.playMode === 'random') {
      const cached = this.crossfadeRandomPick
      if (
        cached &&
        cached.sourceToken === this.loadToken &&
        cached.nextIdx >= 0 &&
        cached.nextIdx < len &&
        cached.nextIdx !== playerState.currentIndex &&
        playerState.queue[cached.nextIdx]?.id === cached.musicId
      ) {
        nextIdx = cached.nextIdx
      } else {
        nextIdx = this.pickRandomNextIndex()
        this.crossfadeRandomPick = {
          sourceToken: this.loadToken,
          nextIdx,
          musicId: playerState.queue[nextIdx].id,
        }
      }
    } else if (playerState.currentIndex + 1 < len) {
      nextIdx = playerState.currentIndex + 1
    } else if (playerState.playMode === 'list') {
      return null
    } else {
      nextIdx = 0
    }

    const nextMusic = playerState.queue[nextIdx]
    if (!nextMusic) return null
    // Do not overlap consecutive tracks from the same album
    if (isConsecutiveSameAlbum(current, nextMusic, playerState.currentIndex, nextIdx)) {
      return null
    }
    return { nextIdx, music: nextMusic }
  }

  private async prepareCrossfadeTrack(sourceToken: number, nextIdx: number, music: MusicInfo) {
    const key = `${sourceToken}:${nextIdx}:${music.id}`
    if (this.crossfadePreparingKey === key) return
    if (
      this.crossfadePrepared &&
      this.crossfadePrepared.sourceToken === sourceToken &&
      this.crossfadePrepared.nextIdx === nextIdx &&
      this.crossfadePrepared.music.id === music.id
    ) {
      return
    }
    this.clearPreparedCrossfade()
    this.crossfadePreparingKey = key

    try {
      const scope = this.preparationScope()
      const cached = this.upcoming.getLink(music, scope)
      this.upcoming.hold()
      const resolved = cached || await this.upcoming.waitForActive(music, scope) || await resolveMusicUrl(
        music,
        playerState.quality,
        playerState.autoSwitchSource,
        false,
        playerState.whenQualityMissing,
        { playback: true, active: () => this.loadToken === sourceToken && this.crossfadePreparingKey === key },
      )
      if (
        this.loadToken !== sourceToken ||
        !playerState.crossfadeEnabled ||
        this.crossfadePreparingKey !== key
      ) {
        return
      }
      const nextAudio = new Audio()
      nextAudio.preload = 'auto'
      const useCors = music.source === 'local' || Boolean(resolved.isLocalFile)
      if (useCors) {
        nextAudio.crossOrigin = 'anonymous'
      } else {
        nextAudio.removeAttribute('crossorigin')
      }
      nextAudio.volume = 0
      if (playerState.audioOutputDevice && typeof (nextAudio as any).setSinkId === 'function') {
        void (nextAudio as any).setSinkId(playerState.audioOutputDevice).catch(() => {})
      }
      nextAudio.src = resolved.url
      nextAudio.load()

      this.crossfadePrepared = {
        sourceToken,
        nextIdx,
        music,
        audio: nextAudio,
        quality: resolved.quality,
        useCors,
        switchedFrom: resolved.switchedFrom,
      }
    } catch {
      // Keep the key so the animation loop doesn't retry a failed request every frame.
    }
  }

  private checkCrossfade(currentSec: number) {
    if (
      !playerState.crossfadeEnabled ||
      this.crossfadeInFlight ||
      playerState.status !== 'playing' ||
      !this.audio ||
      this.audio.paused
    ) {
      return
    }

    const fadeSec = Math.max(1, Math.min(12, Math.round(playerState.crossfadeDuration || 4)))
    const duration = this.audio.duration
    if (!Number.isFinite(duration) || duration <= fadeSec + 4) return

    const remaining = duration - currentSec
    if (remaining <= 0.35) return

    const prefetchLead = fadeSec + 3.5
    if (remaining > prefetchLead) return

    const target = this.resolveCrossfadeTarget()
    if (!target) {
      if (this.crossfadePrepared) this.clearPreparedCrossfade()
      return
    }

    const prepared = this.crossfadePrepared
    const isPreparedMatch = Boolean(
      prepared &&
        prepared.sourceToken === this.loadToken &&
        prepared.nextIdx === target.nextIdx &&
        prepared.music.id === target.music.id,
    )

    if (!isPreparedMatch) {
      void this.prepareCrossfadeTrack(this.loadToken, target.nextIdx, target.music)
      return
    }

    if (remaining <= fadeSec && prepared) {
      void this.executeCrossfade(prepared, Math.min(fadeSec, remaining))
    }
  }

  private async executeCrossfade(prepared: PreparedCrossfadeTrack, fadeSec: number) {
    if (this.crossfadeInFlight || this.loadToken !== prepared.sourceToken) return
    const oldAudio = this.audio
    if (!oldAudio || oldAudio.paused) return

    this.crossfadeInFlight = true
    // Take ownership of the prepared audio so clearing won't dispose it
    this.crossfadePrepared = null
    // Retain the preparation key until promotion to avoid a retry loop on media failure.
    const oldCtx = this.boundToAudioGraph ? this.audioCtx : null
    const nextAudio = prepared.audio
    const music = prepared.music

    try {
      nextAudio.volume = 0
      await nextAudio.play()
    } catch {
      // If overlapping play fails, dispose nextAudio and let current track finish naturally
      this.disposeAudioInstance(nextAudio)
      this.crossfadeInFlight = false
      return
    }

    // Abort if user manually switched tracks or paused while play() was resolving
    const mismatch = durationMismatch(music, nextAudio.duration)
    if (mismatch) rejectMismatchedAudio(nextAudio.src)
    if (this.loadToken !== prepared.sourceToken || this.audio !== oldAudio || oldAudio.paused ||
        playerState.queue[prepared.nextIdx]?.id !== music.id || mismatch) {
      this.disposeAudioInstance(nextAudio)
      this.crossfadeInFlight = false
      return
    }

    // Detach old Web Audio references without closing oldCtx yet (it closes when fade finishes)
    if (oldCtx) {
      this.audioCtx = null
      this.eqFilters = []
      this.analyser = null
      this.boundToAudioGraph = false
    }

    // Promote nextAudio to primary track and hand oldAudio off to the equal-power fade-out loop
    this.crossfadePreparingKey = ''
    this.crossfadeRandomPick = null
    const token = ++this.loadToken
    this.retriedCurrent = false
    this.retriedLocalNoCors = false
    this.consecutiveFailures = 0
    this.currentAudioCorsSafe = prepared.useCors
    this.bindAudioListeners(nextAudio)
    listening.finish(oldAudio)
    listening.start(music, nextAudio)
    this.audio = nextAudio
    this.assignedUrl = nextAudio.src

    this.recordExplorationTransition()
    playerState.currentIndex = prepared.nextIdx
    playerState.currentMusic = music
    playerState.actualQuality = prepared.quality
    playerState.status = 'playing'
    playerState.statusText = ''
    playerState.currentTime = nextAudio.currentTime || 0
    playerState.duration = Number.isFinite(nextAudio.duration) ? nextAudio.duration : 0
    playerState.activeLyricIndex = -1
    playerState.lyricOffsetMs = 0
    playerState.lyricRaw = { lyric: '' }
    playerState.lyricLines = []
    playerState.picUrl = music.meta?.picUrl || ''

    if (prepared.switchedFrom) {
      this.toastFn?.('info', `已自动换源至 ${prepared.switchedFrom.source.toUpperCase()} 播放`)
    }

    this.clearErrorFn?.()
    this.startCrossfadeCurve(oldAudio, oldCtx, fadeSec)
    this.crossfadeInFlight = false

    if (playerState.eqEnabled && prepared.useCors) {
      this.ensureAudioGraph()
    }
    this.updateMediaSession(music)
    this.syncStatusToBackend()
    this.startPlayTicker()
    if (playerState.explorationMode && !this.hasPendingExplorationTracks()) void this.refreshExplorationCandidates()

    this.onTrackPlayedFn?.({
      ...music,
      meta: {
        ...(music.meta || {}),
        picUrl: music.source === 'local' ? music.meta?.picUrl : playerState.picUrl || music.meta?.picUrl,
      },
    })

    // Resolve cover and lyrics for the incoming track in parallel
    void resolvePic(music).then((pic) => {
      if (token === this.loadToken && pic) {
        playerState.picUrl = pic
        this.updateMediaSession(music)
        this.syncStatusToBackend()
      }
    })
    void this.loadLyrics(music)
  }

  private resetAudioElement() {
    this.cancelAllCrossfade(false)
    this.stopPlayTicker()
    if (this.audio) {
      this.disposeAudioInstance(this.audio)
      this.audio = null
    }
    if (this.audioCtx) {
      void this.audioCtx.close().catch(() => {})
      this.audioCtx = null
    }
    this.eqFilters = []
    this.analyser = null
    this.boundToAudioGraph = false
    this.currentAudioCorsSafe = false
  }

  private handlePlaybackFailure(msg: string, token?: number, forceSkip = false) {
    const effectiveToken = token ?? this.loadToken
    if (this.failedLoadToken === effectiveToken) return
    this.failedLoadToken = effectiveToken

    playerState.status = 'error'
    playerState.statusText = msg
    this.syncStatusToBackend()

    const shouldSkip =
      (forceSkip || playerState.playErrorBehavior === 'skip') &&
      playerState.queue.length > 1 &&
      (playerState.playErrorMaxFailures === 0 || this.consecutiveFailures < playerState.playErrorMaxFailures)

    if (shouldSkip) {
      this.consecutiveFailures += 1
      this.toastFn?.('info', `${msg}，正在自动跳过至下一首...`)
      window.setTimeout(() => {
        if (playerState.status === 'error' && this.loadToken === effectiveToken) {
          void this.next(true)
        }
      }, 650)
      return
    }

    if (!forceSkip && playerState.playErrorBehavior === 'pause' && playerState.currentMusic && playerState.playErrorRetryDelay > 0) {
      const retrySeconds = playerState.playErrorRetryDelay
      this.toastFn?.('info', `${msg}，${retrySeconds} 秒后重试当前歌曲`)
      this.clearRetryTimer()
      this.retryTimerId = window.setTimeout(() => {
        this.retryTimerId = null
        if (playerState.status === 'error' && this.loadToken === effectiveToken && playerState.currentMusic) {
          void this.loadAndPlay(playerState.currentMusic, true, false,
            this.restoredTrack ? this.getCurrentTrackReloadOptions() : undefined)
        }
      }, retrySeconds * 1000)
      return
    }

    this.toastFn?.('error', msg)
  }

  private bindAudioListeners(audio: HTMLAudioElement) {
    audio.addEventListener('loadedmetadata', () => {
      if (this.audio !== audio) return
      const music = playerState.currentMusic
      if (music && durationMismatch(music, audio.duration)) {
        rejectMismatchedAudio(this.assignedUrl)
        audio.pause()
        if (!this.retriedCurrent) {
          this.retriedCurrent = true
          void this.loadAndPlay(music, true, false, this.restoredTrack
            ? this.getCurrentTrackReloadOptions()
            : { shouldPlay: playerState.status !== 'paused' })
        } else {
          this.loadToken++
          this.resetAudioElement()
          this.handlePlaybackFailure('音频时长与所选歌曲不符，已停止播放', this.loadToken)
        }
        return
      }
      playerState.duration = Number.isFinite(audio.duration) ? audio.duration : 0
    })

    audio.addEventListener('timeupdate', () => {
      if (this.audio !== audio || audio.paused || playerState.status !== 'playing') return
      listening.sample(audio)
      // Fallback clock sync when main window is minimized / backgrounded
      this.syncPlaybackClock(true)
    })

    audio.addEventListener('seeking', () => {
      if (this.audio === audio) listening.pause()
    })
    audio.addEventListener('seeked', () => {
      if (this.audio === audio && !audio.paused && playerState.currentMusic) listening.start(playerState.currentMusic, audio)
    })
    audio.addEventListener('playing', () => {
      if (this.audio !== audio) return
      this.restoredTrack = null
      if (playerState.currentMusic) listening.start(playerState.currentMusic, audio)
      playerState.status = 'playing'
      playerState.statusText = ''
      playerState.currentTime = audio.currentTime || 0
      playerState.activeLyricIndex = findActiveLyricIndex(
        playerState.lyricLines,
        this.getEffectiveLyricSec(playerState.currentTime),
      )
      this.consecutiveFailures = 0
      this.clearErrorFn?.()
      if (this.audioCtx && this.audioCtx.state === 'suspended') {
        void this.audioCtx.resume().catch(() => {})
      }
      this.lastSyncTs = performance.now()
      this.lastLyricSyncTs = this.lastSyncTs
      this.syncStatusToBackend()
      this.startPlayTicker()
    })

    audio.addEventListener('pause', () => {
      if (this.audio !== audio) return
      listening.pause(audio)
      this.stopPlayTicker()
      if (playerState.status === 'playing') {
        playerState.status = 'paused'
        playerState.currentTime = audio.currentTime || 0
        this.syncStatusToBackend()
      }
    })

    audio.addEventListener('waiting', () => {
      if (this.audio !== audio) return
      this.upcoming.suspend()
      listening.pause(audio)
      this.stopPlayTicker()
      if (playerState.currentMusic) {
        playerState.statusText = '缓冲中...'
      }
    })

    audio.addEventListener('ended', () => {
      if (this.audio !== audio) return
      listening.finish(audio)
      this.stopPlayTicker()
      if (playerState.playMode === 'singleLoop') {
        audio.currentTime = 0
        void audio.play()
        return
      }
      if (playerState.playMode === 'none') {
        playerState.status = 'paused'
        this.syncStatusToBackend()
        return
      }
      void this.next(true)
    })

    audio.addEventListener('error', () => {
      if (this.audio !== audio) return
      listening.pause(audio)
      this.stopPlayTicker()
      if (!playerState.currentMusic) return
      const errCode = audio.error?.code
      console.warn('[AudioPlayer] media error:', errCode)
      if (!this.retriedCurrent && playerState.currentMusic.source !== 'local') {
        this.retriedCurrent = true
        void this.loadAndPlay(playerState.currentMusic, true, false, this.getCurrentTrackReloadOptions())
        return
      }
      if (
        playerState.currentMusic.source === 'local' &&
        this.currentAudioCorsSafe &&
        !this.retriedLocalNoCors
      ) {
        this.retriedLocalNoCors = true
        void this.loadAndPlay(playerState.currentMusic, false, true,
          this.restoredTrack ? this.getCurrentTrackReloadOptions() : undefined)
        return
      }
      const msg =
        playerState.currentMusic.source === 'local'
          ? `本地音频无法播放（${playerState.currentMusic.name}），请检查文件是否存在或格式是否受支持`
          : `音频加载失败（${playerState.currentMusic.name}），当前音源链接已失效或不可访问`
      this.handlePlaybackFailure(msg, this.loadToken, false)
    })
  }

  private ensureAudio(): HTMLAudioElement {
    if (this.audio) return this.audio
    const audio = new Audio()
    audio.preload = 'auto'
    // Do NOT set crossOrigin='anonymous' because Chinese music CDNs (kuwo/qq/wy/migu)
    // do not return Access-Control-Allow-Origin headers and WebView2 would reject playback.
    audio.removeAttribute('crossorigin')
    audio.volume = this.getBaseVolume()

    if (playerState.audioOutputDevice && typeof (audio as any).setSinkId === 'function') {
      void (audio as any).setSinkId(playerState.audioOutputDevice).catch(() => {})
    }

    this.bindAudioListeners(audio)

    this.audio = audio
    return audio
  }

  /**
   * Lazily wire Web Audio API only when EQ or Visualizer is actively needed
   * AND only when the current <audio> element was loaded with CORS ('anonymous').
   * Binding createMediaElementSource() to a non-CORS (opaque) cross-origin stream
   * — including Tauri's asset:// protocol when crossorigin is unset — forces
   * Chromium/WebView2 to output digital silence.
   */
  ensureAudioGraph(): AnalyserNode | null {
    if (
      !playerState.currentMusic ||
      playerState.currentMusic.source !== 'local' ||
      !this.currentAudioCorsSafe ||
      !this.audio ||
      this.audio.crossOrigin !== 'anonymous'
    ) {
      return null
    }
    const audio = this.audio
    if (!this.audioCtx) {
      try {
        const ctx = new AudioContext()
        if (playerState.audioOutputDevice && typeof (ctx as any).setSinkId === 'function') {
          void (ctx as any).setSinkId(playerState.audioOutputDevice).catch(() => {})
        }
        const src = ctx.createMediaElementSource(audio)
        const analyser = ctx.createAnalyser()
        analyser.fftSize = 1024
        analyser.smoothingTimeConstant = 0.55

        let prev: AudioNode = src
        const filters: BiquadFilterNode[] = []
        for (let i = 0; i < EQ_FREQUENCIES.length; i++) {
          const filter = ctx.createBiquadFilter()
          filter.type = i === 0 ? 'lowshelf' : i === EQ_FREQUENCIES.length - 1 ? 'highshelf' : 'peaking'
          filter.frequency.value = EQ_FREQUENCIES[i]
          filter.Q.value = 1.1
          filter.gain.value = playerState.eqEnabled ? playerState.eqGains[i] || 0 : 0
          prev.connect(filter)
          prev = filter
          filters.push(filter)
        }

        prev.connect(analyser)
        analyser.connect(ctx.destination)

        this.audioCtx = ctx
        this.eqFilters = filters
        this.analyser = analyser
        this.boundToAudioGraph = true
      } catch {
        return null
      }
    }
    if (this.audioCtx.state === 'suspended') {
      void this.audioCtx.resume().catch(() => {})
    }
    return this.analyser
  }

  private async loadLyrics(music: MusicInfo) {
    const token = ++this.lyricToken
    const isCurrent = () => token === this.lyricToken && playerState.currentMusic?.id === music.id
    playerState.lyricLoading = true
    try {
      const info = await resolveLyric(music, { isCurrent }).catch(() => ({ lyric: '' }))
      if (!isCurrent()) return
      playerState.lyricRaw = info
      playerState.lyricLines = parseLyrics(info)
      playerState.activeLyricIndex = findActiveLyricIndex(playerState.lyricLines, this.getEffectiveLyricSec())
      this.syncStatusToBackend()
      this.scheduleNextLyricBoundary()
    } finally {
      if (token === this.lyricToken) playerState.lyricLoading = false
    }
  }

  setLocalMusicMatch(enabled: boolean) {
    if (isLocalMusicMatchEnabled() === enabled) return
    setLocalMusicMatchEnabled(enabled)
    const music = playerState.currentMusic
    if (!music || music.source !== 'local') return
    const token = this.loadToken

    if (enabled) {
      if (!playerState.picUrl) {
        void resolvePic(music).then((pic) => {
          if (token === this.loadToken && pic) {
            playerState.picUrl = pic
            this.updateMediaSession(music)
            this.syncStatusToBackend()
          }
        })
      }
      if (playerState.lyricLines.length === 0) void this.loadLyrics(music)
    } else {
      // Revert to local-only cover & lyric immediately when disabled
      void resolvePic(music).then((pic) => {
        if (token !== this.loadToken) return
        playerState.picUrl = pic || ''
        this.updateMediaSession(music)
        this.syncStatusToBackend()
      })
      void this.loadLyrics(music)
    }
  }

  setCrossfade(enabled: boolean, durationSec?: number) {
    playerState.crossfadeEnabled = enabled
    if (durationSec !== undefined) {
      const n = Number(durationSec)
      playerState.crossfadeDuration = Number.isFinite(n)
        ? Math.max(1, Math.min(12, Math.round(n)))
        : 4
    }
    if (!enabled) {
      this.clearPreparedCrossfade()
    }
  }

  setEq(enabled: boolean, gains?: number[]) {
    playerState.eqEnabled = enabled
    if (gains && gains.length === EQ_FREQUENCIES.length) {
      playerState.eqGains = gains.map((g) => {
        const n = Number(g)
        return Number.isFinite(n) ? Math.max(-12, Math.min(12, n)) : 0
      })
    }
    if (enabled) {
      this.ensureAudioGraph()
    }
    for (let i = 0; i < this.eqFilters.length; i++) {
      const val = Number(playerState.eqGains[i])
      this.eqFilters[i].gain.value = enabled && Number.isFinite(val) ? Math.max(-12, Math.min(12, val)) : 0
    }
  }

  async playTrack(
    music: MusicInfo,
    list?: MusicInfo[],
    queueMode: 'replace' | 'append' = 'replace',
    sourceListId?: string,
  ) {
    this.consecutiveFailures = 0
    const hasList = Boolean(list && list.length > 0)
    // Browsing another list does not change the origin of the playing queue.
    if (hasList && queueMode === 'replace') playerState.queueListId = sourceListId || ''
    else if (sourceListId !== undefined && (hasList || !playerState.queue.length)) {
      playerState.queueListId = sourceListId
    }

    if (queueMode === 'replace' && hasList) {
      playerState.queue = [...list!]
      const idx = playerState.queue.findIndex((m) => m.id === music.id)
      if (idx >= 0) {
        playerState.currentIndex = idx
      } else {
        playerState.queue.unshift(music)
        playerState.currentIndex = 0
      }
    } else if (queueMode === 'append') {
      // Never leave the queue with only a single track when playing from a multi-track list
      // while the current queue is empty (or only contains this one track).
      const isSingleOrEmptyQueue =
        playerState.queue.length === 0 ||
        (playerState.queue.length === 1 && playerState.queue[0].id === music.id)

      if (isSingleOrEmptyQueue && hasList && list!.length > 1) {
        playerState.queue = [...list!]
        const idx = playerState.queue.findIndex((m) => m.id === music.id)
        if (idx >= 0) {
          playerState.currentIndex = idx
        } else {
          playerState.queue.unshift(music)
          playerState.currentIndex = 0
        }
      } else {
        const existingIdx = playerState.queue.findIndex((m) => m.id === music.id)
        if (existingIdx >= 0) {
          playerState.currentIndex = existingIdx
        } else if (playerState.queue.length === 0) {
          playerState.queue.push(music)
          playerState.currentIndex = 0
        } else {
          const insertIdx = Math.min(
            playerState.queue.length,
            Math.max(0, playerState.currentIndex + 1),
          )
          playerState.queue.splice(insertIdx, 0, music)
          playerState.currentIndex = insertIdx
        }
      }
    } else {
      const idx = playerState.queue.findIndex((m) => m.id === music.id)
      if (idx >= 0) {
        playerState.currentIndex = idx
      } else {
        playerState.queue.push(music)
        playerState.currentIndex = playerState.queue.length - 1
      }
    }

    if (playerState.explorationMode) {
      this.explorationSearchToken++
      this.explorationSearching = false
      this.explorationCandidates = []
      playerState.explorationPending = false
      playerState.explorationStatusText = ''
      void this.refreshExplorationCandidates()
    }
    await this.loadAndPlay(music, false)
  }

  playNext(music: MusicInfo) {
    if (!playerState.currentMusic || playerState.queue.length === 0) {
      void this.playTrack(music)
      return
    }
    if (playerState.currentMusic.id === music.id) {
      this.toastFn?.('info', `「${music.name}」正在播放中`)
      return
    }
    const existingIdx = playerState.queue.findIndex((m) => m.id === music.id)
    if (existingIdx >= 0) {
      playerState.queue.splice(existingIdx, 1)
      if (existingIdx < playerState.currentIndex) {
        playerState.currentIndex = Math.max(0, playerState.currentIndex - 1)
      }
    }
    const insertIdx = Math.min(playerState.queue.length, Math.max(0, playerState.currentIndex + 1))
    playerState.queue.splice(insertIdx, 0, music)
    this.clearPreparedCrossfade()
    this.toastFn?.('success', `已添加到下一首播放：「${music.name}」`)
  }

  releaseTrackByIdOrPath(trackId: string, filePath?: string) {
    const normPath = filePath ? filePath.trim().replace(/\//g, '\\').toLowerCase() : ''
    const matches = (m: MusicInfo | null | undefined) => {
      if (!m) return false
      if (m.id === trackId) return true
      if (normPath && m.meta?.filePath) {
        return String(m.meta.filePath).trim().replace(/\//g, '\\').toLowerCase() === normPath
      }
      return false
    }

    if (matches(playerState.currentMusic)) {
      this.restoredTrack = null
      listening.finish(this.audio)
      this.loadToken++
      this.cancelAllCrossfade(false)
      this.stopPlayTicker()
      if (this.audio) {
        try {
          this.audio.pause()
          this.audio.removeAttribute('src')
          this.audio.load()
        } catch {
          // ignore
        }
      }
      playerState.currentMusic = null
      playerState.currentIndex = -1
      playerState.status = 'idle'
      playerState.statusText = ''
      playerState.currentTime = 0
      playerState.duration = 0
      playerState.lyricRaw = { lyric: '' }
      playerState.lyricLines = []
      playerState.lyricLoading = false
      playerState.activeLyricIndex = -1
      this.syncStatusToBackend()
    }

    for (let i = playerState.queue.length - 1; i >= 0; i--) {
      if (matches(playerState.queue[i])) {
        playerState.queue.splice(i, 1)
        if (i < playerState.currentIndex) {
          playerState.currentIndex = Math.max(0, playerState.currentIndex - 1)
        } else if (i === playerState.currentIndex) {
          playerState.currentIndex = -1
        }
      }
    }
  }

  private getCurrentTrackReloadOptions(): LoadAndPlayOptions {
    const audioTime = this.audio?.currentTime
    const resumeAt =
      !this.restoredTrack && audioTime !== undefined && Number.isFinite(audioTime)
        ? audioTime
        : playerState.currentTime
    return {
      resumeAt: Math.max(0, resumeAt),
      shouldPlay: playerState.status !== 'paused' && playerState.status !== 'idle',
      preserveTrackState: true,
      recordPlay: false,
    }
  }

  reloadCurrentTrackForQuality() {
    const music = playerState.currentMusic
    if (!music || music.source === 'local' || this.restoredTrack?.music === music) return
    void this.loadAndPlay(music, false, false, this.getCurrentTrackReloadOptions())
  }

  private async loadAndPlay(
    music: MusicInfo,
    forceRefresh: boolean,
    forceNoCors = false,
    options: LoadAndPlayOptions = {},
  ) {
    if (music.meta?._enjoExploration === true && isExplorationBlocked(music)) {
      const wasCurrent = playerState.explorationMode && playerState.currentMusic && explorationSongKey(playerState.currentMusic) === explorationSongKey(music)
      await this.excludeExplorationSong(music)
      if (!wasCurrent && playerState.queue.length) await this.next()
      else if (!playerState.queue.length) { this.loadToken++; this.pause() }
      return
    }
    if (!options.preserveTrackState) this.restoredTrack = null
    const prepared = !forceRefresh ? this.upcoming.take(music, this.preparationScope()) : undefined
    this.upcoming.suspend()
    const restoring = this.restoredTrack?.music === playerState.currentMusic &&
      playerState.currentMusic?.id === music.id
    this.clearRetryTimer()
    if (options.preserveTrackState || forceRefresh || forceNoCors) listening.pause(this.audio)
    else listening.finish(this.audio, playerState.status !== 'error')
    const token = ++this.loadToken
    this.stopPlayTicker()
    this.cancelAllCrossfade(false)
    if (!forceRefresh && !forceNoCors) {
      this.retriedCurrent = false
      this.retriedLocalNoCors = false
    }
    const useCors = music.source === 'local' && !forceNoCors
    const failedUrl = forceRefresh && this.retriedCurrent ? this.assignedUrl : undefined
    this.assignedUrl = ''
    const started = performance.now()
    const trace = (stage: string, ms: number) => {
      if (import.meta.env.DEV) console.debug('[播放耗时]', token, stage, Math.round(ms), 'ms')
    }
    // A pending load must never resume or receive events from the previous recording.
    if (prepared) {
      this.resetAudioElement()
      this.audio = prepared.audio
      this.bindAudioListeners(prepared.audio)
    } else if (this.audio?.src || (!useCors && this.boundToAudioGraph)) {
      this.resetAudioElement()
    } else if (this.audio) {
      try {
        this.audio.pause()
      } catch {
        // ignore
      }
    }
    const audio = this.ensureAudio()

    playerState.currentMusic = music
    if (!options.preserveTrackState) playerState.cachedPicUrl = ''
    playerState.status = 'loading'
    playerState.statusText = options.sourceReady ? '正在初始化音源...' : '正在获取播放地址...'
    if (options.preserveTrackState) {
      playerState.currentTime = Math.max(0, options.resumeAt || 0)
    } else {
      playerState.currentTime = 0
      playerState.duration = 0
      playerState.activeLyricIndex = -1
      playerState.lyricOffsetMs = 0
      playerState.lyricRaw = { lyric: '' }
      playerState.lyricLines = []
      playerState.picUrl = music.meta?.picUrl || ''
    }
    this.syncStatusToBackend()

    const loadTrackAssets = () => {
      if (options.preserveTrackState && !restoring) return
      // Give the playback address and audio connection priority over ancillary requests.
      void resolvePic(music).then((pic) => {
        if (token === this.loadToken && pic) {
          playerState.picUrl = pic
          this.updateMediaSession(music)
          this.syncStatusToBackend()
        }
      }).catch(() => {})
      void this.loadLyrics(music)
    }

    try {
      if (options.sourceReady) {
        const sourceStarted = performance.now()
        await options.sourceReady
        trace('音源初始化', performance.now() - sourceStarted)
      }
      if (token !== this.loadToken) return
      playerState.statusText = '正在获取播放地址...'
      const resolved = prepared?.link || await resolveMusicUrl(
        music,
        playerState.quality,
        playerState.autoSwitchSource,
        forceRefresh,
        playerState.whenQualityMissing,
        { playback: true, failedUrl, trace, active: () => token === this.loadToken },
      )
      if (token !== this.loadToken) return
      trace(resolved.isLocalFile ? '本地文件' : resolved.cached ? '缓存命中' : '地址解析', performance.now() - started)

      playerState.actualQuality = resolved.quality
      if (resolved.switchedFrom) {
        this.toastFn?.('info', `已自动换源至 ${resolved.switchedFrom.source.toUpperCase()} 播放`)
      }

      if (this.audioCtx && this.audioCtx.state === 'suspended') {
        await this.audioCtx.resume()
      }
      if (token !== this.loadToken) return

      const effectiveUseCors = (useCors || Boolean(resolved.isLocalFile)) && !forceNoCors
      let targetAudio = audio
      if (!effectiveUseCors && this.boundToAudioGraph) {
        this.resetAudioElement()
        targetAudio = this.ensureAudio()
      }

      if (effectiveUseCors) {
        // Local files served via Tauri asset:// include Access-Control-Allow-Origin, so
        // requesting in CORS mode prevents createMediaElementSource() from outputting silence.
        targetAudio.crossOrigin = 'anonymous'
        this.currentAudioCorsSafe = true
      } else {
        // Never set crossOrigin='anonymous' on online CDNs (no CORS headers -> WebView2 rejects playback)
        targetAudio.removeAttribute('crossorigin')
        this.currentAudioCorsSafe = false
      }
      this.assignedUrl = resolved.url
      playerState.statusText = '正在缓冲音频...'
      if (!prepared || targetAudio !== prepared.audio) targetAudio.src = resolved.url
      else {
        targetAudio.preload = 'auto'
        if (Number.isFinite(targetAudio.duration)) playerState.duration = targetAudio.duration
      }
      const buffering = performance.now()
      targetAudio.volume = playerState.isMute ? 0 : playerState.volume
      if (options.resumeAt && options.resumeAt > 0) {
        const restorePosition = () => {
          if (token !== this.loadToken || this.audio !== targetAudio) return
          const duration = targetAudio.duration
          const position =
            Number.isFinite(duration) && duration > 0
              ? Math.min(options.resumeAt || 0, duration)
              : options.resumeAt || 0
          try {
            targetAudio.currentTime = position
          } catch {
            return
          }
          playerState.currentTime = position
          playerState.activeLyricIndex = findActiveLyricIndex(
            playerState.lyricLines,
            this.getEffectiveLyricSec(position),
          )
        }
        targetAudio.addEventListener('loadedmetadata', restorePosition, { once: true })
        restorePosition()
      }
      if (options.shouldPlay === false) {
        loadTrackAssets()
        targetAudio.pause()
        playerState.status = 'paused'
        playerState.statusText = ''
        this.syncStatusToBackend()
        return
      }
      const startingAudio = targetAudio.play()
      loadTrackAssets()
      await startingAudio
      trace('音频缓冲', performance.now() - buffering)
      trace('起播总计', performance.now() - started)
      if (token !== this.loadToken || this.audio !== targetAudio) {
        try {
          targetAudio.pause()
        } catch {
          // ignore
        }
        return
      }
      if (playerState.eqEnabled && effectiveUseCors) {
        this.ensureAudioGraph()
      }
      this.updateMediaSession(music)
      if (options.recordPlay !== false) {
        this.onTrackPlayedFn?.({
          ...music,
          meta: {
            ...(music.meta || {}),
            picUrl:
              music.source === 'local' ? music.meta?.picUrl : playerState.picUrl || music.meta?.picUrl,
          },
        })
      }
    } catch (err) {
      if (token !== this.loadToken) return
      const errName = (err as { name?: string } | null)?.name || ''
      if (errName === 'NotAllowedError') {
        playerState.status = 'paused'
        playerState.statusText = '点击播放'
        this.syncStatusToBackend()
        return
      }
      if (
        !(err instanceof QualityMissingError) &&
        this.assignedUrl &&
        !forceRefresh &&
        !this.retriedCurrent &&
        music.source !== 'local'
      ) {
        this.retriedCurrent = true
        void this.loadAndPlay(music, true, false, options)
        return
      }
      if (
        audio.src &&
        music.source === 'local' &&
        this.currentAudioCorsSafe &&
        !this.retriedLocalNoCors
      ) {
        this.retriedLocalNoCors = true
        void this.loadAndPlay(music, false, true, options)
        return
      }
      const msg = err instanceof Error ? err.message : String(err)
      this.handlePlaybackFailure(msg, token, err instanceof QualityMissingError)
    }
  }

  togglePlay() {
    const audio = this.ensureAudio()
    if (!playerState.currentMusic) {
      if (playerState.queue.length > 0) {
        void this.playTrack(playerState.queue[0])
      }
      return
    }
    if (playerState.status === 'playing' || playerState.status === 'loading') {
      // Cancel any in-flight async track load if paused while loading
      if (playerState.status === 'loading') {
        this.loadToken += 1
      }
      this.stopPlayTicker()
      this.stopActiveCrossfade(true)
      audio.pause()
      playerState.status = 'paused'
      playerState.statusText = ''
      this.syncStatusToBackend()
      return
    }
    if (this.resumeRestoredTrack()) return
    if (audio.src && playerState.status !== 'error') {
      if (this.audioCtx && this.audioCtx.state === 'suspended') {
        void this.audioCtx.resume()
      }
      const playPromise = audio.play()
      if (playPromise && typeof playPromise.catch === 'function') {
        void playPromise.catch((err) => {
          console.warn('[AudioPlayer] resume play failed:', err)
          if (this.audio === audio && audio.paused) {
            playerState.status = 'paused'
            this.syncStatusToBackend()
          }
        })
      }
    } else {
      this.consecutiveFailures = 0
      void this.loadAndPlay(playerState.currentMusic, playerState.status === 'error')
    }
    this.syncStatusToBackend()
  }

  pause() {
    if (playerState.status === 'loading') {
      this.togglePlay()
      return
    }
    this.stopActiveCrossfade(true)
    if (this.audio && !this.audio.paused) {
      playerState.currentTime = this.audio.currentTime || 0
      this.audio.pause()
      playerState.status = 'paused'
      this.syncStatusToBackend()
    } else if (playerState.status === 'playing') {
      this.stopPlayTicker()
      playerState.status = 'paused'
      this.syncStatusToBackend()
    }
  }

  play() {
    if (playerState.status !== 'playing' && playerState.status !== 'loading') {
      this.togglePlay()
    }
  }

  seek(timeSec: number) {
    this.stopActiveCrossfade(true)
    const clamped = Math.max(0, Math.min(playerState.duration || 0, timeSec))
    if (this.audio?.src) this.audio.currentTime = clamped
    playerState.currentTime = clamped
    playerState.activeLyricIndex = findActiveLyricIndex(
      playerState.lyricLines,
      this.getEffectiveLyricSec(clamped),
    )
    this.lastSyncTs = performance.now()
    this.lastLyricSyncTs = this.lastSyncTs
    this.syncStatusToBackend()
    this.scheduleNextLyricBoundary()
  }

  setLyricOffset(offsetMs: number) {
    const clamped = Math.max(-30_000, Math.min(30_000, Math.round(offsetMs)))
    playerState.lyricOffsetMs = clamped
    playerState.activeLyricIndex = findActiveLyricIndex(
      playerState.lyricLines,
      this.getEffectiveLyricSec(),
    )
    this.lastSyncTs = performance.now()
    this.lastLyricSyncTs = this.lastSyncTs
    this.syncDesktopLyric()
    this.scheduleNextLyricBoundary()
  }

  adjustLyricOffset(deltaMs: number) {
    this.setLyricOffset(playerState.lyricOffsetMs + deltaMs)
  }

  applyCustomLyric(info: LyricInfo, persist = true) {
    this.lyricToken++
    playerState.lyricLoading = false
    const normalized: LyricInfo = {
      lyric: info.lyric || '',
      tlyric: info.tlyric || '',
      rlyric: info.rlyric || '',
      lxlyric: info.lxlyric || '',
    }
    playerState.lyricRaw = normalized
    playerState.lyricLines = parseLyrics(normalized)
    playerState.lyricOffsetMs = 0
    playerState.activeLyricIndex = findActiveLyricIndex(
      playerState.lyricLines,
      this.getEffectiveLyricSec(),
    )
    this.lastSyncTs = performance.now()
    this.lastLyricSyncTs = this.lastSyncTs
    this.syncStatusToBackend()
    this.scheduleNextLyricBoundary()

    if (persist && playerState.currentMusic && isTauriRuntime()) {
      void tauriApi
        .dbSaveLyric(
          playerState.currentMusic.id,
          playerState.currentMusic.source,
          normalized,
        )
        .catch(() => {})
    }
  }

  applyVolumeState(vol: number, isMute: boolean) {
    const clamped = Number.isFinite(vol) ? Math.max(0, Math.min(1, vol)) : 0.8
    playerState.volume = clamped
    playerState.isMute = isMute
    if (this.crossfadeActive) {
      this.stepCrossfadeVolumes()
    } else if (this.audio) {
      this.audio.volume = isMute ? 0 : clamped
    }
  }

  setVolume(vol: number) {
    const clamped = Math.max(0, Math.min(1, vol))
    playerState.volume = clamped
    if (clamped > 0 && playerState.isMute) {
      playerState.isMute = false
    }
    if (this.crossfadeActive) {
      this.stepCrossfadeVolumes()
    } else if (this.audio) {
      this.audio.volume = playerState.isMute ? 0 : clamped
    }
  }

  toggleMute() {
    playerState.isMute = !playerState.isMute
    if (this.crossfadeActive) {
      this.stepCrossfadeVolumes()
    } else if (this.audio) {
      this.audio.volume = playerState.isMute ? 0 : playerState.volume
    }
  }

  cyclePlayMode(): PlayMode {
    const modes: PlayMode[] = ['listLoop', 'singleLoop', 'random', 'list']
    const currentIdx = modes.indexOf(playerState.playMode)
    const nextIdx = currentIdx >= 0 ? (currentIdx + 1) % modes.length : 0
    playerState.playMode = modes[nextIdx]
    this.clearPreparedCrossfade()
    return playerState.playMode
  }

  async next(isAuto = false) {
    const len = playerState.queue.length
    if (len === 0) return
    if (!isAuto) {
      this.consecutiveFailures = 0
    }

    let nextIdx: number
    if (playerState.playMode === 'random' && len > 1) {
      nextIdx = this.pickRandomNextIndex()
    } else if (playerState.currentIndex + 1 < len) {
      nextIdx = playerState.currentIndex + 1
    } else if (playerState.playMode === 'list' && isAuto) {
      this.pause()
      playerState.status = 'paused'
      this.syncStatusToBackend()
      return
    } else {
      nextIdx = 0
    }

    this.recordExplorationTransition()
    playerState.currentIndex = nextIdx
    await this.loadAndPlay(playerState.queue[nextIdx], false)
    if (
      playerState.explorationMode &&
      !this.hasPendingExplorationTracks()
    ) {
      void this.refreshExplorationCandidates()
    }
  }

  async prev() {
    const len = playerState.queue.length
    if (len === 0) return
    this.consecutiveFailures = 0
    if (playerState.currentTime > 4) {
      this.seek(0)
      return
    }
    const prevIdx = playerState.currentIndex < 0 ? len - 1 : (playerState.currentIndex - 1 + len) % len
    playerState.currentIndex = prevIdx
    await this.loadAndPlay(playerState.queue[prevIdx], false)
  }

  private updateMediaSession(music: MusicInfo) {
    if (!('mediaSession' in navigator)) return
    try {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: music.name,
        artist: music.singer,
        album: String(music.meta?.albumName || ''),
        artwork: playerState.picUrl ? [{ src: playerState.picUrl }] : [],
      })
      navigator.mediaSession.setActionHandler('play', () => this.play())
      navigator.mediaSession.setActionHandler('pause', () => this.pause())
      navigator.mediaSession.setActionHandler('previoustrack', () => void this.prev())
      navigator.mediaSession.setActionHandler('nexttrack', () => void this.next())
    } catch {
      // ignore unsupported MediaSession actions
    }
  }

  private getActiveLineTiming(nowSec: number): {
    lineStartMs?: number
    lineDurationMs?: number
    lineWords?: LyricLine['words']
    lineProgress: number
  } {
    const idx = playerState.activeLyricIndex
    if (idx < 0 || idx >= playerState.lyricLines.length) {
      return { lineProgress: 1 }
    }
    const line = playerState.lyricLines[idx]
    const nextLine = playerState.lyricLines[idx + 1]
    const fallbackEnd =
      playerState.duration > 0
        ? Math.max(line.time + 1500, playerState.duration * 1000)
        : line.time + 4200
    const endMs = nextLine ? nextLine.time : fallbackEnd
    const lineDurationMs = Math.max(600, Math.min(15000, endMs - line.time))
    const lineProgress = computeLyricLineProgress(
      nowSec * 1000,
      line.time,
      lineDurationMs,
      line.words,
    )
    return {
      lineStartMs: line.time,
      lineDurationMs,
      lineWords: line.words,
      lineProgress,
    }
  }

  syncDesktopLyric() {
    if (!isTauriRuntime()) return
    const m = playerState.currentMusic
    const idx = playerState.activeLyricIndex
    const currentLine = idx >= 0 ? playerState.lyricLines[idx] : undefined
    const nextLine = idx >= 0 ? playerState.lyricLines[idx + 1] : playerState.lyricLines[0]
    const exactSec = this.playbackPosition()
    const timing = this.getActiveLineTiming(this.getEffectiveLyricSec(exactSec))

    const lineKey = `${m?.id || ''}:${idx}:${currentLine?.time ?? -1}:${currentLine?.text || ''}`

    void tauriApi
      .desktopLyricSync({
        status: playerState.status === 'idle' ? 'stoped' : playerState.status,
        name: m?.name || '',
        singer: m?.singer || '',
        lineKey,
        lyricLineText: currentLine?.text || '',
        lyricTranslation: currentLine?.translation || '',
        lyricRoma: currentLine?.romaji || '',
        nextLineText: nextLine?.text || '',
        lineProgress: timing.lineProgress,
        lineStartMs: timing.lineStartMs,
        lineDurationMs: timing.lineDurationMs,
        lineWords: timing.lineWords,
        progress: exactSec,
        duration: playerState.duration || 0,
      })
      .catch(() => {})
  }

  private syncOpenApiStatus() {
    if (!isTauriRuntime()) return
    const m = playerState.currentMusic
    const line =
      playerState.activeLyricIndex >= 0
        ? playerState.lyricLines[playerState.activeLyricIndex]?.text || ''
        : ''
    const exactSec = this.playbackPosition()
    void tauriApi
      .openApiUpdateStatus({
        status: playerState.status === 'idle' ? 'stoped' : playerState.status,
        name: m?.name || '',
        singer: m?.singer || '',
        albumName: String(m?.meta?.albumName || ''),
        lyricLineText: line,
        duration: playerState.duration || 0,
        progress: exactSec,
        playbackRate: 1,
        picUrl: playerState.picUrl || '',
        lyric: playerState.lyricRaw.lyric || '',
        tlyric: playerState.lyricRaw.tlyric || '',
        rlyric: playerState.lyricRaw.rlyric || '',
        lxlyric: playerState.lyricRaw.lxlyric || '',
        volume: playerState.volume,
        isMute: playerState.isMute,
      })
      .catch(() => {})
  }

  syncStatusToBackend() {
    if (!isTauriRuntime()) return
    this.syncOpenApiStatus()
    this.syncDesktopLyric()
  }
}

export const player = new AudioPlayerController()
export { EQ_FREQUENCIES }
