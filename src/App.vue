<script setup lang="ts">
import { defineAsyncComponent, onMounted, onUnmounted, ref, watch } from 'vue'
import UsageAgreementModal from '@/components/UsageAgreementModal.vue'
import Sidebar from '@/components/Sidebar.vue'
import TitleBar from '@/components/TitleBar.vue'
import PlayBar from '@/components/PlayBar.vue'
import QueueDrawer from '@/components/QueueDrawer.vue'
import CommentDrawer from '@/components/CommentDrawer.vue'
import AddToListModal from '@/components/AddToListModal.vue'
import ToastContainer from '@/components/ToastContainer.vue'

import { loadListening } from '@/core/listening'
import { checkUpdates } from '@/core/updates'
import { startAutoBackups, stopAutoBackups } from '@/core/autoBackup'

import {
  handleLocalKeydown,
  syncGlobalShortcuts,
  unregisterAllGlobalShortcuts,
} from '@/core/shortcuts'
import '@/core/coverColor'
import { appStore, applyUiStyleToDom, bootstrapApp } from '@/core/store'
import { mainInterfaceSuspended } from '@/core/mainWindow'
import { visualEffectsLimited } from '@/core/visualPerformance'
import { readAgreementStatus, type AgreementStatus } from '@/core/usageAgreement'

const SearchView = defineAsyncComponent(() => import('@/views/SearchView.vue'))
const DiscoverView = defineAsyncComponent(() => import('@/views/DiscoverView.vue'))
const LeaderboardView = defineAsyncComponent(() => import('@/views/LeaderboardView.vue'))
const PlaylistView = defineAsyncComponent(() => import('@/views/PlaylistView.vue'))
const RecentView = defineAsyncComponent(() => import('@/views/RecentView.vue'))
const RecommendView = defineAsyncComponent(() => import('@/views/RecommendView.vue'))
const StatisticsView = defineAsyncComponent(() => import('@/views/StatisticsView.vue'))
const LocalMusicView = defineAsyncComponent(() => import('@/views/LocalMusicView.vue'))
const DownloadView = defineAsyncComponent(() => import('@/views/DownloadView.vue'))
const SettingsView = defineAsyncComponent(() => import('@/views/SettingsView.vue'))
const PlayDetail = defineAsyncComponent(() => import('@/components/PlayDetail.vue'))
const playDetailMounted = ref(false)
watch(() => appStore.showPlayDetail, (shown) => {
  if (shown) playDetailMounted.value = true
}, { immediate: true })

watch(mainInterfaceSuspended, (suspended) => {
  if (!suspended) return
  appStore.showPlayDetail = false
  appStore.showQueueDrawer = false
  appStore.addToListTarget = null
})

const props = defineProps<{ initialAgreementStatus: AgreementStatus | null }>()
const agreementStatus = ref(props.initialAgreementStatus)
const agreementAccepted = ref(props.initialAgreementStatus?.accepted ?? false)
const checkingAgreement = ref(false)
let disposed = false

async function retryAgreementStatus() {
  checkingAgreement.value = true
  try {
    const status = await readAgreementStatus()
    if (disposed) return
    agreementStatus.value = status
    if (status.accepted) agreementAccepted.value = true
  } catch (error) {
    console.error('无法读取使用协议状态', error)
  } finally {
    checkingAgreement.value = false
  }
}

function handleKeyboardShortcuts(e: KeyboardEvent) {
  handleLocalKeydown(e)
}

watch(
  () => [appStore.vibrancy, appStore.reduceEffects, visualEffectsLimited.value] as const,
  ([mode, reduceEffects, limited]) => {
    document.documentElement.classList.toggle('vibrancy-none', mode === 'none' || reduceEffects || limited)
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

function startApplication() {
  window.addEventListener('keydown', handleKeyboardShortcuts)
  void bootstrapApp().then(() => {
    if (disposed) return
    startAutoBackups()
    return checkUpdates(true)
  })
  void loadListening()
}

let firstFrame = 0
let startupTimer: ReturnType<typeof setTimeout> | undefined
let startupScheduled = false
function scheduleStartup() {
  if (startupScheduled) return
  startupScheduled = true
  const start = () => {
    cancelAnimationFrame(firstFrame)
    clearTimeout(startupTimer)
    if (!disposed) startApplication()
  }
  // Let the shell paint first; still start services if the window is hidden and frames are paused.
  startupTimer = setTimeout(start, 100)
  firstFrame = requestAnimationFrame(() => {
    clearTimeout(startupTimer)
    startupTimer = setTimeout(start, 0)
  })
}

onMounted(() => {
  if (agreementAccepted.value) scheduleStartup()
})
watch(agreementAccepted, (accepted) => {
  if (accepted) scheduleStartup()
}, { flush: 'post' })

onUnmounted(() => {
  disposed = true
  cancelAnimationFrame(firstFrame)
  clearTimeout(startupTimer)
  stopAutoBackups()
  window.removeEventListener('keydown', handleKeyboardShortcuts)
  void unregisterAllGlobalShortcuts()
})
</script>

<template>
  <template v-if="!agreementAccepted">
    <UsageAgreementModal v-if="agreementStatus" :initial-remaining-ms="agreementStatus.remainingMs" @accepted="agreementAccepted = true" />
    <div v-else class="fixed inset-0 flex flex-col items-center justify-center gap-3 bg-[var(--ms-bg-solid)] text-[var(--ms-text)]">
      <p role="status">{{ checkingAgreement ? '正在读取协议状态…' : '无法读取协议状态，请重试' }}</p>
      <button type="button" class="ms-pill-secondary h-9 px-4" :disabled="checkingAgreement" @click="retryAgreementStatus">重试</button>
    </div>
  </template>
  <!-- Keep App and its background services alive; removing this entire branch
       also disposes KeepAlive pages, overlays, observers and visualizers. -->
  <div v-else-if="!mainInterfaceSuspended" class="w-full h-full relative overflow-hidden rounded-[inherit] bg-transparent">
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
    <PlayDetail v-if="playDetailMounted" />
    <QueueDrawer />
    <CommentDrawer />
    <AddToListModal />
    <ToastContainer />
  </div>
</template>
