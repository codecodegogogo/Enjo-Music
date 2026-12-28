import '@/shims/buffer-polyfill'
import './styles/main.css'
import { createApp, nextTick } from 'vue'
import App from './App.vue'
import { isTauriRuntime, tauriApi } from '@/services/tauri'
import { initializeMainWindowLifecycle } from '@/core/mainWindow'

// Globally suppress the native WebView/browser context menu across the entire app
// while preserving custom in-app context menus registered on child elements.
window.addEventListener('contextmenu', (e) => {
  e.preventDefault()
})

async function startApp() {
  await initializeMainWindowLifecycle()
  createApp(App).mount('#app')

  if (isTauriRuntime()) {
    await nextTick()
    await new Promise<void>((resolve) =>
      requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
    )
    void tauriApi.windowShowMain().catch(() => {})
  }
}

void startApp()
