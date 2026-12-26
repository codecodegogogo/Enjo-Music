<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue'
import { ChevronsRight, Trash2 } from 'lucide-vue-next'

const props = defineProps<{ action: '删除' | '清空'; busy: boolean }>()
const emit = defineEmits<{ confirm: [] }>()
const handle = ref<HTMLElement>()
const progress = ref(0)
const pointer = ref<number | null>(null)
let startX = 0
let travel = 0
const percent = computed(() => props.busy ? 100 : progress.value)
const label = computed(() => {
  if (props.busy) return props.action + '中…'
  if (progress.value === 100) return (pointer.value === null ? '按回车' : '松开') + props.action
  return '向右滑动' + props.action
})

function reset() {
  const id = pointer.value
  pointer.value = null
  progress.value = 0
  if (id !== null && handle.value?.hasPointerCapture(id)) handle.value.releasePointerCapture(id)
}
function start(event: PointerEvent) {
  const thumb = handle.value
  if (!thumb?.parentElement || !event.isPrimary || event.button !== 0 || props.busy || pointer.value !== null) return
  travel = thumb.parentElement.getBoundingClientRect().width - thumb.getBoundingClientRect().width
  if (travel <= 2) return
  thumb.focus({ preventScroll: true })
  thumb.setPointerCapture(event.pointerId)
  pointer.value = event.pointerId
  startX = event.clientX
  progress.value = 0
}
function move(event: PointerEvent) {
  if (event.pointerId !== pointer.value) return
  const distance = event.clientX - startX
  progress.value = distance >= travel - 2 ? 100 : Math.max(0, Math.floor(distance * 100 / travel))
}
function release(event: PointerEvent) {
  if (event.pointerId !== pointer.value) return
  move(event)
  const done = progress.value === 100
  reset()
  if (done && !props.busy) emit('confirm')
}
function onKey(event: KeyboardEvent) {
  if (!['ArrowRight', 'ArrowLeft', 'Home', 'End', 'Enter', ' '].includes(event.key)) return
  event.stopPropagation()
  event.preventDefault()
  if (props.busy || pointer.value !== null) return
  if (event.key === 'ArrowRight') progress.value = Math.min(100, progress.value + 10)
  else if (event.key === 'ArrowLeft') progress.value = Math.max(0, progress.value - 10)
  else if (event.key === 'Home') progress.value = 0
  else if (event.key === 'End') progress.value = 100
  else if (event.key === 'Enter' && !event.repeat && progress.value === 100) {
    reset()
    emit('confirm')
  }
}
onMounted(() => window.addEventListener('blur', reset))
onUnmounted(() => window.removeEventListener('blur', reset))
</script>

<template>
  <div class="slide-confirm relative rounded-full p-1 select-none border text-[13px] font-semibold"
    :class="{ dragging: pointer !== null }" :style="{ '--position': percent + '%' }">
    <div class="relative h-9">
      <div aria-hidden="true" class="fill absolute inset-y-0 left-0 rounded-full" />
      <span aria-hidden="true" class="absolute inset-0 flex items-center justify-center pointer-events-none">{{ label }}</span>
      <div ref="handle" role="slider" tabindex="0" aria-valuemin="0" aria-valuemax="100"
        :aria-disabled="busy" :aria-valuenow="percent" :aria-label="'向右滑动' + action + '歌单'"
        :aria-valuetext="percent === 100 ? label : percent + '%'" title="向右拖到底后松开，或用方向键移至末端再按回车"
        class="thumb absolute inset-y-0 w-9 rounded-full flex items-center justify-center text-white shadow-sm touch-none cursor-grab active:cursor-grabbing"
        @pointerdown.prevent="start" @pointermove="move" @pointerup="release" @pointercancel="reset"
        @lostpointercapture="reset" @blur="reset" @keydown="onKey">
        <Trash2 v-if="percent === 100" class="w-4 h-4" />
        <ChevronsRight v-else class="w-5 h-5" />
      </div>
    </div>
  </div>
</template>

<style scoped>
.slide-confirm {
  color: var(--ms-accent);
  background: var(--ms-accent-soft);
  border-color: color-mix(in srgb, currentColor 35%, transparent);
}
.thumb {
  background: var(--ms-accent);
  left: var(--position);
  transform: translateX(calc(-1 * var(--position)));
}
.fill { width: var(--position); background: color-mix(in srgb, currentColor 12%, transparent); }
@media (prefers-reduced-motion: no-preference) {
  .slide-confirm:not(.dragging) .thumb { transition: left 180ms ease-out, transform 180ms ease-out; }
  .slide-confirm:not(.dragging) .fill { transition: width 180ms ease-out; }
}
</style>
