import { computed, reactive } from 'vue'
import { invoke } from '@tauri-apps/api/core'
import { openUrl } from '@tauri-apps/plugin-opener'
import { isTauriRuntime } from '@/services/tauri'
import { appStore, pushToast, updateSetting } from './store'

export const modes = [
  { id: 'auto', label: '自动更新' },
  { id: 'prompt', label: '提示更新' },
  { id: 'off', label: '不更新' },
] as const
type Mode = typeof modes[number]['id']
interface Release { version: string; newer: boolean; installable: boolean }
const releasePage = 'https://github.com/codecodegogogo/Enjo-Music/releases/latest'
export const projectPage = 'https://github.com/codecodegogogo/Enjo-Music'

export async function openProjectPage() {
  try {
    if (isTauriRuntime()) await openUrl(projectPage)
    else window.open(projectPage, '_blank', 'noopener,noreferrer')
  } catch { pushToast('error', '无法打开项目 GitHub 页面') }
}

export async function openLatestRelease() {
  try {
    if (isTauriRuntime()) await openUrl(releasePage)
    else window.open(releasePage, '_blank', 'noopener,noreferrer')
  } catch { pushToast('error', '无法打开最新发布页') }
}
export const updateMode = computed(() => {
  const value = appStore.settings['common.updateMode']
  return value === 'auto' || value === 'off' ? value : 'prompt'
})
export const updates = reactive({ busy: false, message: '', available: null as Release | null })

export async function setUpdateMode(mode: Mode) {
  try {
    await updateSetting({ 'common.updateMode': mode })
  } catch { pushToast('error', '更新偏好保存失败') }
}

export async function installRelease(automatic = false) {
  const release = updates.available
  if (!release || updates.busy || (automatic && updateMode.value !== 'auto')) return
  updates.busy = true
  try {
    if (!release.installable) {
      if (!automatic) await openLatestRelease()
      return
    }
    updates.message = '正在下载并校验安装包…'
    await invoke('install_release', { version: release.version, automatic })
    updates.message = '已启动安装程序，请按提示完成更新'
    updates.available = null
  } catch (err) {
    updates.message = String(err)
    pushToast('error', updates.message)
  } finally { updates.busy = false }
}

export async function downloadLatest() {
  if (updates.busy) return
  await checkUpdates()
  if (updates.available?.installable) {
    await installRelease()
  } else if (updates.available && !updates.available.installable) {
    await openLatestRelease()
  }
}

export async function checkUpdates(startup = false) {
  if (updates.busy || (startup && (updateMode.value === 'off' || !isTauriRuntime()))) return
  updates.busy = true
  updates.message = '正在检查更新…'
  updates.available = null
  try {
    const release = await invoke<Release | null>('check_release')
    if (!release) updates.message = '暂无正式版本'
    else if (!release.newer) {
      const current = appStore.appInfo?.version
      updates.message = current === release.version
        ? '已是最新版本'
        : '暂无更新，最新发布版本为 v' + release.version
    }
    else {
      updates.available = release
      updates.message = '发现新版本 v' + release.version + (release.installable ? '' : '，请前往发布页下载')
      if (startup && updateMode.value !== 'off' && (updateMode.value !== 'auto' || !release.installable)) {
        pushToast('info', updates.message + ' · 设置 → 关于')
      }
    }
  } catch (err) {
    updates.message = isTauriRuntime() ? String(err) : '请在桌面应用中检查更新'
  } finally { updates.busy = false }
  if (startup && updateMode.value === 'auto' && updates.available?.installable) await installRelease(true)
}
