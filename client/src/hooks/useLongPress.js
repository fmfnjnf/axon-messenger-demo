import { useRef, useCallback } from 'react'

const LONG_PRESS_MS = 500
// If finger moves more than this many px, cancel (allow scroll)
const MOVE_THRESHOLD = 10

/**
 * Returns touch event handlers that fire `callback` only after the finger
 * has been held still for LONG_PRESS_MS milliseconds.
 *
 * A short tap, or any touch that moves more than MOVE_THRESHOLD px, cancels
 * the timer — so normal scrolling and brief taps are unaffected.
 *
 * The callback receives (clientX, clientY, targetEl) so the consumer can
 * read the pressed element's bounding rect at fire time. We capture the
 * element at touchstart because `e.currentTarget` is null inside the
 * deferred setTimeout — the synthetic event has been recycled by then.
 *
 * @param {(x: number, y: number, targetEl: Element|null) => void} callback
 */
export function useLongPress(callback) {
  const timerRef   = useRef(null)
  const startPos   = useRef(null)
  const targetEl   = useRef(null)
  const fired      = useRef(false)

  const cancel = useCallback(() => {
    if (timerRef.current) {
      clearTimeout(timerRef.current)
      timerRef.current = null
    }
    startPos.current = null
    targetEl.current = null
  }, [])

  const onTouchStart = useCallback((e) => {
    fired.current = false
    const touch = e.touches[0]
    startPos.current = { x: touch.clientX, y: touch.clientY }
    // Capture the element *now* — once the timer fires the React synthetic
    // event has been pooled and e.currentTarget is null. The DOM node
    // itself stays valid for the lifetime of the bubble.
    targetEl.current = e.currentTarget

    timerRef.current = setTimeout(() => {
      fired.current = true
      timerRef.current = null
      if (startPos.current) {
        callback(startPos.current.x, startPos.current.y, targetEl.current)
      }
    }, LONG_PRESS_MS)
  }, [callback])

  const onTouchMove = useCallback((e) => {
    if (!startPos.current) return
    const touch = e.touches[0]
    const dx = Math.abs(touch.clientX - startPos.current.x)
    const dy = Math.abs(touch.clientY - startPos.current.y)
    if (dx > MOVE_THRESHOLD || dy > MOVE_THRESHOLD) {
      cancel()
    }
  }, [cancel])

  const onTouchEnd = useCallback((e) => {
    cancel()
    // If the long press already fired, suppress the synthetic click/mousedown
    // that follows a touch — prevents accidentally closing the just-opened menu.
    // Guard preventDefault by `cancelable` because Chrome marks touchend
    // non-cancelable while a scroll is in progress (passive listener
    // contract); calling preventDefault on a non-cancelable event emits
    // an Intervention warning we can't catch.
    if (fired.current) {
      if (e.cancelable) e.preventDefault()
      e.stopPropagation()
    }
  }, [cancel])

  return { onTouchStart, onTouchMove, onTouchEnd }
}
