<script setup lang="ts">
import { computed, nextTick, onUnmounted, ref, watch } from 'vue'
import {
  Compass,
  Sparkles,
  ChartColumn,
  Trophy,
  HardDrive,
  Download,
  ListMusic,
  Heart,
  Disc3,
  Plus,
  Settings,
  Monitor,
  Moon,
  Sun,
  Radio,
  Check,
  X,
  Clock,
  AlertCircle,
  ChevronRight,
} from 'lucide-vue-next'
import appIcon from '@/assets/app-icon.png'
import PlaylistPulse from '@/components/PlaylistPulse.vue'
import GlassLayer from '@/components/liquid-glass/GlassLayer.vue'
import type { GlassOptics } from '@/components/liquid-glass/glass-layer'
import { userApi } from '@/shims/store-bridge'
import {
  appStore,
  createPlaylist,
  dismissPersistentNotice,
  loadPlaylistMusics,
  openSettingsTab,
  setThemeMode,
  type NavTab,
  type ThemeMode,
} from '@/core/store'

const THEME_ORDER: ThemeMode[] = ['auto', 'dark', 'light']

const THEME_META: Record<ThemeMode, { label: string; nextHint: string; icon: any }> = {
  auto: { label: '跟随系统', nextHint: '点击切换深色', icon: Monitor },
  dark: { label: '深色模式', nextHint: '点击切换浅色', icon: Moon },
  light: { label: '浅色模式', nextHint: '点击跟随系统', icon: Sun },
}

const isLiquidGlass = computed(() => appStore.uiStyle === 'liquid-glass')
const utilityHostRef = ref<HTMLElement | null>(null)
const sourceHostRef = ref<HTMLElement | null>(null)
let glassRefreshTimer: ReturnType<typeof setTimeout> | null = null

const SIDEBAR_PILL_OPTICS: GlassOptics = {
  outlineColor: '#000000',
  outlineAlpha: 0.09,
  outlineWidth: 0.75,
  refraction: 0.4,
  bendDepth: 0.62,
  dispersion: 0.05,
  inner: 0.16,
  reflection: 0.2,
  caustic: 0.11,
  rim: 0.54,
  mirror: 0.15,
  saturation: 1.22,
  shadow: 0.85,
  shadowSoftness: 2.1,
  shadowOffset: 0.85,
  shadowFlush: true,
  dark: {
    tint: 0.74,
    outlineColor: '#ffffff',
    outlineAlpha: 0.13,
  },
}

const creatingList = ref(false)
const newListName = ref('')
const newListInput = ref<HTMLInputElement | null>(null)
const showThemeHint = ref(false)
let themeHintTimer: ReturnType<typeof setTimeout> | null = null

function refreshSidebarGlass() {
  if (!isLiquidGlass.value) return
  const trigger = () => {
    utilityHostRef.value?.dispatchEvent(new Event('glass-measure'))
    sourceHostRef.value?.dispatchEvent(new Event('glass-measure'))
  }
  void nextTick(trigger)
  if (glassRefreshTimer) clearTimeout(glassRefreshTimer)
  glassRefreshTimer = setTimeout(() => {
    glassRefreshTimer = null
    trigger()
  }, 160)
}

watch(
  () => [appStore.resolvedTheme, appStore.vibrancy, appStore.uiStyle, appStore.showSidebarSource],
  () => {
    refreshSidebarGlass()
  },
)

const currentThemeMeta = computed(() => THEME_META[appStore.theme] || THEME_META.auto)

const activeDownloadCount = computed(
  () =>
    appStore.downloads.filter((d) => !d.isComplate && (d.status === 'run' || d.status === 'waiting'))
      .length,
)

const activeSourceName = computed(() => {
  if (appStore.userApiLoading) return '加载音源…'
  if (userApi.status) {
    return (
      appStore.userApiList.find((u) => u.id === appStore.activeUserApiId)?.name || '自定义音源'
    )
  }
  return '配置音源'
})

const primaryNav: Array<{ id: 'recommend' | 'discover' | 'leaderboard'; label: string; icon: any }> = [
  { id: 'recommend', label: '猜你想听', icon: Sparkles },
  { id: 'discover', label: '发现歌单', icon: Compass },
  { id: 'leaderboard', label: '排行榜', icon: Trophy },
]

function isSidebarItemVisible(
  id: 'recommend' | 'statistics' | 'discover' | 'leaderboard' | 'love' | 'recent' | 'local' | 'default',
) {
  return !appStore.sidebarHideItems.includes(id)
}

const visiblePrimaryNav = computed(() =>
  primaryNav.filter((item) => isSidebarItemVisible(item.id)),
)

async function cycleTheme() {
  const idx = THEME_ORDER.indexOf(appStore.theme)
  const next = THEME_ORDER[(idx + 1) % THEME_ORDER.length]
  await setThemeMode(next)
  showThemeHint.value = true
  if (themeHintTimer) clearTimeout(themeHintTimer)
  themeHintTimer = setTimeout(() => {
    showThemeHint.value = false
  }, 1400)
}

onUnmounted(() => {
  if (themeHintTimer) clearTimeout(themeHintTimer)
  if (glassRefreshTimer) clearTimeout(glassRefreshTimer)
})

function selectTab(tab: NavTab) {
  appStore.activeTab = tab
}

async function openPlaylist(id: string) {
  appStore.activeTab = 'playlist'
  await loadPlaylistMusics(id)
}

async function startCreateList() {
  creatingList.value = true
  newListName.value = ''
  await nextTick()
  newListInput.value?.focus()
}

async function confirmCreateList() {
  const name = newListName.value.trim()
  if (name) {
    await createPlaylist(name)
  }
  creatingList.value = false
  newListName.value = ''
}

function cancelCreateList() {
  creatingList.value = false
  newListName.value = ''
}
</script>

<template>
  <aside
    class="w-[232px] shrink-0 h-full flex flex-col select-none"
    style="background: var(--ms-sidebar)"
  >
    <!-- Top Drag Brand Strip -->
    <div
      data-tauri-drag-region
      class="h-[56px] px-4 shrink-0 flex items-center gap-2.5"
    >
      <img
        :src="appIcon"
        alt="Enjo Music"
        class="w-[26px] h-[26px] rounded-[7px] object-contain shrink-0 pointer-events-none"
      />
      <div class="min-w-0 flex items-baseline gap-1.5 pointer-events-none">
        <span class="text-[14.5px] font-bold tracking-[-0.02em] text-[var(--ms-text)]">
          Enjo Music
        </span>
      </div>
    </div>

    <!-- Scrollable Navigation & Playlists -->
    <div class="flex-1 min-h-0 overflow-y-auto px-2.5 pb-3 space-y-5">
      <!-- Primary Browse Nav -->
      <nav v-if="visiblePrimaryNav.length > 0" class="space-y-0.5">
        <button
          v-for="item in visiblePrimaryNav"
          :key="item.id"
          class="w-full h-[38px] px-2 rounded-[8px] flex items-center justify-between gap-2 text-[13px] font-medium transition-colors duration-120"
          :class="
            appStore.activeTab === item.id
              ? 'bg-[var(--ms-press)] text-[var(--ms-text)]'
              : 'text-[var(--ms-text)]/85 hover:bg-[var(--ms-hover)] hover:text-[var(--ms-text)]'
          "
          @click="selectTab(item.id)"
        >
          <span class="flex items-center gap-2.5 min-w-0">
            <span
              class="w-6 h-6 rounded-[6px] shrink-0 flex items-center justify-center bg-[var(--ms-press)]"
            >
              <component
                :is="item.icon"
                class="w-3.5 h-3.5 transition-colors"
                :style="{
                  color: appStore.activeTab === item.id ? 'var(--ms-accent)' : 'var(--ms-muted)',
                }"
              />
            </span>
            <span class="truncate">{{ item.label }}</span>
          </span>
        </button>
      </nav>

      <div
        v-if="isSidebarItemVisible('recent') || isSidebarItemVisible('local') || isSidebarItemVisible('statistics')"
        class="space-y-0.5"
      >
        <h2 class="px-2.5 pb-1 text-[11px] font-semibold tracking-[0.02em] text-[var(--ms-faint)]">资料库</h2>
        <!-- Recently Played -->
        <button
          v-if="isSidebarItemVisible('recent')"
          class="w-full h-[38px] px-2 rounded-[8px] flex items-center justify-between gap-2 text-[13px] font-medium transition-colors duration-120"
          :class="
            appStore.activeTab === 'recent'
              ? 'bg-[var(--ms-press)] text-[var(--ms-text)]'
              : 'text-[var(--ms-text)]/85 hover:bg-[var(--ms-hover)] hover:text-[var(--ms-text)]'
          "
          @click="selectTab('recent')"
        >
          <span class="flex items-center gap-2.5 min-w-0">
            <span
              class="w-6 h-6 rounded-[6px] shrink-0 flex items-center justify-center bg-[var(--ms-press)]"
            >
              <Clock
                class="w-3.5 h-3.5"
                :style="{
                  color: appStore.activeTab === 'recent' ? 'var(--ms-accent)' : 'var(--ms-muted)',
                }"
              />
            </span>
            <span class="truncate">最近收听</span>
          </span>
          <span class="text-[11px] text-[var(--ms-faint)] tnum pr-0.5">
            {{ appStore.recentPlays.length }}
          </span>
        </button>

        <!-- Local Music -->
        <button
          v-if="isSidebarItemVisible('local')"
          class="w-full h-[38px] px-2 rounded-[8px] flex items-center justify-between gap-2 text-[13px] font-medium transition-colors duration-120"
          :class="
            appStore.activeTab === 'local'
              ? 'bg-[var(--ms-press)] text-[var(--ms-text)]'
              : 'text-[var(--ms-text)]/85 hover:bg-[var(--ms-hover)] hover:text-[var(--ms-text)]'
          "
          @click="selectTab('local')"
        >
          <span class="flex items-center gap-2.5 min-w-0">
            <span
              class="w-6 h-6 rounded-[6px] shrink-0 flex items-center justify-center bg-[var(--ms-press)]"
            >
              <HardDrive
                class="w-3.5 h-3.5"
                :style="{
                  color: appStore.activeTab === 'local' ? 'var(--ms-accent)' : 'var(--ms-muted)',
                }"
              />
            </span>
            <span class="truncate">本地音乐</span>
          </span>
          <span class="text-[11px] text-[var(--ms-faint)] tnum pr-0.5">
            {{ appStore.localMusics.length }}
          </span>
        </button>

        <button
          v-if="isSidebarItemVisible('statistics')"
          class="w-full h-[38px] px-2 rounded-[8px] flex items-center gap-2.5 text-[13px] font-medium transition-colors"
          :class="appStore.activeTab === 'statistics' ? 'bg-[var(--ms-press)] text-[var(--ms-text)]' : 'text-[var(--ms-text)]/85 hover:bg-[var(--ms-hover)]'"
          @click="selectTab('statistics')"
        >
          <span class="w-6 h-6 rounded-[6px] flex items-center justify-center bg-[var(--ms-press)]">
            <ChartColumn class="w-3.5 h-3.5" :style="{ color: appStore.activeTab === 'statistics' ? 'var(--ms-accent)' : 'var(--ms-muted)' }" />
          </span>
          听歌统计
        </button>
      </div>

      <!-- My Playlists -->
      <div class="space-y-0.5">
        <div class="flex items-center justify-between px-2.5 pb-1">
          <span class="text-[11px] font-semibold tracking-[0.02em] text-[var(--ms-faint)]">
            歌单
          </span>
          <button
            class="ms-icon-btn w-6 h-6 text-[var(--ms-muted)] hover:text-[var(--ms-text)]"
            title="新建歌单"
            @click="startCreateList"
          >
            <Plus class="w-3.5 h-3.5" />
          </button>
        </div>

        <!-- Loved Songs (Apple Music / MySpotify Heart Artwork Tile) -->
        <button
          v-if="isSidebarItemVisible('love')"
          class="w-full h-[38px] px-2 rounded-[8px] flex items-center justify-between gap-2 text-[13px] font-medium transition-colors duration-120"
          :class="
            appStore.activeTab === 'playlist' && appStore.activeListId === 'love'
              ? 'bg-[var(--ms-press)] text-[var(--ms-text)]'
              : 'text-[var(--ms-text)]/85 hover:bg-[var(--ms-hover)] hover:text-[var(--ms-text)]'
          "
          @click="openPlaylist('love')"
        >
          <span class="flex items-center gap-2.5 min-w-0">
            <span
              class="w-6 h-6 rounded-[6px] shrink-0 flex items-center justify-center shadow-sm"
              style="background: linear-gradient(135deg, #ff5468 0%, #d91c3d 100%)"
            >
              <Heart class="w-3 h-3 text-white fill-white" />
            </span>
            <span class="truncate">我的收藏</span>
          </span>
          <span class="flex items-center gap-1.5">
            <PlaylistPulse list-id="love" />
            <span class="text-[11px] text-[var(--ms-faint)] tnum pr-0.5">
              {{ appStore.listCounts['love'] || 0 }}
            </span>
          </span>
        </button>

        <!-- Default Audition List -->
        <button
          v-if="isSidebarItemVisible('default')"
          class="w-full h-[38px] px-2 rounded-[8px] flex items-center justify-between gap-2 text-[13px] font-medium transition-colors duration-120"
          :class="
            appStore.activeTab === 'playlist' && appStore.activeListId === 'default'
              ? 'bg-[var(--ms-press)] text-[var(--ms-text)]'
              : 'text-[var(--ms-text)]/85 hover:bg-[var(--ms-hover)] hover:text-[var(--ms-text)]'
          "
          @click="openPlaylist('default')"
        >
          <span class="flex items-center gap-2.5 min-w-0">
            <span
              class="w-6 h-6 rounded-[6px] shrink-0 flex items-center justify-center bg-[var(--ms-press)]"
            >
              <Disc3
                class="w-3.5 h-3.5"
                :style="{
                  color:
                    appStore.activeTab === 'playlist' && appStore.activeListId === 'default'
                      ? 'var(--ms-accent)'
                      : 'var(--ms-muted)',
                }"
              />
            </span>
            <span class="truncate">试听列表</span>
          </span>
          <span class="flex items-center gap-1.5">
            <PlaylistPulse list-id="default" />
            <span class="text-[11px] text-[var(--ms-faint)] tnum pr-0.5">
              {{ appStore.listCounts['default'] || 0 }}
            </span>
          </span>
        </button>

        <!-- Inline New Playlist Input -->
        <div
          v-if="creatingList"
          class="flex items-center gap-1 px-2 py-1.5 rounded-[9px] bg-[var(--ms-bg-solid)] border border-[var(--ms-accent)]/60 ring-[2px] ring-[var(--ms-accent-ring)] my-1"
        >
          <input
            ref="newListInput"
            v-model="newListName"
            type="text"
            placeholder="输入歌单名称..."
            class="w-full min-w-0 bg-transparent text-[12.5px] text-[var(--ms-text)] placeholder:text-[var(--ms-faint)] outline-none"
            @keydown.enter="confirmCreateList"
            @keydown.esc="cancelCreateList"
          />
          <button
            class="p-1 rounded-md hover:bg-[var(--ms-hover)]"
            style="color: var(--ms-accent)"
            title="确认"
            @click="confirmCreateList"
          >
            <Check class="w-3.5 h-3.5" />
          </button>
          <button
            class="p-1 rounded-md text-[var(--ms-muted)] hover:bg-[var(--ms-hover)]"
            title="取消"
            @click="cancelCreateList"
          >
            <X class="w-3.5 h-3.5" />
          </button>
        </div>

        <!-- Custom User Playlists -->
        <div
          v-for="list in appStore.userLists"
          :key="list.id"
          class="group h-[38px] px-2 rounded-[8px] flex items-center justify-between gap-2 text-[13px] font-medium transition-colors duration-120 cursor-pointer"
          :class="
            appStore.activeTab === 'playlist' && appStore.activeListId === list.id
              ? 'bg-[var(--ms-press)] text-[var(--ms-text)]'
              : 'text-[var(--ms-text)]/85 hover:bg-[var(--ms-hover)] hover:text-[var(--ms-text)]'
          "
          @click="openPlaylist(list.id)"
        >
          <span class="flex items-center gap-2.5 min-w-0">
            <span
              class="w-6 h-6 rounded-[6px] shrink-0 overflow-hidden flex items-center justify-center bg-[var(--ms-hover)] border border-[var(--ms-hairline)]"
            >
              <img
                v-if="appStore.playlistCovers[list.id]"
                :src="appStore.playlistCovers[list.id]"
                alt=""
                class="w-full h-full object-cover"
                referrerpolicy="no-referrer"
              />
              <span
                v-else-if="(appStore.playlistAutoCovers[list.id]?.length || 0) >= 4"
                class="w-full h-full grid grid-cols-2 grid-rows-2"
              >
                <img
                  v-for="(pic, idx) in appStore.playlistAutoCovers[list.id]"
                  :key="idx"
                  :src="pic"
                  alt=""
                  class="w-full h-full object-cover"
                  referrerpolicy="no-referrer"
                />
              </span>
              <img
                v-else-if="(appStore.playlistAutoCovers[list.id]?.length || 0) > 0"
                :src="appStore.playlistAutoCovers[list.id][0]"
                alt=""
                class="w-full h-full object-cover"
                referrerpolicy="no-referrer"
              />
              <ListMusic
                v-else
                class="w-3.5 h-3.5"
                :style="{
                  color:
                    appStore.activeTab === 'playlist' && appStore.activeListId === list.id
                      ? 'var(--ms-accent)'
                      : 'var(--ms-muted)',
                }"
              />
            </span>
            <span class="truncate">{{ list.name }}</span>
          </span>
          <div class="flex items-center gap-1 shrink-0">
            <PlaylistPulse :list-id="list.id" />
            <span class="text-[11px] text-[var(--ms-faint)] tnum pr-0.5">
              {{ appStore.listCounts[list.id] || 0 }}
            </span>
          </div>
        </div>
      </div>
    </div>

    <!-- Persistent Toast-like Error / Source Status Popup (pinned right above Music Source) -->
    <Transition name="popover-pop">
      <div
        v-if="appStore.persistentNotice"
        data-source-notice-toast="true"
        role="alert"
        class="mx-2.5 mb-2 rounded-[12px] ms-popover-panel border border-rose-500/30 p-2.5 shrink-0 shadow-lg"
      >
        <div class="flex items-start gap-2">
          <AlertCircle class="w-4 h-4 shrink-0 mt-0.5 text-[var(--ms-accent)]" />
          <div class="min-w-0 flex-1">
            <div class="flex items-center justify-between gap-1.5">
              <span class="text-[11.5px] font-semibold text-[var(--ms-text)] truncate">
                {{ appStore.persistentNotice.title }}
              </span>
              <button
                type="button"
                class="w-5 h-5 -mr-0.5 -mt-0.5 rounded-md flex items-center justify-center text-[var(--ms-faint)] hover:text-[var(--ms-text)] hover:bg-[var(--ms-hover)] transition-colors shrink-0"
                title="关闭提示"
                aria-label="关闭提示"
                @click="dismissPersistentNotice()"
              >
                <X class="w-3 h-3" />
              </button>
            </div>
            <p class="mt-1 text-[11px] leading-[1.45] text-[var(--ms-muted)] break-words max-h-[84px] overflow-y-auto pr-0.5">
              {{ appStore.persistentNotice.message }}
            </p>
            <button
              v-if="appStore.persistentNotice.actionLabel && appStore.persistentNotice.actionTab"
              type="button"
              class="mt-1.5 inline-flex items-center gap-0.5 text-[11px] font-semibold text-[var(--ms-accent)] hover:underline"
              @click="
                appStore.persistentNotice.actionTab === 'settings'
                  ? openSettingsTab('source')
                  : selectTab(appStore.persistentNotice.actionTab)
              "
            >
              <span>{{ appStore.persistentNotice.actionLabel }}</span>
              <ChevronRight class="w-3 h-3" />
            </button>
          </div>
        </div>
      </div>
    </Transition>

    <!-- Bottom Utility Strip: Settings + Appearance + Download + Active Music Source -->
    <div
      class="px-2.5 shrink-0"
      :class="isLiquidGlass ? 'py-2.5' : 'py-2 border-t border-[var(--ms-hairline)]'"
    >
      <div class="flex items-center" :class="isLiquidGlass ? 'gap-1.5' : 'gap-1'">
        <!-- Left 3 Utility Buttons (Grouped Liquid Glass Capsule in liquid-glass mode) -->
        <div
          ref="utilityHostRef"
          :data-glass-host="isLiquidGlass ? '' : undefined"
          :data-glass-control="isLiquidGlass ? 'true' : undefined"
          :class="
            isLiquidGlass
              ? 'relative h-[36px] p-1 rounded-full flex items-center gap-0.5 shrink-0 ring-1 ring-inset ring-black/[0.10] bg-white/82 shadow-[0_6px_18px_-6px_rgba(0,0,0,0.14)] backdrop-blur-xl dark:ring-white/[0.14] dark:bg-[#232328]/86 dark:shadow-[0_8px_22px_-6px_rgba(0,0,0,0.45)]'
              : 'flex items-center gap-1 shrink-0'
          "
        >
          <GlassLayer
            v-if="isLiquidGlass"
            backdrop=".ms-workspace-shell"
            material="clear"
            surface="hybrid"
            :tint="0.78"
            :blur="5"
            :swell="false"
            :rest-height="36"
            :optics="SIDEBAR_PILL_OPTICS"
          />

          <!-- Settings Icon Button -->
          <button
            type="button"
            class="shrink-0 flex items-center justify-center transition-all duration-120 cursor-pointer"
            :class="
              isLiquidGlass
                ? [
                    'w-[28px] h-[28px] rounded-full active:scale-92',
                    appStore.activeTab === 'settings'
                      ? 'bg-black/[0.10] dark:bg-white/[0.18] text-[var(--ms-accent)] shadow-[inset_0_1px_0_rgba(255,255,255,0.35)]'
                      : 'bg-transparent text-[var(--ms-muted)] hover:bg-black/[0.06] dark:hover:bg-white/[0.11] hover:text-[var(--ms-text)]',
                  ]
                : [
                    'w-[32px] h-[32px] rounded-[8px]',
                    appStore.activeTab === 'settings'
                      ? 'bg-[var(--ms-press)] text-[var(--ms-text)]'
                      : 'bg-transparent text-[var(--ms-muted)] hover:bg-[var(--ms-hover)] hover:text-[var(--ms-text)]',
                  ]
            "
            title="设置"
            aria-label="设置"
            @click="openSettingsTab('source')"
          >
            <Settings class="w-[15.5px] h-[15.5px]" :stroke-width="1.85" />
          </button>

          <!-- Appearance 3-State Cycle Button (Auto -> Dark -> Light) -->
          <div class="relative shrink-0">
            <button
              type="button"
              class="flex items-center justify-center bg-transparent text-[var(--ms-muted)] hover:text-[var(--ms-text)] transition-all duration-120 cursor-pointer"
              :class="
                isLiquidGlass
                  ? 'w-[28px] h-[28px] rounded-full hover:bg-black/[0.06] dark:hover:bg-white/[0.11] active:scale-92'
                  : 'w-[32px] h-[32px] rounded-[8px] hover:bg-[var(--ms-hover)]'
              "
              :title="`外观：${currentThemeMeta.label}（${currentThemeMeta.nextHint}）`"
              :aria-label="`切换外观模式，当前：${currentThemeMeta.label}`"
              :data-theme-mode="appStore.theme"
              @click="cycleTheme"
            >
              <component :is="currentThemeMeta.icon" class="w-[15.5px] h-[15.5px]" :stroke-width="1.85" />
            </button>

            <Transition name="popover-pop">
              <div
                v-if="showThemeHint"
                class="absolute bottom-[calc(100%+10px)] left-1/2 -translate-x-1/2 px-2.5 py-1 rounded-full ms-popover-panel text-[11px] font-medium text-[var(--ms-text)] whitespace-nowrap pointer-events-none z-40"
              >
                {{ currentThemeMeta.label }}
              </div>
            </Transition>
          </div>

          <!-- Download Manager Icon Button -->
          <button
            type="button"
            class="relative shrink-0 flex items-center justify-center transition-all duration-120 cursor-pointer"
            :class="
              isLiquidGlass
                ? [
                    'w-[28px] h-[28px] rounded-full active:scale-92',
                    appStore.activeTab === 'download'
                      ? 'bg-black/[0.10] dark:bg-white/[0.18] text-[var(--ms-accent)] shadow-[inset_0_1px_0_rgba(255,255,255,0.35)]'
                      : 'bg-transparent text-[var(--ms-muted)] hover:bg-black/[0.06] dark:hover:bg-white/[0.11] hover:text-[var(--ms-text)]',
                  ]
                : [
                    'w-[32px] h-[32px] rounded-[8px]',
                    appStore.activeTab === 'download'
                      ? 'bg-[var(--ms-press)] text-[var(--ms-text)]'
                      : 'bg-transparent text-[var(--ms-muted)] hover:bg-[var(--ms-hover)] hover:text-[var(--ms-text)]',
                  ]
            "
            title="下载管理"
            aria-label="下载管理"
            @click="selectTab('download')"
          >
            <Download class="w-[15.5px] h-[15.5px]" :stroke-width="1.85" />
            <span
              v-if="activeDownloadCount > 0"
              class="absolute -top-0.5 -right-0.5 min-w-[15px] h-[15px] px-1 rounded-full text-[9.5px] font-semibold leading-[15px] text-center text-white tnum shadow-sm"
              style="background: var(--ms-accent)"
            >
              {{ activeDownloadCount > 99 ? '99+' : activeDownloadCount }}
            </span>
          </button>
        </div>

        <!-- Active Music Source Button (toggled via Settings -> 音源) -->
        <template v-if="appStore.showSidebarSource">
          <div v-if="!isLiquidGlass" class="w-px h-4 bg-[var(--ms-hairline)] mx-0.5 shrink-0" />
          <button
            ref="sourceHostRef"
            type="button"
            :data-glass-host="isLiquidGlass ? '' : undefined"
            :data-glass-control="isLiquidGlass ? 'true' : undefined"
            class="flex-1 min-w-0 flex items-center gap-1.5 text-left transition-all duration-120 cursor-pointer"
            :class="
              isLiquidGlass
                ? [
                    'relative h-[36px] px-2.5 rounded-full ring-1 ring-inset ring-black/[0.10] bg-white/82 shadow-[0_6px_18px_-6px_rgba(0,0,0,0.14)] backdrop-blur-xl dark:ring-white/[0.14] dark:bg-[#232328]/86 dark:shadow-[0_8px_22px_-6px_rgba(0,0,0,0.45)]',
                    userApi.status
                      ? 'text-[var(--ms-text)]'
                      : 'text-[var(--ms-muted)] hover:text-[var(--ms-text)]',
                  ]
                : [
                    'h-[32px] px-1.5 rounded-[8px] bg-transparent hover:bg-[var(--ms-hover)]',
                    userApi.status
                      ? 'text-[var(--ms-text)]'
                      : 'text-[var(--ms-muted)] hover:text-[var(--ms-text)]',
                  ]
            "
            :title="userApi.message || (userApi.status ? `当前音源：${activeSourceName}` : '点击前往配置自定义音源')"
            @click="openSettingsTab('source')"
          >
            <GlassLayer
              v-if="isLiquidGlass"
              backdrop=".ms-workspace-shell"
              material="clear"
              surface="hybrid"
              :tint="0.78"
              :blur="5"
              :swell="true"
              :pull="false"
              :rest-height="36"
              :optics="SIDEBAR_PILL_OPTICS"
            />
            <Radio
              class="w-[14.5px] h-[14.5px] shrink-0 transition-colors"
              :style="{
                color: userApi.status ? 'var(--ms-accent)' : undefined,
              }"
              :class="userApi.status ? '' : 'text-amber-500/85 dark:text-amber-400/85'"
            />
            <span class="text-[12px] font-medium truncate">
              {{ activeSourceName }}
            </span>
          </button>
        </template>
      </div>
    </div>
  </aside>
</template>
