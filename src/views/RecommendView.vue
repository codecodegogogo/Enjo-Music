<script setup lang="ts">
import PlaylistSurface from '@/components/PlaylistSurface.vue'
import { computed, onUnmounted, ref, shallowRef, watch } from 'vue'
import { ListPlus, Play, RefreshCw, Undo2 } from 'lucide-vue-next'
import MusicListTable from '@/components/MusicListTable.vue'
import { appStore, createPlaylist, pushToast } from '@/core/store'
import { player } from '@/core/player'
import { dayStart, historyRows, loadListening, songKey } from '@/core/listening'
import { preferences, selectTracks, type Picked } from '@/core/recommend'
import { getLeaderboards, getLeaderboardDetail, searchMusic } from '@/core/music'
import { usePageRequests } from '@/core/pageRequests'
import { isTauriRuntime, tauriApi } from '@/services/tauri'
import type { MusicInfo } from '@/types/lx'

const picks = shallowRef<Picked[]>([])
const tracks = computed(() => picks.value.map(p => p.track))
const reasons = computed(() => new Map(picks.value.map(p => [p.track.id, p.reason])))
const loading = ref(true)
const saving = ref(false)
const status = ref('')
const lastHidden = shallowRef<Picked>()
const blocked = new Set<string>()
let batch = 0
let disposed = false
const feedbackKey = 'recommend_hidden_v1'
const issueKey = 'recommend_issue_v1'
interface Issue { picks: Picked[]; batch: number; status: string }
let writes = Promise.resolve()

function saveIssue() {
  if (!isTauriRuntime()) return
  const issue: Issue = { picks: picks.value, batch, status: status.value }
  writes = writes.then(() => tauriApi.setAppData(issueKey, issue))
    .catch(() => { pushToast('error', '本期推荐未能保存到本地') })
}

function persistFeedback() {
  if (isTauriRuntime()) void tauriApi.setAppData(feedbackKey, [...blocked]).catch(() => pushToast('error', '未能保存推荐偏好'))
}
function hide(track: MusicInfo) {
  lastHidden.value = picks.value.find(p => p.track.id === track.id)
  blocked.add(songKey(track))
  picks.value = picks.value.filter(p => p.track.id !== track.id)
  persistFeedback()
  saveIssue()
}
function undo() {
  if (!lastHidden.value) return
  blocked.delete(songKey(lastHidden.value.track))
  picks.value = [lastHidden.value, ...picks.value].slice(0, 30)
  lastHidden.value = undefined
  persistFeedback()
  saveIssue()
}
async function savePlaylist() {
  if (saving.value || !tracks.value.length) return
  const now = new Date()
  const date = [now.getFullYear(), now.getMonth() + 1, now.getDate()].map(n => String(n).padStart(2, '0')).join('-')
  const base = '猜你想听 ' + date
  const names = new Set(appStore.userLists.map(list => list.name))
  let name = base
  for (let i = 2; names.has(name); i++) name = base + '（' + i + '）'
  saving.value = true
  try { await createPlaylist(name, tracks.value) }
  catch { pushToast('error', '添加歌单失败，请稍后重试') }
  finally { saving.value = false }
}

async function chart(current: () => boolean) {
  if (!current()) return []
  const boards = await getLeaderboards('kw')
  if (!current()) return []
  const board = boards.find(b => /热歌|流行/.test(b.name)) ?? boards[0]
  if (!board) return []
  return (await getLeaderboardDetail(board.source, board.bangid)).list
}
async function refresh(change = false) {
  if (loading.value || !appStore.ready || !scope.active.value) return
  const current = scope.ticket()
  loading.value = true
  try {
    const today = dayStart(Date.now())
    if (change) batch++
    const native = isTauriRuntime()
    const list = (id: string) => native ? tauriApi.dbGetListMusics(id, () => !disposed && current()).catch(() => []) : Promise.resolve([])
    const playlists = appStore.userLists.filter(l => l.id !== 'love' && l.id !== 'default')
    const selected = Array.from({ length: Math.min(2, playlists.length) }, (_, i) => playlists[(batch * 2 + i) % playlists.length])
    const [loved, defaults, library] = await Promise.all([
      list('love'), list('default'),
      Promise.all(selected.map(l => list(l.id))),
      loadListening(),
    ])
    if (disposed || !current()) return
    const recent = [...appStore.recentPlays]
    const profile = preferences(historyRows.value, recent, loved, Date.now())
    const pool: Picked[] = []
    function add(items: MusicInfo[], reason: string) {
      for (const track of items) pool.push({ track, reason })
    }
    add(appStore.localMusics, '本地曲库')
    add(loved, '收藏回听')
    add(defaults, '来自默认列表')
    library.forEach((items, i) => add(items, '歌单 · ' + selected[i].name))
    add(recent, '最近收听')
    const previous = new Set(tracks.value.map(songKey))
    const choose = () => selectTracks(pool, profile, blocked, previous, today / 1000 + batch * 7919)
    const artists = profile.top.filter(s => s.length <= 45 && !/[\\/:]/.test(s)).slice(0, 12)
    const names = Array.from({length: Math.min(4, artists.length)}, (_, i) => artists[(batch * 3 + i) % artists.length])
    // Only request catalog metadata. Ranking and listening history stay on this device.
    const searches = names.map(async name => {
      const result = await searchMusic(name, 'kw', 1, 24)
      if (!current()) return []
      return result.list.filter(t => t.singer.toLowerCase().includes(name.toLowerCase()))
    })
    const results = await Promise.all([ ...searches, chart(current) ].map(async task => {
      let timer: number | undefined
      try {
        return await Promise.race([task, new Promise<MusicInfo[]>(resolve => { timer = window.setTimeout(() => resolve([]), 6000) })])
      } catch { return [] as MusicInfo[] }
      finally { window.clearTimeout(timer) }
    }))
    if (disposed || !current()) return
    names.forEach((name,i) => add(results[i], '偏爱 · ' + name))
    add(results[names.length], '热门探索')
    const next = choose()
    if (!next.length && picks.value.length) {
      pushToast('info', '暂时没有合适的新歌，已保留本期推荐')
      return
    }
    if (change && next.length && next.every(p => previous.has(songKey(p.track)))) pushToast('info', '暂时没有更多新歌，已调整顺序')
    picks.value = next
    lastHidden.value = undefined
    status.value = !results.some(r => r.length) ? '在线曲库暂不可用，优先展示已有歌曲'
      : profile.top.length ? '根据近期收听与收藏推荐' : '先听听热门歌曲，积累偏好后更新推荐'
    if (next.length) saveIssue()
  } catch {
    if (!current()) return
    if (picks.value.length) pushToast('error', '换期失败，已保留本期推荐')
    else status.value = '推荐加载失败，请重试'
  }
  finally {
    loading.value = false
    if (!current() && scope.active.value && !disposed) void refresh()
  }
}
const scope = usePageRequests('recommend')
let initialized = false, initializing = false
async function initialize() {
  if (!appStore.ready || !scope.active.value || initializing) return
  if (initialized) { if (!picks.value.length && !loading.value) void refresh(); return }
  initializing = true
  const current = scope.ticket()
  try {
  const [hidden, issue] = isTauriRuntime() ? await Promise.all([
    tauriApi.getAppData<string[]>(feedbackKey).catch(() => null),
    tauriApi.getAppData<Issue>(issueKey).catch(() => null),
  ]) : [null, null]
  if (disposed || !current()) return
  initialized = true
  if (Array.isArray(hidden)) for (const key of hidden) blocked.add(key)
  loading.value = false
  if (issue && Array.isArray(issue.picks) && issue.picks.every(p => p?.track?.id && typeof p.track.singer === 'string' && typeof p.track.name === 'string')) {
    picks.value = issue.picks.filter(p => !blocked.has(songKey(p.track)))
    batch = issue.batch
    status.value = issue.status
  } else await refresh()
  } finally {
    initializing = false
    if (!initialized && scope.active.value && appStore.ready && !disposed) void initialize()
  }
}
watch([() => appStore.ready, scope.active], () => { void initialize() }, { immediate: true })
onUnmounted(() => { disposed = true })
</script>

<template>
  <PlaylistSurface>
    <div class="pt-[74px] pb-[112px] px-8 lg:px-10 space-y-6">
      <div>
        <h1 class="ms-page-title text-[var(--ms-text)]">猜你想听</h1>
        <p class="text-[13px] text-[var(--ms-muted)] mt-1">{{ loading ? '正在挑选歌曲…' : status }}<span v-if="tracks.length"> · {{ tracks.length }} 首</span></p>
      </div>
      <div class="flex items-center flex-wrap gap-2 mb-6 text-[13px]">
        <button class="ms-pill-primary h-9 px-5 disabled:opacity-45" :disabled="!tracks.length" @click="player.playTrack(tracks[0], tracks)"><Play class="w-3.5 h-3.5 fill-current" />播放全部</button>
        <button class="ms-pill-secondary h-9 px-4" :disabled="loading || saving" @click="refresh(true)"><RefreshCw class="w-3.5 h-3.5" :class="{'animate-spin': loading}" />换一期</button>
        <button class="ms-pill-secondary h-9 px-4 disabled:opacity-45" :disabled="!tracks.length || saving || loading" @click="savePlaylist"><ListPlus class="w-4 h-4" />添加歌单</button>
        <button v-if="lastHidden" class="ms-pill-secondary h-9 px-3 ml-auto" @click="undo"><Undo2 class="w-3.5 h-3.5" />撤销不感兴趣</button>
      </div>
      <MusicListTable :tracks="tracks" :reasons="reasons" :loading="loading && !tracks.length" empty-text="还没有合适的歌曲，听几首歌或稍后换一期" @dislike="hide" />
    </div>
  </PlaylistSurface>
</template>
