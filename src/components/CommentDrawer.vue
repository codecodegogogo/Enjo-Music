<script setup lang="ts">
import { nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import { Loader2, MessageCircle, RefreshCw, ThumbsUp, X } from 'lucide-vue-next'
import { comments } from '@/core/comments'
import { playerState } from '@/core/player'
import { appStore } from '@/core/store'
import { ONLINE_SOURCES, SOURCE_META } from '@/types/lx'
const state = comments.state
const panel = ref<HTMLElement | null>(null)
const closeButton = ref<HTMLButtonElement | null>(null)
const content = ref<HTMLElement | null>(null)
let previousFocus: HTMLElement | null = null
watch(() => state.open, async open => {
  if (open) { previousFocus = document.activeElement as HTMLElement; await nextTick(); closeButton.value?.focus() }
  else { previousFocus?.focus(); previousFocus = null }
})
watch(() => [playerState.currentMusic?.source, playerState.currentMusic?.id], () => {
  if (state.open && playerState.currentMusic) void comments.show(playerState.currentMusic)
  else if (state.open) comments.close()
})
watch(() => [state.music?.source, state.music?.id, state.source, state.sort], () => { if (content.value) content.value.scrollTop = 0 })
function outside(event: PointerEvent) {
  const target = event.target as Element | null
  if (state.open && !panel.value?.contains(target) && !target?.closest('[data-comment-toggle]')) comments.close()
}
function escape(event: KeyboardEvent) {
  if (state.open && event.key === 'Escape') { event.stopImmediatePropagation(); comments.close() }
}
function hideAvatar(event: Event) { (event.target as HTMLImageElement).style.visibility = 'hidden' }
onMounted(() => { document.addEventListener('pointerdown', outside); window.addEventListener('keydown', escape, true) })
onUnmounted(() => { document.removeEventListener('pointerdown', outside); window.removeEventListener('keydown', escape, true); comments.close() })
</script>
<template>
  <Teleport to="body">
    <Transition name="drawer-right">
      <aside v-if="state.open" ref="panel" role="dialog" aria-label="歌曲评论"
        class="comment-drawer fixed right-4 top-[72px] bottom-[108px] z-[95] w-[440px] max-w-[calc(100vw-32px)] rounded-2xl shadow-2xl flex flex-col overflow-hidden"
        :class="appStore.showPlayDetail ? 'comment-drawer--overlay bg-[#17171d]/95 border border-white/15 backdrop-blur-xl' : 'ms-popover-panel'">
        <header class="shrink-0 px-5 pt-4 pb-3 border-b border-[var(--ms-hairline)]">
          <div class="flex items-center justify-between gap-3">
            <h2 class="min-w-0 flex-1 text-[15px] font-semibold text-[var(--ms-text)] truncate" :title="`${state.music?.name || ''} — ${state.music?.singer || ''}`">{{ state.music?.name }} — {{ state.music?.singer }}</h2>
            <div class="flex gap-1">
              <button type="button" class="ms-icon-btn w-8 h-8 text-[var(--ms-muted)]" aria-label="刷新评论" title="刷新评论" :disabled="state.loading || state.unsupported" @click="comments.refresh()"><RefreshCw class="w-4 h-4" /></button>
              <button ref="closeButton" type="button" class="ms-icon-btn w-8 h-8 text-[var(--ms-muted)]" aria-label="关闭评论" title="关闭评论" @click="comments.close()"><X class="w-[18px] h-[18px]" /></button>
            </div>
          </div>
          <div class="mt-2 flex flex-wrap gap-1" role="group" aria-label="评论平台">
            <button v-for="source in ONLINE_SOURCES" :key="source" type="button" :aria-pressed="state.source === source"
              class="h-7 px-2 rounded-full text-[11px] transition-colors" :class="state.source === source ? 'bg-[var(--ms-accent-soft)] text-[var(--ms-accent)]' : 'text-[var(--ms-muted)] hover:bg-[var(--ms-hover)]'"
              :title="'查看' + SOURCE_META[source].name + '的评论'" @click="comments.setSource(source)">{{ SOURCE_META[source].name }}</button>
          </div>
          <div class="mt-3 flex items-center gap-1" role="tablist" aria-label="评论排序">
            <button v-for="sort in [{ id: 'hot' as const, label: '热门评论' }, { id: 'latest' as const, label: '最新评论' }]" :key="sort.id" type="button" role="tab" :aria-selected="state.sort === sort.id"
              class="px-3 h-7 rounded-full text-[12px] transition-colors" :class="state.sort === sort.id ? 'bg-[var(--ms-accent-soft)] text-[var(--ms-accent)]' : 'text-[var(--ms-muted)] hover:bg-[var(--ms-hover)]'" @click="comments.setSort(sort.id)">{{ sort.label }}</button>
            <span v-if="state.total > 0" class="ml-auto text-[11px] text-[var(--ms-muted)]">{{ state.total.toLocaleString() }} 条</span>
          </div>
        </header>
        <div ref="content" class="flex-1 min-h-0 overflow-y-auto px-5" :aria-busy="state.loading">
          <div v-if="state.loading && !state.items.length" class="py-16 flex flex-col items-center gap-3 text-[var(--ms-muted)]" role="status"><Loader2 class="w-6 h-6 animate-spin" /><p class="text-[12px]">正在加载评论…</p></div>
          <div v-else-if="state.unsupported || (!state.items.length && !state.error)" class="py-16 flex flex-col items-center gap-3 text-[var(--ms-muted)]"><MessageCircle class="w-8 h-8 opacity-50" /><p class="text-[12px]">{{ state.unsupported ? '本地歌曲暂无在线评论' : state.sort === 'hot' ? '暂无热门评论' : '暂无评论' }}</p></div>
          <article v-for="item in state.items" :key="item.id" class="py-4 border-b border-[var(--ms-hairline)] flex gap-3">
            <div class="relative w-8 h-8 rounded-full bg-[var(--ms-press)] flex items-center justify-center shrink-0 text-[12px] text-[var(--ms-muted)] overflow-hidden">{{ item.userName.slice(0, 1) }}<img v-if="item.avatar" :src="item.avatar" alt="" loading="lazy" referrerpolicy="no-referrer" class="absolute inset-0 w-full h-full object-cover" @error="hideAvatar" /></div>
            <div class="min-w-0 flex-1">
              <div class="flex items-center justify-between gap-2"><span class="text-[12px] font-medium text-[var(--ms-text)] truncate">{{ item.userName }}</span><span v-if="item.likedCount > 0" class="inline-flex items-center gap-1 shrink-0 text-[11px] text-[var(--ms-muted)]"><ThumbsUp class="w-3 h-3" />{{ item.likedCount.toLocaleString() }}</span></div>
              <p class="mt-1.5 text-[13px] leading-[1.75] whitespace-pre-wrap break-words text-[var(--ms-text)]">{{ item.text }}</p>
              <div v-if="item.replies.length" class="mt-2 px-3 py-2 rounded-lg bg-[var(--ms-hover)] space-y-2"><p v-for="reply in item.replies" :key="reply.id" class="text-[12px] leading-relaxed whitespace-pre-wrap break-words text-[var(--ms-muted)]"><span class="font-medium text-[var(--ms-text)]">{{ reply.userName }}：</span>{{ reply.text }}</p></div>
              <p v-if="item.timeText" class="mt-2 text-[10px] text-[var(--ms-muted)]">{{ item.timeText }}</p>
            </div>
          </article>
          <div v-if="state.error" class="py-8 text-center" role="status"><p class="text-[12px] text-[var(--ms-muted)]">{{ state.error }}</p><button type="button" class="mt-3 px-4 h-8 rounded-full text-[12px] text-[var(--ms-accent)] bg-[var(--ms-accent-soft)]" :disabled="state.loading" @click="state.items.length ? comments.loadMore() : comments.refresh()">重新加载</button></div>
          <div v-else-if="state.items.length" class="py-4 flex justify-center"><button v-if="state.hasMore" type="button" class="h-8 px-4 rounded-full text-[12px] text-[var(--ms-muted)] hover:bg-[var(--ms-hover)] inline-flex items-center gap-2" :disabled="state.loading" @click="comments.loadMore()"><Loader2 v-if="state.loading" class="w-3.5 h-3.5 animate-spin" />{{ state.loading ? '正在加载…' : '加载更多' }}</button><span v-else class="text-[11px] text-[var(--ms-muted)]">已显示全部评论</span></div>
        </div>
      </aside>
    </Transition>
  </Teleport>
</template>
<style scoped>
.comment-drawer--overlay {
  --ms-text: #fff;
  --ms-muted: rgba(255, 255, 255, .6);
  --ms-hairline: rgba(255, 255, 255, .12);
  --ms-press: rgba(255, 255, 255, .14);
  --ms-hover: rgba(255, 255, 255, .07);
}
</style>
