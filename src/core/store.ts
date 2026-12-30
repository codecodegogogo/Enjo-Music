import { reactive, watch } from 'vue'
import { tauriApi, isTauriRuntime, type TrayMenuStatePayload } from '@/services/tauri'
import { userApi } from '@/shims/store-bridge'
import { filterFileName } from '@/shims/utils-index'
import type {
  AppInfo,
  DownloadTask,
  LegacyImportReport,
  MusicInfo,
  OpenApiRuntimeStatus,
  PlayMode,
  SearchSourceId,
  UserApiSummary,
  UserListRecord,
} from '@/types/lx'
import {
  resolveLyric,
  resolveMusicUrl,
  resolvePic,
  setLocalDownloadProviders,
  setPreferLocalDownload,
  type QualityMissingBehavior,
} from './music'
import { player, playerState } from './player'
import { startPlaybackSession } from './playbackSession'
import { initializeVisualPerformance, visualEffectsLimited } from './visualPerformance'
import { setExplorationBlocked } from './explorationFeedback'
import { userApiSandbox } from './userApi/sandbox'

export type NavTab =
  | 'recommend'
  | 'statistics'
  | 'search'
  | 'discover'
  | 'leaderboard'
  | 'recent'
  | 'local'
  | 'playlist'
  | 'download'
  | 'settings'
export type SettingsTab =
  | 'source'
  | 'playlist'
  | 'appearance'
  | 'lyric'
  | 'playback'
  | 'download'
  | 'shortcuts'
  | 'advanced'
  | 'about'
export type ThemeMode = 'auto' | 'dark' | 'light'
export type UiStyle = 'classic' | 'liquid-glass'
export type SidebarToggleableId =
  | 'recommend'
  | 'statistics'
  | 'discover'
  | 'leaderboard'
  | 'love'
  | 'recent'
  | 'local'
  | 'default'

export const SIDEBAR_TOGGLEABLE_IDS: readonly SidebarToggleableId[] = [
  'recommend',
  'statistics',
  'discover',
  'leaderboard',
  'love',
  'recent',
  'local',
  'default',
] as const

export interface HeaderBackAction {
  label?: string
  onBack: () => void
}

export interface ToastItem {
  id: number
  type: 'success' | 'error' | 'info'
  message: string
  actionLabel?: string
  onAction?: () => void | Promise<void>
}

export interface PersistentNotice {
  id: number
  type: 'error' | 'warning' | 'info'
  title: string
  message: string
  scope: 'playback' | 'source' | 'general'
  actionLabel?: string
  actionTab?: NavTab
}

export const ACCENT_COLOR_PRESETS = [
  { id: '', label: '默认绯红', color: '#fa233b', darkHover: '#ff4257', lightHover: '#e0162d' },
  { id: '#10b981', label: '翡翠森绿', color: '#10b981', darkHover: '#34d399', lightHover: '#059669' },
  { id: '#3b82f6', label: '晴空湛蓝', color: '#3b82f6', darkHover: '#60a5fa', lightHover: '#2563eb' },
  { id: '#8b5cf6', label: '星夜紫罗兰', color: '#8b5cf6', darkHover: '#a78bfa', lightHover: '#7c3aed' },
  { id: '#f59e0b', label: '琥珀暖阳', color: '#f59e0b', darkHover: '#fbbf24', lightHover: '#d97706' },
  { id: '#ec4899', label: '樱花粉黛', color: '#ec4899', darkHover: '#f472b6', lightHover: '#db2777' },
] as const

export const appStore = reactive({
  ready: false,
  activeTab: 'discover' as NavTab,
  settingsTab: 'source' as SettingsTab,
  headerBackActions: {} as Partial<Record<NavTab, HeaderBackAction>>,
  searchQuery: '',
  searchSource: 'all' as SearchSourceId,
  searchTriggerSeq: 0,
  searchHistory: [] as string[],

  appInfo: null as AppInfo | null,
  settings: {} as Record<string, any>,
  theme: 'auto' as ThemeMode,
  resolvedTheme: 'dark' as 'dark' | 'light',
  uiStyle: 'liquid-glass' as UiStyle,
  vibrancy: 'mica' as 'mica' | 'acrylic' | 'none',
  reduceEffects: false,
  accentColor: '',
  showSidebarSource: true,
  localMusicMatch: false,
  preferLocalDownload: false,
  hideColumns: [] as string[],
  sidebarHideItems: [] as SidebarToggleableId[],

  userLists: [] as UserListRecord[],
  listCounts: {} as Record<string, number>,
  playlistCovers: {} as Record<string, string>,
  playlistDescs: {} as Record<string, string>,
  playlistAutoCovers: {} as Record<string, string[]>,
  activeListId: 'default',
  activeListMusics: [] as MusicInfo[],
  playlistLoading: false,
  loveIds: new Set<string>(),

  userApiList: [] as UserApiSummary[],
  activeUserApiId: '',
  userApiLoading: false,

  downloads: [] as DownloadTask[],
  recentPlays: [] as MusicInfo[],
  localMusicDirs: [] as string[],
  localMusics: [] as MusicInfo[],
  localMusicScanning: false,
  openApiStatus: {
    running: false,
    address: '',
    port: 23330,
    bindLan: false,
  } as OpenApiRuntimeStatus,

  desktopLyricOpen: false,
  desktopLyricLocked: false,
  showPlayDetail: false,
  showQueueDrawer: false,
  addToListTarget: null as MusicInfo[] | null,

  toasts: [] as ToastItem[],
  persistentNotice: null as PersistentNotice | null,
})

export function setHeaderBackAction(tab: NavTab, action: HeaderBackAction | null) {
  if (action) {
    appStore.headerBackActions[tab] = action
  } else {
    delete appStore.headerBackActions[tab]
  }
}

let toastSeq = 0
let noticeSeq = 0

export function setPersistentNotice(notice: Omit<PersistentNotice, 'id'>) {
  appStore.persistentNotice = {
    id: ++noticeSeq,
    ...notice,
  }
}

export function dismissPersistentNotice() {
  appStore.persistentNotice = null
}

export function clearPersistentNotice(scope?: PersistentNotice['scope']) {
  if (!appStore.persistentNotice) return
  if (!scope || appStore.persistentNotice.scope === scope) {
    appStore.persistentNotice = null
  }
}

export function pushToast(type: 'success' | 'error' | 'info', message: string, action?: Pick<ToastItem, 'actionLabel' | 'onAction'>) {
  if (type === 'error') {
    const isSourceErr = /自定义音源|音源|脚本|播放链接|音频加载失败|无法获取该歌曲|未启用支持该平台/.test(
      message,
    )
    setPersistentNotice({
      type: 'error',
      title: isSourceErr ? '音源 / 播放提示' : '操作失败',
      message,
      scope: /自定义音源|音源启动/.test(message) ? 'source' : isSourceErr ? 'playback' : 'general',
      actionLabel: isSourceErr ? '检查音源' : undefined,
      actionTab: isSourceErr ? 'settings' : undefined,
    })
    return
  }
  const id = ++toastSeq
  appStore.toasts.push({ id, type, message, ...action })
  setTimeout(() => {
    const idx = appStore.toasts.findIndex((t) => t.id === id)
    if (idx >= 0) appStore.toasts.splice(idx, 1)
  }, action ? 6500 : 3600)
}

export async function changeExplorationFeedback(music: MusicInfo, blocked: boolean) {
  try {
    if (!await setExplorationBlocked(music, blocked)) return
    if (!blocked) { pushToast('success', '已解除歌曲屏蔽'); return }
    pushToast('success', '已屏蔽这首歌', {
      actionLabel: '撤销',
      onAction: async () => {
        await setExplorationBlocked(music, false)
        pushToast('success', '已撤销屏蔽')
      },
    })
    void player.excludeExplorationSong(music).catch(() => pushToast('error', '切换歌曲失败，请手动切换'))
  } catch { pushToast('error', '歌曲屏蔽记录保存失败，请重试') }
}

let systemThemeMedia: MediaQueryList | null = null

export function normalizeThemeMode(raw: unknown): ThemeMode {
  if (raw === 'light' || raw === 'dark' || raw === 'auto') return raw
  return 'auto'
}

export function normalizeUiStyle(raw: unknown): UiStyle {
  if (raw === 'classic' || raw === 'liquid-glass') return raw
  return 'liquid-glass'
}

export function applyUiStyleToDom(style: UiStyle) {
  appStore.uiStyle = style
  if (typeof document !== 'undefined') {
    document.documentElement.classList.toggle('ui-liquid-glass', style === 'liquid-glass')
    document.documentElement.dataset.uiStyle = style
  }
}

export async function setUiStyle(style: UiStyle) {
  const normalized = normalizeUiStyle(style)
  applyUiStyleToDom(normalized)
  await updateSetting({ 'common.uiStyle': normalized })
}

export function resolveSystemTheme(): 'dark' | 'light' {
  if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
    return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
  }
  return 'dark'
}

function hexToRgbTuple(hex: string): [number, number, number] | null {
  const cleaned = hex.trim().replace(/^#/, '')
  if (!/^[0-9a-fA-F]{6}$/.test(cleaned)) return null
  return [
    parseInt(cleaned.slice(0, 2), 16),
    parseInt(cleaned.slice(2, 4), 16),
    parseInt(cleaned.slice(4, 6), 16),
  ]
}

export function applyAccentColorToDom(color: string) {
  appStore.accentColor = color || ''
  const root = document.documentElement
  const trimmed = (color || '').trim()
  if (!trimmed) {
    root.style.removeProperty('--ms-accent')
    root.style.removeProperty('--ms-accent-hover')
    root.style.removeProperty('--ms-accent-soft')
    root.style.removeProperty('--ms-accent-ring')
    return
  }
  const rgb = hexToRgbTuple(trimmed)
  if (!rgb) return
  const [r, g, b] = rgb
  const preset = ACCENT_COLOR_PRESETS.find((p) => p.id.toLowerCase() === trimmed.toLowerCase())
  const hover = preset
    ? appStore.resolvedTheme === 'dark'
      ? preset.darkHover
      : preset.lightHover
    : trimmed
  root.style.setProperty('--ms-accent', trimmed)
  root.style.setProperty('--ms-accent-hover', hover)
  root.style.setProperty(
    '--ms-accent-soft',
    `rgba(${r}, ${g}, ${b}, ${appStore.resolvedTheme === 'dark' ? '0.18' : '0.12'})`,
  )
  root.style.setProperty(
    '--ms-accent-ring',
    `rgba(${r}, ${g}, ${b}, ${appStore.resolvedTheme === 'dark' ? '0.42' : '0.28'})`,
  )
}

export function applyReduceEffectsToDom(reduce: boolean) {
  appStore.reduceEffects = reduce
  document.documentElement.classList.toggle('reduce-effects', reduce)
}

export function applyThemeToDom(theme: ThemeMode, syncVibrancy = true) {
  appStore.theme = theme
  const resolved = theme === 'auto' ? resolveSystemTheme() : theme
  appStore.resolvedTheme = resolved
  document.documentElement.classList.toggle('dark', resolved === 'dark')
  document.documentElement.classList.toggle('light', resolved === 'light')
  document.documentElement.style.colorScheme = resolved
  applyAccentColorToDom(appStore.accentColor)
  if (syncVibrancy && isTauriRuntime()) {
    const effective = appStore.reduceEffects ? 'none' : appStore.vibrancy
    void tauriApi.setVibrancyMode(effective, resolved === 'dark').catch(() => {})
  }
}

export function ensureSystemThemeListener() {
  if (systemThemeMedia || typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return
  }
  systemThemeMedia = window.matchMedia('(prefers-color-scheme: dark)')
  const handleChange = () => {
    if (appStore.theme === 'auto') {
      applyThemeToDom('auto', true)
    }
  }
  if (typeof systemThemeMedia.addEventListener === 'function') {
    systemThemeMedia.addEventListener('change', handleChange)
  } else if (typeof systemThemeMedia.addListener === 'function') {
    systemThemeMedia.addListener(handleChange)
  }
}

export async function setThemeMode(mode: ThemeMode) {
  applyThemeToDom(mode, false)
  await updateSetting({ 'common.theme': mode })
}

// ==================== Search History ====================

const SEARCH_HISTORY_KEY = 'search_history'

export async function loadSearchHistory() {
  if (!isTauriRuntime()) return
  try {
    const saved = await tauriApi.getAppData<string[]>(SEARCH_HISTORY_KEY)
    if (Array.isArray(saved)) {
      const maxLen = Math.max(0, Number(appStore.settings['common.maxHistoryLength'] ?? 30))
      appStore.searchHistory = saved
        .filter((item) => typeof item === 'string' && item.trim().length > 0)
        .slice(0, maxLen)
    }
  } catch {
    // ignore
  }
}

export function recordSearchHistory(keyword: string) {
  const q = keyword.trim()
  if (!q) return
  const maxLen = Math.max(0, Number(appStore.settings['common.maxHistoryLength'] ?? 30))
  if (maxLen === 0) {
    if (appStore.searchHistory.length > 0) {
      appStore.searchHistory = []
      if (isTauriRuntime()) void tauriApi.setAppData(SEARCH_HISTORY_KEY, []).catch(() => {})
    }
    return
  }
  const deduped = [q, ...appStore.searchHistory.filter((item) => item !== q)].slice(0, maxLen)
  appStore.searchHistory = deduped
  if (isTauriRuntime()) {
    void tauriApi.setAppData(SEARCH_HISTORY_KEY, deduped).catch(() => {})
  }
}

export function removeSearchHistoryItem(keyword: string) {
  appStore.searchHistory = appStore.searchHistory.filter((item) => item !== keyword)
  if (isTauriRuntime()) {
    void tauriApi.setAppData(SEARCH_HISTORY_KEY, appStore.searchHistory).catch(() => {})
  }
}

export function clearSearchHistory() {
  appStore.searchHistory = []
  if (isTauriRuntime()) {
    void tauriApi.setAppData(SEARCH_HISTORY_KEY, []).catch(() => {})
  }
}

// ==================== Sync Reactive Settings Helper ====================

function syncDerivedStateFromSettings(settings: Record<string, any>) {
  if ('common.uiStyle' in settings) {
    applyUiStyleToDom(normalizeUiStyle(settings['common.uiStyle']))
  }
  if ('common.vibrancy' in settings) {
    appStore.vibrancy = (settings['common.vibrancy'] || 'mica') as 'mica' | 'acrylic' | 'none'
  }
  if ('common.reduceEffects' in settings) {
    applyReduceEffectsToDom(Boolean(settings['common.reduceEffects']))
  }
  if ('common.theme' in settings) {
    const nextTheme = normalizeThemeMode(settings['common.theme'])
    const nextResolved = nextTheme === 'auto' ? resolveSystemTheme() : nextTheme
    if (appStore.theme !== nextTheme || appStore.resolvedTheme !== nextResolved) {
      applyThemeToDom(nextTheme, false)
    }
  }
  if ('common.accentColor' in settings) {
    applyAccentColorToDom(String(settings['common.accentColor'] || ''))
  }
  if ('common.showSidebarSource' in settings) {
    appStore.showSidebarSource = Boolean(settings['common.showSidebarSource'])
  }
  if ('common.localMusicMatch' in settings) {
    appStore.localMusicMatch = Boolean(settings['common.localMusicMatch'])
    player.setLocalMusicMatch(appStore.localMusicMatch)
  }
  if ('common.musicListHideColumns' in settings) {
    appStore.hideColumns = Array.isArray(settings['common.musicListHideColumns'])
      ? settings['common.musicListHideColumns'].map(String)
      : []
  }
  if ('common.sidebarHideItems' in settings) {
    const raw = Array.isArray(settings['common.sidebarHideItems'])
      ? settings['common.sidebarHideItems'].map(String)
      : []
    const allowed = new Set<string>(SIDEBAR_TOGGLEABLE_IDS)
    appStore.sidebarHideItems = Array.from(
      new Set(raw.filter((id): id is SidebarToggleableId => allowed.has(id))),
    )
  }
  if ('common.maxHistoryLength' in settings) {
    const maxLen = Math.max(0, Number(settings['common.maxHistoryLength'] ?? 30))
    if (appStore.searchHistory.length > maxLen) {
      appStore.searchHistory = appStore.searchHistory.slice(0, maxLen)
      if (isTauriRuntime()) {
        void tauriApi.setAppData(SEARCH_HISTORY_KEY, appStore.searchHistory).catch(() => {})
      }
    }
  }
  if (['player.explorationLevel', 'player.explorationBasis', 'player.explorationBases', 'player.explorationTags', 'player.explorationKeyword'].some(key => key in settings)) {
    const config = { ...appStore.settings, ...settings }
    player.configureExploration(config['player.explorationLevel'], config['player.explorationBases'] ?? config['player.explorationBasis'], config['player.explorationKeyword'], config['player.explorationTags'])
  }
  if ('player.explorationMode' in settings) {
    player.setExplorationMode(Boolean(settings['player.explorationMode']))
  }
  if ('player.quality' in settings) {
    const nextQuality = String(settings['player.quality'] || '320k')
    if (nextQuality !== playerState.quality) {
      playerState.quality = nextQuality
      player.reloadCurrentTrackForQuality()
    }
  }
  if ('player.preferLocalDownload' in settings) {
    appStore.preferLocalDownload = Boolean(settings['player.preferLocalDownload'])
    setPreferLocalDownload(appStore.preferLocalDownload)
  }
  if ('player.whenQualityMissing' in settings) {
    const v = settings['player.whenQualityMissing']
    playerState.whenQualityMissing =
      v === 'higher' || v === 'skip' || v === 'lower' ? v : 'lower'
  }
  if ('player.playError' in settings) {
    playerState.playErrorBehavior = settings['player.playError'] === 'skip' ? 'skip' : 'pause'
  }
  if ('player.playErrorRetryDelay' in settings || 'player.playErrorMaxFailures' in settings) {
    const config = { ...appStore.settings, ...settings }
    player.setPlayErrorSettings(config['player.playErrorRetryDelay'], config['player.playErrorMaxFailures'])
  }
  if ('player.crossfade' in settings || 'player.crossfadeDuration' in settings) {
    const enabled =
      'player.crossfade' in settings
        ? Boolean(settings['player.crossfade'])
        : playerState.crossfadeEnabled
    const duration =
      'player.crossfadeDuration' in settings
        ? Number(settings['player.crossfadeDuration'])
        : playerState.crossfadeDuration
    player.setCrossfade(enabled, duration)
  }
  if ('player.audioOutputDevice' in settings) {
    const devId = String(settings['player.audioOutputDevice'] || '')
    if (devId !== playerState.audioOutputDevice) {
      void player.setAudioOutputDevice(devId).then((ok) => {
        if (!ok && devId && appStore.settings['player.audioOutputDevice'] === devId) {
          void updateSetting({ 'player.audioOutputDevice': '' }).catch(() => {})
        }
      })
    }
  }
  if ('player.whenDeviceRemoved' in settings) {
    playerState.whenDeviceRemoved =
      settings['player.whenDeviceRemoved'] === 'play' ? 'play' : 'pause'
  }
  if ('common.autoSwitchSource' in settings) {
    playerState.autoSwitchSource = Boolean(settings['common.autoSwitchSource'])
  }
  if ('desktopLyric.isLock' in settings) {
    appStore.desktopLyricLocked = Boolean(settings['desktopLyric.isLock'])
  }
  if ('desktopLyric.enable' in settings) {
    appStore.desktopLyricOpen = Boolean(settings['desktopLyric.enable'])
  }
}

export async function flushPendingSettings(): Promise<void> {
  while (settingsFlushPromise || Object.keys(pendingSettingsPatch).length > 0) {
    if (!settingsFlushPromise) {
      settingsFlushPromise = flushSettingsQueue().finally(() => {
        settingsFlushPromise = null
      })
    }
    try {
      await settingsFlushPromise
    } catch {
      // Allow callers (e.g. backup restore) to proceed after queue drains
    }
  }
}

export async function reloadSettingsRuntime() {
  if (!isTauriRuntime()) return
  await flushPendingSettings()
  const [settings, openApiStatus] = await Promise.all([
    tauriApi.getSettings(),
    tauriApi.openApiGetStatus(),
  ])
  appStore.settings = { ...settings, ...getActiveSettingsOverlay() }
  appStore.openApiStatus = openApiStatus
  syncDerivedStateFromSettings(appStore.settings)

  const theme = normalizeThemeMode(appStore.settings['common.theme'])
  applyThemeToDom(theme, true)
  applyUiStyleToDom(normalizeUiStyle(appStore.settings['common.uiStyle']))

  const vol = Number(appStore.settings['player.volume'] ?? 0.8)
  const wantMute = Boolean(appStore.settings['player.isMute'] ?? false)
  player.applyVolumeState(vol, wantMute)
  const mode = appStore.settings['player.togglePlayMethod']
  if (
    mode === 'listLoop' ||
    mode === 'singleLoop' ||
    mode === 'random' ||
    mode === 'list' ||
    mode === 'none'
  ) {
    playerState.playMode = mode
  }
  if (
    Array.isArray(appStore.settings['player.eqGains']) &&
    appStore.settings['player.eqGains'].length === 10
  ) {
    player.setEq(Boolean(appStore.settings['player.eqEnable']), appStore.settings['player.eqGains'])
  }
  const restoredApiId = String(appStore.settings['common.apiSource'] || '')
  if (restoredApiId !== appStore.activeUserApiId) {
    if (!restoredApiId) {
      await activateUserApi('', true)
    } else if (appStore.userApiList.some((u) => u.id === restoredApiId)) {
      await activateUserApi(restoredApiId, true)
    }
  }
  player.syncDesktopLyric()
}

// ==================== Serialized Optimistic Settings Queue ====================

interface SettingsWaiter {
  resolve: () => void
  reject: (err: unknown) => void
}

let pendingSettingsPatch: Record<string, unknown> = {}
let pendingSettingsWaiters: SettingsWaiter[] = []
let inFlightSettingsPatch: Record<string, unknown> = {}
let settingsFlushPromise: Promise<void> | null = null

function getActiveSettingsOverlay(): Record<string, unknown> {
  return { ...inFlightSettingsPatch, ...pendingSettingsPatch }
}

async function flushSettingsQueue(): Promise<void> {
  while (Object.keys(pendingSettingsPatch).length > 0) {
    const batch = pendingSettingsPatch
    const waiters = pendingSettingsWaiters
    pendingSettingsPatch = {}
    pendingSettingsWaiters = []
    inFlightSettingsPatch = batch
    try {
      const updated = await tauriApi.updateSettings(batch)
      inFlightSettingsPatch = {}
      // Preserve any newer optimistic edits made while this IPC call was in flight
      appStore.settings = { ...updated, ...pendingSettingsPatch }
      syncDerivedStateFromSettings(appStore.settings)
      for (const w of waiters) w.resolve()
    } catch (err) {
      inFlightSettingsPatch = {}
      // Continue flushing subsequent queued edits; if none remain, resync failed keys from backend
      if (Object.keys(pendingSettingsPatch).length === 0) {
        try {
          const fresh = await tauriApi.getSettings()
          appStore.settings = { ...fresh, ...pendingSettingsPatch }
          syncDerivedStateFromSettings(appStore.settings)
        } catch {
          // ignore secondary resync failure
        }
      }
      for (const w of waiters) w.reject(err)
    }
  }
}

export async function updateSetting(patch: Record<string, unknown>) {
  // Optimistic local state update so rapid slider/picker edits stay instant and ordered
  appStore.settings = { ...appStore.settings, ...patch }
  syncDerivedStateFromSettings(patch)
  if ('common.theme' in patch) {
    applyThemeToDom(normalizeThemeMode(patch['common.theme']), true)
  }

  if (!isTauriRuntime()) {
    return
  }

  pendingSettingsPatch = { ...pendingSettingsPatch, ...patch }
  const batchPromise = new Promise<void>((resolve, reject) => {
    pendingSettingsWaiters.push({ resolve, reject })
  })
  if (!settingsFlushPromise) {
    settingsFlushPromise = flushSettingsQueue().finally(() => {
      settingsFlushPromise = null
    })
  }
  await batchPromise
}

// ==================== Bootstrap ====================

let bootstrapCleanupFns: Array<() => void> = []

function cleanupBootstrapListeners() {
  for (const fn of bootstrapCleanupFns) {
    try {
      fn()
    } catch {
      // ignore
    }
  }
  bootstrapCleanupFns = []
}

let startupSettingsLoaded = false

function resolveInitialActiveTab(lists: UserListRecord[]) {
  const hiddenSidebar = new Set(appStore.sidebarHideItems)
  if (appStore.activeTab === 'discover' && hiddenSidebar.has('discover')) {
    if (!hiddenSidebar.has('recommend')) {
      appStore.activeTab = 'recommend'
    } else if (!hiddenSidebar.has('leaderboard')) {
      appStore.activeTab = 'leaderboard'
    } else if (!hiddenSidebar.has('love')) {
      appStore.activeTab = 'playlist'
      appStore.activeListId = 'love'
    } else if (!hiddenSidebar.has('recent')) {
      appStore.activeTab = 'recent'
    } else if (!hiddenSidebar.has('statistics')) {
      appStore.activeTab = 'statistics'
    } else if (!hiddenSidebar.has('local')) {
      appStore.activeTab = 'local'
    } else if (!hiddenSidebar.has('default')) {
      appStore.activeTab = 'playlist'
      appStore.activeListId = 'default'
    } else if (lists.length > 0) {
      appStore.activeTab = 'playlist'
      appStore.activeListId = lists[0].id
    }
  }
}

/**
 * Preload appearance & sidebar preferences BEFORE Vue mounts the app
 * so the very first painted frame already matches the user's saved
 * UI style (classic vs liquid-glass), theme, accent color, and visible tabs
 * with zero flash or layout jump.
 */
export async function preloadStartupVisualState() {
  const visualPerformanceReady = initializeVisualPerformance()
  ensureSystemThemeListener()
  if (!isTauriRuntime()) {
    appStore.vibrancy = 'none'
    applyUiStyleToDom(appStore.uiStyle)
    applyThemeToDom('auto', false)
    document.documentElement.classList.add('vibrancy-none')
    return
  }

  const [settings] = await Promise.all([tauriApi.getSettings().catch((error) => {
    applyThemeToDom('auto', false)
    throw error
  }), visualPerformanceReady])
  appStore.settings = { ...settings, ...getActiveSettingsOverlay() }
  syncDerivedStateFromSettings(appStore.settings)
  resolveInitialActiveTab([])

  // Rust setup() already applied the initial OS Mica/Acrylic vibrancy; avoid redundant DWM call on boot.
  applyThemeToDom(normalizeThemeMode(appStore.settings['common.theme']), false)
  document.documentElement.classList.toggle(
    'vibrancy-none',
    appStore.vibrancy === 'none' || appStore.reduceEffects || visualEffectsLimited.value,
  )
  startupSettingsLoaded = true
}

export async function bootstrapApp() {
  ensureSystemThemeListener()
  player.ensureDeviceChangeListener()
  player.setNotifier(pushToast)
  player.setClearErrorNotifier(() => clearPersistentNotice('playback'))
  player.setOnTrackPlayed((music) => {
    void recordRecentPlay(music)
  })
  userApiSandbox.onUpdateAlert((data) => {
    pushToast('info', `自定义源更新提示：${data.log}`)
  })

  if (!isTauriRuntime()) {
    appStore.ready = true
    return
  }

  try {
    if (!startupSettingsLoaded) await preloadStartupVisualState()
    setLocalDownloadProviders(
      () => appStore.downloads,
      () => appStore.localMusics,
    )

    const settings = appStore.settings
    player.applyVolumeState(
      Number(settings['player.volume'] ?? 0.8),
      Boolean(settings['player.isMute'] ?? false),
    )
    playerState.playMode = (settings['player.togglePlayMethod'] || 'listLoop') as PlayMode
    if (Array.isArray(settings['player.eqGains']) && settings['player.eqGains'].length === 10) {
      player.setEq(Boolean(settings['player.eqEnable']), settings['player.eqGains'])
    }
    player.setOnAudioOutputDeviceReset(() => {
      void updateSetting({ 'player.audioOutputDevice': '' })
    })

    // The saved track can be displayed immediately and only waits for the
    // source when it is actually played.
    const userApiInitPromise = tauriApi.userApiList().then(async (userApis) => {
      appStore.userApiList = userApis
      const savedApiId = String(appStore.settings['common.apiSource'] || '')
      const candidateId =
        userApis.find((u) => u.id === savedApiId)?.id || (userApis.length > 0 ? userApis[0].id : '')
      if (candidateId && !appStore.activeUserApiId && !appStore.userApiLoading) {
        await activateUserApi(candidateId, true)
      }
    }).catch((error) => {
      console.warn('无法初始化已保存的音源', error)
    })
    const restoredSession = startPlaybackSession(
      userApiInitPromise,
      () => Boolean(appStore.settings['player.startupAutoPlay']),
    )

    const playlistInit = tauriApi.dbGetUserLists().then((lists) => {
      appStore.userLists = lists
      resolveInitialActiveTab(lists)
      void refreshPlaylistAutoCovers(lists)
      if (appStore.activeTab === 'playlist') return loadPlaylistMusics(appStore.activeListId)
    })
    // These fields can populate independently; unrelated data must not delay the
    // player controls or a page that only depends on playlists and listening history.
    const sidebarData = Promise.allSettled([
      tauriApi.getAppInfo().then((info) => { appStore.appInfo = info }),
      tauriApi.dbGetListMusicCounts().then((counts) => { appStore.listCounts = counts }),
      tauriApi.downloadGetList().then((downloads) => { appStore.downloads = downloads }),
      tauriApi.openApiGetStatus().then((status) => { appStore.openApiStatus = status }),
      loadPlaylistCovers(),
      loadPlaylistDescs(),
      loadSearchHistory(),
    ])
    void sidebarData.then((results) => {
      const rejected = results.find((result) => result.status === 'rejected')
      if (rejected) pushToast('error', `部分应用数据加载失败: ${rejected.reason}`)
    })

    const libraryReady = Promise.allSettled([
      playlistInit,
      refreshLoveIds(),
      loadLocalMusicState(),
      loadRecentPlays(),
    ])
    void libraryReady.then((results) => {
      if (results.some(result => result.status === 'rejected')) {
        pushToast('error', '部分音乐库数据加载失败')
      }
    })

    // Listen to Rust events: Tray / OpenAPI player controls & Download progress
    cleanupBootstrapListeners()
    bootstrapCleanupFns.push(
      await tauriApi.listenEvent<{ action: string; payload?: any }>('lx://player-control', (evt) => {
        switch (evt.action) {
          case 'play':
            player.play()
            break
          case 'pause':
            player.pause()
            break
          case 'togglePlay':
            player.togglePlay()
            break
          case 'next':
            void player.next()
            break
          case 'prev':
            void player.prev()
            break
          case 'seek':
            if (typeof evt.payload?.offset === 'number') player.seek(evt.payload.offset)
            break
          case 'volume':
            if (typeof evt.payload?.volume === 'number') {
              const rawVol = evt.payload.volume
              const nextVol =
                evt.payload?.scale === 'unit'
                  ? rawVol
                  : evt.payload?.scale === 'percent' || rawVol > 1
                    ? rawVol / 100
                    : rawVol
              player.setVolume(nextVol)
              if (evt.payload?.persist !== false) {
                void updateSetting({
                  'player.volume': playerState.volume,
                  'player.isMute': playerState.isMute,
                })
              }
            }
            break
          case 'mute':
            player.toggleMute()
            void updateSetting({
              'player.volume': playerState.volume,
              'player.isMute': playerState.isMute,
            })
            break
          case 'toggleLove':
            if (playerState.currentMusic) void toggleLoveMusic(playerState.currentMusic)
            break
          case 'cyclePlayMode': {
            const nextMode = player.cyclePlayMode()
            void updateSetting({ 'player.togglePlayMethod': nextMode })
            break
          }
          case 'collect':
            if (playerState.currentMusic) void toggleLoveMusic(playerState.currentMusic, true)
            break
          case 'uncollect':
            if (playerState.currentMusic) void toggleLoveMusic(playerState.currentMusic, false)
            break
          case 'toggleDesktopLyric':
            void toggleDesktopLyric()
            break
          case 'toggleDesktopLyricLock':
            void setDesktopLyricLock(!appStore.desktopLyricLocked)
            break
        }
      }),
    )

    bootstrapCleanupFns.push(
      await tauriApi.listenEvent<any>('lx://download-progress', (evt) => {
        const idx = appStore.downloads.findIndex((d) => d.id === evt.id)
        if (idx >= 0) {
          appStore.downloads[idx] = {
            ...appStore.downloads[idx],
            status: evt.status,
            statusText: evt.statusText,
            isComplate: evt.isComplate,
            progressDownloaded: evt.progressDownloaded,
            progressTotal: evt.progressTotal,
            speed: evt.speed,
            filePath: evt.filePath || appStore.downloads[idx].filePath,
          }
        }
      }),
    )

    bootstrapCleanupFns.push(
      await tauriApi.listenEvent<Record<string, any>>('lx://settings-updated', (updated) => {
        if (updated && typeof updated === 'object') {
          appStore.settings = { ...updated, ...getActiveSettingsOverlay() }
          syncDerivedStateFromSettings(appStore.settings)
        }
      }),
    )

    bootstrapCleanupFns.push(
      await tauriApi.listenEvent<{ open?: boolean; locked?: boolean }>(
        'lx://desktop-lyric-state',
        (evt) => {
          if (typeof evt.open === 'boolean') {
            appStore.desktopLyricOpen = evt.open
            if (evt.open) {
              player.syncDesktopLyric()
            }
          }
          if (typeof evt.locked === 'boolean') {
            appStore.desktopLyricLocked = evt.locked
          }
        },
      ),
    )

    bootstrapCleanupFns.push(
      await tauriApi.listenEvent<Record<string, unknown>>('lx://open-lyric-settings', () => {
        openSettingsTab('lyric')
      }),
    )

    bootstrapCleanupFns.push(
      await tauriApi.listenEvent<Record<string, unknown>>('lx://open-settings', () => {
        appStore.showPlayDetail = false
        openSettingsTab('source')
      }),
    )

    // Keep custom system tray popup synchronized with live playback & appearance state
    bootstrapCleanupFns.push(
      watch(
        (): TrayMenuStatePayload => {
          const music = playerState.currentMusic
          const normalizedMode =
            playerState.playMode === 'singleLoop' ||
            playerState.playMode === 'random' ||
            playerState.playMode === 'list'
              ? playerState.playMode
              : 'listLoop'
          return {
            status: playerState.status,
            songName: music?.name || '',
            singer: music?.singer || '',
            picUrl: playerState.picUrl || '',
            hasMusic: Boolean(music),
            isLoved: music ? appStore.loveIds.has(music.id) : false,
            playMode: normalizedMode,
            volume: playerState.volume,
            isMute: playerState.isMute,
            desktopLyricOpen: appStore.desktopLyricOpen,
            desktopLyricLocked: appStore.desktopLyricLocked,
            resolvedTheme: appStore.resolvedTheme,
            accentColor: appStore.accentColor,
          }
        },
        (payload) => {
          void tauriApi.trayMenuSync(payload).catch(() => {})
        },
        { immediate: true },
      ),
    )

    // Sync desktop lyric state if backend already restored it on launch
    if (Boolean(appStore.settings['desktopLyric.enable'])) {
      appStore.desktopLyricOpen = true
      player.syncDesktopLyric()
    }

    // Auto-play a track on startup if enabled
    if (Boolean(appStore.settings['player.startupAutoPlay']) && !playerState.currentMusic && !(await restoredSession)) {
      void libraryReady.then(() => triggerStartupAutoPlay(userApiInitPromise))
    }
  } catch (err) {
    pushToast('error', `初始化应用失败: ${err instanceof Error ? err.message : String(err)}`)
  } finally {
    appStore.ready = true
  }
}

async function triggerStartupAutoPlay(userApiInitPromise: Promise<void> | null) {
  try {
    let queue: MusicInfo[] = []
    if (appStore.recentPlays.length > 0) {
      queue = [...appStore.recentPlays]
    } else if (appStore.activeListMusics.length > 0) {
      queue = [...appStore.activeListMusics]
    } else if (appStore.localMusics.length > 0) {
      queue = [...appStore.localMusics]
    } else {
      for (const listId of ['love', 'default']) {
        const list = await tauriApi.dbGetListMusics(listId).catch(() => [])
        if (list.length > 0) {
          queue = list
          break
        }
      }
    }

    const first = queue[0]
    if (!first || playerState.currentMusic) return

    if (first.source !== 'local' && userApiInitPromise) {
      await userApiInitPromise.catch(() => {})
    }
    if (playerState.currentMusic) return
    await player.playTrack(first, queue)
  } catch {
    // ignore startup auto-play errors (player controller handles failure toast/state)
  }
}

// ==================== Playlists ====================

export function collectPlaylistAutoCovers(musics: MusicInfo[]): string[] {
  const seen = new Set<string>()
  const pics: string[] = []
  for (const m of musics) {
    const pic = m.meta?.picUrl
    if (pic && !seen.has(pic)) {
      seen.add(pic)
      pics.push(pic)
      if (pics.length >= 4) break
    }
  }
  return pics
}

let coverRequest = 0

export async function refreshPlaylistAutoCovers(lists: UserListRecord[] = appStore.userLists) {
  if (!isTauriRuntime()) return
  const request = ++coverRequest
  const next: Record<string, string[]> = {}
  for (const { id } of lists) {
    next[id] = await tauriApi.dbGetListCovers(id).catch(() => [])
    if (request !== coverRequest) return
  }
  appStore.playlistAutoCovers = next
}

export async function refreshPlaylists() {
  const [lists, counts] = await Promise.all([
    tauriApi.dbGetUserLists(),
    tauriApi.dbGetListMusicCounts(),
  ])
  appStore.userLists = lists
  appStore.listCounts = counts
  void refreshPlaylistAutoCovers(lists)
}

export async function refreshLoveIds() {
  appStore.loveIds = new Set(await tauriApi.dbGetLoveIds())
}

let loadPlaylistSeq = 0

export async function loadPlaylistMusics(listId: string) {
  const seq = ++loadPlaylistSeq
  if (appStore.activeListId !== listId) appStore.activeListMusics = []
  appStore.activeListId = listId
  if (!isTauriRuntime()) {
    appStore.activeListMusics = []
    return
  }
  const isCurrent = () => seq === loadPlaylistSeq && appStore.activeListId === listId
  appStore.playlistLoading = true
  try {
    const musics = await tauriApi.dbGetListMusics(listId, isCurrent)
    if (!isCurrent()) return
    appStore.activeListMusics = musics
    if (listId !== 'default' && listId !== 'love') {
      appStore.playlistAutoCovers[listId] = collectPlaylistAutoCovers(musics)
    }
  } catch (error) {
    if (isCurrent()) pushToast('error', `读取歌单失败：${error}`)
  } finally {
    if (isCurrent()) appStore.playlistLoading = false
  }
}

export async function createPlaylist(name: string, tracks: MusicInfo[] = []) {
  const trimmed = name.trim()
  if (!trimmed) return
  const id = `userlist_${Date.now()}`
  await tauriApi.dbCreateUserList({
    id,
    name: trimmed,
    source: null,
    sourceListId: null,
    position: appStore.userLists.length,
    locationUpdateTime: Date.now(),
  })
  if (tracks.length) {
    try {
      await tauriApi.dbAddListMusics(id, tracks, false)
    } catch {
      await refreshPlaylists()
      pushToast('error', `已创建「${trimmed}」，但写入歌曲失败`)
      return
    }
  }
  await refreshPlaylists()
  pushToast('success', `已创建歌单「${trimmed}」`)
}

const PLAYLIST_COVERS_KEY = 'playlist_covers'

export async function loadPlaylistCovers() {
  if (!isTauriRuntime()) return
  try {
    const saved = await tauriApi.getAppData<Record<string, string>>(PLAYLIST_COVERS_KEY)
    if (saved && typeof saved === 'object' && !Array.isArray(saved)) {
      const cleaned: Record<string, string> = {}
      for (const [k, v] of Object.entries(saved)) {
        if (k && k !== 'default' && k !== 'love' && typeof v === 'string' && v.trim()) {
          cleaned[k] = v.trim()
        }
      }
      appStore.playlistCovers = cleaned
    }
  } catch {
    // ignore
  }
}

export async function setPlaylistCover(listId: string, cover: string) {
  if (!listId || listId === 'default' || listId === 'love') return
  const trimmed = cover.trim()
  if (!trimmed) {
    await clearPlaylistCover(listId)
    return
  }
  const next = { ...appStore.playlistCovers, [listId]: trimmed }
  appStore.playlistCovers = next
  if (isTauriRuntime()) {
    await tauriApi.setAppData(PLAYLIST_COVERS_KEY, next)
  }
}

export async function clearPlaylistCover(listId: string) {
  if (!listId || !(listId in appStore.playlistCovers)) return
  const next = { ...appStore.playlistCovers }
  delete next[listId]
  appStore.playlistCovers = next
  if (isTauriRuntime()) {
    await tauriApi.setAppData(PLAYLIST_COVERS_KEY, next).catch(() => {})
  }
}

const PLAYLIST_DESCS_KEY = 'playlist_descs'

export async function loadPlaylistDescs() {
  if (!isTauriRuntime()) return
  try {
    const saved = await tauriApi.getAppData<Record<string, string>>(PLAYLIST_DESCS_KEY)
    if (saved && typeof saved === 'object' && !Array.isArray(saved)) {
      const cleaned: Record<string, string> = {}
      for (const [k, v] of Object.entries(saved)) {
        if (k && k !== 'default' && k !== 'love' && typeof v === 'string' && v.trim()) {
          cleaned[k] = v.trim()
        }
      }
      appStore.playlistDescs = cleaned
    }
  } catch {
    // ignore
  }
}

export async function setPlaylistDesc(listId: string, desc: string) {
  if (!listId || listId === 'default' || listId === 'love') return
  const trimmed = desc.trim()
  if (!trimmed) {
    await clearPlaylistDesc(listId)
    return
  }
  const next = { ...appStore.playlistDescs, [listId]: trimmed }
  appStore.playlistDescs = next
  if (isTauriRuntime()) {
    await tauriApi.setAppData(PLAYLIST_DESCS_KEY, next)
  }
}

export async function clearPlaylistDesc(listId: string) {
  if (!listId || !(listId in appStore.playlistDescs)) return
  const next = { ...appStore.playlistDescs }
  delete next[listId]
  appStore.playlistDescs = next
  if (isTauriRuntime()) {
    await tauriApi.setAppData(PLAYLIST_DESCS_KEY, next).catch(() => {})
  }
}

export async function updateCustomPlaylistInfo(
  listId: string,
  patch: { name?: string; desc?: string; cover?: string | null },
) {
  if (!listId || listId === 'default' || listId === 'love') return
  if (patch.name !== undefined) {
    const trimmedName = patch.name.trim()
    if (!trimmedName) throw new Error('歌单名称不能为空')
    if (isTauriRuntime()) {
      await tauriApi.dbRenameUserList(listId, trimmedName)
    }
    appStore.userLists = appStore.userLists.map((l) =>
      l.id === listId ? { ...l, name: trimmedName } : l,
    )
  }
  if (patch.desc !== undefined) {
    await setPlaylistDesc(listId, patch.desc)
  }
  if (patch.cover !== undefined) {
    if (patch.cover === null || !patch.cover.trim()) {
      await clearPlaylistCover(listId)
    } else {
      await setPlaylistCover(listId, patch.cover)
    }
  }
}

export async function saveParsedPlaylistAsUserList(options: {
  name: string
  source: 'tx' | 'wy'
  sourceListId: string
  cover?: string
  desc?: string
  musics: MusicInfo[]
}): Promise<string> {
  const trimmed = options.name.trim() || (options.source === 'wy' ? '网易云音乐歌单' : 'QQ音乐歌单')
  const id = `userlist_${Date.now()}`
  await tauriApi.dbCreateUserList({
    id,
    name: trimmed,
    source: options.source,
    sourceListId: options.sourceListId,
    position: appStore.userLists.length,
    locationUpdateTime: Date.now(),
  })
  if (options.musics.length > 0) {
    await tauriApi.dbAddListMusics(id, options.musics, false)
  }
  if (options.cover && options.cover.trim()) {
    await setPlaylistCover(id, options.cover.trim()).catch(() => {})
  }
  if (options.desc && options.desc.trim()) {
    await setPlaylistDesc(id, options.desc.trim()).catch(() => {})
  }
  await refreshPlaylists()
  pushToast('success', `已保存歌单「${trimmed}」（共 ${options.musics.length} 首）`)
  return id
}

export async function deletePlaylist(id: string) {
  await tauriApi.dbDeleteUserList(id)
  await clearPlaylistCover(id)
  await clearPlaylistDesc(id)
  if (id in appStore.playlistAutoCovers) {
    const next = { ...appStore.playlistAutoCovers }
    delete next[id]
    appStore.playlistAutoCovers = next
  }
  await refreshPlaylists()
  if (appStore.activeListId === id) {
    const hiddenSidebar = new Set(appStore.sidebarHideItems)
    if (appStore.userLists.length > 0) {
      appStore.activeTab = 'playlist'
      await loadPlaylistMusics(appStore.userLists[0].id)
    } else if (!hiddenSidebar.has('love')) {
      appStore.activeTab = 'playlist'
      await loadPlaylistMusics('love')
    } else if (!hiddenSidebar.has('default')) {
      appStore.activeTab = 'playlist'
      await loadPlaylistMusics('default')
    } else if (!hiddenSidebar.has('recommend')) {
      appStore.activeTab = 'recommend'
    } else if (!hiddenSidebar.has('discover')) {
      appStore.activeTab = 'discover'
    } else if (!hiddenSidebar.has('leaderboard')) {
      appStore.activeTab = 'leaderboard'
    } else if (!hiddenSidebar.has('recent')) {
      appStore.activeTab = 'recent'
    } else if (!hiddenSidebar.has('statistics')) {
      appStore.activeTab = 'statistics'
    } else if (!hiddenSidebar.has('local')) {
      appStore.activeTab = 'local'
    } else {
      appStore.activeTab = 'playlist'
      await loadPlaylistMusics('default')
    }
  }
  pushToast('info', '已删除歌单')
}

export async function addMusicsToList(listId: string, musics: MusicInfo[], silent = false) {
  if (musics.length === 0) return
  await tauriApi.dbAddListMusics(listId, musics, false)
  if (listId === 'love') {
    for (const m of musics) appStore.loveIds.add(m.id)
  }
  if (appStore.activeListId === listId) {
    await loadPlaylistMusics(listId)
  }
  await refreshPlaylists()
  if (!silent) {
    pushToast('success', `已添加 ${musics.length} 首歌曲`)
  }
}

export async function removeMusicsFromList(listId: string, ids: string[]) {
  if (ids.length === 0) return
  await tauriApi.dbRemoveListMusics(listId, ids)
  if (listId === 'love') {
    for (const id of ids) appStore.loveIds.delete(id)
  }
  if (appStore.activeListId === listId) {
    await loadPlaylistMusics(listId)
  }
  await refreshPlaylists()
}

export async function toggleLoveMusic(music: MusicInfo, forceState?: boolean) {
  const isLoved = appStore.loveIds.has(music.id)
  const target = forceState !== undefined ? forceState : !isLoved
  if (target && !isLoved) {
    await addMusicsToList('love', [music], true)
    pushToast('success', `已收藏「${music.name}」`)
  } else if (!target && isLoved) {
    await removeMusicsFromList('love', [music.id])
    pushToast('info', `已取消收藏「${music.name}」`)
  }
}

export function getPlaylistDisplayName(listId: string): string {
  if (listId === 'love') return '我的收藏'
  if (listId === 'default') return '试听列表'
  return appStore.userLists.find((l) => l.id === listId)?.name || '歌单'
}

export async function moveMusicBetweenLists(
  fromListId: string,
  toListId: string,
  music: MusicInfo,
) {
  if (!fromListId || !toListId || fromListId === toListId) return
  await addMusicsToList(toListId, [music], true)
  await removeMusicsFromList(fromListId, [music.id])
  pushToast('success', `已移动到「${getPlaylistDisplayName(toListId)}」`)
}

export async function deleteLocalMusicTrack(track: MusicInfo, filePath: string) {
  const norm = (p: unknown) =>
    typeof p === 'string' ? p.trim().replace(/\//g, '\\').toLowerCase() : ''
  const targetNorm = norm(filePath)

  // Release any active audio handle on Windows before unlinking
  player.releaseTrackByIdOrPath(track.id, filePath)
  await new Promise((resolve) => window.setTimeout(resolve, 50))

  await tauriApi.deleteLocalMusicFile(filePath)

  const matchTrack = (m: MusicInfo) =>
    m.id === track.id || (targetNorm.length > 0 && norm(m.meta?.filePath) === targetNorm)

  // 1. Remove from Local Music cache
  const nextLocal = appStore.localMusics.filter((m) => !matchTrack(m))
  if (nextLocal.length !== appStore.localMusics.length) {
    appStore.localMusics = nextLocal
    if (isTauriRuntime()) {
      await tauriApi.setAppData(LOCAL_TRACKS_KEY, nextLocal).catch(() => {})
    }
  }

  // 2. Remove from Recent Plays
  const nextRecent = appStore.recentPlays.filter((m) => !matchTrack(m))
  if (nextRecent.length !== appStore.recentPlays.length) {
    appStore.recentPlays = nextRecent
    if (isTauriRuntime()) {
      await tauriApi.setAppData(RECENT_PLAYS_KEY, nextRecent).catch(() => {})
    }
  }

  // 3. Remove from all playlists in SQLite
  if (isTauriRuntime()) {
    const allListIds = ['love', 'default', ...appStore.userLists.map((l) => l.id)]
    for (const listId of allListIds) {
      await tauriApi.dbRemoveListMusics(listId, [track.id]).catch(() => {})
    }
    appStore.loveIds.delete(track.id)
    if (appStore.activeTab === 'playlist' && appStore.activeListId) {
      await loadPlaylistMusics(appStore.activeListId).catch(() => {})
    }
    await refreshPlaylists().catch(() => {})
  }

  // 4. Remove matching completed download entry if applicable
  const matchedDownloads = appStore.downloads.filter((d) => norm(d.filePath) === targetNorm)
  if (matchedDownloads.length > 0) {
    const dlIds = matchedDownloads.map((d) => d.id)
    if (isTauriRuntime()) {
      await tauriApi.downloadRemove(dlIds, false).catch(() => {})
    }
    appStore.downloads = appStore.downloads.filter((d) => !dlIds.includes(d.id))
  }

  pushToast('success', `已删除本地文件：「${track.name}」`)
}

// ==================== UserAPI Custom Sources ====================

export async function refreshUserApis() {
  appStore.userApiList = await tauriApi.userApiList()
}

export async function activateUserApi(id: string, silent = false) {
  if (!id) {
    userApiSandbox.stop()
    appStore.activeUserApiId = ''
    await updateSetting({ 'common.apiSource': '' })
    if (isTauriRuntime()) {
      void tauriApi.dbClearMusicUrls().catch(() => {})
    }
    return
  }

  appStore.userApiLoading = true
  try {
    const script = await tauriApi.userApiGetScript(id)
    if (!script) throw new Error('未找到对应的自定义音源脚本')
    await userApiSandbox.load(script)
    const savedPlatforms = appStore.settings['common.apiSourcePlatforms']
    const savedSelection =
      savedPlatforms && typeof savedPlatforms === 'object' && !Array.isArray(savedPlatforms)
        ? savedPlatforms[id]
        : undefined
    userApi.enabledSources = Array.isArray(savedSelection)
      ? savedSelection
          .map(String)
          .filter((source) => Object.hasOwn(userApi.supportedSources, source))
      : null
    appStore.activeUserApiId = id
    await updateSetting({ 'common.apiSource': id })
    if (isTauriRuntime()) {
      void tauriApi.dbClearMusicUrls().catch(() => {})
    }
    clearPersistentNotice()
    if (!silent) {
      pushToast('success', `已启用自定义音源：${script.name}`)
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    appStore.activeUserApiId = ''
    setPersistentNotice({
      type: 'error',
      title: '自定义音源异常',
      message: `自定义音源启动失败：${msg}`,
      scope: 'source',
      actionLabel: '切换音源',
      actionTab: 'settings',
    })
  } finally {
    appStore.userApiLoading = false
  }
}

// ==================== Local Music ====================

const LOCAL_DIRS_KEY = 'local_music_dirs'
const LOCAL_TRACKS_KEY = 'local_music_tracks'

function normalizeDirPath(dir: string): string {
  return dir.trim().replace(/[\\/]+$/, '')
}

export async function loadLocalMusicState() {
  if (!isTauriRuntime()) return
  try {
    const [savedDirs, savedTracks] = await Promise.all([
      tauriApi.getAppData<string[]>(LOCAL_DIRS_KEY),
      tauriApi.getAppData<MusicInfo[]>(LOCAL_TRACKS_KEY),
    ])
    if (Array.isArray(savedDirs)) {
      appStore.localMusicDirs = savedDirs.filter((d) => typeof d === 'string' && d.trim().length > 0)
    }
    if (Array.isArray(savedTracks)) {
      appStore.localMusics = savedTracks
    }
  } catch {
    // ignore corrupted local cache
  }
}

let localScanSeq = 0

export async function scanLocalMusicDirs(dirs?: string[], silent = false) {
  const seq = ++localScanSeq
  const targetDirs = (dirs ?? appStore.localMusicDirs)
    .map(normalizeDirPath)
    .filter((d) => d.length > 0)

  if (!isTauriRuntime()) {
    if (!silent) pushToast('info', '请在桌面客户端中扫描本地音乐目录')
    return
  }

  if (targetDirs.length === 0) {
    appStore.localMusics = []
    await tauriApi.setAppData(LOCAL_TRACKS_KEY, []).catch(() => {})
    if (!silent) pushToast('info', '请先添加至少一个本地音乐文件夹')
    return
  }

  appStore.localMusicScanning = true
  try {
    const seenPaths = new Set<string>()
    const merged: MusicInfo[] = []
    const failedDirs: string[] = []

    for (const dir of targetDirs) {
      if (seq !== localScanSeq) return
      try {
        const scanned = await tauriApi.scanLocalMusic(dir)
        if (seq !== localScanSeq) return
        for (const item of scanned) {
          const fp = String(item.meta?.filePath || item.id).toLowerCase()
          if (seenPaths.has(fp)) continue
          seenPaths.add(fp)
          merged.push(item)
        }
      } catch {
        failedDirs.push(dir)
      }
    }

    if (seq !== localScanSeq) return
    appStore.localMusics = merged
    await tauriApi.setAppData(LOCAL_TRACKS_KEY, merged).catch(() => {})

    if (!silent) {
      if (failedDirs.length > 0 && merged.length === 0) {
        pushToast('error', `扫描失败，目录不可访问：${failedDirs[0]}`)
      } else {
        pushToast('success', `扫描完成，共发现 ${merged.length} 首本地歌曲`)
      }
    }
  } finally {
    if (seq === localScanSeq) {
      appStore.localMusicScanning = false
    }
  }
}

export async function addLocalMusicDirs(dirs: string[]) {
  const normalized = dirs.map(normalizeDirPath).filter((d) => d.length > 0)
  if (normalized.length === 0) return
  const existingSet = new Set(appStore.localMusicDirs.map((d) => d.toLowerCase()))
  let added = 0
  for (const d of normalized) {
    if (!existingSet.has(d.toLowerCase())) {
      appStore.localMusicDirs.push(d)
      existingSet.add(d.toLowerCase())
      added++
    }
  }
  if (isTauriRuntime()) {
    await tauriApi.setAppData(LOCAL_DIRS_KEY, appStore.localMusicDirs).catch(() => {})
  }
  if (added === 0 && appStore.localMusics.length > 0) {
    pushToast('info', '该文件夹已在扫描列表中，正在重新扫描…')
  }
  await scanLocalMusicDirs(appStore.localMusicDirs)
}

export async function removeLocalMusicDir(dir: string) {
  const target = normalizeDirPath(dir).toLowerCase()
  appStore.localMusicDirs = appStore.localMusicDirs.filter(
    (d) => normalizeDirPath(d).toLowerCase() !== target,
  )
  if (isTauriRuntime()) {
    await tauriApi.setAppData(LOCAL_DIRS_KEY, appStore.localMusicDirs).catch(() => {})
  }
  await scanLocalMusicDirs(appStore.localMusicDirs, true)
  pushToast('info', '已移除扫描目录')
}

// ==================== Recent Plays ====================

const RECENT_PLAYS_KEY = 'recent_plays'
const MAX_RECENT_PLAYS = 200

function clonePlainMusicInfo(music: MusicInfo): MusicInfo {
  try {
    return JSON.parse(JSON.stringify(music)) as MusicInfo
  } catch {
    return {
      ...music,
      meta: music.meta ? { ...music.meta } : {},
    }
  }
}

export async function loadRecentPlays() {
  if (!isTauriRuntime()) return
  try {
    const saved = await tauriApi.getAppData<MusicInfo[]>(RECENT_PLAYS_KEY)
    if (Array.isArray(saved)) {
      appStore.recentPlays = saved
        .filter((item) => item && typeof item.id === 'string' && item.id.trim().length > 0)
        .slice(0, MAX_RECENT_PLAYS)
    }
  } catch {
    // ignore corrupted recent plays cache
  }
}

export async function recordRecentPlay(music: MusicInfo) {
  if (!music || !music.id) return
  const plain = clonePlainMusicInfo(music)
  const next = [plain, ...appStore.recentPlays.filter((m) => m.id !== plain.id)].slice(
    0,
    MAX_RECENT_PLAYS,
  )
  appStore.recentPlays = next
  if (isTauriRuntime()) {
    await tauriApi.setAppData(RECENT_PLAYS_KEY, next).catch(() => {})
  }
}

export async function removeRecentPlays(ids: string[]) {
  if (ids.length === 0) return
  const idSet = new Set(ids)
  const next = appStore.recentPlays.filter((m) => !idSet.has(m.id))
  appStore.recentPlays = next
  if (isTauriRuntime()) {
    await tauriApi.setAppData(RECENT_PLAYS_KEY, next).catch(() => {})
  }
}

export async function clearRecentPlays() {
  if (appStore.recentPlays.length === 0) return
  appStore.recentPlays = []
  if (isTauriRuntime()) {
    await tauriApi.setAppData(RECENT_PLAYS_KEY, []).catch(() => {})
  }
  pushToast('info', '已清空「最近收听」')
}

export async function importLegacyLxData(customDir?: string): Promise<LegacyImportReport> {
  const report = await tauriApi.importLegacyLxData(customDir)
  await Promise.all([refreshPlaylists(), refreshLoveIds(), refreshUserApis()])
  await loadPlaylistMusics(appStore.activeListId)
  if (!userApi.status && appStore.userApiList.length > 0) {
    void activateUserApi(appStore.userApiList[0].id, true)
  }
  pushToast(
    'success',
    `导入完成：${report.listsImported} 个歌单、${report.musicsImported} 首歌曲、${report.userApisImported} 个自定义音源`,
  )
  return report
}

// ==================== Downloads ====================

function formatDownloadFileName(music: MusicInfo, ext: string): string {
  const template = String(appStore.settings['download.fileName'] || '歌名 - 歌手')
  const name = filterFileName(music.name || '未知歌曲')
  const singer = filterFileName(music.singer || '未知歌手')
  let base: string
  if (template === '歌手 - 歌名') {
    base = `${singer} - ${name}`
  } else if (template === '歌名') {
    base = name
  } else {
    base = `${name} - ${singer}`
  }
  return `${base}.${ext}`
}

function inferDownloadExt(url: string, quality: string): string {
  try {
    const pathname = new URL(url).pathname.toLowerCase()
    const match = pathname.match(/\.(flac|m4a|wav|ogg|aac|ape|mp3|opus|wma)$/)
    if (match) return match[1]
  } catch {
    const match = url.toLowerCase().match(/\.(flac|m4a|wav|ogg|aac|ape|mp3)(?:[?#]|$)/)
    if (match) return match[1]
  }
  const q = quality.toLowerCase()
  if (
    q.includes('flac') ||
    q === 'hires' ||
    q === 'atmos' ||
    q === 'atmos_plus' ||
    q === 'master'
  ) {
    return 'flac'
  }
  return 'mp3'
}

export async function enqueueDownload(music: MusicInfo, preferredQuality?: string) {
  if (music.source === 'local') {
    pushToast('info', '本地歌曲无需下载')
    return
  }
  const configuredDownloadQuality = String(appStore.settings['download.quality'] || 'follow')
  const quality =
    preferredQuality ||
    (configuredDownloadQuality && configuredDownloadQuality !== 'follow'
      ? configuredDownloadQuality
      : playerState.quality || '320k')
  const rawMissing = appStore.settings['download.whenQualityMissing']
  const whenMissing: QualityMissingBehavior =
    rawMissing === 'higher' || rawMissing === 'skip' || rawMissing === 'lower'
      ? rawMissing
      : 'lower'

  pushToast('info', `正在解析「${music.name}」下载链接...`)
  try {
    const resolved = await resolveMusicUrl(
      music,
      quality,
      playerState.autoSwitchSource,
      false,
      whenMissing,
    )
    const ext = inferDownloadExt(resolved.url, resolved.quality)
    const saveDir =
      String(appStore.settings['download.savePath'] || '') ||
      appStore.appInfo?.defaultDownloadDir ||
      'Downloads'
    const fileName = formatDownloadFileName(music, ext)
    const sep = saveDir.includes('\\') ? '\\' : '/'
    const filePath = `${saveDir.replace(/[\\/]+$/, '')}${sep}${fileName}`
    const taskId = `${music.id}_${resolved.quality}`

    const [lrcInfo, picUrl] = await Promise.all([
      resolveLyric(music, { forDownload: true }).catch(() => ({ lyric: '' })),
      resolvePic(music).catch(() => ''),
    ])

    const task: DownloadTask = {
      id: taskId,
      isComplate: false,
      status: 'waiting',
      statusText: '等待下载',
      progressDownloaded: 0,
      progressTotal: 0,
      url: resolved.url,
      quality: resolved.quality,
      ext,
      fileName,
      filePath,
      musicInfo: music,
      position: appStore.downloads.length,
    }

    const existingIdx = appStore.downloads.findIndex((d) => d.id === taskId)
    const prevTask = existingIdx >= 0 ? appStore.downloads[existingIdx] : null
    if (existingIdx >= 0) {
      appStore.downloads[existingIdx] = task
    } else {
      appStore.downloads.unshift(task)
    }

    try {
      await tauriApi.downloadStart({
        task,
        lyric: lrcInfo.lyric || null,
        picUrl: picUrl || null,
        writeLrc: Boolean(appStore.settings['download.isDownloadLrc'] ?? true),
        writeTags: Boolean(appStore.settings['download.writeTags'] ?? true),
        embedLyric: Boolean(appStore.settings['download.isEmbedLyric'] ?? true),
        embedPic: Boolean(appStore.settings['download.isEmbedPic'] ?? true),
      })
    } catch (startErr) {
      const curIdx = appStore.downloads.findIndex((d) => d.id === taskId)
      if (prevTask) {
        if (curIdx >= 0) appStore.downloads[curIdx] = prevTask
      } else if (curIdx >= 0) {
        appStore.downloads.splice(curIdx, 1)
      }
      throw startErr
    }
    pushToast('success', `已加入下载队列：${music.name}`)
  } catch (err) {
    pushToast('error', `下载失败：${err instanceof Error ? err.message : String(err)}`)
  }
}

let togglingDesktopLyric = false

export async function toggleDesktopLyric(force?: boolean) {
  if (togglingDesktopLyric) return
  const next = force !== undefined ? force : !appStore.desktopLyricOpen
  if (!isTauriRuntime()) {
    appStore.desktopLyricOpen = next
    appStore.settings = { ...appStore.settings, 'desktopLyric.enable': next }
    return
  }
  togglingDesktopLyric = true
  try {
    appStore.desktopLyricOpen = await tauriApi.toggleDesktopLyric(next)
    appStore.settings = { ...appStore.settings, 'desktopLyric.enable': appStore.desktopLyricOpen }
    if (appStore.desktopLyricOpen) {
      player.syncDesktopLyric()
    }
  } catch (err) {
    pushToast('error', `桌面歌词操作失败：${err instanceof Error ? err.message : String(err)}`)
  } finally {
    togglingDesktopLyric = false
  }
}

export async function setDesktopLyricLock(locked: boolean) {
  appStore.desktopLyricLocked = locked
  appStore.settings = { ...appStore.settings, 'desktopLyric.isLock': locked }
  if (!isTauriRuntime()) return
  try {
    await tauriApi.setDesktopLyricLock(locked)
  } catch (err) {
    pushToast('error', `锁定桌面歌词失败：${err instanceof Error ? err.message : String(err)}`)
  }
}

export function openSettingsTab(tab: SettingsTab) {
  appStore.settingsTab = tab
  appStore.activeTab = 'settings'
}

export function triggerGlobalSearch(query: string) {
  if (appStore.activeTab !== 'search') {
    const prevTab = appStore.activeTab
    setHeaderBackAction('search', {
      label: '返回',
      onBack: () => {
        appStore.activeTab = prevTab
        setHeaderBackAction('search', null)
      },
    })
  }
  appStore.searchQuery = query
  appStore.activeTab = 'search'
  appStore.searchTriggerSeq++
}
