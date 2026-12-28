<script setup lang="ts">
import { computed, onUnmounted, ref, watch } from 'vue'
import { Flame, History, Loader2, RefreshCw, Search, Trash2, X } from 'lucide-vue-next'
import { getHotSearch, getSearchTips } from '@/core/music'
import {
  appStore,
  clearSearchHistory,
  removeSearchHistoryItem,
} from '@/core/store'
import {
  ONLINE_SOURCES,
  SOURCE_META,
  type OnlineSourceId,
  type SearchSourceId,
} from '@/types/lx'

const props = defineProps<{
  open: boolean
  query: string
  activeIndex: number
}>()

const emit = defineEmits<{
  select: [keyword: string]
  'update:activeIndex': [index: number]
  suggestionsChange: [items: string[]]
}>()

const sourceTabs: Array<{ id: SearchSourceId; label: string }> = [
  { id: 'all', label: '聚合' },
  ...ONLINE_SOURCES.map((id) => ({
    id,
    label: SOURCE_META[id].name.replace(/音乐$/, ''),
  })),
]

const HOT_CACHE_TTL_MS = 5 * 60 * 1000
const hotCache = new Map<OnlineSourceId, { list: string[]; ts: number }>()

const hotKeywords = ref<string[]>([])
const hotLoading = ref(false)
const tipKeywords = ref<string[]>([])
const tipLoading = ref(false)

let hotReqSeq = 0
let tipReqSeq = 0
let tipDebounceTimer: ReturnType<typeof setTimeout> | null = null

const trimmedQuery = computed(() => props.query.trim())

const activeHotSource = computed<OnlineSourceId>(() =>
  appStore.searchSource === 'all' ? 'kw' : (appStore.searchSource as OnlineSourceId),
)

const matchedHistory = computed(() => {
  const q = trimmedQuery.value.toLowerCase()
  if (!q) return []
  return appStore.searchHistory
    .filter((item) => item.toLowerCase().includes(q) && item.toLowerCase() !== q)
    .slice(0, 3)
})

interface SuggestionItem {
  text: string
  kind: 'direct' | 'history' | 'tip'
}

const suggestionItems = computed<SuggestionItem[]>(() => {
  const q = trimmedQuery.value
  if (!q) return []

  const items: SuggestionItem[] = [{ text: q, kind: 'direct' }]
  const seen = new Set<string>([q.toLowerCase()])

  for (const h of matchedHistory.value) {
    const key = h.toLowerCase()
    if (!seen.has(key)) {
      seen.add(key)
      items.push({ text: h, kind: 'history' })
    }
  }

  for (const tip of tipKeywords.value) {
    const key = tip.toLowerCase()
    if (!seen.has(key)) {
      seen.add(key)
      items.push({ text: tip, kind: 'tip' })
    }
  }

  return items
})

watch(
  suggestionItems,
  (items) => {
    emit(
      'suggestionsChange',
      items.map((i) => i.text),
    )
    if (props.activeIndex >= items.length) {
      emit('update:activeIndex', -1)
    }
  },
  { immediate: true },
)

async function loadHotKeywords(force = false) {
  if (!props.open) return
  const src = activeHotSource.value
  if (!force) {
    const cached = hotCache.get(src)
    if (cached && Date.now() - cached.ts < HOT_CACHE_TTL_MS && cached.list.length > 0) {
      hotKeywords.value = cached.list
      hotLoading.value = false
      return
    }
  }

  const seq = ++hotReqSeq
  hotLoading.value = true
  try {
    const list = await getHotSearch(src)
    if (seq !== hotReqSeq || !props.open) return
    hotKeywords.value = list
    if (list.length > 0) {
      hotCache.set(src, { list, ts: Date.now() })
    }
  } catch {
    if (seq !== hotReqSeq) return
    hotKeywords.value = []
  } finally {
    if (seq === hotReqSeq) {
      hotLoading.value = false
    }
  }
}

function scheduleLoadTips(keyword: string) {
  if (tipDebounceTimer) {
    clearTimeout(tipDebounceTimer)
    tipDebounceTimer = null
  }
  const q = keyword.trim()
  if (!q) {
    tipReqSeq += 1
    tipKeywords.value = []
    tipLoading.value = false
    return
  }

  tipLoading.value = true
  tipDebounceTimer = setTimeout(async () => {
    if (!props.open) return
    const seq = ++tipReqSeq
    try {
      const list = await getSearchTips(q, appStore.searchSource)
      if (seq !== tipReqSeq || !props.open) return
      tipKeywords.value = list
    } catch {
      if (seq !== tipReqSeq) return
      tipKeywords.value = []
    } finally {
      if (seq === tipReqSeq) {
        tipLoading.value = false
      }
    }
  }, 180)
}

function selectSource(src: SearchSourceId) {
  if (appStore.searchSource === src) return
  appStore.searchSource = src
}

function splitHighlight(text: string, keyword: string): Array<{ part: string; match: boolean }> {
  const q = keyword.trim()
  if (!q) return [{ part: text, match: false }]
  const lowerText = text.toLowerCase()
  const lowerQ = q.toLowerCase()
  const idx = lowerText.indexOf(lowerQ)
  if (idx < 0) return [{ part: text, match: false }]

  const segments: Array<{ part: string; match: boolean }> = []
  if (idx > 0) segments.push({ part: text.slice(0, idx), match: false })
  segments.push({ part: text.slice(idx, idx + q.length), match: true })
  if (idx + q.length < text.length) {
    segments.push({ part: text.slice(idx + q.length), match: false })
  }
  return segments
}

function stopRequests() {
  hotReqSeq++; tipReqSeq++
  if (tipDebounceTimer) clearTimeout(tipDebounceTimer)
  tipDebounceTimer = null
  hotLoading.value = false; tipLoading.value = false
}
onUnmounted(stopRequests)

watch(
  () => props.open,
  (isOpen) => {
    if (!isOpen) { stopRequests(); return }
    if (trimmedQuery.value) {
      scheduleLoadTips(trimmedQuery.value)
    } else {
      void loadHotKeywords(false)
    }
  },
  { immediate: true },
)

watch(trimmedQuery, (q) => {
  if (!props.open) return
  if (q) {
    scheduleLoadTips(q)
  } else {
    scheduleLoadTips('')
    void loadHotKeywords(false)
  }
})

watch(
  () => appStore.searchSource,
  () => {
    if (!props.open) return
    if (trimmedQuery.value) {
      scheduleLoadTips(trimmedQuery.value)
    } else {
      void loadHotKeywords(false)
    }
  },
)
</script>

<template>
  <Transition name="popover-pop">
    <div
      v-if="open"
      data-search-popover="true"
      class="absolute top-[calc(100%+8px)] left-1/2 -translate-x-1/2 w-[360px] max-w-[calc(100vw-268px)] max-h-[min(520px,calc(100vh-146px))] rounded-[14px] ms-popover-panel backdrop-blur-2xl flex flex-col overflow-hidden z-40 select-none"
    >
      <!-- Platform Filter Strip -->
      <div
        class="px-3.5 pt-3 pb-2.5 border-b border-[var(--ms-hairline)] shrink-0 flex items-center gap-1.5 flex-wrap"
      >
        <button
          v-for="tab in sourceTabs"
          :key="tab.id"
          type="button"
          class="h-[25px] px-2.5 rounded-full text-[11.5px] font-medium transition-all duration-120"
          :class="
            appStore.searchSource === tab.id
              ? 'bg-[var(--ms-text)] text-[var(--ms-bg-solid)] font-semibold'
              : 'bg-[var(--ms-hover)] text-[var(--ms-muted)] hover:text-[var(--ms-text)] hover:bg-[var(--ms-press)]'
          "
          @mousedown.prevent
          @click="selectSource(tab.id)"
        >
          {{ tab.label }}
        </button>
      </div>

      <!-- Scrollable Body -->
      <div class="flex-1 min-h-0 overflow-y-auto overscroll-contain">
        <!-- Mode A: Live Search Suggestions when typing -->
        <div v-if="trimmedQuery" class="p-2 space-y-0.5">
          <button
            v-for="(item, idx) in suggestionItems"
            :key="`${item.kind}-${item.text}`"
            type="button"
            class="w-full h-[36px] px-2.5 rounded-[9px] flex items-center gap-2.5 text-left text-[12.5px] transition-colors"
            :class="
              activeIndex === idx
                ? 'bg-[var(--ms-press)] text-[var(--ms-text)]'
                : 'text-[var(--ms-text)]/90 hover:bg-[var(--ms-hover)]'
            "
            @mouseenter="emit('update:activeIndex', idx)"
            @mousedown.prevent
            @click="emit('select', item.text)"
          >
            <History
              v-if="item.kind === 'history'"
              class="w-3.5 h-3.5 text-[var(--ms-faint)] shrink-0"
            />
            <Search
              v-else
              class="w-3.5 h-3.5 shrink-0"
              :style="{ color: item.kind === 'direct' ? 'var(--ms-accent)' : 'var(--ms-faint)' }"
            />

            <span v-if="item.kind === 'direct'" class="truncate flex-1 min-w-0">
              <span class="text-[var(--ms-muted)]">搜索</span>
              <span class="font-semibold text-[var(--ms-text)] ml-1">“{{ item.text }}”</span>
            </span>

            <span v-else class="truncate flex-1 min-w-0">
              <template
                v-for="(seg, sIdx) in splitHighlight(item.text, trimmedQuery)"
                :key="sIdx"
              >
                <span
                  v-if="seg.match"
                  class="font-semibold"
                  style="color: var(--ms-accent)"
                >{{ seg.part }}</span>
                <span v-else>{{ seg.part }}</span>
              </template>
            </span>

            <span
              v-if="item.kind === 'history'"
              class="text-[10.5px] text-[var(--ms-faint)] shrink-0"
            >
              历史
            </span>
          </button>

          <div
            v-if="tipLoading"
            class="px-2.5 py-2.5 flex items-center gap-2 text-[11.5px] text-[var(--ms-faint)]"
          >
            <Loader2 class="w-3.5 h-3.5 animate-spin" style="color: var(--ms-accent)" />
            <span>正在匹配相关搜索…</span>
          </div>
        </div>

        <!-- Mode B: Empty Query -> Search History + Ranked Hot Search Board -->
        <div v-else class="py-3 space-y-3.5">
          <!-- Search History -->
          <div v-if="appStore.searchHistory.length > 0" class="px-3.5 space-y-2">
            <div class="flex items-center justify-between">
              <div class="flex items-center gap-1.5">
                <History class="w-3.5 h-3.5 text-[var(--ms-muted)]" />
                <span class="text-[12px] font-semibold text-[var(--ms-muted)]">搜索历史</span>
              </div>
              <button
                type="button"
                class="w-6 h-6 rounded-md flex items-center justify-center text-[var(--ms-faint)] hover:text-[var(--ms-accent)] hover:bg-[var(--ms-hover)] transition-colors"
                title="清空搜索历史"
                @mousedown.prevent
                @click="clearSearchHistory"
              >
                <Trash2 class="w-3.5 h-3.5" />
              </button>
            </div>

            <div class="flex flex-wrap gap-1.5">
              <div
                v-for="kw in appStore.searchHistory.slice(0, 12)"
                :key="kw"
                class="group inline-flex items-center h-[27px] pl-2.5 pr-1 rounded-full bg-[var(--ms-hover)] hover:bg-[var(--ms-press)] text-[12px] text-[var(--ms-text)] transition-colors max-w-full"
              >
                <button
                  type="button"
                  class="pr-1 truncate max-w-[150px]"
                  @mousedown.prevent
                  @click="emit('select', kw)"
                >
                  {{ kw }}
                </button>
                <button
                  type="button"
                  class="w-4 h-4 rounded-full flex items-center justify-center text-[var(--ms-faint)] hover:text-[var(--ms-text)] opacity-60 group-hover:opacity-100 transition-opacity shrink-0"
                  title="移除"
                  @mousedown.prevent
                  @click.stop="removeSearchHistoryItem(kw)"
                >
                  <X class="w-2.5 h-2.5" />
                </button>
              </div>
            </div>
          </div>

          <div
            v-if="appStore.searchHistory.length > 0"
            class="mx-3.5 h-px bg-[var(--ms-hairline)]"
          />

          <!-- Hot Search Ranked List -->
          <div class="space-y-1">
            <div class="px-3.5 pb-1 flex items-center justify-between">
              <div class="flex items-center gap-1.5">
                <Flame class="w-3.5 h-3.5" style="color: var(--ms-accent)" />
                <span class="text-[12px] font-semibold text-[var(--ms-muted)]">热搜榜</span>
              </div>
              <button
                type="button"
                class="w-6 h-6 rounded-md flex items-center justify-center text-[var(--ms-faint)] hover:text-[var(--ms-text)] hover:bg-[var(--ms-hover)] transition-colors"
                title="刷新热搜"
                @mousedown.prevent
                @click="loadHotKeywords(true)"
              >
                <RefreshCw
                  class="w-3.5 h-3.5"
                  :class="hotLoading ? 'animate-spin' : ''"
                />
              </button>
            </div>

            <div
              v-if="hotLoading && hotKeywords.length === 0"
              class="px-4 py-8 flex items-center justify-center gap-2 text-[12px] text-[var(--ms-muted)]"
            >
              <Loader2 class="w-4 h-4 animate-spin" style="color: var(--ms-accent)" />
              <span>加载热搜榜…</span>
            </div>

            <div v-else-if="hotKeywords.length > 0" class="px-1.5">
              <button
                v-for="(kw, idx) in hotKeywords"
                :key="`${activeHotSource}-${kw}-${idx}`"
                type="button"
                class="group w-full h-[38px] px-2.5 rounded-[9px] flex items-center gap-2.5 text-left hover:bg-[var(--ms-hover)] active:bg-[var(--ms-press)] transition-colors"
                @mousedown.prevent
                @click="emit('select', kw)"
              >
                <span
                  class="w-5 text-center text-[13px] tnum shrink-0"
                  :class="idx < 3 ? 'font-bold' : 'font-semibold text-[var(--ms-faint)]'"
                  :style="idx < 3 ? { color: 'var(--ms-accent)' } : undefined"
                >
                  {{ idx + 1 }}
                </span>

                <span
                  class="flex-1 min-w-0 truncate text-[13px] text-[var(--ms-text)]"
                  :class="idx < 3 ? 'font-semibold' : 'font-normal'"
                >
                  {{ kw }}
                </span>

                <span
                  v-if="idx === 0"
                  class="px-1.5 py-[1px] rounded text-[10px] font-bold tracking-wide shrink-0"
                  style="background: var(--ms-accent-soft); color: var(--ms-accent)"
                >
                  HOT
                </span>

                <Search
                  class="w-3.5 h-3.5 text-[var(--ms-faint)] opacity-0 group-hover:opacity-100 transition-opacity shrink-0"
                />
              </button>
            </div>

            <div
              v-else
              class="px-4 py-8 text-center text-[12px] text-[var(--ms-faint)]"
            >
              暂无热搜数据
            </div>
          </div>
        </div>
      </div>
    </div>
  </Transition>
</template>
