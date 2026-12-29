<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue'
import { ShieldCheck, Loader2 } from 'lucide-vue-next'
import { agreement, acceptAgreement, exitBeforeAgreement } from '@/core/usageAgreement'
import { isTauriRuntime } from '@/services/tauri'

const props = defineProps<{ initialRemainingMs: number }>()
const emit = defineEmits<{ accepted: [] }>()
const remainingMs = ref(props.initialRemainingMs)
const saving = ref(false)
const quitting = ref(false)
const error = ref('')
const seconds = computed(() => Math.ceil(remainingMs.value / 1000))
let timer: ReturnType<typeof setInterval> | undefined
let alive = true

async function accept() {
  if (saving.value || quitting.value || remainingMs.value > 0) return
  error.value = ''
  saving.value = true
  try { await acceptAgreement(); if (alive) emit('accepted') }
  catch (err) { error.value = err instanceof Error ? err.message : '确认记录保存失败，请重试' }
  finally { saving.value = false }
}
async function exit() {
  if (quitting.value) return
  quitting.value = true
  try { await exitBeforeAgreement(); if (!isTauriRuntime()) error.value = '浏览器预览无法直接退出，请关闭当前预览窗口' }
  catch (err) { error.value = err instanceof Error ? err.message : '退出失败，请重试' }
  finally { quitting.value = false }
}
onMounted(() => {
  if (remainingMs.value <= 0) return
  const deadline = performance.now() + remainingMs.value
  timer = setInterval(() => {
    remainingMs.value = Math.max(0, deadline - performance.now())
    if (remainingMs.value === 0) clearInterval(timer)
  }, 100)
})
onUnmounted(() => { alive = false; clearInterval(timer) })
</script>

<template>
  <div class="fixed inset-0 z-[100] flex items-center justify-center bg-[var(--ms-bg-solid)] px-5 py-6 text-[var(--ms-text)]" @keydown.esc.stop.prevent="exit">
    <section role="dialog" aria-modal="true" aria-labelledby="agreement-title" class="w-full max-w-[740px] max-h-full flex flex-col overflow-hidden rounded-2xl border border-[var(--ms-hairline)] bg-[var(--ms-surface)] shadow-2xl">
      <header class="px-6 py-5 border-b border-[var(--ms-hairline)] shrink-0">
        <div class="flex items-center gap-2"><ShieldCheck class="w-5 h-5 text-[var(--ms-accent)]" /><h1 id="agreement-title" class="text-[19px] font-semibold">{{ agreement.title }}</h1></div>
        <p class="mt-2 text-[12px] text-[var(--ms-muted)]">请阅读后自主选择是否同意 · 协议版本 {{ agreement.version }}</p>
      </header>
      <div class="min-h-0 overflow-y-auto px-6 py-5 space-y-5" tabindex="0" aria-label="协议正文">
        <section v-for="(section, index) in agreement.sections" :key="section.title" class="space-y-2">
          <h2 class="text-[13px] font-semibold" :class="index === 5 ? 'text-[var(--ms-accent)]' : ''">{{ index + 1 }}. {{ section.title }}</h2>
          <p v-for="paragraph in section.paragraphs" :key="paragraph" class="text-[12.5px] leading-[1.85] text-[var(--ms-muted)]">{{ paragraph }}</p>
        </section>
      </div>
      <footer class="px-6 py-4 shrink-0 border-t border-[var(--ms-hairline)] space-y-3">
        <p v-if="error" role="alert" class="text-[12px] text-[var(--ms-accent)]">{{ error }}</p>
        <div class="flex flex-wrap items-center justify-between gap-3">
          <span class="text-[12px] text-[var(--ms-muted)]" role="status">{{ seconds > 0 ? '请阅读协议，' + seconds + ' 秒后可确认' : '请自主选择是否同意' }}</span>
          <div class="flex items-center gap-2">
            <button type="button" class="ms-pill-secondary h-9 px-3.5" :disabled="quitting" @click="exit">退出软件</button>
            <button type="button" class="ms-pill-secondary h-9 px-3.5" :disabled="quitting" @click="exit">不同意</button>
            <button type="button" class="ms-pill-primary h-9 px-4 disabled:opacity-40 disabled:cursor-not-allowed" :disabled="saving || quitting || remainingMs > 0" @click="accept"><Loader2 v-if="saving" class="w-3.5 h-3.5 animate-spin" />{{ saving ? '正在保存…' : seconds > 0 ? '同意并进入（' + seconds + '）' : '同意并进入' }}</button>
          </div>
        </div>
      </footer>
    </section>
  </div>
</template>
