<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { playerState } from '@/core/player'
import { appStore, updateSetting } from '@/core/store'
import { getLocalAudioFormatLabel, isLosslessAudioFormat } from '@/core/music'

withDefaults(defineProps<{ overlay?: boolean }>(), { overlay: false })
const options = [
  { value: '128k', label: '128K', fullLabel: '标准音质 · 128k MP3' },
  { value: '320k', label: 'HQ', fullLabel: '高品音质 · 320k MP3' },
  { value: 'flac', label: 'SQ', fullLabel: '无损音质 · FLAC' },
  { value: 'flac24bit', label: 'Hi-Res', fullLabel: 'Hi-Res · 24bit FLAC' },
]
const open = ref(false)
const host = ref<HTMLElement | null>(null)
const trigger = ref<HTMLButtonElement | null>(null)

function labelFor(value: string) {
  const raw = value.trim().toLowerCase()
  if (raw === 'flac24bit' || raw === 'flac_24bit') return 'Hi-Res'
  if (raw === 'flac' || raw === 'sq') return 'SQ'
  if (raw === '320k' || raw === '320kbps' || raw === 'hq') return 'HQ'
  if (raw === '128k' || raw === '128kbps') return '128K'
  return raw.toUpperCase()
}

const pill = computed<{ label: string; title: string; accent?: 'lossless' | 'local' } | null>(() => {
  const music = playerState.currentMusic
  if (!music) return null
  if (music.source === 'local') {
    const format = getLocalAudioFormatLabel(music)
    return {
      label: format || 'LOCAL',
      title: format ? `本地音频 · ${format}（点击选择在线优先音质）` : '本地音频（点击选择在线优先音质）',
      accent: isLosslessAudioFormat(format) ? 'lossless' : 'local',
    }
  }
  const preferred = (playerState.quality || '').trim().toLowerCase()
  if (!preferred) return null
  const label = labelFor(preferred)
  const actual = labelFor(playerState.actualQuality || '')
  return {
    label,
    title: `优先音质 ${label}${actual && actual !== label ? ` · 当前播放 ${actual}` : ''}（点击切换优先音质）`,
    accent: preferred.startsWith('flac') || preferred === 'sq' ? 'lossless' : undefined,
  }
})

function selectQuality(value: string) {
  open.value = false
  void updateSetting({ 'player.quality': value })
  trigger.value?.focus()
}
function outside(event: PointerEvent) {
  if (open.value && !host.value?.contains(event.target as Node)) open.value = false
}
function escape(event: KeyboardEvent) {
  if (open.value && event.key === 'Escape') {
    event.stopImmediatePropagation()
    open.value = false
    trigger.value?.focus()
  }
}
watch(() => [playerState.currentMusic?.id, appStore.activeTab, appStore.showPlayDetail, appStore.settings['playDetail.activeTab']], () => { open.value = false })
onMounted(() => {
  document.addEventListener('pointerdown', outside)
  window.addEventListener('keydown', escape, true)
})
onUnmounted(() => {
  document.removeEventListener('pointerdown', outside)
  window.removeEventListener('keydown', escape, true)
})
</script>

<template>
  <div v-if="pill" ref="host" class="relative z-10 shrink-0 inline-flex items-center" :class="{ 'quality-overlay': overlay }">
    <button ref="trigger" type="button"
      class="h-[19px] min-w-[34px] px-1.5 rounded-full text-[9px] leading-none font-medium tracking-[0.01em] tnum text-center transition-colors cursor-pointer border shadow-sm"
      :class="[
        pill.accent === 'lossless'
          ? overlay ? 'bg-emerald-400/15 text-emerald-300 border-emerald-400/25 hover:bg-emerald-400/20' : 'bg-emerald-500/12 text-emerald-600 dark:text-emerald-400 border-emerald-500/20 hover:bg-emerald-500/18'
          : pill.accent === 'local'
            ? overlay ? 'bg-sky-400/15 text-sky-300 border-sky-400/25 hover:bg-sky-400/20' : 'bg-sky-500/10 text-sky-600 dark:text-sky-400 border-sky-500/20 hover:bg-sky-500/16'
            : 'bg-[var(--ms-press)] text-[var(--ms-text)] border-[var(--ms-hairline)] hover:bg-[var(--ms-hover)]',
        open ? 'ring-2 ring-[var(--ms-accent-ring)]' : '',
      ]"
      :title="pill.title" aria-label="选择优先音质" aria-haspopup="listbox" :aria-expanded="open" @click.stop="open = !open">
      {{ pill.label }}
    </button>
    <Transition name="popover-pop">
      <div v-if="open" role="listbox" aria-label="优先音质" class="absolute bottom-full right-0 mb-2 w-[132px] p-1.5 rounded-[12px] shadow-xl select-none z-40"
        :class="overlay ? 'bg-[#17171d]/95 border border-white/15 text-white backdrop-blur-xl' : 'ms-popover-panel text-[var(--ms-text)]'">
        <div class="px-2.5 pt-1.5 pb-2 text-[11px] font-medium text-[var(--ms-muted)]">在线优先音质</div>
        <button v-for="option in options" :key="option.value" type="button" role="option"
          :aria-selected="playerState.quality === option.value"
          class="w-full flex items-center px-2.5 py-2 rounded-[8px] text-left transition-colors"
          :class="playerState.quality === option.value ? 'bg-[var(--ms-accent-soft)] text-[var(--ms-accent)]' : 'text-[var(--ms-text)] hover:bg-[var(--ms-hover)]'"
          :aria-label="option.fullLabel" :title="option.fullLabel" @click.stop="selectQuality(option.value)">
          <span class="text-[12px] font-medium">{{ option.label }}</span>
        </button>
      </div>
    </Transition>
  </div>
</template>

<style scoped>
.quality-overlay {
  --ms-text: #fff;
  --ms-muted: rgba(255, 255, 255, .65);
  --ms-press: rgba(255, 255, 255, .16);
  --ms-hover: rgba(255, 255, 255, .08);
  --ms-hairline: rgba(255, 255, 255, .12);
  --ms-popover: #25252c;
  --ms-popover-edge: rgba(255, 255, 255, .15);
}
</style>
