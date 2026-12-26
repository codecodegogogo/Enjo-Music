<script setup lang="ts">
import PlaylistSurface from '@/components/PlaylistSurface.vue'
import SlideConfirm from '@/components/SlideConfirm.vue'
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { convertFileSrc } from '@tauri-apps/api/core'
import { open } from '@tauri-apps/plugin-dialog'
import {
  Play,
  Search,
  Trash2,
  Disc3,
  Heart,
  ListMusic,
  X,
  Camera,
  RotateCcw,
  Pencil,
  AlertTriangle,
} from 'lucide-vue-next'
import MusicListTable from '@/components/MusicListTable.vue'
import { player } from '@/core/player'
import { isTauriRuntime, tauriApi } from '@/services/tauri'
import {
  appStore,
  clearPlaylistCover,
  deletePlaylist,
  loadPlaylistMusics,
  pushToast,
  refreshPlaylists,
  removeMusicsFromList,
  setPlaylistCover,
  updateCustomPlaylistInfo,
} from '@/core/store'
import type { MusicInfo } from '@/types/lx'

const filterText = ref('')

const updatingCover = ref(false)

// Edit custom playlist modal state
const editModalOpen = ref(false)
const editName = ref('')
const editDesc = ref('')
const editCoverDraft = ref<string | null>(null)
const editCoverChanged = ref(false)
const editCoverBusy = ref(false)
const savingEdit = ref(false)

const confirmModalMode = ref<'delete' | 'clear' | null>(null)
const confirmActionBusy = ref(false)
const confirmListId = ref('')
watch(() => appStore.activeListId, closeConfirmModal)

const isCustomUserList = computed(
  () => appStore.activeListId !== 'default' && appStore.activeListId !== 'love',
)

const customCoverUrl = computed(() =>
  isCustomUserList.value ? appStore.playlistCovers[appStore.activeListId] || '' : '',
)

const playlistDesc = computed(() =>
  isCustomUserList.value ? appStore.playlistDescs[appStore.activeListId] || '' : '',
)

const playlistTitle = computed(() => {
  if (appStore.activeListId === 'default') return '试听列表'
  if (appStore.activeListId === 'love') return '我的收藏'
  return appStore.userLists.find((l) => l.id === appStore.activeListId)?.name || '歌单'
})

// Collect up to 4 distinct cover images for Apple Music mosaic artwork on non-love playlists
const mosaicCovers = computed(() => {
  if (appStore.activeListId === 'love') return []
  const seen = new Set<string>()
  const pics: string[] = []
  for (const m of appStore.activeListMusics) {
    const pic = m.meta?.picUrl
    if (pic && !seen.has(pic)) {
      seen.add(pic)
      pics.push(pic)
      if (pics.length >= 4) break
    }
  }
  return pics
})

// Atmospheric hero cover wash for custom playlists (matching online playlist detail hero)
const heroWashCover = computed(() => {
  if (!isCustomUserList.value) return ''
  return customCoverUrl.value || mosaicCovers.value[0] || ''
})

async function buildSquareCoverDataUrl(filePath: string): Promise<string> {
  const assetUrl = convertFileSrc(filePath)
  const resp = await fetch(assetUrl)
  if (!resp.ok) throw new Error('无法读取所选图片文件')
  const blob = await resp.blob()
  const objectUrl = URL.createObjectURL(blob)
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image()
      el.onload = () => resolve(el)
      el.onerror = () => reject(new Error('图片格式不受支持或文件已损坏'))
      el.src = objectUrl
    })
    const side = Math.min(img.naturalWidth || img.width, img.naturalHeight || img.height)
    if (side <= 0) throw new Error('无效的图片尺寸')
    const targetSize = Math.min(640, side)
    const sx = Math.floor(((img.naturalWidth || img.width) - side) / 2)
    const sy = Math.floor(((img.naturalHeight || img.height) - side) / 2)

    const canvas = document.createElement('canvas')
    canvas.width = targetSize
    canvas.height = targetSize
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('无法创建图片画布')
    ctx.drawImage(img, sx, sy, side, side, 0, 0, targetSize, targetSize)

    const webp = canvas.toDataURL('image/webp', 0.9)
    if (webp.startsWith('data:image/webp')) return webp
    return canvas.toDataURL('image/jpeg', 0.9)
  } finally {
    URL.revokeObjectURL(objectUrl)
  }
}

async function handleChangeCover() {
  if (!isCustomUserList.value || updatingCover.value) return
  if (!isTauriRuntime()) {
    pushToast('info', '请在桌面端选择本地图片更换歌单封面')
    return
  }
  try {
    const selected = await open({
      multiple: false,
      title: '选择歌单封面图片',
      filters: [
        {
          name: '图片文件',
          extensions: ['png', 'jpg', 'jpeg', 'webp', 'bmp', 'gif'],
        },
      ],
    })
    if (!selected || typeof selected !== 'string') return

    updatingCover.value = true
    const dataUrl = await buildSquareCoverDataUrl(selected)
    await setPlaylistCover(appStore.activeListId, dataUrl)
    pushToast('success', '已更新歌单封面')
  } catch (err) {
    pushToast('error', `更换封面失败：${err instanceof Error ? err.message : String(err)}`)
  } finally {
    updatingCover.value = false
  }
}

async function handleClearCover() {
  if (!isCustomUserList.value || !customCoverUrl.value) return
  await clearPlaylistCover(appStore.activeListId)
  pushToast('info', '已恢复默认封面')
}

function openEditModal() {
  if (!isCustomUserList.value) return
  editName.value = playlistTitle.value
  editDesc.value = playlistDesc.value
  editCoverDraft.value = customCoverUrl.value || null
  editCoverChanged.value = false
  editModalOpen.value = true
}

function closeEditModal() {
  if (savingEdit.value) return
  editModalOpen.value = false
}

async function handlePickEditCover() {
  if (editCoverBusy.value) return
  if (!isTauriRuntime()) {
    pushToast('info', '请在桌面端选择本地图片更换歌单封面')
    return
  }
  try {
    const selected = await open({
      multiple: false,
      title: '选择歌单封面图片',
      filters: [
        {
          name: '图片文件',
          extensions: ['png', 'jpg', 'jpeg', 'webp', 'bmp', 'gif'],
        },
      ],
    })
    if (!selected || typeof selected !== 'string') return

    editCoverBusy.value = true
    editCoverDraft.value = await buildSquareCoverDataUrl(selected)
    editCoverChanged.value = true
  } catch (err) {
    pushToast('error', `读取封面失败：${err instanceof Error ? err.message : String(err)}`)
  } finally {
    editCoverBusy.value = false
  }
}

function handleResetEditCover() {
  editCoverDraft.value = null
  editCoverChanged.value = true
}

async function handleSaveEdit() {
  if (!isCustomUserList.value || savingEdit.value) return
  const nextName = editName.value.trim()
  if (!nextName) {
    pushToast('error', '歌单名称不能为空')
    return
  }
  savingEdit.value = true
  try {
    await updateCustomPlaylistInfo(appStore.activeListId, {
      name: nextName,
      desc: editDesc.value.trim(),
      cover: editCoverChanged.value ? editCoverDraft.value : undefined,
    })
    editModalOpen.value = false
    pushToast('success', '已保存歌单信息')
  } catch (err) {
    pushToast('error', `保存失败：${err instanceof Error ? err.message : String(err)}`)
  } finally {
    savingEdit.value = false
  }
}

function openConfirmModal(mode: 'delete' | 'clear') {
  confirmListId.value = appStore.activeListId
  confirmModalMode.value = mode
}

function closeConfirmModal() {
  if (!confirmActionBusy.value) confirmModalMode.value = null
}

async function executeConfirmedDestructiveAction() {
  const mode = confirmModalMode.value
  if (!mode || confirmActionBusy.value || confirmListId.value !== appStore.activeListId) return
  confirmActionBusy.value = true
  try {
    if (mode === 'delete' && isCustomUserList.value) {
      await deletePlaylist(appStore.activeListId)
    } else if (mode === 'clear') {
      await handleClearAll()
    }
    confirmModalMode.value = null
  } catch (err) {
    pushToast('error', `操作失败：${err instanceof Error ? err.message : String(err)}`)
  } finally {
    confirmActionBusy.value = false
  }
}

function handleGlobalKeydown(e: KeyboardEvent) {
  if (e.key === 'Escape') {
    if (confirmModalMode.value) {
      closeConfirmModal()
      return
    }
    if (editModalOpen.value) {
      closeEditModal()
    }
  }
}

onMounted(() => window.addEventListener('keydown', handleGlobalKeydown))
onUnmounted(() => window.removeEventListener('keydown', handleGlobalKeydown))

const filteredMusics = computed(() => {
  const raw = filterText.value.trim()
  if (!raw) return appStore.activeListMusics
  const caseSensitive = Boolean(appStore.settings['player.caseSensitiveInSearch'])
  const q = caseSensitive ? raw : raw.toLowerCase()
  const norm = (s: string) => (caseSensitive ? s : s.toLowerCase())
  return appStore.activeListMusics.filter(
    (m) =>
      norm(m.name).includes(q) ||
      norm(m.singer).includes(q) ||
      norm(String(m.meta?.albumName || '')).includes(q),
  )
})

function playAll() {
  if (filteredMusics.value.length > 0) {
    void player.playTrack(filteredMusics.value[0], filteredMusics.value)
  }
}

async function handleRemove(track: MusicInfo) {
  await removeMusicsFromList(appStore.activeListId, [track.id])
}

async function handleClearAll() {
  if (appStore.activeListMusics.length === 0) return
  await tauriApi.dbClearListMusics(appStore.activeListId)
  await loadPlaylistMusics(appStore.activeListId)
  await refreshPlaylists()
  pushToast('info', `已清空「${playlistTitle.value}」`)
}
</script>

<template>
  <PlaylistSurface :key="appStore.activeListId" :cover="heroWashCover" :favorite="appStore.activeListId === 'love'">
      <div class="relative z-10 pt-[74px] pb-[112px] px-8 lg:px-10">
        <!-- Apple Music Playlist Hero -->
        <div class="flex flex-col sm:flex-row items-start sm:items-stretch gap-6 pb-7">
          <!-- Square 144px Artwork / Custom Cover / Mosaic Tile -->
          <div
            class="group relative w-[144px] h-[144px] rounded-[13px] overflow-hidden shrink-0 flex items-center justify-center"
            :class="isCustomUserList ? 'cursor-pointer' : ''"
            style="box-shadow: 0 16px 36px var(--ms-card-shade)"
            :title="isCustomUserList ? '点击更换歌单封面' : undefined"
            @click="isCustomUserList && handleChangeCover()"
          >
            <!-- Favorite Heart Signature Gradient -->
            <div
              v-if="appStore.activeListId === 'love'"
              class="w-full h-full flex items-center justify-center text-white"
              style="background: linear-gradient(135deg, #ff6384 0%, #fa3a51 48%, #c71632 100%)"
            >
              <Heart class="w-13 h-13 fill-current drop-shadow-md" />
            </div>

            <!-- Dedicated Custom Cover for User-Created Playlists -->
            <img
              v-else-if="customCoverUrl"
              :src="customCoverUrl"
              alt="cover"
              class="w-full h-full object-cover"
              referrerpolicy="no-referrer"
            />

            <!-- 2x2 Cover Mosaic when 4 covers available -->
            <div
              v-else-if="mosaicCovers.length >= 4"
              class="w-full h-full grid grid-cols-2 grid-rows-2"
            >
              <img
                v-for="(pic, idx) in mosaicCovers"
                :key="idx"
                :src="pic"
                alt=""
                class="w-full h-full object-cover"
                referrerpolicy="no-referrer"
              />
            </div>

            <!-- Single Cover -->
            <img
              v-else-if="mosaicCovers.length > 0"
              :src="mosaicCovers[0]"
              alt=""
              class="w-full h-full object-cover"
              referrerpolicy="no-referrer"
            />

            <!-- Clean Fallback Graphic -->
            <div
              v-else
              class="w-full h-full flex items-center justify-center bg-[var(--ms-hover)] text-[var(--ms-muted)]"
            >
              <Disc3 v-if="appStore.activeListId === 'default'" class="w-14 h-14 opacity-60" />
              <ListMusic v-else class="w-14 h-14 opacity-60" />
            </div>

            <!-- Hover Overlay for Custom Playlist Cover Editing -->
            <div
              v-if="isCustomUserList"
              class="absolute inset-0 bg-black/45 backdrop-blur-[2px] flex flex-col items-center justify-center gap-1.5 text-white transition-opacity duration-150"
              :class="updatingCover ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'"
            >
              <Camera class="w-6 h-6" />
              <span class="text-[12px] font-medium">
                {{ updatingCover ? '处理中…' : customCoverUrl ? '更换封面' : '设置封面' }}
              </span>
            </div>

            <!-- Reset Custom Cover Button -->
            <button
              v-if="isCustomUserList && customCoverUrl && !updatingCover"
              type="button"
              class="absolute top-2 right-2 z-10 w-7 h-7 rounded-full bg-black/55 hover:bg-black/75 text-white flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity duration-150"
              title="恢复默认封面"
              aria-label="恢复默认封面"
              @click.stop="handleClearCover"
            >
              <RotateCcw class="w-3.5 h-3.5" />
            </button>
          </div>

          <!-- Metadata & Actions (top title anchored, middle reserved for description, bottom actions aligned with cover bottom) -->
          <div class="min-w-0 flex-1 flex flex-col justify-between min-h-[144px] py-0.5">
            <div class="flex flex-wrap items-baseline gap-x-3 gap-y-1 min-w-0">
              <h1
                class="text-[28px] lg:text-[32px] font-bold tracking-[-0.03em] text-[var(--ms-text)] leading-none truncate max-w-full"
              >
                {{ playlistTitle }}
              </h1>
              <span class="text-[13px] text-[var(--ms-muted)] tnum shrink-0">
                共 {{ (appStore.playlistLoading ? appStore.listCounts[appStore.activeListId] : appStore.activeListMusics.length) ?? 0 }} 首歌曲
              </span>
            </div>

            <!-- Reserved description row so title position never shifts when description is empty -->
            <div class="min-h-[40px] flex items-center my-1">
              <p
                v-if="isCustomUserList && playlistDesc"
                class="text-[13px] text-[var(--ms-muted)] leading-relaxed line-clamp-2 max-w-2xl"
              >
                {{ playlistDesc }}
              </p>
              <p
                v-else
                class="text-[13px] text-[var(--ms-faint)] leading-relaxed"
              >
                暂无简介
              </p>
            </div>

            <!-- Action Controls + Inline Filter -->
            <div class="flex items-center gap-2 min-w-0">
              <button
                :disabled="filteredMusics.length === 0"
                class="ms-pill-primary h-9 px-5 text-[13px] shrink-0 disabled:opacity-45 disabled:cursor-not-allowed"
                @click="playAll"
              >
                <Play class="w-3.5 h-3.5 fill-current" />
                <span>播放全部</span>
              </button>

              <button
                v-if="isCustomUserList"
                class="ms-pill-secondary h-9 px-3.5 text-[12.5px] shrink-0 hover:!text-[var(--ms-accent)]"
                @click="openConfirmModal('delete')"
              >
                <Trash2 class="w-3.5 h-3.5" />
                <span>删除</span>
              </button>

              <button
                v-else-if="appStore.activeListMusics.length > 0"
                class="ms-pill-secondary h-9 px-3.5 text-[12.5px] shrink-0 hover:!text-[var(--ms-accent)]"
                @click="openConfirmModal('clear')"
              >
                <Trash2 class="w-3.5 h-3.5" />
                <span>清空</span>
              </button>

              <button
                v-if="isCustomUserList"
                class="ms-pill-secondary h-9 px-3.5 text-[12.5px] shrink-0"
                @click="openEditModal"
              >
                <Pencil class="w-3.5 h-3.5" />
                <span>编辑</span>
              </button>

              <!-- Compact Filter Pill (pinned at the right end of the action row) -->
              <div class="relative ml-auto w-[164px] sm:w-[184px] lg:w-[200px] min-w-[128px] shrink">
                <Search
                  class="w-3.5 h-3.5 text-[var(--ms-faint)] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                />
                <input
                  v-model="filterText"
                  type="text"
                  placeholder="筛选歌单…"
                  class="w-full h-9 pl-8 pr-7 rounded-full bg-[var(--ms-hover)] border border-transparent focus:border-[var(--ms-accent)] focus:bg-[var(--ms-surface)] text-[12px] text-[var(--ms-text)] placeholder:text-[var(--ms-faint)] outline-none transition-all"
                />
                <button
                  v-if="filterText"
                  class="absolute right-2.5 top-1/2 -translate-y-1/2 text-[var(--ms-faint)] hover:text-[var(--ms-text)]"
                  @click="filterText = ''"
                >
                  <X class="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          </div>
        </div>

        <!-- Track List -->
        <MusicListTable
          :loading="appStore.playlistLoading"
          :tracks="filteredMusics"
          :show-remove="true"
          :source-list-id="appStore.activeListId"
          empty-text="歌单还是空的，去搜索歌曲、导入本地音乐，或在设置中一键迁移原有 LX 数据"
          @remove="handleRemove"
        />
      </div>
    <!-- Edit Custom Playlist Modal -->
    <Teleport to="body">
      <div
        v-if="editModalOpen"
        class="fixed inset-0 z-[120] flex items-center justify-center bg-black/50 backdrop-blur-[4px] p-4 select-none"
        @mousedown.self="closeEditModal"
      >
        <div
          class="ms-popover-panel w-full max-w-[460px] rounded-[16px] overflow-hidden border border-[var(--ms-hairline)] shadow-[0_24px_60px_rgba(0,0,0,0.45)]"
        >
          <div class="px-5 py-3.5 flex items-center justify-between border-b border-[var(--ms-hairline)]">
            <h2 class="text-[15px] font-semibold text-[var(--ms-text)]">编辑歌单</h2>
            <button
              type="button"
              class="ms-icon-btn w-7 h-7 text-[var(--ms-muted)] hover:text-[var(--ms-text)]"
              @click="closeEditModal"
            >
              <X class="w-4 h-4" />
            </button>
          </div>

          <div class="p-5 space-y-4">
            <!-- Cover & Name Row -->
            <div class="flex items-start gap-4">
              <div class="space-y-2 shrink-0">
                <div
                  class="group relative w-[96px] h-[96px] rounded-[12px] overflow-hidden bg-[var(--ms-hover)] border border-[var(--ms-hairline)] flex items-center justify-center cursor-pointer"
                  title="点击选择封面图片"
                  @click="handlePickEditCover"
                >
                  <img
                    v-if="editCoverDraft"
                    :src="editCoverDraft"
                    alt="cover"
                    class="w-full h-full object-cover"
                    referrerpolicy="no-referrer"
                  />
                  <div
                    v-else-if="mosaicCovers.length >= 4"
                    class="w-full h-full grid grid-cols-2 grid-rows-2"
                  >
                    <img
                      v-for="(pic, idx) in mosaicCovers"
                      :key="idx"
                      :src="pic"
                      alt=""
                      class="w-full h-full object-cover"
                      referrerpolicy="no-referrer"
                    />
                  </div>
                  <img
                    v-else-if="mosaicCovers.length > 0"
                    :src="mosaicCovers[0]"
                    alt=""
                    class="w-full h-full object-cover"
                    referrerpolicy="no-referrer"
                  />
                  <ListMusic v-else class="w-8 h-8 text-[var(--ms-muted)] opacity-60" />

                  <div
                    class="absolute inset-0 bg-black/45 flex flex-col items-center justify-center gap-1 text-white transition-opacity duration-150"
                    :class="editCoverBusy ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'"
                  >
                    <Camera class="w-4 h-4" />
                    <span class="text-[11px]">{{ editCoverBusy ? '处理中…' : '更换' }}</span>
                  </div>
                </div>

                <div class="flex items-center justify-center gap-1.5">
                  <button
                    type="button"
                    :disabled="editCoverBusy"
                    class="text-[11.5px] font-medium text-[var(--ms-accent)] hover:underline disabled:opacity-45"
                    @click="handlePickEditCover"
                  >
                    换封面
                  </button>
                  <template v-if="editCoverDraft">
                    <span class="text-[var(--ms-faint)] text-[11px]">·</span>
                    <button
                      type="button"
                      class="text-[11.5px] text-[var(--ms-muted)] hover:text-[var(--ms-text)]"
                      @click="handleResetEditCover"
                    >
                      恢复默认
                    </button>
                  </template>
                </div>
              </div>

              <div class="flex-1 min-w-0 space-y-3">
                <div class="space-y-1.5">
                  <label class="block text-[12px] font-medium text-[var(--ms-muted)]">歌单名称</label>
                  <input
                    v-model="editName"
                    type="text"
                    maxlength="60"
                    placeholder="输入歌单名称"
                    class="w-full h-9 px-3 rounded-[9px] bg-[var(--ms-surface)] border border-[var(--ms-hairline)] text-[13px] text-[var(--ms-text)] placeholder:text-[var(--ms-faint)] outline-none focus:border-[var(--ms-accent)] transition-colors"
                    @keydown.enter="handleSaveEdit"
                  />
                </div>

                <div class="space-y-1.5">
                  <div class="flex items-center justify-between">
                    <label class="text-[12px] font-medium text-[var(--ms-muted)]">歌单简介</label>
                    <span class="text-[11px] text-[var(--ms-faint)] tnum">{{ editDesc.length }}/200</span>
                  </div>
                  <textarea
                    v-model="editDesc"
                    rows="3"
                    maxlength="200"
                    placeholder="添加一段简短的歌单简介…"
                    class="w-full px-3 py-2 rounded-[9px] bg-[var(--ms-surface)] border border-[var(--ms-hairline)] text-[12.5px] text-[var(--ms-text)] placeholder:text-[var(--ms-faint)] outline-none focus:border-[var(--ms-accent)] transition-colors resize-none leading-relaxed"
                  />
                </div>
              </div>
            </div>
          </div>

          <div class="px-5 py-3.5 flex items-center justify-end gap-2 border-t border-[var(--ms-hairline)]">
            <button
              type="button"
              :disabled="savingEdit"
              class="ms-pill-secondary h-8.5 px-4 text-[12.5px] disabled:opacity-45"
              @click="closeEditModal"
            >
              取消
            </button>
            <button
              type="button"
              :disabled="!editName.trim() || savingEdit || editCoverBusy"
              class="ms-pill-primary h-8.5 px-4 text-[12.5px] disabled:opacity-45"
              @click="handleSaveEdit"
            >
              {{ savingEdit ? '保存中…' : '保存' }}
            </button>
          </div>
        </div>
      </div>

      <!-- Delete / clear playlist -->
      <div
        v-if="confirmModalMode"
        class="fixed inset-0 z-[130] flex items-center justify-center bg-black/50 backdrop-blur-[4px] p-4 select-none"
        @mousedown.self="closeConfirmModal"
      >
        <div
          class="ms-popover-panel w-full max-w-[392px] rounded-[16px] overflow-hidden border border-[var(--ms-hairline)] shadow-[0_24px_60px_rgba(0,0,0,0.45)]"
        >
          <div class="px-5 py-3.5 flex items-center justify-between border-b border-[var(--ms-hairline)]">
            <div class="flex items-center gap-2">
              <AlertTriangle class="w-4 h-4 text-[var(--ms-accent)]" />
              <h2 class="text-[15px] font-semibold text-[var(--ms-text)]">
                {{ confirmModalMode === 'delete' ? '删除歌单' : '清空歌单' }}
              </h2>
            </div>
            <button
              type="button"
              :disabled="confirmActionBusy"
              aria-label="关闭确认框"
              class="ms-icon-btn w-7 h-7 text-[var(--ms-muted)] hover:text-[var(--ms-text)] disabled:opacity-45"
              @click="closeConfirmModal"
            >
              <X class="w-4 h-4" />
            </button>
          </div>

          <div class="px-5 py-4 space-y-2">
            <p class="text-[13.5px] text-[var(--ms-text)] leading-relaxed">
              <template v-if="confirmModalMode === 'delete'">
                确定要删除歌单「<span class="font-semibold">{{ playlistTitle }}</span>」吗？
              </template>
              <template v-else>
                确定要清空「<span class="font-semibold">{{ playlistTitle }}</span>」中的全部歌曲吗？
              </template>
            </p>
            <p class="text-[12px] text-[var(--ms-muted)] leading-relaxed">
              当前共 {{ appStore.activeListMusics.length }} 首歌曲，{{ confirmModalMode === 'delete' ? '删除' : '清空' }}后无法恢复。
            </p>
          </div>

          <div class="px-5 py-4 border-t border-[var(--ms-hairline)]">
            <SlideConfirm :action="confirmModalMode === 'delete' ? '删除' : '清空'" :busy="confirmActionBusy"
              @confirm="executeConfirmedDestructiveAction" />
          </div>
        </div>
      </div>
    </Teleport>
  </PlaylistSurface>
</template>
