<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import { getCurrentWindow } from '@tauri-apps/api/window'
import { ArrowLeft, Minus, Square, Copy, X } from 'lucide-vue-next'
import ClassicSearch from '@/components/ClassicSearch.vue'
import GlassLayer from '@/components/liquid-glass/GlassLayer.vue'
import GlassSearch from '@/components/liquid-glass/GlassSearch.vue'
import type { GlassOptics } from '@/components/liquid-glass/glass-layer'
import { isTauriRuntime } from '@/services/tauri'
import { appStore } from '@/core/store'

const isLiquidGlass = computed(() => appStore.uiStyle === 'liquid-glass')
const isMaximized = ref(false)
const controlsHostRef = ref<HTMLElement | null>(null)
const backHostRef = ref<HTMLElement | null>(null)
let unlistenResize: (() => void) | null = null
let disposed = false
let glassRefreshTimer: number | null = null

const TITLEBAR_PILL_OPTICS: GlassOptics = {
  outlineColor: '#000000',
  outlineAlpha: 0.1,
  outlineWidth: 0.75,
  refraction: 0.42,
  bendDepth: 0.62,
  dispersion: 0.05,
  inner: 0.16,
  reflection: 0.22,
  caustic: 0.12,
  rim: 0.56,
  mirror: 0.15,
  saturation: 1.24,
  shadow: 0.9,
  shadowSoftness: 2.2,
  shadowOffset: 0.9,
  shadowFlush: true,
  dark: {
    tint: 0.74,
    outlineColor: '#ffffff',
    outlineAlpha: 0.13,
  },
}

const currentBackAction = computed(() => appStore.headerBackActions[appStore.activeTab] || null)
const closeButtonTitle = computed(() => {
  const behavior = appStore.settings['common.closeBehavior']
  if (behavior === 'exit') return '关闭并退出程序'
  if (behavior === 'minimize') return '关闭（最小化到托盘）'
  return appStore.settings['common.closeToTray'] === false
    ? '关闭并退出程序'
    : '关闭（最小化到托盘）'
})

function refreshTitleBarGlass() {
  if (!isLiquidGlass.value) return
  const trigger = () => {
    controlsHostRef.value?.dispatchEvent(new Event('glass-measure'))
    backHostRef.value?.dispatchEvent(new Event('glass-measure'))
  }
  void nextTick(trigger)
  if (glassRefreshTimer) window.clearTimeout(glassRefreshTimer)
  glassRefreshTimer = window.setTimeout(() => {
    glassRefreshTimer = null
    trigger()
  }, 160)
}

watch(
  () => [appStore.resolvedTheme, appStore.vibrancy, appStore.activeTab, appStore.uiStyle],
  () => {
    refreshTitleBarGlass()
  },
)

async function syncMaximizedState() {
  if (!isTauriRuntime()) return
  try {
    isMaximized.value = await getCurrentWindow().isMaximized()
  } catch {
    // ignore
  }
}

async function minimizeWin() {
  if (!isTauriRuntime()) return
  await getCurrentWindow().minimize()
}

async function toggleMaximizeWin() {
  if (!isTauriRuntime()) return
  const win = getCurrentWindow()
  await win.toggleMaximize()
  await syncMaximizedState()
}

async function closeWin() {
  if (!isTauriRuntime()) return
  await getCurrentWindow().close()
}

onMounted(async () => {
  if (isTauriRuntime()) {
    await syncMaximizedState()
    if (disposed) return
    try {
      const win = getCurrentWindow()
      const unlisten = await win.onResized(() => {
        void syncMaximizedState()
      })
      if (disposed) unlisten()
      else unlistenResize = unlisten
    } catch {
      // ignore
    }
  }
})

onUnmounted(() => {
  disposed = true
  if (unlistenResize) unlistenResize()
  if (glassRefreshTimer) window.clearTimeout(glassRefreshTimer)
})
</script>

<template>
  <header
    data-tauri-drag-region
    class="absolute top-0 left-0 right-0 z-30 h-[56px] px-4 grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-3 ms-glass-edge select-none"
    :class="isLiquidGlass ? 'border-b border-transparent' : 'border-b border-[var(--ms-hairline)]/45'"
  >
    <!-- Left Zone: Contextual Back Button + Draggable Area -->
    <div data-tauri-drag-region class="min-w-0 h-full flex items-center justify-start">
      <button
        v-if="currentBackAction"
        ref="backHostRef"
        type="button"
        data-tauri-drag-region="false"
        :data-glass-host="isLiquidGlass ? '' : undefined"
        :data-glass-control="isLiquidGlass ? 'true' : undefined"
        :class="
          isLiquidGlass
            ? 'relative h-[34px] px-3 rounded-full inline-flex items-center gap-1.5 text-[12.5px] font-medium text-[var(--ms-text)] ring-1 ring-inset ring-black/[0.10] bg-white/82 shadow-[0_6px_18px_-6px_rgba(0,0,0,0.14)] backdrop-blur-xl dark:ring-white/[0.14] dark:bg-[#232328]/86 dark:shadow-[0_8px_22px_-6px_rgba(0,0,0,0.45)] hover:opacity-95 transition-opacity shrink-0 cursor-pointer'
            : 'h-8 px-2 rounded-[8px] inline-flex items-center gap-1.5 text-[13px] font-medium text-[var(--ms-muted)] hover:text-[var(--ms-text)] hover:bg-[var(--ms-hover)] active:bg-[var(--ms-press)] transition-colors shrink-0'
        "
        :title="currentBackAction.label || '返回'"
        @click="currentBackAction.onBack()"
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
          :rest-height="34"
          :optics="TITLEBAR_PILL_OPTICS"
        />
        <ArrowLeft class="w-4 h-4 shrink-0" />
        <span v-if="currentBackAction.label" class="truncate max-w-[110px]">
          {{ currentBackAction.label }}
        </span>
      </button>
    </div>

    <!-- Center Zone: Appearance-switched Search Bar (centered to align with PlayBar island) -->
    <div class="flex items-center justify-center">
      <GlassSearch v-if="isLiquidGlass" />
      <ClassicSearch v-else />
    </div>

    <!-- Right Zone: Draggable Area + Window Caption Controls -->
    <div data-tauri-drag-region class="min-w-0 h-full flex items-center justify-end">
      <div
        ref="controlsHostRef"
        data-tauri-drag-region="false"
        :data-glass-host="isLiquidGlass ? '' : undefined"
        :data-glass-control="isLiquidGlass ? 'true' : undefined"
        :class="
          isLiquidGlass
            ? 'relative h-[34px] p-1 rounded-full flex items-center gap-0.5 shrink-0 ring-1 ring-inset ring-black/[0.10] bg-white/82 shadow-[0_6px_18px_-6px_rgba(0,0,0,0.14)] backdrop-blur-xl dark:ring-white/[0.14] dark:bg-[#232328]/86 dark:shadow-[0_8px_22px_-6px_rgba(0,0,0,0.45)]'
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
          :rest-height="34"
          :optics="TITLEBAR_PILL_OPTICS"
        />
        <button
          type="button"
          data-tauri-drag-region="false"
          :class="
            isLiquidGlass
              ? 'w-[30px] h-[26px] rounded-full flex items-center justify-center text-[var(--ms-muted)] hover:bg-black/[0.07] dark:hover:bg-white/[0.12] hover:text-[var(--ms-text)] active:scale-92 transition-all cursor-pointer'
              : 'w-8 h-7 rounded-[7px] flex items-center justify-center text-[var(--ms-muted)] hover:bg-[var(--ms-hover)] hover:text-[var(--ms-text)] transition-colors'
          "
          title="最小化"
          @click="minimizeWin"
        >
          <Minus class="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          data-tauri-drag-region="false"
          :class="
            isLiquidGlass
              ? 'w-[30px] h-[26px] rounded-full flex items-center justify-center text-[var(--ms-muted)] hover:bg-black/[0.07] dark:hover:bg-white/[0.12] hover:text-[var(--ms-text)] active:scale-92 transition-all cursor-pointer'
              : 'w-8 h-7 rounded-[7px] flex items-center justify-center text-[var(--ms-muted)] hover:bg-[var(--ms-hover)] hover:text-[var(--ms-text)] transition-colors'
          "
          :title="isMaximized ? '还原' : '最大化'"
          @click="toggleMaximizeWin"
        >
          <Copy v-if="isMaximized" class="w-3 h-3" />
          <Square v-else class="w-3 h-3" />
        </button>
        <button
          type="button"
          data-tauri-drag-region="false"
          :class="
            isLiquidGlass
              ? 'w-[30px] h-[26px] rounded-full flex items-center justify-center text-[var(--ms-muted)] hover:bg-[#e81123]/90 hover:text-white active:scale-92 transition-all cursor-pointer'
              : 'w-8 h-7 rounded-[7px] flex items-center justify-center text-[var(--ms-muted)] hover:bg-[#e81123] hover:text-white transition-colors'
          "
          :title="closeButtonTitle"
          @click="closeWin"
        >
          <X class="w-3.5 h-3.5" />
        </button>
      </div>
    </div>
  </header>
</template>
