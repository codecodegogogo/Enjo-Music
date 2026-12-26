// GlassSurface — Vue 3 port of bilalgursen/liquid-glass `glass-surface.tsx` (MIT).
// Exact material constants preserved verbatim.
//
// `frosted` is the regular material of moerat's Liquid Glass (https://github.com/unzoid/liquid-glass,
// `core/material.ts` and its shaders at 918891d):
//   MIT License
//   Copyright (c) 2026 Glass HQ
//   Copyright (c) 2026 unzoid
//   Copyright (c) 2026 ktiays (UiUi)
//   Copyright (c) 2025-2026 ktiays (IPR)
//   Copyright (c) 2024-Present ktiays (Respring)

import { inject, provide, type InjectionKey } from 'vue'
import { clamp, lerp, type GlassFace, type GlassLens, type Rgb } from './engine'

export type GlassSurface = 'liquid' | 'frosted' | 'hybrid'

/** How `frosted` and `clear` glass is made, beyond its surface. */
export type GlassLook = {
  /** Frosted glass, from 0 (sharper) to 1 (frostier, flatter). 0.5 is the material as it is. */
  amount?: number
  /** Coloured glass: any CSS colour. Its opacity is how strongly it colours. */
  color?: string
  /** It answers what is behind it (glass-adapt.ts), so what sits on it stays readable. */
  adaptive?: boolean
}

/** What a component that takes a `surface` is made of when nobody says. A bare GlassLayer is `liquid` then. */
export const DEFAULT_SURFACE: GlassSurface = 'hybrid'

const SurfaceKey: InjectionKey<GlassSurface | null> = Symbol('liquid-glass-surface')

/** Provide a default surface for all descendant glass components. */
export function provideGlassSurface(surface: GlassSurface) {
  provide(SurfaceKey, surface)
}

/** Read the nearest provided surface synchronously inside setup(), or null if none. */
export function injectGlassSurface(): GlassSurface | null {
  return inject(SurfaceKey, null)
}

/** A component's surface: its own `surface`, the nearest provider's, or `otherwise`. */
export function useGlassSurface(
  own?: GlassSurface,
  otherwise: GlassSurface = 'liquid',
): GlassSurface {
  const around = injectGlassSurface()
  return own ?? around ?? otherwise
}

/** Lengths in CSS px, the rest shares. `lift`, `gain` and `curve` are the face's tone. */
export const FROSTED = {
  frost: 10,
  light: {
    gamma: 1.4,
    lift: 128 / 255,
    gain: 0.55,
    curve: 0.06,
    saturation: 1.2,
    shine: 0.198,
    sheen: 0.099,
    hairline: 0.38,
    hairlineCap: 0.3,
  },
  dark: {
    gamma: 0.8,
    lift: 30 / 255,
    gain: 0.83,
    curve: 0.405,
    saturation: 1.3,
    shine: 0.275,
    sheen: 0.0825,
    hairline: 0.46,
    hairlineCap: 0,
  },
  /** The drop shadow: how far down, its deviation and its strength, under a control, a panel and glass that floats. */
  shadow: {
    control: { y: 7, sigma: 2.2, alpha: 0.012 },
    panel: { y: 8, sigma: 12, alpha: 0.06 },
    floating: { y: 8, sigma: 24, alpha: 0.12 },
    floatingDark: { y: 8, sigma: 24, alpha: 0.18 },
  },
}

/** `clear`, where it is not `frosted`: how wide its bend is (a share of the shorter side), how far it pulls at most, how far the colours part, and its light. */
export const CLEAR = {
  bezel: 0.36,
  pull: 1.3,
  split: 0.22,
  light: { shine: 0.165, sheen: 0.099, hairline: 0.34, hairlineCap: 0.3 },
  dark: { shine: 0.22, sheen: 0.0825, hairline: 0.34, hairlineCap: 0 },
}

/** The labels a strong colour calls for, whatever is behind it. */
export function labelsOn(color: Rgb, alpha: number): 'light' | 'dark' | null {
  if (alpha < 0.45) return null
  const luma = 0.2126 * color[0] + 0.7152 * color[1] + 0.0722 * color[2]
  return luma < 0.52 ? 'light' : luma > 0.78 ? 'dark' : null
}

/** The frame of a frosted Card, for glass with a look of its own. */
export function frameOf(dark: boolean, body = 1): NonNullable<GlassLens['frame']> {
  const { shine, sheen, hairline, hairlineCap } = dark ? FROSTED.dark : FROSTED.light
  return { shine, sheen, hairline, hairlineCap, body }
}

/** `hybrid`, over `frosted`: how much its light follows the pointer, and how much brighter that light is. */
export const HYBRID = { follow: 1, shine: 1.5, dark: { gain: 0.62, curve: 0.34 } }

/** The face of glass this large. */
export function faceOf(
  surface: Exclude<GlassSurface, 'liquid'> | 'clear',
  width: number,
  height: number,
  dark: boolean,
  floating = false,
  amount = 0.5,
): GlassFace {
  const tone = dark ? FROSTED.dark : FROSTED.light
  const shorter = Math.max(1, Math.min(width, height))
  const panel = clamp((shorter - 64) / 96)
  const { control, panel: wide, floating: high, floatingDark } = FROSTED.shadow
  const hybrid = surface === 'hybrid'
  const bare = surface === 'clear'
  const more = surface === 'frosted' ? clamp(amount) - 0.5 : 0
  const range = 1 - (dark ? 0.3 : 0.5) * more
  const made = !more
    ? tone
    : {
        ...tone,
        lift: dark ? tone.lift : clamp(tone.lift * (1 + 0.5 * more)),
        gain: tone.gain * range,
        curve: tone.curve * range,
        saturation: tone.saturation * (1 - 0.4 * more),
      }
  return {
    ...made,
    ...(more ? { frost: FROSTED.frost * (1 + 0.8 * more) } : undefined),
    ...(bare ? { frost: 0, lift: 0, gain: 1, curve: 0, saturation: 1, split: CLEAR.split } : undefined),
    ...(hybrid && dark ? HYBRID.dark : undefined),
    shine: tone.shine * (hybrid ? HYBRID.shine : 1),
    ...(bare ? (dark ? CLEAR.dark : CLEAR.light) : undefined),
    dark,
    follow: hybrid && !dark ? HYBRID.follow : undefined,
    ...(hybrid && dark ? { kitLight: 0.6, hairline: 0 } : undefined),
    bezel: Math.min(20, shorter * (bare ? CLEAR.bezel : 0.25)),
    pull: Math.min(bare ? CLEAR.pull : 1, 120 / shorter),
    shadow: floating
      ? dark
        ? floatingDark
        : high
      : {
          y: lerp(control.y, wide.y, panel),
          sigma: lerp(control.sigma, wide.sigma, panel),
          alpha: lerp(control.alpha, wide.alpha, panel),
        },
  }
}
