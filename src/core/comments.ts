import { reactive } from 'vue'
import musicSdk from '@lx-sdk/index'
import { initMusicSdk, searchMusic, toSdkMusicObject } from './music'
import { dateFormat2 } from '@/shims/utils-index'
import type { MusicInfo, OnlineSourceId } from '@/types/lx'
import { tauriApi } from '@/services/tauri'

export type CommentSort = 'hot' | 'latest'
export interface SongComment {
  id: string
  text: string
  userName: string
  avatar: string
  timeText: string
  likedCount: number
  replies: SongComment[]
  isReply?: boolean
}
export interface CommentPage { items: SongComment[]; total: number; page: number; hasMore: boolean }

function imageUrl(value: unknown): string {
  if (typeof value !== 'string') return ''
  try {
    const url = new URL(value)
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.href : ''
  } catch { return '' }
}
function count(value: unknown) {
  const number = Number(value)
  return Number.isFinite(number) ? Math.max(0, Math.floor(number)) : 0
}
export function isReplyComment(source: string, raw: any): boolean {
  if (!raw || typeof raw !== 'object') return false
  if (source === 'wy') return Array.isArray(raw.beReplied) && raw.beReplied.length > 0
  if (source === 'kg') return raw.pcontent != null
  if (source === 'tx' && raw.rootcommentid != null && raw.commentid != null) {
    return String(raw.rootcommentid) !== String(raw.commentid)
  }
  if (source === 'mg' && raw.replyId != null && raw.commentId == null) return true
  return Number(raw.parentId ?? raw.parent_id ?? 0) > 0
}
function normalizeComment(raw: any, id: string, reply = false): SongComment {
  const time = typeof raw.time === 'number' ? raw.time : Number(raw.time) || Date.parse(raw.time)
  return {
    id: String(raw.id ?? id),
    text: typeof raw.text === 'string' ? raw.text : '',
    userName: typeof raw.userName === 'string' && raw.userName.trim() ? raw.userName : '匿名用户',
    avatar: imageUrl(raw.avatar),
    timeText: typeof raw.timeStr === 'string' ? raw.timeStr : Number.isFinite(time) ? dateFormat2(time) : '',
    likedCount: count(raw.likedCount),
    isReply: reply || raw.isReply === true,
    replies: !reply && Array.isArray(raw.reply)
      ? raw.reply.filter((item: unknown) => item && typeof item === 'object').map((item: any, index: number) => normalizeComment(item, `${id}-reply-${index}`, true))
      : [],
  }
}
export function normalizeCommentPage(raw: any, page: number, limit = 20): CommentPage {
  if (!raw || !Array.isArray(raw.comments)) throw new Error('暂时无法获取评论，请重试')
  const items = raw.comments.filter((item: unknown) => item && typeof item === 'object')
    .map((item: any, index: number) => normalizeComment(item, `${page}-${index}`))
  const total = count(raw.total)
  return { items, total, page, hasMore: total > 0 ? page * limit < total : items.length >= limit }
}

let sessionKey = ''
let session: any = null
let requestId = 0
async function getNeteaseComments(track: Record<string, any>, sort: CommentSort, page: number) {
  const response = await tauriApi.httpFetch({
    id: 'song-comments-' + ++requestId,
    url: `https://music.163.com/api/v1/resource/comments/R_SO_4_${encodeURIComponent(String(track.songmid))}?limit=20&offset=${(page - 1) * 20}`,
    method: 'GET', timeout: 15000,
    headers: { 'User-Agent': 'Mozilla/5.0', Referer: 'https://music.163.com/' },
  })
  const body = JSON.parse(response.bodyText)
  if (response.statusCode !== 200 || body.code !== 200) throw new Error('获取评论失败')
  const list = sort === 'hot' ? body.hotComments : body.comments
  if (!Array.isArray(list)) throw new Error('获取评论失败')
  return { comments: musicSdk.wy.comment.filterComment(list).map((item: any, index: number) => ({ ...item, isReply: isReplyComment('wy', list[index]) })), total: sort === 'hot' ? list.length : body.total }
}
async function getComments(music: MusicInfo, sort: CommentSort, page: number): Promise<CommentPage> {
  await initMusicSdk()
  const module = musicSdk[music.source]?.comment
  const method = sort === 'hot' ? 'getHotComment' : 'getComment'
  if (typeof module?.[method] !== 'function') throw new Error('当前音源暂无评论接口')
  const key = music.source + ':' + music.id
  if (sessionKey !== key) {
    sessionKey = key
    session = { ...module, lastCommentIds: new Map(), _requestObj: null, _requestObj2: null, _requestObj3: null }
    for (const filter of ['filterComment', 'filterNewComment', 'filterHotComment']) {
      const original = module[filter]
      if (typeof original !== 'function') continue
      session[filter] = function (raw: any[]) {
        return original.call(this, raw).map((item: any, index: number) => ({ ...item, isReply: isReplyComment(music.source, raw[index]) }))
      }
    }
  }
  const adapter = session
  const track = toSdkMusicObject(music)
  if (music.source === 'tx' && !/^[0-9]+$/.test(String(track.songId || ''))) delete track.songId
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    const raw = await Promise.race([
      music.source === 'wy' ? getNeteaseComments(track, sort, page) : adapter[method](track, page, 20),
      new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error('评论加载超时，请重试')), 20000) }),
    ])
    return normalizeCommentPage(raw, page)
  } finally { clearTimeout(timer) }
}

function matchText(value: string) {
  return value.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '')
}
function artists(value: string) {
  return value.split(new RegExp('[、&;；/，,|]+', 'u')).map(matchText).filter(Boolean)
}
function duration(value: string | null) {
  if (!value) return 0
  const parts = value.split(':').map(Number)
  return parts.every(Number.isFinite) ? parts.reduce((seconds, part) => seconds * 60 + part, 0) : 0
}
export function matchesCommentSong(original: MusicInfo, candidate: MusicInfo) {
  const title = matchText(original.name)
  if (!title || title !== matchText(candidate.name)) return false
  const singer = artists(original.singer).filter(name => !['未知歌手', 'unknown', 'unknownartist'].includes(name))
  if (!singer.length || !artists(candidate.singer).some(name => singer.includes(name))) return false
  const a = duration(original.interval), b = duration(candidate.interval)
  return !a || !b || Math.abs(a - b) <= 15
}
async function resolveCommentTrack(original: MusicInfo, source: OnlineSourceId): Promise<MusicInfo | null> {
  if (original.source === source) return original
  const queries = [...new Set([`${original.name} ${original.singer}`.trim(), original.name.trim()])]
  for (const query of queries) {
    const result = await searchMusic(query, source, 1, 20, 8000)
    const candidates = result.list.filter(item => item.source === source && matchesCommentSong(original, item))
    candidates.sort((a, b) => {
      const seconds = duration(original.interval)
      return seconds ? Math.abs(duration(a.interval) - seconds) - Math.abs(duration(b.interval) - seconds) : 0
    })
    if (candidates.length) return candidates[0]
  }
  return null
}

export function createCommentController(loadPage: typeof getComments = getComments, matchTrack: typeof resolveCommentTrack = resolveCommentTrack) {
  const state = reactive({
    open: false, music: null as MusicInfo | null, sort: 'hot' as CommentSort,
    source: null as OnlineSourceId | null,
    items: [] as SongComment[], total: 0, page: 0, hasMore: false, loading: false, error: '', unsupported: false,
  })
  let requestVersion = 0
  const matchedTracks = new Map<OnlineSourceId, MusicInfo>()
  async function load(page: number, reset = false) {
    const music = state.music
    if (!state.open || !music) return
    const version = ++requestVersion
    const sort = state.sort
    const source = state.source
    state.error = ''
    state.unsupported = source === null
    if (reset) { state.items = []; state.total = 0; state.page = 0; state.hasMore = false }
    if (state.unsupported) { state.loading = false; return }
    state.loading = true
    try {
      let target = music.source === source ? music : matchedTracks.get(source!)
      if (!target) {
        target = await matchTrack(music, source!) || undefined
        if (version !== requestVersion || !state.open) return
        if (!target) throw new Error('该平台未找到这首歌')
        matchedTracks.set(source!, target)
      }
      const result = await loadPage(target, sort, page)
      if (version !== requestVersion || !state.open) return
      const items = reset ? [] : state.items
      const ids = new Set(items.map(item => item.id))
      state.items = [...items, ...result.items.filter(item => { if (ids.has(item.id)) return false; ids.add(item.id); return true })]
      state.total = result.total
      state.page = page
      state.hasMore = result.hasMore && result.items.length > 0
    } catch (error) {
      if (version !== requestVersion || !state.open) return
      state.error = error instanceof Error && ['评论加载超时，请重试', '当前音源暂无评论接口', '该平台未找到这首歌'].includes(error.message)
        ? error.message : '暂时无法获取评论，请重试'
    } finally { if (version === requestVersion) state.loading = false }
  }
  function show(music: MusicInfo) {
    matchedTracks.clear()
    state.music = { ...music, meta: { ...music.meta } }
    state.source = music.source === 'local' ? null : music.source
    state.open = true
    return load(1, true)
  }
  function close() {
    requestVersion++
    matchedTracks.clear()
    state.source = null
    state.open = false; state.music = null; state.items = []; state.loading = false
    state.total = 0; state.page = 0; state.hasMore = false; state.error = ''; state.unsupported = false
  }
  return { state, show, close,
    toggle(music: MusicInfo) {
      if (state.open && state.music?.id === music.id && state.music.source === music.source) close()
      else void show(music)
    },
    setSort(sort: CommentSort) { if (state.sort !== sort) { state.sort = sort; return load(1, true) } },
    setSource(source: OnlineSourceId) { if (state.source !== source) { state.source = source; return load(1, true) } },
    refresh: () => load(1, true),
    loadMore: () => state.hasMore && !state.loading ? load(state.page + 1) : Promise.resolve(),
  }
}
export const comments = createCommentController()
