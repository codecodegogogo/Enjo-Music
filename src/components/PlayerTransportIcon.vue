<script setup lang="ts">
defineProps<{ action: 'previous' | 'next' | 'play' | 'pause' }>()
</script>
<template>
  <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
    <path v-if="action === 'previous'" d="M11.6 6.85a1.1 1.1 0 0 0-1.69-.92L2.88 11.08a1.1 1.1 0 0 0 0 1.84l7.03 5.15a1.1 1.1 0 0 0 1.69-.92V6.85Zm9.5 0a1.1 1.1 0 0 0-1.69-.92l-7.03 5.15a1.1 1.1 0 0 0 0 1.84l7.03 5.15a1.1 1.1 0 0 0 1.69-.92V6.85Z" />
    <path v-else-if="action === 'next'" d="M12.4 6.85a1.1 1.1 0 0 1 1.69-.92l7.03 5.15a1.1 1.1 0 0 1 0 1.84l-7.03 5.15a1.1 1.1 0 0 1-1.69-.92V6.85Zm-9.5 0a1.1 1.1 0 0 1 1.69-.92l7.03 5.15a1.1 1.1 0 0 1 0 1.84l-7.03 5.15a1.1 1.1 0 0 1-1.69-.92V6.85Z" />
    <template v-else-if="action === 'pause'"><rect x="6" y="4.2" width="4.4" height="15.6" rx="1.6" /><rect x="13.6" y="4.2" width="4.4" height="15.6" rx="1.6" /></template>
    <path v-else d="M7.4 4.7a1.4 1.4 0 0 0-2.1 1.21v12.18a1.4 1.4 0 0 0 2.1 1.21l10.82-6.09a1.4 1.4 0 0 0 0-2.42L7.4 4.7Z" />
  </svg>
</template>
