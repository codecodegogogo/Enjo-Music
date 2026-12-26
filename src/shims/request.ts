import { Buffer } from 'buffer'
import pako from 'pako'
import { tauriApi } from '@/services/tauri'
import { requestMsg } from './message'

const bHh = '624868746c'
const APP_VERSION = '2.12.7'
const regx = /(?:\d\w)+/g

let reqSeq = 0

export interface LxHttpOptions {
  method?: string
  headers?: Record<string, unknown>
  body?: unknown
  form?: Record<string, unknown>
  formData?: Record<string, unknown>
  timeout?: number
  format?: string
  binary?: boolean
  follow_max?: number
  jsonpCallback?: string
  data?: unknown
  [key: string]: unknown
}

export interface LxHttpResponse {
  statusCode: number
  statusMessage: string
  headers: Record<string, string>
  body: any
  raw: Buffer
}

function buildBhhHeader(url: string): { key: string; value: string } {
  const pathPart = url.replace(/^https?:\/\/[^/]+\//, '/')
  let s = Buffer.from(bHh, 'hex').toString()
  s = s.replace(s.slice(-1), '')
  s = Buffer.from(s, 'base64').toString()
  const v = APP_VERSION.split('-')[0]
    .split('.')
    .map((n) => (n.length < 3 ? n.padStart(3, '0') : n))
    .join('')
  const v2 = APP_VERSION.split('-')[1] || ''
  const matched = `${pathPart}${v}`.match(regx)
  const payloadStr = Buffer.from(JSON.stringify(matched, null, 1).concat(v)).toString('base64')
  const deflated = Buffer.from(pako.deflateRaw(Buffer.from(payloadStr, 'utf8')))
  return {
    key: s,
    value: !s ? '' : `${deflated.toString('hex')}&${parseInt(v, 10)}${v2}`,
  }
}

async function performRequest(
  reqId: string,
  url: string,
  options: LxHttpOptions = {},
): Promise<LxHttpResponse> {
  const headers: Record<string, unknown> = Object.assign({}, options.headers || {})

  if (headers[bHh]) {
    const { key, value } = buildBhhHeader(url)
    if (key) headers[key] = value
    delete headers[bHh]
  }

  let body = options.body
  if (body === undefined && options.data !== undefined) {
    body = options.data
  }

  const res = await tauriApi.httpFetch({
    id: reqId,
    url,
    method: (options.method || 'GET').toUpperCase(),
    headers,
    body,
    form: options.form,
    formData: options.formData,
    timeout: options.timeout ?? 15000,
    followRedirect: options.follow_max === 0 ? false : true,
    binary: Boolean(options.binary),
  })

  const raw = Buffer.from(res.rawBase64 || '', 'base64')
  let parsedBody: any = res.bodyText
  if (!options.binary) {
    try {
      parsedBody = JSON.parse(res.bodyText)
    } catch {
      parsedBody = res.bodyText
    }
  }

  return {
    statusCode: res.statusCode,
    statusMessage: res.statusMessage,
    headers: res.headers,
    body: parsedBody,
    raw,
  }
}

export function httpFetch(url: string, options: LxHttpOptions = { method: 'get' }) {
  const reqId = `sdk_${++reqSeq}_${Date.now()}`
  let cancelled = false
  let rejectFn: ((err: Error) => void) | null = null

  const promise = new Promise<LxHttpResponse>((resolve, reject) => {
    rejectFn = reject
    performRequest(reqId, url, options)
      .then((resp) => {
        if (cancelled) return
        resolve(resp)
      })
      .catch((err) => {
        if (cancelled) return
        const msg = String(err || '')
        if (msg.includes('CANCELLED')) {
          reject(new Error(requestMsg.cancelRequest))
        } else if (msg.includes('ETIMEDOUT')) {
          reject(new Error(requestMsg.timeout))
        } else if (msg.includes('ENOTFOUND')) {
          reject(new Error(requestMsg.notConnectNetwork))
        } else {
          reject(err instanceof Error ? err : new Error(msg))
        }
      })
  })

  return {
    promise,
    cancelHttp() {
      if (cancelled) return
      cancelled = true
      void tauriApi.httpCancel(reqId)
      if (rejectFn) {
        rejectFn(new Error(requestMsg.cancelRequest))
        rejectFn = null
      }
    },
  }
}

export function cancelHttp(reqObj: { cancelHttp?: () => void; abort?: () => void } | null) {
  if (!reqObj) return
  if (typeof reqObj.cancelHttp === 'function') reqObj.cancelHttp()
  else if (typeof reqObj.abort === 'function') reqObj.abort()
}

export function http(
  url: string,
  options: LxHttpOptions | ((err: Error | null, resp?: LxHttpResponse, body?: any) => void),
  cb?: (err: Error | null, resp?: LxHttpResponse, body?: any) => void,
) {
  let opts: LxHttpOptions
  let callback: ((err: Error | null, resp?: LxHttpResponse, body?: any) => void) | undefined
  if (typeof options === 'function') {
    callback = options
    opts = {}
  } else {
    opts = options || {}
    callback = cb
  }
  const req = httpFetch(url, opts)
  req.promise.then(
    (resp) => callback?.(null, resp, resp.body),
    (err) => callback?.(err),
  )
  return req
}

export function httpGet(
  url: string,
  options: LxHttpOptions | ((err: Error | null, resp?: LxHttpResponse, body?: any) => void),
  cb?: (err: Error | null, resp?: LxHttpResponse, body?: any) => void,
) {
  if (typeof options === 'function') {
    return http(url, { method: 'get' }, options)
  }
  return http(url, { ...options, method: 'get' }, cb)
}

export function httpPost(
  url: string,
  data: unknown,
  options: LxHttpOptions | ((err: Error | null, resp?: LxHttpResponse, body?: any) => void),
  cb?: (err: Error | null, resp?: LxHttpResponse, body?: any) => void,
) {
  if (typeof options === 'function') {
    return http(url, { method: 'post', body: data }, options)
  }
  return http(url, { ...options, method: 'post', body: data }, cb)
}

export function http_jsonp(
  url: string,
  options: LxHttpOptions | ((err: Error | null, resp?: LxHttpResponse, body?: any) => void),
  cb?: (err: Error | null, resp?: LxHttpResponse, body?: any) => void,
) {
  let opts: LxHttpOptions
  let callback: ((err: Error | null, resp?: LxHttpResponse, body?: any) => void) | undefined
  if (typeof options === 'function') {
    callback = options
    opts = {}
  } else {
    opts = { ...options }
    callback = cb
  }
  const jsonpCallback = 'jsonpCallback'
  const sep = url.includes('?') ? '&' : '?'
  const finalUrl = `${url}${sep}${opts.jsonpCallback || 'callback'}=${jsonpCallback}`
  const req = httpFetch(finalUrl, { ...opts, method: 'get' })
  req.promise.then(
    (resp) => {
      let body = resp.body
      if (typeof body === 'string') {
        try {
          const stripped = body.replace(
            new RegExp(`^\\s*${jsonpCallback}\\s*\\(([\\s\\S]*?)\\)\\s*;?\\s*$`),
            '$1',
          )
          body = JSON.parse(stripped)
        } catch {
          // keep original string
        }
      }
      callback?.(null, resp, body)
    },
    (err) => callback?.(err),
  )
  return req
}

export async function checkUrl(url: string, options: LxHttpOptions = {}) {
  const resp = await httpFetch(url, { ...options, method: 'head' }).promise
  if (resp.statusCode >= 200 && resp.statusCode < 400) return
  throw new Error(String(resp.statusCode))
}
