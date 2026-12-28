<script setup lang="ts">
import { computed } from 'vue'
import { openPath, revealItemInDir } from '@tauri-apps/plugin-opener'
import {
  Play,
  Pause,
  RotateCcw,
  Trash2,
  FolderOpen,
  CheckCircle2,
  AlertCircle,
  Download,
} from 'lucide-vue-next'
import { sizeFormate } from '@/shims/utils-index'
import { player } from '@/core/player'
import { isTauriRuntime, tauriApi } from '@/services/tauri'
import { appStore, pushToast, triggerGlobalSearch } from '@/core/store'
import type { DownloadTask, MusicInfo } from '@/types/lx'

const completedCount = computed(() => appStore.downloads.filter((d) => d.isComplate).length)

function getPercent(task: DownloadTask): number {
  if (task.isComplate) return 100
  if (!task.progressTotal || task.progressTotal <= 0) return 0
  return Math.min(100, Math.round((task.progressDownloaded / task.progressTotal) * 100))
}

async function pauseTask(task: DownloadTask) {
  await tauriApi.downloadPause(task.id)
  task.status = 'pause'
  task.statusText = '已暂停'
}

async function resumeTask(task: DownloadTask) {
  task.status = 'waiting'
  task.statusText = '等待续传'
  await tauriApi.downloadStart({
    task,
    lyric: null,
    picUrl: task.musicInfo.meta?.picUrl || null,
    writeLrc: Boolean(appStore.settings['download.isDownloadLrc'] ?? true),
    writeTags: Boolean(appStore.settings['download.writeTags'] ?? true),
    embedLyric: Boolean(appStore.settings['download.isEmbedLyric'] ?? true),
    embedPic: Boolean(appStore.settings['download.isEmbedPic'] ?? true),
  })
}

async function removeTask(task: DownloadTask, deleteFile = false) {
  await tauriApi.downloadRemove([task.id], deleteFile)
  const idx = appStore.downloads.findIndex((d) => d.id === task.id)
  if (idx >= 0) appStore.downloads.splice(idx, 1)
}

function toLocalDownloadedTrack(task: DownloadTask): MusicInfo {
  return {
    ...task.musicInfo,
    id: `local_${task.id}`,
    source: 'local',
    meta: {
      ...task.musicInfo.meta,
      filePath: task.filePath,
      ext: task.ext,
    },
  }
}

function playDownloaded(task: DownloadTask) {
  const localTrack = toLocalDownloadedTrack(task)
  const completedList = appStore.downloads
    .filter((d) => d.isComplate && d.filePath)
    .map(toLocalDownloadedTrack)
  const mode = appStore.settings['player.clickMusicList'] === 'normal' ? 'append' : 'replace'
  void player.playTrack(localTrack, completedList, mode)
}

async function openDownloadDir() {
  if (!isTauriRuntime()) return
  const dir =
    String(appStore.settings['download.savePath'] || '') ||
    appStore.appInfo?.defaultDownloadDir
  if (!dir) return
  try {
    await openPath(dir)
  } catch (err) {
    pushToast('error', `无法打开目录：${err instanceof Error ? err.message : String(err)}`)
  }
}

async function revealFile(task: DownloadTask) {
  if (!isTauriRuntime()) return
  try {
    await revealItemInDir(task.filePath)
  } catch {
    await openDownloadDir()
  }
}
</script>

<template>
  <div class="h-full overflow-y-auto pt-[74px] pb-[112px] px-8 lg:px-10">
    <div class="max-w-[960px] mx-auto space-y-6">
      <!-- Editorial Header -->
      <header class="flex flex-wrap items-end justify-between gap-4 pb-4 border-b border-[var(--ms-hairline)]">
        <div>
          <h1 class="ms-page-title text-[var(--ms-text)]">
            下载管理
          </h1>
          <p class="text-[13px] text-[var(--ms-muted)] mt-1 tnum">
            已完成 {{ completedCount }} / {{ appStore.downloads.length }} · Rust 原生断点续传、内嵌封面歌词与 ID3/FLAC 标签
          </p>
        </div>

        <button
          class="ms-pill-secondary h-9 px-4 text-[12.5px]"
          @click="openDownloadDir"
        >
          <FolderOpen class="w-4 h-4 text-[var(--ms-muted)]" />
          打开下载目录
        </button>
      </header>

      <!-- Empty State -->
      <div
        v-if="appStore.downloads.length === 0"
        class="py-24 flex flex-col items-center justify-center text-center gap-3"
      >
        <div
          class="w-14 h-14 rounded-2xl bg-[var(--ms-surface)] border border-[var(--ms-hairline)] flex items-center justify-center text-[var(--ms-faint)]"
        >
          <Download class="w-6 h-6" />
        </div>
        <div class="space-y-1">
          <p class="text-[15px] font-semibold text-[var(--ms-text)]">暂无下载任务</p>
          <p class="text-[12.5px] text-[var(--ms-muted)]">
            在任意歌曲行右侧点击下载图标，即可自动开始下载并写入封面与歌词标签
          </p>
        </div>
      </div>

      <!-- Task Cards -->
      <div v-else class="space-y-2.5">
        <div
          v-for="task in appStore.downloads"
          :key="task.id"
          class="ms-card rounded-[14px] px-4 py-3.5 flex items-center gap-4 transition-colors"
        >
          <!-- Artwork / Status Tile -->
          <div class="relative w-11 h-11 rounded-[8px] overflow-hidden shrink-0 bg-[var(--ms-surface)] border border-[var(--ms-hairline)] flex items-center justify-center">
            <img
              v-if="task.musicInfo.meta?.picUrl"
              :src="task.musicInfo.meta.picUrl"
              :alt="task.musicInfo.name"
              class="w-full h-full object-cover"
              loading="lazy"
            />
            <template v-else>
              <CheckCircle2 v-if="task.isComplate" class="w-5 h-5 text-emerald-500" />
              <AlertCircle v-else-if="task.status === 'error'" class="w-5 h-5 text-[var(--ms-accent)]" />
              <div
                v-else-if="task.status === 'run'"
                class="w-5 h-5 border-2 border-[var(--ms-accent-soft)] border-t-[var(--ms-accent)] rounded-full animate-spin"
              />
              <Pause v-else class="w-4 h-4 text-[var(--ms-muted)]" />
            </template>

            <!-- Small corner status badge when artwork is present -->
            <div
              v-if="task.musicInfo.meta?.picUrl"
              class="absolute inset-0 bg-black/35 flex items-center justify-center"
              :class="task.isComplate ? 'opacity-0 hover:opacity-100 transition-opacity' : ''"
            >
              <CheckCircle2 v-if="task.isComplate" class="w-5 h-5 text-emerald-400 drop-shadow" />
              <AlertCircle v-else-if="task.status === 'error'" class="w-5 h-5 text-rose-400 drop-shadow" />
              <div
                v-else-if="task.status === 'run'"
                class="w-5 h-5 border-2 border-white/25 border-t-white rounded-full animate-spin"
              />
              <Pause v-else class="w-4 h-4 text-white/85" />
            </div>
          </div>

          <!-- Info + Progress -->
          <div class="min-w-0 flex-1 space-y-2">
            <div class="flex items-center justify-between gap-3">
              <div class="flex items-center gap-2 min-w-0">
                <span class="text-[13.5px] font-semibold text-[var(--ms-text)] truncate">
                  {{ task.musicInfo.name }}
                </span>
                <button type="button" class="text-[12px] text-[var(--ms-muted)] truncate text-left hover:text-[var(--ms-accent)] focus-visible:text-[var(--ms-accent)] outline-none transition-colors cursor-pointer"
                  :title="`搜索歌手：${task.musicInfo.singer}`" :aria-label="`搜索歌手：${task.musicInfo.singer}`"
                  @click.stop="triggerGlobalSearch(task.musicInfo.singer)">
                  {{ task.musicInfo.singer }}
                </button>
                <span
                  class="shrink-0 px-1.5 py-[1px] text-[10px] uppercase font-semibold tracking-wide rounded bg-[var(--ms-accent-soft)] text-[var(--ms-accent)]"
                >
                  {{ task.quality }}
                </span>
              </div>

              <span class="text-[11.5px] text-[var(--ms-muted)] tnum shrink-0">
                <template v-if="task.status === 'run' && task.speed">
                  {{ sizeFormate(task.speed) }}/s ·
                </template>
                <template v-if="task.progressTotal > 0">
                  {{ sizeFormate(task.progressDownloaded) }} / {{ sizeFormate(task.progressTotal) }}
                </template>
                <template v-else>{{ task.statusText }}</template>
              </span>
            </div>

            <!-- Slim Progress Track -->
            <div class="w-full h-[4px] rounded-full bg-[var(--ms-hover)] overflow-hidden">
              <div
                class="h-full rounded-full transition-all duration-200"
                :style="{
                  width: getPercent(task) + '%',
                  background:
                    task.status === 'error'
                      ? '#ef4444'
                      : task.isComplate
                        ? '#10b981'
                        : 'var(--ms-accent)',
                }"
              />
            </div>

            <div class="flex items-center justify-between text-[11px] text-[var(--ms-faint)]">
              <span class="truncate flex items-center gap-1.5">
                <CheckCircle2 v-if="task.isComplate" class="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                <AlertCircle v-else-if="task.status === 'error'" class="w-3.5 h-3.5 text-rose-500 shrink-0" />
                {{ task.statusText }}
              </span>
              <span class="tnum font-medium text-[var(--ms-muted)]">{{ getPercent(task) }}%</span>
            </div>
          </div>

          <!-- Action Controls -->
          <div class="flex items-center gap-0.5 shrink-0">
            <button
              v-if="task.isComplate"
              class="ms-icon-btn w-8 h-8 text-[var(--ms-accent)]"
              title="播放本地文件"
              @click="playDownloaded(task)"
            >
              <Play class="w-4 h-4 fill-current translate-x-[0.5px]" />
            </button>
            <button
              v-if="task.isComplate"
              class="ms-icon-btn w-8 h-8 text-[var(--ms-muted)] hover:text-[var(--ms-text)]"
              title="在文件夹中显示"
              @click="revealFile(task)"
            >
              <FolderOpen class="w-4 h-4" />
            </button>
            <button
              v-if="!task.isComplate && (task.status === 'run' || task.status === 'waiting')"
              class="ms-icon-btn w-8 h-8 text-[var(--ms-muted)] hover:text-[var(--ms-text)]"
              title="暂停"
              @click="pauseTask(task)"
            >
              <Pause class="w-4 h-4" />
            </button>
            <button
              v-if="!task.isComplate && (task.status === 'pause' || task.status === 'error')"
              class="ms-icon-btn w-8 h-8 text-[var(--ms-muted)] hover:text-[var(--ms-accent)]"
              title="继续 / 重试"
              @click="resumeTask(task)"
            >
              <RotateCcw class="w-4 h-4" />
            </button>
            <button
              class="ms-icon-btn w-8 h-8 text-[var(--ms-faint)] hover:text-[var(--ms-accent)]"
              title="移除任务"
              @click="removeTask(task, false)"
            >
              <Trash2 class="w-4 h-4" />
            </button>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>
