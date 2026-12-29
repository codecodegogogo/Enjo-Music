import agreement from './usageAgreement.json'
import { isTauriRuntime, tauriApi } from '@/services/tauri'

export { agreement }
export const AGREEMENT_WAIT_MS = 10000
const KEY = 'enjo.usageAgreement'
let previewStarted: number | null = null

export type AgreementStatus = Awaited<ReturnType<typeof tauriApi.usageAgreementStatus>>

export async function readAgreementStatus(): Promise<AgreementStatus> {
  if (isTauriRuntime()) {
    const status = await tauriApi.usageAgreementStatus()
    if (status.version !== agreement.version) throw new Error('协议版本不一致，请重启软件')
    return status
  }
  const raw = localStorage.getItem(KEY)
  let accepted = false
  try { const record = raw ? JSON.parse(raw) : null; accepted = record?.version === agreement.version && typeof record.acceptedAt === 'number' } catch { /* Invalid local record requires confirmation again. */ }
  if (previewStarted === null) previewStarted = performance.now()
  return { accepted, version: agreement.version, remainingMs: accepted ? 0 : Math.max(0, AGREEMENT_WAIT_MS - (performance.now() - previewStarted)) }
}

export async function acceptAgreement() {
  if (isTauriRuntime()) return tauriApi.usageAgreementAccept(agreement.version)
  if (previewStarted === null || performance.now() - previewStarted < AGREEMENT_WAIT_MS) throw new Error('请阅读协议并等待至少 10 秒')
  localStorage.setItem(KEY, JSON.stringify({ version: agreement.version, acceptedAt: Date.now() }))
}

export async function exitBeforeAgreement() {
  if (isTauriRuntime()) return tauriApi.trayQuitApp()
  window.close()
}
