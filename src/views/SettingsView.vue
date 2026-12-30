<script setup lang="ts">
import DesktopLyricsIcon from '@/components/DesktopLyricsIcon.vue'
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import { open, save } from '@tauri-apps/plugin-dialog'
import { openPath } from '@tauri-apps/plugin-opener'
import { checkUpdates, downloadLatest, installRelease, openProjectPage, modes, setUpdateMode, updateMode, updates } from '@/core/updates'
import {
  Radio,
  Info,
  Upload,
  Link2,
  FileCode2,
  Trash2,
  Database,
  Palette,
  Sliders,
  Download,
  Keyboard,
  Lock,
  Unlock,
  CheckCircle2,
  AlertTriangle,
  Sparkles,
  FolderOpen,
  RotateCcw,
  RefreshCw,
  AlignLeft,
  AlignCenter,
  AlignRight,
  CloudUpload,
  CloudDownload,
  HardDriveDownload,
  HardDriveUpload,
  Crosshair,
  Settings2,
  ListMusic,
  HardDrive,
  Globe,
  Pencil,
  X,
  Search,
} from 'lucide-vue-next'
import { EXPLORATION_LEVELS, EXPLORATION_BASES, EXPLORATION_TAG_OPTIONS, type ExplorationBasis, type ExplorationTags } from '@/core/exploration'
import HelpTip from '@/components/HelpTip.vue'
import AutoBackupOptions from '@/components/AutoBackupOptions.vue'
import ExplorationBlockedSongs from '@/components/ExplorationBlockedSongs.vue'
import { backupBusy, getPlan } from '@/core/autoBackup'
import {
  DESKTOP_LYRIC_COLOR_PRESETS,
  DESKTOP_LYRIC_DISPLAY_STYLE_OPTIONS,
  DESKTOP_LYRIC_FONT_OPTIONS,
  DESKTOP_LYRIC_WEIGHT_OPTIONS,
  buildDesktopLyricResetPatch,
  buildPrimaryLyricStyle,
  buildSecondaryLyricStyle,
  extractDesktopLyricConfig,
  type DesktopLyricAlign,
  type DesktopLyricColorPreset,
  type DesktopLyricDisplayStyle,
  type DesktopLyricFontKey,
  type DesktopLyricLayout,
} from '@/core/desktopLyric'
import { EQ_FREQUENCIES, player, playerState, type AudioOutputDeviceOption } from '@/core/player'
import {
  DEFAULT_SHORTCUT_BINDINGS,
  SHORTCUT_ACTION_META,
  eventToShortcutString,
  formatShortcutDisplay,
  getShortcutBindings,
  normalizeShortcutString,
  shortcutStatus,
  syncGlobalShortcuts,
  unregisterAllGlobalShortcuts,
  type ShortcutActionId,
  type ShortcutBindingsMap,
} from '@/core/shortcuts'
import { clearMusicUrlMemoryCache, parseQqMusicPlaylist, parseWyMusicPlaylist, type ParsedQqPlaylist, type ParsedWyPlaylist } from '@/core/music'
import { useWindowedRows } from '@/core/useWindowedRows'
import { isTauriRuntime, tauriApi, type CacheStatsPayload } from '@/services/tauri'
import { userApi } from '@/shims/store-bridge'
import {
  ACCENT_COLOR_PRESETS,
  activateUserApi,
  addMusicsToList,
  appStore,
  clearSearchHistory,
  flushPendingSettings,
  importLegacyLxData,
  loadPlaylistMusics,
  pushToast,
  refreshLoveIds,
  refreshPlaylists,
  refreshUserApis,
  reloadSettingsRuntime,
  saveParsedPlaylistAsUserList,
  setDesktopLyricLock,
  setThemeMode,
  setUiStyle,
  toggleDesktopLyric,
  updateSetting,
  type SettingsTab,
  type SidebarToggleableId,
  type ThemeMode,
  type UiStyle,
} from '@/core/store'
import { SOURCE_META, type OnlineSourceId } from '@/types/lx'

const SETTINGS_TABS: Array<{ id: SettingsTab; label: string; icon: any }> = [
  { id: 'source', label: '音源', icon: Radio },
  { id: 'appearance', label: '常规与外观', icon: Palette },
  { id: 'playback', label: '播放与音效', icon: Sliders },
  { id: 'lyric', label: '桌面歌词', icon: DesktopLyricsIcon },
  { id: 'shortcuts', label: '快捷键', icon: Keyboard },
  { id: 'download', label: '下载', icon: Download },
  { id: 'playlist', label: '导入歌单', icon: ListMusic },
  { id: 'advanced', label: '备份与网络', icon: Database },
  { id: 'about', label: '关于', icon: Info },
]

const strip = ref<HTMLElement>()
const draggingTabs = ref(false)
let tabPointerId: number | null = null
let tabPointerStartX = 0
let tabScrollStart = 0
let suppressTabClick = false

function startTabDrag(event: PointerEvent) {
  if (!event.isPrimary || event.button !== 0 || tabPointerId !== null || !strip.value) return
  tabPointerId = event.pointerId
  tabPointerStartX = event.clientX
  tabScrollStart = strip.value.scrollLeft
  suppressTabClick = false
}

function moveTabDrag(event: PointerEvent) {
  const nav = strip.value
  if (event.pointerId !== tabPointerId || !nav) return
  const distance = event.clientX - tabPointerStartX
  if (!draggingTabs.value && Math.abs(distance) < 5) return
  if (!draggingTabs.value) {
    draggingTabs.value = true
    suppressTabClick = true
    nav.setPointerCapture(event.pointerId)
  }
  event.preventDefault()
  nav.scrollLeft = tabScrollStart - distance
}

function endTabDrag(event: PointerEvent) {
  if (event.pointerId !== tabPointerId) return
  tabPointerId = null
  draggingTabs.value = false
  if (strip.value?.hasPointerCapture(event.pointerId)) strip.value.releasePointerCapture(event.pointerId)
}

function guardTabClick(event: MouseEvent) {
  if (!suppressTabClick || event.detail === 0) return
  event.preventDefault()
  event.stopPropagation()
  suppressTabClick = false
}
const settingsSearch = ref('')
const explorationKeyword = ref(String(appStore.settings['player.explorationKeyword'] || ''))
const explorationTagGroups = computed(() => (Object.keys(EXPLORATION_TAG_OPTIONS) as Array<keyof ExplorationTags>).filter(key => playerState.explorationBases.includes(key)).map(key => ({ key, label: EXPLORATION_BASES.find(item => item.id === key)!.label, options: EXPLORATION_TAG_OPTIONS[key] })))
function toggleExplorationBasis(basis: ExplorationBasis) {
  const selected = playerState.explorationBases
  const next = selected.includes(basis) ? selected.filter(item => item !== basis) : [...selected, basis]
  if (next.length) void updateSetting({ 'player.explorationBases': next })
}
function toggleExplorationTag(group: keyof ExplorationTags, tag: string) {
  const selected = playerState.explorationTags[group]
  void updateSetting({ 'player.explorationTags': { ...playerState.explorationTags, [group]: selected.includes(tag) ? selected.filter(item => item !== tag) : [...selected, tag] } })
}
watch(() => appStore.settings['player.explorationKeyword'], value => { explorationKeyword.value = String(value || '') })
const searchableSettings: Partial<Record<SettingsTab, string[]>> = {
  source: ['音源', '导入音源', '音源脚本', '音源测试'],
  appearance: ['主题', '颜色', '界面风格', '字体', '背景', '侧边栏', '启动', '动画', '托盘', '轻量模式'],
  playback: ['已屏蔽歌曲', '不喜欢', '解除屏蔽', '不再推荐', '探索模式', '探索档位', '温和', '中等', '积极', '参考条件', '曲风', '语种', '心情', '场景', '关键词', '歌手', '专辑', '优先音质', '所选音质缺失时', '优先播放本地已下载音质', '点击歌曲时', '播放失败', '下一次重试时间', '最大失败次数', '淡入淡出', '均衡器', '音频输出设备', '音量'],
  lyric: ['桌面歌词', '歌词字体', '字体大小', '翻译', '音译', '字体粗细', '颜色', '对齐', '锁定', '歌词布局'],
  shortcuts: ['快捷键', '全局快捷键', '播放暂停', '上一首', '下一首'],
  download: ['下载', '下载目录', '下载音质', '文件名'],
  playlist: ['导入歌单', 'QQ音乐', '网易云音乐', '歌单链接'],
  advanced: ['备份', '自动备份', '网络', '代理', '缓存', 'WebDAV', '恢复', 'OpenAPI', '数据迁移'],
  about: ['关于', '版本', '检查更新'],
}
const settingsSearchResults = computed(() => {
  const query = settingsSearch.value.trim().toLocaleLowerCase()
  if (!query) return []
  return SETTINGS_TABS.flatMap(tab => (searchableSettings[tab.id] || []).filter(label => `${tab.label} ${label}`.toLocaleLowerCase().includes(query)).map(label => ({ tab, label }))).slice(0, 12)
})
async function selectSearchResult(tab: SettingsTab, label: string) {
  appStore.settingsTab = tab
  settingsSearch.value = ''
  await nextTick()
  const matches = [...(content.value?.querySelectorAll<HTMLElement>('span, h2, h3, label') || [])]
  const element = matches.find(item => item.textContent?.trim() === label) || matches.find(item => item.textContent?.includes(label))
  element?.scrollIntoView({ block: 'center', behavior: reducedMotion() ? 'instant' : 'smooth' })
}
function saveExplorationKeyword() {
  void updateSetting({ 'player.explorationKeyword': explorationKeyword.value.trim() })
}
const marker = ref<HTMLElement>()
const panel = ref<HTMLElement>()
const content = ref<HTMLElement>()
let pressure = 0
let releaseTimer = 0
let lockUntil = 0
let lastWheel = 0
let fromBottom = false
let resizeObserver: ResizeObserver | undefined
const reducedMotion = () => document.documentElement.classList.contains('reduce-effects') ||
  window.matchMedia('(prefers-reduced-motion: reduce)').matches

function alignTab() {
  const nav = strip.value
  const selected = nav?.querySelector<HTMLElement>('[aria-selected="true"]')
  if (!nav || !selected || !marker.value) return
  marker.value.style.width = selected.offsetWidth - 24 + 'px'
  marker.value.style.transform = 'translateX(' + (selected.offsetLeft + 12) + 'px)'
  nav.scrollTo({ left: selected.offsetLeft + (selected.offsetWidth - nav.clientWidth) / 2,
    behavior: reducedMotion() ? 'instant' : 'smooth' })
}

function releaseEdge() {
  window.clearTimeout(releaseTimer)
  pressure = 0
  if (marker.value) marker.value.style.translate = ''
  if (content.value) content.value.style.transform = ''
}

function scrollSettings(event: WheelEvent) {
  const box = panel.value
  if (!box || event.ctrlKey || event.shiftKey || !event.deltaY || Math.abs(event.deltaX) > Math.abs(event.deltaY)) return
  const direction = Math.sign(event.deltaY)
  const now = performance.now()
  const gap = now - lastWheel
  lastWheel = now
  // Ignore the tail of a trackpad gesture, including on pages shorter than the viewport.
  if (now < lockUntil || (lockUntil && gap < 95 && now < lockUntil + 500)) {
    event.preventDefault()
    return
  }
  lockUntil = 0
  for (let el = event.target as HTMLElement; el && el !== box; el = el.parentElement!) {
    if (el.scrollHeight > el.clientHeight && /auto|scroll/.test(getComputedStyle(el).overflowY)) return
  }
  const atEdge = direction > 0 ? box.scrollTop + box.clientHeight >= box.scrollHeight - 1 : box.scrollTop <= 1
  const index = SETTINGS_TABS.findIndex(tab => tab.id === appStore.settingsTab)
  const next = SETTINGS_TABS[index + direction]
  if (!atEdge || !next) {
    releaseEdge()
    return
  }
  event.preventDefault()
  if (Math.sign(pressure) !== direction || gap > 320) releaseEdge()
  const pixels = Math.abs(event.deltaY) * (event.deltaMode === 1 ? 32 : event.deltaMode === 2 ? box.clientHeight : 1)
  pressure += direction * Math.min(100, pixels)
  window.clearTimeout(releaseTimer)
  if (Math.abs(pressure) < 180) {
    const pull = 48 * (1 - Math.exp(-Math.abs(pressure) / 105))
    if (!reducedMotion()) {
      if (content.value) content.value.style.transform = 'translateY(' + (-direction * pull) + 'px)'
      if (marker.value) marker.value.style.translate = direction * pull * 0.4 + 'px'
    }
    releaseTimer = window.setTimeout(releaseEdge, 320)
    return
  }
  lockUntil = now + 380
  fromBottom = direction < 0
  appStore.settingsTab = next.id
}

watch(() => appStore.settingsTab, (tab, previous) => {
  releaseEdge()
  const direction = SETTINGS_TABS.findIndex(t => t.id === tab) > SETTINGS_TABS.findIndex(t => t.id === previous) ? 1 : -1
  const box = panel.value
  if (box) box.scrollTop = fromBottom ? box.scrollHeight : 0
  fromBottom = false
  alignTab()
  if (content.value && !reducedMotion()) {
    content.value.getAnimations().forEach(animation => animation.cancel())
    content.value.animate([
      { opacity: 0.35, transform: 'translateY(' + direction * 48 + 'px)' },
      { opacity: 1, transform: 'translateY(0)' },
    ], { duration: 300, easing: 'cubic-bezier(.2,.8,.2,1)' })
  }
}, { flush: 'post' })

// ==================== Source Tab State ====================
const importUrl = ref('')
const showPasteModal = ref(false)
const pastedScript = ref('')
const importingApi = ref(false)
const editingApiId = ref<string | null>(null)

// ==================== Playlist Tab State (QQ Music Import) ====================
const qqPlaylistInput = ref('')
const importedQqLists = computed(() => appStore.userLists.filter(list => list.source === 'tx' && list.sourceListId))
const repairListId = ref('')
const repairTarget = computed(() => importedQqLists.value.find(list => list.id === repairListId.value &&
  list.sourceListId === parsedQqPlaylist.value?.id))
const parsingQqPlaylist = ref(false)
const qqPlaylistStatus = ref('')
const qqPlaylistError = ref('')
const parsedQqPlaylist = ref<ParsedQqPlaylist | null>(null)
type PreviewTab = 'musics' | 'duplicates' | 'invalid' | 'retained'
const previewTab = ref<PreviewTab>('musics')
const previewTabs = computed(() => {
  const result = parsedQqPlaylist.value
  if (!result) return []
  return ([
    { id: 'musics', label: '可导入', count: result.musics.length },
    { id: 'duplicates', label: '重复', count: result.duplicates.length },
    { id: 'invalid', label: '无效', count: result.invalid.length },
    { id: 'retained', label: '信息不全（已保留）', count: result.retained.length },
  ] as const).filter(tab => tab.count || tab.id === 'musics')
})
const { rowsRef: issueRows, visibleRows: previewIssues, spacing: issueSpacing } = useWindowedRows(() => {
  const tab = previewTab.value
  return tab === 'musics' ? [] : parsedQqPlaylist.value?.[tab] ?? []
}, 36)
const { rowsRef: previewRows, visibleRows: previewSongs, spacing: previewSpacing } =
  useWindowedRows(() => parsedQqPlaylist.value?.musics ?? [], 36)
const qqPlaylistSaveName = ref('')
const savingQqPlaylist = ref(false)
const savedQqPlaylistId = ref('')

// ==================== Playlist Tab State (NetEase Cloud Music Import) ====================
const wyPlaylistInput = ref('')
const parsingWyPlaylist = ref(false)
const wyPlaylistStatus = ref('')
const wyPlaylistError = ref('')
const parsedWyPlaylist = ref<ParsedWyPlaylist | null>(null)
const wyPlaylistSaveName = ref('')
const savingWyPlaylist = ref(false)
const savedWyPlaylistId = ref('')

// ==================== Appearance & General State ====================
const launchAtLogin = ref(Boolean(appStore.settings['common.launchAtLogin'] ?? false))
const launchAtLoginBusy = ref(false)
const startupAutoPlay = computed(() => Boolean(appStore.settings['player.startupAutoPlay'] ?? false))
const customAccentHex = ref(appStore.accentColor || '#fa233b')

const HIDE_COLUMN_OPTIONS = [
  { id: 'duration', label: '时长' },
  { id: 'source', label: '音源' },
  { id: 'quality', label: '音质' },
] as const

const SIDEBAR_ITEM_OPTIONS: Array<{ id: SidebarToggleableId; label: string }> = [
  { id: 'recommend', label: '猜你想听' },
  { id: 'discover', label: '发现歌单' },
  { id: 'leaderboard', label: '排行榜' },
  { id: 'recent', label: '最近收听' },
  { id: 'local', label: '本地音乐' },
  { id: 'statistics', label: '听歌统计' },
  { id: 'love', label: '我的收藏' },
  { id: 'default', label: '试听列表' },
]

const closeBehavior = computed<'minimize' | 'exit'>(() => {
  const raw = appStore.settings['common.closeBehavior']
  if (raw === 'exit' || raw === 'minimize') return raw
  return appStore.settings['common.closeToTray'] === false ? 'exit' : 'minimize'
})

const maxHistoryLength = computed<number>(() => {
  const n = Number(appStore.settings['common.maxHistoryLength'])
  return Number.isFinite(n) && n >= 0 ? Math.min(200, Math.round(n)) : 30
})

// ==================== Desktop Lyric State ====================
const systemFonts = ref<string[]>([])
const loadingSystemFonts = ref(false)
const supportsLocalFonts = typeof window !== 'undefined' && typeof (window as any).queryLocalFonts === 'function'

// ==================== Playback & Audio State ====================
const audioDevices = ref<AudioOutputDeviceOption[]>([])
const loadingAudioDevices = ref(false)

const EQ_PRESETS: Record<string, number[]> = {
  平直: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  流行: [-1, 2, 4, 4, 2, 0, -1, 1, 2, 3],
  摇滚: [5, 3, -2, -3, -1, 2, 4, 5, 5, 4],
  电子: [5, 4, 1, 0, -2, 2, 1, 2, 4, 5],
  爵士: [3, 2, 1, 2, -2, -2, 0, 2, 3, 4],
  古典: [4, 3, 2, 1, -1, -1, 0, 2, 3, 4],
  蓝调: [2, 3, 2, 0, -1, 0, 2, 3, 2, 1],
  乡村: [2, 1, 0, 2, 3, 1, 0, 2, 2, 1],
  舞曲: [4, 5, 2, 0, 0, -2, -3, 0, 3, 4],
  人声: [-2, -2, -1, 2, 4, 4, 3, 1, 0, -1],
  重低音: [7, 6, 4, 2, 0, 0, 0, 0, 0, 0],
  柔和: [2, 1, 0, -1, 0, 1, 2, 2, 1, 0],
}

const minLocalDurationSec = computed<number>(() => {
  const n = Number(appStore.settings['localMusic.minDurationSec'] ?? 0)
  return Number.isFinite(n) && n >= 0 ? n : 0
})

const clickMusicListMode = computed<'replace' | 'normal'>(() =>
  appStore.settings['player.clickMusicList'] === 'normal' ? 'normal' : 'replace',
)

const caseSensitiveInSearch = computed<boolean>(() =>
  Boolean(appStore.settings['player.caseSensitiveInSearch'] ?? false),
)

// ==================== Download Tab State ====================
const downloadQuality = computed<string>(() =>
  String(appStore.settings['download.quality'] || 'follow'),
)
const downloadWhenQualityMissing = computed<'lower' | 'higher' | 'skip'>(() => {
  const v = appStore.settings['download.whenQualityMissing']
  return v === 'higher' || v === 'skip' ? v : 'lower'
})
const downloadFileName = computed<string>(() =>
  String(appStore.settings['download.fileName'] || '歌名 - 歌手'),
)
const downloadMaxNum = computed<number>(() => {
  const n = Number(appStore.settings['download.maxDownloadNum'] ?? 3)
  return Number.isFinite(n) ? Math.max(1, Math.min(20, Math.round(n))) : 3
})
const downloadInterval = computed<number>(() => {
  const n = Number(appStore.settings['download.interval'] ?? 0)
  return Number.isFinite(n) ? Math.max(0, Math.min(60, Math.round(n))) : 0
})
const downloadIntervalJitter = computed<number>(() => {
  const n = Number(appStore.settings['download.intervalJitter'] ?? 0)
  return Number.isFinite(n) ? Math.max(0, Math.min(30, Math.round(n))) : 0
})

// ==================== Shortcuts Tab State ====================
const shortcutBindings = computed<ShortcutBindingsMap>(() => getShortcutBindings())
const enableLocalShortcuts = computed<boolean>(() => appStore.settings['shortcut.enableLocal'] !== false)
const enableGlobalShortcuts = computed<boolean>(() => Boolean(appStore.settings['shortcut.enableGlobal'] ?? false))
const recordingTarget = ref<{ action: ShortcutActionId; scope: 'local' | 'global' } | null>(null)

// ==================== Backup, Migration, Cache & Network State ====================
const migratingLegacy = ref(false)
const lastMigrationSummary = ref('')
const cacheStats = ref<CacheStatsPayload | null>(null)
const loadingCacheStats = ref(false)

const backupIncludeSettings = computed<boolean>(
  () => appStore.settings['backup.includeSettings'] !== false,
)
const backupIncludePlaylists = computed<boolean>(
  () => appStore.settings['backup.includePlaylists'] !== false,
)
const hasBackupSelection = computed<boolean>(
  () => backupIncludeSettings.value || backupIncludePlaylists.value,
)
const backupResumeBehavior = computed<'append' | 'overwrite'>(() =>
  appStore.settings['backup.resumeBehavior'] === 'overwrite' ? 'overwrite' : 'append',
)

const webdavUrl = ref(
  String(
    appStore.settings['backup.webdav.url'] || appStore.settings['backup.settingsWebdav.url'] || '',
  ),
)
const webdavUsername = ref(
  String(
    appStore.settings['backup.webdav.username'] ||
      appStore.settings['backup.settingsWebdav.username'] ||
      '',
  ),
)
const webdavPassword = ref(
  String(
    appStore.settings['backup.webdav.password'] ||
      appStore.settings['backup.settingsWebdav.password'] ||
      '',
  ),
)

const proxyEnable = ref(Boolean(appStore.settings['network.proxy.enable'] ?? false))
const proxyHost = ref(String(appStore.settings['network.proxy.host'] || '127.0.0.1'))
const proxyPort = ref(String(appStore.settings['network.proxy.port'] || '7890'))
const proxyUsername = ref(String(appStore.settings['network.proxy.username'] || ''))
const proxyPassword = ref(String(appStore.settings['network.proxy.password'] || ''))

const openApiEnable = ref(Boolean(appStore.openApiStatus.running))
const openApiPort = ref(Number(appStore.settings['openAPI.port'] || 23330))
const openApiBindLan = ref(Boolean(appStore.settings['openAPI.bindLan'] ?? false))

// Sync individual form refs only when their own backing setting key changes (never wipe unsaved edits in other forms)
watch(
  () => appStore.settings['common.launchAtLogin'],
  (v) => {
    launchAtLogin.value = Boolean(v ?? false)
  },
)
watch(
  () => appStore.settings['common.accentColor'],
  (v) => {
    customAccentHex.value = String(v || '#fa233b')
  },
)
function syncFormFieldsFromSettings() {
  proxyEnable.value = Boolean(appStore.settings['network.proxy.enable'] ?? false)
  proxyHost.value = String(appStore.settings['network.proxy.host'] || '127.0.0.1')
  proxyPort.value = String(appStore.settings['network.proxy.port'] ?? '7890')
  proxyUsername.value = String(appStore.settings['network.proxy.username'] || '')
  proxyPassword.value = String(appStore.settings['network.proxy.password'] || '')
  openApiPort.value = Number(appStore.settings['openAPI.port'] || 23330)
  openApiBindLan.value = Boolean(appStore.settings['openAPI.bindLan'] ?? false)
  webdavUrl.value = String(
    appStore.settings['backup.webdav.url'] || appStore.settings['backup.settingsWebdav.url'] || '',
  )
  webdavUsername.value = String(
    appStore.settings['backup.webdav.username'] ||
      appStore.settings['backup.settingsWebdav.username'] ||
      '',
  )
  webdavPassword.value = String(
    appStore.settings['backup.webdav.password'] ||
      appStore.settings['backup.settingsWebdav.password'] ||
      '',
  )
}

watch(
  () => appStore.settings['network.proxy.enable'],
  (v) => {
    proxyEnable.value = Boolean(v ?? false)
  },
)
watch(
  () => appStore.settings['network.proxy.host'],
  (v) => {
    proxyHost.value = String(v || '127.0.0.1')
  },
)
watch(
  () => appStore.settings['network.proxy.port'],
  (v) => {
    proxyPort.value = String(v ?? '7890')
  },
)
watch(
  () => appStore.settings['network.proxy.username'],
  (v) => {
    proxyUsername.value = String(v || '')
  },
)
watch(
  () => appStore.settings['network.proxy.password'],
  (v) => {
    proxyPassword.value = String(v || '')
  },
)
watch(
  () => appStore.settings['openAPI.port'],
  (v) => {
    openApiPort.value = Number(v || 23330)
  },
)
watch(
  () => appStore.settings['openAPI.bindLan'],
  (v) => {
    openApiBindLan.value = Boolean(v ?? false)
  },
)
watch(
  () => appStore.settings['backup.webdav.url'],
  (v) => {
    webdavUrl.value = String(v || appStore.settings['backup.settingsWebdav.url'] || '')
  },
)
watch(
  () => appStore.settings['backup.webdav.username'],
  (v) => {
    webdavUsername.value = String(v || appStore.settings['backup.settingsWebdav.username'] || '')
  },
)
watch(
  () => appStore.settings['backup.webdav.password'],
  (v) => {
    webdavPassword.value = String(v || appStore.settings['backup.settingsWebdav.password'] || '')
  },
)

watch(
  () => appStore.openApiStatus.running,
  (running) => {
    openApiEnable.value = running
  },
)

watch(
  () => appStore.settingsTab,
  (tab) => {
    stopShortcutRecording()
    if (tab === 'playback') void refreshAudioDevices()
    if (tab === 'advanced') void refreshCacheStats()
  },
)

const activeSourcesList = computed(() => Object.entries(userApi.supportedSources))

function isActiveApiSourceEnabled(source: string): boolean {
  return userApi.enabledSources === null || userApi.enabledSources.includes(source)
}

async function toggleActiveApiSource(source: string) {
  const id = appStore.activeUserApiId
  if (!id) return
  const previous = userApi.enabledSources
  const enabled = previous ?? Object.keys(userApi.supportedSources)
  const next = enabled.includes(source)
    ? enabled.filter((item) => item !== source)
    : [...enabled, source]
  const saved = appStore.settings['common.apiSourcePlatforms']
  const savedMap =
    saved && typeof saved === 'object' && !Array.isArray(saved)
      ? (saved as Record<string, unknown>)
      : {}
  userApi.enabledSources = next
  try {
    await updateSetting({
      'common.apiSourcePlatforms': {
        ...savedMap,
        [id]: next,
      },
    })
  } catch (err) {
    userApi.enabledSources = previous
    pushToast('error', `保存平台选择失败：${err instanceof Error ? err.message : String(err)}`)
  }
}

const activePresetName = computed(() => {
  if (!playerState.eqEnabled) return ''
  for (const [name, gains] of Object.entries(EQ_PRESETS)) {
    if (gains.every((g, i) => g === playerState.eqGains[i])) return name
  }
  return ''
})

// ==================== Desktop Lyric Config & Live Preview ====================
const lyricConfig = computed(() => extractDesktopLyricConfig(appStore.settings))

const previewPrimaryStyle = computed(() =>
  buildPrimaryLyricStyle(lyricConfig.value, 0.62, 0.86),
)
const previewSecondaryStyle = computed(() =>
  buildSecondaryLyricStyle(lyricConfig.value, 0.86),
)
const previewAlignClass = computed(() => {
  if (lyricConfig.value.align === 'left') return 'items-start text-left'
  if (lyricConfig.value.align === 'right') return 'items-end text-right'
  return 'items-center text-center'
})
const previewSecondaryText = computed(() => {
  if (lyricConfig.value.layout === 'single') return ''
  if (lyricConfig.value.showTranslation) {
    return 'On this windy day, I tried to hold your hand'
  }
  if (lyricConfig.value.showRoma) {
    return 'Gua feng zhe tian wo shi guo wo zhe ni shou'
  }
  return '但偏偏 风渐渐 把距离吹得好远'
})

const customSelectedFont = computed(() => {
  const current = lyricConfig.value.fontFamily
  const isPreset = DESKTOP_LYRIC_FONT_OPTIONS.some((o) => o.key === current)
  const inSystem = systemFonts.value.includes(current)
  return !isPreset && !inSystem && current ? current : ''
})

function isColorPresetActive(preset: DesktopLyricColorPreset): boolean {
  return (
    lyricConfig.value.playedColor.toLowerCase() === preset.playedColor.toLowerCase() &&
    lyricConfig.value.unplayColor.toLowerCase() === preset.unplayColor.toLowerCase() &&
    lyricConfig.value.strokeColor.toLowerCase() === preset.strokeColor.toLowerCase()
  )
}

function updateLyricField(patch: Record<string, unknown>) {
  void updateSetting(patch)
}

function applyLyricColorPreset(preset: DesktopLyricColorPreset) {
  updateLyricField({
    'desktopLyric.playedColor': preset.playedColor,
    'desktopLyric.unplayColor': preset.unplayColor,
    'desktopLyric.strokeColor': preset.strokeColor,
  })
}

async function resetDesktopLyricDefaults() {
  await updateSetting(buildDesktopLyricResetPatch())
  if (isTauriRuntime()) {
    await tauriApi.resetDesktopLyricBounds().catch(() => {})
  }
  pushToast('info', '已恢复桌面歌词默认样式与位置')
}

async function resetDesktopLyricPosition() {
  if (!isTauriRuntime()) return
  try {
    await tauriApi.resetDesktopLyricBounds()
    pushToast('success', '已重置桌面歌词窗口位置')
  } catch (err) {
    pushToast('error', `重置位置失败：${err instanceof Error ? err.message : String(err)}`)
  }
}

async function loadSystemFonts() {
  if (!supportsLocalFonts || loadingSystemFonts.value) return
  loadingSystemFonts.value = true
  try {
    const fonts = await (window as any).queryLocalFonts()
    const names = new Set<string>()
    for (const f of fonts || []) {
      if (f?.family && typeof f.family === 'string') {
        names.add(f.family)
      }
    }
    systemFonts.value = Array.from(names).sort((a, b) => a.localeCompare(b, 'zh-CN'))
    pushToast('success', `已读取 ${systemFonts.value.length} 种系统字体`)
  } catch (err) {
    pushToast('info', '未能读取系统字体列表，可继续使用内置字体')
  } finally {
    loadingSystemFonts.value = false
  }
}

// ==================== Source Actions ====================
async function importScriptFile() {
  if (!isTauriRuntime()) {
    pushToast('info', '请在 Tauri 桌面客户端中导入本地脚本文件')
    return
  }
  try {
    const selected = await open({
      multiple: false,
      title: '选择 LX 自定义音源脚本 (.js)',
      filters: [{ name: 'LX Custom Source Script', extensions: ['js'] }],
    })
    if (!selected || typeof selected !== 'string') return
    importingApi.value = true
    const summary = await tauriApi.userApiImportFile(selected)
    await refreshUserApis()
    await activateUserApi(summary.id)
  } catch (err) {
    pushToast('error', `导入脚本失败：${err instanceof Error ? err.message : String(err)}`)
  } finally {
    importingApi.value = false
  }
}

async function importScriptFromUrl() {
  const url = importUrl.value.trim()
  if (!url) return
  importingApi.value = true
  try {
    const summary = await tauriApi.userApiImportUrl(url)
    importUrl.value = ''
    await refreshUserApis()
    await activateUserApi(summary.id)
  } catch (err) {
    pushToast('error', `在线导入失败：${err instanceof Error ? err.message : String(err)}`)
  } finally {
    importingApi.value = false
  }
}

async function importPastedScript() {
  const text = pastedScript.value.trim()
  if (!text) return
  const editingId = editingApiId.value
  const shouldActivate = !editingId || appStore.activeUserApiId === editingId
  importingApi.value = true
  try {
    const summary = editingId
      ? await tauriApi.userApiUpdateText(editingId, text)
      : await tauriApi.userApiImportText(text)
    pastedScript.value = ''
    editingApiId.value = null
    showPasteModal.value = false
    await refreshUserApis()
    if (shouldActivate) {
      await activateUserApi(summary.id)
      if (appStore.activeUserApiId !== summary.id) return
    }
    pushToast('success', editingId ? '已更新自定义音源' : `已导入并启用：${summary.name}`)
  } catch (err) {
    pushToast(
      'error',
      `${editingId ? '更新' : '导入'}音源失败：${err instanceof Error ? err.message : String(err)}`,
    )
  } finally {
    importingApi.value = false
  }
}

async function editUserApi(id: string) {
  try {
    const script = await tauriApi.userApiGetScript(id)
    if (!script) throw new Error('未找到对应的自定义音源脚本')
    editingApiId.value = id
    pastedScript.value = script.script
    showPasteModal.value = true
  } catch (err) {
    pushToast('error', `读取音源失败：${err instanceof Error ? err.message : String(err)}`)
  }
}

function cancelPasteEdit() {
  showPasteModal.value = false
  editingApiId.value = null
  pastedScript.value = ''
}

async function deleteUserApi(id: string) {
  if (appStore.activeUserApiId === id) {
    await activateUserApi('')
  }
  await tauriApi.userApiRemove([id])
  await refreshUserApis()
  pushToast('info', '已删除自定义音源')
}

// ==================== Appearance & General Actions ====================
async function setTheme(theme: ThemeMode) {
  await setThemeMode(theme)
}

async function selectUiStyle(style: UiStyle) {
  await setUiStyle(style)
}

async function setVibrancy(mode: 'mica' | 'acrylic' | 'none') {
  await updateSetting({ 'common.vibrancy': mode })
  if (isTauriRuntime()) {
    const effective = appStore.reduceEffects ? 'none' : mode
    await tauriApi.setVibrancyMode(effective, appStore.resolvedTheme === 'dark').catch(() => {})
  }
}

function setAccentColor(color: string) {
  if (color) customAccentHex.value = color
  void updateSetting({ 'common.accentColor': color })
}

async function toggleReduceEffects() {
  const next = !appStore.reduceEffects
  await updateSetting({ 'common.reduceEffects': next })
}

function setCloseBehavior(mode: 'minimize' | 'exit') {
  void updateSetting({
    'common.closeBehavior': mode,
    'common.closeToTray': mode === 'minimize',
  })
}

async function toggleLaunchAtLogin() {
  if (launchAtLoginBusy.value) return
  const next = !launchAtLogin.value
  launchAtLoginBusy.value = true
  launchAtLogin.value = next
  try {
    await updateSetting({ 'common.launchAtLogin': next })
    if (isTauriRuntime()) {
      launchAtLogin.value = await tauriApi.getLaunchAtLogin()
    }
    pushToast('success', launchAtLogin.value ? '已开启开机自动启动' : '已关闭开机自动启动')
  } catch (err) {
    launchAtLogin.value = !next
    pushToast('error', `修改开机自启失败：${err instanceof Error ? err.message : String(err)}`)
  } finally {
    launchAtLoginBusy.value = false
  }
}

function toggleStartupAutoPlay() {
  const next = !startupAutoPlay.value
  void updateSetting({ 'player.startupAutoPlay': next })
}

function toggleHideColumn(col: string) {
  const set = new Set(appStore.hideColumns)
  if (set.has(col)) set.delete(col)
  else set.add(col)
  void updateSetting({ 'common.musicListHideColumns': Array.from(set) })
}

function toggleSidebarItem(id: SidebarToggleableId) {
  const set = new Set<SidebarToggleableId>(appStore.sidebarHideItems)
  if (set.has(id)) set.delete(id)
  else set.add(id)
  void updateSetting({ 'common.sidebarHideItems': Array.from(set) })
}

function setMaxHistoryLength(len: number) {
  void updateSetting({ 'common.maxHistoryLength': len })
}

function handleClearSearchHistory() {
  clearSearchHistory()
  pushToast('info', '已清空搜索历史')
}

function toggleShowSidebarSource() {
  void updateSetting({ 'common.showSidebarSource': !appStore.showSidebarSource })
}

function toggleLocalMusicMatch() {
  void updateSetting({ 'common.localMusicMatch': !appStore.localMusicMatch })
}

// ==================== Playlist Actions (QQ Music) ====================
function selectImportedQqList() {
  const selected = importedQqLists.value.find(list => list.id === repairListId.value)
  qqPlaylistInput.value = selected?.sourceListId || ''
  parsedQqPlaylist.value = null
  savedQqPlaylistId.value = ''
  qqPlaylistError.value = ''
}

async function handleParseQqPlaylist() {
  const raw = qqPlaylistInput.value.trim()
  if (!raw || parsingQqPlaylist.value || savingQqPlaylist.value) return
  parsingQqPlaylist.value = true
  qqPlaylistError.value = ''
  qqPlaylistStatus.value = '正在识别 QQ 音乐歌单...'
  parsedQqPlaylist.value = null
  savedQqPlaylistId.value = ''
  try {
    const result = await parseQqMusicPlaylist(raw, (status) => {
      qqPlaylistStatus.value = status
    })
    previewTab.value = result.musics.length || !result.invalid.length ? 'musics' : 'invalid'
    parsedQqPlaylist.value = result
    qqPlaylistSaveName.value = result.name
    qqPlaylistStatus.value = ''
    const matches = importedQqLists.value.filter(list => list.sourceListId === result.id)
    if (!repairTarget.value) repairListId.value = matches.length === 1 ? matches[0].id : ''
    pushToast(result.incomplete ? 'info' : 'success', '已解析 ' + result.musics.length + ' 首歌曲')
  } catch (err) {
    qqPlaylistStatus.value = ''
    qqPlaylistError.value = err instanceof Error ? err.message : String(err)
  } finally {
    parsingQqPlaylist.value = false
  }
}

async function repairQqPlaylist() {
  const target = repairTarget.value
  const parsed = parsedQqPlaylist.value
  if (!target || !parsed?.musics.length || savingQqPlaylist.value) return
  savingQqPlaylist.value = true
  try {
    const existing = await tauriApi.dbGetListMusics(target.id)
    const ids = new Set(existing.map(song => song.id))
    const numbers = new Set(existing.filter(song => song.source === 'tx' && song.meta.songId).map(song => String(song.meta.songId)))
    const additions = parsed.musics.filter(song => !ids.has(song.id) && !numbers.has(String(song.meta.songId)))
    await addMusicsToList(target.id, additions, true)
    savedQqPlaylistId.value = target.id
    pushToast('success', additions.length ? '已向「' + target.name + '」补入 ' + additions.length + ' 首' : '没有可补入的新歌曲')
  } catch (error) {
    pushToast('error', '补录失败 ' + String(error))
  } finally { savingQqPlaylist.value = false }
}

async function handleSaveQqPlaylist() {
  const parsed = parsedQqPlaylist.value
  if (!parsed?.musics.length || savingQqPlaylist.value) return
  if (!isTauriRuntime()) {
    pushToast('error', '仅桌面端支持保存到本地歌单')
    return
  }
  savingQqPlaylist.value = true
  try {
    const newId = await saveParsedPlaylistAsUserList({
      name: qqPlaylistSaveName.value.trim() || parsed.name,
      source: 'tx',
      sourceListId: parsed.id,
      cover: parsed.cover,
      desc: parsed.desc,
      musics: parsed.musics,
    })
    savedQqPlaylistId.value = newId
  } catch (err) {
    pushToast('error', `保存歌单失败：${err instanceof Error ? err.message : String(err)}`)
  } finally {
    savingQqPlaylist.value = false
  }
}

function handleOpenSavedQqPlaylist() {
  if (!savedQqPlaylistId.value) return
  appStore.activeTab = 'playlist'
  void loadPlaylistMusics(savedQqPlaylistId.value)
}

function handleResetQqPlaylist() {
  repairListId.value = ''
  qqPlaylistInput.value = ''
  qqPlaylistStatus.value = ''
  qqPlaylistError.value = ''
  parsedQqPlaylist.value = null
  qqPlaylistSaveName.value = ''
  savedQqPlaylistId.value = ''
}

async function handleParseWyPlaylist() {
  const raw = wyPlaylistInput.value.trim()
  if (!raw || parsingWyPlaylist.value || savingWyPlaylist.value) return
  parsingWyPlaylist.value = true
  wyPlaylistError.value = ''
  wyPlaylistStatus.value = '正在识别网易云音乐歌单...'
  parsedWyPlaylist.value = null
  savedWyPlaylistId.value = ''
  try {
    const result = await parseWyMusicPlaylist(raw, status => { wyPlaylistStatus.value = status })
    parsedWyPlaylist.value = result
    wyPlaylistSaveName.value = result.name
    wyPlaylistStatus.value = ''
    pushToast(result.incomplete ? 'info' : 'success', `已解析 ${result.musics.length} 首歌曲`)
  } catch (err) {
    wyPlaylistStatus.value = ''
    wyPlaylistError.value = err instanceof Error ? err.message : String(err)
  } finally {
    parsingWyPlaylist.value = false
  }
}

async function handleSaveWyPlaylist() {
  const parsed = parsedWyPlaylist.value
  if (!parsed?.musics.length || savingWyPlaylist.value) return
  if (!isTauriRuntime()) {
    pushToast('error', '仅桌面端支持保存到本地歌单')
    return
  }
  savingWyPlaylist.value = true
  try {
    savedWyPlaylistId.value = await saveParsedPlaylistAsUserList({
      name: wyPlaylistSaveName.value.trim() || parsed.name,
      source: 'wy',
      sourceListId: parsed.id,
      cover: parsed.cover,
      desc: parsed.desc,
      musics: parsed.musics,
    })
  } catch (err) {
    pushToast('error', `保存歌单失败：${err instanceof Error ? err.message : String(err)}`)
  } finally {
    savingWyPlaylist.value = false
  }
}

function handleOpenSavedWyPlaylist() {
  if (!savedWyPlaylistId.value) return
  appStore.activeTab = 'playlist'
  void loadPlaylistMusics(savedWyPlaylistId.value)
}

function handleResetWyPlaylist() {
  wyPlaylistInput.value = ''
  wyPlaylistStatus.value = ''
  wyPlaylistError.value = ''
  parsedWyPlaylist.value = null
  wyPlaylistSaveName.value = ''
  savedWyPlaylistId.value = ''
}

// ==================== Playback & Audio Actions ====================
async function refreshAudioDevices() {
  loadingAudioDevices.value = true
  try {
    audioDevices.value = await player.listAudioOutputDevices()
  } finally {
    loadingAudioDevices.value = false
  }
}

async function selectAudioOutputDevice(deviceId: string) {
  try {
    const ok = await player.setAudioOutputDevice(deviceId)
    if (!ok) {
      pushToast('error', '当前运行环境不支持切换该音频输出设备或设备不可用')
      return
    }
    await updateSetting({ 'player.audioOutputDevice': deviceId })
    pushToast('success', '已切换音频输出设备')
  } catch (err) {
    pushToast('error', `切换输出设备失败：${err instanceof Error ? err.message : String(err)}`)
  }
}

function toggleEqEnabled() {
  const next = !playerState.eqEnabled
  player.setEq(next, playerState.eqGains)
  void updateSetting({ 'player.eqEnable': next, 'player.eqGains': [...playerState.eqGains] })
}

function applyEqPreset(gains: number[]) {
  player.setEq(true, gains)
  void updateSetting({ 'player.eqEnable': true, 'player.eqGains': [...gains] })
}

function onEqSliderChange(idx: number, val: number) {
  const next = [...playerState.eqGains]
  next[idx] = val
  player.setEq(playerState.eqEnabled, next)
}

function commitEqSettings() {
  void updateSetting({ 'player.eqEnable': playerState.eqEnabled, 'player.eqGains': [...playerState.eqGains] })
}

function toggleAutoSwitchSource() {
  void updateSetting({ 'common.autoSwitchSource': !playerState.autoSwitchSource })
}

function toggleCrossfade() {
  void updateSetting({ 'player.crossfade': !playerState.crossfadeEnabled })
}

function setCrossfadeDuration(sec: number) {
  const clamped = Math.max(1, Math.min(12, Math.round(sec)))
  void updateSetting({ 'player.crossfadeDuration': clamped })
}

// ==================== Download Actions ====================
async function pickDownloadDir() {
  if (!isTauriRuntime()) return
  const selected = await open({
    directory: true,
    multiple: false,
    title: '选择默认下载保存目录',
  })
  if (selected && typeof selected === 'string') {
    await updateSetting({ 'download.savePath': selected })
    pushToast('success', '已更新下载目录')
  }
}

async function openDownloadDir() {
  if (!isTauriRuntime()) return
  const dir = String(appStore.settings['download.savePath'] || appStore.appInfo?.defaultDownloadDir || '')
  if (!dir) return
  try {
    await openPath(dir)
  } catch (err) {
    pushToast('error', `无法打开目录：${err instanceof Error ? err.message : String(err)}`)
  }
}

function toggleDownloadFlag(key: 'download.isDownloadLrc' | 'download.isEmbedPic' | 'download.isEmbedLyric') {
  const current = Boolean(appStore.settings[key] ?? true)
  void updateSetting({ [key]: !current })
}

// ==================== Shortcuts Actions ====================
let globalSuspendedForRecording = false

function startShortcutRecording(action: ShortcutActionId, scope: 'local' | 'global') {
  recordingTarget.value = { action, scope }
  shortcutStatus.recording = true
  if (enableGlobalShortcuts.value && !globalSuspendedForRecording) {
    globalSuspendedForRecording = true
    void unregisterAllGlobalShortcuts()
  }
}

function stopShortcutRecording(skipGlobalResync = false) {
  recordingTarget.value = null
  shortcutStatus.recording = false
  if (globalSuspendedForRecording) {
    globalSuspendedForRecording = false
    if (!skipGlobalResync && enableGlobalShortcuts.value) {
      void syncGlobalShortcuts()
    }
  }
}

async function saveShortcutBinding(
  action: ShortcutActionId,
  scope: 'local' | 'global',
  value: string,
) {
  const normalized = value ? normalizeShortcutString(value) : ''
  const nextBindings: ShortcutBindingsMap = JSON.parse(JSON.stringify(shortcutBindings.value))
  if (normalized) {
    for (const meta of SHORTCUT_ACTION_META) {
      const existing = normalizeShortcutString(nextBindings[meta.id][scope] || '')
      if (
        meta.id !== action &&
        existing &&
        existing.toLowerCase() === normalized.toLowerCase()
      ) {
        nextBindings[meta.id][scope] = ''
        pushToast('info', `已解除「${meta.label}」冲突的快捷键`)
      }
    }
  }
  nextBindings[action][scope] = normalized
  await updateSetting({ 'shortcut.bindings': nextBindings })
  if (scope === 'global' || enableGlobalShortcuts.value) {
    await syncGlobalShortcuts()
  }
}

function onRecorderKeydown(e: KeyboardEvent) {
  if (!recordingTarget.value) return
  e.preventDefault()
  e.stopPropagation()

  const { action, scope } = recordingTarget.value
  if (e.key === 'Escape') {
    stopShortcutRecording()
    return
  }
  if (e.key === 'Backspace' || e.key === 'Delete') {
    stopShortcutRecording(true)
    void saveShortcutBinding(action, scope, '')
    return
  }
  const combo = eventToShortcutString(e)
  if (!combo) return

  // Global shortcuts should include at least one modifier key or function key to avoid locking typing
  if (scope === 'global' && !combo.includes('+') && !/^F([1-9]|1[0-2])$/.test(combo)) {
    pushToast('info', '全局快捷键请使用组合键（如 Alt+P）或功能键 F1-F12')
    return
  }

  stopShortcutRecording(true)
  void saveShortcutBinding(action, scope, combo)
}

async function resetShortcutsToDefault() {
  stopShortcutRecording()
  await updateSetting({
    'shortcut.bindings': JSON.parse(JSON.stringify(DEFAULT_SHORTCUT_BINDINGS)),
  })
  await syncGlobalShortcuts()
  pushToast('info', '已恢复默认快捷键')
}

// ==================== Backup, Migration, Cache & Network Actions ====================
async function refreshCacheStats() {
  if (!isTauriRuntime()) return
  loadingCacheStats.value = true
  try {
    cacheStats.value = await tauriApi.getCacheStats()
  } catch {
    // ignore
  } finally {
    loadingCacheStats.value = false
  }
}

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B'
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
}

async function openDataDir() {
  if (!isTauriRuntime() || !appStore.appInfo?.dataDir) return
  try {
    await openPath(appStore.appInfo.dataDir)
  } catch (err) {
    pushToast('error', `无法打开数据目录：${err instanceof Error ? err.message : String(err)}`)
  }
}

function formatExportSummary(
  report: { settingsCount: number; musicsCount: number },
  includeSettings: boolean,
  includePlaylists: boolean,
): string {
  const parts: string[] = []
  if (includeSettings) parts.push(`${report.settingsCount} 项设置`)
  if (includePlaylists) parts.push(`${report.musicsCount} 首歌曲`)
  return parts.join('、') || '数据'
}

function formatRestoreSummary(report: {
  settingsRestored: number
  settingsSkipped: number
  settingsIncluded: boolean
  listsRestored: number
  musicsRestored: number
  skippedLocal: number
  playlistsIncluded: boolean
}): string {
  const parts: string[] = []
  if (report.settingsIncluded) {
    const skippedNote = report.settingsSkipped > 0 ? `（保留本机 ${report.settingsSkipped} 项）` : ''
    parts.push(`${report.settingsRestored} 项设置${skippedNote}`)
  }
  if (report.playlistsIncluded) {
    const skippedLocal = report.skippedLocal > 0 ? `（跳过 ${report.skippedLocal} 首失效本地音频）` : ''
    parts.push(`${report.listsRestored} 个歌单、${report.musicsRestored} 首歌曲${skippedLocal}`)
  }
  return parts.join('，') || '已完成'
}

function ensureBackupSelection(): boolean {
  if (hasBackupSelection.value) return true
  pushToast('info', '请至少选择一项备份内容（设置或歌单）')
  return false
}

async function handleExportBackupFile() {
  if (!isTauriRuntime() || backupBusy.value || !ensureBackupSelection()) return
  const includeSettings = backupIncludeSettings.value
  const includePlaylists = backupIncludePlaylists.value
  const target = await save({
    title: '导出备份',
    defaultPath: `enjo-music-backup-${new Date().toISOString().slice(0, 10)}.json`,
    filters: [{ name: 'JSON 备份文件', extensions: ['json'] }],
  })
  if (!target || backupBusy.value) return
  backupBusy.value = true
  try {
    await flushPendingSettings()
    const report = await tauriApi.backupExportBundleFile(target, includeSettings, includePlaylists)
    pushToast(
      'success',
      `已导出 ${formatExportSummary(report, includeSettings, includePlaylists)} 到本地文件`,
    )
  } catch (err) {
    pushToast('error', `导出备份失败：${err instanceof Error ? err.message : String(err)}`)
  } finally {
    backupBusy.value = false
  }
}

async function handleImportBackupFile() {
  if (!isTauriRuntime() || backupBusy.value || !ensureBackupSelection()) return
  const includeSettings = backupIncludeSettings.value
  const includePlaylists = backupIncludePlaylists.value
  const selected = await open({
    multiple: false,
    title: '选择备份文件 (.json)',
    filters: [{ name: 'JSON 备份文件', extensions: ['json'] }],
  })
  if (!selected || typeof selected !== 'string' || backupBusy.value) return
  backupBusy.value = true
  try {
    await flushPendingSettings()
    const report = await tauriApi.backupImportBundleFile(
      selected,
      includeSettings,
      includePlaylists,
      backupResumeBehavior.value === 'overwrite',
    )
    if (report.settingsIncluded) {
      await reloadSettingsRuntime()
      syncFormFieldsFromSettings()
    }
    if (report.playlistsIncluded) {
      await refreshPlaylists()
      await refreshLoveIds()
      await loadPlaylistMusics(appStore.activeListId)
    }
    const summary = formatRestoreSummary(report)
    if (report.settingsWarnings && report.settingsWarnings.length > 0) {
      pushToast(
        'error',
        `已恢复 ${summary}，但部分服务未生效：${report.settingsWarnings.join('；')}`,
      )
    } else {
      pushToast('success', `恢复完成：${summary}`)
    }
  } catch (err) {
    pushToast('error', `导入备份失败：${err instanceof Error ? err.message : String(err)}`)
  } finally {
    backupBusy.value = false
  }
}

async function saveWebdavConfig() {
  const changed = webdavUrl.value.trim() !== appStore.settings['backup.webdav.url'] ||
    webdavUsername.value.trim() !== appStore.settings['backup.webdav.username']
  await updateSetting({
    ...(changed ? { 'backup.auto.webdav': { ...getPlan('webdav'), last: 0, file: '', since: Date.now() } } : {}),
    'backup.webdav.url': webdavUrl.value.trim(),
    'backup.webdav.username': webdavUsername.value.trim(),
    'backup.webdav.password': webdavPassword.value,
  })
}

async function handleWebdavTest() {
  if (!isTauriRuntime() || backupBusy.value) return
  backupBusy.value = true
  try {
    await saveWebdavConfig()
    const msg = await tauriApi.backupWebdavTest(
      webdavUrl.value.trim(),
      webdavUsername.value.trim(),
      webdavPassword.value,
    )
    pushToast('success', msg || 'WebDAV 连接成功')
  } catch (err) {
    pushToast('error', `WebDAV 测试失败：${err instanceof Error ? err.message : String(err)}`)
  } finally {
    backupBusy.value = false
  }
}

async function handleWebdavUpload() {
  if (!isTauriRuntime() || backupBusy.value || !ensureBackupSelection()) return
  const includeSettings = backupIncludeSettings.value
  const includePlaylists = backupIncludePlaylists.value
  backupBusy.value = true
  try {
    await saveWebdavConfig()
    await flushPendingSettings()
    const report = await tauriApi.backupWebdavUploadBundle(
      webdavUrl.value.trim(),
      webdavUsername.value.trim(),
      webdavPassword.value,
      includeSettings,
      includePlaylists,
    )
    pushToast(
      'success',
      `已上传 ${formatExportSummary(report, includeSettings, includePlaylists)} 到 WebDAV`,
    )
  } catch (err) {
    pushToast('error', `WebDAV 上传失败：${err instanceof Error ? err.message : String(err)}`)
  } finally {
    backupBusy.value = false
  }
}

async function handleWebdavDownload(automatic = false) {
  if (!isTauriRuntime() || backupBusy.value || !ensureBackupSelection()) return
  const includeSettings = backupIncludeSettings.value
  const includePlaylists = backupIncludePlaylists.value
  backupBusy.value = true
  try {
    await saveWebdavConfig()
    await flushPendingSettings()
    const file = automatic ? getPlan('webdav').file : undefined
    if (automatic && !file) throw new Error('当前路径没有自动备份记录')
    const report = await tauriApi.backupWebdavDownloadBundle(
      webdavUrl.value.trim(),
      webdavUsername.value.trim(),
      webdavPassword.value,
      includeSettings,
      includePlaylists,
      backupResumeBehavior.value === 'overwrite',
      file,
    )
    if (report.settingsIncluded) {
      await reloadSettingsRuntime()
      syncFormFieldsFromSettings()
    }
    if (report.playlistsIncluded) {
      await refreshPlaylists()
      await refreshLoveIds()
      await loadPlaylistMusics(appStore.activeListId)
    }
    const summary = formatRestoreSummary(report)
    if (report.settingsWarnings && report.settingsWarnings.length > 0) {
      pushToast(
        'error',
        `已从 WebDAV 恢复 ${summary}，但部分服务未生效：${report.settingsWarnings.join('；')}`,
      )
    } else {
      pushToast('success', `已从 WebDAV 恢复 ${summary}`)
    }
  } catch (err) {
    pushToast('error', `WebDAV 恢复失败：${err instanceof Error ? err.message : String(err)}`)
  } finally {
    backupBusy.value = false
  }
}

async function handleMigrateLegacy(chooseCustomDir = false) {
  let customDir: string | undefined
  if (chooseCustomDir && isTauriRuntime()) {
    const selected = await open({
      directory: true,
      multiple: false,
      title: '选择原版 LX Music 数据目录',
    })
    if (!selected || typeof selected !== 'string') return
    customDir = selected
  }
  migratingLegacy.value = true
  try {
    const report = await importLegacyLxData(customDir)
    lastMigrationSummary.value = `已导入 ${report.listsImported} 个歌单、${report.musicsImported} 首歌曲、${report.lyricsImported} 条歌词、${report.userApisImported} 个音源`
    void refreshCacheStats()
  } catch (err) {
    pushToast('error', `数据迁移失败：${err instanceof Error ? err.message : String(err)}`)
  } finally {
    migratingLegacy.value = false
  }
}

async function saveProxySettings() {
  const parsedPort = Number.parseInt(proxyPort.value.trim(), 10)
  await updateSetting({
    'network.proxy.enable': proxyEnable.value,
    'network.proxy.host': proxyHost.value.trim(),
    'network.proxy.port': Number.isFinite(parsedPort) && parsedPort > 0 ? parsedPort : 0,
    'network.proxy.username': proxyUsername.value.trim(),
    'network.proxy.password': proxyPassword.value,
  })
  pushToast('success', '代理设置已应用')
}

async function applyOpenApiSettings() {
  try {
    const status = await tauriApi.openApiSetServer(
      openApiEnable.value,
      Number(openApiPort.value) || 23330,
      openApiBindLan.value,
    )
    appStore.openApiStatus = status
    await updateSetting({
      'openAPI.enable': openApiEnable.value,
      'openAPI.port': Number(openApiPort.value) || 23330,
      'openAPI.bindLan': openApiBindLan.value,
    })
    pushToast('success', status.running ? `OpenAPI 已启动：${status.address}` : 'OpenAPI 已关闭')
  } catch (err) {
    pushToast('error', `OpenAPI 启动失败：${err instanceof Error ? err.message : String(err)}`)
  }
}

async function clearUrlCache() {
  clearMusicUrlMemoryCache()
  await tauriApi.dbClearMusicUrls()
  void refreshCacheStats()
  pushToast('success', '已清空播放链接缓存')
}

async function clearLyricCache() {
  await tauriApi.dbClearLyrics()
  void refreshCacheStats()
  pushToast('success', '已清空歌词缓存')
}

onMounted(() => {
  alignTab()
  window.addEventListener('pointerup', endTabDrag)
  window.addEventListener('pointercancel', endTabDrag)
  resizeObserver = new ResizeObserver(alignTab)
  if (strip.value) resizeObserver.observe(strip.value)
  window.addEventListener('keydown', onRecorderKeydown, true)
  if (isTauriRuntime()) {
    void tauriApi
      .getLaunchAtLogin()
      .then((enabled) => {
        launchAtLogin.value = enabled
      })
      .catch(() => {})
  }
  if (appStore.settingsTab === 'playback') void refreshAudioDevices()
  if (appStore.settingsTab === 'advanced') void refreshCacheStats()
})

onUnmounted(() => {
  releaseEdge()
  window.removeEventListener('pointerup', endTabDrag)
  window.removeEventListener('pointercancel', endTabDrag)
  resizeObserver?.disconnect()
  window.removeEventListener('keydown', onRecorderKeydown, true)
  stopShortcutRecording()
})
</script>

<template>
  <div class="h-full flex flex-col overflow-hidden pt-[62px]">
    <!-- Fixed Top Header + Horizontal Tab Strip -->
    <div class="shrink-0 px-8 lg:px-10 border-b border-[var(--ms-hairline)]">
      <div class="max-w-[780px] mx-auto">
        <div class="flex items-center justify-between pt-1 pb-3">
          <h1 class="ms-page-title ms-page-title--compact text-[var(--ms-text)]">
            设置
          </h1>
          <div class="relative w-64 max-w-[65%]">
            <Search class="absolute left-3 top-2.5 w-3.5 h-3.5 text-[var(--ms-muted)]" />
            <input v-model="settingsSearch" type="search" aria-label="搜索设置" placeholder="搜索设置" class="w-full h-9 pl-9 pr-3 rounded-lg border border-[var(--ms-hairline)] bg-[var(--ms-surface)] text-[12px] text-[var(--ms-text)] outline-none focus:border-[var(--ms-accent)]" @keydown.esc="settingsSearch = ''" @keydown.enter="settingsSearchResults[0] && selectSearchResult(settingsSearchResults[0].tab.id, settingsSearchResults[0].label)" />
            <div v-if="settingsSearch.trim()" class="absolute right-0 top-11 z-50 w-full max-h-80 overflow-y-auto rounded-xl border border-[var(--ms-hairline)] bg-[var(--ms-bg-solid)] shadow-xl p-1">
              <button v-for="result in settingsSearchResults" :key="result.tab.id + result.label" type="button" class="w-full flex items-center justify-between gap-2 px-3 py-2 rounded-lg text-left text-[12px] text-[var(--ms-text)] hover:bg-[var(--ms-surface)]" @click="selectSearchResult(result.tab.id, result.label)">
                <span>{{ result.label }}</span><span class="text-[10px] text-[var(--ms-muted)]">{{ result.tab.label }}</span>
              </button>
              <p v-if="!settingsSearchResults.length" class="px-3 py-2 text-[12px] text-[var(--ms-muted)]">没有相关设置</p>
            </div>
          </div>
        </div>

        <nav
          ref="strip"
          role="tablist"
          aria-label="设置分类"
          class="settings-tabs relative flex items-center gap-0.5 overflow-x-auto no-scrollbar -mb-px select-none"
          :class="{ 'is-dragging': draggingTabs }"
          @pointerdown="startTabDrag"
          @pointermove="moveTabDrag"
          @pointerup="endTabDrag"
          @pointercancel="endTabDrag"
          @lostpointercapture="endTabDrag"
          @click.capture="guardTabClick"
          @dragstart.prevent
        >
          <button
            v-for="tab in SETTINGS_TABS"
            :key="tab.id"
            type="button"
            role="tab"
            :aria-selected="appStore.settingsTab === tab.id"
            class="relative shrink-0 px-3 py-2.5 text-[13px] font-medium flex items-center gap-1.5 whitespace-nowrap transition-colors duration-150 cursor-pointer"
            :class="
              appStore.settingsTab === tab.id
                ? 'text-[var(--ms-text)]'
                : 'text-[var(--ms-muted)] hover:text-[var(--ms-text)]'
            "
            @click="appStore.settingsTab = tab.id"
          >
            <component
              :is="tab.icon"
              class="w-[15px] h-[15px] shrink-0 transition-colors"
              :style="{
                color: appStore.settingsTab === tab.id ? 'var(--ms-accent)' : 'currentColor',
              }"
            />
            <span>{{ tab.label }}</span>
          </button>
          <span ref="marker" aria-hidden="true" class="tab-marker absolute left-0 bottom-0 h-[2px] rounded-full bg-[var(--ms-accent)]" />
        </nav>
      </div>
    </div>

    <!-- Active Tab Panel Content -->
    <div ref="panel" role="tabpanel" class="flex-1 min-h-0 overflow-y-auto overscroll-contain px-8 lg:px-10 pt-5 pb-[112px]" @wheel="scrollSettings">
      <div ref="content" class="settings-content max-w-[780px] mx-auto space-y-4">
        <!-- ==================== 1. 音源 ==================== -->
        <template v-if="appStore.settingsTab === 'source'">
          <section class="ms-card rounded-[14px] overflow-hidden divide-y divide-[var(--ms-hairline)]">
            <!-- Status Row -->
            <div class="px-5 py-3.5 flex flex-wrap items-center justify-between gap-2.5">
              <div class="flex items-center gap-2 text-[13px] font-medium">
                <CheckCircle2 v-if="userApi.status" class="w-4 h-4 shrink-0 text-emerald-500" />
                <AlertTriangle v-else class="w-4 h-4 shrink-0 text-amber-500" />
                <span class="text-[var(--ms-text)]">
                  {{
                    appStore.userApiLoading
                      ? '正在加载音源...'
                      : userApi.status
                        ? userApi.message || '音源运行正常'
                        : userApi.message || '未启用音源'
                  }}
                </span>
              </div>

              <div v-if="activeSourcesList.length > 0" class="flex flex-wrap items-center gap-1">
                <button
                  v-for="[src, cfg] in activeSourcesList"
                  :key="src"
                  type="button"
                  :aria-pressed="isActiveApiSourceEnabled(src)"
                  :title="`${SOURCE_META[src as OnlineSourceId]?.name || cfg.name || src}：${isActiveApiSourceEnabled(src) ? '已启用' : '已停用'}`"
                  class="px-2 py-0.5 rounded-md text-[11px] font-medium border transition-colors"
                  :class="
                    isActiveApiSourceEnabled(src)
                      ? 'bg-[var(--ms-accent-soft)] text-[var(--ms-accent)] border-[var(--ms-accent-ring)]'
                      : 'bg-[var(--ms-surface)] text-[var(--ms-faint)] border-[var(--ms-hairline)]'
                  "
                  @click="toggleActiveApiSource(src)"
                >
                  {{ SOURCE_META[src as OnlineSourceId]?.short || src.toUpperCase() }}
                </button>
              </div>
            </div>

            <!-- Import Controls -->
            <div class="px-5 py-3.5 space-y-2.5">
              <div class="flex items-center gap-2">
                <div class="relative flex-1 min-w-0">
                  <Link2 class="w-3.5 h-3.5 text-[var(--ms-faint)] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    v-model="importUrl"
                    type="text"
                    placeholder="输入音源脚本链接 (https://.../xxx.js)"
                    class="w-full h-9 pl-8.5 pr-3 rounded-[9px] bg-[var(--ms-surface)] border border-[var(--ms-hairline)] text-[12.5px] text-[var(--ms-text)] placeholder:text-[var(--ms-faint)] outline-none focus:border-[var(--ms-accent)] transition-colors"
                    @keydown.enter="importScriptFromUrl"
                  />
                </div>
                <button
                  type="button"
                  :disabled="!importUrl.trim() || importingApi"
                  class="ms-pill-secondary h-9 px-3.5 text-[12.5px] shrink-0 disabled:opacity-40"
                  @click="importScriptFromUrl"
                >
                  在线导入
                </button>
                <button
                  type="button"
                  :disabled="importingApi"
                  class="ms-pill-primary h-9 px-3.5 text-[12.5px] shrink-0 disabled:opacity-50"
                  @click="importScriptFile"
                >
                  <Upload class="w-3.5 h-3.5" />
                  本地 .js
                </button>
                <button
                  type="button"
                  class="ms-pill-secondary h-9 px-3 text-[12.5px] shrink-0"
                  @click="showPasteModal = !showPasteModal"
                >
                  <FileCode2 class="w-3.5 h-3.5 text-[var(--ms-muted)]" />
                  粘贴
                </button>
              </div>

              <div
                v-if="showPasteModal"
                class="space-y-2.5 p-3 rounded-[10px] bg-[var(--ms-surface)] border border-[var(--ms-hairline)]"
              >
                <div class="text-[12px] font-medium text-[var(--ms-text)]">
                  {{ editingApiId ? '编辑音源脚本' : '粘贴音源脚本' }}
                </div>
                <textarea
                  v-model="pastedScript"
                  rows="5"
                  placeholder="粘贴自定义音源脚本内容..."
                  class="w-full bg-transparent text-[12px] font-mono text-[var(--ms-text)] placeholder:text-[var(--ms-faint)] outline-none resize-y"
                />
                <div class="flex justify-end gap-2">
                  <button
                    type="button"
                    class="ms-pill-secondary h-8 px-3.5 text-[12px]"
                    @click="cancelPasteEdit"
                  >
                    取消
                  </button>
                  <button
                    type="button"
                    :disabled="!pastedScript.trim() || importingApi"
                    class="ms-pill-primary h-8 px-4 text-[12px] disabled:opacity-40"
                    @click="importPastedScript"
                  >
                    {{ editingApiId ? '保存修改' : '保存并启用' }}
                  </button>
                </div>
              </div>
            </div>

            <!-- Installed Sources List -->
            <div class="px-5 py-3.5">
              <div
                v-if="appStore.userApiList.length === 0"
                class="text-[13px] text-[var(--ms-muted)] py-3 text-center"
              >
                暂无已导入的音源
              </div>
              <div v-else class="space-y-1.5">
                <div
                  v-for="item in appStore.userApiList"
                  :key="item.id"
                  class="flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-[10px] border transition-colors cursor-pointer"
                  :class="
                    appStore.activeUserApiId === item.id
                      ? 'bg-[var(--ms-accent-soft)] border-[var(--ms-accent-ring)]'
                      : 'border-[var(--ms-hairline)] hover:bg-[var(--ms-hover)]'
                  "
                  @click="activateUserApi(item.id)"
                >
                  <div class="flex items-center gap-3 min-w-0">
                    <div
                      class="w-4 h-4 rounded-full border-2 flex items-center justify-center shrink-0 transition-colors"
                      :class="
                        appStore.activeUserApiId === item.id
                          ? 'border-[var(--ms-accent)]'
                          : 'border-[var(--ms-faint)]'
                      "
                    >
                      <div
                        v-if="appStore.activeUserApiId === item.id"
                        class="w-2 h-2 rounded-full bg-[var(--ms-accent)]"
                      />
                    </div>
                    <div class="flex items-center gap-2 min-w-0">
                      <span class="text-[13.5px] font-medium text-[var(--ms-text)] truncate">
                        {{ item.name }}
                      </span>
                    </div>
                  </div>

                  <div class="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      class="ms-icon-btn w-7 h-7 text-[var(--ms-faint)] hover:text-[var(--ms-accent)]"
                      title="编辑音源脚本"
                      aria-label="编辑音源脚本"
                      @click.stop="editUserApi(item.id)"
                    >
                      <Pencil class="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      class="ms-icon-btn w-7 h-7 text-[var(--ms-faint)] hover:text-[var(--ms-accent)]"
                      title="删除音源"
                      aria-label="删除音源"
                      @click.stop="deleteUserApi(item.id)"
                    >
                      <Trash2 class="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              </div>
            </div>
          </section>

          <section class="ms-card rounded-[14px] overflow-hidden divide-y divide-[var(--ms-hairline)]">
            <div class="px-5 py-3.5 flex items-center justify-between gap-3">
              <span class="text-[13.5px] font-medium text-[var(--ms-text)]">在左下角显示当前音源</span>
              <button
                type="button"
                role="switch"
                aria-label="在左下角显示当前音源"
                :aria-checked="appStore.showSidebarSource"
                :data-checked="String(appStore.showSidebarSource)"
                class="ms-switch"
                @click="toggleShowSidebarSource"
              >
                <span class="ms-switch-knob" />
              </button>
            </div>
            <div class="px-5 py-3.5 flex items-center justify-between gap-3">
              <div class="flex items-center gap-1.5">
                <span class="text-[13.5px] font-medium text-[var(--ms-text)]">本地歌曲匹配</span>
                <HelpTip text="播放本地歌曲缺少歌词或封面时，临时通过音源匹配补全显示，不修改原文件" />
              </div>
              <button
                type="button"
                role="switch"
                aria-label="本地歌曲匹配"
                :aria-checked="appStore.localMusicMatch"
                :data-checked="String(appStore.localMusicMatch)"
                class="ms-switch"
                @click="toggleLocalMusicMatch"
              >
                <span class="ms-switch-knob" />
              </button>
            </div>
          </section>

        </template>

        <!-- 导入歌单 -->
        <template v-else-if="appStore.settingsTab === 'playlist'">
          <section class="ms-card rounded-[14px] overflow-hidden divide-y divide-[var(--ms-hairline)]">
            <!-- Header Row -->
            <div class="px-5 py-3.5 flex items-center justify-between gap-2.5">
              <div class="flex items-center gap-1.5">
                <span class="text-[13.5px] font-medium text-[var(--ms-text)]">QQ 音乐歌单解析</span>
                <HelpTip text="支持链接或数字 ID。可保留暂无播放编号的歌曲，能否播放取决于音源。" />
              </div>
              <span class="px-2 py-0.5 rounded-md text-[11px] font-medium bg-emerald-500/12 text-emerald-500 border border-emerald-500/20">
                仅匹配 QQ 音乐曲库
              </span>
            </div>

            <!-- Input Row -->
            <div class="px-5 py-3.5 space-y-2.5">
              <select v-if="importedQqLists.length" v-model="repairListId" aria-label="选择已导入的 QQ 歌单"
                class="w-full h-9 rounded-[9px] px-3 bg-[var(--ms-surface)] text-[12.5px] text-[var(--ms-text)] border border-[var(--ms-hairline)]"
                :disabled="parsingQqPlaylist || savingQqPlaylist"
                @change="selectImportedQqList">
                <option value="">选择已导入的歌单进行补录</option>
                <option v-for="list in importedQqLists" :key="list.id" :value="list.id">{{ list.name }} · {{ appStore.listCounts[list.id] || 0 }} 首</option>
              </select>
              <div class="flex items-center gap-2">
                <div class="relative flex-1 min-w-0">
                  <Link2 class="w-3.5 h-3.5 text-[var(--ms-faint)] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    v-model="qqPlaylistInput"
                    :disabled="parsingQqPlaylist || savingQqPlaylist"
                    @input="repairListId = ''; parsedQqPlaylist = null; savedQqPlaylistId = ''"
                    type="text"
                    placeholder="粘贴 QQ 音乐歌单链接、分享文案或歌单 ID"
                    class="w-full h-9 pl-8.5 pr-3 rounded-[9px] bg-[var(--ms-surface)] border border-[var(--ms-hairline)] text-[12.5px] text-[var(--ms-text)] placeholder:text-[var(--ms-faint)] outline-none focus:border-[var(--ms-accent)] transition-colors"
                    @keydown.enter="handleParseQqPlaylist"
                  />
                </div>
                <button
                  type="button"
                  :disabled="!qqPlaylistInput.trim() || parsingQqPlaylist || savingQqPlaylist"
                  class="ms-pill-primary h-9 px-4 text-[12.5px] shrink-0 disabled:opacity-45"
                  @click="handleParseQqPlaylist"
                >
                  {{ parsingQqPlaylist ? '解析中...' : '解析歌单' }}
                </button>
                <button
                  v-if="parsedQqPlaylist || qqPlaylistInput || qqPlaylistError"
                  type="button"
                  :disabled="parsingQqPlaylist || savingQqPlaylist"
                  class="ms-pill-secondary h-9 px-3 text-[12.5px] shrink-0 disabled:opacity-45"
                  @click="handleResetQqPlaylist"
                >
                  清空
                </button>
              </div>

              <div
                v-if="qqPlaylistStatus"
                class="flex items-center gap-2 text-[12px] text-[var(--ms-muted)]"
              >
                <RefreshCw class="w-3.5 h-3.5 animate-spin text-[var(--ms-accent)] shrink-0" />
                <span>{{ qqPlaylistStatus }}</span>
              </div>

              <div
                v-if="qqPlaylistError"
                class="flex items-center gap-2 px-3 py-2 rounded-[9px] bg-red-500/10 border border-red-500/20 text-[12px] text-red-500"
              >
                <AlertTriangle class="w-3.5 h-3.5 shrink-0" />
                <span>{{ qqPlaylistError }}</span>
              </div>
            </div>

            <!-- Parsed Result & Save Area -->
            <div v-if="parsedQqPlaylist" class="px-5 py-4 space-y-3.5">
              <div class="flex items-start gap-3.5">
                <div class="w-16 h-16 rounded-[10px] overflow-hidden bg-[var(--ms-surface)] border border-[var(--ms-hairline)] shrink-0 flex items-center justify-center">
                  <img
                    v-if="parsedQqPlaylist.cover"
                    :src="parsedQqPlaylist.cover"
                    alt=""
                    class="w-full h-full object-cover"
                    referrerpolicy="no-referrer"
                  />
                  <ListMusic v-else class="w-6 h-6 text-[var(--ms-faint)]" />
                </div>

                <div class="flex-1 min-w-0 space-y-2">
                  <div class="flex items-center gap-2">
                    <input
                      v-model="qqPlaylistSaveName"
                      type="text"
                      placeholder="保存后的歌单名称"
                      class="flex-1 min-w-0 h-8.5 px-3 rounded-[8px] bg-[var(--ms-surface)] border border-[var(--ms-hairline)] text-[13px] font-medium text-[var(--ms-text)] outline-none focus:border-[var(--ms-accent)] transition-colors"
                    />
                    <button
                      type="button"
                      :disabled="savingQqPlaylist || !parsedQqPlaylist.musics.length"
                      class="ms-pill-primary h-8.5 px-4 text-[12.5px] shrink-0 disabled:opacity-45"
                      @click="handleSaveQqPlaylist"
                    >
                      {{
                        savingQqPlaylist
                          ? '保存中...'
                          : savedQqPlaylistId
                            ? '再次保存'
                            : '保存为歌单'
                      }}
                    </button>
                    <button v-if="repairTarget" type="button" class="ms-pill-secondary h-8.5 px-3 text-[12.5px] shrink-0"
                      :disabled="savingQqPlaylist || !parsedQqPlaylist.musics.length" :title="'只追加到「' + repairTarget.name + '」，保留原有歌曲和顺序'" @click="repairQqPlaylist">补入缺失歌曲</button>
                    <button
                      v-if="savedQqPlaylistId"
                      type="button"
                      class="ms-pill-secondary h-8.5 px-3.5 text-[12.5px] shrink-0"
                      @click="handleOpenSavedQqPlaylist"
                    >
                      查看歌单
                    </button>
                  </div>

                  <div class="flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px] text-[var(--ms-muted)]">
                    <span class="tnum font-medium text-[var(--ms-text)]">
                      已识别 {{ parsedQqPlaylist.musics.length }} / {{ parsedQqPlaylist.totalReported }} 首
                    </span>
                    <span v-if="parsedQqPlaylist.author">创建者：{{ parsedQqPlaylist.author }}</span>
                    <span class="tnum">ID {{ parsedQqPlaylist.id }}</span>
                    <span v-if="parsedQqPlaylist.unreturnedCount" class="text-amber-500">QQ 音乐未返回 {{ parsedQqPlaylist.unreturnedCount }} 首的明细</span>
                    <span v-else-if="parsedQqPlaylist.incomplete && !parsedQqPlaylist.missingCount" class="text-amber-500">未能核实歌单是否完整</span>
                  </div>
                </div>
              </div>

              <!-- Track Preview List -->
              <div class="rounded-[10px] border border-[var(--ms-hairline)] bg-[var(--ms-surface)] overflow-hidden">
                <div v-if="previewTabs.length > 1" role="group" aria-label="导入明细"
                  class="flex flex-wrap gap-1 p-2 border-b border-[var(--ms-hairline)]">
                  <button v-for="tab in previewTabs" :key="tab.id" type="button" :aria-pressed="previewTab === tab.id"
                    class="rounded-full px-3 py-1 text-[12px] font-medium transition-colors cursor-pointer"
                    :class="previewTab === tab.id ? 'bg-[var(--ms-accent-soft)] text-[var(--ms-accent)]' : 'text-[var(--ms-muted)] hover:bg-[var(--ms-hover)]'"
                    @click="previewTab = tab.id">{{ tab.label }} <span class="tnum">{{ tab.count }}</span></button>
                </div>
                <div v-if="previewTab !== 'musics'" :key="previewTab" class="max-h-[260px] overflow-y-auto">
                  <div ref="issueRows" :style="issueSpacing" class="divide-y divide-[var(--ms-hairline)]">
                    <div v-for="{ item: issue, index } in previewIssues" :key="index"
                      class="px-3 h-9 flex items-center gap-3 text-[12px]">
                      <span class="w-9 text-right text-[var(--ms-faint)] tnum shrink-0">{{ issue.position }}</span>
                      <span class="min-w-0 flex-1 truncate font-medium text-[var(--ms-text)]" :title="issue.name">{{ issue.name }}</span>
                      <span class="max-w-[25%] truncate text-[var(--ms-muted)]" :title="issue.singer">{{ issue.singer || '—' }}</span>
                      <span class="shrink-0 text-[var(--ms-muted)]">{{ issue.reason }}</span>
                    </div>
                  </div>
                </div>
                <div v-else class="max-h-[260px] overflow-y-auto">
                  <div v-if="!parsedQqPlaylist.musics.length" class="p-4 text-center text-[12px] text-[var(--ms-muted)]">没有可导入的歌曲</div>
                  <div ref="previewRows" :style="previewSpacing" class="divide-y divide-[var(--ms-hairline)]">
                  <div
                    v-for="{ item: song, index: idx } in previewSongs"
                    :key="song.id"
                    class="px-3 h-9 flex items-center gap-3 text-[12px]"
                  >
                    <span class="w-7 text-right text-[var(--ms-faint)] tnum shrink-0">
                      {{ idx + 1 }}
                    </span>
                    <span class="flex-1 min-w-0 truncate font-medium text-[var(--ms-text)]">
                      {{ song.name }}
                    </span>
                    <span class="max-w-[160px] truncate text-[var(--ms-muted)] shrink-0">
                      {{ song.singer }}
                    </span>
                    <span class="w-11 text-right text-[var(--ms-faint)] tnum shrink-0">
                      {{ song.interval || '--:--' }}
                    </span>
                    <span class="px-1.5 py-0.5 rounded text-[10px] font-medium bg-emerald-500/12 text-emerald-500 shrink-0">
                      QQ
                    </span>
                  </div>
                  </div>
                </div>
              </div>
            </div>
          </section>
          <section class="ms-card rounded-[14px] overflow-hidden divide-y divide-[var(--ms-hairline)]">
            <div class="px-5 py-3.5 flex items-center justify-between gap-2.5">
              <div class="flex items-center gap-1.5">
                <span class="text-[13.5px] font-medium text-[var(--ms-text)]">网易云音乐歌单解析</span>
                <HelpTip text="支持网易云音乐歌单链接或数字 ID，会读取歌单名称、创建者、封面、简介、歌曲、专辑、时长和可用音质信息。" />
              </div>
              <span class="px-2 py-0.5 rounded-md text-[11px] font-medium bg-red-500/12 text-red-500 border border-red-500/20">匹配网易云音乐曲库</span>
            </div>
            <div class="px-5 py-3.5 space-y-2.5">
              <div class="flex items-center gap-2">
                <div class="relative flex-1 min-w-0">
                  <Link2 class="w-3.5 h-3.5 text-[var(--ms-faint)] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input v-model="wyPlaylistInput" :disabled="parsingWyPlaylist || savingWyPlaylist" type="text"
                    placeholder="粘贴网易云音乐歌单链接或歌单 ID"
                    class="w-full h-9 pl-8.5 pr-3 rounded-[9px] bg-[var(--ms-surface)] border border-[var(--ms-hairline)] text-[12.5px] text-[var(--ms-text)] placeholder:text-[var(--ms-faint)] outline-none focus:border-[var(--ms-accent)] transition-colors"
                    @keydown.enter="handleParseWyPlaylist" />
                </div>
                <button type="button" :disabled="!wyPlaylistInput.trim() || parsingWyPlaylist || savingWyPlaylist"
                  class="ms-pill-primary h-9 px-4 text-[12.5px] shrink-0 disabled:opacity-45" @click="handleParseWyPlaylist">
                  {{ parsingWyPlaylist ? '解析中...' : '解析歌单' }}
                </button>
                <button v-if="parsedWyPlaylist || wyPlaylistInput || wyPlaylistError" type="button"
                  :disabled="parsingWyPlaylist || savingWyPlaylist" class="ms-pill-secondary h-9 px-3 text-[12.5px] shrink-0 disabled:opacity-45" @click="handleResetWyPlaylist">清空</button>
              </div>
              <div v-if="wyPlaylistStatus" class="flex items-center gap-2 text-[12px] text-[var(--ms-muted)]"><RefreshCw class="w-3.5 h-3.5 animate-spin text-[var(--ms-accent)] shrink-0" /><span>{{ wyPlaylistStatus }}</span></div>
              <div v-if="wyPlaylistError" class="flex items-center gap-2 px-3 py-2 rounded-[9px] bg-red-500/10 border border-red-500/20 text-[12px] text-red-500"><AlertTriangle class="w-3.5 h-3.5 shrink-0" /><span>{{ wyPlaylistError }}</span></div>
            </div>
            <div v-if="parsedWyPlaylist" class="px-5 py-4 space-y-3.5">
              <div class="flex items-start gap-3.5">
                <div class="w-16 h-16 rounded-[10px] overflow-hidden bg-[var(--ms-surface)] border border-[var(--ms-hairline)] shrink-0 flex items-center justify-center">
                  <img v-if="parsedWyPlaylist.cover" :src="parsedWyPlaylist.cover" alt="" class="w-full h-full object-cover" referrerpolicy="no-referrer" />
                  <ListMusic v-else class="w-6 h-6 text-[var(--ms-faint)]" />
                </div>
                <div class="flex-1 min-w-0 space-y-2">
                  <div class="flex items-center gap-2">
                    <input v-model="wyPlaylistSaveName" type="text" placeholder="保存后的歌单名称" class="flex-1 min-w-0 h-8.5 px-3 rounded-[8px] bg-[var(--ms-surface)] border border-[var(--ms-hairline)] text-[13px] font-medium text-[var(--ms-text)] outline-none focus:border-[var(--ms-accent)] transition-colors" />
                    <button type="button" :disabled="savingWyPlaylist || !parsedWyPlaylist.musics.length" class="ms-pill-primary h-8.5 px-4 text-[12.5px] shrink-0 disabled:opacity-45" @click="handleSaveWyPlaylist">{{ savingWyPlaylist ? '保存中...' : savedWyPlaylistId ? '再次保存' : '保存为歌单' }}</button>
                    <button v-if="savedWyPlaylistId" type="button" class="ms-pill-secondary h-8.5 px-3.5 text-[12.5px] shrink-0" @click="handleOpenSavedWyPlaylist">查看歌单</button>
                  </div>
                  <div class="flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px] text-[var(--ms-muted)]">
                    <span class="tnum font-medium text-[var(--ms-text)]">已识别 {{ parsedWyPlaylist.musics.length }} / {{ parsedWyPlaylist.totalReported }} 首</span>
                    <span v-if="parsedWyPlaylist.author">创建者：{{ parsedWyPlaylist.author }}</span><span class="tnum">ID {{ parsedWyPlaylist.id }}</span>
                    <span v-if="parsedWyPlaylist.duplicateCount" class="text-amber-500">重复 {{ parsedWyPlaylist.duplicateCount }} 首</span>
                    <span v-if="parsedWyPlaylist.missingCount" class="text-amber-500">未返回 {{ parsedWyPlaylist.missingCount }} 首</span>
                  </div>
                </div>
              </div>
              <div class="rounded-[10px] border border-[var(--ms-hairline)] bg-[var(--ms-surface)] overflow-hidden max-h-[260px] overflow-y-auto">
                <div v-if="!parsedWyPlaylist.musics.length" class="p-4 text-center text-[12px] text-[var(--ms-muted)]">没有可导入的歌曲</div>
                <div v-for="(song, idx) in parsedWyPlaylist.musics" :key="song.id" class="px-3 h-9 flex items-center gap-3 text-[12px] border-b border-[var(--ms-hairline)] last:border-0">
                  <span class="w-7 text-right text-[var(--ms-faint)] tnum shrink-0">{{ idx + 1 }}</span><span class="flex-1 min-w-0 truncate font-medium text-[var(--ms-text)]">{{ song.name }}</span><span class="max-w-[160px] truncate text-[var(--ms-muted)] shrink-0">{{ song.singer }}</span><span class="w-11 text-right text-[var(--ms-faint)] tnum shrink-0">{{ song.interval || '--:--' }}</span><span class="px-1.5 py-0.5 rounded text-[10px] font-medium bg-red-500/12 text-red-500 shrink-0">网易云</span>
                </div>
              </div>
            </div>
          </section>
        </template>

        <!-- 常规与外观 -->
        <template v-else-if="appStore.settingsTab === 'appearance'">
          <section class="ms-card rounded-[14px] overflow-hidden divide-y divide-[var(--ms-hairline)]">
            <!-- Appearance Style (Classic vs Liquid Glass) -->
            <div class="px-5 py-3.5 flex flex-wrap items-center justify-between gap-3">
              <span class="text-[13.5px] font-medium text-[var(--ms-text)] flex items-center gap-1.5">
                外观风格
                <HelpTip text="经典保留原版简洁界面与搜索弹窗；液态玻璃启用物理折射玻璃搜索栏与高光通透材质" />
              </span>
              <div class="ms-segmented">
                <button
                  type="button"
                  class="ms-segmented-item"
                  :data-active="appStore.uiStyle === 'classic'"
                  @click="selectUiStyle('classic')"
                >
                  经典
                </button>
                <button
                  type="button"
                  class="ms-segmented-item"
                  :data-active="appStore.uiStyle === 'liquid-glass'"
                  @click="selectUiStyle('liquid-glass')"
                >
                  液态玻璃
                </button>
              </div>
            </div>

            <!-- Theme Mode -->
            <div class="px-5 py-3.5 flex flex-wrap items-center justify-between gap-3">
              <span class="text-[13.5px] font-medium text-[var(--ms-text)]">色彩模式</span>
              <div class="ms-segmented">
                <button
                  type="button"
                  class="ms-segmented-item"
                  :data-active="appStore.theme === 'auto'"
                  @click="setTheme('auto')"
                >
                  跟随系统
                </button>
                <button
                  type="button"
                  class="ms-segmented-item"
                  :data-active="appStore.theme === 'dark'"
                  @click="setTheme('dark')"
                >
                  深色
                </button>
                <button
                  type="button"
                  class="ms-segmented-item"
                  :data-active="appStore.theme === 'light'"
                  @click="setTheme('light')"
                >
                  浅色
                </button>
              </div>
            </div>

            <!-- Accent Color -->
            <div class="px-5 py-3.5 flex flex-wrap items-center justify-between gap-3">
              <span class="text-[13.5px] font-medium text-[var(--ms-text)]">主题强调色</span>
              <div class="flex items-center gap-2">
                <button
                  v-for="preset in ACCENT_COLOR_PRESETS"
                  :key="preset.label"
                  type="button"
                  :title="preset.label"
                  class="w-6 h-6 rounded-full border-2 transition-transform cursor-pointer flex items-center justify-center"
                  :class="
                    appStore.accentColor.toLowerCase() === preset.id.toLowerCase()
                      ? 'scale-110 border-[var(--ms-text)]'
                      : 'border-transparent hover:scale-105'
                  "
                  :style="{ background: preset.color }"
                  @click="setAccentColor(preset.id)"
                />
                <label
                  title="自定义颜色"
                  class="w-6 h-6 rounded-full border border-[var(--ms-hairline)] overflow-hidden cursor-pointer flex items-center justify-center bg-[var(--ms-surface)]"
                >
                  <input
                    type="color"
                    :value="customAccentHex"
                    class="w-8 h-8 border-0 p-0 cursor-pointer bg-transparent"
                    @input="setAccentColor(($event.target as HTMLInputElement).value)"
                  />
                </label>
              </div>
            </div>

            <!-- Window Vibrancy -->
            <div class="px-5 py-3.5 flex flex-wrap items-center justify-between gap-3">
              <span class="text-[13.5px] font-medium text-[var(--ms-text)] flex items-center gap-1.5">
                窗口材质
                <HelpTip text="Mica 云母与 Acrylic 亚克力为 Windows 原生半透明材质，开启「减弱视觉特效」时将自动回退为纯色" />
              </span>
              <div class="ms-segmented">
                <button
                  v-for="opt in [
                    { id: 'mica', label: 'Mica 云母' },
                    { id: 'acrylic', label: 'Acrylic 亚克力' },
                    { id: 'none', label: '纯色' },
                  ]"
                  :key="opt.id"
                  type="button"
                  class="ms-segmented-item"
                  :data-active="appStore.vibrancy === opt.id"
                  @click="setVibrancy(opt.id as 'mica' | 'acrylic' | 'none')"
                >
                  {{ opt.label }}
                </button>
              </div>
            </div>

            <!-- Reduce Visual Effects -->
            <div class="px-5 py-3.5 flex items-center justify-between gap-3">
              <span class="text-[13.5px] font-medium text-[var(--ms-text)] flex items-center gap-1.5">
                减弱视觉特效
                <HelpTip text="关闭毛玻璃模糊、动态背景与过渡动画，降低 GPU 占用" />
              </span>
              <button
                type="button"
                role="switch"
                :aria-checked="appStore.reduceEffects"
                :data-checked="String(appStore.reduceEffects)"
                class="ms-switch"
                @click="toggleReduceEffects"
              >
                <span class="ms-switch-knob" />
              </button>
            </div>
          </section>

          <!-- General Window & Startup Behavior -->
          <section class="ms-card rounded-[14px] overflow-hidden divide-y divide-[var(--ms-hairline)]">
            <div class="px-5 py-3.5 flex items-center justify-between gap-3">
              <span class="text-[13.5px] font-medium text-[var(--ms-text)] flex items-center gap-1.5">
                轻量模式
                <HelpTip text="关闭到托盘后释放界面与页面缓存，保留歌曲播放、桌面歌词和快捷键；重新打开时恢复界面。选择退出程序时仍会退出。" />
              </span>
              <button
                type="button"
                role="switch"
                aria-label="轻量模式"
                :aria-checked="Boolean(appStore.settings['common.lightweightMode'])"
                :data-checked="String(Boolean(appStore.settings['common.lightweightMode']))"
                class="ms-switch"
                @click="updateSetting({ 'common.lightweightMode': !appStore.settings['common.lightweightMode'] })"
              >
                <span class="ms-switch-knob" />
              </button>
            </div>
            <div class="px-5 py-3.5 flex flex-wrap items-center justify-between gap-3">
              <span class="text-[13.5px] font-medium text-[var(--ms-text)]">点击关闭按钮时</span>
              <div class="ms-segmented">
                <button
                  type="button"
                  class="ms-segmented-item"
                  :data-active="closeBehavior === 'minimize'"
                  @click="setCloseBehavior('minimize')"
                >
                  最小化到托盘
                </button>
                <button
                  type="button"
                  class="ms-segmented-item"
                  :data-active="closeBehavior === 'exit'"
                  @click="setCloseBehavior('exit')"
                >
                  退出程序
                </button>
              </div>
            </div>

            <div class="px-5 py-3.5 flex items-center justify-between gap-3">
              <span class="text-[13.5px] font-medium text-[var(--ms-text)]">开机自动启动</span>
              <button
                type="button"
                role="switch"
                :disabled="launchAtLoginBusy"
                :aria-checked="launchAtLogin"
                :data-checked="String(launchAtLogin)"
                class="ms-switch disabled:opacity-50"
                @click="toggleLaunchAtLogin"
              >
                <span class="ms-switch-knob" />
              </button>
            </div>

            <div class="px-5 py-3.5 flex items-center justify-between gap-3">
              <span class="text-[13.5px] font-medium text-[var(--ms-text)] flex items-center gap-1.5">
                启动后自动播放歌曲
                <HelpTip text="开启后从上次的进度继续播放；关闭时会恢复歌曲和队列，等你点击播放。" />
              </span>
              <button
                type="button"
                role="switch"
                :aria-checked="startupAutoPlay"
                :data-checked="String(startupAutoPlay)"
                class="ms-switch"
                @click="toggleStartupAutoPlay"
              >
                <span class="ms-switch-knob" />
              </button>
            </div>
          </section>

          <!-- Sidebar Visibility, List Columns & Search History -->
          <section class="ms-card rounded-[14px] overflow-hidden divide-y divide-[var(--ms-hairline)]">
            <div class="px-5 py-3.5 flex flex-wrap items-center justify-between gap-3">
              <span class="text-[13.5px] font-medium text-[var(--ms-text)] flex items-center gap-1.5">
                左侧栏显示
                <HelpTip text="点击开启或关闭对应左侧栏入口，自定义歌单始终保留" />
              </span>
              <div class="flex flex-wrap items-center gap-1.5">
                <button
                  v-for="item in SIDEBAR_ITEM_OPTIONS"
                  :key="item.id"
                  type="button"
                  class="px-3 py-1 rounded-full text-[12px] font-medium border transition-colors cursor-pointer"
                  :class="
                    !appStore.sidebarHideItems.includes(item.id)
                      ? 'bg-[var(--ms-accent-soft)] border-[var(--ms-accent-ring)] text-[var(--ms-accent)]'
                      : 'bg-[var(--ms-surface)] border-[var(--ms-hairline)] text-[var(--ms-muted)] opacity-65 hover:opacity-100 hover:text-[var(--ms-text)]'
                  "
                  @click="toggleSidebarItem(item.id)"
                >
                  {{ item.label }}
                </button>
              </div>
            </div>

            <div class="px-5 py-3.5 flex flex-wrap items-center justify-between gap-3">
              <span class="text-[13.5px] font-medium text-[var(--ms-text)] flex items-center gap-1.5">
                列表隐藏列
                <HelpTip text="勾选后将在歌曲列表中隐藏对应列，界面更紧凑" />
              </span>
              <div class="flex items-center gap-1.5">
                <button
                  v-for="col in HIDE_COLUMN_OPTIONS"
                  :key="col.id"
                  type="button"
                  class="px-3 py-1 rounded-full text-[12px] font-medium border transition-colors cursor-pointer"
                  :class="
                    appStore.hideColumns.includes(col.id)
                      ? 'bg-[var(--ms-accent-soft)] border-[var(--ms-accent-ring)] text-[var(--ms-accent)]'
                      : 'bg-[var(--ms-surface)] border-[var(--ms-hairline)] text-[var(--ms-muted)] hover:text-[var(--ms-text)]'
                  "
                  @click="toggleHideColumn(col.id)"
                >
                  {{ col.label }}
                </button>
              </div>
            </div>

            <div class="px-5 py-3.5 flex flex-wrap items-center justify-between gap-3">
              <span class="text-[13.5px] font-medium text-[var(--ms-text)]">搜索历史记录上限</span>
              <div class="flex items-center gap-2">
                <select
                  aria-label="搜索历史条数"
                  :value="maxHistoryLength"
                  class="h-8.5 px-3 rounded-[9px] bg-[var(--ms-surface)] border border-[var(--ms-hairline)] text-[12.5px] text-[var(--ms-text)] outline-none focus:border-[var(--ms-accent)] cursor-pointer"
                  @change="setMaxHistoryLength(Number(($event.target as HTMLSelectElement).value))"
                >
                  <option :value="0" class="bg-[var(--ms-bg-solid)] text-[var(--ms-text)]">不记录</option>
                  <option :value="10" class="bg-[var(--ms-bg-solid)] text-[var(--ms-text)]">10 条</option>
                  <option :value="20" class="bg-[var(--ms-bg-solid)] text-[var(--ms-text)]">20 条</option>
                  <option :value="30" class="bg-[var(--ms-bg-solid)] text-[var(--ms-text)]">30 条</option>
                  <option :value="50" class="bg-[var(--ms-bg-solid)] text-[var(--ms-text)]">50 条</option>
                </select>
                <button
                  type="button"
                  :disabled="appStore.searchHistory.length === 0"
                  class="ms-pill-secondary h-8.5 px-3 text-[12px] disabled:opacity-40"
                  @click="handleClearSearchHistory"
                >
                  清空 ({{ appStore.searchHistory.length }})
                </button>
              </div>
            </div>
          </section>
        </template>

        <!-- ==================== 3. 桌面歌词 ==================== -->
        <template v-else-if="appStore.settingsTab === 'lyric'">
          <section class="ms-card rounded-[14px] overflow-hidden divide-y divide-[var(--ms-hairline)]">
            <!-- Master Toggle + Reset -->
            <div class="px-5 py-3.5 flex flex-wrap items-center justify-between gap-3">
              <span class="text-[13.5px] font-medium text-[var(--ms-text)]">开启桌面歌词</span>
              <div class="flex items-center gap-2">
                <button
                  type="button"
                  class="ms-pill-secondary h-8 px-3 text-[12px]"
                  @click="resetDesktopLyricPosition"
                >
                  <Crosshair class="w-3.5 h-3.5 text-[var(--ms-muted)]" />
                  重置位置
                </button>
                <button
                  type="button"
                  class="ms-pill-secondary h-8 px-3 text-[12px]"
                  @click="resetDesktopLyricDefaults"
                >
                  <RotateCcw class="w-3.5 h-3.5 text-[var(--ms-muted)]" />
                  恢复默认
                </button>
                <button
                  type="button"
                  role="switch"
                  aria-label="开启桌面歌词"
                  :aria-checked="appStore.desktopLyricOpen"
                  :data-checked="String(appStore.desktopLyricOpen)"
                  class="ms-switch"
                  @click="toggleDesktopLyric()"
                >
                  <span class="ms-switch-knob" />
                </button>
              </div>
            </div>

            <!-- Live Preview -->
            <div class="px-5 py-4">
              <div
                class="relative rounded-[12px] overflow-hidden px-6 py-4 min-h-[96px] flex flex-col justify-center border border-white/10"
                style="
                  background:
                    radial-gradient(circle at 18% 22%, rgba(250, 58, 81, 0.25), transparent 46%),
                    radial-gradient(circle at 84% 78%, rgba(56, 189, 248, 0.2), transparent 50%),
                    linear-gradient(135deg, #12131a 0%, #1c1e2a 52%, #131520 100%);
                "
              >
                <div class="absolute top-2 left-3 flex items-center gap-1.5 text-[10.5px] font-medium">
                  <span
                    class="px-2 py-0.5 rounded-full border"
                    :class="
                      appStore.desktopLyricOpen
                        ? 'bg-emerald-500/15 border-emerald-400/30 text-emerald-300'
                        : 'bg-white/[0.07] border-white/[0.12] text-white/65'
                    "
                  >
                    {{ appStore.desktopLyricOpen ? '已开启' : '未开启' }}
                  </span>
                  <span
                    v-if="appStore.desktopLyricLocked"
                    class="px-2 py-0.5 rounded-full bg-amber-500/15 border border-amber-400/30 text-amber-300"
                  >
                    已锁定
                  </span>
                </div>

                <div
                  class="w-full flex flex-col pt-3 transition-opacity duration-150"
                  :class="previewAlignClass"
                  :style="{ opacity: Math.max(0.3, Math.min(1, lyricConfig.opacity / 100)) }"
                >
                  <p class="max-w-full truncate tracking-[-0.015em]" :style="previewPrimaryStyle">
                    刮风这天 我试过握着你手
                  </p>
                  <p
                    v-if="previewSecondaryText"
                    class="max-w-full truncate mt-1"
                    :style="previewSecondaryStyle"
                  >
                    {{ previewSecondaryText }}
                  </p>
                </div>
              </div>
            </div>

            <!-- Display Style Animation -->
            <div class="px-5 py-3.5 flex flex-wrap items-center justify-between gap-3">
              <span class="text-[13.5px] font-medium text-[var(--ms-text)] flex items-center gap-1.5">
                显示形式
                <HelpTip text="默认扫光：逐字扫光；消散：逐字浮现，唱完向上消散；淡入淡出：整句原地淡入淡出不移动；双行交替：当前句与下一句交替显示" />
              </span>
              <div class="ms-segmented">
                <button
                  v-for="opt in DESKTOP_LYRIC_DISPLAY_STYLE_OPTIONS"
                  :key="opt.id"
                  type="button"
                  class="ms-segmented-item"
                  :data-active="lyricConfig.displayStyle === opt.id"
                  @click="
                    updateLyricField({
                      'desktopLyric.displayStyle': opt.id as DesktopLyricDisplayStyle,
                    })
                  "
                >
                  {{ opt.label }}
                </button>
              </div>
            </div>

            <!-- Layout & Alignment -->
            <div class="px-5 py-3.5 grid grid-cols-1 md:grid-cols-2 gap-4">
              <div class="flex items-center justify-between gap-3">
                <span class="text-[13.5px] font-medium text-[var(--ms-text)]">显示模式</span>
                <div class="ms-segmented">
                  <button
                    v-for="opt in [
                      { id: 'single', label: '单行' },
                      { id: 'double', label: '双行' },
                    ]"
                    :key="opt.id"
                    type="button"
                    class="ms-segmented-item"
                    :data-active="lyricConfig.layout === opt.id"
                    @click="updateLyricField({ 'desktopLyric.layout': opt.id as DesktopLyricLayout })"
                  >
                    {{ opt.label }}
                  </button>
                </div>
              </div>

              <div class="flex items-center justify-between gap-3">
                <span class="text-[13.5px] font-medium text-[var(--ms-text)]">对齐方式</span>
                <div class="ms-segmented">
                  <button
                    type="button"
                    class="ms-segmented-item flex items-center gap-1"
                    :data-active="lyricConfig.align === 'left'"
                    @click="updateLyricField({ 'desktopLyric.align': 'left' as DesktopLyricAlign })"
                  >
                    <AlignLeft class="w-3.5 h-3.5" />
                    左
                  </button>
                  <button
                    type="button"
                    class="ms-segmented-item flex items-center gap-1"
                    :data-active="lyricConfig.align === 'center'"
                    @click="updateLyricField({ 'desktopLyric.align': 'center' as DesktopLyricAlign })"
                  >
                    <AlignCenter class="w-3.5 h-3.5" />
                    中
                  </button>
                  <button
                    type="button"
                    class="ms-segmented-item flex items-center gap-1"
                    :data-active="lyricConfig.align === 'right'"
                    @click="updateLyricField({ 'desktopLyric.align': 'right' as DesktopLyricAlign })"
                  >
                    <AlignRight class="w-3.5 h-3.5" />
                    右
                  </button>
                </div>
              </div>
            </div>

            <!-- Font & Weight -->
            <div class="px-5 py-3.5 grid grid-cols-1 md:grid-cols-2 gap-4">
              <div class="flex items-center justify-between gap-2">
                <span class="text-[13.5px] font-medium text-[var(--ms-text)] shrink-0">歌词字体</span>
                <div class="flex items-center gap-1.5 min-w-0">
                  <select
                    aria-label="桌面歌词字体"
                    :value="lyricConfig.fontFamily"
                    class="h-8.5 max-w-[175px] px-2.5 rounded-[9px] bg-[var(--ms-surface)] border border-[var(--ms-hairline)] text-[12.5px] text-[var(--ms-text)] outline-none focus:border-[var(--ms-accent)] cursor-pointer"
                    @change="
                      updateLyricField({
                        'desktopLyric.fontFamily': ($event.target as HTMLSelectElement)
                          .value as DesktopLyricFontKey,
                      })
                    "
                  >
                    <optgroup label="内置字体">
                      <option
                        v-for="opt in DESKTOP_LYRIC_FONT_OPTIONS"
                        :key="opt.key"
                        :value="opt.key"
                        class="bg-[var(--ms-bg-solid)] text-[var(--ms-text)]"
                      >
                        {{ opt.label }}
                      </option>
                    </optgroup>
                    <optgroup v-if="customSelectedFont" label="当前字体">
                      <option
                        :value="customSelectedFont"
                        class="bg-[var(--ms-bg-solid)] text-[var(--ms-text)]"
                      >
                        {{ customSelectedFont }}
                      </option>
                    </optgroup>
                    <optgroup v-if="systemFonts.length > 0" label="系统字体">
                      <option
                        v-for="fontName in systemFonts"
                        :key="fontName"
                        :value="fontName"
                        class="bg-[var(--ms-bg-solid)] text-[var(--ms-text)]"
                      >
                        {{ fontName }}
                      </option>
                    </optgroup>
                  </select>
                  <button
                    v-if="supportsLocalFonts && systemFonts.length === 0"
                    type="button"
                    :disabled="loadingSystemFonts"
                    class="ms-pill-secondary h-8.5 px-2.5 text-[11.5px] shrink-0"
                    title="读取本机已安装字体"
                    @click="loadSystemFonts"
                  >
                    {{ loadingSystemFonts ? '...' : '系统字体' }}
                  </button>
                </div>
              </div>

              <div class="flex items-center justify-between gap-3">
                <span class="text-[13.5px] font-medium text-[var(--ms-text)]">字体粗细</span>
                <div class="ms-segmented">
                  <button
                    v-for="w in DESKTOP_LYRIC_WEIGHT_OPTIONS"
                    :key="w.value"
                    type="button"
                    class="ms-segmented-item"
                    :data-active="lyricConfig.fontWeight === w.value"
                    @click="updateLyricField({ 'desktopLyric.fontWeight': w.value })"
                  >
                    {{ w.label }}
                  </button>
                </div>
              </div>
            </div>

            <!-- Sliders -->
            <div class="px-5 py-4 grid grid-cols-1 md:grid-cols-3 gap-4">
              <div class="space-y-1.5">
                <div class="flex items-center justify-between text-[12.5px]">
                  <span class="font-medium text-[var(--ms-text)]">字体大小</span>
                  <span class="tnum font-semibold text-[var(--ms-accent)]">{{ lyricConfig.fontSize }} px</span>
                </div>
                <input
                  type="range"
                  min="16"
                  max="52"
                  step="1"
                  :value="lyricConfig.fontSize"
                  class="ms-slider w-full"
                  @input="
                    updateLyricField({
                      'desktopLyric.fontSize': Number(($event.target as HTMLInputElement).value),
                    })
                  "
                />
              </div>

              <div class="space-y-1.5">
                <div class="flex items-center justify-between text-[12.5px]">
                  <span class="font-medium text-[var(--ms-text)]">不透明度</span>
                  <span class="tnum font-semibold text-[var(--ms-accent)]">{{ lyricConfig.opacity }}%</span>
                </div>
                <input
                  type="range"
                  min="30"
                  max="100"
                  step="1"
                  :value="lyricConfig.opacity"
                  class="ms-slider w-full"
                  @input="
                    updateLyricField({
                      'desktopLyric.opacity': Number(($event.target as HTMLInputElement).value),
                    })
                  "
                />
              </div>

              <div class="space-y-1.5">
                <div class="flex items-center justify-between text-[12.5px]">
                  <span class="font-medium text-[var(--ms-text)]">描边粗细</span>
                  <span class="tnum font-semibold text-[var(--ms-accent)]">
                    {{ lyricConfig.strokeWidth.toFixed(1) }} px
                  </span>
                </div>
                <input
                  type="range"
                  min="0"
                  max="3"
                  step="0.5"
                  :value="lyricConfig.strokeWidth"
                  class="ms-slider w-full"
                  @input="
                    updateLyricField({
                      'desktopLyric.strokeWidth': Number(($event.target as HTMLInputElement).value),
                    })
                  "
                />
              </div>
            </div>

            <!-- Colors -->
            <div class="px-5 py-4 space-y-3">
              <div class="flex flex-wrap gap-2">
                <button
                  v-for="preset in DESKTOP_LYRIC_COLOR_PRESETS"
                  :key="preset.id"
                  type="button"
                  class="inline-flex items-center gap-2 px-3 py-1.5 rounded-full text-[12px] font-medium border transition-colors cursor-pointer"
                  :class="
                    isColorPresetActive(preset)
                      ? 'bg-[var(--ms-accent-soft)] border-[var(--ms-accent-ring)] text-[var(--ms-text)]'
                      : 'bg-[var(--ms-surface)] border-[var(--ms-hairline)] text-[var(--ms-muted)] hover:text-[var(--ms-text)] hover:bg-[var(--ms-hover)]'
                  "
                  @click="applyLyricColorPreset(preset)"
                >
                  <span
                    class="w-3.5 h-3.5 rounded-full border border-black/20 shrink-0"
                    :style="{
                      background: `linear-gradient(135deg, ${preset.playedColor} 50%, ${preset.unplayColor} 50%)`,
                    }"
                  />
                  {{ preset.name }}
                </button>
              </div>

              <div class="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                <label class="flex items-center justify-between gap-2 px-3 py-2 rounded-[9px] bg-[var(--ms-surface)] border border-[var(--ms-hairline)] cursor-pointer hover:bg-[var(--ms-hover)] transition-colors">
                  <span class="text-[12.5px] text-[var(--ms-text)]">已唱颜色</span>
                  <span class="flex items-center gap-2">
                    <span class="text-[11px] font-mono text-[var(--ms-muted)] uppercase">
                      {{ lyricConfig.playedColor }}
                    </span>
                    <input
                      type="color"
                      :value="lyricConfig.playedColor"
                      class="w-5 h-5 rounded-full cursor-pointer border-0 bg-transparent p-0"
                      @input="
                        updateLyricField({
                          'desktopLyric.playedColor': ($event.target as HTMLInputElement).value,
                        })
                      "
                    />
                  </span>
                </label>

                <label class="flex items-center justify-between gap-2 px-3 py-2 rounded-[9px] bg-[var(--ms-surface)] border border-[var(--ms-hairline)] cursor-pointer hover:bg-[var(--ms-hover)] transition-colors">
                  <span class="text-[12.5px] text-[var(--ms-text)]">未唱颜色</span>
                  <span class="flex items-center gap-2">
                    <span class="text-[11px] font-mono text-[var(--ms-muted)] uppercase">
                      {{ lyricConfig.unplayColor }}
                    </span>
                    <input
                      type="color"
                      :value="lyricConfig.unplayColor"
                      class="w-5 h-5 rounded-full cursor-pointer border-0 bg-transparent p-0"
                      @input="
                        updateLyricField({
                          'desktopLyric.unplayColor': ($event.target as HTMLInputElement).value,
                        })
                      "
                    />
                  </span>
                </label>

                <label class="flex items-center justify-between gap-2 px-3 py-2 rounded-[9px] bg-[var(--ms-surface)] border border-[var(--ms-hairline)] cursor-pointer hover:bg-[var(--ms-hover)] transition-colors">
                  <span class="text-[12.5px] text-[var(--ms-text)]">描边颜色</span>
                  <span class="flex items-center gap-2">
                    <span class="text-[11px] font-mono text-[var(--ms-muted)] uppercase">
                      {{ lyricConfig.strokeColor }}
                    </span>
                    <input
                      type="color"
                      :value="lyricConfig.strokeColor"
                      class="w-5 h-5 rounded-full cursor-pointer border-0 bg-transparent p-0"
                      @input="
                        updateLyricField({
                          'desktopLyric.strokeColor': ($event.target as HTMLInputElement).value,
                        })
                      "
                    />
                  </span>
                </label>
              </div>
            </div>

            <!-- Behavior Switches -->
            <div class="px-5 py-4 grid grid-cols-1 sm:grid-cols-2 gap-x-8 gap-y-3">
              <div class="flex items-center justify-between gap-3">
                <span class="text-[13px] text-[var(--ms-text)]">窗口置顶</span>
                <button
                  type="button"
                  role="switch"
                  :aria-checked="lyricConfig.isAlwaysOnTop"
                  :data-checked="String(lyricConfig.isAlwaysOnTop)"
                  class="ms-switch"
                  @click="updateLyricField({ 'desktopLyric.isAlwaysOnTop': !lyricConfig.isAlwaysOnTop })"
                >
                  <span class="ms-switch-knob" />
                </button>
              </div>

              <div class="flex items-center justify-between gap-3">
                <span class="text-[13px] text-[var(--ms-text)] flex items-center gap-1.5">
                  <Lock v-if="appStore.desktopLyricLocked" class="w-3.5 h-3.5 text-[var(--ms-accent)]" />
                  <Unlock v-else class="w-3.5 h-3.5 text-[var(--ms-muted)]" />
                  锁定穿透
                  <HelpTip text="锁定后鼠标穿透，悬停到歌词区域时顶部会自动浮现解锁按钮" />
                </span>
                <button
                  type="button"
                  role="switch"
                  :aria-checked="appStore.desktopLyricLocked"
                  :data-checked="String(appStore.desktopLyricLocked)"
                  class="ms-switch"
                  @click="setDesktopLyricLock(!appStore.desktopLyricLocked)"
                >
                  <span class="ms-switch-knob" />
                </button>
              </div>

              <div class="flex items-center justify-between gap-3">
                <span class="text-[13px] text-[var(--ms-text)] flex items-center gap-1.5">
                  暂停时隐藏
                  <HelpTip text="暂停播放时自动隐藏桌面歌词，恢复播放后自动重新显示" />
                </span>
                <button
                  type="button"
                  role="switch"
                  aria-label="暂停时隐藏"
                  :aria-checked="lyricConfig.hideOnPause"
                  :data-checked="String(lyricConfig.hideOnPause)"
                  class="ms-switch"
                  @click="updateLyricField({ 'desktopLyric.hideOnPause': !lyricConfig.hideOnPause })"
                >
                  <span class="ms-switch-knob" />
                </button>
              </div>

              <div class="flex items-center justify-between gap-3">
                <span class="text-[13px] text-[var(--ms-text)]">显示翻译</span>
                <button
                  type="button"
                  role="switch"
                  :aria-checked="lyricConfig.showTranslation"
                  :data-checked="String(lyricConfig.showTranslation)"
                  class="ms-switch"
                  @click="updateLyricField({ 'desktopLyric.showTranslation': !lyricConfig.showTranslation })"
                >
                  <span class="ms-switch-knob" />
                </button>
              </div>

              <div class="flex items-center justify-between gap-3">
                <span class="text-[13px] text-[var(--ms-text)]">显示罗马音</span>
                <button
                  type="button"
                  role="switch"
                  :aria-checked="lyricConfig.showRoma"
                  :data-checked="String(lyricConfig.showRoma)"
                  class="ms-switch"
                  @click="updateLyricField({ 'desktopLyric.showRoma': !lyricConfig.showRoma })"
                >
                  <span class="ms-switch-knob" />
                </button>
              </div>

              <div class="flex items-center justify-between gap-3">
                <span class="text-[13px] text-[var(--ms-text)]">文字投影</span>
                <button
                  type="button"
                  role="switch"
                  :aria-checked="lyricConfig.shadow"
                  :data-checked="String(lyricConfig.shadow)"
                  class="ms-switch"
                  @click="updateLyricField({ 'desktopLyric.shadow': !lyricConfig.shadow })"
                >
                  <span class="ms-switch-knob" />
                </button>
              </div>

              <div class="flex items-center justify-between gap-3">
                <span class="text-[13px] text-[var(--ms-text)]">悬停背景</span>
                <button
                  type="button"
                  role="switch"
                  :aria-checked="lyricConfig.hoverBg"
                  :data-checked="String(lyricConfig.hoverBg)"
                  class="ms-switch"
                  @click="updateLyricField({ 'desktopLyric.hoverBg': !lyricConfig.hoverBg })"
                >
                  <span class="ms-switch-knob" />
                </button>
              </div>
            </div>
          </section>
        </template>

        <!-- ==================== 4. 播放与音效 ==================== -->
        <template v-else-if="appStore.settingsTab === 'playback'">
          <section class="ms-card rounded-[14px] overflow-hidden divide-y divide-[var(--ms-hairline)]">
            <div class="px-5 py-3.5 flex items-center justify-between gap-3">
              <span class="text-[13.5px] font-medium text-[var(--ms-text)] flex items-center gap-1.5"><Sparkles class="w-4 h-4" />探索模式<HelpTip text="根据所选条件跨音源搜索新歌，随机穿插到播放队列" /></span>
              <button type="button" role="switch" aria-label="探索模式" :aria-checked="playerState.explorationMode" :data-checked="String(playerState.explorationMode)" class="ms-switch" @click="updateSetting({ 'player.explorationMode': !playerState.explorationMode })"><span class="ms-switch-knob" /></button>
            </div>
            <div class="px-5 py-3.5 flex flex-wrap items-center justify-between gap-3">
              <span class="text-[13.5px] text-[var(--ms-text)] flex items-center gap-1.5">探索档位<HelpTip text="温和每5首原曲混入1首，中等每3首混入1首，积极每1首混入1首。队列末尾不足间隔时仍可混入，候选不足时减少数量" /></span>
              <div class="ms-segmented"><button v-for="level in EXPLORATION_LEVELS" :key="level.id" type="button" class="ms-segmented-item" :data-active="playerState.explorationLevel === level.id" @click="updateSetting({ 'player.explorationLevel': level.id })">{{ level.label }}</button></div>
            </div>
            <div class="px-5 py-3.5 flex flex-wrap items-center justify-between gap-3">
              <span class="text-[13.5px] text-[var(--ms-text)] flex items-center gap-1.5">参考条件<HelpTip text="可多选，至少保留一项。合并各条件的候选歌曲，再去重并随机混入；分类歌单每批随机抽取已选标签" /></span>
              <div role="group" aria-label="探索参考条件" class="flex flex-wrap gap-2"><button v-for="basis in EXPLORATION_BASES" :key="basis.id" type="button" :aria-pressed="playerState.explorationBases.includes(basis.id)" class="px-3 py-1.5 rounded-lg border text-[12px] transition-colors" :class="playerState.explorationBases.includes(basis.id) ? 'border-[var(--ms-accent)] bg-[var(--ms-accent-soft)] text-[var(--ms-accent)]' : 'border-[var(--ms-hairline)] text-[var(--ms-muted)]'" @click="toggleExplorationBasis(basis.id)">{{ basis.label }}</button></div>
            </div>
            <div v-for="group in explorationTagGroups" :key="group.key" class="px-5 py-3.5 space-y-3">
              <span class="text-[13.5px] text-[var(--ms-text)] flex items-center gap-1.5">{{ group.label }}<HelpTip text="可多选，从音源对应分类的歌单中获取歌曲。分类尚未选择时不会参与探索" /></span>
              <div role="group" :aria-label="'探索' + group.label" class="flex flex-wrap gap-2"><button v-for="tag in group.options" :key="tag" type="button" :aria-pressed="playerState.explorationTags[group.key].includes(tag)" class="px-3 py-1 rounded-full border text-[12px] transition-colors" :class="playerState.explorationTags[group.key].includes(tag) ? 'border-[var(--ms-accent)] bg-[var(--ms-accent-soft)] text-[var(--ms-accent)]' : 'border-[var(--ms-hairline)] text-[var(--ms-muted)]'" @click="toggleExplorationTag(group.key, tag)">{{ tag }}</button></div>
            </div>
            <div v-if="playerState.explorationBases.includes('keyword')" class="px-5 py-3.5 flex flex-wrap items-center justify-between gap-3">
              <span class="text-[13.5px] text-[var(--ms-text)] flex items-center gap-1.5">关键词<HelpTip text="按文字搜索歌曲，可填写歌名或其他搜索词。风格探索请使用上面的曲风分类" /></span>
              <input v-model="explorationKeyword" aria-label="探索关键词" maxlength="80" placeholder="填写搜索词" class="w-60 max-w-full h-9 px-3 rounded-lg border border-[var(--ms-hairline)] bg-[var(--ms-surface)] text-[12px] text-[var(--ms-text)] outline-none focus:border-[var(--ms-accent)]" @change="saveExplorationKeyword" @keydown.enter="saveExplorationKeyword" />
            </div>
            <ExplorationBlockedSongs />
          </section>
          <!-- Playback Quality & Behavior -->
          <section class="ms-card rounded-[14px] overflow-hidden divide-y divide-[var(--ms-hairline)]">
            <div class="px-5 py-3.5 flex flex-wrap items-center justify-between gap-3">
              <span class="text-[13.5px] font-medium text-[var(--ms-text)]">优先音质</span>
              <select
                aria-label="优先音质"
                :value="playerState.quality"
                class="h-8.5 px-3 rounded-[9px] bg-[var(--ms-surface)] border border-[var(--ms-hairline)] text-[12.5px] text-[var(--ms-text)] outline-none focus:border-[var(--ms-accent)] cursor-pointer"
                @change="updateSetting({ 'player.quality': ($event.target as HTMLSelectElement).value })"
              >
                <option value="128k" class="bg-[var(--ms-bg-solid)] text-[var(--ms-text)]">标准 128k (MP3)</option>
                <option value="320k" class="bg-[var(--ms-bg-solid)] text-[var(--ms-text)]">高品 320k (MP3)</option>
                <option value="flac" class="bg-[var(--ms-bg-solid)] text-[var(--ms-text)]">无损 FLAC</option>
                <option value="flac24bit" class="bg-[var(--ms-bg-solid)] text-[var(--ms-text)]">Hi-Res 24bit FLAC</option>
              </select>
            </div>

            <div class="px-5 py-3.5 flex flex-wrap items-center justify-between gap-3">
              <span class="text-[13.5px] font-medium text-[var(--ms-text)]">所选音质缺失时</span>
              <div class="ms-segmented">
                <button
                  v-for="opt in [
                    { id: 'lower', label: '降级播放' },
                    { id: 'higher', label: '尝试更高' },
                    { id: 'skip', label: '跳过' },
                  ]"
                  :key="opt.id"
                  type="button"
                  class="ms-segmented-item"
                  :data-active="playerState.whenQualityMissing === opt.id"
                  @click="updateSetting({ 'player.whenQualityMissing': opt.id })"
                >
                  {{ opt.label }}
                </button>
              </div>
            </div>

            <div class="px-5 py-3.5 flex items-center justify-between gap-3">
              <span class="text-[13.5px] font-medium text-[var(--ms-text)] flex items-center gap-1.5">
                优先播放本地已下载音质
                <HelpTip text="播放与本地已下载或本地曲库相同的歌曲时，直接播放本地文件，不再联网搜索音源" />
              </span>
              <button
                type="button"
                role="switch"
                aria-label="优先播放本地已下载音质"
                :aria-checked="appStore.preferLocalDownload"
                :data-checked="String(appStore.preferLocalDownload)"
                class="ms-switch"
                @click="updateSetting({ 'player.preferLocalDownload': !appStore.preferLocalDownload })"
              >
                <span class="ms-switch-knob" />
              </button>
            </div>

            <div class="px-5 py-3.5 flex flex-wrap items-center justify-between gap-3">
              <span class="text-[13.5px] font-medium text-[var(--ms-text)] flex items-center gap-1.5">
                点击歌曲时
                <HelpTip text="替换全部队列：清空当前队列并加入所在列表全部歌曲；仅添加该歌曲：保留原队列仅添加该曲（队列为空时自动载入当前列表）" />
              </span>
              <div class="ms-segmented">
                <button
                  type="button"
                  class="ms-segmented-item"
                  :data-active="clickMusicListMode === 'replace'"
                  @click="updateSetting({ 'player.clickMusicList': 'replace' })"
                >
                  替换全部队列
                </button>
                <button
                  type="button"
                  class="ms-segmented-item"
                  :data-active="clickMusicListMode === 'normal'"
                  @click="updateSetting({ 'player.clickMusicList': 'normal' })"
                >
                  仅添加该歌曲
                </button>
              </div>
            </div>

            <div class="px-5 py-3.5 flex items-center justify-between gap-3">
              <span class="text-[13.5px] font-medium text-[var(--ms-text)]">播放失败自动换源</span>
              <button
                type="button"
                role="switch"
                :aria-checked="playerState.autoSwitchSource"
                :data-checked="String(playerState.autoSwitchSource)"
                class="ms-switch"
                @click="toggleAutoSwitchSource"
              >
                <span class="ms-switch-knob" />
              </button>
            </div>

            <div class="px-5 py-3.5 flex flex-wrap items-center justify-between gap-3">
              <span class="text-[13.5px] font-medium text-[var(--ms-text)]">播放出错时</span>
              <div class="ms-segmented">
                <button
                  type="button"
                  class="ms-segmented-item"
                  :data-active="playerState.playErrorBehavior === 'pause'"
                  @click="updateSetting({ 'player.playError': 'pause' })"
                >
                  暂停播放
                </button>
                <button
                  type="button"
                  class="ms-segmented-item"
                  :data-active="playerState.playErrorBehavior === 'skip'"
                  @click="updateSetting({ 'player.playError': 'skip' })"
                >
                  尝试下一首
                </button>
              </div>
            </div>

            <div v-if="playerState.playErrorBehavior === 'pause'" class="px-5 py-3.5 flex flex-wrap items-center justify-between gap-3">
              <span class="text-[13.5px] font-medium text-[var(--ms-text)] flex items-center gap-1.5">
                下一次重试时间
                <HelpTip text="播放出错并暂停后，等待指定时间自动重新尝试当前歌曲。" />
              </span>
              <div class="flex items-center gap-2">
                <div class="ms-segmented">
                  <button v-for="seconds in [5, 10, 20]" :key="seconds" type="button" class="ms-segmented-item" :data-active="playerState.playErrorRetryDelay === seconds" @click="updateSetting({ 'player.playErrorRetryDelay': seconds })">{{ seconds }}秒</button>
                  <button type="button" class="ms-segmented-item" :data-active="playerState.playErrorRetryDelay === 0" @click="updateSetting({ 'player.playErrorRetryDelay': 0 })">永不</button>
                  <button type="button" class="ms-segmented-item" :data-active="playerState.playErrorRetryDelay !== 0 && ![5, 10, 20].includes(playerState.playErrorRetryDelay)" @click="updateSetting({ 'player.playErrorRetryDelay': playerState.playErrorRetryDelay !== 0 && ![5, 10, 20].includes(playerState.playErrorRetryDelay) ? playerState.playErrorRetryDelay : 30 })">自定义</button>
                </div>
                <input v-if="playerState.playErrorRetryDelay !== 0 && ![5, 10, 20].includes(playerState.playErrorRetryDelay)" type="number" min="1" max="3600" step="1" :value="playerState.playErrorRetryDelay" aria-label="自定义下一次重试时间（秒）" class="w-20 h-8.5 px-2 rounded-lg border border-[var(--ms-hairline)] bg-[var(--ms-surface)] text-[12px] text-[var(--ms-text)] text-center outline-none focus:border-[var(--ms-accent)]" @change="updateSetting({ 'player.playErrorRetryDelay': Math.max(1, Math.min(3600, Math.round(Number(($event.target as HTMLInputElement).value) || 5))) })" />
              </div>
            </div>

            <div v-else class="px-5 py-3.5 flex flex-wrap items-center justify-between gap-3">
              <span class="text-[13.5px] font-medium text-[var(--ms-text)] flex items-center gap-1.5">
                最大失败次数
                <HelpTip text="连续播放失败达到该次数后停止自动尝试下一首。" />
              </span>
              <div class="flex items-center gap-2">
                <div class="ms-segmented">
                  <button v-for="count in [1, 3, 5]" :key="count" type="button" class="ms-segmented-item" :data-active="playerState.playErrorMaxFailures === count" @click="updateSetting({ 'player.playErrorMaxFailures': count })">{{ count }}次</button>
                  <button type="button" class="ms-segmented-item" :data-active="playerState.playErrorMaxFailures === 0" @click="updateSetting({ 'player.playErrorMaxFailures': 0 })">永不</button>
                  <button type="button" class="ms-segmented-item" :data-active="playerState.playErrorMaxFailures !== 0 && ![1, 3, 5].includes(playerState.playErrorMaxFailures)" @click="updateSetting({ 'player.playErrorMaxFailures': playerState.playErrorMaxFailures !== 0 && ![1, 3, 5].includes(playerState.playErrorMaxFailures) ? playerState.playErrorMaxFailures : 7 })">自定义</button>
                </div>
                <input v-if="playerState.playErrorMaxFailures !== 0 && ![1, 3, 5].includes(playerState.playErrorMaxFailures)" type="number" min="1" max="99" step="1" :value="playerState.playErrorMaxFailures" aria-label="自定义最大失败次数" class="w-20 h-8.5 px-2 rounded-lg border border-[var(--ms-hairline)] bg-[var(--ms-surface)] text-[12px] text-[var(--ms-text)] text-center outline-none focus:border-[var(--ms-accent)]" @change="updateSetting({ 'player.playErrorMaxFailures': Math.max(1, Math.min(99, Math.round(Number(($event.target as HTMLInputElement).value) || 3))) })" />
              </div>
            </div>

            <div class="px-5 py-3.5 space-y-3">
              <div class="flex items-center justify-between gap-3">
                <span class="text-[13.5px] font-medium text-[var(--ms-text)] flex items-center gap-1.5">
                  歌曲之间淡入淡出
                  <HelpTip text="一首歌快结束时与下一首重叠；同一专辑里相连的歌不会重叠" />
                </span>
                <button
                  type="button"
                  role="switch"
                  aria-label="歌曲之间淡入淡出"
                  :aria-checked="playerState.crossfadeEnabled"
                  :data-checked="String(playerState.crossfadeEnabled)"
                  class="ms-switch"
                  @click="toggleCrossfade"
                >
                  <span class="ms-switch-knob" />
                </button>
              </div>

              <div v-if="playerState.crossfadeEnabled" class="flex items-center gap-3 pt-0.5">
                <span class="text-[12px] text-[var(--ms-muted)] shrink-0">重叠时长</span>
                <input
                  type="range"
                  min="1"
                  max="12"
                  step="1"
                  :value="playerState.crossfadeDuration"
                  aria-label="淡入淡出重叠时长"
                  class="ms-slider flex-1"
                  @input="setCrossfadeDuration(Number(($event.target as HTMLInputElement).value))"
                />
                <span class="w-10 text-right text-[12px] font-semibold tnum text-[var(--ms-accent)] shrink-0">
                  {{ playerState.crossfadeDuration }} 秒
                </span>
              </div>
            </div>
          </section>

          <!-- Audio Output Device & Filtering -->
          <section class="ms-card rounded-[14px] overflow-hidden divide-y divide-[var(--ms-hairline)]">
            <div class="px-5 py-3.5 flex flex-wrap items-center justify-between gap-3">
              <span class="text-[13.5px] font-medium text-[var(--ms-text)] flex items-center gap-1.5">
                音频输出设备
                <HelpTip text="切换播放音频使用的扬声器或耳机设备" />
              </span>
              <div class="flex items-center gap-1.5">
                <select
                  aria-label="音频输出设备"
                  :value="playerState.audioOutputDevice"
                  class="h-8.5 max-w-[260px] px-3 rounded-[9px] bg-[var(--ms-surface)] border border-[var(--ms-hairline)] text-[12.5px] text-[var(--ms-text)] outline-none focus:border-[var(--ms-accent)] cursor-pointer"
                  @change="selectAudioOutputDevice(($event.target as HTMLSelectElement).value)"
                >
                  <option value="" class="bg-[var(--ms-bg-solid)] text-[var(--ms-text)]">跟随系统默认</option>
                  <option
                    v-for="dev in audioDevices"
                    :key="dev.deviceId"
                    :value="dev.deviceId"
                    class="bg-[var(--ms-bg-solid)] text-[var(--ms-text)]"
                  >
                    {{ dev.label }}
                  </option>
                </select>
                <button
                  type="button"
                  class="ms-icon-btn w-8.5 h-8.5 text-[var(--ms-muted)] hover:text-[var(--ms-text)]"
                  title="刷新设备列表"
                  :disabled="loadingAudioDevices"
                  @click="refreshAudioDevices"
                >
                  <RefreshCw class="w-3.5 h-3.5" :class="loadingAudioDevices ? 'animate-spin' : ''" />
                </button>
              </div>
            </div>

            <div class="px-5 py-3.5 flex flex-wrap items-center justify-between gap-3">
              <span class="text-[13.5px] font-medium text-[var(--ms-text)]">输出设备断开时</span>
              <div class="ms-segmented">
                <button
                  type="button"
                  class="ms-segmented-item"
                  :data-active="playerState.whenDeviceRemoved === 'pause'"
                  @click="updateSetting({ 'player.whenDeviceRemoved': 'pause' })"
                >
                  暂停播放
                </button>
                <button
                  type="button"
                  class="ms-segmented-item"
                  :data-active="playerState.whenDeviceRemoved === 'play'"
                  @click="updateSetting({ 'player.whenDeviceRemoved': 'play' })"
                >
                  继续播放
                </button>
              </div>
            </div>

            <div class="px-5 py-3.5 flex items-center justify-between gap-3">
              <span class="text-[13.5px] font-medium text-[var(--ms-text)]">列表内筛选区分大小写</span>
              <button
                type="button"
                role="switch"
                :aria-checked="caseSensitiveInSearch"
                :data-checked="String(caseSensitiveInSearch)"
                class="ms-switch"
                @click="updateSetting({ 'player.caseSensitiveInSearch': !caseSensitiveInSearch })"
              >
                <span class="ms-switch-knob" />
              </button>
            </div>

            <div class="px-5 py-3.5 flex flex-wrap items-center justify-between gap-3">
              <span class="text-[13.5px] font-medium text-[var(--ms-text)] flex items-center gap-1.5">
                本地音乐过滤短音频
                <HelpTip text="隐藏时长低于设定值的本地音频（如语音提示音或铃声）" />
              </span>
              <div class="ms-segmented">
                <button
                  v-for="opt in [
                    { sec: 0, label: '不过滤' },
                    { sec: 30, label: '30 秒' },
                    { sec: 60, label: '60 秒' },
                  ]"
                  :key="opt.sec"
                  type="button"
                  class="ms-segmented-item"
                  :data-active="minLocalDurationSec === opt.sec"
                  @click="updateSetting({ 'localMusic.minDurationSec': opt.sec })"
                >
                  {{ opt.label }}
                </button>
              </div>
            </div>
          </section>

          <!-- 10-Band Equalizer -->
          <section class="ms-card rounded-[14px] overflow-hidden divide-y divide-[var(--ms-hairline)]">
            <div class="px-5 py-3.5 space-y-3">
              <div class="flex items-center justify-between gap-3">
                <span class="text-[13.5px] font-medium text-[var(--ms-text)] flex items-center gap-1.5">
                  10 段均衡器
                  <HelpTip text="仅对本地音频生效，在线音源受跨域策略限制直接输出" />
                </span>
                <button
                  type="button"
                  role="switch"
                  :aria-checked="playerState.eqEnabled"
                  :data-checked="String(playerState.eqEnabled)"
                  class="ms-switch"
                  @click="toggleEqEnabled"
                >
                  <span class="ms-switch-knob" />
                </button>
              </div>

              <div class="flex flex-wrap gap-1.5">
                <button
                  v-for="(gains, name) in EQ_PRESETS"
                  :key="name"
                  type="button"
                  class="px-2.5 py-1 rounded-full text-[11.5px] font-medium border transition-colors cursor-pointer"
                  :class="
                    activePresetName === name
                      ? 'bg-[var(--ms-accent)] text-white border-transparent'
                      : 'bg-[var(--ms-surface)] border-[var(--ms-hairline)] text-[var(--ms-muted)] hover:text-[var(--ms-text)] hover:bg-[var(--ms-hover)]'
                  "
                  @click="applyEqPreset(gains)"
                >
                  {{ name }}
                </button>
              </div>
            </div>

            <div class="px-5 py-4 grid grid-cols-5 sm:grid-cols-10 gap-2">
              <div
                v-for="(freq, idx) in EQ_FREQUENCIES"
                :key="freq"
                class="flex flex-col items-center gap-1.5 py-2.5 rounded-[10px] bg-[var(--ms-surface)] border border-[var(--ms-hairline)]"
              >
                <span
                  class="text-[10.5px] tnum font-semibold"
                  :class="playerState.eqEnabled ? 'text-[var(--ms-accent)]' : 'text-[var(--ms-faint)]'"
                >
                  {{ playerState.eqGains[idx] > 0 ? '+' : '' }}{{ playerState.eqGains[idx] }}dB
                </span>
                <input
                  type="range"
                  min="-12"
                  max="12"
                  step="1"
                  :value="playerState.eqGains[idx]"
                  :disabled="!playerState.eqEnabled"
                  class="ms-slider w-16 -rotate-90 my-6 disabled:opacity-35"
                  @input="onEqSliderChange(idx, Number(($event.target as HTMLInputElement).value))"
                  @change="commitEqSettings"
                />
                <span class="text-[10.5px] tnum text-[var(--ms-muted)]">
                  {{ freq >= 1000 ? freq / 1000 + 'k' : freq }}
                </span>
              </div>
            </div>
          </section>
        </template>

        <!-- ==================== 5. 下载 ==================== -->
        <template v-else-if="appStore.settingsTab === 'download'">
          <section class="ms-card rounded-[14px] overflow-hidden divide-y divide-[var(--ms-hairline)]">
            <div class="px-5 py-3.5 flex items-center gap-2">
              <span class="text-[13.5px] font-medium text-[var(--ms-text)] shrink-0">保存目录</span>
              <input
                type="text"
                readonly
                :value="appStore.settings['download.savePath'] || appStore.appInfo?.defaultDownloadDir || ''"
                class="flex-1 min-w-0 h-8.5 px-3 rounded-[9px] bg-[var(--ms-surface)] border border-[var(--ms-hairline)] text-[12px] font-mono text-[var(--ms-text)] outline-none"
              />
              <button
                type="button"
                class="ms-pill-secondary h-8.5 px-3 text-[12px] shrink-0"
                @click="pickDownloadDir"
              >
                更改
              </button>
              <button
                type="button"
                class="ms-pill-secondary h-8.5 px-3 text-[12px] shrink-0"
                title="在资源管理器中打开"
                @click="openDownloadDir"
              >
                <FolderOpen class="w-3.5 h-3.5 text-[var(--ms-muted)]" />
                打开
              </button>
            </div>

            <div class="px-5 py-3.5 flex flex-wrap items-center justify-between gap-3">
              <span class="text-[13.5px] font-medium text-[var(--ms-text)]">默认下载音质</span>
              <select
                aria-label="默认下载音质"
                :value="downloadQuality"
                class="h-8.5 px-3 rounded-[9px] bg-[var(--ms-surface)] border border-[var(--ms-hairline)] text-[12.5px] text-[var(--ms-text)] outline-none focus:border-[var(--ms-accent)] cursor-pointer"
                @change="updateSetting({ 'download.quality': ($event.target as HTMLSelectElement).value })"
              >
                <option value="follow" class="bg-[var(--ms-bg-solid)] text-[var(--ms-text)]">跟随播放音质</option>
                <option value="flac24bit" class="bg-[var(--ms-bg-solid)] text-[var(--ms-text)]">Hi-Res 24bit FLAC</option>
                <option value="flac" class="bg-[var(--ms-bg-solid)] text-[var(--ms-text)]">无损 FLAC</option>
                <option value="320k" class="bg-[var(--ms-bg-solid)] text-[var(--ms-text)]">高品 320k (MP3)</option>
                <option value="128k" class="bg-[var(--ms-bg-solid)] text-[var(--ms-text)]">标准 128k (MP3)</option>
              </select>
            </div>

            <div class="px-5 py-3.5 flex flex-wrap items-center justify-between gap-3">
              <span class="text-[13.5px] font-medium text-[var(--ms-text)]">下载音质缺失时</span>
              <div class="ms-segmented">
                <button
                  v-for="opt in [
                    { id: 'lower', label: '降级下载' },
                    { id: 'higher', label: '尝试更高' },
                    { id: 'skip', label: '放弃下载' },
                  ]"
                  :key="opt.id"
                  type="button"
                  class="ms-segmented-item"
                  :data-active="downloadWhenQualityMissing === opt.id"
                  @click="updateSetting({ 'download.whenQualityMissing': opt.id })"
                >
                  {{ opt.label }}
                </button>
              </div>
            </div>

            <div class="px-5 py-3.5 flex flex-wrap items-center justify-between gap-3">
              <span class="text-[13.5px] font-medium text-[var(--ms-text)]">文件命名格式</span>
              <div class="ms-segmented">
                <button
                  v-for="tpl in ['歌名 - 歌手', '歌手 - 歌名', '歌名']"
                  :key="tpl"
                  type="button"
                  class="ms-segmented-item"
                  :data-active="downloadFileName === tpl"
                  @click="updateSetting({ 'download.fileName': tpl })"
                >
                  {{ tpl }}
                </button>
              </div>
            </div>

            <!-- Concurrency + Interval + Jitter -->
            <div class="px-5 py-4 grid grid-cols-1 md:grid-cols-3 gap-4">
              <div class="space-y-1.5">
                <div class="flex items-center justify-between text-[12.5px]">
                  <span class="font-medium text-[var(--ms-text)]">同时下载数</span>
                  <span class="tnum font-semibold text-[var(--ms-accent)]">{{ downloadMaxNum }}</span>
                </div>
                <input
                  type="range"
                  min="1"
                  max="20"
                  step="1"
                  :value="downloadMaxNum"
                  class="ms-slider w-full"
                  @input="
                    updateSetting({
                      'download.maxDownloadNum': Number(($event.target as HTMLInputElement).value),
                    })
                  "
                />
              </div>

              <div class="space-y-1.5">
                <div class="flex items-center justify-between text-[12.5px]">
                  <span class="font-medium text-[var(--ms-text)] flex items-center gap-1">
                    任务间隔
                    <HelpTip text="批量下载时相邻任务的等待时间，降低触发风控的概率" />
                  </span>
                  <span class="tnum font-semibold text-[var(--ms-accent)]">{{ downloadInterval }} 秒</span>
                </div>
                <input
                  type="range"
                  min="0"
                  max="60"
                  step="1"
                  :value="downloadInterval"
                  class="ms-slider w-full"
                  @input="
                    updateSetting({
                      'download.interval': Number(($event.target as HTMLInputElement).value),
                    })
                  "
                />
              </div>

              <div class="space-y-1.5">
                <div class="flex items-center justify-between text-[12.5px]">
                  <span class="font-medium text-[var(--ms-text)]">随机抖动</span>
                  <span class="tnum font-semibold text-[var(--ms-accent)]">±{{ downloadIntervalJitter }} 秒</span>
                </div>
                <input
                  type="range"
                  min="0"
                  max="30"
                  step="1"
                  :value="downloadIntervalJitter"
                  class="ms-slider w-full"
                  @input="
                    updateSetting({
                      'download.intervalJitter': Number(($event.target as HTMLInputElement).value),
                    })
                  "
                />
              </div>
            </div>

            <div class="px-5 py-3.5 flex items-center justify-between gap-3">
              <span class="text-[13.5px] text-[var(--ms-text)]">保存 .lrc 歌词文件</span>
              <button
                type="button"
                role="switch"
                :aria-checked="Boolean(appStore.settings['download.isDownloadLrc'] ?? true)"
                :data-checked="String(Boolean(appStore.settings['download.isDownloadLrc'] ?? true))"
                class="ms-switch"
                @click="toggleDownloadFlag('download.isDownloadLrc')"
              >
                <span class="ms-switch-knob" />
              </button>
            </div>

            <div class="px-5 py-3.5 flex items-center justify-between gap-3">
              <span class="text-[13.5px] text-[var(--ms-text)]">内嵌封面图片</span>
              <button
                type="button"
                role="switch"
                :aria-checked="Boolean(appStore.settings['download.isEmbedPic'] ?? true)"
                :data-checked="String(Boolean(appStore.settings['download.isEmbedPic'] ?? true))"
                class="ms-switch"
                @click="toggleDownloadFlag('download.isEmbedPic')"
              >
                <span class="ms-switch-knob" />
              </button>
            </div>

            <div class="px-5 py-3.5 flex items-center justify-between gap-3">
              <span class="text-[13.5px] text-[var(--ms-text)]">内嵌歌词与音频标签</span>
              <button
                type="button"
                role="switch"
                :aria-checked="Boolean(appStore.settings['download.isEmbedLyric'] ?? true)"
                :data-checked="String(Boolean(appStore.settings['download.isEmbedLyric'] ?? true))"
                class="ms-switch"
                @click="toggleDownloadFlag('download.isEmbedLyric')"
              >
                <span class="ms-switch-knob" />
              </button>
            </div>
          </section>
        </template>

        <!-- ==================== 6. 快捷键 ==================== -->
        <template v-else-if="appStore.settingsTab === 'shortcuts'">
          <section class="ms-card rounded-[14px] overflow-hidden divide-y divide-[var(--ms-hairline)]">
            <div class="px-5 py-3.5 flex flex-wrap items-center justify-between gap-3">
              <div class="flex flex-wrap items-center gap-6">
                <div class="flex items-center gap-2.5">
                  <span class="text-[13.5px] font-medium text-[var(--ms-text)]">应用内快捷键</span>
                  <button
                    type="button"
                    role="switch"
                    :aria-checked="enableLocalShortcuts"
                    :data-checked="String(enableLocalShortcuts)"
                    class="ms-switch"
                    @click="updateSetting({ 'shortcut.enableLocal': !enableLocalShortcuts })"
                  >
                    <span class="ms-switch-knob" />
                  </button>
                </div>

                <div class="flex items-center gap-2.5">
                  <span class="text-[13.5px] font-medium text-[var(--ms-text)] flex items-center gap-1.5">
                    全局快捷键
                    <HelpTip text="开启后在最小化或使用其他软件时也能响应；点击按键框录入，Esc 取消，Backspace 清空" />
                  </span>
                  <button
                    type="button"
                    role="switch"
                    :aria-checked="enableGlobalShortcuts"
                    :data-checked="String(enableGlobalShortcuts)"
                    class="ms-switch"
                    @click="updateSetting({ 'shortcut.enableGlobal': !enableGlobalShortcuts })"
                  >
                    <span class="ms-switch-knob" />
                  </button>
                </div>
              </div>

              <button
                type="button"
                class="ms-pill-secondary h-8 px-3 text-[12px]"
                @click="resetShortcutsToDefault"
              >
                <RotateCcw class="w-3.5 h-3.5 text-[var(--ms-muted)]" />
                恢复默认
              </button>
            </div>

            <!-- Binding Table Header -->
            <div class="px-5 py-2 grid grid-cols-[1fr_160px_180px] gap-3 text-[11.5px] font-semibold text-[var(--ms-faint)]">
              <span>功能</span>
              <span>应用内快捷键</span>
              <span>全局快捷键</span>
            </div>

            <!-- Binding Rows -->
            <div
              v-for="meta in SHORTCUT_ACTION_META"
              :key="meta.id"
              class="px-5 py-2.5 grid grid-cols-[1fr_160px_180px] gap-3 items-center"
            >
              <span class="text-[13px] text-[var(--ms-text)] truncate">{{ meta.label }}</span>

              <!-- Local Key Cell -->
              <div class="flex items-center gap-1">
                <button
                  type="button"
                  class="flex-1 h-8 px-2.5 rounded-[8px] border text-[12px] font-mono transition-colors cursor-pointer truncate"
                  :class="
                    recordingTarget?.action === meta.id && recordingTarget?.scope === 'local'
                      ? 'bg-[var(--ms-accent-soft)] border-[var(--ms-accent)] text-[var(--ms-accent)]'
                      : shortcutBindings[meta.id].local
                        ? 'bg-[var(--ms-surface)] border-[var(--ms-hairline)] text-[var(--ms-text)] hover:border-[var(--ms-accent)]'
                        : 'bg-[var(--ms-surface)] border-[var(--ms-hairline)] text-[var(--ms-faint)] hover:border-[var(--ms-accent)]'
                  "
                  @click="startShortcutRecording(meta.id, 'local')"
                >
                  {{
                    recordingTarget?.action === meta.id && recordingTarget?.scope === 'local'
                      ? '按下按键...'
                      : formatShortcutDisplay(shortcutBindings[meta.id].local)
                  }}
                </button>
                <button
                  v-if="shortcutBindings[meta.id].local"
                  type="button"
                  class="ms-icon-btn w-6 h-6 text-[var(--ms-faint)] hover:text-[var(--ms-text)]"
                  title="清空"
                  @click="saveShortcutBinding(meta.id, 'local', '')"
                >
                  <X class="w-3 h-3" />
                </button>
              </div>

              <!-- Global Key Cell -->
              <div class="flex items-center gap-1">
                <button
                  type="button"
                  :disabled="!enableGlobalShortcuts"
                  class="flex-1 h-8 px-2.5 rounded-[8px] border text-[12px] font-mono transition-colors cursor-pointer truncate disabled:opacity-45"
                  :class="
                    recordingTarget?.action === meta.id && recordingTarget?.scope === 'global'
                      ? 'bg-[var(--ms-accent-soft)] border-[var(--ms-accent)] text-[var(--ms-accent)]'
                      : shortcutStatus.globalErrors[meta.id]
                        ? 'bg-amber-500/10 border-amber-500/40 text-amber-600 dark:text-amber-300'
                        : shortcutBindings[meta.id].global
                          ? 'bg-[var(--ms-surface)] border-[var(--ms-hairline)] text-[var(--ms-text)] hover:border-[var(--ms-accent)]'
                          : 'bg-[var(--ms-surface)] border-[var(--ms-hairline)] text-[var(--ms-faint)] hover:border-[var(--ms-accent)]'
                  "
                  :title="shortcutStatus.globalErrors[meta.id] || ''"
                  @click="startShortcutRecording(meta.id, 'global')"
                >
                  {{
                    recordingTarget?.action === meta.id && recordingTarget?.scope === 'global'
                      ? '按下组合键...'
                      : formatShortcutDisplay(shortcutBindings[meta.id].global)
                  }}
                </button>
                <button
                  v-if="shortcutBindings[meta.id].global && enableGlobalShortcuts"
                  type="button"
                  class="ms-icon-btn w-6 h-6 text-[var(--ms-faint)] hover:text-[var(--ms-text)]"
                  title="清空"
                  @click="saveShortcutBinding(meta.id, 'global', '')"
                >
                  <X class="w-3 h-3" />
                </button>
              </div>
            </div>
          </section>
        </template>

        <!-- ==================== 7. 备份与网络 ==================== -->
        <template v-else-if="appStore.settingsTab === 'advanced'">
          <!-- 7.1 统一数据备份（设置 + 歌单，本地备份 + WebDAV 云端同步） -->
          <div class="space-y-2">
            <h3 class="px-1 text-[12px] font-semibold text-[var(--ms-muted)] flex items-center gap-1.5">
              <Database class="w-3.5 h-3.5" />
              <span>数据备份</span>
            </h3>
            <section class="ms-card rounded-[14px] overflow-hidden divide-y divide-[var(--ms-hairline)]">
              <!-- Backup Scope Selection -->
              <div class="px-5 py-3.5 flex flex-wrap items-center justify-between gap-3">
                <div class="space-y-0.5">
                  <span class="text-[13.5px] font-medium text-[var(--ms-text)] flex items-center gap-1.5">
                    备份内容
                    <HelpTip text="勾选需要导出/上传或导入/恢复的数据范围，默认同时包含应用设置与全部歌单；设置备份自动排除敏感凭据与本机窗口位置" />
                  </span>
                  <p class="text-[11.5px] text-[var(--ms-faint)]">
                    {{
                      backupIncludeSettings && backupIncludePlaylists
                        ? '当前将同时备份与恢复：应用设置 + 全部歌单'
                        : backupIncludeSettings
                          ? '当前仅备份与恢复：应用设置'
                          : backupIncludePlaylists
                            ? '当前仅备份与恢复：全部歌单'
                            : '请至少勾选一项备份内容'
                    }}
                  </p>
                </div>
                <div class="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    class="h-8.5 px-3 rounded-[9px] border text-[12px] font-medium inline-flex items-center gap-1.5 transition-all"
                    :class="
                      backupIncludeSettings
                        ? 'bg-[var(--ms-accent)]/12 border-[var(--ms-accent)]/45 text-[var(--ms-accent)]'
                        : 'bg-[var(--ms-surface)] border-[var(--ms-hairline)] text-[var(--ms-muted)] hover:text-[var(--ms-text)]'
                    "
                    @click="updateSetting({ 'backup.includeSettings': !backupIncludeSettings })"
                  >
                    <CheckCircle2
                      class="w-3.5 h-3.5 shrink-0"
                      :class="backupIncludeSettings ? 'opacity-100' : 'opacity-30'"
                    />
                    <Settings2 class="w-3.5 h-3.5 shrink-0" />
                    <span>备份设置</span>
                  </button>
                  <button
                    type="button"
                    class="h-8.5 px-3 rounded-[9px] border text-[12px] font-medium inline-flex items-center gap-1.5 transition-all"
                    :class="
                      backupIncludePlaylists
                        ? 'bg-[var(--ms-accent)]/12 border-[var(--ms-accent)]/45 text-[var(--ms-accent)]'
                        : 'bg-[var(--ms-surface)] border-[var(--ms-hairline)] text-[var(--ms-muted)] hover:text-[var(--ms-text)]'
                    "
                    @click="updateSetting({ 'backup.includePlaylists': !backupIncludePlaylists })"
                  >
                    <CheckCircle2
                      class="w-3.5 h-3.5 shrink-0"
                      :class="backupIncludePlaylists ? 'opacity-100' : 'opacity-30'"
                    />
                    <ListMusic class="w-3.5 h-3.5 shrink-0" />
                    <span>备份歌单</span>
                  </button>
                </div>
              </div>

              <!-- Unified Local Backup -->
              <div class="px-5 py-3.5 flex flex-wrap items-center justify-between gap-3">
                <span class="text-[13.5px] font-medium text-[var(--ms-text)] flex items-center gap-1.5">
                  本地备份
                  <HelpTip text="按上方勾选内容导出单个 JSON 文件，导入时兼容本软件统一备份、旧版设置/歌单备份及 MusicFreeDesktop 备份" />
                </span>
                <div class="flex flex-wrap items-center gap-2">
                  <div v-if="backupIncludePlaylists" class="ms-segmented" title="恢复歌单时的合并策略">
                    <button
                      type="button"
                      class="ms-segmented-item"
                      :data-active="backupResumeBehavior === 'append'"
                      @click="updateSetting({ 'backup.resumeBehavior': 'append' })"
                    >
                      追加合并
                    </button>
                    <button
                      type="button"
                      class="ms-segmented-item"
                      :data-active="backupResumeBehavior === 'overwrite'"
                      @click="updateSetting({ 'backup.resumeBehavior': 'overwrite' })"
                    >
                      覆盖现有
                    </button>
                  </div>
                  <button
                    type="button"
                    :disabled="backupBusy || !hasBackupSelection"
                    class="ms-pill-secondary h-8.5 px-3 text-[12px] disabled:opacity-40"
                    @click="handleExportBackupFile"
                  >
                    <HardDriveDownload class="w-3.5 h-3.5 text-[var(--ms-muted)]" />
                    导出
                  </button>
                  <button
                    type="button"
                    :disabled="backupBusy || !hasBackupSelection"
                    class="ms-pill-primary h-8.5 px-3 text-[12px] disabled:opacity-40"
                    @click="handleImportBackupFile"
                  >
                    <HardDriveUpload class="w-3.5 h-3.5" />
                    导入
                  </button>
                </div>
                <AutoBackupOptions target="local" />
              </div>

              <!-- Unified WebDAV Sync -->
              <div class="px-5 py-3.5 space-y-2.5">
                <div class="flex flex-wrap items-center justify-between gap-2">
                  <span class="text-[13.5px] font-medium text-[var(--ms-text)] flex items-center gap-1.5">
                    WebDAV 云端同步
                    <HelpTip text="填写 WebDAV 目录或文件地址（如坚果云），目录将自动保存为 enjo-music-backup.json，恢复时兼容旧版备份文件" />
                  </span>
                  <div class="flex items-center gap-1.5">
                    <button
                      type="button"
                      :disabled="backupBusy || !webdavUrl.trim()"
                      class="ms-pill-secondary h-8 px-3 text-[12px] disabled:opacity-40"
                      @click="handleWebdavTest"
                    >
                      测试
                    </button>
                    <button
                      type="button"
                      :disabled="backupBusy || !webdavUrl.trim() || !hasBackupSelection"
                      class="ms-pill-secondary h-8 px-3 text-[12px] disabled:opacity-40"
                      @click="handleWebdavUpload"
                    >
                      <CloudUpload class="w-3.5 h-3.5 text-[var(--ms-muted)]" />
                      上传
                    </button>
                    <button
                      type="button"
                      :disabled="backupBusy || !webdavUrl.trim() || !hasBackupSelection"
                      class="ms-pill-primary h-8 px-3 text-[12px] disabled:opacity-40"
                      @click="handleWebdavDownload()"
                    >
                      <CloudDownload class="w-3.5 h-3.5" />
                      恢复
                    </button>
                  </div>
                </div>

                <div class="grid grid-cols-1 sm:grid-cols-[1fr_140px_140px] gap-2">
                  <input
                    v-model="webdavUrl"
                    type="text"
                    placeholder="https://dav.jianguoyun.com/dav/music/"
                    class="h-8.5 px-3 rounded-[9px] bg-[var(--ms-surface)] border border-[var(--ms-hairline)] text-[12.5px] text-[var(--ms-text)] placeholder:text-[var(--ms-faint)] outline-none focus:border-[var(--ms-accent)]"
                    @blur="saveWebdavConfig"
                  />
                  <input
                    v-model="webdavUsername"
                    type="text"
                    placeholder="账号"
                    class="h-8.5 px-3 rounded-[9px] bg-[var(--ms-surface)] border border-[var(--ms-hairline)] text-[12.5px] text-[var(--ms-text)] placeholder:text-[var(--ms-faint)] outline-none focus:border-[var(--ms-accent)]"
                    @blur="saveWebdavConfig"
                  />
                  <input
                    v-model="webdavPassword"
                    type="password"
                    placeholder="应用密码"
                    class="h-8.5 px-3 rounded-[9px] bg-[var(--ms-surface)] border border-[var(--ms-hairline)] text-[12.5px] text-[var(--ms-text)] placeholder:text-[var(--ms-faint)] outline-none focus:border-[var(--ms-accent)]"
                    @blur="saveWebdavConfig"
                  />
                </div>
                <AutoBackupOptions target="webdav" :save-connection="saveWebdavConfig" @restore="handleWebdavDownload(true)" />
              </div>
            </section>
          </div>

          <!-- 7.3 数据与缓存 -->
          <div class="space-y-2">
            <h3 class="px-1 text-[12px] font-semibold text-[var(--ms-muted)] flex items-center gap-1.5">
              <HardDrive class="w-3.5 h-3.5" />
              <span>数据与缓存</span>
            </h3>
            <section class="ms-card rounded-[14px] overflow-hidden divide-y divide-[var(--ms-hairline)]">
              <div class="px-5 py-3.5 space-y-2.5">
                <div class="flex flex-wrap items-center justify-between gap-3">
                  <span class="text-[13.5px] font-medium text-[var(--ms-text)]">迁移原版 LX 数据</span>
                  <div class="flex items-center gap-2">
                    <button
                      type="button"
                      :disabled="migratingLegacy"
                      class="ms-pill-primary h-8.5 px-3.5 text-[12.5px] disabled:opacity-50"
                      @click="handleMigrateLegacy(false)"
                    >
                      <Sparkles class="w-3.5 h-3.5" />
                      {{ migratingLegacy ? '导入中...' : '自动导入' }}
                    </button>
                    <button
                      type="button"
                      :disabled="migratingLegacy"
                      class="ms-pill-secondary h-8.5 px-3.5 text-[12.5px] disabled:opacity-50"
                      @click="handleMigrateLegacy(true)"
                    >
                      选择目录
                    </button>
                  </div>
                </div>

                <div
                  v-if="lastMigrationSummary"
                  class="px-3 py-2 rounded-[9px] bg-emerald-500/[0.08] border border-emerald-500/25 text-[12px] text-emerald-700 dark:text-emerald-300"
                >
                  {{ lastMigrationSummary }}
                </div>
              </div>

              <div class="px-5 py-3.5 flex flex-wrap items-center justify-between gap-3">
                <div class="flex items-center gap-2.5 flex-wrap">
                  <span class="text-[13.5px] font-medium text-[var(--ms-text)]">缓存与数据</span>
                  <span
                    v-if="cacheStats"
                    class="text-[11.5px] text-[var(--ms-muted)] tnum"
                  >
                    链接 {{ cacheStats.urlCount }} · 歌词 {{ cacheStats.lyricCount }} · 数据库 {{ formatBytes(cacheStats.dbSizeBytes) }}
                  </span>
                </div>
                <div class="flex items-center gap-2">
                  <button
                    type="button"
                    class="ms-pill-secondary h-8.5 px-3 text-[12px]"
                    @click="clearUrlCache"
                  >
                    清空链接
                  </button>
                  <button
                    type="button"
                    class="ms-pill-secondary h-8.5 px-3 text-[12px]"
                    @click="clearLyricCache"
                  >
                    清空歌词
                  </button>
                  <button
                    type="button"
                    class="ms-pill-secondary h-8.5 px-3 text-[12px]"
                    title="打开数据目录"
                    @click="openDataDir"
                  >
                    <FolderOpen class="w-3.5 h-3.5 text-[var(--ms-muted)]" />
                    数据目录
                  </button>
                </div>
              </div>
            </section>
          </div>

          <!-- 7.4 网络与接口 -->
          <div class="space-y-2">
            <h3 class="px-1 text-[12px] font-semibold text-[var(--ms-muted)] flex items-center gap-1.5">
              <Globe class="w-3.5 h-3.5" />
              <span>网络与接口</span>
            </h3>
            <section class="ms-card rounded-[14px] overflow-hidden divide-y divide-[var(--ms-hairline)]">
              <!-- HTTP Proxy -->
              <div class="px-5 py-3.5 space-y-2.5">
                <div class="flex flex-wrap items-center justify-between gap-3">
                  <div class="flex items-center gap-3">
                    <span class="text-[13.5px] font-medium text-[var(--ms-text)]">HTTP 代理</span>
                    <button
                      type="button"
                      role="switch"
                      :aria-checked="proxyEnable"
                      :data-checked="String(proxyEnable)"
                      class="ms-switch"
                      @click="proxyEnable = !proxyEnable"
                    >
                      <span class="ms-switch-knob" />
                    </button>
                  </div>

                  <div class="flex items-center gap-2">
                    <input
                      v-model="proxyHost"
                      type="text"
                      placeholder="127.0.0.1"
                      class="w-32 h-8.5 px-3 rounded-[9px] bg-[var(--ms-surface)] border border-[var(--ms-hairline)] text-[12.5px] text-[var(--ms-text)] placeholder:text-[var(--ms-faint)] outline-none focus:border-[var(--ms-accent)]"
                    />
                    <input
                      v-model="proxyPort"
                      type="text"
                      placeholder="7890"
                      class="w-20 h-8.5 px-3 rounded-[9px] bg-[var(--ms-surface)] border border-[var(--ms-hairline)] text-[12.5px] tnum text-[var(--ms-text)] placeholder:text-[var(--ms-faint)] outline-none focus:border-[var(--ms-accent)]"
                    />
                    <button
                      type="button"
                      class="ms-pill-secondary h-8.5 px-3.5 text-[12.5px]"
                      @click="saveProxySettings"
                    >
                      应用
                    </button>
                  </div>
                </div>

                <div v-if="proxyEnable" class="flex items-center justify-end gap-2">
                  <input
                    v-model="proxyUsername"
                    type="text"
                    placeholder="代理用户名（可选）"
                    class="w-36 h-8 px-3 rounded-[9px] bg-[var(--ms-surface)] border border-[var(--ms-hairline)] text-[12px] text-[var(--ms-text)] placeholder:text-[var(--ms-faint)] outline-none focus:border-[var(--ms-accent)]"
                  />
                  <input
                    v-model="proxyPassword"
                    type="password"
                    placeholder="代理密码（可选）"
                    class="w-36 h-8 px-3 rounded-[9px] bg-[var(--ms-surface)] border border-[var(--ms-hairline)] text-[12px] text-[var(--ms-text)] placeholder:text-[var(--ms-faint)] outline-none focus:border-[var(--ms-accent)]"
                  />
                </div>
              </div>

              <!-- OpenAPI -->
              <div class="px-5 py-3.5 flex flex-wrap items-center justify-between gap-3">
                <div class="flex items-center gap-3">
                  <span class="text-[13.5px] font-medium text-[var(--ms-text)]">OpenAPI</span>
                  <button
                    type="button"
                    role="switch"
                    :aria-checked="openApiEnable"
                    :data-checked="String(openApiEnable)"
                    class="ms-switch"
                    @click="openApiEnable = !openApiEnable"
                  >
                    <span class="ms-switch-knob" />
                  </button>
                  <span
                    v-if="appStore.openApiStatus.running"
                    class="text-[11.5px] font-mono text-emerald-600 dark:text-emerald-400 tnum"
                  >
                    {{ appStore.openApiStatus.address }}
                  </span>
                </div>

                <div class="flex items-center gap-2.5">
                  <input
                    v-model.number="openApiPort"
                    type="number"
                    class="w-24 h-8.5 px-3 rounded-[9px] bg-[var(--ms-surface)] border border-[var(--ms-hairline)] text-[12.5px] tnum text-[var(--ms-text)] outline-none focus:border-[var(--ms-accent)]"
                  />
                  <button
                    type="button"
                    class="flex items-center gap-1.5 text-[12.5px] text-[var(--ms-text)] cursor-pointer"
                    @click="openApiBindLan = !openApiBindLan"
                  >
                    <span>局域网</span>
                    <span class="ms-switch scale-90" :data-checked="String(openApiBindLan)">
                      <span class="ms-switch-knob" />
                    </span>
                  </button>
                  <button
                    type="button"
                    class="ms-pill-secondary h-8.5 px-3.5 text-[12.5px]"
                    @click="applyOpenApiSettings"
                  >
                    应用
                  </button>
                </div>
              </div>
            </section>
          </div>
        </template>
        <section v-else-if="appStore.settingsTab === 'about'" aria-label="关于" class="ms-card rounded-[14px] divide-y divide-[var(--ms-hairline)]">
          <div class="flex flex-wrap items-center justify-between gap-3 px-5 py-4">
            <div>
              <div class="text-[14px] font-semibold text-[var(--ms-text)]">Enjo Music <span class="ml-1 text-[12px] font-normal text-[var(--ms-muted)]">当前版本 v{{ appStore.appInfo?.version || '—' }}</span></div>
              <p v-if="updates.message" role="status" class="mt-1 text-[12px] text-[var(--ms-muted)]">{{ updates.message }}</p>
            </div>
            <div class="flex flex-wrap gap-2">
              <button v-if="updates.available" class="ms-pill-primary h-8 px-4 text-[12px]" :disabled="updates.busy" @click="installRelease()">{{ updates.available.installable ? '立即更新' : '前往发布页' }}</button>
              <button class="ms-pill-secondary h-8 px-4 text-[12px]" :disabled="updates.busy" @click="downloadLatest()">{{ updates.busy ? '更新处理中...' : '下载最新版' }}</button>
              <button class="ms-pill-secondary h-8 px-4 text-[12px]" :disabled="updates.busy" @click="checkUpdates()">检查更新</button>
            </div>
          </div>
          <div class="flex flex-wrap items-center justify-between gap-3 px-5 py-4">
            <div class="flex items-center gap-2 text-[13.5px] font-medium text-[var(--ms-text)]">更新方式<HelpTip text="自动更新会在启动时下载、校验并打开安装程序。提示更新只通知，不更新仍可手动检查。" /></div>
            <div role="group" aria-label="更新方式" class="grid grid-cols-3 rounded-full p-1 bg-[var(--ms-press)] w-full sm:w-[324px]">
              <button v-for="mode in modes" :key="mode.id" type="button" :aria-pressed="updateMode === mode.id"
                class="rounded-full h-8 text-[12.5px] font-medium cursor-pointer transition-colors"
                :class="updateMode === mode.id ? 'bg-[var(--ms-accent)] text-white shadow-sm' : 'text-[var(--ms-muted)] hover:text-[var(--ms-text)]'"
                @click="setUpdateMode(mode.id)">{{ mode.label }}</button>
            </div>
          </div>
          <div class="flex flex-wrap items-center justify-between gap-3 px-5 py-4">
            <div class="min-w-0">
              <div class="text-[13.5px] font-medium text-[var(--ms-text)]">Enjo Music 开源项目</div>
              <p class="mt-1 text-[12px] leading-relaxed text-[var(--ms-muted)]">一个轻量的桌面音乐播放器项目，支持多平台曲库搜索、歌单管理、歌词和本地音乐播放。</p>
              <p class="mt-1 text-[11.5px] text-[var(--ms-faint)]">GitHub · codecodegogogo/Enjo-Music</p>
            </div>
            <button type="button" class="ms-pill-secondary h-8 px-4 text-[12px] shrink-0" @click="openProjectPage()">打开 GitHub</button>
          </div>
        </section>
      </div>
    </div>
  </div>
</template>

<style scoped>
.settings-tabs {
  touch-action: pan-y;
  cursor: grab;
}
.settings-tabs.is-dragging,
.settings-tabs.is-dragging button {
  cursor: grabbing;
}
.tab-marker {
  transition: transform 300ms cubic-bezier(.2,.8,.2,1), width 250ms ease, translate 150ms ease-out;
}
.settings-content {
  transition: transform 160ms ease-out;
}
@media (prefers-reduced-motion: reduce) {
  .tab-marker, .settings-content { transition: none; }
}
:global(html.reduce-effects .tab-marker),
:global(html.reduce-effects .settings-content) { transition: none; }
.no-scrollbar::-webkit-scrollbar {
  display: none;
}
.no-scrollbar {
  -ms-overflow-style: none;
  scrollbar-width: none;
}
</style>
