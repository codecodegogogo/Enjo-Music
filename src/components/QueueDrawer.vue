<script setup lang="ts">
import { X, Trash2, Music } from 'lucide-vue-next'
import ExplorationPlanet from '@/components/ExplorationPlanet.vue'
import { player, playerState } from '@/core/player'
import { appStore, triggerGlobalSearch } from '@/core/store'
import { useWindowedRows } from '@/core/useWindowedRows'
import type { MusicInfo } from '@/types/lx'

const { rowsRef, visibleRows, spacing } = useWindowedRows(() => playerState.queue, 56)

function playFromQueue(track: MusicInfo) {
  void player.playTrack(track)
}

function removeFromQueue(idx: number) {
  playerState.queue.splice(idx, 1)
  if (idx < playerState.currentIndex) {
    playerState.currentIndex--
  } else if (idx === playerState.currentIndex) {
    playerState.currentIndex = Math.min(playerState.currentIndex, playerState.queue.length - 1)
  }
}

function clearQueue() {
  player.pause()
  playerState.queue = []
  playerState.currentIndex = -1
  playerState.currentMusic = null
  playerState.status = 'idle'
}
</script>

<template>
  <Transition name="drawer-right">
    <div
      v-if="appStore.showQueueDrawer"
      class="fixed inset-0 z-50 flex justify-end select-none"
      @click.self="appStore.showQueueDrawer = false"
    >
      <aside
        class="w-[348px] max-w-[calc(100vw-24px)] mt-[56px] mr-3 rounded-[16px] ms-popover-panel flex flex-col overflow-hidden"
        :class="appStore.uiStyle === 'liquid-glass' ? 'h-[calc(100%-156px)]' : 'h-[calc(100%-148px)]'"
      >
        <!-- Header -->
        <div class="flex items-center justify-between px-4 py-3.5 border-b border-[var(--ms-hairline)]">
          <div>
            <h3 class="ms-dialog-title text-[var(--ms-text)]">
              接下来播放
            </h3>
            <p class="text-[11.5px] text-[var(--ms-faint)] tnum mt-0.5">
              共 {{ playerState.queue.length }} 首
            </p>
          </div>
          <div class="flex items-center gap-1">
            <button
              v-if="playerState.queue.length > 0"
              class="h-7 px-2.5 rounded-full text-[11.5px] font-medium text-[var(--ms-muted)] hover:text-[var(--ms-accent)] hover:bg-[var(--ms-hover)] flex items-center gap-1 transition-colors"
              @click="clearQueue"
            >
              <Trash2 class="w-3 h-3" />
              清空
            </button>
            <button
              class="ms-player-tool ms-icon-btn"
              title="关闭"
              @click="appStore.showQueueDrawer = false"
             aria-label="关闭">
              <X class="w-4 h-4" />
            </button>
          </div>
        </div>

        <!-- Track List -->
        <div class="flex-1 min-h-0 overflow-y-auto p-2">
          <div
            v-if="playerState.queue.length === 0"
            class="h-full flex flex-col items-center justify-center gap-2 text-[var(--ms-faint)]"
          >
            <Music class="w-8 h-8 opacity-40" />
            <span class="text-[12.5px]">播放队列为空</span>
          </div>

          <div v-else ref="rowsRef" :style="spacing" class="space-y-[2px]">
          <div
            v-for="{ item: track, index: idx } in visibleRows"
            :key="track.id + '_' + idx"
            class="group flex items-center gap-2.5 px-2.5 h-[54px] rounded-[10px] transition-colors cursor-pointer"
            :class="
              playerState.currentMusic?.id === track.id
                ? 'bg-[var(--ms-press)]'
                : 'hover:bg-[var(--ms-hover)]'
            "
            @click="playFromQueue(track)"
          >
            <!-- Metadata -->
            <div class="min-w-0 flex-1">
              <div class="flex items-center gap-1.5 min-w-0">
                <span
                  class="text-[13px] font-semibold truncate"
                  :style="{
                    color:
                      playerState.currentMusic?.id === track.id
                        ? 'var(--ms-accent)'
                        : 'var(--ms-text)',
                  }"
                >
                  {{ track.name }}
                </span>
                <span v-if="track.meta?._enjoExploration === true" class="inline-flex shrink-0 text-amber-500 dark:text-amber-300" :title="typeof track.meta._enjoExplorationTag === 'string' ? '探索歌曲 · ' + track.meta._enjoExplorationTag : '探索歌曲'" aria-label="探索歌曲" role="img"><ExplorationPlanet class="w-3.5 h-3.5" /></span>
                <span
                  v-if="playerState.currentMusic?.id === track.id && playerState.status === 'playing'"
                  class="inline-flex shrink-0 items-end gap-[2px] text-[var(--ms-accent)]"
                  aria-hidden="true"
                >
                  <span class="w-[2px] h-3 rounded-full bg-current ms-eq-bar" />
                  <span class="w-[2px] h-3 rounded-full bg-current ms-eq-bar ms-eq-bar-2" />
                  <span class="w-[2px] h-3 rounded-full bg-current ms-eq-bar ms-eq-bar-3" />
                </span>
                <span
                  v-if="idx === playerState.currentIndex + 1"
                  class="px-1.5 py-[1px] rounded-[4px] bg-[var(--ms-press)] text-[9.5px] font-semibold text-[var(--ms-muted)] shrink-0"
                >
                  接下来
                </span>
              </div>
              <button
                type="button"
                class="block max-w-full text-[11.5px] text-[var(--ms-muted)] truncate mt-0.5 text-left hover:text-[var(--ms-accent)] focus-visible:text-[var(--ms-accent)] outline-none transition-colors cursor-pointer"
                :title="`搜索歌手：${track.singer}`"
                :aria-label="`搜索歌手：${track.singer}`"
                @click.stop="triggerGlobalSearch(track.singer)"
              >
                {{ track.singer }}
              </button>
            </div>

            <!-- Duration / Remove Button -->
            <span class="text-[11.5px] text-[var(--ms-faint)] tnum shrink-0 group-hover:hidden">
              {{ track.interval || '' }}
            </span>
            <button
              class="hidden group-hover:flex ms-icon-btn w-7 h-7 text-[var(--ms-muted)] hover:text-[var(--ms-accent)] shrink-0"
              title="移出队列"
              @click.stop="removeFromQueue(idx)"
            >
              <X class="w-3.5 h-3.5" />
            </button>
          </div>
          </div>
        </div>
      </aside>
    </div>
  </Transition>
</template>
