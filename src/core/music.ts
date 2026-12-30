import { convertFileSrc } from '@tauri-apps/api/core'
import musicSdk from '@lx-sdk/index'
import { tauriApi } from '@/services/tauri'
import { apiSource, userApi, type UserApiSourceHandler } from '@/shims/store-bridge'
import { hasUsableLyrics } from './lyric'
import {
  ONLINE_SOURCES,
  type DownloadTask,
  type LeaderboardItem,
  type LyricInfo,
  type MusicInfo,
  type OnlineSourceId,
  type SearchSourceId,
  type SongListItem,
} from '@/types/lx'

const QUALITY_FALLBACK_ORDER = [
  'master',
  'atmos_plus',
  'atmos',
  'hires',
  'flac24bit',
  'flac',
  '320k',
  '128k',
]

// ==================== Local Music Temporary Online Matching ====================
// In-memory only: temporarily fills missing cover/lyric for local playback without writing to disk or DB.
let localMusicMatchEnabled = false
let preferLocalDownloadEnabled = false
let downloadedTasksProvider: (() => DownloadTask[]) | null = null
let localMusicsProvider: (() => MusicInfo[]) | null = null
const matchCandidatesInFlight = new Map<string, Promise<MusicInfo[]>>()
const localMatchAssetCache = new Map<
  string,
  { pic?: string; lyric?: LyricInfo; picChecked?: boolean }
>()

export function setLocalMusicMatchEnabled(enabled: boolean): void {
  localMusicMatchEnabled = Boolean(enabled)
}

export function isLocalMusicMatchEnabled(): boolean {
  return localMusicMatchEnabled
}

function isUserApiSourceEnabled(source: string): boolean {
  return userApi.enabledSources === null || userApi.enabledSources.includes(source)
}

export function setPreferLocalDownload(enabled: boolean): void {
  preferLocalDownloadEnabled = Boolean(enabled)
}

export function setLocalDownloadProviders(
  getDownloads: () => DownloadTask[],
  getLocalMusics: () => MusicInfo[],
): void {
  downloadedTasksProvider = getDownloads
  localMusicsProvider = getLocalMusics
}

function getQualityRank(quality: string | undefined): number {
  const idx = QUALITY_FALLBACK_ORDER.indexOf(String(quality || '').toLowerCase())
  return idx >= 0 ? idx : QUALITY_FALLBACK_ORDER.length
}

// Audio substitution requires stronger evidence than lyrics or artwork matching.
function audioIdentity(track: MusicInfo) {
  const title = cleanTrackToken(track.name || '').normalize('NFKC').trim().toLowerCase()
  const singer = (track.singer || '').normalize('NFKC').trim().toLowerCase()
  const album = String(track.meta?.albumName || '').normalize('NFKC').trim().toLowerCase()
  const seconds = parseIntervalToSec(track.interval)
  if (!title || title === '未知歌曲' || !singer || UNKNOWN_SINGER_RE.test(singer) ||
      !album || ['未知专辑', '未知', 'unknown', 'unknown album', 'none'].includes(album) || !(seconds > 0)) return null
  return { title, singer, album, seconds }
}

function sameRecording(x: ReturnType<typeof audioIdentity>, b: MusicInfo) {
  if (!x) return false
  const y = audioIdentity(b)
  return !!y && x.title === y.title && x.singer === y.singer && x.album === y.album &&
    Math.abs(x.seconds - y.seconds) <= 2
}

export function durationMismatch(track: MusicInfo, duration: number) {
  const seconds = parseIntervalToSec(track.interval)
  return track.source !== 'local' && seconds > 0 && Number.isFinite(duration) && duration > 0 &&
    Math.abs(seconds - duration) > Math.min(15, Math.max(5, seconds * 0.06))
}

async function findLocalDownloadedMatch(
  music: MusicInfo,
): Promise<{ url: string; quality: string; isLocalFile: true } | null> {
  if (!preferLocalDownloadEnabled || music.source === 'local') return null

  const isTauri = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window
  if (!isTauri) return null

  // Check exact platform IDs first, then verified recording metadata.
  const downloads = downloadedTasksProvider ? downloadedTasksProvider() : []
  const identity = audioIdentity(music)
  const exactIdTasks: DownloadTask[] = []
  const metaMatchTasks: DownloadTask[] = []
  for (const task of downloads) {
    if (!task.isComplate || !task.filePath) continue
    if (music.id && !music.id.endsWith('_') && task.musicInfo?.id === music.id && task.musicInfo.source === music.source) {
      exactIdTasks.push(task)
    } else if (task.musicInfo && sameRecording(identity, task.musicInfo)) {
      metaMatchTasks.push(task)
    }
  }
  exactIdTasks.sort((a, b) => getQualityRank(a.quality) - getQualityRank(b.quality))
  metaMatchTasks.sort((a, b) => getQualityRank(a.quality) - getQualityRank(b.quality))

  const checkedPaths = new Set<string>()
  for (const task of [...exactIdTasks, ...metaMatchTasks]) {
    const fp = String(task.filePath || '').trim()
    if (!fp || checkedPaths.has(fp)) continue
    checkedPaths.add(fp)
    try {
      if (await tauriApi.checkLocalFileExists(fp)) {
        return {
          url: convertFileSrc(fp),
          quality: task.quality || 'local',
          isLocalFile: true,
        }
      }
    } catch {
      // ignore check error
    }
  }

  if (!identity) return null
  // Only substitute scanned files with matching recording metadata.
  const localMusics = localMusicsProvider ? localMusicsProvider() : []
  for (const local of localMusics) {
    const fp = String(local.meta?.filePath || '').trim()
    if (!fp || checkedPaths.has(fp)) continue
    if (!sameRecording(identity, local)) continue
    checkedPaths.add(fp)
    try {
      if (await tauriApi.checkLocalFileExists(fp)) {
        const ext = getLocalAudioFormatLabel(local)
        return {
          url: convertFileSrc(fp),
          quality: ext ? ext.toLowerCase() : 'local',
          isLocalFile: true,
        }
      }
    } catch {
      // ignore
    }
  }

  return null
}

const UNKNOWN_SINGER_RE =
  /^(本地音乐|未知歌手|未知艺术家|未知|unknown|unknown\s*artist|various\s*artists?|<unknown>)$/i

function cleanTrackToken(raw: string): string {
  return raw
    .replace(/\.(mp3|flac|wav|m4a|aac|ogg|opus|wma|ape|alac|aiff?)$/i, '')
    .replace(/[\[\(（【]\s*(?:flac|hi-?res|lossless|hq|sq|320k|128k|无损|高品|mp3|wav)\s*[\]\)）】]/gi, '')
    .replace(/\s+/g, ' ')
    .trim()
}

function extractLocalSearchMeta(music: MusicInfo): {
  name: string
  singer: string
  albumName: string
  interval: string
} {
  let name = cleanTrackToken(String(music.name || ''))
  let singer = String(music.singer || '').trim()
  if (UNKNOWN_SINGER_RE.test(singer)) {
    singer = ''
  }
  const albumRaw = String(music.meta?.albumName || '').trim()
  const albumName = UNKNOWN_SINGER_RE.test(albumRaw) ? '' : albumRaw
  const interval = String(music.interval || '').trim()

  // Common filename convention when tags are missing: "Artist - Song Title"
  if (!singer && name.includes(' - ')) {
    const parts = name.split(' - ').map((p) => p.trim()).filter(Boolean)
    if (parts.length >= 2) {
      singer = parts[0]
      name = parts.slice(1).join(' - ')
    }
  }
  return { name, singer, albumName, interval }
}

function normalizeMatchText(s: string): string {
  return String(s || '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\s'"`~!@#$%^&*()\-_=+\[\]{}|\\;:,./<>?，。！？、（）【】《》：；“”‘’·]/g, '')
}

function parseIntervalToSec(interval: string | null | undefined): number {
  if (!interval) return 0
  const parts = String(interval).trim().split(':').map((n) => parseInt(n, 10))
  if (parts.some((n) => !Number.isFinite(n))) return 0
  let sec = 0
  for (const p of parts) {
    sec = sec * 60 + p
  }
  return sec
}

export function lyricSearchKeyword(music: MusicInfo): string {
  const { name, singer } = extractLocalSearchMeta(music)
  return `${name} ${singer}`.trim()
}

function matchTitle(name: string): string {
  return normalizeMatchText(cleanTrackToken(name).replace(
    /\s*(?:[-–—]\s*|[（(\[])(?:(?:\d{4}\s*)?remaster(?:ed)?(?:\s*\d{4})?|feat\.?\s+[^)）\]]+)[)）\]]?$/i, '',
  ))
}

function singerNames(singer: string): string[] {
  return singer.split(/[、&;；/,，|（()）]|\s+feat\.?\s+/i).map(normalizeMatchText).filter(Boolean)
}

function rankMatches(
  meta: ReturnType<typeof extractLocalSearchMeta>,
  list: MusicInfo[],
  preferredSource?: OnlineSourceId | null,
): MusicInfo[] {
  const title = matchTitle(meta.name)
  const singers = singerNames(meta.singer)
  const album = normalizeMatchText(meta.albumName)
  const duration = parseIntervalToSec(meta.interval)
  const matches: Array<{ item: MusicInfo; score: number }> = []
  for (const item of list) {
    if (!title || matchTitle(item.name) !== title) continue
    const artists = singerNames(item.singer)
    const artistMatch = singers.length > 0 && singers.some((artist) => artists.includes(artist))
    const seconds = parseIntervalToSec(item.interval)
    const diff = seconds && duration ? Math.abs(seconds - duration) : null
    if (singers.length && !artistMatch && !(UNKNOWN_SINGER_RE.test(item.singer) && diff !== null && diff <= 3)) continue
    const itemAlbum = normalizeMatchText(item.meta.albumName || '')
    if (
      !singers.length &&
      ((!album || !itemAlbum || album !== itemAlbum) && (diff === null || diff > 3))
    ) {
      continue
    }
    if (diff !== null && diff > (singers.length ? 15 : 5)) continue
    let score = normalizeMatchText(item.name) === normalizeMatchText(meta.name) ? 10 : 0
    if (singers.length && singers.length === artists.length && singers.every((artist) => artists.includes(artist))) score += 20
    else if (artistMatch) score += 12
    if (album && itemAlbum === album) score += 8
    if (diff !== null) score += Math.max(0, 12 - diff)
    if (preferredSource && item.source === preferredSource) score += 3
    if (userApi.supportedSources[item.source]) score++
    matches.push({ item, score })
  }
  return matches.sort((left, right) => right.score - left.score).map(match => match.item)
}

async function matchOnlineCandidates(music: MusicInfo, titleOnly = false): Promise<MusicInfo[]> {
  const meta = extractLocalSearchMeta(music)
  if (!meta.name) return []
  const keyword = titleOnly ? meta.name : lyricSearchKeyword(music)
  const key = JSON.stringify([music.source, music.id, keyword, meta.interval])
  const existing = matchCandidatesInFlight.get(key)
  if (existing) return existing
  // Use the same all-platform catalog as manual lyric search. A title hit is not a lyric hit.
  const task = searchMusic(keyword, 'all', 1, 24, 3200).then(({ list }) => {
    const preferred = music.source === 'local' ? null : music.source
    const matches = rankMatches(meta, list, preferred)
    if (matches.length || music.source !== 'local' || !meta.singer) return matches
    return rankMatches({ ...meta, name: meta.singer, singer: meta.name }, list)
  }).catch(() => [])
  matchCandidatesInFlight.set(key, task)
  const results = await task
  const release = () => {
    if (matchCandidatesInFlight.get(key) === task) matchCandidatesInFlight.delete(key)
  }
  if (results.length) setTimeout(release, 3000)
  else release()
  return results
}

async function fetchOnlinePicWithoutPersist(music: MusicInfo): Promise<string> {
  if (music.meta?.picUrl && /^https?:\/\//i.test(music.meta.picUrl)) {
    return music.meta.picUrl
  }
  await initMusicSdk()
  const sdkObj = toSdkMusicObject(music)
  try {
    const req = musicSdk[music.source]?.getPic?.(sdkObj)
    if (req) {
      const url = await (req.promise ?? req)
      if (typeof url === 'string' && /^https?:\/\//i.test(url)) {
        return url
      }
    }
  } catch {
    // fallback to userApi
  }
  const customPic = isUserApiSourceEnabled(music.source)
    ? userApi.apis[music.source]?.getPic
    : undefined
  if (customPic) {
    try {
      const url = await customPic(sdkObj).promise
      if (typeof url === 'string' && /^https?:\/\//i.test(url)) {
        return url
      }
    } catch {
      // ignore
    }
  }
  return ''
}

async function resolveMatchedLyric(music: MusicInfo, isCurrent: () => boolean): Promise<LyricInfo> {
  const local = music.source === 'local'
  const cached = localMatchAssetCache.get(music.id)?.lyric
  if (local && cached) return cached
  const active = () => isCurrent() && (!local || localMusicMatchEnabled)
  const seen = new Set<string>()
  const meta = extractLocalSearchMeta(music)
  for (const titleOnly of meta.singer ? [false, true] : [false]) {
    if (!active()) break
    const candidates = await matchOnlineCandidates(music, titleOnly)
    const alternatives = candidates.filter(item => {
      const key = item.source + ':' + item.id
      return !seen.has(key)
    })
    // New search results may supply metadata absent from the original record.
    alternatives.sort((a, b) => Number(a.id === music.id) - Number(b.id === music.id))
    for (let i = 0; i < Math.min(alternatives.length, 8) && active(); i += 2) {
      const info = await Promise.any(alternatives.slice(i, i + 2).map(async candidate => {
        seen.add(candidate.source + ':' + candidate.id)
        const result = await fetchOnlineLyricPreview(candidate, active)
        if (!hasUsableLyrics(result)) throw new Error('没有有效歌词')
        return result
      })).catch(() => null)
      if (!info || !active()) continue
      if (local) {
        const entry = localMatchAssetCache.get(music.id) || {}
        entry.lyric = info
        localMatchAssetCache.set(music.id, entry)
      } else {
        void tauriApi.dbSaveLyric(music.id, music.source, info).catch(() => {})
      }
      return info
    }
  }
  return { lyric: '' }
}

async function resolveTempLocalMatchedPic(music: MusicInfo): Promise<string> {
  const cached = localMatchAssetCache.get(music.id)
  if (cached?.picChecked) {
    return cached.pic || ''
  }

  const candidates = await matchOnlineCandidates(music)
  for (const candidate of candidates.slice(0, 5)) {
    const url = await fetchOnlinePicWithoutPersist(candidate)
    if (url) {
      const entry = localMatchAssetCache.get(music.id) || {}
      entry.pic = url
      entry.picChecked = true
      localMatchAssetCache.set(music.id, entry)
      return url
    }
  }

  const entry = localMatchAssetCache.get(music.id) || {}
  entry.picChecked = true
  localMatchAssetCache.set(music.id, entry)
  return ''
}

export class QualityMissingError extends Error {
  readonly code = 'QUALITY_MISSING'
  constructor(quality: string) {
    super(`该歌曲暂无所选音质 (${quality})`)
    this.name = 'QualityMissingError'
  }
}

let sdkInited = false

export async function initMusicSdk(): Promise<void> {
  if (sdkInited) return
  sdkInited = true
  try {
    await musicSdk.init()
  } catch (err) {
    console.warn('[musicSdk.init] partial init warning:', err)
  }
}

export function normalizeSdkMusic(raw: any, fallbackSource?: OnlineSourceId): MusicInfo {
  const source = (raw.source || fallbackSource || 'kw') as OnlineSourceId
  const songmid = String(raw.songmid ?? raw.meta?.songmid ?? raw.meta?.songId ?? raw.hash ?? raw.id ?? '')
  const id =
    typeof raw.id === 'string' && raw.id.includes('_') ? raw.id : `${source}_${songmid}`
  const types = Array.isArray(raw.types)
    ? raw.types
    : Array.isArray(raw.meta?.qualitys)
      ? raw.meta.qualitys
      : []
  const _types =
    raw._types ||
    raw.meta?._qualitys ||
    Object.fromEntries(types.map((t: any) => [t.type, t]))

  return {
    id,
    name: String(raw.name || '未知歌曲'),
    singer: String(raw.singer || '未知歌手'),
    source,
    interval: raw.interval ? String(raw.interval) : null,
    meta: {
      songId: source === 'tx' ? raw.songId ?? raw.meta?.songId ?? songmid : songmid,
      songmid,
      albumName: raw.albumName ?? raw.meta?.albumName ?? '',
      albumId: raw.albumId ?? raw.meta?.albumId ?? '',
      picUrl: raw.img ?? raw.meta?.picUrl ?? null,
      qualitys: types,
      _qualitys: _types,
      hash: raw.hash ?? raw.meta?.hash,
      strMediaMid: raw.strMediaMid ?? raw.meta?.strMediaMid,
      copyrightId: raw.copyrightId ?? raw.meta?.copyrightId,
      lrcUrl: raw.lrcUrl ?? raw.meta?.lrcUrl,
      mrcUrl: raw.mrcUrl ?? raw.meta?.mrcUrl,
      trcUrl: raw.trcUrl ?? raw.meta?.trcUrl,
    },
  }
}

export function toSdkMusicObject(music: MusicInfo): Record<string, any> {
  const meta = music.meta || {}
  const songmid = meta.songmid ?? meta.songId ?? music.id.replace(/^[a-z]+_/, '')
  const types = Array.isArray(meta.qualitys) ? meta.qualitys : []
  const _types =
    meta._qualitys || Object.fromEntries(types.map((t) => [t.type, t]))
  return {
    ...meta,
    id: music.id,
    name: music.name,
    singer: music.singer,
    source: music.source,
    interval: music.interval,
    songmid,
    img: meta.picUrl || '',
    albumName: meta.albumName || '',
    albumId: meta.albumId || '',
    types,
    _types,
    meta,
  }
}

async function withMatchTimeout<Result>(request: Promise<Result>, timeoutMs: number, cancel?: () => void): Promise<Result> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      request,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          reject(new Error('匹配请求超时'))
          cancel?.()
        }, timeoutMs)
      }),
    ])
  } finally {
    clearTimeout(timer)
  }
}

export async function searchMusic(
  keyword: string,
  source: SearchSourceId = 'all',
  page = 1,
  limit = 30,
  sourceTimeoutMs = 0,
): Promise<{ list: MusicInfo[]; total: number; allPage: number }> {
  await initMusicSdk()
  const q = keyword.trim()
  if (!q) return { list: [], total: 0, allPage: 0 }

  if (source === 'all') {
    const perSourceLimit = Math.max(10, Math.ceil(limit / 2))
    const settled = await Promise.allSettled(
      ONLINE_SOURCES.map(async (src) => {
        const request = musicSdk[src].musicSearch.search(q, page, perSourceLimit)
        const res = await (sourceTimeoutMs ? withMatchTimeout(request, sourceTimeoutMs) : request)
        const list = (res?.list || []).map((item: any) => normalizeSdkMusic(item, src))
        const allPage = Number(res?.allPage || (list.length > 0 ? page : 0))
        return { list, allPage }
      }),
    )

    const fulfilled = settled.filter(
      (r): r is PromiseFulfilledResult<{ list: MusicInfo[]; allPage: number }> =>
        r.status === 'fulfilled',
    )
    if (fulfilled.length === 0) {
      const firstErr = settled.find((r): r is PromiseRejectedResult => r.status === 'rejected')
      throw firstErr?.reason instanceof Error
        ? firstErr.reason
        : new Error(String(firstErr?.reason || '搜索失败，请检查网络连接'))
    }

    const buckets = fulfilled.map((r) => r.value.list)
    const maxAllPage = Math.max(0, ...fulfilled.map((r) => r.value.allPage))

    // Interleave results across platforms for balanced aggregated ranking
    const merged: MusicInfo[] = []
    const seen = new Set<string>()
    const maxLen = Math.max(0, ...buckets.map((b) => b.length))
    for (let i = 0; i < maxLen; i++) {
      for (const bucket of buckets) {
        const item = bucket[i]
        if (item && !seen.has(item.id)) {
          seen.add(item.id)
          merged.push(item)
        }
      }
    }
    return {
      list: merged,
      total: merged.length,
      allPage: merged.length > 0 ? Math.max(page, maxAllPage) : 0,
    }
  }

  const request = musicSdk[source].musicSearch.search(q, page, limit)
  const res = await (sourceTimeoutMs ? withMatchTimeout(request, sourceTimeoutMs) : request)
  const list = (res?.list || []).map((item: any) => normalizeSdkMusic(item, source))
  return {
    list,
    total: Number(res?.total || list.length),
    allPage: Number(res?.allPage || 1),
  }
}

export async function getHotSearch(source: OnlineSourceId = 'kw'): Promise<string[]> {
  await initMusicSdk()
  try {
    const req = musicSdk[source]?.hotSearch?.getList?.()
    if (!req) return []
    const res = await (req.promise ?? req)
    return Array.isArray(res?.list) ? res.list.slice(0, 18) : []
  } catch {
    return []
  }
}

export async function getSearchTips(
  keyword: string,
  source: SearchSourceId = 'all',
): Promise<string[]> {
  await initMusicSdk()
  const q = keyword.trim()
  if (!q) return []

  const extractList = (raw: unknown): string[] => {
    if (!Array.isArray(raw)) return []
    return raw
      .map((item) => (typeof item === 'string' ? item.trim() : ''))
      .filter((item) => item.length > 0)
  }

  if (source === 'all') {
    const preferredSources: OnlineSourceId[] = ['kw', 'tx', 'wy']
    const settled = await Promise.allSettled(
      preferredSources.map(async (src) => {
        const mod = musicSdk[src]?.tipSearch
        if (!mod?.search) return []
        return extractList(await mod.search(q))
      }),
    )
    const seen = new Set<string>()
    const merged: string[] = []
    for (const item of settled) {
      if (item.status !== 'fulfilled') continue
      for (const word of item.value) {
        const key = word.toLowerCase()
        if (!seen.has(key)) {
          seen.add(key)
          merged.push(word)
          if (merged.length >= 10) return merged
        }
      }
    }
    return merged
  }

  try {
    const mod = musicSdk[source]?.tipSearch
    if (!mod?.search) return []
    const list = extractList(await mod.search(q))
    const seen = new Set<string>()
    return list.filter((word) => {
      const key = word.toLowerCase()
      if (seen.has(key)) return false
      seen.add(key)
      return true
    }).slice(0, 10)
  } catch {
    return []
  }
}

export async function getSongListSorts(source: OnlineSourceId): Promise<Array<{ id: string; name: string }>> {
  await initMusicSdk()
  const sorts = musicSdk[source]?.songList?.sortList
  return Array.isArray(sorts) ? sorts : []
}

export async function getSongListMeta(source: OnlineSourceId) {
  await initMusicSdk()
  const mod = musicSdk[source]?.songList
  if (!mod) return { sortList: [], hotTags: [], tags: [] }
  const sortList = Array.isArray(mod.sortList) ? mod.sortList : []
  try {
    const tagRes = await mod.getTags()
    return {
      sortList,
      hotTags: Array.isArray(tagRes?.hotTag) ? tagRes.hotTag : [],
      tags: Array.isArray(tagRes?.tags) ? tagRes.tags : [],
    }
  } catch {
    return { sortList, hotTags: [], tags: [] }
  }
}

export async function getSongLists(
  source: OnlineSourceId,
  sortId: string,
  tagId: string,
  page = 1,
): Promise<{ list: SongListItem[]; total: number; limit: number }> {
  await initMusicSdk()
  const mod = musicSdk[source]?.songList
  if (!mod) return { list: [], total: 0, limit: 30 }
  const res = await mod.getList(sortId, tagId, page)
  const list: SongListItem[] = (res?.list || []).map((item: any) => ({
    id: String(item.id),
    name: String(item.name || ''),
    author: item.author || '',
    img: item.img || '',
    play_count: item.play_count,
    total: item.total,
    desc: item.desc || '',
    time: item.time || '',
    source,
  }))
  return {
    list,
    total: Number(res?.total || list.length),
    limit: Number(res?.limit || 30),
  }
}

const TRACK_PAGE_SIZE = 100

async function normalizeTrackPage(items: any[], source: OnlineSourceId) {
  const tracks: MusicInfo[] = []
  for (let offset = 0; offset < items.length; offset += TRACK_PAGE_SIZE) {
    if (offset) await new Promise(resolve => setTimeout(resolve, 0))
    for (const item of items.slice(offset, offset + TRACK_PAGE_SIZE)) {
      tracks.push(normalizeSdkMusic(item, source))
    }
  }
  return tracks
}

export async function getSongListDetail(
  source: OnlineSourceId,
  id: string,
  page = 1,
): Promise<{ list: MusicInfo[]; info: Record<string, any>; total: number; limit: number }> {
  await initMusicSdk()
  const mod = musicSdk[source]?.songList
  if (!mod) return { list: [], info: {}, total: 0, limit: 100 }
  const request = Object.create(mod)
  request.limit_song = Math.min(mod.limit_song || TRACK_PAGE_SIZE, TRACK_PAGE_SIZE)
  request.listDetailLimit = TRACK_PAGE_SIZE
  const res = source === 'tx'
    ? await request.getListDetail2(id, 0, page)
    : await request.getListDetail(id, page)
  const list = await normalizeTrackPage(res?.list || [], source)
  return {
    list,
    info: res?.info || {},
    total: Number(res?.total || list.length),
    limit: Number(res?.limit || 100),
  }
}

export async function getLeaderboards(source: OnlineSourceId): Promise<LeaderboardItem[]> {
  await initMusicSdk()
  const mod = musicSdk[source]?.leaderboard
  if (!mod) return []
  const res = await mod.getBoards()
  return (res?.list || []).map((item: any) => ({
    id: String(item.id),
    name: String(item.name),
    bangid: String(item.bangid ?? item.id),
    source,
  }))
}

export async function getLeaderboardDetail(
  source: OnlineSourceId,
  bangid: string,
  page = 1,
): Promise<{ list: MusicInfo[]; total: number; limit: number }> {
  await initMusicSdk()
  const mod = musicSdk[source]?.leaderboard
  if (!mod) return { list: [], total: 0, limit: 100 }
  const request = Object.create(mod)
  request.limit = Math.min(mod.limit || TRACK_PAGE_SIZE, TRACK_PAGE_SIZE)
  request.listDetailLimit = TRACK_PAGE_SIZE
  const res = await request.getList(bangid, page)
  const list = await normalizeTrackPage(res?.list || [], source)
  return {
    list,
    total: Number(res?.total || list.length),
    limit: Number(res?.limit || 100),
  }
}

export type QualityMissingBehavior = 'lower' | 'higher' | 'skip'

function buildQualityCandidates(
  music: MusicInfo,
  preferred: string,
  whenMissing: QualityMissingBehavior = 'lower',
): string[] {
  const available = new Set((music.meta?.qualitys || []).map((q) => q.type))
  const sourceQualityList = userApi.supportedSources[music.source]?.qualitys
  const sourceSupported =
    Array.isArray(sourceQualityList) && sourceQualityList.length > 0
      ? new Set(sourceQualityList)
      : null

  const startIdx = QUALITY_FALLBACK_ORDER.indexOf(preferred)
  let ordered: string[]
  if (whenMissing === 'skip') {
    ordered = [preferred]
  } else if (startIdx >= 0) {
    const lower = QUALITY_FALLBACK_ORDER.slice(startIdx + 1)
    const higher = QUALITY_FALLBACK_ORDER.slice(0, startIdx).reverse()
    ordered =
      whenMissing === 'higher'
        ? [preferred, ...higher, ...lower]
        : [preferred, ...lower, ...higher]
  } else {
    ordered = [preferred, ...QUALITY_FALLBACK_ORDER]
  }

  let filtered = available.size > 0 ? ordered.filter((q) => available.has(q)) : ordered
  if (sourceSupported) {
    filtered = filtered.filter((q) => sourceSupported.has(q))
  }
  if (filtered.length > 0) return [...new Set(filtered)]
  if (whenMissing === 'skip') return []
  if (sourceSupported) {
    const fallback = ordered.filter((q) => sourceSupported.has(q))
    if (fallback.length > 0) return [...new Set(fallback)]
  }
  return ['320k', '128k']
}

interface AudioLink { url: string; quality: string; cached?: boolean }
interface ResolveOptions {
  signal?: AbortSignal
  deadline?: number
  failedUrl?: string
  playback?: boolean
  prefetch?: boolean
  active?: () => boolean
  trace?: (stage: string, ms: number) => void
}
const pendingLinks = new Map<string, Promise<AudioLink>>()
const recentLinks = new Map<string, { link: AudioLink; api: UserApiSourceHandler | undefined; expires: number }>()
let linkGeneration = 0
export function clearMusicUrlMemoryCache() {
  recentLinks.clear()
  linkGeneration++
}
const rejectedLinks = new Set<string>()

export function rejectMismatchedAudio(url: string) {
  if (!url) return
  if (rejectedLinks.size >= 64) rejectedLinks.delete(rejectedLinks.values().next().value!)
  rejectedLinks.add(url)
  for (const [key, entry] of recentLinks) if (entry.link.url === url) recentLinks.delete(key)
}

function requestQuality(music: MusicInfo, quality: string, skipCache: boolean, options: ResolveOptions) {
  const key = JSON.stringify(['audio-v2', apiSource.value, music.source, music.id, music.meta?.songmid,
    music.meta?.hash, music.name, music.singer, music.interval, music.meta?.albumName, quality])
  const api = userApi.apis[music.source]
  const recent = recentLinks.get(key)
  if (!skipCache && recent && recent.api === api && recent.expires > Date.now() &&
      !rejectedLinks.has(recent.link.url) && recent.link.url !== options.failedUrl) {
    options.trace?.('内存缓存', 0)
    return Promise.resolve({ ...recent.link, cached: true })
  }
  const generation = linkGeneration
  const requestKey = generation + (options.prefetch ? 'prefetch' : options.playback ? 'play' : 'download') + (skipCache ? 'fresh' : 'normal') + key
  const pending = pendingLinks.get(requestKey)
  if (pending) return pending
  const request = (async (): Promise<AudioLink> => {
    const start = performance.now()
    if (options.signal?.aborted) throw new Error('预取已取消')
    if (!skipCache) {
      const cached = await tauriApi.dbGetMusicUrl(key).catch(() => null)
      options.trace?.('缓存查询', performance.now() - start)
      if (cached && !rejectedLinks.has(cached) && /^https?:\/\//i.test(cached)) return { url: cached, quality, cached: true }
    }
    if (options.signal?.aborted) throw new Error('预取已取消')
    if (!api?.getMusicUrl) throw new Error('当前音源不支持该平台')
    const call = api.getMusicUrl(toSdkMusicObject(music), quality)
    const timeout = options.deadline ? Math.max(1, Math.min(3500, options.deadline - performance.now())) : 3500
    const cancel = () => call.cancelHttp?.()
    options.signal?.addEventListener('abort', cancel, { once: true })
    if (options.signal?.aborted) cancel()
    let result
    try {
      result = options.playback ? await withMatchTimeout(call.promise, timeout, cancel) : await call.promise
    } finally { options.signal?.removeEventListener('abort', cancel) }
    if (options.signal?.aborted) throw new Error('预取已取消')
    if (!result?.url || !/^https?:\/\//i.test(result.url)) {
      throw new Error('音源未返回可用的播放地址')
    }
    if (rejectedLinks.has(result.url)) throw new Error('音频时长与所选歌曲不符，已拒绝播放')
    if (result.url !== options.failedUrl) void tauriApi.dbSaveMusicUrl(key, result.url).catch(() => {})
    return { url: result.url, quality }
  })().then(link => {
    if (generation === linkGeneration && link.url !== options.failedUrl && !rejectedLinks.has(link.url)) {
      if (recentLinks.size >= 64) recentLinks.delete(recentLinks.keys().next().value!)
      recentLinks.set(key, { link, api, expires: Date.now() + 60_000 })
    }
    return link
  }).finally(() => pendingLinks.delete(requestKey))
  pendingLinks.set(requestKey, request)
  return request
}

async function fetchDirectSourceUrl(
  music: MusicInfo, preferredQuality: string, skipCache: boolean,
  whenMissing: QualityMissingBehavior, options: ResolveOptions,
): Promise<AudioLink> {
  if (!isUserApiSourceEnabled(music.source)) throw new Error('该平台已在当前自定义音源中停用')
  const candidates = buildQualityCandidates(music, preferredQuality, whenMissing)
  if (!candidates.length) throw new QualityMissingError(preferredQuality)
  let lastError: unknown
  const start = performance.now()
  for (const quality of candidates) {
    if (options.active?.() === false || (options.playback && performance.now() - start >= 5000) ||
        (options.deadline && performance.now() >= options.deadline)) break
    const before = performance.now()
    try {
      const link = await requestQuality(music, quality, skipCache, options)
      if (link.url === options.failedUrl) continue
      return link
    } catch (err) {
      lastError = err
      if (options.prefetch || !userApi.apis[music.source]?.getMusicUrl) break
    } finally {
      options.trace?.('音质 ' + quality, performance.now() - before)
    }
  }
  throw lastError || new Error('无法获取该歌曲的播放链接')
}

const LOSSLESS_AUDIO_EXTS = new Set(['FLAC', 'WAV', 'APE', 'ALAC', 'AIFF', 'AIF', 'DSF', 'DFF', 'WV'])

export function getLocalAudioFormatLabel(music: MusicInfo | null | undefined): string {
  if (!music || music.source !== 'local') return ''
  const rawExt = String(music.meta?.ext || '')
    .trim()
    .replace(/^\./, '')
  if (rawExt) return rawExt.toUpperCase()
  const filePath = String(music.meta?.filePath || '').trim()
  const match = filePath.match(/\.([a-zA-Z0-9]{2,5})$/)
  return match ? match[1].toUpperCase() : ''
}

export function isLosslessAudioFormat(formatLabel: string): boolean {
  return LOSSLESS_AUDIO_EXTS.has(formatLabel.trim().toUpperCase())
}

export async function resolveMusicUrl(
  music: MusicInfo,
  preferredQuality = '320k',
  allowSwitchSource = true,
  forceRefresh = false,
  whenMissing: QualityMissingBehavior = 'lower',
  options: ResolveOptions = {},
): Promise<AudioLink & { switchedFrom?: MusicInfo; isLocalFile?: boolean }> {
  if (music.source === 'local') {
    const filePath = String(music.meta?.filePath || '')
    if (!filePath) throw new Error('本地音频文件路径缺失')
    return { url: convertFileSrc(filePath), quality: 'local', isLocalFile: true }
  }
  if (preferLocalDownloadEnabled && !forceRefresh) {
    const start = performance.now()
    const localHit = await findLocalDownloadedMatch(music)
    options.trace?.('本地匹配', performance.now() - start)
    if (localHit && !rejectedLinks.has(localHit.url)) return localHit
  }
  try {
    if (music.meta?.qqCatalogOnly) throw new Error('该曲目缺少 QQ 音乐播放编号，请开启自动换源')
    return await fetchDirectSourceUrl(music, preferredQuality, forceRefresh, whenMissing, options)
  } catch (primaryErr) {
    const title = cleanTrackToken(music.name || '')
    const titleKey = matchTitle(title)
    const singer = (music.singer || '').trim()
    const artists = UNKNOWN_SINGER_RE.test(singer) ? [] : singerNames(singer)
    const identity = audioIdentity(music)
    if (!allowSwitchSource || !userApi.status || music.meta?.qqMissingName || options.active?.() === false || options.prefetch ||
        !titleKey || title === '未知歌曲' || (!options.playback && !identity)) throw primaryErr
    const enabled = ONLINE_SOURCES.filter(src => (options.playback || src !== music.source) &&
      isUserApiSourceEnabled(src) && userApi.apis[src]?.getMusicUrl)
    if (!enabled.length) throw primaryErr
    const start = performance.now()
    const cacheId = 'recording-v2:' + music.source + ':' + music.id
    const known = await tauriApi.dbGetOtherSource(cacheId).catch(() => [])
    const attempted = new Set<string>()
    let deadline: number | undefined
    let finished = false
    const active = () => !finished && options.active?.() !== false && (!deadline || performance.now() < deadline)
    const album = normalizeMatchText(music.meta?.albumName || '')
    const seconds = parseIntervalToSec(music.interval)
    function rank(item: MusicInfo, titleOnly: boolean) {
      if (!item.id || item.id === music.id || item.id.endsWith('_') || attempted.has(item.id) ||
          matchTitle(item.name) !== titleKey) return -1
      // Downloads keep the stricter recording check. Playback can use incomplete catalog data.
      if (!options.playback) return sameRecording(identity, item) ? 1 : -1
      const names = singerNames(item.singer || '')
      const matched = artists.some(name => names.includes(name))
      if (!titleOnly && !matched) return -1
      const duration = parseIntervalToSec(item.interval)
      if (durationMismatch(music, duration)) return -1
      const exact = matched && artists.length === names.length && artists.every(name => names.includes(name))
      let score = exact ? 60 : matched ? 35 : 0
      if (normalizeMatchText(title) === normalizeMatchText(item.name)) score += 4
      if (album && normalizeMatchText(item.meta?.albumName || '') === album) score += 8
      if (seconds && duration) score += Math.max(0, 12 - Math.abs(seconds - duration))
      return score
    }
    async function tryMatches(items: MusicInfo[], src: OnlineSourceId, titleOnly: boolean, deferred?: MusicInfo[]) {
      const ranked = items.filter(item => item.source === src)
        .map(item => ({ item, score: rank(item, titleOnly) }))
        .filter(entry => entry.score >= 0).sort((a, b) => b.score - a.score)
      if (deferred) deferred.push(...ranked.filter(entry => entry.score < 30).map(entry => entry.item))
      const candidates = deferred ? ranked.filter(entry => entry.score >= 30) : ranked
      for (const { item } of candidates.slice(0, 3)) {
        if (!active() || attempted.has(item.id)) continue
        attempted.add(item.id)
        try {
          const link = await fetchDirectSourceUrl(item, preferredQuality, forceRefresh, whenMissing, { ...options, active, deadline })
          return { ...link, switchedFrom: item }
        } catch { /* Try another recording or the next search round. */ }
      }
    }
    try {
      const rounds = artists.length ? [false, true] : [true]
      for (const titleOnly of rounds) {
        // Give each search round its own budget, even if the previous provider stalled.
        deadline = options.playback ? performance.now() + 5500 : undefined
        if (!active() || (titleOnly && !options.playback)) break
        const query = titleOnly ? title : title + ' ' + singer
        const others = titleOnly && artists.length ? [] as MusicInfo[] : undefined
        let winner = await Promise.any(enabled.map(async src => {
          const cached = await tryMatches(known, src, titleOnly)
          if (cached) return cached
          if (!active()) throw primaryErr
          const result = await searchMusic(query, src, 1, 24,
            deadline ? Math.max(1, Math.min(3500, deadline - performance.now())) : 3500)
          const match = await tryMatches(result.list, src, titleOnly, others)
          if (!match) throw primaryErr
          return match
        })).catch(() => null)
        // A slower catalog may still have the original artist under a title-only query.
        if (!winner && others?.length && active()) {
          winner = await Promise.any(enabled.map(async src => {
            const match = await tryMatches(others, src, true)
            if (!match) throw primaryErr
            return match
          })).catch(() => null)
        }
        if (!winner) continue
        if (active() && !titleOnly) void tauriApi.dbSaveOtherSource(cacheId, [winner.switchedFrom]).catch(() => {})
        return winner
      }
      throw primaryErr
    } finally {
      finished = true
      options.trace?.('备用平台', performance.now() - start)
    }
  }
}

export async function resolveLyric(
  music: MusicInfo,
  { isCurrent = () => true, forDownload = false }: { isCurrent?: () => boolean; forDownload?: boolean } = {},
): Promise<LyricInfo> {
  try {
    const cached = await tauriApi.dbGetLyric(music.id)
    if (cached && (forDownload ? cached.lyric : hasUsableLyrics(cached))) return cached
  } catch {
    // ignore
  }

  if (!isCurrent()) return { lyric: '' }
  if (music.source === 'local') {
    const filePath = String(music.meta?.filePath || '')
    const raw = filePath ? await tauriApi.getLocalMusicLyric(filePath).catch(() => null) : null
    if (raw?.trim() && (forDownload || hasUsableLyrics({ lyric: raw }))) return { lyric: raw }
    if (localMusicMatchEnabled && isCurrent() && !forDownload) return resolveMatchedLyric(music, isCurrent)
    return { lyric: '' }
  }

  const info = await fetchOnlineLyricPreview(music, forDownload ? undefined : isCurrent)
  if (forDownload || !isCurrent()) return info
  if (hasUsableLyrics(info)) {
    void tauriApi.dbSaveLyric(music.id, music.source, info).catch(() => {})
    return info
  }
  return resolveMatchedLyric(music, isCurrent)
}

export async function fetchOnlineLyricPreview(
  music: MusicInfo,
  isCurrent?: () => boolean,
  onFailure?: () => void,
): Promise<LyricInfo> {
  if (music.source === 'local') {
    const filePath = String(music.meta?.filePath || '')
    const raw = filePath ? await tauriApi.getLocalMusicLyric(filePath) : null
    return { lyric: raw || '' }
  }

  await initMusicSdk()
  const sdkObj = toSdkMusicObject(music)
  const builtinTrack = music.source === 'tx' && !/^\d+$/.test(sdkObj.songId)
    ? { ...sdkObj, songId: undefined }
    : sdkObj

  const providers = [
    () => musicSdk[music.source]?.getLyric?.(builtinTrack),
    () =>
      isUserApiSourceEnabled(music.source)
        ? userApi.apis[music.source]?.getLyric?.(sdkObj)
        : undefined,
  ]
  let fallback: LyricInfo = { lyric: '' }
  for (const provider of providers) {
    if (isCurrent && !isCurrent()) break
    try {
      const request = provider()
      if (!request) continue
      const promise = request.promise ?? request
      const res: LyricInfo = await (isCurrent
        ? withMatchTimeout(promise, 3500, () => request.cancelHttp?.())
        : promise)
      if (!res?.lyric && !res?.lxlyric) continue
      const info = {
        lyric: res.lyric || '',
        tlyric: res.tlyric || '',
        rlyric: res.rlyric || '',
        lxlyric: res.lxlyric || '',
      }
      if (hasUsableLyrics(info)) return info
      if (!isCurrent && !fallback.lyric && info.lyric.trim()) fallback = info
    } catch {
      onFailure?.()
    }
  }
  return fallback
}

export async function resolvePic(music: MusicInfo): Promise<string> {
  if (music.source === 'local') {
    const filePath = String(music.meta?.filePath || '')
    const localCover = filePath ? (await tauriApi.getLocalMusicCover(filePath)) || '' : ''
    if (localCover) return localCover
    if (music.meta?.picUrl) return music.meta.picUrl
    if (localMusicMatchEnabled) {
      return await resolveTempLocalMatchedPic(music)
    }
    return ''
  }

  if (music.meta?.picUrl && /^https?:\/\//i.test(music.meta.picUrl)) {
    return music.meta.picUrl
  }

  await initMusicSdk()
  const sdkObj = toSdkMusicObject(music)
  try {
    const req = musicSdk[music.source]?.getPic?.(sdkObj)
    if (req) {
      const url = await (req.promise ?? req)
      if (typeof url === 'string' && /^https?:\/\//i.test(url)) {
        return url
      }
    }
  } catch {
    // fallback
  }

  const customPic = isUserApiSourceEnabled(music.source)
    ? userApi.apis[music.source]?.getPic
    : undefined
  if (customPic) {
    try {
      return await customPic(sdkObj).promise
    } catch {
      return ''
    }
  }

  return ''
}

// ==================== QQ Music (tx) Native Playlist Parser ====================

export interface QqImportIssue {
  position: number
  name: string
  singer: string
  reason: string
}

export interface ParsedQqPlaylist {
  id: string
  name: string
  author: string
  cover: string
  desc: string
  totalReported: number
  musics: MusicInfo[]
  duplicateCount: number
  missingCount: number
  catalogCount: number
  duplicates: QqImportIssue[]
  invalid: QqImportIssue[]
  retained: QqImportIssue[]
  unreturnedCount: number
  incomplete: boolean
}

const QQ_BROWSER_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36'

function decodeBasicHtmlEntities(raw: string): string {
  return String(raw || '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, num) => {
      const code = Number(num)
      return Number.isFinite(code) ? String.fromCharCode(code) : ''
    })
    .replace(/<br\s*\/?>/gi, '\n')
    .trim()
}

function formatByteSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return ''
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)}MB`
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(1)}KB`
  return `${bytes}B`
}

function formatIntervalFromSeconds(sec: number): string {
  if (!Number.isFinite(sec) || sec <= 0) return ''
  const total = Math.floor(sec)
  const mins = Math.floor(total / 60)
  const rem = total % 60
  return `${String(mins).padStart(2, '0')}:${String(rem).padStart(2, '0')}`
}

function extractQqPlaylistIdFromText(text: string): string | null {
  const cleaned = text.trim()
  if (!cleaned) return null
  if (/^\d{5,15}$/.test(cleaned)) return cleaned

  const patterns = [
    /(?:playlist|playsquare)\/(\d{5,15})/i,
    /[?&](?:disstid|tid|id)=(\d{5,15})(?:&|#|$)/i,
    /taoge\.html[^#\s]*[?&]id=(\d{5,15})/i,
    /"disstid"\s*:\s*"?(\d{5,15})"?/i,
    /\bdisstid\s*[:=]\s*['"]?(\d{5,15})['"]?/i,
  ]
  for (const re of patterns) {
    const m = cleaned.match(re)
    if (m?.[1]) return m[1]
  }
  return null
}

function extractFirstUrlFromText(text: string): string | null {
  const m = text.match(/https?:\/\/[^\s"'<>]+/i)
  if (!m) return null
  return m[0].replace(/[),.;!?，。；！？》」】）]+$/, '')
}

export async function resolveQqPlaylistId(rawInput: string): Promise<string> {
  const trimmed = rawInput.trim()
  if (!trimmed) {
    throw new Error('请输入 QQ 音乐歌单链接或歌单 ID')
  }

  const url = extractFirstUrlFromText(trimmed)
  if (url) {
    let host = ''
    try {
      host = new URL(url).hostname.toLowerCase()
    } catch {
      host = ''
    }
    if (
      host &&
      !host.endsWith('qq.com') &&
      !host.endsWith('gtimg.cn') &&
      !host.endsWith('url.cn')
    ) {
      throw new Error('仅支持 QQ 音乐歌单链接或歌单 ID')
    }
  }

  // 1. Direct extraction from full URL or plain ID
  const directId = extractQqPlaylistIdFromText(url || trimmed)
  if (directId) return directId

  // 2. Follow short link redirects (e.g. https://c6.y.qq.com/base/fcgi-bin/u?__=xxxx)
  if (!url) {
    throw new Error('未识别到有效的 QQ 音乐歌单链接或数字 ID')
  }

  const res = await tauriApi.httpFetch({
    url,
    method: 'GET',
    headers: {
      'User-Agent': QQ_BROWSER_UA,
      Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
    },
    followRedirect: true,
    timeout: 15000,
  })

  const candidates = [
    res.finalUrl || '',
    res.headers?.location || res.headers?.Location || '',
    res.bodyText || '',
  ]
  for (const text of candidates) {
    const found = extractQqPlaylistIdFromText(text)
    if (found) return found
  }

  throw new Error('无法从该链接解析出 QQ 音乐歌单 ID，请确认链接有效且歌单未设为私密')
}

function qqSongKeys(item: any) {
  const mid = String(item?.mid || item?.songmid || '').trim()
  const id = String(item?.id || item?.songid || '').trim()
  return { mid: mid === '0' ? '' : mid, id: /^[1-9][0-9]*$/.test(id) ? id : '' }
}

function qqSinger(item: any) {
  const singerList = Array.isArray(item?.singer) ? item.singer : []
  return singerList.map((s: any) => decodeBasicHtmlEntities(typeof s === 'string' ? s : s?.name || s?.title || ''))
    .filter(Boolean).join('、') || decodeBasicHtmlEntities(typeof item?.singer === 'string' ? item.singer : item?.singername || '')
}

function normalizeQqRawSong(item: any, playlistId: string): MusicInfo | null {
  const file = item?.file || {}
  const album = item?.album || {}
  const singer = qqSinger(item)
  const name = decodeBasicHtmlEntities(item?.title || item?.name || item?.songname || '').trim()
  const albumName = decodeBasicHtmlEntities(album?.name || album?.title || item?.albumname || '')
  const albumMid = String(album?.mid || item?.albummid || '').trim()
  const { mid: songmid, id: songId } = qqSongKeys(item)
  const strMediaMid = String(file?.media_mid || item?.strMediaMid || songmid).trim()
  const intervalSec = Number(item?.interval || 0)
  const interval = intervalSec > 0 ? formatIntervalFromSeconds(intervalSec) : ''
  if (!name && !songmid && !songId) return null
  // Keep catalog-only records without assigning an unrelated search result to the playlist.
  const identity = songmid || (songId ? 'id_' + songId :
    'catalog_' + JSON.stringify([playlistId, name, singer, albumName, interval]))

  const size128 = Number(file?.size_128mp3 ?? item?.size128 ?? 0)
  const size320 = Number(file?.size_320mp3 ?? item?.size320 ?? 0)
  const sizeFlac = Number(file?.size_flac ?? item?.sizeflac ?? 0)
  const sizeHires = Number(file?.size_hires ?? 0)

  const qualitys: Array<{ type: string; size?: string }> = []
  const _qualitys: Record<string, { type: string; size?: string }> = {}
  const pushQuality = (type: string, bytes: number) => {
    if (bytes > 0) {
      const size = formatByteSize(bytes)
      const item = { type, size }
      qualitys.push(item)
      _qualitys[type] = item
    }
  }
  pushQuality('128k', size128)
  pushQuality('320k', size320)
  pushQuality('flac', sizeFlac)
  pushQuality('flac24bit', sizeHires)
  if (qualitys.length === 0) {
    qualitys.push({ type: '128k' }, { type: '320k' })
    _qualitys['128k'] = { type: '128k' }
    _qualitys['320k'] = { type: '320k' }
  }

  const firstSingerMid = String(item?.singer?.[0]?.mid || '').trim()
  const picUrl =
    albumMid && albumName && albumName !== '空'
      ? `https://y.gtimg.cn/music/photo_new/T002R500x500M000${albumMid}.jpg`
      : firstSingerMid
        ? `https://y.gtimg.cn/music/photo_new/T001R500x500M000${firstSingerMid}.jpg`
        : null

  return {
    id: 'tx_' + identity,
    name: name || '未提供歌名（' + (songId || songmid) + '）',
    singer: singer || '未知歌手',
    source: 'tx',
    interval: interval || null,
    meta: {
      songId: songId || songmid, songmid, albumName, albumId: albumMid, albumMid,
      strMediaMid, picUrl, qualitys, _qualitys,
      qqCatalogOnly: !songmid, qqMissingName: !name,
    },
  }
}

async function fetchQqPlaylistViaMusicu(
  playlistId: string,
  onProgress?: (loaded: number, total: number) => void,
): Promise<{
  name: string
  author: string
  cover: string
  desc: string
  totalReported: number
  incomplete: boolean
  rowNumbers: number[]
  rawSongs: any[]
}> {
  const numId = Number(playlistId)
  if (!Number.isSafeInteger(numId) || numId <= 0) {
    throw new Error('无效的 QQ 音乐歌单 ID')
  }

  const pageSize = TRACK_PAGE_SIZE
  let offset = 0
  let incomplete = false
  let consecutiveErrors = 0
  const seenPages = new Set<string>()
  let totalReported = 0
  let name = ''
  let author = ''
  let cover = ''
  let desc = ''
  const rawSongs: any[] = []
  const rowNumbers: number[] = []

  async function requestPage(page: number) {
    const res = await tauriApi.httpFetch({
      url: 'https://u.y.qq.com/cgi-bin/musicu.fcg',
      method: 'POST',
      headers: {
        Origin: 'https://y.qq.com',
        Referer: `https://y.qq.com/n/ryqq/playlist/${playlistId}`,
        'User-Agent': QQ_BROWSER_UA,
        'Content-Type': 'application/json',
      },
      body: {
        comm: {
          cv: 4747474,
          ct: 24,
          format: 'json',
          inCharset: 'utf-8',
          outCharset: 'utf-8',
          platform: 'yqq.json',
          needNewCode: 1,
          uin: 0,
        },
        req_1: {
          module: 'music.srfDissInfo.aiDissInfo',
          method: 'uniform_get_Dissinfo',
          param: {
            disstid: numId,
            userinfo: 1,
            tag: 1,
            orderlist: 1,
            song_begin: offset,
            song_num: pageSize,
            onlysonglist: page === 0 ? 0 : 1,
            enc_host_uin: '',
          },
        },
      },
      timeout: page === 0 ? 15000 : 8000,
    })

    const body = JSON.parse(res.bodyText || '{}')
    if (body?.code !== 0 || body?.req_1?.code !== 0 || !body?.req_1?.data) {
      throw new Error('QQ 音乐歌单接口返回异常，请检查歌单是否公开可见')
    }
    return body.req_1.data
  }

  for (let page = 0; page < 400 && offset < (totalReported || 20000); page++) {
    let data
    for (let attempt = 0; attempt < 2; attempt++) {
      data = await requestPage(page).catch(() => null)
      if (Array.isArray(data?.songlist) && (data.songlist.length || !totalReported)) break
    }
    if (!data || !Array.isArray(data.songlist)) {
      if (!page) throw new Error('无法读取 QQ 音乐歌单')
      incomplete = true
      if (!totalReported || ++consecutiveErrors >= 3) break
      offset += pageSize
      continue
    }
    consecutiveErrors = 0
    totalReported = Math.max(totalReported, Number(data.total_song_num) || 0, Number(data.dirinfo?.songnum) || 0)
    if (page === 0) {
      const dirinfo = data.dirinfo || {}
      name = decodeBasicHtmlEntities(dirinfo.title || `QQ音乐歌单 ${playlistId}`)
      author = decodeBasicHtmlEntities(dirinfo.host_nick || '')
      cover = String(dirinfo.picurl || '').trim()
      desc = decodeBasicHtmlEntities(dirinfo.desc || '')
    }

    const batch = Array.isArray(data.songlist) ? data.songlist : []
    if (!batch.length && !totalReported) break
    if (!batch.length) incomplete = true
    const signature = JSON.stringify(batch.map((item: any) => [qqSongKeys(item), item?.title || item?.name, item?.singer]))
    if (batch.length && seenPages.has(signature)) {
      incomplete = true
      break
    }
    seenPages.add(signature)
    for (let i = 0; i < batch.length; i++) rowNumbers.push(offset + i + 1)
    rawSongs.push(...batch)
    onProgress?.(rawSongs.length, Math.max(totalReported, rawSongs.length))
    offset += batch.length || pageSize
  }

  return {
    name: name || `QQ音乐歌单 ${playlistId}`,
    author,
    cover,
    desc,
    totalReported: Math.max(totalReported, rawSongs.length),
    incomplete: incomplete || offset < totalReported,
    rowNumbers,
    rawSongs,
  }
}

async function fetchQqPlaylistViaLegacy(playlistId: string): Promise<{
  name: string
  author: string
  cover: string
  desc: string
  totalReported: number
  rawSongs: any[]
}> {
  const url = `https://c.y.qq.com/qzone/fcg-bin/fcg_ucc_getcdinfo_byids_cp.fcg?type=1&json=1&utf8=1&onlysong=0&new_format=1&disstid=${encodeURIComponent(playlistId)}&loginUin=0&hostUin=0&format=json&inCharset=utf8&outCharset=utf-8&notice=0&platform=yqq.json&needNewCode=0`
  const res = await tauriApi.httpFetch({
    url,
    method: 'GET',
    headers: {
      Origin: 'https://y.qq.com',
      Referer: `https://y.qq.com/n/yqq/playsquare/${playlistId}.html`,
      'User-Agent': QQ_BROWSER_UA,
    },
    timeout: 20000,
  })
  const body = JSON.parse(res.bodyText || '{}')
  const cdlist = Array.isArray(body?.cdlist) ? body.cdlist[0] : null
  if (body?.code !== 0 || !cdlist) {
    throw new Error('获取 QQ 音乐歌单失败，请确认歌单存在且未设为私密')
  }
  const rawSongs = Array.isArray(cdlist.songlist) ? cdlist.songlist : []
  return {
    name: decodeBasicHtmlEntities(cdlist.dissname || `QQ音乐歌单 ${playlistId}`),
    author: decodeBasicHtmlEntities(cdlist.nickname || ''),
    cover: String(cdlist.logo || '').trim(),
    desc: decodeBasicHtmlEntities(cdlist.desc || ''),
    totalReported: Math.max(Number(cdlist.total_song_num) || 0, Number(cdlist.songnum) || 0, rawSongs.length),
    rawSongs,
  }
}

export async function parseQqMusicPlaylist(
  rawInput: string,
  onProgress?: (statusText: string) => void,
): Promise<ParsedQqPlaylist> {
  onProgress?.('正在识别 QQ 音乐歌单链接...')
  const playlistId = await resolveQqPlaylistId(rawInput)

  onProgress?.(`正在从 QQ 音乐曲库解析歌单 #${playlistId}...`)
  let primary: Awaited<ReturnType<typeof fetchQqPlaylistViaMusicu>> | undefined
  let backup: Awaited<ReturnType<typeof fetchQqPlaylistViaLegacy>> | undefined
  try {
    primary = await fetchQqPlaylistViaMusicu(playlistId, (loaded, total) => {
      onProgress?.('已读取 ' + loaded + ' / ' + total + ' 首 QQ 音乐曲目…')
    })
  } catch { /* Try the alternative public playlist response below. */ }
  function readRows(items: any[], numbers?: number[]) {
    const tracks: Array<{ track: MusicInfo; position: number }> = []
    const invalid: QqImportIssue[] = []
    items.forEach((item, i) => {
      const position = numbers?.[i] ?? i + 1
      const track = normalizeQqRawSong(item, playlistId)
      if (track) tracks.push({ track, position })
      else invalid.push({ position, name: '未提供歌名', singer: qqSinger(item),
        reason: item ? '缺少歌名和歌曲编号' : '空记录' })
    })
    return { tracks, invalid }
  }
  const first = readRows(primary?.rawSongs || [], primary?.rowNumbers)
  const unique = new Set(first.tracks.map(row => row.track.id))
  if (!primary || primary.incomplete || unique.size < primary.totalReported || first.tracks.length >= TRACK_PAGE_SIZE || !first.tracks.length ||
      first.tracks.some(({ track }) => track.meta.qqCatalogOnly || track.meta.qqMissingName)) {
    onProgress?.('正在核对另一份 QQ 音乐歌单数据…')
    backup = await fetchQqPlaylistViaLegacy(playlistId).catch(error => {
      if (!primary) throw error
      return undefined
    })
  }
  const fetched = primary || backup
  if (!fetched) throw new Error('无法获取 QQ 音乐歌单')
  const second = readRows(backup?.rawSongs || [])
  const totalReported = Math.max(primary?.totalReported || 0, backup?.totalReported || 0)
  const musics: MusicInfo[] = []
  const positions = new Map<string, number>()
  const ids = new Map<string, number>()
  // A second response can supply a MID for a row that had no identifiers at all.
  const fingerprint = (track: MusicInfo) => JSON.stringify([track.name, track.singer, track.meta.albumName, track.interval])
  const byMetadata = new Map<string, MusicInfo | null>()
  for (const { track } of [...first.tracks, ...second.tracks]) {
    if (track.meta.qqCatalogOnly || track.meta.qqMissingName) continue
    const key = fingerprint(track)
    if (!byMetadata.has(key)) byMetadata.set(key, track)
    else if (byMetadata.get(key)?.id !== track.id) byMetadata.set(key, null)
  }
  // Use the more complete response as the order, then fill gaps by real QQ identifiers.
  const preferBackup = second.tracks.length > first.tracks.length ||
    (second.tracks.length === first.tracks.length && second.invalid.length > first.invalid.length)
  const lists = preferBackup ? [second, first] : [first, second]
  const originalPositions: number[] = []
  const recovered = new Set<number>()
  const duplicates: QqImportIssue[] = []
  for (const list of lists) {
    for (const { track: row, position } of list.tracks) {
      const track = row.meta.songId ? row : byMetadata.get(fingerprint(row)) || row
      const id = String(track.meta.songId || '')
      const numeric = /^[1-9][0-9]*$/.test(id) ? id : ''
      const index = positions.get(track.id) ?? (numeric ? ids.get(numeric) : undefined) ?? musics.length
      const existing = musics[index]
      if (!existing || (existing.meta.qqCatalogOnly && !track.meta.qqCatalogOnly)) {
        if (existing && track.meta.qqMissingName && !existing.meta.qqMissingName) {
          track.name = existing.name
          track.meta.qqMissingName = false
        }
        musics[index] = track
      } else if (existing.meta.qqMissingName && !track.meta.qqMissingName) {
        existing.name = track.name
        existing.meta.qqMissingName = false
      }
      positions.set(track.id, index)
      if (numeric) ids.set(numeric, index)
      if (!existing) {
        originalPositions[index] = position
        if (list !== lists[0]) recovered.add(position)
      } else if (list === lists[0]) {
        const info = row.meta.qqMissingName ? musics[index] : row
        duplicates.push({ position, name: info.name, singer: info.singer,
          reason: '与第 ' + originalPositions[index] + ' 首重复' })
      }
    }
  }
  if (!musics.length && !totalReported) throw new Error('QQ 音乐没有返回可识别的歌曲，请检查歌单是否公开')
  const duplicateCount = duplicates.length
  const missingCount = Math.max(0, totalReported - musics.length - duplicateCount)
  // Ignore a blank row when the other response filled that exact position.
  const invalid = lists[0].invalid.filter(row => !recovered.has(row.position)).slice(0, missingCount)
  const unreturnedCount = missingCount - invalid.length
  const retained: QqImportIssue[] = []
  musics.forEach(({ name, singer, meta }, index) => {
    if (!meta.qqMissingName && !meta.qqCatalogOnly) return
    const reason = meta.qqMissingName && meta.qqCatalogOnly ? '缺歌名和播放编号'
      : meta.qqMissingName ? '缺歌名' : '缺播放编号'
    retained.push({ position: originalPositions[index], name, singer, reason })
  })
  return {
    id: playlistId, name: fetched.name, author: fetched.author, cover: fetched.cover, desc: fetched.desc,
    totalReported: Math.max(totalReported, musics.length + duplicateCount), musics, missingCount, duplicateCount,
    duplicates, invalid, retained, unreturnedCount,
    catalogCount: musics.filter(track => track.meta.qqCatalogOnly).length,
    incomplete: missingCount > 0 || !!(primary?.incomplete && !backup && primary.totalReported === primary.rawSongs.length),
  }
}

// ==================== NetEase Cloud Music (wy) Native Playlist Parser ====================

export interface ParsedWyPlaylist extends Omit<ParsedQqPlaylist, 'catalogCount'> {
  catalogCount: number
}

function extractWyPlaylistId(rawInput: string): string {
  const text = String(rawInput || '').trim()
  if (!text) throw new Error('请输入网易云音乐歌单链接或歌单 ID')
  const direct = text.match(/^\d{5,15}$/)?.[0]
    || text.match(/[?&]id=(\d{5,15})(?:&|#|$)/i)?.[1]
    || text.match(/\/playlist\/(\d{5,15})/i)?.[1]
  if (!direct) throw new Error('未识别到有效的网易云音乐歌单链接或数字 ID')
  return direct
}

function normalizeWyRawSong(raw: any, playlistId: string): MusicInfo | null {
  const track = raw || {}
  const songmid = String(track.songmid ?? track.id ?? '').trim()
  const name = String(track.name || '').trim()
  const singer = String(track.singer || '未知歌手').trim()
  if (!songmid && !name) return null
  const music = normalizeSdkMusic({
    ...track,
    source: 'wy',
    songmid: songmid || `catalog_${playlistId}_${name}_${singer}`,
    img: track.img || track.meta?.picUrl || '',
    albumName: track.albumName || track.meta?.albumName || '',
    albumId: track.albumId || track.meta?.albumId || '',
  }, 'wy')
  music.meta.wyPlaylistId = playlistId
  return music
}

export async function parseWyMusicPlaylist(
  rawInput: string,
  onProgress?: (statusText: string) => void,
): Promise<ParsedWyPlaylist> {
  const playlistId = extractWyPlaylistId(rawInput)
  await initMusicSdk()
  const api = (musicSdk as any).wy?.songList
  if (!api?.getListDetail) throw new Error('网易云音乐歌单接口不可用')

  onProgress?.(`正在从网易云音乐解析歌单 #${playlistId}...`)
  const rows: MusicInfo[] = []
  let info: any = null
  let total = 0
  let incomplete = false
  const seenPages = new Set<string>()
  for (let page = 1; page <= 100; page++) {
    let result: any
    try {
      result = await api.getListDetail(playlistId, page)
    } catch (error) {
      if (!rows.length) throw new Error(`获取网易云音乐歌单失败：${error instanceof Error ? error.message : String(error)}`)
      incomplete = true
      break
    }
    info ||= result?.info || {}
    total = Math.max(total, Number(result?.total) || 0)
    const list = Array.isArray(result?.list) ? result.list : []
    const signature = JSON.stringify(list.map((item: any) => [item?.songmid, item?.name, item?.singer]))
    if (!list.length || seenPages.has(signature)) break
    seenPages.add(signature)
    for (const raw of list) {
      const track = normalizeWyRawSong(raw, playlistId)
      if (track) rows.push(track)
    }
    onProgress?.(`已读取 ${rows.length} / ${Math.max(total, rows.length)} 首网易云曲目…`)
    if (rows.length >= total || list.length < Number(result?.limit || 1000)) break
  }

  if (!rows.length && !total) throw new Error('网易云音乐没有返回可识别的歌曲，请检查歌单是否公开')
  const musics: MusicInfo[] = []
  const duplicates: QqImportIssue[] = []
  const ids = new Map<string, number>()
  rows.forEach((track, index) => {
    const existing = ids.get(track.id)
    if (existing !== undefined) {
      duplicates.push({ position: index + 1, name: track.name, singer: track.singer, reason: `与第 ${existing + 1} 首重复` })
      return
    }
    ids.set(track.id, musics.length)
    musics.push(track)
  })
  const missingCount = Math.max(0, total - musics.length - duplicates.length)
  return {
    id: playlistId,
    name: String(info?.name || `网易云歌单 ${playlistId}`),
    author: String(info?.author || ''),
    cover: String(info?.img || ''),
    desc: String(info?.desc || ''),
    totalReported: Math.max(total, rows.length),
    musics,
    duplicateCount: duplicates.length,
    missingCount,
    catalogCount: 0,
    duplicates,
    invalid: [],
    retained: [],
    unreturnedCount: missingCount,
    incomplete: incomplete || missingCount > 0,
  }
}
