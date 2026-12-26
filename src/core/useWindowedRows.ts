import { computed, onActivated, ref, watch } from 'vue'

export function useWindowedRows<Item>(getItems: () => Item[], stride: number) {
  const rowsRef = ref<HTMLElement | null>(null)
  const buffered = 8
  const first = ref(0)
  const count = ref(32)
  const windowed = computed(() => getItems().length > 60)
  let scroller: HTMLElement | null = null
  let offset = 0

  function updateRange() {
    if (!scroller) return
    first.value = Math.max(0, Math.floor((scroller.scrollTop - offset) / stride) - buffered)
  }

  function measure() {
    const rows = rowsRef.value
    if (!rows?.isConnected || !scroller?.clientHeight) return
    offset = rows.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop
    count.value = Math.ceil(scroller.clientHeight / stride) + buffered * 2 + 1
    updateRange()
  }

  watch([rowsRef, windowed], ([rows, active], _, cleanup) => {
    if (!rows || !active) return
    const container = rows.parentElement?.closest<HTMLElement>('.overflow-y-auto')
    if (!container) return
    scroller = container
    const observer = new ResizeObserver(measure)
    observer.observe(container)
    if (container.firstElementChild) observer.observe(container.firstElementChild)
    container.addEventListener('scroll', updateRange, { passive: true })
    measure()
    cleanup(() => {
      observer.disconnect()
      container.removeEventListener('scroll', updateRange)
      scroller = null
    })
  }, { flush: 'post' })
  onActivated(measure)

  const start = computed(() => windowed.value ? Math.min(first.value, Math.max(0, getItems().length - count.value)) : 0)
  const end = computed(() => windowed.value ? Math.min(start.value + count.value, getItems().length) : getItems().length)
  const visibleRows = computed(() => getItems().slice(start.value, end.value).map((item, index) => ({ item, index: start.value + index })))
  const spacing = computed(() => windowed.value ? {
    paddingTop: `${start.value * stride}px`,
    paddingBottom: `${(getItems().length - end.value) * stride}px`,
    overflowAnchor: 'none' as const,
  } : undefined)

  function centerRow(index: number) {
    if (!scroller || index < 0 || index >= getItems().length) return false
    measure()
    scroller.scrollTop = offset + (index + 0.5) * stride - scroller.clientHeight / 2
    updateRange()
    return true
  }

  return { rowsRef, visibleRows, spacing, centerRow }
}
