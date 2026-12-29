<script setup lang="ts">
import PlaylistSurface from '@/components/PlaylistSurface.vue'
import { onUnmounted, ref, watch } from 'vue'
import { usePageRequests } from '@/core/pageRequests'
import { Play, Plus, Disc3, ChevronLeft, ChevronRight, Loader2 } from 'lucide-vue-next'
import MusicListTable from '@/components/MusicListTable.vue'
import { getSongListDetail, getSongListMeta, getSongLists, getSongListSorts } from '@/core/music'
import { useTrackPages } from '@/core/useTrackPages'
import { pushToast, setHeaderBackAction } from '@/core/store'
import {
  ONLINE_SOURCES,
  SOURCE_META,
  type OnlineSourceId,
  type SongListItem,
} from '@/types/lx'

const activeSource = ref<OnlineSourceId>('kw')
const scope = usePageRequests('discover')
let metaRequest = 0, listRequest = 0
const sortList = ref<Array<{ id: string; name: string }>>([])
const hotTags = ref<Array<{ id: string; name: string }>>([])
const activeSortId = ref('')
const activeTagId = ref('')
const page = ref(1)
const lists = ref<SongListItem[]>([])
const loading = ref(false)

// Detail drill-down state
const selectedList = ref<SongListItem | null>(null)
const { tracks: detailTracks, info: detailInfo, loading: detailLoading, hasMore, total, reset, load } = useTrackPages(() => scope.active.value)

async function loadMetaAndLists(source: OnlineSourceId) {
  if (!scope.active.value) return
  const current = scope.ticket(), request = ++metaRequest
  reset()
  activeSource.value = source
  selectedList.value = null
  lists.value = []
  sortList.value = []
  hotTags.value = []
  activeTagId.value = ''
  loading.value = true
  try {
    const sorts = await getSongListSorts(source)
    if (!current() || request !== metaRequest) return
    sortList.value = sorts
    activeSortId.value = sorts[0]?.id || ''
    // Classification comes from a separate request and needn't delay the first cards.
    void getSongListMeta(source).then((meta) => {
      if (current() && request === metaRequest) hotTags.value = meta.hotTags.slice(0, 14)
    }).catch(() => {})
    await fetchLists(1)
  } catch (err) {
    if (current() && request === metaRequest) pushToast('error', `加载歌单分类失败：${err instanceof Error ? err.message : String(err)}`)
  } finally {
    if (request === metaRequest) loading.value = false
  }
}

async function fetchLists(targetPage = 1) {
  if (!scope.active.value) return
  const current = scope.ticket(), request = ++listRequest
  loading.value = true
  page.value = targetPage
  try {
    const res = await getSongLists(
      activeSource.value,
      activeSortId.value,
      activeTagId.value,
      targetPage,
    )
    if (current() && request === listRequest) lists.value = res.list
  } catch (err) {
    if (current() && request === listRequest) pushToast('error', `加载推荐歌单失败：${err instanceof Error ? err.message : String(err)}`)
  } finally {
    if (request === listRequest) loading.value = false
  }
}

async function openListDetail(item: SongListItem, autoPlay = false) {
  if (!scope.active.value) return
  selectedList.value = item
  reset(pageNumber => getSongListDetail(item.source, item.id, pageNumber))
  await load(autoPlay ? 'play' : 'more')
}

watch(
  selectedList,
  (val) => {
    setHeaderBackAction(
      'discover',
      val
        ? {
            label: '返回发现',
            onBack: () => {
              reset()
              selectedList.value = null
            },
          }
        : null,
    )
  },
  { immediate: true },
)

watch(scope.active, active => {
  if (!active) return
  if (selectedList.value && !detailTracks.value.length) void load()
  else if (!sortList.value.length || (!selectedList.value && !lists.value.length)) void loadMetaAndLists(activeSource.value)
}, { immediate: true })

onUnmounted(() => {
  reset()
  setHeaderBackAction('discover', null)
})
</script>

<template>
  <PlaylistSurface v-if="selectedList" :key="selectedList.id" :cover="detailInfo.img || selectedList.img">
    <div class="relative min-h-full pt-[70px] pb-[112px]">

      <div class="relative z-10 px-8 lg:px-10 pt-2">
        <!-- Apple Music Playlist Hero -->
        <div class="flex flex-col sm:flex-row items-start sm:items-end gap-7 pb-8">
          <div
            class="w-[176px] h-[176px] rounded-[14px] overflow-hidden shrink-0 bg-[var(--ms-hover)] flex items-center justify-center"
            style="box-shadow: 0 18px 40px var(--ms-card-shade)"
          >
            <img
              v-if="detailInfo.img || selectedList.img"
              :src="detailInfo.img || selectedList.img"
              alt="cover"
              class="w-full h-full object-cover"
            />
            <Disc3 v-else class="w-12 h-12 text-[var(--ms-faint)]" />
          </div>

          <div class="min-w-0 flex-1 space-y-2.5">
            <div class="flex items-center gap-2 text-[11.5px] font-semibold uppercase tracking-[0.06em]">
              <span style="color: var(--ms-accent)">
                {{ SOURCE_META[selectedList.source].name }}
              </span>
              <span class="text-[var(--ms-faint)]">·</span>
              <span class="text-[var(--ms-faint)]">精选歌单</span>
              <template v-if="selectedList.play_count">
                <span class="text-[var(--ms-faint)]">·</span>
                <span class="text-[var(--ms-faint)] tnum">{{ selectedList.play_count }} 次播放</span>
              </template>
            </div>

            <h1
              class="ms-page-title text-[var(--ms-text)]"
            >
              {{ detailInfo.name || selectedList.name }}
            </h1>

            <p class="text-[13px] text-[var(--ms-muted)] line-clamp-2 max-w-2xl leading-relaxed">
              {{
                detailInfo.desc ||
                selectedList.desc ||
                `${SOURCE_META[selectedList.source].name} 编辑精选推荐歌单`
              }}
            </p>

            <div class="flex flex-wrap items-center gap-2.5 pt-2">
              <button
                :disabled="detailLoading || detailTracks.length === 0"
                class="ms-pill-primary h-9 px-5 text-[13px] disabled:opacity-45 disabled:cursor-not-allowed"
                @click="load('play')"
              >
                <Play class="w-3.5 h-3.5 fill-current" />
                <span>播放全部</span>
                <span v-if="detailTracks.length > 0" class="opacity-85 tnum">
                  ({{ total }})
                </span>
              </button>
              <button
                :disabled="detailLoading || detailTracks.length === 0"
                class="ms-pill-secondary h-9 px-4 text-[13px] disabled:opacity-45 disabled:cursor-not-allowed"
                @click="load('collect')"
              >
                <Plus class="w-4 h-4" />
                <span>收藏到歌单</span>
              </button>
            </div>
          </div>
        </div>

        <!-- Track Table -->
        <MusicListTable :tracks="detailTracks" :loading="detailLoading && !detailTracks.length" />
        <button v-if="hasMore && (!detailLoading || detailTracks.length)" class="ms-pill-secondary mx-auto mt-4 h-9 px-5 text-sm" :disabled="detailLoading" @click="load()">
          {{ detailLoading ? '加载中…' : '加载更多' }} {{ detailTracks.length }} / {{ total }}
        </button>
      </div>
    </div>

  </PlaylistSurface>
  <div v-else class="h-full overflow-y-auto select-none">
    <div class="pt-[74px] pb-[112px] px-8 lg:px-10 space-y-6">
      <!-- Editorial Heading -->
      <div class="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 class="ms-page-title text-[var(--ms-text)]">
            发现歌单
          </h1>
          <p class="text-[13px] text-[var(--ms-muted)] mt-1">
            汇集五大平台编辑精选与热门曲单
          </p>
        </div>

        <!-- Sort Segmented Control -->
        <div v-if="sortList.length > 0" class="ms-segmented">
          <button
            v-for="s in sortList"
            :key="s.id"
            class="ms-segmented-item"
            :data-active="activeSortId === s.id"
            @click="activeSortId = s.id; fetchLists(1)"
          >
            {{ s.name }}
          </button>
        </div>
      </div>

      <!-- Platform Pill Chips (MySpotify high-contrast inverted active chip) -->
      <div class="space-y-3">
        <div class="flex flex-wrap items-center gap-2">
          <button
            v-for="src in ONLINE_SOURCES"
            :key="src"
            class="h-[31px] px-3.5 rounded-full text-[12.5px] font-medium transition-all duration-150"
            :class="
              activeSource === src
                ? 'bg-[var(--ms-text)] text-[var(--ms-bg-solid)] font-semibold shadow-sm'
                : 'bg-[var(--ms-hover)] text-[var(--ms-muted)] hover:text-[var(--ms-text)] hover:bg-[var(--ms-press)]'
            "
            @click="loadMetaAndLists(src)"
          >
            {{ SOURCE_META[src].name }}
          </button>
        </div>

        <!-- Hot Tag Chips -->
        <div v-if="hotTags.length > 0" class="flex flex-wrap items-center gap-1.5">
          <button
            class="h-[26px] px-2.5 rounded-full text-[11.5px] font-medium transition-colors"
            :class="
              activeTagId === ''
                ? 'bg-[var(--ms-accent-soft)] font-semibold'
                : 'text-[var(--ms-muted)] hover:text-[var(--ms-text)] hover:bg-[var(--ms-hover)]'
            "
            :style="activeTagId === '' ? { color: 'var(--ms-accent)' } : undefined"
            @click="activeTagId = ''; fetchLists(1)"
          >
            全部标签
          </button>
          <button
            v-for="tag in hotTags"
            :key="tag.id"
            class="h-[26px] px-2.5 rounded-full text-[11.5px] font-medium transition-colors"
            :class="
              activeTagId === tag.id
                ? 'bg-[var(--ms-accent-soft)] font-semibold'
                : 'text-[var(--ms-muted)] hover:text-[var(--ms-text)] hover:bg-[var(--ms-hover)]'
            "
            :style="activeTagId === tag.id ? { color: 'var(--ms-accent)' } : undefined"
            @click="activeTagId = tag.id; fetchLists(1)"
          >
            {{ tag.name }}
          </button>
        </div>
      </div>

      <!-- Loading -->
      <div
        v-if="loading"
        class="py-24 flex flex-col items-center justify-center gap-3 text-[var(--ms-muted)]"
      >
        <Loader2 class="w-6 h-6 animate-spin" style="color: var(--ms-accent)" />
        <span class="text-[12.5px]">正在获取精选歌单…</span>
      </div>

      <!-- Empty -->
      <div
        v-else-if="lists.length === 0"
        class="py-24 text-center text-[13px] text-[var(--ms-muted)]"
      >
        暂无歌单数据，请尝试切换平台或标签
      </div>

      <!-- Apple Music Cover Cards Grid -->
      <div v-else class="space-y-8">
        <div
          class="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-x-5 gap-y-7"
        >
          <div
            v-for="item in lists"
            :key="item.id"
            class="group cursor-pointer"
            @click="openListDetail(item)"
          >
            <!-- Square Cover Artwork with Hover Lift & Accent Play Orb -->
            <div
              class="relative aspect-square rounded-[10px] overflow-hidden bg-[var(--ms-hover)] ms-cover-card-art"
            >
              <img
                v-if="item.img"
                :src="item.img"
                :alt="item.name"
                loading="lazy"
                class="w-full h-full object-cover"
              />
              <div v-else class="w-full h-full flex items-center justify-center">
                <Disc3 class="w-10 h-10 text-[var(--ms-faint)]" />
              </div>

              <!-- Subtle Play Count Badge -->
              <span
                v-if="item.play_count"
                class="absolute top-2 right-2 px-2 py-[2px] rounded-full text-[10px] font-semibold tnum bg-black/50 backdrop-blur-md text-white/95"
              >
                {{ item.play_count }}
              </span>

              <!-- MySpotify Hover Circular Accent Play Button -->
              <button
                class="absolute bottom-2.5 right-2.5 w-[38px] h-[38px] rounded-full text-white flex items-center justify-center opacity-0 translate-y-1.5 group-hover:opacity-100 group-hover:translate-y-0 transition-all duration-200 hover:scale-105 active:scale-95"
                style="
                  background: var(--ms-accent);
                  box-shadow: 0 6px 18px rgba(0, 0, 0, 0.36);
                "
                title="立即播放此歌单"
                @click.stop="openListDetail(item, true)"
              >
                <Play class="w-4 h-4 fill-current ml-0.5" />
              </button>
            </div>

            <!-- Card Typography -->
            <div class="mt-2.5 space-y-0.5 px-0.5">
              <div
                class="text-[13.5px] font-semibold text-[var(--ms-text)] line-clamp-2 leading-[1.35] group-hover:opacity-80 transition-opacity"
              >
                {{ item.name }}
              </div>
              <div
                v-if="item.author"
                class="text-[12px] text-[var(--ms-muted)] truncate"
              >
                {{ item.author }}
              </div>
            </div>
          </div>
        </div>

        <!-- Pagination -->
        <div class="flex items-center justify-center gap-3 pt-2">
          <button
            :disabled="page <= 1"
            class="ms-pill-secondary h-8 px-3.5 text-[12px] disabled:opacity-35 disabled:cursor-not-allowed"
            @click="fetchLists(page - 1)"
          >
            <ChevronLeft class="w-3.5 h-3.5" />
            <span>上一页</span>
          </button>
          <span class="text-[12px] text-[var(--ms-faint)] tnum px-1">第 {{ page }} 页</span>
          <button
            class="ms-pill-secondary h-8 px-3.5 text-[12px]"
            @click="fetchLists(page + 1)"
          >
            <span>下一页</span>
            <ChevronRight class="w-3.5 h-3.5" />
          </button>
        </div>
      </div>
    </div>
  </div>
</template>
