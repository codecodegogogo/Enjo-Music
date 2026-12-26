<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { Clock3, FolderOpen } from 'lucide-vue-next'
import { open } from '@tauri-apps/plugin-dialog'
import HelpTip from './HelpTip.vue'
import { backupBusy, backupErrors, backupIntervals, getPlan, planStatus, setPlan, type BackupTarget } from '@/core/autoBackup'
import { pushToast } from '@/core/store'

const props = defineProps<{ target: BackupTarget; saveConnection?: () => Promise<void> }>()
const emit = defineEmits<{ restore: [] }>()
const local = computed(() => props.target === 'local')
const label = computed(() => local.value ? '本地' : 'WebDAV')
const plan = computed(() => getPlan(props.target))
const draft = ref('')
watch(() => plan.value.path, value => { draft.value = value === '.' ? '' : value }, { immediate: true })

async function togglePlan() {
  const enabled = !plan.value.enabled
  if (enabled && props.saveConnection) {
    try { await props.saveConnection() }
    catch { pushToast('error', '保存 WebDAV 设置失败'); return }
  }
  await setPlan(props.target, { enabled })
}

async function chooseDirectory() {
  try {
    const path = await open({ title: '选择自动备份目录', directory: true, multiple: false })
    if (typeof path === 'string' && path) await setPlan('local', { path })
  } catch { pushToast('error', '无法打开目录选择器') }
}
function saveFolder() {
  const path = draft.value.trim() || '.'
  if (path.includes('\\') || /[:?#]/.test(path) || path.split('/').includes('..')) {
    draft.value = plan.value.path === '.' ? '' : plan.value.path
    pushToast('error', '请填写 WebDAV 下的相对目录，例如 Music/Backup')
    return
  }
  draft.value = path === '.' ? '' : path
  if (path !== plan.value.path) void setPlan('webdav', { path })
}
</script>

<template>
  <div class="w-full min-w-0 space-y-2.5">
    <div class="flex items-center justify-between gap-2">
      <div class="flex items-center gap-1.5 text-[12.5px] text-[var(--ms-muted)]">
        <Clock3 class="w-3.5 h-3.5" />自动备份
        <HelpTip :text="local ? '软件运行时定时新建备份文件。退出期间错过的备份会在下次启动时补做一次。' : '留空使用当前目录，也可填写已有子目录。每次上传新文件，保留历史备份。'" />
      </div>
      <button type="button" role="switch" class="ms-switch disabled:opacity-50" :aria-label="label + '自动备份'"
        :aria-checked="plan.enabled" :data-checked="String(plan.enabled)" :disabled="backupBusy"
        @click="togglePlan"><span class="ms-switch-knob" /></button>
    </div>
    <div v-if="plan.enabled" class="grid grid-cols-1 sm:grid-cols-[132px_minmax(0,1fr)] gap-x-3 gap-y-2 rounded-[12px] bg-[var(--ms-surface)] p-3">
      <label class="grid gap-1.5 text-[12px] text-[var(--ms-muted)]">
        自动备份间隔
        <select :value="plan.hours" :aria-label="label + '自动备份间隔'" :disabled="backupBusy"
          @change="setPlan(target, { hours: Number(($event.target as HTMLSelectElement).value) })">
          <option v-for="n in backupIntervals" :key="n" :value="n">{{ n === 24 ? '每天' : n === 168 ? '每周' : n > 24 ? '每 ' + n / 24 + ' 天' : '每 ' + n + ' 小时' }}</option>
        </select>
      </label>
      <div class="grid min-w-0 gap-1.5 text-[12px] text-[var(--ms-muted)]">
        <span>备份路径</span>
        <button v-if="local" type="button" class="flex min-w-0 gap-2 items-center px-3 h-8.5 rounded-[9px] border border-[var(--ms-hairline)] bg-[var(--ms-card)] hover:border-[var(--ms-accent)] text-[var(--ms-text)]"
          :title="plan.path" :disabled="backupBusy" @click="chooseDirectory">
          <FolderOpen class="w-4 h-4 shrink-0 text-[var(--ms-muted)]" /><span class="truncate">{{ plan.path || '选择本地文件夹' }}</span>
        </button>
        <input v-else v-model="draft" aria-label="WebDAV 自动备份路径" :disabled="backupBusy" placeholder="当前目录（可填已有子目录）"
          class="min-w-0 h-8.5 px-3 rounded-[9px] border border-[var(--ms-hairline)] bg-[var(--ms-card)] text-[var(--ms-text)] outline-none focus:border-[var(--ms-accent)]"
          @blur="saveFolder" @keydown.enter="($event.target as HTMLInputElement).blur()" />
      </div>
      <div class="sm:col-span-2 flex items-center justify-between gap-2 text-[11.5px]">
        <span role="status" :class="backupErrors[target] ? 'text-amber-500' : 'text-[var(--ms-muted)]'">{{ planStatus(target, plan) }}</span>
        <button v-if="!local && plan.file" type="button" class="shrink-0 text-[var(--ms-accent)] hover:underline" :disabled="backupBusy"
          :title="plan.file" @click="emit('restore')">恢复最近自动备份</button>
      </div>
    </div>
  </div>
</template>
