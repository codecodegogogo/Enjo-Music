export function lookup(
  _hostname: string,
  optionsOrCb: unknown,
  maybeCb?: (err: Error | null, address?: string, family?: number) => void,
) {
  const cb = typeof optionsOrCb === 'function' ? optionsOrCb : maybeCb
  if (typeof cb === 'function') {
    cb(new Error('DNS lookup is handled natively by Rust reqwest'))
  }
}

export default {
  lookup,
}
