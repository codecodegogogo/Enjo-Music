<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import DesktopLyricsIcon from './DesktopLyricsIcon.vue'
import { appStore, toggleDesktopLyric, updateSetting } from '@/core/store'
const props = withDefaults(defineProps<{ overlay?: boolean; accent?: string }>(), { overlay: false, accent: '' })
const open = ref(false)
const trigger = ref<HTMLButtonElement>()
const panel = ref<HTMLElement>()
const position = ref({ left: '0px', top: '0px' })
const translation = computed(() => appStore.settings[props.overlay ? 'player.isShowLyricTranslation' : 'desktopLyric.showTranslation'] !== false)
const roma = computed(() => Boolean(appStore.settings[props.overlay ? 'player.isShowLyricRoma' : 'desktopLyric.showRoma']))
function toggleTranslation() {
  const next = !translation.value
  void updateSetting({ 'desktopLyric.showTranslation': next, ...(props.overlay ? { 'player.isShowLyricTranslation': next } : {}) })
}
function toggleRoma() {
  const next = !roma.value
  void updateSetting({ 'desktopLyric.showRoma': next, ...(props.overlay ? { 'player.isShowLyricRoma': next } : {}) })
}
async function togglePanel() {
  open.value = !open.value
  if (!open.value) return
  await nextTick()
  if (!trigger.value || !panel.value) return
  const rect = trigger.value.getBoundingClientRect()
  const width = panel.value.offsetWidth || 286
  const height = panel.value.offsetHeight || 44
  position.value = { left: Math.max(10, Math.min(window.innerWidth - width - 10, rect.left + rect.width / 2 - width / 2)) + 'px', top: (rect.top >= height + 12 ? rect.top - height - 10 : rect.bottom + 10) + 'px' }
}
function close() { open.value = false }
function outside(event: PointerEvent) { if (open.value && !trigger.value?.contains(event.target as Node) && !panel.value?.contains(event.target as Node)) close() }
function escape(event: KeyboardEvent) { if (open.value && event.key === 'Escape') { event.stopPropagation(); close(); trigger.value?.focus() } }
watch(() => [appStore.showPlayDetail, appStore.activeTab], close)
onMounted(() => { document.addEventListener('pointerdown', outside); window.addEventListener('keydown', escape, true); window.addEventListener('resize', close); window.addEventListener('scroll', close, true) })
onUnmounted(() => { document.removeEventListener('pointerdown', outside); window.removeEventListener('keydown', escape, true); window.removeEventListener('resize', close); window.removeEventListener('scroll', close, true) })
</script>
<template>
  <button ref="trigger" type="button" class="ms-player-tool ms-icon-btn shrink-0" :class="{ 'ms-player-tool--overlay': overlay }" :style="accent ? { '--ms-tool-accent': 'rgb(' + accent + ')' } : undefined" :data-active="appStore.desktopLyricOpen || open" title="桌面歌词选项" aria-label="桌面歌词选项" aria-haspopup="dialog" :aria-expanded="open" :aria-pressed="appStore.desktopLyricOpen" data-desktop-lyric-toggle="true" @click="togglePanel"><DesktopLyricsIcon class="w-[18px] h-[18px]" /></button>
  <Teleport to="body">
    <Transition name="popover-pop">
      <div v-if="open" ref="panel" role="dialog" aria-label="桌面歌词控制" class="fixed z-[90] flex items-center gap-1 p-1.5 rounded-xl shadow-xl select-none" :class="overlay ? 'bg-[#17171d]/95 border border-white/15 text-white backdrop-blur-xl' : 'ms-popover-panel text-[var(--ms-text)]'" :style="position">
        <button type="button" role="switch" aria-label="桌面歌词" :aria-checked="appStore.desktopLyricOpen" class="lyric-option" :class="appStore.desktopLyricOpen ? 'bg-[var(--ms-accent-soft)] text-[var(--ms-accent)]' : ''" @click="toggleDesktopLyric()">桌面歌词</button>
        <button type="button" role="switch" aria-label="翻译" :aria-checked="translation" class="lyric-option" :class="translation ? 'bg-[var(--ms-accent-soft)] text-[var(--ms-accent)]' : ''" @click="toggleTranslation">翻译</button>
        <button type="button" role="switch" aria-label="音译" :aria-checked="roma" class="lyric-option" :class="roma ? 'bg-[var(--ms-accent-soft)] text-[var(--ms-accent)]' : ''" @click="toggleRoma">音译</button>
      </div>
    </Transition>
  </Teleport>
</template>
<style scoped>
.lyric-option { height: 32px; padding: 0 10px; display: inline-flex; align-items: center; gap: 7px; border-radius: 8px; font-size: 12px; white-space: nowrap; transition: background-color 120ms ease, color 120ms ease; }
.lyric-option:hover { background: rgba(128,128,128,.15); }
.lyric-option:focus-visible { outline: 2px solid var(--ms-accent); outline-offset: 1px; }
</style>
