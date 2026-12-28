<script setup lang="ts">
import DesktopLyricButton from './DesktopLyricButton.vue'
defineProps<{ accent: string }>()
</script>
<template>
  <DesktopLyricButton overlay :accent="accent" />
</template>
