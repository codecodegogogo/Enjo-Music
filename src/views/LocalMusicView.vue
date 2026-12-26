<script setup lang="ts">
import { computed, ref } from 'vue'
import { open } from '@tauri-apps/plugin-dialog'
import { openPath } from '@tauri-apps/plugin-opener'
import {
  FolderPlus,
  RefreshCw,
  Play,
  FolderOpen,
  HardDrive,
  Search,
  X,
  Folder,
} from 'lucide-vue-next'
import MusicListTable from '@/components/MusicListTable.vue'
import { player } from '@/core/player'
import { isTauriRuntime } from '@/services/tauri'
import {
  addLocalMusicDirs,
  appStore,
  pushToast,
  removeLocalMusicDir,
  scanLocalMusicDirs,
} from '@/core/store'

const filterKeyword = ref('')

const defaultDownloadDir = computed(
  () =>
    String(appStore.settings['download.savePath'] || '') ||
    appStore.appInfo?.defaultDownloadDir ||
    '',
)

function parseIntervalSec(interval: string | null | undefined): number | null {
  if (!interval) return null
  const parts = interval.split(':').map((n) => Number(n))
  if (parts.some((n) => !Number.isFinite(n))) return null
  if (parts.length === 2) return parts[0] * 60 + parts[1]
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2]
  return null
}

const filteredTracks = computed(() => {
  const minDurationSec = Math.max(0, Number(appStore.settings['localMusic.minDurationSec'] ?? 0))
  const raw = filterKeyword.value.trim()
  const caseSensitive = Boolean(appStore.settings['player.caseSensitiveInSearch'])
  const q = caseSensitive ? raw : raw.toLowerCase()
  if (!q && !minDurationSec) return appStore.localMusics
  const norm = (s: string) => (caseSensitive ? s : s.toLowerCase())

  return appStore.localMusics.filter((track) => {
    if (minDurationSec > 0) {
      const dur = parseIntervalSec(track.interval)
      if (dur !== null && dur < minDurationSec) return false
    }
    if (!q) return true
    return (
      norm(track.name).includes(q) ||
      norm(track.singer).includes(q) ||
      norm(String(track.meta?.albumName || '')).includes(q)
    )
  })
})

function folderShortName(dir: string): string {
  const parts = dir.replace(/[\\/]+$/, '').split(/[\\/]/)
  return parts[parts.length - 1] || dir
}

async function pickLocalFolders() {
  if (!isTauriRuntime()) {
    pushToast('info', '请在桌面客户端中选择本地音乐文件夹')
    return
  }
  try {
    const selected = await open({
      directory: true,
      multiple: true,
      title: '选择本地音乐文件夹',
    })
    if (!selected) return
    const dirs = Array.isArray(selected) ? selected : [selected]
    await addLocalMusicDirs(dirs)
  } catch (err) {
    pushToast('error', `选择目录失败：${err instanceof Error ? err.message : String(err)}`)
  }
}

async function scanDownloadDir() {
  if (!defaultDownloadDir.value) {
    await pickLocalFolders()
    return
  }
  await addLocalMusicDirs([defaultDownloadDir.value])
}

async function openFolder(dir: string) {
  if (!isTauriRuntime()) return
  try {
    await openPath(dir)
  } catch (err) {
    pushToast('error', `无法打开目录：${err instanceof Error ? err.message : String(err)}`)
  }
}

function playAll() {
  if (filteredTracks.value.length === 0) return
  void player.playTrack(filteredTracks.value[0], filteredTracks.value)
}
</script>

<template>
  <div class="h-full overflow-y-auto pt-[74px] pb-[112px] px-8 lg:px-10">
    <div class="max-w-[960px] mx-auto space-y-6">
      <!-- Editorial Header -->
      <header
        class="flex flex-wrap items-end justify-between gap-4 pb-4 border-b border-[var(--ms-hairline)]"
      >
        <div>
          <h1
            class="text-[28px] font-bold tracking-[-0.025em] text-[var(--ms-text)] leading-tight"
          >
            本地音乐
          </h1>
          <p class="text-[13px] text-[var(--ms-muted)] mt-1 tnum">
            共 {{ appStore.localMusics.length }} 首歌曲 · 已添加 {{ appStore.localMusicDirs.length }}
            个扫描目录 · 支持 MP3 / FLAC / WAV / M4A / OGG / AAC / OPUS
          </p>
        </div>

        <div class="flex flex-wrap items-center gap-2">
          <button
            v-if="filteredTracks.length > 0"
            class="ms-pill-primary h-9 px-4 text-[12.5px]"
            @click="playAll"
          >
            <Play class="w-3.5 h-3.5 fill-current" />
            播放全部
          </button>

          <button
            class="ms-pill-secondary h-9 px-3.5 text-[12.5px]"
            :disabled="appStore.localMusicScanning"
            @click="pickLocalFolders"
          >
            <FolderPlus class="w-4 h-4 text-[var(--ms-muted)]" />
            添加文件夹
          </button>

          <button
            class="ms-pill-secondary h-9 px-3.5 text-[12.5px]"
            :disabled="appStore.localMusicScanning || appStore.localMusicDirs.length === 0"
            @click="scanLocalMusicDirs()"
          >
            <RefreshCw
              class="w-3.5 h-3.5 text-[var(--ms-muted)]"
              :class="appStore.localMusicScanning ? 'animate-spin' : ''"
            />
            {{ appStore.localMusicScanning ? '扫描中…' : '重新扫描' }}
          </button>
        </div>
      </header>

      <!-- Configured Directories + Quick Search Bar -->
      <div
        v-if="appStore.localMusicDirs.length > 0 || appStore.localMusics.length > 0"
        class="flex flex-wrap items-center justify-between gap-3"
      >
        <div class="flex flex-wrap items-center gap-1.5 min-w-0 flex-1">
          <div
            v-for="dir in appStore.localMusicDirs"
            :key="dir"
            class="inline-flex items-center gap-1.5 h-7 pl-2.5 pr-1.5 rounded-full bg-[var(--ms-surface)] border border-[var(--ms-hairline)] text-[12px] text-[var(--ms-text)] max-w-[260px]"
            :title="dir"
          >
            <button
              type="button"
              class="flex items-center gap-1.5 min-w-0 hover:text-[var(--ms-accent)] transition-colors"
              :title="`打开目录：${dir}`"
              @click="openFolder(dir)"
            >
              <Folder class="w-3.5 h-3.5 text-[var(--ms-muted)] shrink-0" />
              <span class="truncate">{{ folderShortName(dir) }}</span>
            </button>
            <button
              type="button"
              class="w-4 h-4 rounded-full flex items-center justify-center text-[var(--ms-faint)] hover:text-[var(--ms-text)] hover:bg-[var(--ms-hover)] transition-colors shrink-0"
              title="移除此扫描目录"
              @click="removeLocalMusicDir(dir)"
            >
              <X class="w-3 h-3" />
            </button>
          </div>
        </div>

        <div
          v-if="appStore.localMusics.length > 0"
          class="relative w-full sm:w-[220px] shrink-0"
        >
          <Search
            class="w-3.5 h-3.5 text-[var(--ms-faint)] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
          />
          <input
            v-model="filterKeyword"
            type="text"
            placeholder="筛选本地歌曲…"
            class="w-full h-8 pl-8 pr-7 rounded-full bg-[var(--ms-surface)] border border-[var(--ms-hairline)] text-[12.5px] text-[var(--ms-text)] placeholder:text-[var(--ms-faint)] outline-none focus:border-[var(--ms-accent)]/60 transition-colors"
          />
          <button
            v-if="filterKeyword"
            type="button"
            class="absolute right-2 top-1/2 -translate-y-1/2 p-0.5 text-[var(--ms-faint)] hover:text-[var(--ms-text)]"
            @click="filterKeyword = ''"
          >
            <X class="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      <!-- Empty State when no folders configured yet -->
      <div
        v-if="appStore.localMusicDirs.length === 0 && appStore.localMusics.length === 0"
        class="py-20 flex flex-col items-center justify-center text-center gap-4"
      >
        <div
          class="w-14 h-14 rounded-2xl bg-[var(--ms-surface)] border border-[var(--ms-hairline)] flex items-center justify-center text-[var(--ms-faint)]"
        >
          <HardDrive class="w-6 h-6" />
        </div>
        <div class="space-y-1 max-w-md">
          <p class="text-[15px] font-semibold text-[var(--ms-text)]">尚未扫描本地音乐目录</p>
          <p class="text-[12.5px] text-[var(--ms-muted)] leading-relaxed">
            选择一个或多个本地文件夹，自动解析歌曲标题、歌手、专辑、内嵌封面与歌词，点击即可直接播放
          </p>
        </div>
        <div class="flex flex-wrap items-center justify-center gap-2.5 mt-1">
          <button class="ms-pill-primary h-9 px-4 text-[12.5px]" @click="pickLocalFolders">
            <FolderPlus class="w-4 h-4" />
            选择本地音乐文件夹
          </button>
          <button
            v-if="defaultDownloadDir"
            class="ms-pill-secondary h-9 px-4 text-[12.5px]"
            @click="scanDownloadDir"
          >
            <FolderOpen class="w-4 h-4 text-[var(--ms-muted)]" />
            一键扫描下载目录
          </button>
        </div>
      </div>

      <!-- Track List Table -->
      <MusicListTable
        v-else
        :tracks="filteredTracks"
        :loading="appStore.localMusicScanning"
        :empty-text="filterKeyword ? '没有匹配的本地歌曲' : '所选文件夹中暂未发现音频文件'"
      />
    </div>
  </div>
</template>
