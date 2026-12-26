<script setup lang="ts">
import { appStore, toggleDesktopLyric } from '@/core/store'

defineProps<{ accent: string }>()
</script>

<template>
  <button
    class="w-7 h-7 shrink-0 flex items-center justify-center font-medium leading-none text-white/55 hover:text-white transition-colors"
    :style="appStore.desktopLyricOpen ? { color: `rgb(${accent})` } : undefined"
    :title="appStore.desktopLyricOpen ? '关闭桌面歌词' : '开启桌面歌词'"
    :aria-pressed="appStore.desktopLyricOpen"
    @click="toggleDesktopLyric()"
  >
    词
  </button>
</template>
