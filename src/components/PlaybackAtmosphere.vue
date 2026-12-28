<script setup lang="ts">
import { computed } from 'vue'
const props = defineProps<{ mode: 'lyrics' | 'queue' | 'stage'; playing: boolean; accent: string; secondary: string }>()
const stars = Array.from({ length: 28 }, (_, index) => ({ x: (index * 137 + 43) % 1000, y: (index * 83 + 71) % 650, r: index % 5 === 0 ? 1.8 : .9 }))
const colors = computed(() => ({ '--atmosphere-accent': props.accent, '--atmosphere-secondary': props.secondary }))
</script>
<template>
  <div class="playback-atmosphere absolute inset-0 overflow-hidden pointer-events-none" :class="['atmosphere--' + mode, { 'is-paused': !playing }]" :style="colors" aria-hidden="true">
    <div class="atmosphere-wash atmosphere-wash--left" /><div class="atmosphere-wash atmosphere-wash--right" />
    <template v-if="mode !== 'stage'"><div class="atmosphere-arc atmosphere-arc--outer" /><div class="atmosphere-arc atmosphere-arc--inner" /></template>
    <svg v-if="mode === 'stage'" class="atmosphere-stars absolute inset-0 w-full h-full" viewBox="0 0 1000 650" preserveAspectRatio="xMidYMid slice"><circle v-for="(star, index) in stars" :key="index" :cx="star.x" :cy="star.y" :r="star.r" fill="white" :opacity="index % 3 === 0 ? .65 : .25" /></svg>
    <template v-if="mode === 'stage'">
      <div class="stage-aura" /><div class="stage-resonance"><i /><i /><i /></div>
      <div class="stage-halo" /><div class="stage-floor" />
      <div class="stage-equalizer"><span v-for="index in 24" :key="index" :style="{ '--band-level': 'var(--music-band-' + (index - 1) + ', 0)', '--beam-color': index < 13 ? 'var(--atmosphere-accent)' : 'var(--atmosphere-secondary)' }" /></div>
      <div class="stage-wave stage-wave--front" /><div class="stage-wave stage-wave--back" />
    </template>
    <div v-else-if="mode === 'queue'" class="queue-texture" />
    <div class="atmosphere-reading-shade" />
  </div>
</template>
<style scoped>
.playback-atmosphere { contain: paint; }
.atmosphere--lyrics, .atmosphere--queue { --split-effect-lift: clamp(32px, 8vh, 72px); }
.atmosphere-wash { position: absolute; width: 64%; height: 100%; top: 0; border-radius: 50%; opacity: .3; animation: atmosphere-drift 22s ease-in-out infinite alternate; }
.atmosphere-wash--left { left: -28%; background: radial-gradient(ellipse, rgba(var(--atmosphere-accent),.36), transparent 66%); }
.atmosphere-wash--right { right: -28%; top: 12%; background: radial-gradient(ellipse, rgba(var(--atmosphere-secondary),.32), transparent 68%); animation-delay: -10s; }
.atmosphere-arc { position: absolute; width: 105%; height: 88%; left: -33%; bottom: calc(-62% + var(--split-effect-lift, 0px)); border: 1px solid rgba(var(--atmosphere-accent),.12); border-radius: 50%; transform: rotate(-16deg); box-shadow: 0 -14px 48px rgba(var(--atmosphere-accent),.035); }
.atmosphere-arc--inner { width: 86%; height: 78%; left: -24%; bottom: calc(-56% + var(--split-effect-lift, 0px)); opacity: .45; }
.atmosphere--lyrics .atmosphere-wash--left { left: -20%; opacity: .72; }
.atmosphere--lyrics .atmosphere-wash--right { opacity: .3; }
.atmosphere--queue .atmosphere-wash { opacity: .4; }
.atmosphere--lyrics .atmosphere-arc, .atmosphere--queue .atmosphere-arc { border-color: rgba(var(--atmosphere-accent),.22); }
.atmosphere--queue .queue-texture { opacity: 1; background-size: 60px 60px; background-image: linear-gradient(rgba(var(--atmosphere-accent),.07) 1px, transparent 1px), linear-gradient(90deg, rgba(var(--atmosphere-accent),.07) 1px, transparent 1px); }
.queue-texture { position: absolute; left: -20%; right: -20%; bottom: calc(-34% + var(--split-effect-lift, 0px)); height: 62%; transform: perspective(450px) rotateX(55deg) rotateZ(-12deg); background-image: linear-gradient(rgba(var(--atmosphere-accent),.04) 1px, transparent 1px), linear-gradient(90deg, rgba(var(--atmosphere-accent),.04) 1px, transparent 1px); background-size: 72px 72px; mask-image: linear-gradient(transparent, black); }
.atmosphere-reading-shade { position: absolute; inset: 0; background: radial-gradient(ellipse at 62% 43%, rgba(0,0,0,.18), transparent 65%); }
.atmosphere--queue .atmosphere-reading-shade { background: linear-gradient(90deg, transparent 25%, rgba(0,0,0,.2)); }
.atmosphere--stage { z-index: 1; }
.atmosphere--stage .atmosphere-wash { opacity: calc(.42 + var(--music-drive, .24) * .58); }
.atmosphere--stage .atmosphere-wash--left { background: radial-gradient(ellipse, rgba(var(--atmosphere-accent),.65), rgba(168,85,247,.2) 40%, transparent 68%); }
.atmosphere--stage .atmosphere-wash--right { background: radial-gradient(ellipse, rgba(var(--atmosphere-secondary),.6), rgba(56,189,248,.25) 40%, transparent 68%); }
.atmosphere-stars { opacity: .75; animation: atmosphere-stars 9s ease-in-out infinite alternate; }
.stage-aura { position: absolute; width: min(82%, 920px); height: 72%; left: 9%; top: 8%; border-radius: 50%; background: radial-gradient(ellipse at 34% 44%, rgba(var(--atmosphere-accent),.4), transparent 52%), radial-gradient(ellipse at 70% 60%, rgba(var(--atmosphere-secondary),.32), transparent 50%); opacity: calc(.45 + var(--music-energy, 0) * .55); transform: scale(calc(.96 + var(--music-energy, 0) * .15 + var(--music-pulse, 0) * .05)); transition: transform 180ms linear, opacity 150ms linear; will-change: transform, opacity; }
.stage-resonance { position: absolute; width: min(66%, 620px); aspect-ratio: 1; left: 50%; top: 43%; transform: translate(-50%, -50%) scale(calc(1 + var(--music-energy, 0) * .09)); opacity: calc(.3 + var(--music-drive, .24) * .35 + var(--music-pulse, 0) * .12); transition: transform 180ms linear, opacity 150ms linear; will-change: transform, opacity; }
.stage-resonance i { position: absolute; inset: 0; border-radius: 50%; border: 1.5px solid rgba(var(--atmosphere-accent),.45); box-shadow: 0 0 24px rgba(var(--atmosphere-accent),.18), inset 0 0 22px rgba(var(--atmosphere-accent),.08); animation: resonance-breathe 5s ease-in-out infinite alternate; will-change: transform, opacity; }
.stage-resonance i:nth-child(2) { inset: 9%; border-color: rgba(var(--atmosphere-secondary),.35); animation-direction: reverse; animation-delay: -2s; }
.stage-resonance i:nth-child(3) { inset: 18%; border-color: rgba(255,255,255,.18); animation-delay: -4s; }
.stage-halo { position: absolute; width: 100%; height: 74%; left: 0; top: 12%; background: radial-gradient(ellipse at 35% 65%, rgba(var(--atmosphere-accent),.2), transparent 60%), radial-gradient(ellipse at 70% 70%, rgba(56,189,248,.16), transparent 55%); }
.stage-floor { position: absolute; width: 90%; height: 32%; bottom: -10%; left: 5%; border-radius: 50%; background: radial-gradient(ellipse, rgba(var(--atmosphere-accent),.2), transparent 65%); opacity: calc(.3 + var(--music-energy, 0) * .45); }
.atmosphere--stage .atmosphere-reading-shade { background: radial-gradient(ellipse at 50% 43%, rgba(0,0,0,.35), transparent 68%); }
.is-paused * { animation-play-state: paused; }
@keyframes atmosphere-drift { from { transform: translate3d(-2%, -2%, 0) scale(.98); } to { transform: translate3d(5%, 5%, 0) scale(1.06); } }
@keyframes atmosphere-stars { from { opacity: .55; } to { opacity: .85; } }
.stage-halo { opacity: calc(.35 + var(--music-drive, .24) * .45 + var(--music-pulse, 0) * .2); transform: scale(calc(1 + var(--music-energy, 0) * .08 + var(--music-pulse, 0) * .05)); }
.stage-equalizer { position: absolute; inset: auto 12% 9%; height: 36%; display: flex; justify-content: center; gap: 1.3%; align-items: end; opacity: .55; mask-image: linear-gradient(transparent, black 55%); }
.stage-equalizer span { width: 2.2%; height: 100%; background: linear-gradient(transparent, rgba(var(--beam-color),.28) 48%, rgba(var(--beam-color),.75)); transform-origin: 50% 100%; transform: scaleY(calc(.06 + var(--band-level) * .94)); opacity: calc(.25 + var(--band-level) * .75); border-radius: 12px 12px 0 0; transition: transform 80ms linear, opacity 100ms linear; will-change: transform; }
.stage-wave { position: absolute; left: -12%; right: -12%; bottom: -2%; height: 34%; border-radius: 50%; border-top: 2px solid rgba(var(--atmosphere-accent),.35); box-shadow: 0 -8px 32px rgba(var(--atmosphere-accent),.1); background: radial-gradient(ellipse at 50% 0, rgba(var(--atmosphere-accent),.12), transparent 65%); transform-origin: center bottom; transform: translateY(calc(var(--music-pulse, 0) * -20px)) scaleY(calc(.75 + var(--music-energy, 0) * .6)); opacity: calc(.35 + var(--music-pulse, 0) * .45); }
.stage-wave--back { bottom: 4%; border-color: rgba(var(--atmosphere-secondary),.28); transform: scaleX(-1) translateY(calc(var(--music-energy, 0) * -24px)); background: radial-gradient(ellipse at 50% 0, rgba(var(--atmosphere-secondary),.1), transparent 65%); }
@media (prefers-reduced-motion: reduce) { .stage-wave, .stage-equalizer { display: none; } }
:global(html.reduce-effects) .stage-wave, :global(html.reduce-effects) .stage-equalizer { display: none; }
@media (prefers-reduced-motion: reduce) { .playback-atmosphere * { animation: none; } .stage-halo { transform: none; } }
@keyframes resonance-breathe { from { transform: scale(.98); opacity: .65; } to { transform: scale(1.025); opacity: 1; } }
@media (prefers-reduced-motion: reduce) { .stage-resonance { display: none; } .stage-aura { filter: none; transform: none; opacity: .25; } }
:global(html.reduce-effects) .stage-resonance { display: none; }
:global(html.reduce-effects) .stage-aura { filter: none; transform: none; opacity: .25; }
:global(html.reduce-effects) .playback-atmosphere * { animation: none; }
:global(html.reduce-effects) .stage-halo { transform: none; }
</style>
