import CryptoJS from 'crypto-js'

const decodeMap: Record<string, string> = {
  '&amp;': '&',
  '&lt;': '<',
  '&gt;': '>',
  '&quot;': '"',
  '&apos;': "'",
  '&#039;': "'",
  '&#39;': "'",
  '&nbsp;': ' ',
}

export function decodeName(str: string | null | undefined = ''): string {
  if (!str) return ''
  return String(str)
    .replace(/&(amp|lt|gt|quot|apos|#039|#39|nbsp);/g, (m) => decodeMap[m] ?? m)
    .replace(/&#(\d+);/g, (m, code) => {
      const cp = Number(code)
      return Number.isInteger(cp) && cp >= 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : m
    })
    .replace(/&#x([0-9a-fA-F]+);/g, (m, hex) => {
      const cp = parseInt(hex, 16)
      return Number.isInteger(cp) && cp >= 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : m
    })
}

export function formatPlayTime(time: number): string {
  const t = Math.max(0, Math.floor(Number(time) || 0))
  const m = Math.floor(t / 60)
  const s = t % 60
  return `${m < 10 ? '0' + m : m}:${s < 10 ? '0' + s : s}`
}

export function sizeFormate(size: number): string {
  if (!size) return '0 B'
  const units = ['B', 'KB', 'MB', 'GB']
  let idx = 0
  let val = Number(size)
  while (val >= 1024 && idx < units.length - 1) {
    val /= 1024
    idx++
  }
  return `${val.toFixed(idx === 0 ? 0 : 2)} ${units[idx]}`
}

export function dateFormat(timestamp: number | string | Date, format = 'Y-M-D h:m:s'): string {
  const date = timestamp instanceof Date ? timestamp : new Date(timestamp)
  if (Number.isNaN(date.getTime())) return ''
  const pad = (n: number) => (n < 10 ? '0' + n : String(n))
  return format
    .replace(/Y/g, String(date.getFullYear()))
    .replace(/M/g, pad(date.getMonth() + 1))
    .replace(/D/g, pad(date.getDate()))
    .replace(/h/g, pad(date.getHours()))
    .replace(/m/g, pad(date.getMinutes()))
    .replace(/s/g, pad(date.getSeconds()))
}

export function dateFormat2(timestamp: number | string): string {
  const time = typeof timestamp === 'number' ? timestamp : Number(timestamp)
  if (!time) return ''
  const ms = time < 1e12 ? time * 1000 : time
  const diff = Math.floor((Date.now() - ms) / 1000)
  if (diff < 60) return '刚刚'
  if (diff < 3600) return `${Math.floor(diff / 60)} 分钟前`
  if (diff < 86400) return `${Math.floor(diff / 3600)} 小时前`
  if (diff < 86400 * 30) return `${Math.floor(diff / 86400)} 天前`
  return dateFormat(ms, 'Y-M-D')
}

export function formatPlayCount(num: number | string): string {
  const n = Number(num) || 0
  if (n > 100000000) return `${(n / 100000000).toFixed(1)}亿`
  if (n > 10000) return `${(n / 10000).toFixed(1)}万`
  return String(n)
}

export function toMD5(str: string): string {
  return CryptoJS.MD5(String(str)).toString(CryptoJS.enc.Hex)
}

const WINDOWS_RESERVED_NAME_RE = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i

export function filterFileName(name: string): string {
  const cleaned = String(name || '')
    .replace(/[\x00-\x1f\\/:*?"<>|]/g, '_')
    .trim()
    .replace(/[. ]+$/, '')
  if (!cleaned) return 'untitled'
  return WINDOWS_RESERVED_NAME_RE.test(cleaned) ? `_${cleaned}` : cleaned
}

export default {
  decodeName,
  formatPlayTime,
  sizeFormate,
  dateFormat,
  dateFormat2,
  formatPlayCount,
  toMD5,
  filterFileName,
}
