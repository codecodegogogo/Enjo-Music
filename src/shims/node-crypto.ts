import { Buffer } from 'buffer'
import CryptoJS from 'crypto-js'

export const constants = {
  RSA_NO_PADDING: 3,
  RSA_PKCS1_PADDING: 1,
}

function toBuffer(data: string | Uint8Array | Buffer | ArrayBuffer, encoding: BufferEncoding = 'utf8'): Buffer {
  if (Buffer.isBuffer(data)) return data
  if (data instanceof Uint8Array) return Buffer.from(data)
  if (data instanceof ArrayBuffer) return Buffer.from(new Uint8Array(data))
  return Buffer.from(String(data), encoding)
}

function bufferToWordArray(buf: Buffer): CryptoJS.lib.WordArray {
  return CryptoJS.enc.Hex.parse(buf.toString('hex'))
}

function wordArrayToBuffer(wa: CryptoJS.lib.WordArray): Buffer {
  const hex = CryptoJS.enc.Hex.stringify(wa)
  return Buffer.from(hex, 'hex')
}

export function randomBytes(size: number): Buffer {
  const arr = new Uint8Array(size)
  globalThis.crypto.getRandomValues(arr)
  return Buffer.from(arr)
}

export function createHash(algorithm: string) {
  const chunks: Buffer[] = []
  const algo = algorithm.toLowerCase().replace(/-/g, '')

  return {
    update(data: string | Uint8Array | Buffer, inputEncoding?: BufferEncoding) {
      chunks.push(toBuffer(data, inputEncoding || 'utf8'))
      return this
    },
    digest(encoding?: BufferEncoding): Buffer | string {
      const full = Buffer.concat(chunks)
      const wa = bufferToWordArray(full)
      let hash: CryptoJS.lib.WordArray
      switch (algo) {
        case 'md5':
          hash = CryptoJS.MD5(wa)
          break
        case 'sha1':
          hash = CryptoJS.SHA1(wa)
          break
        case 'sha256':
          hash = CryptoJS.SHA256(wa)
          break
        case 'sha512':
          hash = CryptoJS.SHA512(wa)
          break
        default:
          throw new Error(`Unsupported hash algorithm: ${algorithm}`)
      }
      const out = wordArrayToBuffer(hash)
      return encoding ? out.toString(encoding) : out
    },
  }
}

function resolveCipherMode(algorithm: string) {
  const algo = algorithm.toLowerCase()
  if (algo.includes('ecb')) return CryptoJS.mode.ECB
  if (algo.includes('cbc')) return CryptoJS.mode.CBC
  if (algo.includes('ctr')) return CryptoJS.mode.CTR
  if (algo.includes('cfb')) return CryptoJS.mode.CFB
  if (algo.includes('ofb')) return CryptoJS.mode.OFB
  throw new Error(`Unsupported cipher mode: ${algorithm}`)
}

export function createCipheriv(
  algorithm: string,
  key: string | Uint8Array | Buffer,
  iv: string | Uint8Array | Buffer | null,
) {
  const mode = resolveCipherMode(algorithm)
  const keyBuf = toBuffer(key)
  const ivBuf = iv ? toBuffer(iv) : Buffer.alloc(0)
  const chunks: Buffer[] = []
  let autoPad = true

  return {
    setAutoPadding(pad: boolean) {
      autoPad = pad
      return this
    },
    update(
      data: string | Uint8Array | Buffer,
      inputEncoding?: BufferEncoding,
      outputEncoding?: BufferEncoding,
    ): Buffer | string {
      chunks.push(toBuffer(data, inputEncoding || 'utf8'))
      return outputEncoding ? '' : Buffer.alloc(0)
    },
    final(outputEncoding?: BufferEncoding): Buffer | string {
      const plain = Buffer.concat(chunks)
      const padding = autoPad ? CryptoJS.pad.Pkcs7 : CryptoJS.pad.NoPadding
      const cfg: Record<string, unknown> = { mode, padding }
      if (mode !== CryptoJS.mode.ECB && ivBuf.length > 0) {
        cfg.iv = bufferToWordArray(ivBuf)
      }
      const encrypted = CryptoJS.AES.encrypt(
        bufferToWordArray(plain),
        bufferToWordArray(keyBuf),
        cfg,
      )
      const out = wordArrayToBuffer(encrypted.ciphertext)
      return outputEncoding ? out.toString(outputEncoding) : out
    },
  }
}

export function createDecipheriv(
  algorithm: string,
  key: string | Uint8Array | Buffer,
  iv: string | Uint8Array | Buffer | null,
) {
  const mode = resolveCipherMode(algorithm)
  const keyBuf = toBuffer(key)
  const ivBuf = iv ? toBuffer(iv) : Buffer.alloc(0)
  const chunks: Buffer[] = []
  let autoPad = true

  return {
    setAutoPadding(pad: boolean) {
      autoPad = pad
      return this
    },
    update(
      data: string | Uint8Array | Buffer,
      inputEncoding?: BufferEncoding,
      outputEncoding?: BufferEncoding,
    ): Buffer | string {
      chunks.push(toBuffer(data, inputEncoding || 'utf8'))
      return outputEncoding ? '' : Buffer.alloc(0)
    },
    final(outputEncoding?: BufferEncoding): Buffer | string {
      const cipher = Buffer.concat(chunks)
      const padding = autoPad ? CryptoJS.pad.Pkcs7 : CryptoJS.pad.NoPadding
      const cfg: Record<string, unknown> = { mode, padding }
      if (mode !== CryptoJS.mode.ECB && ivBuf.length > 0) {
        cfg.iv = bufferToWordArray(ivBuf)
      }
      const decrypted = CryptoJS.AES.decrypt(
        { ciphertext: bufferToWordArray(cipher) } as CryptoJS.lib.CipherParams,
        bufferToWordArray(keyBuf),
        cfg,
      )
      const out = wordArrayToBuffer(decrypted)
      return outputEncoding ? out.toString(outputEncoding) : out
    },
  }
}

// ==================== Minimal ASN.1 DER + BigInt RSA ====================

interface DerNode {
  tag: number
  value: Uint8Array
  nextOffset: number
}

function readDerNode(buf: Uint8Array, offset: number): DerNode {
  const tag = buf[offset]
  let len = buf[offset + 1]
  let headerLen = 2
  if (len & 0x80) {
    const numBytes = len & 0x7f
    len = 0
    for (let i = 0; i < numBytes; i++) {
      len = (len << 8) | buf[offset + 2 + i]
    }
    headerLen += numBytes
  }
  const start = offset + headerLen
  const end = start + len
  return {
    tag,
    value: buf.subarray(start, end),
    nextOffset: end,
  }
}

function bytesToBigInt(bytes: Uint8Array): bigint {
  let hex = ''
  for (let i = 0; i < bytes.length; i++) {
    hex += bytes[i].toString(16).padStart(2, '0')
  }
  return hex ? BigInt('0x' + hex) : 0n
}

function bigIntToFixedBuffer(n: bigint, byteLen: number): Buffer {
  let hex = n.toString(16)
  if (hex.length % 2 === 1) hex = '0' + hex
  const targetHexLen = byteLen * 2
  if (hex.length < targetHexLen) {
    hex = hex.padStart(targetHexLen, '0')
  } else if (hex.length > targetHexLen) {
    hex = hex.slice(hex.length - targetHexLen)
  }
  return Buffer.from(hex, 'hex')
}

function modPow(base: bigint, exp: bigint, mod: bigint): bigint {
  let result = 1n
  let b = base % mod
  let e = exp
  while (e > 0n) {
    if (e & 1n) result = (result * b) % mod
    e >>= 1n
    b = (b * b) % mod
  }
  return result
}

function parseRsaPublicKeyPem(pem: string): { n: bigint; e: bigint; keySize: number } {
  const b64 = pem
    .replace(/-----[^-]+-----/g, '')
    .replace(/\s+/g, '')
  const der = Uint8Array.from(Buffer.from(b64, 'base64'))
  const root = readDerNode(der, 0) // SEQUENCE

  const first = readDerNode(root.value, 0)
  let rsaSeqBytes: Uint8Array
  if (first.tag === 0x30) {
    // SubjectPublicKeyInfo: SEQUENCE { AlgorithmIdentifier, BIT STRING }
    const bitStr = readDerNode(root.value, first.nextOffset)
    // Skip leading unused-bits byte (0x00) inside BIT STRING
    const inner = readDerNode(bitStr.value.subarray(1), 0)
    rsaSeqBytes = inner.value
  } else {
    // PKCS#1 RSAPublicKey: SEQUENCE { INTEGER n, INTEGER e }
    rsaSeqBytes = root.value
  }

  const nNode = readDerNode(rsaSeqBytes, 0)
  const eNode = readDerNode(rsaSeqBytes, nNode.nextOffset)

  let nBytes = nNode.value
  while (nBytes.length > 1 && nBytes[0] === 0) {
    nBytes = nBytes.subarray(1)
  }

  return {
    n: bytesToBigInt(nBytes),
    e: bytesToBigInt(eNode.value),
    keySize: nBytes.length,
  }
}

export function publicEncrypt(
  keyOrOptions: string | { key: string | Buffer; padding?: number },
  buffer: Uint8Array | Buffer | string,
): Buffer {
  const pem =
    typeof keyOrOptions === 'string'
      ? keyOrOptions
      : Buffer.isBuffer(keyOrOptions.key)
        ? keyOrOptions.key.toString('utf8')
        : String(keyOrOptions.key)
  const padding =
    typeof keyOrOptions === 'object' && keyOrOptions.padding !== undefined
      ? keyOrOptions.padding
      : constants.RSA_PKCS1_PADDING

  const { n, e, keySize } = parseRsaPublicKeyPem(pem)
  const data = toBuffer(buffer)

  let padded: Buffer
  if (padding === constants.RSA_NO_PADDING) {
    if (data.length < keySize) {
      padded = Buffer.concat([Buffer.alloc(keySize - data.length, 0), data])
    } else {
      padded = data.subarray(0, keySize)
    }
  } else {
    // PKCS#1 v1.5 type 2 padding: 0x00 || 0x02 || PS (non-zero random) || 0x00 || M
    const psLen = keySize - data.length - 3
    if (psLen < 8) {
      throw new Error('Data too large for RSA PKCS#1 encryption')
    }
    const ps = Buffer.alloc(psLen)
    const rand = randomBytes(psLen * 2)
    let j = 0
    for (let i = 0; i < psLen; i++) {
      let byte = rand[j++ % rand.length]
      while (byte === 0) {
        byte = randomBytes(1)[0]
      }
      ps[i] = byte
    }
    padded = Buffer.concat([Buffer.from([0x00, 0x02]), ps, Buffer.from([0x00]), data])
  }

  const m = bytesToBigInt(padded)
  const c = modPow(m, e, n)
  return bigIntToFixedBuffer(c, keySize)
}

export default {
  constants,
  randomBytes,
  createHash,
  createCipheriv,
  createDecipheriv,
  publicEncrypt,
}
