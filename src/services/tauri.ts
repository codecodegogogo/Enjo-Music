import { invoke } from '@tauri-apps/api/core'
import { listen, type UnlistenFn } from '@tauri-apps/api/event'
import type { DesktopLyricSyncPayload } from '@/core/desktopLyric'
import type {
  AppInfo,
  DownloadTask,
  LegacyImportReport,
  LyricInfo,
  MusicInfo,
  OpenApiRuntimeStatus,
  UserApiScript,
  UserApiSummary,
  UserListRecord,
} from '@/types/lx'

export interface HttpFetchRequestPayload {
  id?: string
  url: string
  method?: string
  headers?: Record<string, unknown>
  body?: unknown
  form?: Record<string, unknown>
  formData?: Record<string, unknown>
  timeout?: number
  followRedirect?: boolean
  binary?: boolean
}

export interface HttpFetchResponsePayload {
  statusCode: number
  statusMessage: string
  headers: Record<string, string>
  bodyText: string
  rawBase64: string
  finalUrl: string
}

export interface PlayerStatusSnapshotPayload {
  status: string
  name: string
  singer: string
  albumName: string
  lyricLineText: string
  duration: number
  progress: number
  playbackRate: number
  picUrl: string
  lyric: string
  tlyric: string
  rlyric: string
  lxlyric: string
  volume: number
  isMute: boolean
}

export interface CacheStatsPayload {
  urlCount: number
  lyricCount: number
  otherSourceCount: number
  dbSizeBytes: number
}

export interface BackupRestoreReportPayload {
  listsRestored: number
  musicsRestored: number
  skippedLocal: number
}

export interface SettingsBackupRestoreReportPayload {
  restoredCount: number
  skippedCount: number
  warnings?: string[]
}

export interface UnifiedBackupExportReportPayload {
  settingsCount: number
  musicsCount: number
}

export interface UnifiedBackupRestoreReportPayload {
  settingsRestored: number
  settingsSkipped: number
  settingsIncluded: boolean
  settingsWarnings?: string[]
  listsRestored: number
  musicsRestored: number
  skippedLocal: number
  playlistsIncluded: boolean
}

export interface TrayMenuStatePayload {
  status: 'idle' | 'loading' | 'playing' | 'paused' | 'error'
  songName: string
  singer: string
  picUrl: string
  hasMusic: boolean
  isLoved: boolean
  playMode: 'listLoop' | 'singleLoop' | 'random' | 'list'
  volume: number
  isMute: boolean
  desktopLyricOpen: boolean
  desktopLyricLocked: boolean
  resolvedTheme: 'dark' | 'light'
  accentColor: string
}

export function isTauriRuntime(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window
}

export const tauriApi = {
  getAppInfo: () => invoke<AppInfo>('get_app_info'),
  getSettings: () => invoke<Record<string, unknown>>('get_settings'),
  getVisualPerformancePolicy: () => invoke<boolean | null>('get_visual_performance_policy'),
  updateSettings: (patch: Record<string, unknown>) =>
    invoke<Record<string, unknown>>('update_settings', { patch }),
  getLaunchAtLogin: () => invoke<boolean>('get_launch_at_login'),
  getAppData: <T = unknown>(key: string) => invoke<T | null>('get_app_data', { key }),
  usageAgreementStatus: () => invoke<{ accepted: boolean; version: string; remainingMs: number }>('usage_agreement_status'),
  usageAgreementAccept: (agreementVersion: string) => invoke<void>('usage_agreement_accept', { agreementVersion }),
  getPlaybackSession: () => invoke<unknown>('get_playback_session'),
  cachePlaybackCover: (url: string) => invoke<string>('cache_playback_cover', { url }),
  savePlaybackSession: (snapshot: string) => invoke<void>('save_playback_session', { snapshot }),
  playbackSessionExitReady: () => invoke<void>('playback_session_exit_ready'),
  setAppData: (key: string, value: unknown) => invoke<void>('set_app_data', { key, value }),

  // HTTP Bridge
  httpFetch: (request: HttpFetchRequestPayload) =>
    invoke<HttpFetchResponsePayload>('lx_http_fetch', { request }),
  httpCancel: (id: string) => invoke<void>('lx_http_cancel', { id }),

  // UserAPI
  userApiList: () => invoke<UserApiSummary[]>('user_api_list'),
  userApiGetScript: (id: string) => invoke<UserApiScript | null>('user_api_get_script', { id }),
  userApiImportText: (script: string) => invoke<UserApiSummary>('user_api_import_text', { script }),
  userApiUpdateText: (id: string, script: string) =>
    invoke<UserApiSummary>('user_api_update_text', { id, script }),
  userApiImportFile: (path: string) => invoke<UserApiSummary>('user_api_import_file', { path }),
  userApiImportUrl: (url: string) => invoke<UserApiSummary>('user_api_import_url', { url }),
  userApiRemove: (ids: string[]) => invoke<void>('user_api_remove', { ids }),

  // SQLite DB
  dbGetUserLists: () => invoke<UserListRecord[]>('db_get_user_lists'),
  dbCreateUserList: (list: UserListRecord) => invoke<void>('db_create_user_list', { list }),
  dbRenameUserList: (id: string, name: string) => invoke<void>('db_rename_user_list', { id, name }),
  dbDeleteUserList: (id: string) => invoke<void>('db_delete_user_list', { id }),
  dbGetListMusics: async (listId: string, isCurrent = () => true) => {
    const tracks: MusicInfo[] = []
    const limit = 100
    while (isCurrent()) {
      const page = await invoke<MusicInfo[]>('db_get_list_musics', { listId, offset: tracks.length, limit })
      if (!isCurrent()) return []
      tracks.push(...page)
      if (page.length < limit) break
      await new Promise(resolve => setTimeout(resolve, 0))
    }
    return tracks
  },
  dbGetListCovers: (listId: string) => invoke<string[]>('db_get_list_covers', { listId }),
  dbGetLoveIds: () => invoke<string[]>('db_get_love_ids'),
  dbGetListMusicCounts: () => invoke<Record<string, number>>('db_get_list_music_counts'),
  dbAddListMusics: (listId: string, musics: MusicInfo[], addToTop = false) =>
    invoke<void>('db_add_list_musics', { listId, musics, addToTop }),
  dbRemoveListMusics: (listId: string, ids: string[]) =>
    invoke<void>('db_remove_list_musics', { listId, ids }),
  dbClearListMusics: (listId: string) => invoke<void>('db_clear_list_musics', { listId }),

  dbGetMusicUrl: (id: string) => invoke<string | null>('db_get_music_url', { id }),
  dbSaveMusicUrl: (id: string, url: string) => invoke<void>('db_save_music_url', { id, url }),
  dbClearMusicUrls: () => invoke<void>('db_clear_music_urls'),

  dbGetLyric: (id: string) => invoke<LyricInfo | null>('db_get_lyric', { id }),
  dbSaveLyric: (id: string, source: string, info: LyricInfo) =>
    invoke<void>('db_save_lyric', { id, source, info }),
  dbClearLyrics: () => invoke<void>('db_clear_lyrics'),

  dbGetOtherSource: (sourceId: string) =>
    invoke<MusicInfo[]>('db_get_other_source', { sourceId }),
  dbSaveOtherSource: (sourceId: string, musics: MusicInfo[]) =>
    invoke<void>('db_save_other_source', { sourceId, musics }),
  getCacheStats: () => invoke<CacheStatsPayload>('get_cache_stats'),

  // Backup & WebDAV
  runAutoBackup: (target: 'local' | 'webdav', stamp: string) =>
    invoke<string>('run_auto_backup', { target, stamp }),
  backupExportSettingsFile: (path: string) =>
    invoke<number>('backup_export_settings_file', { path }),
  backupImportSettingsFile: (path: string) =>
    invoke<SettingsBackupRestoreReportPayload>('backup_import_settings_file', { path }),
  backupWebdavUploadSettings: (url: string, username: string, password: string) =>
    invoke<number>('backup_webdav_upload_settings', { url, username, password }),
  backupWebdavDownloadSettings: (url: string, username: string, password: string) =>
    invoke<SettingsBackupRestoreReportPayload>('backup_webdav_download_settings', {
      url,
      username,
      password,
    }),
  backupExportFile: (path: string) => invoke<number>('backup_export_file', { path }),
  backupImportFile: (path: string, overwrite: boolean) =>
    invoke<BackupRestoreReportPayload>('backup_import_file', { path, overwrite }),
  backupWebdavTest: (url: string, username: string, password: string) =>
    invoke<string>('backup_webdav_test', { url, username, password }),
  backupWebdavUpload: (url: string, username: string, password: string) =>
    invoke<number>('backup_webdav_upload', { url, username, password }),
  backupWebdavDownload: (url: string, username: string, password: string, overwrite: boolean) =>
    invoke<BackupRestoreReportPayload>('backup_webdav_download', {
      url,
      username,
      password,
      overwrite,
    }),
  backupExportBundleFile: (path: string, includeSettings: boolean, includePlaylists: boolean) =>
    invoke<UnifiedBackupExportReportPayload>('backup_export_bundle_file', {
      path,
      includeSettings,
      includePlaylists,
    }),
  backupImportBundleFile: (
    path: string,
    includeSettings: boolean,
    includePlaylists: boolean,
    overwrite: boolean,
  ) =>
    invoke<UnifiedBackupRestoreReportPayload>('backup_import_bundle_file', {
      path,
      includeSettings,
      includePlaylists,
      overwrite,
    }),
  backupWebdavUploadBundle: (
    url: string,
    username: string,
    password: string,
    includeSettings: boolean,
    includePlaylists: boolean,
  ) =>
    invoke<UnifiedBackupExportReportPayload>('backup_webdav_upload_bundle', {
      url,
      username,
      password,
      includeSettings,
      includePlaylists,
    }),
  backupWebdavDownloadBundle: (
    url: string,
    username: string,
    password: string,
    includeSettings: boolean,
    includePlaylists: boolean,
    overwrite: boolean,
    autoFile?: string,
  ) =>
    invoke<UnifiedBackupRestoreReportPayload>('backup_webdav_download_bundle', {
      autoFile,
      url,
      username,
      password,
      includeSettings,
      includePlaylists,
      overwrite,
    }),

  importLegacyLxData: (customDir?: string) =>
    invoke<LegacyImportReport>('import_legacy_lx_data', { customDir: customDir || null }),

  // Downloads
  downloadGetList: () => invoke<DownloadTask[]>('download_get_list'),
  downloadStart: (payload: {
    task: DownloadTask
    lyric?: string | null
    picUrl?: string | null
    writeLrc: boolean
    writeTags: boolean
    embedLyric: boolean
    embedPic: boolean
  }) => invoke<void>('download_start', { payload }),
  downloadPause: (id: string) => invoke<void>('download_pause', { id }),
  downloadRemove: (ids: string[], deleteFile = false) =>
    invoke<void>('download_remove', { ids, deleteFile }),

  // Local Music
  scanLocalMusic: (dir: string) => invoke<MusicInfo[]>('scan_local_music', { dir }),
  getLocalMusicCover: (path: string) => invoke<string | null>('get_local_music_cover', { path }),
  getLocalMusicLyric: (path: string) => invoke<string | null>('get_local_music_lyric', { path }),
  revealFileInFolder: (path: string) => invoke<void>('reveal_file_in_folder', { path }),
  deleteLocalMusicFile: (path: string) => invoke<void>('delete_local_music_file', { path }),
  checkLocalFileExists: (path: string) => invoke<boolean>('check_local_file_exists', { path }),

  // OpenAPI & Window & Desktop Lyric
  openApiUpdateStatus: (snapshot: PlayerStatusSnapshotPayload) =>
    invoke<void>('openapi_update_status', { snapshot }),
  openApiGetStatus: () => invoke<OpenApiRuntimeStatus>('openapi_get_status'),
  openApiSetServer: (enable: boolean, port: number, bindLan: boolean) =>
    invoke<OpenApiRuntimeStatus>('openapi_set_server', { enable, port, bindLan }),

  desktopLyricSync: (payload: DesktopLyricSyncPayload) =>
    invoke<void>('desktop_lyric_sync', { payload }),
  desktopLyricGetLatest: () => invoke<DesktopLyricSyncPayload | null>('desktop_lyric_get_latest'),
  setDesktopLyricUnlockZone: (x: number, y: number, width: number, height: number) =>
    invoke<void>('set_desktop_lyric_unlock_zone', { x, y, width, height }),
  resetDesktopLyricBounds: () =>
    invoke<Record<string, unknown>>('reset_desktop_lyric_bounds'),
  openDesktopLyricSettings: () => invoke<void>('open_desktop_lyric_settings'),
  toggleDesktopLyric: (show: boolean) => invoke<boolean>('toggle_desktop_lyric', { show }),
  setDesktopLyricLock: (locked: boolean) => invoke<void>('set_desktop_lyric_lock', { locked }),
  setVibrancyMode: (mode: string, isDark: boolean) =>
    invoke<void>('set_vibrancy_mode', { mode, isDark }),

  // Custom System Tray Menu Window
  trayMenuSync: (payload: TrayMenuStatePayload) =>
    invoke<void>('tray_menu_sync', { payload }),
  trayMenuGetLatest: () => invoke<TrayMenuStatePayload | null>('tray_menu_get_latest'),
  trayMenuHide: () => invoke<void>('tray_menu_hide'),
  trayMenuAction: (action: string, payload?: Record<string, unknown>) =>
    invoke<void>('tray_menu_action', { action, payload: payload ?? {} }),
  trayOpenSettings: () => invoke<void>('tray_open_settings'),
  trayShowMain: () => invoke<void>('tray_show_main'),
  trayQuitApp: () => invoke<void>('tray_quit_app'),
  windowShowMain: () => invoke<void>('window_show_main'),

  listenEvent: <T>(eventName: string, handler: (payload: T) => void): Promise<UnlistenFn> =>
    listen<T>(eventName, (e) => handler(e.payload)),
}
