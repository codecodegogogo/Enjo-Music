import { ref, readonly } from 'vue'
import { isTauriRuntime, tauriApi } from '@/services/tauri'

const limited = ref(false)
export const visualEffectsLimited = readonly(limited)
let initializing: Promise<void> | undefined

/** Avoid expensive optical compositing on software and older integrated renderers. */
export function initializeVisualPerformance() {
  return initializing ??= (async () => {
    if (typeof document === 'undefined') return
    const nativePolicy = isTauriRuntime() ? await tauriApi.getVisualPerformancePolicy().catch(() => null) : null
    if (typeof nativePolicy === 'boolean') limited.value = nativePolicy
    else {
      const canvas = document.createElement('canvas')
      try {
        const gl = canvas.getContext('webgl2', { alpha: true, antialias: false, depth: false, stencil: false })
        if (!gl) limited.value = true
        else {
          const info = gl.getExtension('WEBGL_debug_renderer_info')
          const renderer = String(gl.getParameter(info?.UNMASKED_RENDERER_WEBGL ?? gl.RENDERER))
          const integratedOrSoftware = /Intel.*(?:UHD|HD Graphics|Iris)|SwiftShader|llvmpipe|Software|Microsoft Basic|WARP/i.test(renderer)
          limited.value = integratedOrSoftware || !gl.getExtension('KHR_parallel_shader_compile')
          gl.getExtension('WEBGL_lose_context')?.loseContext()
        }
      } catch { limited.value = true }
    }
    document.documentElement.classList.toggle('graphics-limited', limited.value)
    document.documentElement.dataset.graphicsMode = limited.value ? 'balanced' : 'full'
  })()
}
