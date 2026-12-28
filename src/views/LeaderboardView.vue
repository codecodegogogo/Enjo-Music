<script setup lang="ts">
import { ref, watch } from 'vue'
import { usePageRequests } from '@/core/pageRequests'
import { Play, Plus, Trophy, Loader2 } from 'lucide-vue-next'
import MusicListTable from '@/components/MusicListTable.vue'
import { getLeaderboardDetail, getLeaderboards } from '@/core/music'
import { useTrackPages } from '@/core/useTrackPages'
import { pushToast } from '@/core/store'
import {
  ONLINE_SOURCES,
  SOURCE_META,
  type LeaderboardItem,
  type OnlineSourceId,
} from '@/types/lx'

const activeSource = ref<OnlineSourceId>('kw')
const scope = usePageRequests('leaderboard')
const boards = ref<LeaderboardItem[]>([])
const activeBoard = ref<LeaderboardItem | null>(null)
const loadingBoards = ref(false)
const { tracks, loading: loadingTracks, hasMore, total, reset, load } = useTrackPages(() => scope.active.value)
let sourceRequest = 0

async function selectSource(source: OnlineSourceId) {
  if (!scope.active.value) return
  const current = scope.ticket()
  const request = ++sourceRequest
  activeSource.value = source
  loadingBoards.value = true
  boards.value = []
  activeBoard.value = null
  reset()
  try {
    const res = await getLeaderboards(source)
    if (request !== sourceRequest || !current()) return
    boards.value = res
    if (res.length > 0) {
      await selectBoard(res[0])
    }
  } catch (err) {
    if (current() && request === sourceRequest) pushToast('error', `获取排行榜列表失败：${err instanceof Error ? err.message : String(err)}`)
  } finally {
    if (request === sourceRequest) loadingBoards.value = false
  }
}

async function selectBoard(board: LeaderboardItem) {
  if (!scope.active.value) return
  if (loadingTracks.value && activeBoard.value?.id === board.id) return
  activeBoard.value = board
  reset(page => getLeaderboardDetail(board.source, board.bangid, page))
  await load()
}

watch(scope.active, active => {
  if (!active) return
  if (!boards.value.length) void selectSource(activeSource.value)
  else if (activeBoard.value && !tracks.value.length) void selectBoard(activeBoard.value)
}, { immediate: true })
</script>

<template>
  <div class="h-full flex min-h-0 select-none">
    <!-- Left Rail: Source Picker & Board Navigation -->
    <aside
      class="w-[228px] shrink-0 h-full border-r border-[var(--ms-hairline)] overflow-y-auto pt-[70px] pb-[108px] px-3 space-y-5"
    >
      <!-- Source Selector Pills -->
      <div class="space-y-2 px-1">
        <div class="text-[11px] font-semibold tracking-[0.05em] text-[var(--ms-faint)] px-1">
          音乐平台
        </div>
        <div class="flex flex-wrap gap-1.5">
          <button
            v-for="src in ONLINE_SOURCES"
            :key="src"
            class="h-[27px] px-2.5 rounded-full text-[11.5px] font-medium transition-all"
            :class="
              activeSource === src
                ? 'bg-[var(--ms-text)] text-[var(--ms-bg-solid)] font-semibold'
                : 'bg-[var(--ms-hover)] text-[var(--ms-muted)] hover:text-[var(--ms-text)] hover:bg-[var(--ms-press)]'
            "
            @click="selectSource(src)"
          >
            {{ SOURCE_META[src].name.replace('音乐', '') }}
          </button>
        </div>
      </div>

      <!-- Board List -->
      <div class="space-y-1">
        <div class="text-[11px] font-semibold tracking-[0.05em] text-[var(--ms-faint)] px-2 mb-1.5">
          热门榜单
        </div>

        <div
          v-if="loadingBoards"
          class="py-10 flex flex-col items-center gap-2 text-[var(--ms-faint)]"
        >
          <Loader2 class="w-4 h-4 animate-spin" style="color: var(--ms-accent)" />
          <span class="text-[11.5px]">加载榜单中…</span>
        </div>

        <button
          v-for="board in boards"
          :key="board.id"
          class="w-full h-[34px] px-2.5 rounded-[8px] text-left text-[13px] transition-colors flex items-center gap-2.5"
          :class="
            activeBoard?.id === board.id
              ? 'bg-[var(--ms-press)] text-[var(--ms-text)] font-semibold'
              : 'text-[var(--ms-muted)] hover:bg-[var(--ms-hover)] hover:text-[var(--ms-text)]'
          "
          @click="selectBoard(board)"
        >
          <Trophy
            class="w-[14px] h-[14px] shrink-0"
            :style="{ color: activeBoard?.id === board.id ? 'var(--ms-accent)' : undefined }"
          />
          <span class="truncate">{{ board.name }}</span>
        </button>
      </div>
    </aside>

    <!-- Right Pane: Selected Chart Hero + Ranked Tracks -->
    <div class="flex-1 min-w-0 h-full overflow-y-auto pt-[74px] pb-[112px] px-7 lg:px-10">
      <!-- Editorial Chart Hero -->
      <div class="flex flex-wrap items-end justify-between gap-4 pb-6 mb-3">
        <div class="space-y-1.5 min-w-0">
          <div class="flex items-center gap-2 text-[11.5px] font-semibold tracking-[0.05em]">
            <span style="color: var(--ms-accent)">{{ SOURCE_META[activeSource].name }}</span>
            <span class="text-[var(--ms-faint)]">·</span>
            <span class="text-[var(--ms-faint)]">排行榜</span>
            <template v-if="tracks.length > 0">
              <span class="text-[var(--ms-faint)]">·</span>
              <span class="text-[var(--ms-faint)] tnum">{{ total }} 首歌曲</span>
            </template>
          </div>
          <h1
            class="ms-page-title text-[var(--ms-text)] truncate"
          >
            {{ activeBoard?.name || '热门榜单' }}
          </h1>
        </div>

        <div v-if="tracks.length > 0" class="flex items-center gap-2.5 shrink-0">
          <button
            class="ms-pill-primary h-9 px-5 text-[13px]"
            :disabled="loadingTracks"
            @click="load('play')"
          >
            <Play class="w-3.5 h-3.5 fill-current" />
            <span>播放榜单</span>
          </button>
          <button
            class="ms-pill-secondary h-9 px-4 text-[13px]"
            :disabled="loadingTracks"
            @click="load('collect')"
          >
            <Plus class="w-4 h-4" />
            <span>收藏全部</span>
          </button>
        </div>
      </div>

      <!-- Ranked Tracks -->
      <MusicListTable
        :tracks="tracks"
        :loading="loadingTracks && !tracks.length"
        :show-rank="true"
        empty-text="请选择左侧榜单查看歌曲"
      />
      <button v-if="hasMore && (!loadingTracks || tracks.length)" class="ms-pill-secondary mx-auto mt-4 h-9 px-5 text-sm" :disabled="loadingTracks" @click="load()">
        {{ loadingTracks ? '加载中…' : '加载更多' }} {{ tracks.length }} / {{ total }}
      </button>
    </div>
  </div>
</template>
