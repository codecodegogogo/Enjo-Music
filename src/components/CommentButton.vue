<script setup lang="ts">
import { computed } from 'vue'
import { MessageCircle } from 'lucide-vue-next'
import { playerState } from '@/core/player'
import { comments } from '@/core/comments'
const selected = computed(() => comments.state.open && comments.state.music?.id === playerState.currentMusic?.id && comments.state.music?.source === playerState.currentMusic?.source)
</script>
<template>
  <button type="button" class="ms-player-tool ms-icon-btn shrink-0" data-comment-toggle="true"
    title="歌曲评论" aria-label="歌曲评论" :aria-expanded="selected" :data-active="selected"
    :disabled="!playerState.currentMusic" @click.stop="playerState.currentMusic && comments.toggle(playerState.currentMusic)">
    <MessageCircle class="w-[18px] h-[18px]" :stroke-width="1.65" />
  </button>
</template>
