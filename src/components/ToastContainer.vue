<script setup lang="ts">
import { CheckCircle2, AlertCircle, Info } from 'lucide-vue-next'
import { appStore } from '@/core/store'
</script>

<template>
  <div class="fixed top-[58px] right-5 z-[70] flex flex-col items-end gap-2 pointer-events-none max-w-sm">
    <TransitionGroup name="popover-pop">
      <div
        v-for="item in appStore.toasts"
        :key="item.id"
        class="pointer-events-auto flex items-center gap-2 px-3.5 py-2 rounded-full ms-popover-panel text-[12.5px] font-medium text-[var(--ms-text)]"
      >
        <CheckCircle2
          v-if="item.type === 'success'"
          class="w-4 h-4 text-emerald-500 shrink-0"
        />
        <AlertCircle
          v-else-if="item.type === 'error'"
          class="w-4 h-4 shrink-0"
          style="color: var(--ms-accent)"
        />
        <Info
          v-else
          class="w-4 h-4 text-sky-500 shrink-0"
        />
        <span class="leading-snug break-words">{{ item.message }}</span>
      </div>
    </TransitionGroup>
  </div>
</template>
