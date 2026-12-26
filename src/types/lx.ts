export type OnlineSourceId = 'kw' | 'kg' | 'tx' | 'wy' | 'mg'
export type MusicSourceId = OnlineSourceId | 'local'
export type SearchSourceId = 'all' | OnlineSourceId
export type PlayMode = 'listLoop' | 'random' | 'list' | 'singleLoop' | 'none'

export interface QualityItem {
  type: string
  size?: string
  hash?: string
}

export interface MusicMeta {
  songId?: string | number
  albumName?: string
  albumId?: string | number
  picUrl?: string | null
  qualitys?: QualityItem[]
  _qualitys?: Record<string, QualityItem>
  hash?: string
  strMediaMid?: string
  songmid?: string | number
  copyrightId?: string | number
  lrcUrl?: string
  mrcUrl?: string
  trcUrl?: string
  filePath?: string
  ext?: string
  [key: string]: unknown
}

export interface MusicInfo {
  id: string
  name: string
  singer: string
  source: MusicSourceId
  interval: string | null
  meta: MusicMeta
}

export interface UserListRecord {
  id: string
  name: string
  source?: string | null
  sourceListId?: string | null
  position: number
  locationUpdateTime?: number | null
}

export interface LyricInfo {
  lyric: string
  tlyric?: string | null
  rlyric?: string | null
  lxlyric?: string | null
}

export interface DownloadTask {
  id: string
  isComplate: boolean
  status: 'waiting' | 'run' | 'pause' | 'completed' | 'error' | string
  statusText: string
  progressDownloaded: number
  progressTotal: number
  speed?: number
  url?: string | null
  quality: string
  ext: string
  fileName: string
  filePath: string
  musicInfo: MusicInfo
  position: number
}

export interface UserApiSummary {
  id: string
  name: string
  description: string
  version: string
  author: string
  homepage: string
  allowShowUpdateAlert: boolean
}

export interface UserApiScript extends UserApiSummary {
  script: string
}

export interface AppInfo {
  version: string
  dataDir: string
  dbPath: string
  defaultDownloadDir: string
  legacyLxDir: string | null
  platform: string
}

export interface LegacyImportReport {
  listsImported: number
  musicsImported: number
  lyricsImported: number
  dislikesImported: number
  userApisImported: number
  sourceDir: string
}

export interface OpenApiRuntimeStatus {
  running: boolean
  address: string
  port: number
  bindLan: boolean
}

export interface SongListItem {
  id: string
  name: string
  author?: string
  img?: string
  play_count?: string | number
  total?: number
  desc?: string
  time?: string
  source: OnlineSourceId
}

export interface LeaderboardItem {
  id: string
  name: string
  bangid: string
  source: OnlineSourceId
}

export const SOURCE_META: Record<
  OnlineSourceId,
  { name: string; short: string; color: string; badgeClass: string }
> = {
  kw: {
    name: '酷我音乐',
    short: 'KW',
    color: '#d97706',
    badgeClass: 'bg-amber-500/12 text-amber-600 dark:text-amber-400 border-amber-500/20',
  },
  kg: {
    name: '酷狗音乐',
    short: 'KG',
    color: '#2563eb',
    badgeClass: 'bg-blue-500/12 text-blue-600 dark:text-blue-400 border-blue-500/20',
  },
  tx: {
    name: 'QQ 音乐',
    short: 'TX',
    color: '#059669',
    badgeClass: 'bg-emerald-500/12 text-emerald-600 dark:text-emerald-400 border-emerald-500/20',
  },
  wy: {
    name: '网易云音乐',
    short: 'WY',
    color: '#e11d48',
    badgeClass: 'bg-rose-500/12 text-rose-600 dark:text-rose-400 border-rose-500/20',
  },
  mg: {
    name: '咪咕音乐',
    short: 'MG',
    color: '#db2777',
    badgeClass: 'bg-pink-500/12 text-pink-600 dark:text-pink-400 border-pink-500/20',
  },
}

export const ONLINE_SOURCES: OnlineSourceId[] = ['kw', 'kg', 'tx', 'wy', 'mg']
