<script setup lang="ts">
import { nextTick, onBeforeUnmount, ref } from 'vue'
import { HelpCircle } from 'lucide-vue-next'

defineProps<{
  text: string
}>()

const triggerRef = ref<HTMLElement | null>(null)
const tooltipRef = ref<HTMLElement | null>(null)
const visible = ref(false)
const positioned = ref(false)
const tooltipStyle = ref<Record<string, string>>({
  left: '0px',
  top: '0px',
})

function updatePosition() {
  const trigger = triggerRef.value
  const tip = tooltipRef.value
  if (!trigger || !tip) return

  const rect = trigger.getBoundingClientRect()
  const tipRect = tip.getBoundingClientRect()
  const vw = window.innerWidth
  const vh = window.innerHeight
  const pad = 10
  const gap = 8

  const idealLeft = rect.left + rect.width / 2 - tipRect.width / 2
  const left = Math.max(pad, Math.min(vw - pad - tipRect.width, idealLeft))

  const topAbove = rect.top - gap - tipRect.height
  const top =
    topAbove >= pad
      ? topAbove
      : Math.max(pad, Math.min(vh - pad - tipRect.height, rect.bottom + gap))

  tooltipStyle.value = {
    left: `${Math.round(left)}px`,
    top: `${Math.round(top)}px`,
  }
  positioned.value = true
}

function handleViewportChange() {
  if (visible.value) {
    hide()
  }
}

function show() {
  if (visible.value) return
  visible.value = true
  positioned.value = false
  window.addEventListener('scroll', handleViewportChange, true)
  window.addEventListener('resize', handleViewportChange)
  void nextTick(() => {
    if (visible.value) {
      updatePosition()
    }
  })
}

function hide() {
  if (!visible.value) return
  visible.value = false
  positioned.value = false
  window.removeEventListener('scroll', handleViewportChange, true)
  window.removeEventListener('resize', handleViewportChange)
}

onBeforeUnmount(() => {
  window.removeEventListener('scroll', handleViewportChange, true)
  window.removeEventListener('resize', handleViewportChange)
})
</script>

<template>
  <span class="relative inline-flex items-center align-middle">
    <button
      ref="triggerRef"
      type="button"
      tabindex="-1"
      class="inline-flex items-center justify-center w-4 h-4 rounded-full text-[var(--ms-muted)] hover:text-[var(--ms-text)] transition cursor-help focus:outline-none"
      :aria-label="text"
      @mouseenter="show"
      @mouseleave="hide"
      @focus="show"
      @blur="hide"
    >
      <HelpCircle class="w-3.5 h-3.5" />
    </button>
    <Teleport to="body">
      <span
        v-if="visible"
        ref="tooltipRef"
        role="tooltip"
        class="pointer-events-none fixed w-max max-w-[240px] px-2.5 py-1.5 rounded-lg text-[11px] font-normal leading-relaxed text-[var(--ms-text)] ms-popover-panel z-[120] whitespace-normal text-left transition-opacity duration-150"
        :class="positioned ? 'opacity-100' : 'opacity-0'"
        :style="tooltipStyle"
      >
        {{ text }}
      </span>
    </Teleport>
  </span>
</template>
