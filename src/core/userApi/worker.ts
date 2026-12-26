import { Buffer } from 'buffer'
import pako from 'pako'
import {
  constants as cryptoConstants,
  createCipheriv,
  createHash,
  publicEncrypt,
  randomBytes,
} from '@/shims/node-crypto'

// Expose Node-like globals expected by LX Music custom source scripts
const g = self as unknown as Record<string, any>
g.Buffer = Buffer
g.window = self
g.global = self

// Sandbox dangerous network primitives so scripts always route through lx.request -> Rust
const blockedApi = (name: string) => () => {
  throw new Error(`[LX Sandbox] Direct ${name} is disabled; use lx.request() instead.`)
}
try {
  Object.defineProperty(self, 'fetch', { value: blockedApi('fetch'), configurable: true })
  Object.defineProperty(self, 'XMLHttpRequest', {
    value: blockedApi('XMLHttpRequest'),
    configurable: true,
  })
  Object.defineProperty(self, 'WebSocket', { value: blockedApi('WebSocket'), configurable: true })
} catch {
  // ignore non-configurable host properties
}

const EVENT_NAMES = {
  request: 'request',
  inited: 'inited',
  updateAlert: 'updateAlert',
} as const

type RequestHandler = (payload: {
  source: string
  action: string
  info: Record<string, unknown>
}) => Promise<unknown> | unknown

let requestHandler: RequestHandler | null = null
let httpSeq = 0
const pendingHttp = new Map<
  number,
  (err: Error | null, resp?: Record<string, unknown>, body?: unknown) => void
>()

const lxUtils = {
  crypto: {
    aesEncrypt(
      buffer: string | Uint8Array | Buffer,
      mode: string,
      key: string | Uint8Array | Buffer,
      iv: string | Uint8Array | Buffer,
    ) {
      const normalizedMode = mode.toLowerCase().includes('aes-')
        ? mode.toLowerCase()
        : `aes-128-${mode.toLowerCase()}`
      const cipher = createCipheriv(normalizedMode, key, iv)
      return Buffer.concat([cipher.update(buffer) as Buffer, cipher.final() as Buffer])
    },
    rsaEncrypt(buffer: string | Uint8Array | Buffer, key: string | Buffer) {
      const buf = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer as any)
      const padded =
        buf.length < 128 ? Buffer.concat([Buffer.alloc(128 - buf.length), buf]) : buf
      return publicEncrypt({ key, padding: cryptoConstants.RSA_NO_PADDING }, padded)
    },
    randomBytes(size: number) {
      return randomBytes(size)
    },
    md5(str: string) {
      return createHash('md5').update(String(str)).digest('hex')
    },
  },
  buffer: {
    from(input: any, encoding?: BufferEncoding) {
      if (typeof input === 'string') return Buffer.from(input, encoding || 'utf8')
      return Buffer.from(input)
    },
    bufToString(buf: Uint8Array | Buffer, format: BufferEncoding = 'utf8') {
      return Buffer.from(buf).toString(format)
    },
  },
  zlib: {
    async inflate(buf: string | Uint8Array | Buffer) {
      const input = Buffer.isBuffer(buf)
        ? buf
        : buf instanceof Uint8Array
          ? buf
          : Buffer.from(buf as any)
      return Buffer.from(pako.inflate(input))
    },
    async deflate(buf: string | Uint8Array | Buffer) {
      const input = Buffer.isBuffer(buf)
        ? buf
        : buf instanceof Uint8Array
          ? buf
          : Buffer.from(buf as any)
      return Buffer.from(pako.deflate(input))
    },
  },
}

let currentScriptInfo = {
  name: '',
  description: '',
  version: '',
  author: '',
  homepage: '',
  rawScript: '',
}

const lxApi = {
  EVENT_NAMES,
  version: '2.0.0',
  env: 'desktop',
  get currentScriptInfo() {
    return currentScriptInfo
  },
  utils: lxUtils,
  on(eventName: string, handler: RequestHandler) {
    if (eventName === EVENT_NAMES.request) {
      if (typeof handler !== 'function') {
        return Promise.reject(new Error('handler must be a function'))
      }
      requestHandler = handler
      return Promise.resolve()
    }
    // Gracefully ignore optional/non-standard events (e.g. showConfigView) used by third-party scripts
    return Promise.resolve()
  },
  send(eventName: string, data: unknown) {
    if (eventName === EVENT_NAMES.inited) {
      self.postMessage({ type: 'inited', data })
      return Promise.resolve()
    }
    if (eventName === EVENT_NAMES.updateAlert) {
      self.postMessage({ type: 'updateAlert', data })
      return Promise.resolve()
    }
    // Gracefully ignore optional/non-standard events instead of failing script init
    return Promise.resolve()
  },
  request(
    url: string,
    optionsOrCb: Record<string, unknown> | ((err: Error | null, resp?: any, body?: any) => void),
    maybeCb?: (err: Error | null, resp?: any, body?: any) => void,
  ) {
    let options: Record<string, unknown> = {}
    let callback: (err: Error | null, resp?: any, body?: any) => void
    if (typeof optionsOrCb === 'function') {
      callback = optionsOrCb
    } else {
      options = optionsOrCb || {}
      callback = maybeCb || (() => {})
    }

    const reqId = ++httpSeq
    pendingHttp.set(reqId, callback)
    self.postMessage({
      type: 'http_request',
      reqId,
      url: String(url),
      options: {
        method: options.method || 'get',
        headers: options.headers || {},
        body: options.body,
        form: options.form,
        formData: options.formData,
        timeout: options.timeout ?? 15000,
        follow_max: options.follow_max,
      },
    })

    return () => {
      if (pendingHttp.has(reqId)) {
        pendingHttp.delete(reqId)
        self.postMessage({ type: 'http_cancel', reqId })
      }
    }
  },
}

g.lx = lxApi

self.onmessage = async (event: MessageEvent) => {
  const msg = event.data
  if (!msg || typeof msg !== 'object') return

  if (msg.type === 'eval') {
    currentScriptInfo = {
      name: msg.info?.name || '',
      description: msg.info?.description || '',
      version: msg.info?.version || '',
      author: msg.info?.author || '',
      homepage: msg.info?.homepage || '',
      rawScript: msg.script || '',
    }
    try {
      const fn = new Function('lx', 'window', 'globalThis', 'Buffer', msg.script)
      await fn(lxApi, self, self, Buffer)
    } catch (err) {
      self.postMessage({
        type: 'init_error',
        message: err instanceof Error ? err.message : String(err),
      })
    }
    return
  }

  if (msg.type === 'http_response') {
    const cb = pendingHttp.get(msg.reqId)
    if (!cb) return
    pendingHttp.delete(msg.reqId)
    if (msg.error) {
      cb(new Error(msg.error))
    } else {
      const resp = {
        statusCode: msg.statusCode,
        statusMessage: msg.statusMessage,
        headers: msg.headers,
        body: msg.body,
        raw: msg.rawBase64 ? Buffer.from(msg.rawBase64, 'base64') : Buffer.alloc(0),
      }
      cb(null, resp, resp.body)
    }
    return
  }

  if (msg.type === 'api_request') {
    const { callId, source, action, info } = msg
    if (!requestHandler) {
      self.postMessage({
        type: 'api_error',
        callId,
        message: '自定义源脚本尚未注册 request 处理器',
      })
      return
    }
    try {
      const result = await requestHandler({ source, action, info })
      self.postMessage({ type: 'api_response', callId, result })
    } catch (err) {
      self.postMessage({
        type: 'api_error',
        callId,
        message: err instanceof Error ? err.message : String(err),
      })
    }
  }
}
