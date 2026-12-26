import { tauriApi } from '@/services/tauri'
import { apiSource, userApi, type UserApiSourceHandler } from '@/shims/store-bridge'
import type { UserApiScript } from '@/types/lx'

const VALID_SOURCES = new Set(['kw', 'kg', 'tx', 'wy', 'mg', 'local'])
const VALID_ACTIONS = new Set(['musicUrl', 'lyric', 'pic'])
const VALID_QUALITIES = new Set(['128k', '320k', 'flac', 'flac24bit', 'hires', 'atmos', 'atmos_plus', 'master'])

interface PendingCall {
  resolve: (value: any) => void
  reject: (err: Error) => void
  timer: ReturnType<typeof setTimeout>
}

class UserApiSandboxRuntime {
  private worker: Worker | null = null
  private currentId = ''
  private callSeq = 0
  private pendingCalls = new Map<number, PendingCall>()
  private httpReqIds = new Map<number, string>()
  private updateAlertCb: ((data: { log: string; updateUrl?: string }) => void) | null = null

  onUpdateAlert(cb: (data: { log: string; updateUrl?: string }) => void) {
    this.updateAlertCb = cb
  }

  stop() {
    if (this.worker) {
      this.worker.terminate()
      this.worker = null
    }
    for (const [, p] of this.pendingCalls) {
      clearTimeout(p.timer)
      p.reject(new Error('自定义音源已切换或停止'))
    }
    this.pendingCalls.clear()
    for (const [, rustReqId] of this.httpReqIds) {
      void tauriApi.httpCancel(rustReqId)
    }
    this.httpReqIds.clear()
    this.currentId = ''
    userApi.status = false
    userApi.message = ''
    userApi.apis = {}
    userApi.supportedSources = {}
    userApi.enabledSources = null
  }

  private terminateWorker(worker: Worker) {
    try {
      worker.terminate()
    } catch {
      // ignore
    }
    if (this.worker === worker) {
      this.worker = null
    }
  }

  async load(scriptObj: UserApiScript): Promise<void> {
    this.stop()
    this.currentId = scriptObj.id
    apiSource.value = scriptObj.id
    userApi.status = false
    userApi.message = '正在初始化自定义音源...'

    return new Promise((resolve, reject) => {
      const worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' })
      this.worker = worker

      let settled = false
      const initTimeout = setTimeout(() => {
        if (settled) return
        settled = true
        this.terminateWorker(worker)
        userApi.status = false
        userApi.message = '自定义音源初始化超时 (15s)'
        reject(new Error(userApi.message))
      }, 15_000)

      worker.onerror = (err) => {
        if (this.worker !== worker) return
        const msg = err.message || '自定义音源脚本执行错误'
        userApi.status = false
        userApi.message = msg
        if (!settled) {
          settled = true
          clearTimeout(initTimeout)
          this.terminateWorker(worker)
          reject(new Error(msg))
        }
      }

      worker.onmessage = async (event: MessageEvent) => {
        if (this.worker !== worker) return
        const msg = event.data
        if (!msg || typeof msg !== 'object') return

        switch (msg.type) {
          case 'inited': {
            if (!settled) {
              settled = true
              clearTimeout(initTimeout)
            }
            const data = msg.data || {}
            if (data.status === false) {
              this.terminateWorker(worker)
              userApi.status = false
              userApi.message = data.message || '自定义音源初始化返回失败'
              reject(new Error(userApi.message))
              return
            }
            this.registerSources(data.sources || {})
            userApi.status = true
            userApi.message = data.message || '初始化成功'
            resolve()
            break
          }

          case 'init_error': {
            if (!settled) {
              settled = true
              clearTimeout(initTimeout)
            }
            this.terminateWorker(worker)
            userApi.status = false
            userApi.message = msg.message || '脚本运行异常'
            reject(new Error(userApi.message))
            break
          }

          case 'updateAlert': {
            if (msg.data && this.updateAlertCb) {
              this.updateAlertCb(msg.data)
            }
            break
          }

          case 'http_request': {
            const { reqId, url, options } = msg
            const rustId = `uapi_${this.currentId}_${reqId}_${Date.now()}`
            this.httpReqIds.set(reqId, rustId)
            try {
              const res = await tauriApi.httpFetch({
                id: rustId,
                url,
                method: (options?.method || 'GET').toUpperCase(),
                headers: options?.headers,
                body: options?.body,
                form: options?.form,
                formData: options?.formData,
                timeout: options?.timeout ?? 15000,
                followRedirect: options?.follow_max === 0 ? false : true,
              })
              if (this.worker !== worker) return
              if (this.httpReqIds.get(reqId) === rustId) {
                this.httpReqIds.delete(reqId)
              }
              let parsedBody: unknown = res.bodyText
              try {
                parsedBody = JSON.parse(res.bodyText)
              } catch {
                parsedBody = res.bodyText
              }
              worker.postMessage({
                type: 'http_response',
                reqId,
                statusCode: res.statusCode,
                statusMessage: res.statusMessage,
                headers: res.headers,
                body: parsedBody,
                rawBase64: res.rawBase64,
              })
            } catch (err) {
              if (this.worker !== worker) return
              if (this.httpReqIds.get(reqId) === rustId) {
                this.httpReqIds.delete(reqId)
              }
              worker.postMessage({
                type: 'http_response',
                reqId,
                error: err instanceof Error ? err.message : String(err),
              })
            }
            break
          }

          case 'http_cancel': {
            const rustId = this.httpReqIds.get(msg.reqId)
            if (rustId) {
              this.httpReqIds.delete(msg.reqId)
              void tauriApi.httpCancel(rustId)
            }
            break
          }

          case 'api_response': {
            const pending = this.pendingCalls.get(msg.callId)
            if (!pending) return
            this.pendingCalls.delete(msg.callId)
            clearTimeout(pending.timer)
            pending.resolve(msg.result)
            break
          }

          case 'api_error': {
            const pending = this.pendingCalls.get(msg.callId)
            if (!pending) return
            this.pendingCalls.delete(msg.callId)
            clearTimeout(pending.timer)
            pending.reject(new Error(msg.message || '自定义音源请求失败'))
            break
          }
        }
      }

      worker.postMessage({
        type: 'eval',
        script: scriptObj.script,
        info: {
          name: scriptObj.name,
          description: scriptObj.description,
          version: scriptObj.version,
          author: scriptObj.author,
          homepage: scriptObj.homepage,
        },
      })
    })
  }

  private registerSources(rawSources: Record<string, any>) {
    const apis: Record<string, UserApiSourceHandler> = {}
    const supported: Record<string, { name?: string; type?: string; actions: string[]; qualitys: string[] }> = {}

    for (const [source, cfg] of Object.entries(rawSources)) {
      if (!VALID_SOURCES.has(source) || !cfg || typeof cfg !== 'object') continue
      const actions = Array.isArray(cfg.actions)
        ? cfg.actions.filter((a: string) => VALID_ACTIONS.has(a))
        : []
      const qualitys = Array.isArray(cfg.qualitys)
        ? cfg.qualitys.filter((q: string) => VALID_QUALITIES.has(q))
        : ['128k', '320k']

      supported[source] = {
        name: cfg.name,
        type: cfg.type || 'music',
        actions,
        qualitys,
      }

      const handler: UserApiSourceHandler = {}

      if (actions.includes('musicUrl')) {
        handler.getMusicUrl = (songInfo, type) => {
          const call = this.invokeApi(source, 'musicUrl', {
            type,
            musicInfo: normalizeLegacySongInfo(songInfo),
          })
          const promise = call.promise.then((url) => {
            if (typeof url !== 'string' || !/^https?:\/\//i.test(url)) {
              throw new Error('自定义源未返回有效的音频 URL')
            }
            return { type, url }
          })
          return { promise, cancelHttp: call.cancelHttp }
        }
      }

      if (actions.includes('lyric')) {
        handler.getLyric = (songInfo) => {
          const call = this.invokeApi(source, 'lyric', {
            musicInfo: normalizeLegacySongInfo(songInfo),
          })
          const promise = call.promise.then((res) => {
            if (!res || typeof res.lyric !== 'string') {
              throw new Error('自定义源未返回有效歌词')
            }
            return {
              lyric: res.lyric,
              tlyric: res.tlyric || '',
              rlyric: res.rlyric || '',
              lxlyric: res.lxlyric || '',
            }
          })
          return { promise, cancelHttp: call.cancelHttp }
        }
      }

      if (actions.includes('pic')) {
        handler.getPic = (songInfo) => {
          const call = this.invokeApi(source, 'pic', {
            musicInfo: normalizeLegacySongInfo(songInfo),
          })
          const promise = call.promise.then((url) => {
            if (typeof url !== 'string' || !/^https?:\/\//i.test(url)) {
              throw new Error('自定义源未返回有效封面 URL')
            }
            return url
          })
          return { promise, cancelHttp: call.cancelHttp }
        }
      }

      apis[source] = handler
    }

    userApi.apis = apis
    userApi.supportedSources = supported
  }

  private invokeApi(
    source: string,
    action: string,
    info: Record<string, unknown>,
  ): { promise: Promise<any>; cancelHttp: () => void } {
    const worker = this.worker
    if (!worker || !userApi.status) {
      return {
        promise: Promise.reject(new Error('未启用或未就绪的自定义音源')),
        cancelHttp: () => {},
      }
    }
    const callId = ++this.callSeq
    const promise = new Promise((resolve, reject) => {
      const payload = JSON.parse(JSON.stringify(info))
      worker.postMessage({ type: 'api_request', callId, source, action, info: payload })
      const timer = setTimeout(() => {
        this.pendingCalls.delete(callId)
        reject(new Error('自定义音源响应超时 (20s)'))
      }, 20_000)

      this.pendingCalls.set(callId, { resolve, reject, timer })
    })
    return {
      promise,
      cancelHttp: () => {
        const pending = this.pendingCalls.get(callId)
        if (!pending) return
        this.pendingCalls.delete(callId)
        clearTimeout(pending.timer)
        pending.reject(new Error('自定义音源请求已取消'))
      },
    }
  }
}

/**
 * Flatten MusicInfo into the exact shape official LX custom source scripts expect
 * (e.g., songmid, hash, strMediaMid, copyrightId, albumName, qualitys, types).
 */
function normalizeLegacySongInfo(songInfo: Record<string, any>): Record<string, any> {
  const meta = (songInfo.meta && typeof songInfo.meta === 'object' ? songInfo.meta : {}) as Record<
    string,
    any
  >
  const songmid = songInfo.songmid ?? meta.songId ?? meta.songmid ?? songInfo.id
  const types = Array.isArray(songInfo.types) ? songInfo.types : meta.qualitys || []
  const _types =
    songInfo._types ||
    meta._qualitys ||
    Object.fromEntries(types.map((t: any) => [t.type, t]))

  return {
    ...meta,
    ...songInfo,
    songmid,
    hash: songInfo.hash ?? meta.hash ?? meta.songId,
    strMediaMid: songInfo.strMediaMid ?? meta.strMediaMid ?? songmid,
    copyrightId: songInfo.copyrightId ?? meta.copyrightId ?? songmid,
    albumName: songInfo.albumName ?? meta.albumName ?? '',
    albumId: songInfo.albumId ?? meta.albumId ?? '',
    img: songInfo.img ?? meta.picUrl ?? '',
    types,
    _types,
    meta,
  }
}

export const userApiSandbox = new UserApiSandboxRuntime()
