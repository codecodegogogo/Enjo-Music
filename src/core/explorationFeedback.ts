import { computed, shallowRef } from 'vue'
import { isTauriRuntime, tauriApi } from '@/services/tauri'
import type { MusicInfo } from '@/types/lx'

export interface BlockedExplorationSong {
  key: string
  name: string
  singer: string
  createdAt: number
}

const STORAGE_KEY = 'exploration.blockedSongs.v1'
export const blockedExplorationSongs = shallowRef<BlockedExplorationSong[]>([])
const blockedKeys = computed(() => new Set(blockedExplorationSongs.value.map(song => song.key)))
let loading: Promise<void> | undefined
let writes = Promise.resolve()

// Ignore provider ids; preserve title/version and artist identity.
export function explorationSongKey(song: Pick<MusicInfo, 'name' | 'singer'>) {
  const normalize = (text: string) => text.normalize('NFKC').trim().toLowerCase().replace(/\s+/g, ' ')
  const artists = normalize(song.singer).split(/\s*[/、,&，＆]\s*/).filter(Boolean).sort()
  return JSON.stringify([normalize(song.name), artists])
}

export function isExplorationBlocked(song: Pick<MusicInfo, 'name' | 'singer'>) {
  return blockedKeys.value.has(explorationSongKey(song))
}

export function loadExplorationFeedback() {
  return loading ??= (async () => {
    if (!isTauriRuntime()) return
    const saved = await tauriApi.getAppData<unknown>(STORAGE_KEY)
    if (!Array.isArray(saved)) return
    const unique = new Map<string, BlockedExplorationSong>()
    for (const song of saved) {
      if (!song || typeof song.name !== 'string' || typeof song.singer !== 'string') continue
      const key = explorationSongKey(song)
      unique.set(key, { key, name: song.name, singer: song.singer, createdAt: Number(song.createdAt) || 0 })
    }
    blockedExplorationSongs.value = [...unique.values()]
  })().catch(error => { loading = undefined; throw error })
}

export function setExplorationBlocked(song: Pick<MusicInfo, 'name' | 'singer'>, blocked: boolean) {
  const operation = writes.then(async () => {
    await loadExplorationFeedback()
    const key = explorationSongKey(song)
    const previous = blockedExplorationSongs.value
    if (previous.some(entry => entry.key === key) === blocked) return false
    const next = blocked
      ? [{ key, name: song.name, singer: song.singer, createdAt: Date.now() }, ...previous]
      : previous.filter(entry => entry.key !== key)
    if (isTauriRuntime()) await tauriApi.setAppData(STORAGE_KEY, next)
    blockedExplorationSongs.value = next
    return true
  })
  writes = operation.then(() => {}, () => {})
  return operation
}
