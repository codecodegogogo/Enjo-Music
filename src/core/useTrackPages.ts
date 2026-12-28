import { onDeactivated, onUnmounted, ref, shallowRef } from 'vue'
import { player } from '@/core/player'
import { appStore, pushToast } from '@/core/store'
import type { MusicInfo } from '@/types/lx'

interface TrackPage {
  list: MusicInfo[]
  limit: number
  total: number
  info?: Record<string, any>
}

type FetchPage = (page: number) => Promise<TrackPage>

export function useTrackPages(isActive: () => boolean = () => true) {
  const tracks = shallowRef<MusicInfo[]>([])
  const info = shallowRef<Record<string, any>>({})
  const loading = ref(false)
  const hasMore = ref(false)
  const total = ref(0)
  const seen = new Set<string>()
  let generation = 0
  let nextPage = 1
  let fetchPage: FetchPage | undefined

  function reset(fetch?: FetchPage) {
    generation++
    tracks.value = []
    info.value = {}
    nextPage = 1
    total.value = 0
    seen.clear()
    fetchPage = fetch
    hasMore.value = !!fetch
    loading.value = false
  }

  onDeactivated(() => {
    generation++
    loading.value = false
  })
  onUnmounted(() => { generation++; loading.value = false })

  async function load(action: 'more' | 'play' | 'collect' = 'more') {
    if (!fetchPage || loading.value || !isActive()) return
    const request = generation
    loading.value = true
    try {
      while (hasMore.value && isActive()) {
        const page = await fetchPage(nextPage)
        if (generation !== request || !isActive()) return
        if (nextPage === 1) info.value = page.info ?? {}
        const extra = page.list.filter(track => {
          if (seen.has(track.id)) return false
          seen.add(track.id)
          return true
        })
        tracks.value = tracks.value.concat(extra)
        total.value = Math.max(page.total, tracks.value.length)
        hasMore.value = extra.length > 0 && page.limit > 0 && nextPage * page.limit < total.value && tracks.value.length < total.value
        nextPage++
        if (action === 'more') break
      }
      if (!tracks.value.length) return
      if (action === 'play') void player.playTrack(tracks.value[0], tracks.value)
      if (action === 'collect') appStore.addToListTarget = [...tracks.value]
    } catch (error) {
      if (generation === request) pushToast('error', `加载歌曲失败：${error}`)
    } finally {
      if (generation === request) loading.value = false
    }
  }

  return { tracks, info, loading, hasMore, total, reset, load }
}
