import { createApp } from 'vue'
import '../styles/main.css'
import TrayMenuApp from './TrayMenuApp.vue'

window.addEventListener('contextmenu', (e) => {
  e.preventDefault()
})

createApp(TrayMenuApp).mount('#tray-menu-app')
