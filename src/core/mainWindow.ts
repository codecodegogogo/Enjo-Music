import { readonly, ref } from 'vue'
import { isTauriRuntime, tauriApi } from '@/services/tauri'

// Only the interface is suspended. The player and application services keep
// running in this WebView, so playback and desktop lyrics are uninterrupted.
const suspended = ref(false)
export const mainInterfaceSuspended = readonly(suspended)

export async function initializeMainWindowLifecycle() {
  if (!isTauriRuntime()) return
  // Register before showing the window; keep this listener for the WebView's
  // lifetime, independent of the interface components that are unmounted.
  await tauriApi.listenEvent<boolean>('lx://main-interface-suspended', (value) => {
    suspended.value = value
  })
}
