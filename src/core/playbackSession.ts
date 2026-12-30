import { watch } from 'vue'
import { tauriApi } from '@/services/tauri'
import { ONLINE_SOURCES, type MusicInfo } from '@/types/lx'
import { player, playerState } from './player'
import { isExplorationBlocked, loadExplorationFeedback } from './explorationFeedback'

export interface PlaybackSession {
  version: 1
  queue: MusicInfo[]
  currentMusic: MusicInfo | null
  currentIndex: number
  position: number
  duration: number
  lyricOffsetMs: number
  queueListId?: string
  picUrl?: string
  cachedCover?: string
}

function isTrack(value: unknown): value is MusicInfo {
  const track = value as Partial<MusicInfo> | null
  return !!track && typeof track.id === 'string' && !!track.id &&
    typeof track.name === 'string' && typeof track.singer === 'string' &&
    (track.source === 'local' || ONLINE_SOURCES.some((source) => source === track.source)) &&
    !!track.meta && typeof track.meta === 'object' && !Array.isArray(track.meta) &&
    (track.interval === null || typeof track.interval === 'string')
}

function nonNegative(value: unknown) {
  return typeof value === 'number' && Number.isFinite(value) ? Math.max(0, value) : 0
}

function readSession(value: unknown): PlaybackSession | null {
  const session = value as Partial<PlaybackSession> | null
  if (session?.version !== 1 || !Array.isArray(session.queue)) return null
  const allowed = (track: MusicInfo) => track.meta?._enjoExploration !== true || !isExplorationBlocked(track)
  const queue = session.queue.filter(isTrack).filter(allowed)
  const currentMusic = isTrack(session.currentMusic) && allowed(session.currentMusic) ? session.currentMusic : null
  const index = Number.isInteger(session.currentIndex) ? session.currentIndex! : -1
  const matches = (track?: MusicInfo) => track?.id === currentMusic?.id && track?.source === currentMusic?.source
  const duration = nonNegative(session.duration)
  const position = nonNegative(session.position)
  const offset = Number(session.lyricOffsetMs)
  return {
    version: 1,
    queue,
    currentMusic,
    currentIndex: currentMusic ? (matches(queue[index]) ? index : queue.findIndex(matches)) : -1,
    duration,
    position: duration > 0 ? Math.min(position, duration) : position,
    lyricOffsetMs: Number.isFinite(offset) ? Math.max(-30_000, Math.min(30_000, offset)) : 0,
    queueListId: typeof session.queueListId === 'string' ? session.queueListId : '',
    picUrl: typeof session.picUrl === 'string' ? session.picUrl : '',
    cachedCover: typeof session.cachedCover === 'string' && session.cachedCover.startsWith('data:image/') ? session.cachedCover : '',
  }
}

// One write at a time. A forced checkpoint waits for an older write, then
// commits the latest state before the native window is allowed to quit.
export async function startPlaybackSession(sourceReady: Promise<void>, autoPlay: () => boolean) {
  let lastSaved: string | undefined
  let queued: string | undefined
  let writing: Promise<void> | undefined
  let hasSession = false
  let hydrated = false

  function checkpoint(): Promise<void> {
    if (!hydrated) return Promise.resolve()
    if (!hasSession && !playerState.currentMusic && !playerState.queue.length) return Promise.resolve()
    hasSession = true
    const currentMusic = playerState.currentMusic
    const snapshot: PlaybackSession = {
      version: 1,
      queue: playerState.queue,
      currentMusic,
      currentIndex: playerState.currentIndex,
      position: currentMusic ? Math.round(player.playbackPosition() * 10) / 10 : 0,
      duration: currentMusic ? playerState.duration : 0,
      lyricOffsetMs: currentMusic ? playerState.lyricOffsetMs : 0,
      queueListId: playerState.queue.length ? playerState.queueListId : '',
      picUrl: currentMusic ? playerState.picUrl : '',
    }
    const serialized = JSON.stringify(snapshot)
    if (!writing && serialized === lastSaved) return Promise.resolve()
    queued = serialized
    writing ??= (async () => {
      while (queued !== undefined) {
        const next = queued
        queued = undefined
        if (next !== lastSaved) {
          try {
            await tauriApi.savePlaybackSession(next)
            lastSaved = next
          } catch (error) {
            console.warn('无法保存播放状态', error)
          }
        }
      }
    })().finally(() => { writing = undefined })
    return writing
  }

  // Register the exit listener while restoring so quitting early can leave
  // the previous snapshot untouched.
  const listenForExit = tauriApi.listenEvent('lx://save-playback-before-exit', async () => {
    try { await checkpoint() }
    finally { await tauriApi.playbackSessionExitReady().catch(() => {}) }
  }).catch((error) => { console.warn('无法注册播放状态退出保存', error) })
  const session = await Promise.all([tauriApi.getPlaybackSession(), loadExplorationFeedback()]).then(([saved]) => readSession(saved)).catch((error) => {
    console.warn('无法读取上次播放状态', error)
    return null
  })
  hasSession = session !== null
  const restored = session !== null && player.restorePlaybackSession(session, sourceReady)
  hydrated = true

  // Cache the resolved artwork while listening, without waiting for the network on exit.
  // Keep the full image outside the queue snapshot to avoid large repeated writes.
  watch(
    () => [playerState.currentMusic?.source, playerState.currentMusic?.id, playerState.picUrl] as const,
    async ([source, id, url], previous) => {
      if (previous && previous[0] === source && previous[1] === id && previous[2] === url) return
      if (previous) playerState.cachedPicUrl = ''
      if (!id || !url || !/^https?:\/\//i.test(url)) return
      try {
        const cached = await tauriApi.cachePlaybackCover(url)
        if (playerState.currentMusic?.id === id && playerState.currentMusic.source === source && playerState.picUrl === url) {
          playerState.cachedPicUrl = cached
        }
      } catch (error) { console.warn('无法缓存歌曲封面', error) }
    },
    { immediate: true, flush: 'post' },
  )

  watch(
    [
      () => [...playerState.queue],
      () => playerState.currentMusic,
      () => playerState.currentIndex,
      () => playerState.status,
      () => playerState.lyricOffsetMs,
      () => playerState.queueListId,
      () => playerState.picUrl,
      () => playerState.status === 'paused' ? playerState.currentTime : null,
      () => Math.floor(playerState.currentTime / 5),
    ],
    () => { void checkpoint() },
    { flush: 'post' },
  )
  window.addEventListener('pagehide', () => { void checkpoint() })
  await listenForExit
  if (restored && session.currentMusic && autoPlay()) {
    player.resumeRestoredTrack()
  } else if (restored && !session.currentMusic && autoPlay() && playerState.queue.length) {
    const nextIndex = Math.max(0, Math.min(playerState.currentIndex, playerState.queue.length - 1))
    void player.playTrack(playerState.queue[nextIndex], playerState.queue)
  } else if (!restored) {
    void checkpoint()
  }
  return hasSession
}
