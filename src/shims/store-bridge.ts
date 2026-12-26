import { reactive, ref } from 'vue'

export interface UserApiSourceHandler {
  getMusicUrl?: (songInfo: Record<string, unknown>, type: string) => {
    promise: Promise<{ type: string; url: string }>
    cancelHttp: () => void
  }
  getLyric?: (songInfo: Record<string, unknown>) => {
    promise: Promise<{ lyric: string; tlyric?: string; rlyric?: string; lxlyric?: string }>
    cancelHttp: () => void
  }
  getPic?: (songInfo: Record<string, unknown>) => {
    promise: Promise<string>
    cancelHttp: () => void
  }
}

export const apiSource = ref<string>('')

export const userApi = reactive<{
  status: boolean
  message: string
  apis: Record<string, UserApiSourceHandler>
  supportedSources: Record<string, { name?: string; type?: string; actions: string[]; qualitys: string[] }>
  enabledSources: string[] | null
}>({
  status: false,
  message: '',
  apis: {},
  supportedSources: {},
  enabledSources: null,
})

export const proxy = reactive<{
  enable: boolean
  host: string
  port: string | number
  envProxy: null | { host: string; port: string | number }
}>({
  enable: false,
  host: '',
  port: '',
  envProxy: null,
})

export default {
  apiSource,
  userApi,
  proxy,
}
