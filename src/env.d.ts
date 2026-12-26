/// <reference types="vite/client" />

declare module '*.vue' {
  import type { DefineComponent } from 'vue'
  const component: DefineComponent<Record<string, unknown>, Record<string, unknown>, unknown>
  export default component
}

declare module '@lx-sdk/index' {
  const sdk: any
  export default sdk
}

declare module '@lx-common/utils/lyric-font-player/index.js' {
  const LyricPlayer: any
  export default LyricPlayer
}
