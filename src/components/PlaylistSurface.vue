<script setup lang="ts">
import { onActivated, ref } from 'vue'

defineProps<{ cover?: string | null; favorite?: boolean }>()
const scroller = ref<HTMLElement>()
const wash = ref<HTMLElement>()
const atTop = ref(true)

function syncHeader() {
  const offset = Math.max(0, scroller.value?.scrollTop ?? 0)
  atTop.value = offset < 18
  if (wash.value) wash.value.style.transform = 'translateY(-' + Math.min(offset, 320) + 'px)'
}
onActivated(syncHeader)
</script>

<template>
  <div class="relative h-full overflow-hidden select-none bg-[var(--ms-bg-solid)]" :class="{ 'playlist-at-top': atTop }">
    <!-- The wash sits behind both the title bar and the scrollbar track. -->
    <div ref="wash" aria-hidden="true" class="absolute inset-x-0 top-0 h-[320px] overflow-hidden pointer-events-none">
      <div v-if="cover" class="w-full h-full bg-cover bg-center blur-[72px] scale-125 opacity-[0.14] dark:opacity-[0.22]"
        :style="{ backgroundImage: 'url(' + JSON.stringify(cover) + ')' }" />
      <div v-else class="absolute inset-0" :style="{ background: favorite ? 'rgba(250,58,81,0.14)' : 'var(--ms-press)' }" />
      <div class="absolute inset-0" style="background:linear-gradient(180deg,transparent 0%,var(--ms-bg-solid) 100%)" />
    </div>
    <div ref="scroller" class="relative h-full overflow-y-auto" @scroll.passive="syncHeader">
      <slot />
    </div>
  </div>
</template>
