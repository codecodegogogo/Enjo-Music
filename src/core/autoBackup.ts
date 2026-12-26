import { reactive, ref } from 'vue'
import { appStore, flushPendingSettings, pushToast, updateSetting } from './store'
import { isTauriRuntime, tauriApi } from '@/services/tauri'

export type BackupTarget = 'local' | 'webdav'
export const backupIntervals = [1, 3, 6, 12, 24, 72, 168]
export const backupBusy = ref(false)
export const backupErrors = reactive({ local: '', webdav: '' })
export const runningBackup = ref<BackupTarget | null>(null)
const retryAfter = { local: 0, webdav: 0 }
let timer: number | undefined

export function getPlan(target: BackupTarget) {
  const config = appStore.settings['backup.auto.' + target] as Record<string, unknown> | undefined
  return {
    enabled: config?.enabled === true,
    hours: backupIntervals.includes(Number(config?.hours)) ? Number(config?.hours) : 24,
    path: String(config?.path ?? (target === 'local' ? '' : '.')),
    since: Number(config?.since) || 0,
    last: Number(config?.last) || 0,
    file: String(config?.file || ''),
  }
}

export async function setPlan(target: BackupTarget, changes: Partial<ReturnType<typeof getPlan>>) {
  const previous = getPlan(target)
  const next = { ...previous, ...changes }
  if (next.path !== previous.path) {
    next.last = 0
    next.file = ''
  }
  if (next.enabled !== previous.enabled || next.path !== previous.path) next.since = Date.now()
  retryAfter[target] = 0
  backupErrors[target] = ''
  try {
    await updateSetting({ ['backup.auto.' + target]: next })
  } catch {
    pushToast('error', '自动备份设置保存失败')
  }
}

function fileStamp(date: Date) {
  const pad = (n: number) => String(n).padStart(2, '0')
  return date.getFullYear() + pad(date.getMonth() + 1) + pad(date.getDate()) + '-' +
    pad(date.getHours()) + pad(date.getMinutes()) + pad(date.getSeconds())
}

export function planStatus(target: BackupTarget, plan = getPlan(target)) {
  if (!plan.enabled) return ''
  if (runningBackup.value === target) return '正在备份…'
  if (!plan.path) return '请选择备份路径'
  if (target === 'webdav' && !appStore.settings['backup.webdav.url']) return '请先填写 WebDAV 地址'
  if (appStore.settings['backup.includeSettings'] === false && appStore.settings['backup.includePlaylists'] === false) return '已暂停，请选择备份内容'
  if (backupErrors[target]) return backupErrors[target] + '，稍后重试'
  if (plan.last) return '上次成功 ' + new Date(plan.last).toLocaleString('zh-CN', { hour12: false })
  return '首次备份 ' + new Date(plan.since + plan.hours * 3600000).toLocaleString('zh-CN', { hour12: false })
}

export async function checkAutoBackups() {
  if (!appStore.ready || !isTauriRuntime() || backupBusy.value) return
  for (const target of ['local', 'webdav'] as const) {
    const plan = getPlan(target)
    if (backupBusy.value || !plan.enabled || !plan.path || Date.now() < retryAfter[target]) continue
    if (target === 'webdav' && !appStore.settings['backup.webdav.url']) continue
    if (appStore.settings['backup.includeSettings'] === false && appStore.settings['backup.includePlaylists'] === false) continue
    if (Date.now() < Math.max(plan.last, plan.since) + plan.hours * 3600000) continue
    backupBusy.value = true
    runningBackup.value = target
    try {
      await flushPendingSettings()
      const current = getPlan(target)
      if (!current.enabled || current.since !== plan.since || current.hours !== plan.hours) continue
      const file = await tauriApi.runAutoBackup(target, fileStamp(new Date()))
      if (getPlan(target).since !== plan.since) continue
      const last = Date.now()
      await updateSetting({ ['backup.auto.' + target]: { ...getPlan(target), last, file } })
      retryAfter[target] = 0
      backupErrors[target] = ''
    } catch (error) {
      const message = typeof error === 'string' && !error.includes('://') && error.length < 90 ? error : '备份失败'
      if (!backupErrors[target]) pushToast('error', (target === 'local' ? '本地' : 'WebDAV') + '自动备份失败，详见备份设置')
      backupErrors[target] = message
      retryAfter[target] = Date.now() + 15 * 60000
    } finally {
      runningBackup.value = null
      backupBusy.value = false
    }
  }
}

export function startAutoBackups() {
  if (!isTauriRuntime() || timer !== undefined) return
  timer = window.setInterval(checkAutoBackups, 60000)
  window.addEventListener('focus', checkAutoBackups)
  void checkAutoBackups()
}
export function stopAutoBackups() {
  window.clearInterval(timer)
  timer = undefined
  window.removeEventListener('focus', checkAutoBackups)
}
