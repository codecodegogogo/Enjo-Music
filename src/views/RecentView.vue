<script setup lang="ts">
import PlaylistSurface from '@/components/PlaylistSurface.vue'
import { computed, ref } from 'vue'
import { Play, Search, Trash2, X } from 'lucide-vue-next'
import MusicListTable from '@/components/MusicListTable.vue'
import { player } from '@/core/player'
import { appStore, clearRecentPlays, removeRecentPlays } from '@/core/store'
import type { MusicInfo } from '@/types/lx'

const filterText = ref('')

const filteredMusics = computed(() => {
  const raw = filterText.value.trim()
  if (!raw) return appStore.recentPlays
  const caseSensitive = Boolean(appStore.settings['player.caseSensitiveInSearch'])
  const q = caseSensitive ? raw : raw.toLowerCase()
  const norm = (s: string) => (caseSensitive ? s : s.toLowerCase())
  return appStore.recentPlays.filter(
    (m) =>
      norm(m.name).includes(q) ||
      norm(m.singer).includes(q) ||
      norm(String(m.meta?.albumName || '')).includes(q),
  )
})

function playAll() {
  if (filteredMusics.value.length > 0) {
    void player.playTrack(filteredMusics.value[0], filteredMusics.value)
  }
}

async function handleRemove(track: MusicInfo) {
  await removeRecentPlays([track.id])
}

async function handleClearAll() {
  await clearRecentPlays()
}
</script>

<template>
  <PlaylistSurface>

    <div class="relative z-10 pt-[74px] pb-[112px] px-8 lg:px-10">
      <div class="min-w-0 space-y-2.5 pb-6">
          <h1
            class="text-[30px] font-bold tracking-[-0.028em] text-[var(--ms-text)] leading-tight truncate"
          >
            最近收听
          </h1>
          <p class="text-[13px] text-[var(--ms-muted)] tnum">
            共 {{ appStore.recentPlays.length }} 首歌曲 · 按最近播放时间排序（最多保留 200 首）
          </p>

          <!-- Action Controls + Inline Filter -->
          <div class="flex flex-wrap items-center gap-2.5 pt-2">
            <button
              :disabled="filteredMusics.length === 0"
              class="ms-pill-primary h-9 px-5 text-[13px] disabled:opacity-45 disabled:cursor-not-allowed"
              @click="playAll"
            >
              <Play class="w-3.5 h-3.5 fill-current" />
              <span>播放全部</span>
            </button>

            <button
              v-if="appStore.recentPlays.length > 0"
              class="ms-pill-secondary h-9 px-3.5 text-[12.5px] hover:!text-[var(--ms-accent)]"
              @click="handleClearAll"
            >
              <Trash2 class="w-3.5 h-3.5" />
              <span>清空记录</span>
            </button>

            <!-- Compact Filter Pill -->
            <div class="relative sm:ml-auto w-full sm:w-[216px]">
              <Search
                class="w-3.5 h-3.5 text-[var(--ms-faint)] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
              />
              <input
                v-model="filterText"
                type="text"
                placeholder="在最近收听中筛选…"
                class="w-full h-9 pl-8 pr-7 rounded-full bg-[var(--ms-hover)] border border-transparent focus:border-[var(--ms-accent)] focus:bg-[var(--ms-surface)] text-[12.5px] text-[var(--ms-text)] placeholder:text-[var(--ms-faint)] outline-none transition-all"
              />
              <button
                v-if="filterText"
                class="absolute right-2.5 top-1/2 -translate-y-1/2 text-[var(--ms-faint)] hover:text-[var(--ms-text)]"
                @click="filterText = ''"
              >
                <X class="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
      </div>

      <!-- Track List -->
      <MusicListTable
        :tracks="filteredMusics"
        :show-remove="true"
        empty-text="还没有最近收听记录，播放歌曲后会自动显示在这里"
        @remove="handleRemove"
      />
    </div>
  </PlaylistSurface>
</template>
