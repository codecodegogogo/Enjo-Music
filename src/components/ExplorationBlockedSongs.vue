<script setup lang="ts">
import { computed, ref } from 'vue'
import { ChevronDown, ChevronUp, Undo2 } from 'lucide-vue-next'
import { blockedExplorationSongs, loadExplorationFeedback, setExplorationBlocked, type BlockedExplorationSong } from '@/core/explorationFeedback'
import { pushToast } from '@/core/store'
import { useWindowedRows } from '@/core/useWindowedRows'

const expanded = ref(false)
const search = ref('')
const pending = ref(new Set<string>())
const failed = ref(false)
const filtered = computed(() => blockedExplorationSongs.value.filter(song =>
  (song.name + ' ' + song.singer).toLowerCase().includes(search.value.trim().toLowerCase())))
const { rowsRef, visibleRows, spacing } = useWindowedRows(() => filtered.value, 52)
async function load() {
  try { await loadExplorationFeedback(); failed.value = false }
  catch { failed.value = true }
}
void load()
async function unblock(song: BlockedExplorationSong) {
  if (pending.value.has(song.key)) return
  pending.value.add(song.key)
  try { await setExplorationBlocked(song, false); pushToast('success', '已解除歌曲屏蔽') }
  catch { pushToast('error', '解除屏蔽未能保存，请重试') }
  finally { pending.value.delete(song.key) }
}
</script>

<template>
  <div class="px-5 py-3.5">
    <button type="button" class="w-full flex items-center justify-between gap-3 text-[13.5px] text-[var(--ms-text)]"
      :aria-expanded="expanded" @click="expanded = !expanded">
      <span>已屏蔽歌曲<span class="ml-2 text-[12px] text-[var(--ms-muted)]">{{ blockedExplorationSongs.length }}</span></span>
      <ChevronUp v-if="expanded" class="w-4 h-4" /><ChevronDown v-else class="w-4 h-4" />
    </button>
    <div v-if="expanded" class="mt-3">
      <button v-if="failed" type="button" class="text-[12px] text-[var(--ms-accent)]" @click="load">读取失败，重试</button>
      <template v-else>
        <input v-if="blockedExplorationSongs.length > 5" v-model="search" aria-label="搜索已屏蔽歌曲" placeholder="搜索歌曲或歌手"
          class="w-full h-8 px-3 mb-2 rounded-lg border border-[var(--ms-hairline)] bg-transparent text-[12px] outline-none" />
        <p v-if="!filtered.length" class="text-[12px] text-[var(--ms-muted)]">{{ search ? '没有匹配的歌曲' : '暂无屏蔽歌曲' }}</p>
        <div v-else class="max-h-[260px] overflow-y-auto">
          <div ref="rowsRef" :style="spacing">
            <div v-for="{ item: song } in visibleRows" :key="song.key" class="h-[52px] flex items-center justify-between gap-3">
              <div class="min-w-0"><p class="truncate text-[13px] text-[var(--ms-text)]">{{ song.name }}</p><p class="truncate text-[11px] text-[var(--ms-muted)]">{{ song.singer }}</p></div>
              <button type="button" class="shrink-0 flex items-center gap-1 text-[12px] text-[var(--ms-accent)] disabled:opacity-50"
                :aria-label="'解除屏蔽：' + song.name" :disabled="pending.has(song.key)" @click="unblock(song)"><Undo2 class="w-3.5 h-3.5" />解除屏蔽</button>
            </div>
          </div>
        </div>
      </template>
    </div>
  </div>
</template>
