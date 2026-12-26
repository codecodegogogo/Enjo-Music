import { Buffer } from 'buffer'

if (typeof globalThis.Buffer === 'undefined') {
  ;(globalThis as unknown as { Buffer: typeof Buffer }).Buffer = Buffer
}

if (typeof (globalThis as unknown as { process?: unknown }).process === 'undefined') {
  ;(globalThis as unknown as { process: unknown }).process = {
    env: {},
    versions: { app: '2.12.7' },
  }
}

export { Buffer }
