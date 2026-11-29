import { useState, useEffect, useCallback, useRef } from 'react'

const MIN_WIDTH = 250
const MAX_WIDTH = 500
const DEFAULT_WIDTH = 288
const STORAGE_KEY = 'axon.sidebarWidth'

function clamp(n) {
  return Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, n))
}

function readStored() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (raw == null) return DEFAULT_WIDTH
    const n = parseInt(raw, 10)
    if (!Number.isFinite(n)) return DEFAULT_WIDTH
    return clamp(n)
  } catch {
    return DEFAULT_WIDTH
  }
}

// Drives the resizable left chat-list panel.
//
// Returns { sidebarRef, initialWidth, isResizing, startResize, MIN, MAX }.
// - sidebarRef: attach to the sidebar element. The hook writes --sidebar-w
//   directly to this element's inline style during drag.
// - initialWidth: stable value (read once from localStorage). Use it as the
//   --sidebar-w default in the element's React-managed inline style so the
//   first paint matches the persisted width.
// - isResizing: true while a drag is in flight (consumers can use it to
//   toggle a visual active class on the splitter).
// - startResize: attach to the splitter's onMouseDown.
//
// Why imperative DOM writes instead of setState during drag:
// the chat list rows are <motion.div layout> (framer-motion). Layout
// animations fire on every parent re-render that changes child geometry.
// Driving width through React state means 60 re-renders per second of a
// large component subtree, with framer-motion running spring animations on
// every row each frame — which is what produced the "тянется ужасно"
// visual. Imperative writes bypass React entirely during the drag: zero
// re-renders, zero layout snapshots taken by motion components, zero
// queued spring animations. The browser just repaints the new width.
//
// State only changes twice per drag (isResizing flips on mousedown, off on
// mouseup), and the inline-style value of --sidebar-w never changes across
// renders (initialWidth is captured once), so React's diff pass never
// overwrites the imperative DOM value.
//
// Persistence happens once on mouseup so unrelated state changes during a
// drag (e.g. an arriving socket message re-rendering Chats) cannot race
// with the localStorage write.
export function useResizableSidebar() {
  const [initialWidth] = useState(readStored)
  const sidebarRef = useRef(null)
  const [isResizing, setIsResizing] = useState(false)
  const widthRef = useRef(initialWidth)
  const dragRef = useRef({ startX: 0, startW: 0 })

  const startResize = useCallback((e) => {
    e.preventDefault()
    dragRef.current = { startX: e.clientX, startW: widthRef.current }
    setIsResizing(true)
  }, [])

  useEffect(() => {
    if (!isResizing) return

    const onMove = (e) => {
      const dx = e.clientX - dragRef.current.startX
      const next = clamp(dragRef.current.startW + dx)
      widthRef.current = next
      const el = sidebarRef.current
      if (el) el.style.setProperty('--sidebar-w', `${next}px`)
    }
    const onUp = () => {
      try { localStorage.setItem(STORAGE_KEY, String(widthRef.current)) } catch { /* quota / private mode */ }
      setIsResizing(false)
    }

    window.addEventListener('mousemove', onMove)
    window.addEventListener('mouseup', onUp)

    const prevCursor = document.body.style.cursor
    const prevSelect = document.body.style.userSelect
    document.body.style.cursor = 'col-resize'
    document.body.style.userSelect = 'none'

    return () => {
      window.removeEventListener('mousemove', onMove)
      window.removeEventListener('mouseup', onUp)
      document.body.style.cursor = prevCursor
      document.body.style.userSelect = prevSelect
    }
  }, [isResizing])

  return { sidebarRef, initialWidth, isResizing, startResize, MIN: MIN_WIDTH, MAX: MAX_WIDTH }
}
