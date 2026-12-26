<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { Search, X } from 'lucide-vue-next'
import SearchPopover from '@/components/SearchPopover.vue'
import { shortcutStatus } from '@/core/shortcuts'
import { appStore, triggerGlobalSearch } from '@/core/store'
import { SOURCE_META, type OnlineSourceId } from '@/types/lx'

const containerRef = ref<HTMLElement | null>(null)
const inputRef = ref<HTMLInputElement | null>(null)

const localQuery = ref(appStore.searchQuery)
const popoverOpen = ref(false)
const activeIndex = ref(-1)
const suggestions = ref<string[]>([])

const chosenSource = computed(() => {
  if (appStore.searchSource === 'all') return null
  const id = appStore.searchSource as OnlineSourceId
  return {
    id,
    label: SOURCE_META[id].name.replace(/音乐$/, ''),
    color: SOURCE_META[id].color,
  }
})

watch(
  () => appStore.searchQuery,
  (val) => {
    if (val !== localQuery.value) {
      localQuery.value = val
    }
  },
)

watch(
  () => appStore.showPlayDetail,
  (open) => {
    if (open) closePopover(true)
  },
)

function openPopover() {
  popoverOpen.value = true
}

function closePopover(blurInput = false) {
  popoverOpen.value = false
  activeIndex.value = -1
  if (blurInput) {
    inputRef.value?.blur()
  }
}

function executeSearch(keyword: string) {
  const q = keyword.trim()
  if (!q) {
    openPopover()
    return
  }
  localQuery.value = q
  closePopover(true)
  triggerGlobalSearch(q)
}

function submitSearch() {
  if (
    popoverOpen.value &&
    activeIndex.value >= 0 &&
    activeIndex.value < suggestions.value.length
  ) {
    executeSearch(suggestions.value[activeIndex.value])
    return
  }
  executeSearch(localQuery.value)
}

function clearSearch() {
  localQuery.value = ''
  appStore.searchQuery = ''
  activeIndex.value = -1
  popoverOpen.value = true
  inputRef.value?.focus()
}

function handleInput() {
  activeIndex.value = -1
  if (!popoverOpen.value) {
    openPopover()
  }
}

function handleKeydown(e: KeyboardEvent) {
  if (e.key === 'Backspace' && !localQuery.value && chosenSource.value) {
    e.preventDefault()
    appStore.searchSource = 'all'
    return
  }

  if (e.key === 'Escape') {
    e.preventDefault()
    closePopover(true)
    return
  }

  if (e.key === 'ArrowDown') {
    if (!popoverOpen.value) {
      openPopover()
      return
    }
    if (suggestions.value.length > 0) {
      e.preventDefault()
      activeIndex.value = (activeIndex.value + 1) % suggestions.value.length
    }
    return
  }

  if (e.key === 'ArrowUp') {
    if (popoverOpen.value && suggestions.value.length > 0) {
      e.preventDefault()
      activeIndex.value =
        activeIndex.value <= 0 ? suggestions.value.length - 1 : activeIndex.value - 1
    }
    return
  }

  if (e.key === 'Enter') {
    e.preventDefault()
    submitSearch()
  }
}

function handleGlobalPointerDown(e: PointerEvent) {
  if (!popoverOpen.value) return
  const target = e.target as Node | null
  if (target && containerRef.value?.contains(target)) {
    return
  }
  closePopover(true)
}

function handleGlobalSearchShortcut(e: KeyboardEvent) {
  if (shortcutStatus.recording) return
  if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'k') {
    e.preventDefault()
    if (appStore.showPlayDetail) appStore.showPlayDetail = false
    openPopover()
    inputRef.value?.focus()
    inputRef.value?.select()
  }
}

onMounted(() => {
  window.addEventListener('pointerdown', handleGlobalPointerDown, true)
  window.addEventListener('keydown', handleGlobalSearchShortcut)
})

onBeforeUnmount(() => {
  window.removeEventListener('pointerdown', handleGlobalPointerDown, true)
  window.removeEventListener('keydown', handleGlobalSearchShortcut)
})
</script>

<template>
  <div
    ref="containerRef"
    data-tauri-drag-region="false"
    class="relative w-[240px] sm:w-[264px] md:w-[288px] max-w-[calc(100vw-230px)] shrink-0 z-30"
  >
    <div
      class="h-[34px] pl-3 pr-2 rounded-[10px] bg-[var(--ms-surface)] hover:bg-[var(--ms-hover)] border border-[var(--ms-hairline)] focus-within:bg-[var(--ms-bg-solid)] focus-within:border-[var(--ms-accent)]/60 focus-within:ring-[2px] focus-within:ring-[var(--ms-accent-ring)] flex items-center gap-2 transition-all duration-150 cursor-text"
      @mousedown="(e) => {
        const t = e.target as Element | null
        if (t && t.closest('button, input')) return
        e.preventDefault()
        openPopover()
        inputRef?.focus()
      }"
    >
      <Search class="w-[14px] h-[14px] text-[var(--ms-muted)] shrink-0" />

      <!-- Selected Platform Chip -->
      <button
        v-if="chosenSource"
        type="button"
        :title="`仅搜索 ${SOURCE_META[chosenSource.id].name}（点击或按退格恢复聚合）`"
        class="inline-flex h-[21px] shrink-0 cursor-pointer items-center gap-1 rounded-full bg-[var(--ms-press)] pl-2 pr-1.5 text-[11px] font-medium text-[var(--ms-text)] hover:opacity-90 transition-opacity select-none"
        @mousedown.prevent
        @click.stop="appStore.searchSource = 'all'"
      >
        <span
          class="w-1.5 h-1.5 rounded-full shrink-0"
          :style="{ backgroundColor: chosenSource.color }"
        />
        <span>{{ chosenSource.label }}</span>
        <X class="w-2.5 h-2.5 text-[var(--ms-muted)]" />
      </button>

      <input
        ref="inputRef"
        v-model="localQuery"
        type="text"
        data-top-search="true"
        aria-label="搜索歌曲、歌手或专辑"
        :aria-expanded="popoverOpen"
        placeholder="搜索歌曲、歌手或专辑"
        autocomplete="off"
        autocorrect="off"
        spellcheck="false"
        enterkeyhint="search"
        class="flex-1 min-w-0 h-full bg-transparent text-[12.5px] font-medium text-[var(--ms-text)] placeholder:text-[var(--ms-faint)] outline-none"
        @focus="openPopover"
        @input="handleInput"
        @keydown="handleKeydown"
      />

      <button
        v-if="localQuery"
        type="button"
        class="w-5 h-5 rounded-full flex items-center justify-center text-[var(--ms-muted)] hover:text-[var(--ms-text)] hover:bg-[var(--ms-hover)] transition-colors shrink-0"
        title="清除"
        @mousedown.prevent
        @click.stop="clearSearch"
      >
        <X class="w-3.5 h-3.5" />
      </button>
    </div>

    <SearchPopover
      :open="popoverOpen"
      :query="localQuery"
      :active-index="activeIndex"
      @select="executeSearch"
      @update:active-index="activeIndex = $event"
      @suggestions-change="suggestions = $event"
    />
  </div>
</template>
