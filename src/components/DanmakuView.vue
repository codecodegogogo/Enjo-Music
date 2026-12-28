<script setup lang="ts">
import { computed, onMounted, onUnmounted, reactive, ref, shallowRef, watch } from 'vue'
import { Loader2, MessageCircle } from 'lucide-vue-next'
import type { MusicInfo } from '@/types/lx'
import { createCommentController } from '@/core/comments'
import { createBubbleScheduler, extractDanmakuConfig, topLevelHotComments, type BubbleFrame } from '@/core/danmaku'
import { appStore } from '@/core/store'
const props = defineProps<{ music: MusicInfo | null; playing: boolean }>()
const controller = createCommentController()
const scheduler = createBubbleScheduler()
const host = ref<HTMLElement | null>(null)
const area = reactive({ width: 0, height: 0 })
const config = computed(() => extractDanmakuConfig(appStore.settings))
const pool = computed(() => topLevelHotComments(controller.state.items))
const items = shallowRef<BubbleFrame[]>([])
const visible = ref(!document.hidden)
const running = computed(() => props.playing && visible.value && pool.value.length > 0)
let lastTick = 0, frameId = 0
const mouseHeld = new Set<number>(), focusHeld = new Set<number>()
let observer: ResizeObserver | undefined
let measureContext: CanvasRenderingContext2D | null = null
function measure(text: string) {
  if (!measureContext) return Array.from(text).length * config.value.fontSize
  measureContext.font = `500 ${config.value.fontSize}px system-ui, sans-serif`
  return measureContext.measureText(text).width + 2
}
function render(delta: number, emit = true) {
  items.value = scheduler.tick(delta, area.width, area.height, config.value, pool.value, measure, emit)
}
function tick(now: number) {
  frameId = 0
  if (!running.value) return
  if (now - lastTick >= 1000 / 30) { render(now - lastTick); lastTick = now }
  frameId = requestAnimationFrame(tick)
}
function stop() {
  if (frameId) cancelAnimationFrame(frameId)
  frameId = 0
  lastTick = 0
}
function sync() {
  stop()
  if (!running.value) return
  lastTick = performance.now(); render(0); frameId = requestAnimationFrame(tick)
}
function reset() { stop(); scheduler.reset(); mouseHeld.clear(); focusHeld.clear(); items.value = []; sync() }
function hold(id: number, value: boolean, keyboard = false) {
  const held = keyboard ? focusHeld : mouseHeld
  if (value) held.add(id); else held.delete(id)
  scheduler.hold(id, mouseHeld.has(id) || focusHeld.has(id))
  render(0, false)
}
function visibilityChanged() { visible.value = !document.hidden }
watch(() => [props.music?.source, props.music?.id], () => {
  reset()
  if (props.music) void controller.show(props.music)
  else controller.close()
}, { immediate: true })
watch([() => config.value.fontSize, pool, () => area.width, () => area.height], reset)
watch(running, sync)
onMounted(() => {
  measureContext = document.createElement('canvas').getContext('2d')
  observer = new ResizeObserver(entries => { area.width = entries[0].contentRect.width; area.height = entries[0].contentRect.height })
  if (host.value) observer.observe(host.value)
  document.addEventListener('visibilitychange', visibilityChanged)
})
onUnmounted(() => { stop(); observer?.disconnect(); document.removeEventListener('visibilitychange', visibilityChanged); controller.close() })
</script>
<template>
  <div ref="host" class="bubble-view relative flex-1 min-h-0 w-full overflow-hidden" role="region" aria-label="热门一级评论气泡">
    <div v-for="item in items" :key="item.id" class="comment-bubble absolute top-0 flex items-center font-medium" :class="{ 'comment-bubble--held': item.held }" tabindex="0" :aria-label="item.text"
      :style="{ left: item.left + 'px', width: item.width + 'px', height: item.height + 'px', color: config.color, fontSize: config.fontSize + 'px', opacity: item.opacity, transform: `translate3d(0,${item.y}px,0) scale(${item.scale})`, '--bubble-color': config.color }"
      @pointerenter="hold(item.id, true)" @pointerleave="hold(item.id, false)" @focus="hold(item.id, true, true)" @blur="hold(item.id, false, true)">
      <p class="bubble-text line-clamp-4 w-full break-words">{{ item.text }}</p>
    </div>
    <div v-if="!pool.length" class="absolute inset-0 flex flex-col items-center justify-center gap-3 text-white/55">
      <Loader2 v-if="controller.state.loading" class="w-7 h-7 animate-spin" /><MessageCircle v-else class="w-9 h-9 opacity-50" />
      <p class="text-[14px]">{{ controller.state.loading ? '正在加载热门评论…' : controller.state.error || (!music ? '播放歌曲后显示评论气泡' : controller.state.unsupported ? '本地歌曲暂无热门评论' : '暂无热门一级评论') }}</p>
      <button v-if="controller.state.error" type="button" class="h-8 px-4 rounded-full bg-white/10 text-[12px] hover:bg-white/15" @click="controller.refresh()">重新加载</button>
    </div>
    <p v-else-if="!playing && !items.length" class="absolute inset-0 flex items-center justify-center text-[14px] text-white/45">播放后显示评论气泡</p>
  </div>
</template>
<style scoped>
.comment-bubble { box-sizing: border-box; padding: 14px 16px; border-radius: 24px; border: 1px solid color-mix(in srgb, var(--bubble-color) 24%, transparent); background: linear-gradient(145deg, rgba(255,255,255,.13), rgba(255,255,255,.045)); box-shadow: inset 0 1px 0 rgba(255,255,255,.12), 0 10px 28px rgba(0,0,0,.18); backdrop-filter: blur(14px); will-change: transform, opacity; cursor: default; transition: border-color 150ms, background-color 150ms, box-shadow 150ms, opacity 160ms linear; }
.comment-bubble::after { content: ''; position: absolute; left: 22px; bottom: -8px; width: 12px; height: 12px; border-radius: 50%; border: 1px solid color-mix(in srgb, var(--bubble-color) 20%, transparent); background: rgba(255,255,255,.06); }
.comment-bubble::before { content: ''; position: absolute; left: 14px; bottom: -16px; width: 5px; height: 5px; border-radius: 50%; background: color-mix(in srgb, var(--bubble-color) 28%, transparent); }
.comment-bubble--held { border-color: color-mix(in srgb, var(--bubble-color) 65%, transparent); background-color: rgba(255,255,255,.1); box-shadow: inset 0 1px 0 rgba(255,255,255,.15), 0 12px 34px rgba(0,0,0,.3); }
.comment-bubble:focus-visible { outline: 2px solid var(--bubble-color); outline-offset: 3px; }
.bubble-text { line-height: 1.45; text-shadow: 0 2px 7px rgba(0,0,0,.45); }
</style>
