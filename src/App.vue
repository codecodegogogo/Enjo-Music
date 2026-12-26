<script setup lang="ts">
import { onMounted, onUnmounted, watch } from 'vue'
import Sidebar from '@/components/Sidebar.vue'
import TitleBar from '@/components/TitleBar.vue'
import PlayBar from '@/components/PlayBar.vue'
import PlayDetail from '@/components/PlayDetail.vue'
import QueueDrawer from '@/components/QueueDrawer.vue'
import AddToListModal from '@/components/AddToListModal.vue'
import ToastContainer from '@/components/ToastContainer.vue'

import SearchView from '@/views/SearchView.vue'
import DiscoverView from '@/views/DiscoverView.vue'
import LeaderboardView from '@/views/LeaderboardView.vue'
import PlaylistView from '@/views/PlaylistView.vue'
import RecentView from '@/views/RecentView.vue'
import RecommendView from '@/views/RecommendView.vue'
import StatisticsView from '@/views/StatisticsView.vue'
import { loadListening } from '@/core/listening'
import { checkUpdates } from '@/core/updates'
import { startAutoBackups, stopAutoBackups } from '@/core/autoBackup'
import LocalMusicView from '@/views/LocalMusicView.vue'
import DownloadView from '@/views/DownloadView.vue'
import SettingsView from '@/views/SettingsView.vue'

import {
  handleLocalKeydown,
  syncGlobalShortcuts,
  unregisterAllGlobalShortcuts,
} from '@/core/shortcuts'
import '@/core/coverColor'
import { appStore, applyUiStyleToDom, bootstrapApp } from '@/core/store'

function handleKeyboardShortcuts(e: KeyboardEvent) {
  handleLocalKeydown(e)
}

watch(
  () => [appStore.vibrancy, appStore.reduceEffects] as const,
  ([mode, reduceEffects]) => {
    document.documentElement.classList.toggle('vibrancy-none', mode === 'none' || reduceEffects)
  },
  { immediate: true },
)

watch(
  () => appStore.uiStyle,
  (style) => {
    applyUiStyleToDom(style)
  },
  { immediate: true },
)

watch(
  () => [
    appStore.ready,
    appStore.settings['shortcut.enableGlobal'],
    appStore.settings['shortcut.bindings'],
  ],
  ([ready]) => {
    if (ready) {
      void syncGlobalShortcuts()
    }
  },
  { deep: true },
)

onMounted(() => {
  window.addEventListener('keydown', handleKeyboardShortcuts)
  void bootstrapApp().then(() => {
    startAutoBackups()
    return checkUpdates(true)
  })
  void loadListening()
})

onUnmounted(() => {
  stopAutoBackups()
  window.removeEventListener('keydown', handleKeyboardShortcuts)
  void unregisterAllGlobalShortcuts()
})
</script>

<template>
  <div class="w-full h-full relative overflow-hidden rounded-[inherit] bg-transparent">
    <!-- Main Workspace Shell (stays anchored so macOS Genie Effect rises/collapses right on the album cover) -->
    <div
      class="ms-workspace-shell w-full h-full flex overflow-hidden"
      :class="appStore.showPlayDetail ? 'pointer-events-none' : ''"
    >
      <!-- Full-Height MySpotify Sidebar -->
      <Sidebar />

      <!-- Right Content Stage: Pages scroll smoothly under translucent Top & Player bars -->
      <div
        class="flex-1 min-w-0 h-full relative flex flex-col overflow-hidden border-l border-[var(--ms-hairline)]"
        style="background: var(--ms-bg)"
      >
        <main class="flex-1 min-h-0 h-full overflow-hidden relative">
          <KeepAlive :include="['SearchView', 'DiscoverView', 'LeaderboardView', 'LocalMusicView', 'RecommendView']">
            <SearchView v-if="appStore.activeTab === 'search'" />
            <DiscoverView v-else-if="appStore.activeTab === 'discover'" />
            <LeaderboardView v-else-if="appStore.activeTab === 'leaderboard'" />
            <RecentView v-else-if="appStore.activeTab === 'recent'" />
            <RecommendView v-else-if="appStore.activeTab === 'recommend'" />
            <StatisticsView v-else-if="appStore.activeTab === 'statistics'" />
            <LocalMusicView v-else-if="appStore.activeTab === 'local'" />
            <PlaylistView v-else-if="appStore.activeTab === 'playlist'" />
            <DownloadView v-else-if="appStore.activeTab === 'download'" />
            <SettingsView v-else-if="appStore.activeTab === 'settings'" />
          </KeepAlive>
        </main>

        <!-- Floating Translucent Top Overlay Edge -->
        <TitleBar />

        <!-- Floating Translucent Bottom Player Bar -->
        <PlayBar />
      </div>
    </div>

    <!-- Full-Window Overlays -->
    <PlayDetail />
    <QueueDrawer />
    <AddToListModal />
    <ToastContainer />
  </div>
</template>
