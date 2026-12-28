<script setup lang="ts">
import { computed, onUnmounted, ref, watch } from 'vue'
import { CircleHelp, Headphones, Mic2, Music2 } from 'lucide-vue-next'
import { historyRows, listenResult, storageFailed, summarize } from '@/core/listening'
import { triggerGlobalSearch } from '@/core/store'

const days = ref(7)
const now = ref(Date.now())
const timer = window.setInterval(() => { now.value = Date.now() }, 30000)
onUnmounted(() => window.clearInterval(timer))
const stats = computed(() => summarize(historyRows.value, days.value, now.value))
const limit = ref(20)
watch(days, () => { limit.value = 20 })
const records = computed(() => historyRows.value.filter(r => r.start >= stats.value.daily[0].date).reverse())
const clock = new Intl.DateTimeFormat('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false })
const peak = computed(() => Math.max(1, ...stats.value.daily.map(d => d.seconds)))
function duration(seconds: number) {
  const mins = Math.floor(seconds / 60)
  if (!mins) return Math.floor(seconds) + ' 秒'
  return (mins >= 60 ? Math.floor(mins / 60) + ' 小时 ' : '') + mins % 60 + ' 分钟'
}
function label(date: number) {
  const d = new Date(date)
  return (d.getMonth()+1) + '/' + d.getDate()
}
</script>

<template>
  <div class="relative h-full overflow-y-auto select-none">
    <div class="pt-[80px] pb-[112px] px-8 lg:px-10 text-[var(--ms-text)] tnum">
      <div class="flex items-center justify-between mb-6">
        <h1 class="ms-page-title flex items-center gap-2">听歌统计
          <span title="按开始播放的日期统计。听满 15 秒或全曲的 90% 计 1 次，听满 90% 算完整收听，未满 15 秒主动切歌算跳过。时长包括短暂试听。" tabindex="0"><CircleHelp class="w-4 h-4 text-[var(--ms-muted)]" /></span>
        </h1>
        <div class="flex rounded-full bg-[var(--ms-hover)] p-1 gap-1 text-[12px]">
          <button v-for="n in [1,7,30]" :key="n" class="px-3 py-1.5 rounded-full transition-colors" :class="days === n ? 'bg-[var(--ms-bg-solid)] shadow-sm font-semibold' : 'text-[var(--ms-muted)]'" :aria-pressed="days === n" @click="days = n">{{ n === 1 ? '今天' : '近 ' + n + ' 天' }}</button>
        </div>
      </div>
      <p v-if="storageFailed" class="text-[var(--ms-accent)] text-sm mb-4">本地记录读写异常，统计可能不完整</p>
      <section class="rounded-2xl border border-[var(--ms-hairline)] p-6" style="background:linear-gradient(145deg,color-mix(in srgb,var(--ms-accent) 9%,transparent),transparent 85%)">
        <div class="flex items-start justify-between gap-3">
          <div v-for="[title, value] in [['收听时长', duration(stats.seconds)], ['播放次数',stats.plays], ['不同歌曲', stats.songs.length], ['完整收听',stats.complete], ['快速跳过',stats.skips]]" :key="title" class="shrink-0">
            <div class="text-[12px] text-[var(--ms-muted)]">{{ title }}</div>
            <div class="mt-1 text-[19px] lg:text-[22px] font-semibold">{{ value }}</div>
          </div>
        </div>
        <div v-if="days > 1 && stats.seconds" class="flex gap-1 mt-6">
          <div v-for="(day,i) in stats.daily" :key="day.date" class="flex-1 min-w-0 text-center" :title="label(day.date) + ' · ' + duration(day.seconds)">
            <div class="h-[106px] flex items-end justify-center">
              <div class="w-full max-w-9 rounded-t-md bg-[var(--ms-accent)] hover:opacity-100" :class="day.seconds === peak ? 'opacity-100' : 'opacity-60'" :style="{height: day.seconds ? Math.max(3, day.seconds / peak * 100) + '%' : '0'}" />
            </div>
            <div class="border-t border-[var(--ms-hairline)] pt-2 text-[10px] text-[var(--ms-muted)] whitespace-nowrap">{{ days === 7 || i % 5 === 1 || i === days-1 ? label(day.date) : '' }}</div>
          </div>
        </div>
      </section>
      <div v-if="!records.length" class="flex flex-col items-center text-[var(--ms-muted)] py-16 gap-3 text-[13px]">
        <Headphones class="w-9 h-9 opacity-50" />这段时间还没有收听记录
      </div>
      <div v-if="stats.plays" class="grid grid-cols-2 gap-8 mt-7">
        <section>
          <h2 class="flex items-center gap-2 font-semibold mb-2"><Music2 class="w-4 h-4 text-[var(--ms-accent)]" />常听歌曲</h2>
          <div v-for="(song,i) in stats.songs.slice(0,10)" :key="i" class="flex items-center gap-3 h-14 border-b border-[var(--ms-hairline)] text-[13px]">
            <span class="w-4 text-[var(--ms-muted)]">{{ i+1 }}</span>
            <div class="min-w-0 flex-1"><div class="truncate font-medium">{{ song.name }}</div><button type="button" class="block max-w-full text-[11px] text-[var(--ms-muted)] truncate text-left hover:text-[var(--ms-accent)] focus-visible:text-[var(--ms-accent)] outline-none transition-colors cursor-pointer" :title="`搜索歌手：${song.singer}`" @click="triggerGlobalSearch(song.singer)">{{ song.singer }}</button></div>
            <span class="text-[var(--ms-muted)]">{{ song.plays }} 次</span>
          </div>
        </section>
        <section>
          <h2 class="flex items-center gap-2 font-semibold mb-2"><Mic2 class="w-4 h-4 text-[var(--ms-accent)]" />常听歌手</h2>
          <div v-for="([name,seconds],i) in stats.artists.slice(0,10)" :key="name" class="flex items-center gap-3 h-14 border-b border-[var(--ms-hairline)] text-[13px]">
            <span class="w-4 text-[var(--ms-muted)]">{{ i+1 }}</span>
            <div class="min-w-0 flex-1"><button type="button" class="block max-w-full truncate text-left font-medium hover:text-[var(--ms-accent)] focus-visible:text-[var(--ms-accent)] outline-none transition-colors cursor-pointer" :title="`搜索歌手：${name}`" @click="triggerGlobalSearch(name)">{{ name }}</button><div class="h-1 mt-1.5 rounded-full bg-[var(--ms-press)]"><div class="h-full rounded-full bg-[var(--ms-accent)] opacity-70" :style="{width: seconds / stats.artists[0][1] * 100 + '%'}" /></div></div>
            <span class="text-[var(--ms-muted)]">{{ duration(seconds) }}</span>
          </div>
        </section>
      </div>
      <section v-if="records.length" class="mt-8">
        <h2 class="font-semibold mb-3">收听明细</h2>
        <div v-for="row in records.slice(0, limit)" :key="row.start"
          class="grid grid-cols-[92px_minmax(0,2fr)_minmax(0,1fr)_96px_64px] items-center gap-3 border-b border-[var(--ms-hairline)] h-11 text-[12px] text-[var(--ms-muted)]">
          <span>{{ label(row.start) }} {{ clock.format(row.start) }}</span>
          <span class="truncate text-[13px] text-[var(--ms-text)]" :title="row.name">{{ row.name }}</span>
          <button type="button" class="truncate text-left hover:text-[var(--ms-accent)] focus-visible:text-[var(--ms-accent)] outline-none transition-colors cursor-pointer" :title="`搜索歌手：${row.singer || '未知歌手'}`" @click="triggerGlobalSearch(row.singer || '未知歌手')">{{ row.singer || '未知歌手' }}</button>
          <span class="text-right">{{ Math.floor(row.seconds / 60) }}:{{ String(Math.floor(row.seconds % 60)).padStart(2,'0') }}</span>
          <span class="text-right">{{ listenResult(row) }}</span>
        </div>
        <button v-if="records.length > limit" class="ms-pill-secondary h-8 px-4 text-xs mt-4" @click="limit += 20">查看更多</button>
      </section>
    </div>
  </div>
</template>
