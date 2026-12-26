import { reactive } from 'vue'
import { isTauriRuntime } from '@/services/tauri'
import {
  appStore,
  setDesktopLyricLock,
  toggleDesktopLyric,
  toggleLoveMusic,
  updateSetting,
} from './store'
import { player, playerState } from './player'

export type ShortcutActionId =
  | 'playPause'
  | 'skipNext'
  | 'skipPrevious'
  | 'volumeUp'
  | 'volumeDown'
  | 'toggleDesktopLyric'
  | 'toggleDesktopLyricLock'
  | 'toggleLove'

export interface ShortcutBinding {
  local: string
  global: string
}

export type ShortcutBindingsMap = Record<ShortcutActionId, ShortcutBinding>

export const SHORTCUT_ACTION_META: Array<{ id: ShortcutActionId; label: string }> = [
  { id: 'playPause', label: '播放 / 暂停' },
  { id: 'skipNext', label: '下一首' },
  { id: 'skipPrevious', label: '上一首' },
  { id: 'volumeUp', label: '增大音量' },
  { id: 'volumeDown', label: '减小音量' },
  { id: 'toggleDesktopLyric', label: '显示 / 隐藏桌面歌词' },
  { id: 'toggleDesktopLyricLock', label: '锁定 / 解锁桌面歌词' },
  { id: 'toggleLove', label: '收藏 / 取消收藏当前歌曲' },
]

export const DEFAULT_SHORTCUT_BINDINGS: ShortcutBindingsMap = {
  playPause: { local: 'Space', global: 'Alt+P' },
  skipNext: { local: 'Ctrl+ArrowRight', global: 'Alt+ArrowRight' },
  skipPrevious: { local: 'Ctrl+ArrowLeft', global: 'Alt+ArrowLeft' },
  volumeUp: { local: 'Ctrl+ArrowUp', global: 'Alt+ArrowUp' },
  volumeDown: { local: 'Ctrl+ArrowDown', global: 'Alt+ArrowDown' },
  toggleDesktopLyric: { local: 'Ctrl+L', global: 'Alt+L' },
  toggleDesktopLyricLock: { local: 'Ctrl+Shift+L', global: 'Alt+Shift+L' },
  toggleLove: { local: 'Ctrl+D', global: '' },
}

export const shortcutStatus = reactive<{
  recording: boolean
  globalErrors: Partial<Record<ShortcutActionId, string>>
}>({
  recording: false,
  globalErrors: {},
})

export function getShortcutBindings(): ShortcutBindingsMap {
  const raw = appStore.settings['shortcut.bindings']
  const out = {} as ShortcutBindingsMap
  for (const meta of SHORTCUT_ACTION_META) {
    const entry = raw && typeof raw === 'object' ? (raw as Record<string, any>)[meta.id] : null
    out[meta.id] = {
      local:
        typeof entry?.local === 'string'
          ? entry.local
          : DEFAULT_SHORTCUT_BINDINGS[meta.id].local,
      global:
        typeof entry?.global === 'string'
          ? entry.global
          : DEFAULT_SHORTCUT_BINDINGS[meta.id].global,
    }
  }
  return out
}

export function runShortcutAction(action: ShortcutActionId) {
  switch (action) {
    case 'playPause':
      player.togglePlay()
      break
    case 'skipNext':
      void player.next()
      break
    case 'skipPrevious':
      void player.prev()
      break
    case 'volumeUp': {
      const nextVol = Math.min(1, Number((playerState.volume + 0.05).toFixed(2)))
      player.setVolume(nextVol)
      void updateSetting({ 'player.volume': nextVol, 'player.isMute': playerState.isMute })
      break
    }
    case 'volumeDown': {
      const nextVol = Math.max(0, Number((playerState.volume - 0.05).toFixed(2)))
      player.setVolume(nextVol)
      void updateSetting({ 'player.volume': nextVol, 'player.isMute': playerState.isMute })
      break
    }
    case 'toggleDesktopLyric':
      void toggleDesktopLyric()
      break
    case 'toggleDesktopLyricLock':
      void setDesktopLyricLock(!appStore.desktopLyricLocked)
      break
    case 'toggleLove':
      if (playerState.currentMusic) {
        void toggleLoveMusic(playerState.currentMusic)
      }
      break
  }
}

const KEY_NORMALIZE_MAP: Record<string, string> = {
  ' ': 'Space',
  Spacebar: 'Space',
  ArrowUp: 'ArrowUp',
  ArrowDown: 'ArrowDown',
  ArrowLeft: 'ArrowLeft',
  ArrowRight: 'ArrowRight',
  Up: 'ArrowUp',
  Down: 'ArrowDown',
  Left: 'ArrowLeft',
  Right: 'ArrowRight',
  Escape: 'Escape',
  Enter: 'Enter',
  Backspace: 'Backspace',
  Delete: 'Delete',
  Tab: 'Tab',
  '+': 'Plus',
  '-': 'Minus',
  '=': 'Equal',
  '[': 'BracketLeft',
  ']': 'BracketRight',
  ';': 'Semicolon',
  "'": 'Quote',
  ',': 'Comma',
  '.': 'Period',
  '/': 'Slash',
  '\\': 'Backslash',
  '`': 'Backquote',
}

export function normalizeShortcutString(shortcut: string): string {
  const trimmed = (shortcut || '').trim()
  if (!trimmed) return ''

  // Handle trailing literal "+" safely (e.g. "Ctrl++" -> modifiers ["Ctrl"], main "+")
  let working = trimmed
  let trailingPlus = false
  if (working === '+') {
    return 'Plus'
  }
  if (working.endsWith('++')) {
    working = working.slice(0, -1)
    trailingPlus = true
  }

  const rawTokens = working.split('+').filter(Boolean)
  if (trailingPlus) rawTokens.push('Plus')
  if (rawTokens.length === 0) return ''

  let hasCtrl = false
  let hasAlt = false
  let hasShift = false
  let mainKey = ''

  for (const raw of rawTokens) {
    const tok = raw.trim()
    if (!tok) continue
    const lower = tok.toLowerCase()
    if (
      lower === 'ctrl' ||
      lower === 'control' ||
      lower === 'commandorcontrol' ||
      lower === 'cmdorctrl' ||
      lower === 'meta' ||
      lower === 'command' ||
      lower === 'cmd'
    ) {
      hasCtrl = true
      continue
    }
    if (lower === 'alt' || lower === 'option') {
      hasAlt = true
      continue
    }
    if (lower === 'shift') {
      hasShift = true
      continue
    }

    if (KEY_NORMALIZE_MAP[tok]) {
      mainKey = KEY_NORMALIZE_MAP[tok]
    } else if (lower === 'space' || lower === 'spacebar') {
      mainKey = 'Space'
    } else if (lower === 'up' || lower === 'arrowup') {
      mainKey = 'ArrowUp'
    } else if (lower === 'down' || lower === 'arrowdown') {
      mainKey = 'ArrowDown'
    } else if (lower === 'left' || lower === 'arrowleft') {
      mainKey = 'ArrowLeft'
    } else if (lower === 'right' || lower === 'arrowright') {
      mainKey = 'ArrowRight'
    } else if (lower === 'plus' || lower === 'numpadadd') {
      mainKey = 'Plus'
    } else if (lower === 'minus' || lower === 'numpadsubtract') {
      mainKey = 'Minus'
    } else if (lower === 'equal') {
      mainKey = 'Equal'
    } else if (/^f([1-9]|1[0-2])$/i.test(tok)) {
      mainKey = tok.toUpperCase()
    } else if (tok.length === 1) {
      mainKey = tok.toUpperCase()
    } else {
      mainKey = tok
    }
  }

  if (!mainKey) return ''
  const parts: string[] = []
  if (hasCtrl) parts.push('Ctrl')
  if (hasAlt) parts.push('Alt')
  if (hasShift) parts.push('Shift')
  parts.push(mainKey)
  return parts.join('+')
}

const CODE_PUNCTUATION_MAP: Record<string, string> = {
  BracketLeft: 'BracketLeft',
  BracketRight: 'BracketRight',
  Semicolon: 'Semicolon',
  Quote: 'Quote',
  Comma: 'Comma',
  Period: 'Period',
  Slash: 'Slash',
  Backslash: 'Backslash',
  Backquote: 'Backquote',
}

export function eventToShortcutString(e: KeyboardEvent): string | null {
  const rawKey = e.key
  if (
    rawKey === 'Control' ||
    rawKey === 'Shift' ||
    rawKey === 'Alt' ||
    rawKey === 'Meta'
  ) {
    return null
  }
  const parts: string[] = []
  if (e.ctrlKey || e.metaKey) parts.push('Ctrl')
  if (e.altKey) parts.push('Alt')
  if (e.shiftKey) parts.push('Shift')

  let mainKey = KEY_NORMALIZE_MAP[rawKey]
  if (e.code === 'NumpadAdd') {
    mainKey = 'Plus'
  } else if (e.code === 'Equal') {
    mainKey = 'Equal'
  } else if (e.code === 'Minus' || e.code === 'NumpadSubtract') {
    mainKey = 'Minus'
  } else if (CODE_PUNCTUATION_MAP[e.code]) {
    mainKey = CODE_PUNCTUATION_MAP[e.code]
  } else if (!mainKey) {
    if (e.code === 'Space') {
      mainKey = 'Space'
    } else if (/^Key[A-Z]$/.test(e.code)) {
      mainKey = e.code.slice(3)
    } else if (/^Digit[0-9]$/.test(e.code)) {
      mainKey = e.code.slice(5)
    } else if (/^F([1-9]|1[0-2])$/.test(rawKey)) {
      mainKey = rawKey
    } else if (rawKey.length === 1) {
      mainKey = rawKey.toUpperCase()
    } else {
      mainKey = rawKey
    }
  }
  parts.push(mainKey)
  return normalizeShortcutString(parts.join('+')) || null
}

export function formatShortcutDisplay(shortcut: string): string {
  const normalized = normalizeShortcutString(shortcut)
  if (!normalized) return '未设置'
  return normalized
    .split('+')
    .map((tok) => {
      switch (tok) {
        case 'ArrowUp':
          return '↑'
        case 'ArrowDown':
          return '↓'
        case 'ArrowLeft':
          return '←'
        case 'ArrowRight':
          return '→'
        case 'Plus':
          return '+'
        case 'Minus':
          return '-'
        case 'Equal':
          return '='
        case 'BracketLeft':
          return '['
        case 'BracketRight':
          return ']'
        case 'Semicolon':
          return ';'
        case 'Quote':
          return "'"
        case 'Comma':
          return ','
        case 'Period':
          return '.'
        case 'Slash':
          return '/'
        case 'Backslash':
          return '\\'
        case 'Backquote':
          return '`'
        default:
          return tok
      }
    })
    .join(' + ')
}

function toTauriAccelerator(shortcut: string): string | null {
  const normalized = normalizeShortcutString(shortcut)
  if (!normalized) return null
  const tokens = normalized.split('+').filter(Boolean)
  if (tokens.length === 0) return null
  const mapped = tokens.map((tok) => {
    switch (tok) {
      case 'Ctrl':
        return 'CommandOrControl'
      case 'ArrowUp':
        return 'Up'
      case 'ArrowDown':
        return 'Down'
      case 'ArrowLeft':
        return 'Left'
      case 'ArrowRight':
        return 'Right'
      case 'Plus':
        return 'NumpadAdd'
      default:
        return tok
    }
  })
  return mapped.join('+')
}

export function handleLocalKeydown(e: KeyboardEvent) {
  if (shortcutStatus.recording) return

  const target = e.target as HTMLElement | null
  const isEditable =
    target &&
    (target.tagName === 'INPUT' ||
      target.tagName === 'TEXTAREA' ||
      target.tagName === 'SELECT' ||
      target.isContentEditable)

  if (e.key === 'Escape') {
    if (appStore.showPlayDetail) appStore.showPlayDetail = false
    if (appStore.showQueueDrawer) appStore.showQueueDrawer = false
    if (appStore.addToListTarget) appStore.addToListTarget = null
    return
  }

  if (isEditable) return
  if (appStore.settings['shortcut.enableLocal'] === false) return

  const pressed = eventToShortcutString(e)
  if (!pressed) return

  const bindings = getShortcutBindings()
  for (const meta of SHORTCUT_ACTION_META) {
    const localKey = normalizeShortcutString(bindings[meta.id]?.local || '')
    if (localKey && localKey.toLowerCase() === pressed.toLowerCase()) {
      e.preventDefault()
      runShortcutAction(meta.id)
      return
    }
  }
}

let registeredAccelerators: string[] = []
let syncingGlobal = false
let pendingResync = false

export async function syncGlobalShortcuts(): Promise<void> {
  if (!isTauriRuntime()) return
  if (syncingGlobal) {
    pendingResync = true
    return
  }
  syncingGlobal = true
  try {
    const gs = await import('@tauri-apps/plugin-global-shortcut')
    // Clear previously registered global shortcuts
    if (registeredAccelerators.length > 0) {
      for (const acc of registeredAccelerators) {
        try {
          await gs.unregister(acc)
        } catch {
          // ignore
        }
      }
      registeredAccelerators = []
    }
    try {
      await gs.unregisterAll()
    } catch {
      // ignore
    }

    // Clear previous errors
    for (const key of Object.keys(shortcutStatus.globalErrors) as ShortcutActionId[]) {
      delete shortcutStatus.globalErrors[key]
    }

    const enabled = Boolean(appStore.settings['shortcut.enableGlobal'])
    if (!enabled) return

    const bindings = getShortcutBindings()
    for (const meta of SHORTCUT_ACTION_META) {
      const raw = bindings[meta.id]?.global
      const acc = raw ? toTauriAccelerator(raw) : null
      if (!acc) continue
      try {
        await gs.register(acc, (event) => {
          if (event.state === 'Pressed') {
            runShortcutAction(meta.id)
          }
        })
        registeredAccelerators.push(acc)
      } catch (err) {
        const msg =
          typeof err === 'string' && err.trim()
            ? err.trim()
            : err instanceof Error && err.message
              ? err.message
              : '已被其他应用占用'
        shortcutStatus.globalErrors[meta.id] = msg
      }
    }
  } catch (err) {
    console.warn('[shortcuts] global-shortcut plugin unavailable:', err)
  } finally {
    syncingGlobal = false
    if (pendingResync) {
      pendingResync = false
      void syncGlobalShortcuts()
    }
  }
}

export async function unregisterAllGlobalShortcuts(): Promise<void> {
  if (!isTauriRuntime()) return
  try {
    const gs = await import('@tauri-apps/plugin-global-shortcut')
    await gs.unregisterAll()
    registeredAccelerators = []
  } catch {
    // ignore
  }
}
