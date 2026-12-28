import { getSongListMeta, getSongLists, getSongListDetail } from './music'
import type { MusicInfo, OnlineSourceId } from '@/types/lx'
import type { ExplorationTags, ExplorationBasis } from './exploration'

const metadata = new Map<OnlineSourceId, { expires: number; request: ReturnType<typeof getSongListMeta> }>()
async function timeout<T>(request: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([request, new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error('分类歌单请求超时')), 6000) })])
  } finally { clearTimeout(timer) }
}
function nameKey(value: string) { return value.toLowerCase().replace(/[s/＆&-]/g, '') }
const aliases: Record<string, string[]> = { '说唱': ['说唱', '嘻哈', 'hiphop'], 'R&B/Soul': ['R&B/Soul', 'R&B', '节奏布鲁斯'], 'ACG': ['ACG', '动漫'], '驾车': ['驾车', '开车'], '华语': ['华语', '国语'] }

export async function getExplorationCatalogTracks(bases: ExplorationBasis[], selection: ExplorationTags): Promise<MusicInfo[]> {
  const labels = [...new Set(Object.entries(selection).flatMap(([key, values]) => bases.includes(key as ExplorationBasis) ? values : []))]
  if (!labels.length) return []
  // Each provider is queried sequentially because the SDK cancels an earlier
  // playlist request when another request starts on the same provider.
  const results = await Promise.allSettled((['wy', 'kw'] as OnlineSourceId[]).map(async source => {
    const cached = metadata.get(source)
    const request = cached && cached.expires > Date.now() ? cached.request : getSongListMeta(source)
    metadata.set(source, { expires: Date.now() + 300000, request })
    const meta = await timeout(request)
    if (!meta.tags.length && !meta.hotTags.length) { metadata.delete(source); return [] }
    const tags: Array<{ id: string; name: string }> = [...meta.hotTags, ...meta.tags.flatMap((group: any) => Array.isArray(group.list) ? group.list : [])]
    const matching = tags.filter(tag => labels.some(label => (aliases[label] || [label]).some(alias => nameKey(alias) === nameKey(String(tag.name)))))
    if (!matching.length) return []
    const tag = matching[Math.floor(Math.random() * matching.length)]
    const lists = await timeout(getSongLists(source, String(meta.sortList[0]?.id || ''), String(tag.id), 1))
    if (!lists.list.length) return []
    const playlist = lists.list[Math.floor(Math.random() * Math.min(10, lists.list.length))]
    const detail = await timeout(getSongListDetail(source, playlist.id, 1))
    return detail.list.map(track => ({ ...track, meta: { ...track.meta, _enjoExplorationTag: tag.name } }))
  }))
  if (results.every(result => result.status === 'rejected')) throw new Error('分类歌单暂时不可用')
  return results.flatMap(result => result.status === 'fulfilled' ? result.value : [])
}
