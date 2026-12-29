import '@/shims/buffer-polyfill'
import './styles/main.css'
import { createApp, nextTick } from 'vue'
import App from './App.vue'
import { isTauriRuntime, tauriApi } from '@/services/tauri'
import { initializeMainWindowLifecycle } from '@/core/mainWindow'
import { preloadStartupVisualState } from '@/core/store'
import { readAgreementStatus } from '@/core/usageAgreement'

// Globally suppress the native WebView/browser context menu across the entire app
// while preserving custom in-app context menus registered on child elements.
window.addEventListener('contextmenu', (e) => {
  e.preventDefault()
})

async function startApp() {
  const [agreementStatus] = await Promise.all([
    readAgreementStatus().catch((error) => {
      console.error('无法读取使用协议状态', error)
      return null
    }),
    preloadStartupVisualState().catch((error) => {
      console.error('无法读取启动外观设置', error)
    }),
    initializeMainWindowLifecycle(),
  ])
  createApp(App, { initialAgreementStatus: agreementStatus }).mount('#app')

  if (isTauriRuntime()) {
    await nextTick()
    void tauriApi.windowShowMain().catch(() => {})
  }
}

void startApp()
