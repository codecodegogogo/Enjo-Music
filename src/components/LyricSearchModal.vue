<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { Check, Loader2, Music, Search, X } from 'lucide-vue-next'
import { fetchOnlineLyricPreview, lyricSearchKeyword, searchMusic } from '@/core/music'
import { hasUsableLyrics, parseLyrics, type LyricLine } from '@/core/lyric'
import { player } from '@/core/player'
import { pushToast, triggerGlobalSearch } from '@/core/store'
import type { LyricInfo, MusicInfo, SearchSourceId } from '@/types/lx'

const props = defineProps<{
  open: boolean
  music: MusicInfo | null
}>()

const emit = defineEmits<{
  close: []
}>()

const SOURCE_OPTIONS: Array<{ id: SearchSourceId; label: string }> = [
  { id: 'all', label: '全部' },
  { id: 'kw', label: '酷我' },
  { id: 'kg', label: '酷狗' },
  { id: 'tx', label: 'QQ音乐' },
  { id: 'wy', label: '网易云' },
  { id: 'mg', label: '咪咕' },
]

const keyword = ref('')
const activeSource = ref<SearchSourceId>('all')
const searching = ref(false)
const searchError = ref('')
const results = ref<MusicInfo[]>([])
const selectedMusic = ref<MusicInfo | null>(null)

const loadingPreview = ref(false)
const previewLyric = ref<LyricInfo>({ lyric: '' })
const previewLines = ref<LyricLine[]>([])

let searchToken = 0
let previewToken = 0

const hasValidPreview = computed(() => hasUsableLyrics(previewLyric.value))
const hasTranslation = computed(() => previewLines.value.some(line => line.translation))
const hasRomaji = computed(
  () => Boolean(previewLyric.value.rlyric && previewLyric.value.rlyric.trim().length > 0),
)

async function selectCandidate(item: MusicInfo) {
  selectedMusic.value = item
  const token = ++previewToken
  loadingPreview.value = true
  previewLyric.value = { lyric: '' }
  previewLines.value = []
  try {
    const info = await fetchOnlineLyricPreview(item)
    if (token !== previewToken) return
    previewLyric.value = info
    previewLines.value = parseLyrics(info)
  } catch {
    if (token !== previewToken) return
    previewLyric.value = { lyric: '' }
    previewLines.value = []
  } finally {
    if (token === previewToken) {
      loadingPreview.value = false
    }
  }
}

async function runSearch() {
  const q = keyword.value.trim()
  if (!q) {
    results.value = []
    selectedMusic.value = null
    previewLyric.value = { lyric: '' }
    previewLines.value = []
    return
  }

  const token = ++searchToken
  searching.value = true
  searchError.value = ''
  try {
    const res = await searchMusic(q, activeSource.value, 1, 24)
    if (token !== searchToken) return
    results.value = res.list
    if (res.list.length > 0) {
      void selectCandidate(res.list[0])
    } else {
      selectedMusic.value = null
      previewLyric.value = { lyric: '' }
      previewLines.value = []
    }
  } catch (err) {
    if (token !== searchToken) return
    searchError.value = err instanceof Error ? err.message : '搜索歌词失败，请稍后重试'
    results.value = []
  } finally {
    if (token === searchToken) {
      searching.value = false
    }
  }
}

function switchSource(src: SearchSourceId) {
  if (activeSource.value === src) return
  activeSource.value = src
  if (keyword.value.trim()) {
    void runSearch()
  }
}

function applySelectedLyric() {
  if (!hasValidPreview.value) return
  player.applyCustomLyric(previewLyric.value, true)
  const srcLabel =
    SOURCE_OPTIONS.find((s) => s.id === selectedMusic.value?.source)?.label ||
    selectedMusic.value?.source?.toUpperCase() ||
    ''
  const label = selectedMusic.value
    ? `${selectedMusic.value.name}${srcLabel ? ` (${srcLabel})` : ''}`
    : ''
  pushToast('success', label ? `已应用歌词：${label}` : '已应用新歌词')
  emit('close')
}

watch(
  [() => props.open, () => props.music?.id],
  ([isOpen]) => {
    searchToken++
    previewToken++
    searching.value = false
    loadingPreview.value = false
    results.value = []
    selectedMusic.value = null
    previewLyric.value = { lyric: '' }
    previewLines.value = []
    if (!isOpen) return
    searchError.value = ''
    activeSource.value = 'all'
    keyword.value = props.music ? lyricSearchKeyword(props.music) : ''
    if (keyword.value) void runSearch()
  },
)
</script>

<template>
  <Teleport to="body">
    <Transition
      enter-active-class="transition duration-200 ease-out"
      enter-from-class="opacity-0"
      enter-to-class="opacity-100"
      leave-active-class="transition duration-150 ease-in"
      leave-from-class="opacity-100"
      leave-to-class="opacity-0"
    >
      <div
        v-if="open"
        class="fixed inset-0 z-[75] flex items-center justify-center p-5 bg-black/62 backdrop-blur-md select-none"
        @click.self="emit('close')"
        @contextmenu.prevent
      >
        <div
          class="w-full max-w-[780px] max-h-[82vh] flex flex-col rounded-[18px] bg-[#17171d]/95 border border-white/[0.12] text-white shadow-[0_32px_90px_rgba(0,0,0,0.72)] overflow-hidden"
        >
          <!-- Header -->
          <div class="px-5 py-4 border-b border-white/[0.08] flex items-center justify-between gap-4 shrink-0">
            <div class="min-w-0">
              <h3 class="ms-dialog-title text-white flex items-center gap-2">
                <Search class="w-4 h-4 text-white/75" />
                搜索歌词
              </h3>
              <p v-if="music" class="text-[12px] text-white/48 truncate mt-0.5">
                当前播放：{{ music.name }} — {{ music.singer }}
              </p>
            </div>
            <button
              type="button"
              class="ms-player-tool ms-icon-btn ms-player-tool--overlay"
              title="关闭"
              @click="emit('close')"
             aria-label="关闭">
              <X class="w-4 h-4" />
            </button>
          </div>

          <!-- Search Input + Source Tabs -->
          <div class="px-5 pt-4 pb-3 border-b border-white/[0.08] space-y-3 shrink-0">
            <form class="flex items-center gap-2.5" @submit.prevent="runSearch">
              <div class="relative flex-1">
                <Search class="w-4 h-4 text-white/40 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  v-model="keyword"
                  type="text"
                  placeholder="输入歌名或歌手关键词搜索匹配歌词..."
                  class="w-full h-9 pl-9 pr-3 rounded-[10px] bg-white/[0.08] border border-white/[0.1] text-[13.5px] text-white placeholder:text-white/36 outline-none focus:border-white/30 focus:bg-white/[0.11] transition-colors select-text"
                  @contextmenu.stop
                />
              </div>
              <button
                type="submit"
                :disabled="searching || !keyword.trim()"
                class="h-9 px-4 rounded-[10px] text-[13px] font-semibold bg-white text-[#121216] hover:bg-white/90 disabled:opacity-45 transition-all flex items-center gap-1.5 shrink-0 cursor-pointer disabled:cursor-default"
              >
                <Loader2 v-if="searching" class="w-3.5 h-3.5 animate-spin" />
                <span>{{ searching ? '搜索中' : '搜索' }}</span>
              </button>
            </form>

            <div class="flex items-center gap-1.5 flex-wrap">
              <button
                v-for="src in SOURCE_OPTIONS"
                :key="src.id"
                type="button"
                class="h-7 px-3 rounded-full text-[12px] font-medium transition-all cursor-pointer"
                :class="
                  activeSource === src.id
                    ? 'bg-white/[0.2] text-white'
                    : 'bg-white/[0.06] text-white/58 hover:text-white/90 hover:bg-white/[0.11]'
                "
                @click="switchSource(src.id)"
              >
                {{ src.label }}
              </button>
            </div>
          </div>

          <!-- Two-Pane Results & Lyric Preview -->
          <div class="flex-1 min-h-0 grid grid-cols-1 md:grid-cols-[46%_54%] divide-y md:divide-y-0 md:divide-x divide-white/[0.08]">
            <!-- Left: Candidate Songs -->
            <div class="h-[360px] md:h-[400px] overflow-y-auto p-2.5 space-y-1">
              <div
                v-if="searching"
                class="h-full flex flex-col items-center justify-center gap-2 text-white/50 text-[13px]"
              >
                <Loader2 class="w-5 h-5 animate-spin" />
                <span>正在搜索候选歌曲...</span>
              </div>

              <div
                v-else-if="searchError"
                class="h-full flex flex-col items-center justify-center gap-2 px-4 text-center text-rose-300/85 text-[13px]"
              >
                <span>{{ searchError }}</span>
              </div>

              <div
                v-else-if="results.length === 0"
                class="h-full flex flex-col items-center justify-center gap-2 text-white/42 text-[13px]"
              >
                <Music class="w-7 h-7 opacity-45" />
                <span>暂无搜索结果，试试精简关键词</span>
              </div>

              <button
                v-for="item in results"
                v-else
                :key="item.id"
                type="button"
                class="w-full px-3 py-2.5 rounded-[10px] text-left transition-colors cursor-pointer flex items-start justify-between gap-2.5"
                :class="
                  selectedMusic?.id === item.id
                    ? 'bg-white/[0.15] ring-1 ring-white/[0.14]'
                    : 'hover:bg-white/[0.07]'
                "
                @click="selectCandidate(item)"
              >
                <div class="min-w-0 flex-1">
                  <div class="text-[13.5px] font-semibold text-white truncate">
                    {{ item.name }}
                  </div>
                  <div class="text-[12px] text-white/56 truncate mt-0.5">
                    <button type="button" class="hover:text-white focus-visible:text-white outline-none transition-colors cursor-pointer" :title="`搜索歌手：${item.singer}`" @click.stop="triggerGlobalSearch(item.singer)">{{ item.singer }}</button>
                    <span v-if="item.meta?.albumName" class="text-white/38">
                      · {{ item.meta.albumName }}
                    </span>
                  </div>
                </div>
                <div class="flex flex-col items-end gap-1 shrink-0 pt-0.5">
                  <span
                    class="px-1.5 py-[1px] rounded text-[10px] font-bold uppercase tracking-wider bg-white/[0.1] text-white/78"
                  >
                    {{ item.source.toUpperCase() }}
                  </span>
                  <span v-if="item.interval" class="text-[11px] tnum text-white/40">
                    {{ item.interval }}
                  </span>
                </div>
              </button>
            </div>

            <!-- Right: Live Lyric Preview -->
            <div class="h-[360px] md:h-[400px] flex flex-col min-h-0 bg-black/20">
              <div
                v-if="selectedMusic"
                class="px-4 py-2.5 border-b border-white/[0.06] flex items-center justify-between gap-2 shrink-0"
              >
                <div class="min-w-0">
                  <div class="text-[12.5px] font-semibold text-white/88 truncate">
                    {{ selectedMusic.name }}
                  </div>
                  <button type="button" class="block max-w-full text-[11px] text-white/46 truncate hover:text-white focus-visible:text-white outline-none transition-colors cursor-pointer" :title="`搜索歌手：${selectedMusic.singer}`" @click.stop="triggerGlobalSearch(selectedMusic.singer)">{{ selectedMusic.singer }}</button>
                </div>
                <div class="flex items-center gap-1.5 shrink-0">
                  <span
                    v-if="hasTranslation"
                    class="px-1.5 py-0.5 rounded text-[10px] font-semibold bg-emerald-400/18 text-emerald-300"
                  >
                    含翻译
                  </span>
                  <span
                    v-if="hasRomaji"
                    class="px-1.5 py-0.5 rounded text-[10px] font-semibold bg-sky-400/18 text-sky-300"
                  >
                    含音译
                  </span>
                  <span
                    v-if="previewLines.length > 0"
                    class="text-[11px] text-white/42 tnum"
                  >
                    {{ previewLines.length }} 行
                  </span>
                </div>
              </div>

              <div class="flex-1 min-h-0 overflow-y-auto px-4 py-3.5">
                <div
                  v-if="loadingPreview"
                  class="h-full flex flex-col items-center justify-center gap-2 text-white/50 text-[13px]"
                >
                  <Loader2 class="w-5 h-5 animate-spin" />
                  <span>正在加载歌词预览...</span>
                </div>

                <div
                  v-else-if="!selectedMusic"
                  class="h-full flex items-center justify-center text-white/40 text-[13px]"
                >
                  点击左侧歌曲以预览歌词内容
                </div>

                <div
                  v-else-if="previewLines.length === 0 && !previewLyric.lyric"
                  class="h-full flex flex-col items-center justify-center gap-1.5 text-center text-white/45 text-[13px] px-4"
                >
                  <span>该候选歌曲暂无可用歌词</span>
                  <span class="text-[11.5px] text-white/32">请切换其他平台或候选结果</span>
                </div>

                <div v-else-if="previewLines.length > 0" class="space-y-2.5 select-text">
                  <div v-for="(line, idx) in previewLines" :key="idx">
                    <div class="text-[13.5px] leading-relaxed text-white/88">
                      {{ line.text }}
                    </div>
                    <div v-if="line.translation" class="text-[12px] text-white/48 leading-snug mt-0.5">
                      {{ line.translation }}
                    </div>
                  </div>
                </div>

                <pre
                  v-else
                  class="text-[12.5px] leading-relaxed text-white/75 whitespace-pre-wrap font-sans select-text"
                >{{ previewLyric.lyric }}</pre>
              </div>
            </div>
          </div>

          <!-- Footer -->
          <div class="px-5 py-3.5 border-t border-white/[0.08] flex items-center justify-between gap-3 shrink-0 bg-white/[0.02]">
            <span class="text-[11.5px] text-white/42 truncate">
              应用后将立即替换当前歌曲歌词并自动保存到本地缓存
            </span>
            <div class="flex items-center gap-2 shrink-0">
              <button
                type="button"
                class="h-8 px-3.5 rounded-[9px] text-[12.5px] font-medium bg-white/[0.08] hover:bg-white/[0.14] text-white/82 transition-colors cursor-pointer"
                @click="emit('close')"
              >
                取消
              </button>
              <button
                type="button"
                :disabled="!hasValidPreview || loadingPreview"
                class="h-8 px-4 rounded-[9px] text-[12.5px] font-semibold bg-white text-[#121216] hover:bg-white/90 disabled:opacity-40 transition-all flex items-center gap-1.5 cursor-pointer disabled:cursor-default"
                @click="applySelectedLyric"
              >
                <Check class="w-3.5 h-3.5" />
                应用此歌词
              </button>
            </div>
          </div>
        </div>
      </div>
    </Transition>
  </Teleport>
</template>
