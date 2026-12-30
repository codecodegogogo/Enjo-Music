<script setup lang="ts">
import { ref, shallowRef } from 'vue'
import TrackContextMenu from '@/components/TrackContextMenu.vue'
import { playerState } from '@/core/player'
import type { MusicInfo } from '@/types/lx'

const visible = ref(false)
const x = ref(0), y = ref(0)
const track = shallowRef<MusicInfo | null>(null)
const tracks = shallowRef<MusicInfo[]>([])
const listId = ref('')
function open(event: MouseEvent) {
  if (!playerState.currentMusic) return
  event.preventDefault()
  event.stopPropagation()
  track.value = playerState.currentMusic
  tracks.value = [...playerState.queue]
  listId.value = playerState.queueListId
  x.value = event.clientX
  y.value = event.clientY
  visible.value = true
}
defineExpose({ open })
</script>

<template>
  <TrackContextMenu :visible="visible" :x="x" :y="y" :track="track" :tracks="tracks"
    :source-list-id="listId" @close="visible = false" />
</template>
