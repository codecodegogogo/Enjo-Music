import type { MusicInfo } from '@/types/lx'

export function getMusicVisualProfile(music: MusicInfo | null | undefined) {
  const hint = [music?.meta?.genre, music?.meta?.style, music?.meta?._enjoExplorationTag].filter(value => typeof value === 'string').join(' ')
  const kind = /摇滚|金属|朋克|电子|舞曲|说唱|hip.?hop|rock|metal|edm/i.test(hint) ? 'energetic'
    : /古典|轻音乐|舒缓|睡眠|治愈|抒情|民谣|ambient|classical|chill/i.test(hint) ? 'gentle' : 'adaptive'
  return { kind, base: kind === 'energetic' ? .42 : kind === 'gentle' ? .12 : .24, period: kind === 'energetic' ? 22 : kind === 'gentle' ? 48 : 32 }
}

// Decorative motion when an online stream cannot expose Web Audio samples.
export function fillAmbientSpectrum(time: number, profile: ReturnType<typeof getMusicVisualProfile>, output: Uint8Array) {
  const period = profile.kind === 'energetic' ? .48 : profile.kind === 'gentle' ? 1.2 : .75
  const phase = ((time % period) + period) % period / period
  const beat = Math.exp(-phase * 8)
  const gain = profile.kind === 'energetic' ? .8 : profile.kind === 'gentle' ? .3 : .55
  for (let index = 0; index < output.length; index++) {
    const low = beat * Math.exp(-index / 10)
    const wave = .13 + .22 * Math.sin(time * 1.3 + index * .28) ** 2 + .14 * Math.cos(time * 2.1 - index * .4) ** 2
    const envelope = Math.exp(-index / (output.length * .8))
    output[index] = Math.round(Math.min(1, gain * (low + wave) * envelope + profile.base * .08) * 255)
  }
  return output
}

export function createMusicDynamics(profile: ReturnType<typeof getMusicVisualProfile>) {
  let energy = 0, previousBass = 0, previousEnergy = 0, pulse = 0, drive = profile.base
  const clamp = (value: number) => Math.min(1, Math.max(0, value))
  return {
    update(data: Uint8Array | null, deltaMs = 16) {
      const dt = Math.min(100, Math.max(1, deltaMs))
      let total = 0, bass = 0
      const count = data?.length ? Math.max(1, Math.floor(data.length * .55)) : 0
      const bassCount = data?.length ? Math.max(1, Math.floor(data.length * .018)) : 0
      for (let index = 0; index < count; index++) total += data![index] / 255
      for (let index = 0; index < bassCount; index++) bass += data![index] / 255
      total = count ? total / count : 0
      bass = bassCount ? bass / bassCount : 0
      const onset = Math.max(0, bass - previousBass - .012, (total - previousEnergy) * 1.5 - .012)
      previousBass += (bass - previousBass) * (1 - Math.exp(-dt / 180))
      previousEnergy += (total - previousEnergy) * (1 - Math.exp(-dt / 140))
      pulse = Math.max(pulse * Math.exp(-dt / 230), clamp(onset * 4.5))
      energy += (total - energy) * (1 - Math.exp(-dt / (total > energy ? 65 : 260)))
      const target = clamp(profile.base + energy * .65 + pulse * .28)
      drive += (target - drive) * (1 - Math.exp(-dt / (target > drive ? 250 : 1200)))
      return { energy: clamp(energy), pulse: clamp(pulse), drive: clamp(drive) }
    },
  }
}
