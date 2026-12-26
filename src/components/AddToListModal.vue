<script setup lang="ts">
import { ref } from 'vue'
import { ListMusic, Heart, Plus, X, Disc3 } from 'lucide-vue-next'
import { addMusicsToList, appStore, createPlaylist } from '@/core/store'

const newListName = ref('')

function close() {
  appStore.addToListTarget = null
  newListName.value = ''
}

async function pickList(listId: string) {
  if (!appStore.addToListTarget) return
  await addMusicsToList(listId, appStore.addToListTarget)
  close()
}

async function handleCreateAndAdd() {
  const name = newListName.value.trim()
  if (!name) return
  await createPlaylist(name)
  const created = appStore.userLists[appStore.userLists.length - 1]
  if (created && appStore.addToListTarget) {
    await addMusicsToList(created.id, appStore.addToListTarget)
  }
  close()
}
</script>

<template>
  <Transition name="popover-pop">
    <div
      v-if="appStore.addToListTarget"
      class="fixed inset-0 z-[60] flex items-center justify-center bg-black/45 backdrop-blur-[6px] p-4 select-none"
      @click.self="close"
    >
      <div class="w-full max-w-[380px] rounded-[18px] ms-popover-panel overflow-hidden">
        <!-- Header -->
        <div class="flex items-center justify-between px-5 py-4 border-b border-[var(--ms-hairline)]">
          <div>
            <h3 class="text-[15px] font-bold tracking-[-0.015em] text-[var(--ms-text)]">
              添加到歌单
            </h3>
            <p class="text-[12px] text-[var(--ms-faint)] mt-0.5 tnum">
              已选择 {{ appStore.addToListTarget.length }} 首歌曲
            </p>
          </div>
          <button
            class="ms-icon-btn w-7 h-7 text-[var(--ms-muted)] hover:text-[var(--ms-text)]"
            title="关闭"
            @click="close"
          >
            <X class="w-4 h-4" />
          </button>
        </div>

        <!-- Playlist Choices -->
        <div class="p-2.5 max-h-[272px] overflow-y-auto flex flex-col gap-0.5">
          <!-- 我的收藏 -->
          <button
            class="flex items-center justify-between px-2.5 py-2 rounded-[10px] hover:bg-[var(--ms-hover)] text-left transition-colors"
            @click="pickList('love')"
          >
            <span class="flex items-center gap-3 min-w-0">
              <span
                class="w-8 h-8 rounded-[8px] flex items-center justify-center shrink-0 text-white shadow-sm"
                style="background: linear-gradient(135deg, #ff5e7e 0%, #e82c3e 100%)"
              >
                <Heart class="w-4 h-4 fill-current" />
              </span>
              <span class="text-[13.5px] font-medium text-[var(--ms-text)] truncate">我的收藏</span>
            </span>
            <span class="text-[12px] text-[var(--ms-faint)] tnum shrink-0">
              {{ appStore.listCounts['love'] || 0 }}
            </span>
          </button>

          <!-- 试听列表 -->
          <button
            class="flex items-center justify-between px-2.5 py-2 rounded-[10px] hover:bg-[var(--ms-hover)] text-left transition-colors"
            @click="pickList('default')"
          >
            <span class="flex items-center gap-3 min-w-0">
              <span
                class="w-8 h-8 rounded-[8px] flex items-center justify-center shrink-0 bg-[var(--ms-press)] text-[var(--ms-accent)]"
              >
                <Disc3 class="w-4 h-4" />
              </span>
              <span class="text-[13.5px] font-medium text-[var(--ms-text)] truncate">试听列表</span>
            </span>
            <span class="text-[12px] text-[var(--ms-faint)] tnum shrink-0">
              {{ appStore.listCounts['default'] || 0 }}
            </span>
          </button>

          <!-- Custom User Lists -->
          <button
            v-for="list in appStore.userLists"
            :key="list.id"
            class="flex items-center justify-between px-2.5 py-2 rounded-[10px] hover:bg-[var(--ms-hover)] text-left transition-colors"
            @click="pickList(list.id)"
          >
            <span class="flex items-center gap-3 min-w-0">
              <span
                class="w-8 h-8 rounded-[8px] flex items-center justify-center shrink-0 bg-[var(--ms-hover)] text-[var(--ms-muted)]"
              >
                <ListMusic class="w-4 h-4" />
              </span>
              <span class="text-[13.5px] font-medium text-[var(--ms-text)] truncate">
                {{ list.name }}
              </span>
            </span>
            <span class="text-[12px] text-[var(--ms-faint)] tnum shrink-0">
              {{ appStore.listCounts[list.id] || 0 }}
            </span>
          </button>
        </div>

        <!-- Inline Create & Add Form -->
        <form
          class="flex items-center gap-2 p-3 border-t border-[var(--ms-hairline)]"
          @submit.prevent="handleCreateAndAdd"
        >
          <input
            v-model="newListName"
            type="text"
            placeholder="新建歌单并加入…"
            class="flex-1 h-9 rounded-[9px] bg-[var(--ms-hover)] border border-[var(--ms-hairline)] px-3 text-[12.5px] text-[var(--ms-text)] placeholder:text-[var(--ms-faint)] outline-none focus:border-[var(--ms-accent)] transition-colors"
          />
          <button
            type="submit"
            :disabled="!newListName.trim()"
            class="ms-pill-primary h-9 px-3.5 text-[12.5px] disabled:opacity-45 disabled:cursor-not-allowed"
          >
            <Plus class="w-3.5 h-3.5" />
            新建
          </button>
        </form>
      </div>
    </div>
  </Transition>
</template>
