import { computed, onActivated, onDeactivated, onMounted, onUnmounted, ref, watch } from 'vue'
import { appStore, type NavTab } from './store'
import { mainInterfaceSuspended } from './mainWindow'

export function createPageRequestGate(isActive: () => boolean) {
  let generation = 0
  return {
    invalidate() { generation++ },
    ticket() {
      const request = generation
      return () => isActive() && request === generation
    },
  }
}
export function usePageRequests(tab: NavTab) {
  const mounted = ref(true)
  const visible = ref(!document.hidden)
  const active = computed(() => mounted.value && visible.value && appStore.activeTab === tab && !appStore.showPlayDetail && !mainInterfaceSuspended.value)
  const gate = createPageRequestGate(() => active.value)
  watch(active, value => { if (!value) gate.invalidate() }, { flush: 'sync' })
  onActivated(() => { mounted.value = true })
  onDeactivated(() => { mounted.value = false })
  const visibilityChanged = () => { visible.value = !document.hidden }
  onMounted(() => document.addEventListener('visibilitychange', visibilityChanged))
  onUnmounted(() => { mounted.value = false; gate.invalidate(); document.removeEventListener('visibilitychange', visibilityChanged) })
  return { active, ticket: gate.ticket }
}
