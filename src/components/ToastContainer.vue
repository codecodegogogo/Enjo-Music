<script setup lang="ts">
import { CheckCircle2, AlertCircle, Info } from 'lucide-vue-next'
import { ref } from 'vue'
import { appStore, pushToast, type ToastItem } from '@/core/store'
const pending = ref(new Set<number>())
async function runAction(item: ToastItem) {
  if (pending.value.has(item.id)) return
  pending.value.add(item.id)
  try {
    await item.onAction?.()
    appStore.toasts = appStore.toasts.filter(toast => toast.id !== item.id)
  } catch { pushToast('error', '操作未能保存，请重试') }
  finally { pending.value.delete(item.id) }
}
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
        <button v-if="item.actionLabel && item.onAction" type="button" class="shrink-0 text-[var(--ms-accent)] hover:underline disabled:opacity-50"
          :disabled="pending.has(item.id)" @click="runAction(item)">{{ item.actionLabel }}</button>
      </div>
    </TransitionGroup>
  </div>
</template>
