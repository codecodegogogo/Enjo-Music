<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { Copy, X } from 'lucide-vue-next'
import type { LyricLine } from '@/core/lyric'
import { pushToast } from '@/core/store'

const props = defineProps<{
  lines: LyricLine[]
  current: number
  showTranslation: boolean
  showRomaji: boolean
}>()
const emit = defineEmits<{ close: [] }>()
const dialog = ref<HTMLDialogElement | null>(null)
const initialIndex = Math.max(0, props.current)
const selected = ref(new Set([initialIndex]))
const rows = computed(() => props.lines.map(line => [
  line.text,
  props.showTranslation && line.translation,
  props.showRomaji && line.romaji,
].filter(Boolean).join('\n')))

onMounted(() => {
  dialog.value?.showModal()
  const current = dialog.value?.querySelector<HTMLInputElement>('input:checked')
  current?.focus({ preventScroll: true })
  current?.scrollIntoView({ block: 'center' })
})

async function copySelected() {
  const text = rows.value.filter((_, index) => selected.value.has(index)).join('\n')
  if (!text) return
  try {
    await navigator.clipboard.writeText(text)
    emit('close')
    pushToast('success', `已复制 ${selected.value.size} 行歌词`)
  } catch {
    pushToast('error', '复制到剪贴板失败')
  }
}
</script>

<template>
  <dialog
    ref="dialog"
    aria-label="复制歌词"
    class="m-auto w-[500px] max-w-[90vw] rounded-2xl bg-[#1b1b21] text-white border border-white/10 shadow-2xl backdrop:bg-black/50"
    @cancel.prevent="emit('close')"
    @click.self="emit('close')"
  >
    <div class="flex flex-col max-h-[75vh]">
      <header class="flex items-center justify-between px-5 py-4 border-b border-white/10">
        <h3 class="ms-dialog-title ">复制歌词</h3>
        <button title="关闭" class="ms-player-tool ms-icon-btn ms-player-tool--overlay" @click="emit('close')" aria-label="关闭"><X class="w-4 h-4" /></button>
      </header>
      <div class="min-h-0 overflow-y-auto p-3">
        <label
          v-for="(text, index) in rows"
          :key="index"
          class="flex items-start gap-3 px-3 py-2.5 rounded-lg cursor-pointer text-sm leading-6 hover:bg-white/10"
          :class="selected.has(index) ? 'bg-white/10 text-white' : 'text-white/65'"
        >
          <input v-model="selected" type="checkbox" :value="index" class="mt-1 w-4 h-4 shrink-0 accent-[var(--ms-accent)]" />
          <span class="whitespace-pre-line break-words min-w-0">{{ text }}</span>
        </label>
      </div>
      <footer class="flex items-center justify-between px-5 py-3 border-t border-white/10 text-[13px]">
        <button class="text-white/70 hover:text-white" @click="selected = selected.size === rows.length ? new Set() : new Set(rows.keys())">
          {{ selected.size === rows.length ? '取消全选' : '全选' }}
        </button>
        <button class="ms-pill-primary h-9 px-4 disabled:opacity-40" :disabled="!selected.size" @click="copySelected">
          <Copy class="w-3.5 h-3.5" />复制（{{ selected.size }}）
        </button>
      </footer>
    </div>
  </dialog>
</template>
