<script setup lang="ts">
withDefaults(defineProps<{ discovering?: boolean; orbiting?: boolean; launch?: number }>(), { discovering: false, orbiting: false, launch: 0 })
</script>

<template>
  <span :key="launch" class="exploration-planet relative inline-flex items-center justify-center shrink-0" :class="{ 'planet-launch': launch > 0, 'planet-discovering': discovering }" aria-hidden="true">
    <svg viewBox="0 0 24 24" class="planet-body w-full h-full overflow-visible" fill="none">
      <ellipse cx="12" cy="12" rx="10" ry="3.4" transform="rotate(-28 12 12)" stroke="currentColor" stroke-width="1.4" opacity="0.65" />
      <circle cx="12" cy="12" r="5.2" fill="currentColor" />
      <path d="M7.8 10.3c1.5-1.2 3.3-1.5 4.7-1.3" stroke="white" stroke-width="1.2" stroke-linecap="round" opacity="0.5" />
      <path d="M3.2 16.1c2.3 2.3 17-4.3 17.6-8.2" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" />
    </svg>
    <template v-if="discovering">
      <span class="planet-orbit-path absolute inset-[-3px] rounded-full" />
      <span class="planet-orbit absolute inset-[-3px] rounded-full" :class="{ 'is-orbiting': orbiting }">
        <span class="planet-orbit-trail absolute inset-0 rounded-full" />
        <svg viewBox="0 0 10 10" class="planet-satellite absolute left-1/2 top-0 w-[6px] h-[6px] -translate-x-1/2 -translate-y-1/2" fill="currentColor"><path d="M5 0 6.6 3.4 10 5 6.6 6.6 5 10 3.4 6.6 0 5 3.4 3.4Z" /></svg>
      </span>
    </template>
  </span>
</template>

<style scoped>
.planet-launch { animation: planet-launch 650ms cubic-bezier(.2,.8,.2,1); }
.planet-body { transition: filter 200ms ease; }
.planet-discovering .planet-body { filter: drop-shadow(0 0 2px currentColor); }
.planet-orbit-path { border: 1px solid currentColor; opacity: .24; }
.planet-orbit { transform: rotate(35deg); }
.planet-orbit.is-orbiting { animation: planet-orbit 3.5s linear infinite; }
.planet-satellite { color: #38bdf8; filter: drop-shadow(0 0 2px #38bdf8); }
.planet-orbit-trail { border-top: 1.5px solid #38bdf8; border-right: 1.5px solid transparent; transform: rotate(-45deg); opacity: .6; }
@keyframes planet-launch {
  0% { transform: scale(.7) rotate(-25deg); opacity: .5; }
  45% { transform: scale(1.18) rotate(12deg); opacity: 1; }
  100% { transform: scale(1) rotate(0); }
}
@keyframes planet-orbit { from { transform: rotate(35deg); } to { transform: rotate(395deg); } }
@media (prefers-reduced-motion: reduce) {
  .planet-launch, .planet-orbit.is-orbiting { animation: none; }
}
:global(html.reduce-effects) .planet-launch,
:global(html.reduce-effects) .planet-orbit { animation: none; }
</style>
