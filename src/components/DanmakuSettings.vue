<script setup lang="ts">
import { computed } from 'vue'
import { appStore, updateSetting } from '@/core/store'
import { DEFAULT_DANMAKU, extractDanmakuConfig } from '@/core/danmaku'
const config = computed(() => extractDanmakuConfig(appStore.settings))
const fields = [
  { key: 'fontSize' as const, setting: 'playDetail.danmakuFontSize', label: '字号', min: 16, max: 40, step: 2, unit: 'px' },
  { key: 'density' as const, setting: 'playDetail.danmakuDensity', label: '密度', min: 1, max: 10, step: 1, unit: '' },
  { key: 'speed' as const, setting: 'playDetail.danmakuSpeed', label: '速度', min: 40, max: 220, step: 10, unit: 'px/s' },
]
function change(setting: string, event: Event) { void updateSetting({ [setting]: Number((event.target as HTMLInputElement).value) }) }
function reset() { void updateSetting({ 'playDetail.danmakuColor': DEFAULT_DANMAKU.color, 'playDetail.danmakuFontSize': DEFAULT_DANMAKU.fontSize, 'playDetail.danmakuDensity': DEFAULT_DANMAKU.density, 'playDetail.danmakuSpeed': DEFAULT_DANMAKU.speed }) }
</script>
<template>
  <div class="px-3 py-2 space-y-4">
    <div class="flex items-center justify-between gap-3 text-[13px]"><span>颜色</span><div class="flex items-center gap-1.5"><button v-for="color in ['#ffffff', '#facc15', '#fb7185', '#38bdf8']" :key="color" type="button" class="w-5 h-5 rounded-full border border-white/25" :style="{ background: color }" :aria-label="'气泡颜色 ' + color" :aria-pressed="config.color === color" :class="config.color === color ? 'ring-2 ring-white ring-offset-2 ring-offset-[#18181d]' : ''" @click="updateSetting({ 'playDetail.danmakuColor': color })" /><input type="color" aria-label="自定义气泡颜色" class="w-7 h-6 bg-transparent cursor-pointer" :value="config.color" @change="updateSetting({ 'playDetail.danmakuColor': ($event.target as HTMLInputElement).value })" /></div></div>
    <label v-for="field in fields" :key="field.key" class="block"><span class="flex items-center justify-between text-[13px]"><span>{{ field.label }}</span><span class="text-[11px] text-white/50 tnum">{{ config[field.key] }}{{ field.unit }}</span></span><input type="range" class="w-full mt-2 accent-white cursor-pointer" :aria-label="'气泡' + field.label" :min="field.min" :max="field.max" :step="field.step" :value="config[field.key]" @change="change(field.setting, $event)" /></label>
    <button type="button" class="h-8 w-full rounded-lg text-[12px] text-white/70 hover:bg-white/10" @click="reset">恢复默认</button>
  </div>
</template>
