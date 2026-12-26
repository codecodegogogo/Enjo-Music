import '../styles/main.css'
import { createApp } from 'vue'
import LyricApp from './LyricApp.vue'

window.addEventListener('contextmenu', (e) => {
  e.preventDefault()
})

createApp(LyricApp).mount('#lyric-app')
