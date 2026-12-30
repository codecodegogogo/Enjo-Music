<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import { ask } from '@tauri-apps/plugin-dialog'
import {
  Play,
  Pause,
  Heart,
  SquarePlus,
  FolderInput,
  Download,
  Copy,
  Trash2,
  FolderOpen,
  ChevronRight,
  Disc3,
  ListMusic,
  Plus,
  ThumbsDown,
} from 'lucide-vue-next'
import { player, playerState } from '@/core/player'
import {
  addMusicsToList,
  appStore,
  deleteLocalMusicTrack,
  enqueueDownload,
  getPlaylistDisplayName,
  moveMusicBetweenLists,
  pushToast,
  toggleLoveMusic,
  changeExplorationFeedback,
} from '@/core/store'
import { isTauriRuntime, tauriApi } from '@/services/tauri'
import type { MusicInfo } from '@/types/lx'
import { isExplorationBlocked } from '@/core/explorationFeedback'

type SubmenuKind = 'add' | 'move' | 'delete' | null

const props = withDefaults(
  defineProps<{
    visible: boolean
    x: number
    y: number
    track: MusicInfo | null
    tracks: MusicInfo[]
    showRemove?: boolean
    sourceListId?: string
  }>(),
  {
    showRemove: false,
    sourceListId: '',
  },
)

const emit = defineEmits<{
  (e: 'close'): void
  (e: 'remove', track: MusicInfo): void
}>()

const menuRef = ref<HTMLElement | null>(null)
const submenuRef = ref<HTMLElement | null>(null)
const menuPos = ref({ x: 0, y: 0 })
const activeSubmenu = ref<SubmenuKind>(null)
const submenuPos = ref({ x: 0, y: 0 })
let submenuCloseTimer: number | null = null

const isCurrent = computed(() => Boolean(props.track && playerState.currentMusic?.id === props.track.id))
const isCurrentPlaying = computed(() => isCurrent.value && playerState.status === 'playing')
const isLoved = computed(() => Boolean(props.track && appStore.loveIds.has(props.track.id)))
const isBlocked = computed(() => Boolean(props.track && isExplorationBlocked(props.track)))
function handleExplorationFeedback() {
  const track = props.track
  if (!track) return
  const blocked = !isBlocked.value
  closeMenu()
  void changeExplorationFeedback(track, blocked)
}

const localFilePath = computed(() => {
  const t = props.track
  if (!t) return ''
  if (t.source === 'local' && t.meta?.filePath) {
    return String(t.meta.filePath)
  }
  const completed = appStore.downloads.find(
    (d) => d.isComplate && d.musicInfo.id === t.id && d.filePath,
  )
  return completed?.filePath || ''
})

const playlistChoices = computed(() => {
  const items: Array<{ id: string; name: string; count: number; kind: 'love' | 'default' | 'user' }> = [
    {
      id: 'love',
      name: '我的收藏',
      count: appStore.listCounts['love'] || 0,
      kind: 'love',
    },
    {
      id: 'default',
      name: '试听列表',
      count: appStore.listCounts['default'] || 0,
      kind: 'default',
    },
    ...appStore.userLists.map((l) => ({
      id: l.id,
      name: l.name,
      count: appStore.listCounts[l.id] || 0,
      kind: 'user' as const,
    })),
  ]
  return items
})

const moveTargets = computed(() =>
  playlistChoices.value.filter((item) => item.id !== props.sourceListId),
)

const canMove = computed(() => Boolean(props.sourceListId && moveTargets.value.length > 0))
const hasDeleteSubmenu = computed(() => Boolean(props.showRemove && localFilePath.value))
const hasBottomGroup = computed(() => Boolean(props.showRemove || localFilePath.value))

function clearSubmenuTimer() {
  if (submenuCloseTimer !== null) {
    window.clearTimeout(submenuCloseTimer)
    submenuCloseTimer = null
  }
}

function scheduleCloseSubmenu() {
  clearSubmenuTimer()
  submenuCloseTimer = window.setTimeout(() => {
    activeSubmenu.value = null
  }, 150)
}

function closeMenu() {
  clearSubmenuTimer()
  activeSubmenu.value = null
  emit('close')
}

async function positionMainMenu() {
  const estWidth = 212
  const estHeight = 320
  const pad = 8
  menuPos.value = {
    x: Math.max(pad, Math.min(props.x, window.innerWidth - estWidth - pad)),
    y: Math.max(pad, Math.min(props.y, window.innerHeight - estHeight - pad)),
  }
  await nextTick()
  const el = menuRef.value
  if (!el) return
  const rect = el.getBoundingClientRect()
  menuPos.value = {
    x: Math.max(pad, Math.min(props.x, window.innerWidth - rect.width - pad)),
    y: Math.max(pad, Math.min(props.y, window.innerHeight - rect.height - pad)),
  }
}

async function openSubmenu(kind: SubmenuKind, ev: MouseEvent) {
  clearSubmenuTimer()
  if (!kind) {
    activeSubmenu.value = null
    return
  }
  const triggerEl = ev.currentTarget as HTMLElement | null
  const mainRect = menuRef.value?.getBoundingClientRect()
  const triggerRect = triggerEl?.getBoundingClientRect()
  activeSubmenu.value = kind

  const estSubWidth = kind === 'delete' ? 186 : 204
  const estSubHeight = kind === 'delete' ? 88 : Math.min(280, (playlistChoices.value.length + 1) * 36 + 20)
  const pad = 8

  if (mainRect && triggerRect) {
    const canFitRight = mainRect.right + estSubWidth + pad <= window.innerWidth
    const x = canFitRight
      ? mainRect.right - 2
      : Math.max(pad, mainRect.left - estSubWidth + 2)
    const y = Math.max(pad, Math.min(triggerRect.top - 6, window.innerHeight - estSubHeight - pad))
    submenuPos.value = { x, y }
  }

  await nextTick()
  const subEl = submenuRef.value
  if (!subEl || !mainRect || !triggerRect) return
  const subRect = subEl.getBoundingClientRect()
  const canFitRight = mainRect.right + subRect.width + pad <= window.innerWidth
  submenuPos.value = {
    x: canFitRight ? mainRect.right - 2 : Math.max(pad, mainRect.left - subRect.width + 2),
    y: Math.max(pad, Math.min(triggerRect.top - 6, window.innerHeight - subRect.height - pad)),
  }
}

function handlePlayAction() {
  const t = props.track
  if (!t) return
  closeMenu()
  if (isCurrent.value) {
    player.togglePlay()
    return
  }
  const mode = appStore.settings['player.clickMusicList'] === 'normal' ? 'append' : 'replace'
  void player.playTrack(t, props.tracks, mode, props.sourceListId)
}

function handlePlayNext() {
  const t = props.track
  if (!t) return
  closeMenu()
  player.playNext(t)
}

function handleToggleLove() {
  const t = props.track
  if (!t) return
  closeMenu()
  void toggleLoveMusic(t)
}

async function handleAddToPlaylist(listId: string) {
  const t = props.track
  if (!t) return
  closeMenu()
  await addMusicsToList(listId, [t], true)
  pushToast('success', `已添加到「${getPlaylistDisplayName(listId)}」`)
}

function handleOpenCreatePlaylistModal() {
  const t = props.track
  if (!t) return
  closeMenu()
  appStore.addToListTarget = [t]
}

async function handleMoveToPlaylist(targetListId: string) {
  const t = props.track
  if (!t || !props.sourceListId) return
  closeMenu()
  await moveMusicBetweenLists(props.sourceListId, targetListId, t)
}

function handleDownload() {
  const t = props.track
  if (!t) return
  closeMenu()
  void enqueueDownload(t)
}

async function handleCopyInfo() {
  const t = props.track
  if (!t) return
  closeMenu()
  const text = t.singer ? `${t.name} - ${t.singer}` : t.name
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text)
    } else {
      const ta = document.createElement('textarea')
      ta.value = text
      ta.style.position = 'fixed'
      ta.style.opacity = '0'
      document.body.appendChild(ta)
      ta.select()
      document.execCommand('copy')
      document.body.removeChild(ta)
    }
    pushToast('success', `已复制：${text}`)
  } catch {
    pushToast('error', '复制歌曲信息失败')
  }
}

function handleRemoveFromList() {
  const t = props.track
  if (!t) return
  closeMenu()
  emit('remove', t)
}

async function handleDeleteLocalFile() {
  const t = props.track
  const filePath = localFilePath.value
  if (!t || !filePath) return
  closeMenu()

  if (!isTauriRuntime()) {
    pushToast('info', '请在桌面客户端中删除本地文件')
    return
  }

  let confirmed = false
  try {
    confirmed = await ask(
      `确定永久删除本地音频文件吗？此操作无法撤销。\n\n${filePath}`,
      {
        title: '删除本地文件',
        kind: 'warning',
        okLabel: '永久删除',
        cancelLabel: '取消',
      },
    )
  } catch {
    confirmed = window.confirm(`确定永久删除本地音频文件吗？\n\n${filePath}`)
  }

  if (!confirmed) return

  try {
    await deleteLocalMusicTrack(t, filePath)
  } catch (err) {
    pushToast('error', err instanceof Error ? err.message : String(err))
  }
}

async function handleRevealLocalFile() {
  const filePath = localFilePath.value
  if (!filePath) return
  closeMenu()

  if (!isTauriRuntime()) {
    pushToast('info', '请在桌面客户端中浏览本地文件')
    return
  }

  try {
    await tauriApi.revealFileInFolder(filePath)
  } catch (err) {
    pushToast('error', err instanceof Error ? err.message : String(err))
  }
}

function onGlobalPointerDown(e: MouseEvent) {
  if (!props.visible) return
  const target = e.target as Node | null
  if (target && (menuRef.value?.contains(target) || submenuRef.value?.contains(target))) {
    return
  }
  closeMenu()
}

function onGlobalKeyDown(e: KeyboardEvent) {
  if (props.visible && e.key === 'Escape') {
    e.preventDefault()
    closeMenu()
  }
}

function onGlobalScroll(e: Event) {
  if (!props.visible) return
  const target = e.target as Node | null
  if (target && (menuRef.value?.contains(target) || submenuRef.value?.contains(target))) {
    return
  }
  closeMenu()
}

watch(
  () => [props.visible, props.x, props.y, props.track?.id] as const,
  ([vis]) => {
    clearSubmenuTimer()
    activeSubmenu.value = null
    if (vis) {
      void positionMainMenu()
    }
  },
)

onMounted(() => {
  window.addEventListener('mousedown', onGlobalPointerDown, true)
  window.addEventListener('keydown', onGlobalKeyDown, true)
  window.addEventListener('scroll', onGlobalScroll, true)
  window.addEventListener('resize', closeMenu)
  window.addEventListener('blur', closeMenu)
})

onUnmounted(() => {
  clearSubmenuTimer()
  window.removeEventListener('mousedown', onGlobalPointerDown, true)
  window.removeEventListener('keydown', onGlobalKeyDown, true)
  window.removeEventListener('scroll', onGlobalScroll, true)
  window.removeEventListener('resize', closeMenu)
  window.removeEventListener('blur', closeMenu)
})
</script>

<template>
  <Teleport to="body">
    <div
      v-if="visible && track"
      ref="menuRef"
      class="fixed z-[90] w-[212px] py-1.5 rounded-[12px] ms-popover-panel select-none text-[13px] text-[var(--ms-text)]"
      :style="{ left: `${menuPos.x}px`, top: `${menuPos.y}px` }"
      @contextmenu.prevent
    >
      <!-- Group 1: Playback -->
      <button
        class="w-full h-[34px] px-3 flex items-center gap-3 hover:bg-[var(--ms-hover)] transition-colors text-left"
        @mouseenter="scheduleCloseSubmenu"
        @click="handlePlayAction"
      >
        <Pause v-if="isCurrentPlaying" class="w-4 h-4 shrink-0 text-[var(--ms-muted)]" />
        <Play v-else class="w-4 h-4 shrink-0 text-[var(--ms-muted)]" />
        <span class="flex-1 truncate">{{ isCurrentPlaying ? '暂停' : '播放' }}</span>
      </button>

      <button
        class="w-full h-[34px] px-3 flex items-center gap-3 hover:bg-[var(--ms-hover)] transition-colors text-left"
        @mouseenter="scheduleCloseSubmenu"
        @click="handlePlayNext"
      >
        <!-- Crisp Play-Next Icon matching reference menu -->
        <svg
          class="w-4 h-4 shrink-0 text-[var(--ms-muted)]"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="1.8"
          stroke-linecap="round"
          stroke-linejoin="round"
        >
          <polygon points="5 4 14 11 5 18 5 4" />
          <path d="M17 6v10" />
          <path d="M14 14l3 3 3-3" />
        </svg>
        <span class="flex-1 truncate">下一首播放</span>
      </button>

      <div class="my-1.5 mx-2.5 h-px bg-[var(--ms-hairline)]" />

      <!-- Group 2: Collection & Actions -->
      <button class="w-full h-[34px] px-3 flex items-center gap-3 hover:bg-[var(--ms-hover)] transition-colors text-left"
        @mouseenter="scheduleCloseSubmenu" @click="handleExplorationFeedback">
        <ThumbsDown class="w-4 h-4 shrink-0 text-[var(--ms-muted)]" />
        <span class="flex-1 truncate">{{ isBlocked ? '解除歌曲屏蔽' : '不再推荐这首歌' }}</span>
      </button>
      <button
        class="w-full h-[34px] px-3 flex items-center gap-3 hover:bg-[var(--ms-hover)] transition-colors text-left"
        @mouseenter="scheduleCloseSubmenu"
        @click="handleToggleLove"
      >
        <Heart
          class="w-4 h-4 shrink-0"
          :class="isLoved ? 'fill-current' : 'text-[var(--ms-muted)]'"
          :style="isLoved ? { color: 'var(--ms-accent)' } : undefined"
        />
        <span class="flex-1 truncate">{{ isLoved ? '取消喜欢' : '我喜欢' }}</span>
      </button>

      <button
        class="w-full h-[34px] px-3 flex items-center gap-3 transition-colors text-left"
        :class="activeSubmenu === 'add' ? 'bg-[var(--ms-hover)]' : 'hover:bg-[var(--ms-hover)]'"
        @mouseenter="openSubmenu('add', $event)"
        @click="openSubmenu('add', $event)"
      >
        <SquarePlus class="w-4 h-4 shrink-0 text-[var(--ms-muted)]" />
        <span class="flex-1 truncate">添加到</span>
        <ChevronRight class="w-3.5 h-3.5 shrink-0 text-[var(--ms-faint)]" />
      </button>

      <button
        v-if="canMove"
        class="w-full h-[34px] px-3 flex items-center gap-3 transition-colors text-left"
        :class="activeSubmenu === 'move' ? 'bg-[var(--ms-hover)]' : 'hover:bg-[var(--ms-hover)]'"
        @mouseenter="openSubmenu('move', $event)"
        @click="openSubmenu('move', $event)"
      >
        <FolderInput class="w-4 h-4 shrink-0 text-[var(--ms-muted)]" />
        <span class="flex-1 truncate">移动到</span>
        <ChevronRight class="w-3.5 h-3.5 shrink-0 text-[var(--ms-faint)]" />
      </button>

      <button
        v-if="track.source !== 'local'"
        class="w-full h-[34px] px-3 flex items-center gap-3 hover:bg-[var(--ms-hover)] transition-colors text-left"
        @mouseenter="scheduleCloseSubmenu"
        @click="handleDownload"
      >
        <Download class="w-4 h-4 shrink-0 text-[var(--ms-muted)]" />
        <span class="flex-1 truncate">下载歌曲</span>
      </button>

      <button
        class="w-full h-[34px] px-3 flex items-center gap-3 hover:bg-[var(--ms-hover)] transition-colors text-left"
        @mouseenter="scheduleCloseSubmenu"
        @click="handleCopyInfo"
      >
        <Copy class="w-4 h-4 shrink-0 text-[var(--ms-muted)]" />
        <span class="flex-1 truncate">复制歌曲信息</span>
      </button>

      <!-- Group 3: Delete & Local File -->
      <template v-if="hasBottomGroup">
        <div class="my-1.5 mx-2.5 h-px bg-[var(--ms-hairline)]" />

        <!-- Both list-remove and local-file-delete available -> Submenu -->
        <button
          v-if="hasDeleteSubmenu"
          class="w-full h-[34px] px-3 flex items-center gap-3 transition-colors text-left"
          :class="activeSubmenu === 'delete' ? 'bg-[var(--ms-hover)]' : 'hover:bg-[var(--ms-hover)]'"
          @mouseenter="openSubmenu('delete', $event)"
          @click="openSubmenu('delete', $event)"
        >
          <Trash2 class="w-4 h-4 shrink-0 text-[var(--ms-muted)]" />
          <span class="flex-1 truncate">删除</span>
          <ChevronRight class="w-3.5 h-3.5 shrink-0 text-[var(--ms-faint)]" />
        </button>

        <!-- List remove only -->
        <button
          v-else-if="showRemove"
          class="w-full h-[34px] px-3 flex items-center gap-3 hover:bg-[var(--ms-hover)] hover:text-[var(--ms-accent)] transition-colors text-left"
          @mouseenter="scheduleCloseSubmenu"
          @click="handleRemoveFromList"
        >
          <Trash2 class="w-4 h-4 shrink-0 text-[var(--ms-muted)]" />
          <span class="flex-1 truncate">从列表移除</span>
        </button>

        <!-- Local file delete only (e.g. LocalMusicView) -->
        <button
          v-else-if="localFilePath"
          class="w-full h-[34px] px-3 flex items-center gap-3 hover:bg-[var(--ms-hover)] hover:text-red-500 transition-colors text-left"
          @mouseenter="scheduleCloseSubmenu"
          @click="handleDeleteLocalFile"
        >
          <Trash2 class="w-4 h-4 shrink-0 text-[var(--ms-muted)]" />
          <span class="flex-1 truncate">删除本地文件</span>
        </button>

        <button
          v-if="localFilePath"
          class="w-full h-[34px] px-3 flex items-center gap-3 hover:bg-[var(--ms-hover)] transition-colors text-left"
          @mouseenter="scheduleCloseSubmenu"
          @click="handleRevealLocalFile"
        >
          <FolderOpen class="w-4 h-4 shrink-0 text-[var(--ms-muted)]" />
          <span class="flex-1 truncate">浏览本地文件</span>
        </button>
      </template>
    </div>

    <!-- Floating Submenu: Add to / Move to / Delete -->
    <div
      v-if="visible && track && activeSubmenu"
      ref="submenuRef"
      class="fixed z-[95] min-w-[188px] max-w-[240px] max-h-[280px] overflow-y-auto py-1.5 rounded-[12px] ms-popover-panel select-none text-[13px] text-[var(--ms-text)]"
      :style="{ left: `${submenuPos.x}px`, top: `${submenuPos.y}px` }"
      @mouseenter="clearSubmenuTimer"
      @mouseleave="scheduleCloseSubmenu"
      @contextmenu.prevent
    >
      <!-- Add To Playlist Submenu -->
      <template v-if="activeSubmenu === 'add'">
        <button
          v-for="item in playlistChoices"
          :key="item.id"
          class="w-full h-[34px] px-3 flex items-center gap-2.5 hover:bg-[var(--ms-hover)] transition-colors text-left"
          @click="handleAddToPlaylist(item.id)"
        >
          <Heart
            v-if="item.kind === 'love'"
            class="w-3.5 h-3.5 shrink-0"
            style="color: var(--ms-accent)"
          />
          <Disc3
            v-else-if="item.kind === 'default'"
            class="w-3.5 h-3.5 shrink-0 text-[var(--ms-muted)]"
          />
          <ListMusic v-else class="w-3.5 h-3.5 shrink-0 text-[var(--ms-muted)]" />
          <span class="flex-1 truncate">{{ item.name }}</span>
          <span class="text-[11px] text-[var(--ms-faint)] tnum shrink-0">{{ item.count }}</span>
        </button>

        <div class="my-1.5 mx-2.5 h-px bg-[var(--ms-hairline)]" />

        <button
          class="w-full h-[34px] px-3 flex items-center gap-2.5 hover:bg-[var(--ms-hover)] transition-colors text-left"
          style="color: var(--ms-accent)"
          @click="handleOpenCreatePlaylistModal"
        >
          <Plus class="w-3.5 h-3.5 shrink-0" />
          <span class="flex-1 truncate">新建歌单并添加…</span>
        </button>
      </template>

      <!-- Move To Playlist Submenu -->
      <template v-else-if="activeSubmenu === 'move'">
        <button
          v-for="item in moveTargets"
          :key="item.id"
          class="w-full h-[34px] px-3 flex items-center gap-2.5 hover:bg-[var(--ms-hover)] transition-colors text-left"
          @click="handleMoveToPlaylist(item.id)"
        >
          <Heart
            v-if="item.kind === 'love'"
            class="w-3.5 h-3.5 shrink-0"
            style="color: var(--ms-accent)"
          />
          <Disc3
            v-else-if="item.kind === 'default'"
            class="w-3.5 h-3.5 shrink-0 text-[var(--ms-muted)]"
          />
          <ListMusic v-else class="w-3.5 h-3.5 shrink-0 text-[var(--ms-muted)]" />
          <span class="flex-1 truncate">{{ item.name }}</span>
          <span class="text-[11px] text-[var(--ms-faint)] tnum shrink-0">{{ item.count }}</span>
        </button>
      </template>

      <!-- Delete Submenu -->
      <template v-else-if="activeSubmenu === 'delete'">
        <button
          class="w-full h-[34px] px-3 flex items-center gap-2.5 hover:bg-[var(--ms-hover)] transition-colors text-left"
          @click="handleRemoveFromList"
        >
          <Trash2 class="w-3.5 h-3.5 shrink-0 text-[var(--ms-muted)]" />
          <span class="flex-1 truncate">从当前列表移除</span>
        </button>
        <button
          class="w-full h-[34px] px-3 flex items-center gap-2.5 hover:bg-red-500/10 text-red-500 transition-colors text-left"
          @click="handleDeleteLocalFile"
        >
          <Trash2 class="w-3.5 h-3.5 shrink-0" />
          <span class="flex-1 truncate">彻底删除本地文件</span>
        </button>
      </template>
    </div>
  </Teleport>
</template>
