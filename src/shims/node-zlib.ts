import { Buffer } from 'buffer'
import pako from 'pako'

export const constants = {
  Z_NO_FLUSH: 0,
  Z_SYNC_FLUSH: 2,
  Z_FULL_FLUSH: 3,
  Z_FINISH: 4,
}

type ZlibCallback = (err: Error | null, result?: Buffer) => void

function toUint8(data: string | Uint8Array | Buffer): Uint8Array {
  if (data instanceof Uint8Array) return data
  return Uint8Array.from(Buffer.from(String(data), 'utf8'))
}

function concatChunks(chunks: Uint8Array[]): Uint8Array {
  let total = 0
  for (const c of chunks) total += c.length
  const merged = new Uint8Array(total)
  let offset = 0
  for (const c of chunks) {
    merged.set(c, offset)
    offset += c.length
  }
  return merged
}

function inflateWithOptions(input: Uint8Array, options?: Record<string, unknown>): Uint8Array {
  const finishFlush = typeof options?.finishFlush === 'number' ? options.finishFlush : undefined
  if (finishFlush === constants.Z_SYNC_FLUSH || finishFlush === constants.Z_FULL_FLUSH) {
    const tryStream = (raw: boolean): Uint8Array | null => {
      const inflator = new pako.Inflate(raw ? { raw: true } : undefined)
      inflator.push(input, finishFlush as any)
      const chunks = (inflator as unknown as { chunks?: Uint8Array[] }).chunks || []
      if (inflator.err === 0 || (chunks.length > 0 && inflator.err === -5)) {
        return inflator.result instanceof Uint8Array
          ? inflator.result
          : concatChunks(chunks)
      }
      if (chunks.length > 0 && !inflator.err) {
        return concatChunks(chunks)
      }
      return null
    }
    const streamed = tryStream(false) ?? tryStream(true)
    if (streamed) return streamed
  }
  try {
    return pako.inflate(input)
  } catch {
    return pako.inflateRaw(input)
  }
}

export function inflate(
  buf: string | Uint8Array | Buffer,
  optionsOrCb: Record<string, unknown> | ZlibCallback,
  maybeCb?: ZlibCallback,
) {
  const options = typeof optionsOrCb === 'function' ? undefined : optionsOrCb
  const cb = typeof optionsOrCb === 'function' ? optionsOrCb : maybeCb
  if (typeof cb !== 'function') return
  try {
    const input = toUint8(buf)
    const out = inflateWithOptions(input, options)
    cb(null, Buffer.from(out))
  } catch (err) {
    cb(err instanceof Error ? err : new Error(String(err)))
  }
}

export function inflateSync(
  buf: string | Uint8Array | Buffer,
  options?: Record<string, unknown>,
): Buffer {
  const input = toUint8(buf)
  return Buffer.from(inflateWithOptions(input, options))
}

export function deflate(
  buf: string | Uint8Array | Buffer,
  optionsOrCb: Record<string, unknown> | ZlibCallback,
  maybeCb?: ZlibCallback,
) {
  const cb = typeof optionsOrCb === 'function' ? optionsOrCb : maybeCb
  if (typeof cb !== 'function') return
  try {
    const out = pako.deflate(toUint8(buf))
    cb(null, Buffer.from(out))
  } catch (err) {
    cb(err instanceof Error ? err : new Error(String(err)))
  }
}

export function deflateRaw(
  buf: string | Uint8Array | Buffer,
  optionsOrCb: Record<string, unknown> | ZlibCallback,
  maybeCb?: ZlibCallback,
) {
  const cb = typeof optionsOrCb === 'function' ? optionsOrCb : maybeCb
  if (typeof cb !== 'function') return
  try {
    const out = pako.deflateRaw(toUint8(buf))
    cb(null, Buffer.from(out))
  } catch (err) {
    cb(err instanceof Error ? err : new Error(String(err)))
  }
}

export default {
  constants,
  inflate,
  inflateSync,
  deflate,
  deflateRaw,
}
