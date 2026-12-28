<script setup lang="ts">
import { ref, watch } from 'vue'
import { usePageRequests } from '@/core/pageRequests'
import { Flame, Search, ChevronLeft, ChevronRight, Play, Loader2, History, X, Trash2 } from 'lucide-vue-next'
import MusicListTable from '@/components/MusicListTable.vue'
import { getHotSearch, searchMusic } from '@/core/music'
import { player } from '@/core/player'
import {
  appStore,
  clearSearchHistory,
  pushToast,
  recordSearchHistory,
  removeSearchHistoryItem,
} from '@/core/store'
import {
  ONLINE_SOURCES,
  SOURCE_META,
  type MusicInfo,
  type OnlineSourceId,
  type SearchSourceId,
} from '@/types/lx'

const loading = ref(false)
const scope = usePageRequests('search')
let searchRequest = 0, hotRequest = 0, loadedSearch = '', loadedHotSource = ''
function searchKey() { return JSON.stringify([appStore.searchQuery.trim(), appStore.searchSource, appStore.searchTriggerSeq]) }
const results = ref<MusicInfo[]>([])
const page = ref(1)
const allPage = ref(1)
const total = ref(0)
const hotKeywords = ref<string[]>([])
const hotLoading = ref(false)

const sourceTabs: Array<{ id: SearchSourceId; label: string }> = [
  { id: 'all', label: '聚合搜索' },
  ...ONLINE_SOURCES.map((id) => ({ id, label: SOURCE_META[id].name })),
]

async function runSearch(targetPage = 1) {
  if (!scope.active.value) return
  const current = scope.ticket(), request = ++searchRequest, key = searchKey()
  const q = appStore.searchQuery.trim()
  if (!q) {
    results.value = []
    return
  }
  if (targetPage === 1) {
    recordSearchHistory(q)
  }
  loading.value = true
  page.value = targetPage
  try {
    const res = await searchMusic(q, appStore.searchSource, targetPage, 30)
    if (!current() || request !== searchRequest) return
    loadedSearch = key
    results.value = res.list
    total.value = res.total
    allPage.value = Math.max(1, res.allPage)
  } catch (err) {
    if (current() && request === searchRequest) pushToast('error', `搜索失败：${err instanceof Error ? err.message : String(err)}`)
  } finally {
    if (request === searchRequest) loading.value = false
  }
}

async function loadHotKeywords() {
  if (!scope.active.value) return
  const current = scope.ticket(), request = ++hotRequest
  hotLoading.value = true
  try {
    const src: OnlineSourceId =
      appStore.searchSource === 'all' ? 'kw' : (appStore.searchSource as OnlineSourceId)
    const keywords = await getHotSearch(src)
    if (!current() || request !== hotRequest) return
    hotKeywords.value = keywords
    loadedHotSource = src
  } catch {
    if (current() && request === hotRequest) hotKeywords.value = []
  } finally {
    if (request === hotRequest) hotLoading.value = false
  }
}

function selectSource(src: SearchSourceId) {
  appStore.searchSource = src
}

function pickHotKeyword(kw: string) {
  appStore.searchQuery = kw
  appStore.searchTriggerSeq++
}

function playAll() {
  if (results.value.length > 0) {
    void player.playTrack(results.value[0], results.value)
  }
}

function focusTopSearch() {
  document.querySelector<HTMLInputElement>('header input[data-top-search="true"]')?.focus()
}

watch([scope.active, () => appStore.searchTriggerSeq, () => appStore.searchSource], ([active]) => {
  if (!active) return
  if (appStore.searchQuery.trim()) { if (loadedSearch !== searchKey()) void runSearch(1) }
  else if (loadedHotSource !== (appStore.searchSource === 'all' ? 'kw' : appStore.searchSource)) void loadHotKeywords()
}, { immediate: true })
</script>

<template>
  <div class="h-full overflow-y-auto pt-[74px] pb-[112px] px-8 lg:px-10 select-none">
    <!-- Editorial Page Header -->
    <div class="flex flex-wrap items-end justify-between gap-4 mb-5">
      <div class="min-w-0">
        <h1
          class="ms-page-title text-[var(--ms-text)] truncate"
        >
          {{ appStore.searchQuery.trim() ? `“${appStore.searchQuery.trim()}”` : '搜索音乐' }}
        </h1>
        <p class="text-[13px] text-[var(--ms-muted)] mt-1">
          <template v-if="appStore.searchQuery.trim() && results.length > 0">
            第 {{ page }} 页 · 当前展示 {{ results.length }} 首匹配结果
          </template>
          <template v-else>
            五大音乐平台元数据直连检索 · 输入歌名、歌手或专辑名即可搜索
          </template>
        </p>
      </div>

      <button
        v-if="appStore.searchQuery.trim() && results.length > 0"
        class="ms-pill-primary h-9 px-5 text-[13px] shrink-0"
        @click="playAll"
      >
        <Play class="w-3.5 h-3.5 fill-current" />
        <span>播放全部</span>
      </button>
    </div>

    <!-- Platform Filter Pill Chips -->
    <div class="flex flex-wrap items-center gap-2 mb-7">
      <button
        v-for="tab in sourceTabs"
        :key="tab.id"
        class="h-[31px] px-3.5 rounded-full text-[12.5px] font-medium transition-all duration-150"
        :class="
          appStore.searchSource === tab.id
            ? 'bg-[var(--ms-text)] text-[var(--ms-bg-solid)] font-semibold shadow-sm'
            : 'bg-[var(--ms-hover)] text-[var(--ms-muted)] hover:text-[var(--ms-text)] hover:bg-[var(--ms-press)]'
        "
        @click="selectSource(tab.id)"
      >
        {{ tab.label }}
      </button>
    </div>

    <!-- Empty Query: Search History + Clean Editorial Hot Search Landing -->
    <div v-if="!appStore.searchQuery.trim()" class="max-w-3xl space-y-5 pt-2">
      <div v-if="appStore.searchHistory.length > 0" class="ms-card p-5 space-y-3.5">
        <div class="flex items-center justify-between">
          <div class="flex items-center gap-2">
            <History class="w-4 h-4 text-[var(--ms-muted)]" />
            <h2 class="text-[14px] font-bold tracking-[-0.015em] text-[var(--ms-text)]">
              最近搜索
            </h2>
          </div>
          <button
            type="button"
            class="text-[12px] font-medium text-[var(--ms-muted)] hover:text-[var(--ms-accent)] flex items-center gap-1 transition-colors"
            @click="clearSearchHistory"
          >
            <Trash2 class="w-3.5 h-3.5" />
            <span>清空</span>
          </button>
        </div>

        <div class="flex flex-wrap gap-2">
          <div
            v-for="kw in appStore.searchHistory"
            :key="kw"
            class="inline-flex items-center h-[30px] pl-3 pr-1.5 rounded-full bg-[var(--ms-hover)] hover:bg-[var(--ms-press)] text-[12.5px] font-medium text-[var(--ms-text)] transition-colors"
          >
            <button type="button" class="pr-1.5 truncate max-w-[180px]" @click="pickHotKeyword(kw)">
              {{ kw }}
            </button>
            <button
              type="button"
              class="w-4 h-4 rounded-full flex items-center justify-center text-[var(--ms-faint)] hover:text-[var(--ms-text)]"
              title="移除"
              @click.stop="removeSearchHistoryItem(kw)"
            >
              <X class="w-3 h-3" />
            </button>
          </div>
        </div>
      </div>

      <div class="ms-card p-6 space-y-4">
        <div class="flex items-center justify-between">
          <div class="flex items-center gap-2">
            <Flame class="w-4 h-4" style="color: var(--ms-accent)" />
            <h2 class="text-[15px] font-bold tracking-[-0.015em] text-[var(--ms-text)]">
              大家都在搜
            </h2>
          </div>
          <button
            class="text-[12px] font-medium text-[var(--ms-muted)] hover:text-[var(--ms-text)] flex items-center gap-1 transition-colors"
            @click="focusTopSearch"
          >
            <Search class="w-3.5 h-3.5" />
            <span>输入关键词</span>
          </button>
        </div>

        <div
          v-if="hotLoading"
          class="py-6 flex items-center gap-2 text-[12.5px] text-[var(--ms-muted)]"
        >
          <Loader2 class="w-4 h-4 animate-spin" style="color: var(--ms-accent)" />
          <span>正在获取热搜榜单…</span>
        </div>

        <div v-else-if="hotKeywords.length > 0" class="flex flex-wrap gap-2">
          <button
            v-for="kw in hotKeywords"
            :key="kw"
            class="h-[32px] px-3.5 rounded-full bg-[var(--ms-hover)] hover:bg-[var(--ms-press)] text-[12.5px] font-medium text-[var(--ms-text)] transition-colors"
            @click="pickHotKeyword(kw)"
          >
            {{ kw }}
          </button>
        </div>

        <p v-else class="text-[12.5px] text-[var(--ms-muted)] py-2">
          在顶部搜索框输入歌名、歌手或专辑名即可跨平台检索。
        </p>
      </div>
    </div>

    <!-- Search Results Table + Pagination -->
    <div v-else class="space-y-6">
      <MusicListTable
        :tracks="results"
        :loading="loading"
        empty-text="未找到相关歌曲，请尝试切换平台或更换关键词"
      />

      <div
        v-if="!loading && results.length > 0"
        class="flex items-center justify-center gap-3 pt-2"
      >
        <button
          :disabled="page <= 1"
          class="ms-pill-secondary h-8 px-3.5 text-[12px] disabled:opacity-35 disabled:cursor-not-allowed"
          @click="runSearch(page - 1)"
        >
          <ChevronLeft class="w-3.5 h-3.5" />
          <span>上一页</span>
        </button>
        <span class="text-[12px] text-[var(--ms-faint)] tnum px-1">
          第 {{ page }} / {{ allPage }} 页
        </span>
        <button
          :disabled="page >= allPage && appStore.searchSource !== 'all'"
          class="ms-pill-secondary h-8 px-3.5 text-[12px] disabled:opacity-35 disabled:cursor-not-allowed"
          @click="runSearch(page + 1)"
        >
          <span>下一页</span>
          <ChevronRight class="w-3.5 h-3.5" />
        </button>
      </div>
    </div>
  </div>
</template>
