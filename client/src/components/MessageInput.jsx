import { forwardRef, useImperativeHandle, useState, useRef, useEffect } from 'react'

const TYPING_DEBOUNCE_MS = 2000

// Cap textarea growth so the composer can't eat half the screen on
// a pasted wall of text. Overflow scrolls internally once the cap is
// reached — the user can still see what they're typing via scroll.
const MAX_TEXTAREA_PX = 160

// Telegram/Discord/Slack convention:
//   desktop (fine pointer) → Enter submits, Shift+Enter inserts newline
//   mobile  (coarse)       → Enter always inserts newline, send via button
// Matching that separately per device feels natural: mobile keyboards
// already show a "return" key, not a "send" key, and the visible send
// button next to the input is the obvious submit affordance there.
function isCoarsePointer() {
  if (typeof window === 'undefined' || !window.matchMedia) return false
  return window.matchMedia('(pointer: coarse)').matches
}

const MessageInput = forwardRef(function MessageInput({
  placeholder,
  disabled = false,
  onTypingStart,
  onTypingStop,
  onEmptyChange,
  onValueChange,
  onEscape,
  onFocus,
  onBlur,
  className,
  style,
}, ref) {
  const [value, setValue] = useState('')
  const elRef = useRef(null)
  const isTypingRef = useRef(false)
  const typingTimeoutRef = useRef(null)
  const wasEmptyRef = useRef(true)

  // Latest prop callbacks stored in a ref so the imperative handle can remain
  // structurally stable while still calling into fresh closures from the parent.
  // Writing the ref inside useEffect (not during render) satisfies React 19's
  // rules-of-hooks check; handlers below only fire on user input, which happens
  // after the commit phase — so the ref is guaranteed up to date.
  const cbRef = useRef({ onTypingStart, onTypingStop, onEmptyChange, onValueChange, onEscape })
  useEffect(() => {
    cbRef.current = { onTypingStart, onTypingStop, onEmptyChange, onValueChange, onEscape }
  })

  // Auto-resize: set height to `auto` first to let scrollHeight
  // collapse to the actual content height, then clamp to MAX_TEXTAREA_PX.
  // Called on every change + after clear()/setValue() from the parent.
  const autosize = () => {
    const el = elRef.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = Math.min(el.scrollHeight, MAX_TEXTAREA_PX) + 'px'
  }

  const setAndNotify = (v) => {
    setValue(v)
    const isEmpty = !v.trim()
    if (wasEmptyRef.current !== isEmpty) {
      wasEmptyRef.current = isEmpty
      cbRef.current.onEmptyChange?.(isEmpty)
    }
    cbRef.current.onValueChange?.(v)
  }

  // Re-autosize whenever value changes from any source (typing OR
  // imperative setValue/clear from the parent). Using an effect keeps
  // the sizing in sync with React's commit phase so scrollHeight reads
  // on the updated DOM, not the stale one.
  useEffect(() => { autosize() }, [value])

  const stopTyping = () => {
    clearTimeout(typingTimeoutRef.current)
    if (isTypingRef.current) {
      isTypingRef.current = false
      cbRef.current.onTypingStop?.()
    }
  }

  useImperativeHandle(ref, () => ({
    focus: () => elRef.current?.focus(),
    clear: () => { setAndNotify(''); stopTyping() },
    setValue: (v) => setAndNotify(v ?? ''),
    getValue: () => value,
    element: () => elRef.current,
    // Splice text at the current cursor (or replace the active selection).
    // Used by the emoji picker so glyphs land where the user expects rather
    // than always at the end. Cursor restore runs in rAF so React's commit
    // phase has already pushed the new value into the textarea.
    insertText: (text) => {
      const el = elRef.current
      if (!el || !text) return
      const start = el.selectionStart ?? value.length
      const end   = el.selectionEnd   ?? value.length
      // If the textarea isn't currently focused (typical on mobile while
      // the emoji picker is up — the soft keyboard is dismissed), DON'T
      // refocus on insert. Refocusing pops the keyboard back up after
      // every glyph and breaks the picker flow.
      const wasFocused = typeof document !== 'undefined' && document.activeElement === el
      const next = value.slice(0, start) + text + value.slice(end)
      setAndNotify(next)
      requestAnimationFrame(() => {
        const pos = start + text.length
        try {
          if (wasFocused) el.focus()
          el.setSelectionRange(pos, pos)
        } catch { /* ignore — element may have been swapped out */ }
      })
    },
  }), [value])

  const handleChange = (e) => {
    const v = e.target.value
    setAndNotify(v)
    if (!v.trim()) { stopTyping(); return }
    if (!isTypingRef.current) {
      isTypingRef.current = true
      cbRef.current.onTypingStart?.()
    }
    clearTimeout(typingTimeoutRef.current)
    typingTimeoutRef.current = setTimeout(() => {
      isTypingRef.current = false
      cbRef.current.onTypingStop?.()
    }, TYPING_DEBOUNCE_MS)
  }

  const handleKeyDown = (e) => {
    if (e.key === 'Escape') { cbRef.current.onEscape?.(e); return }

    // IME composition (CJK/русский предикт и т.д.): Enter is committing a
    // candidate, NOT the message. Never submit during composition.
    if (e.key === 'Enter' && !e.isComposing && !e.nativeEvent?.isComposing) {
      // Mobile: Enter always inserts a newline (native textarea behaviour);
      // user sends via the button. Shift+Enter also passes through for
      // consistency.
      if (isCoarsePointer() || e.shiftKey) return

      // Desktop: Enter submits. Find the enclosing form and dispatch a
      // submit event so the existing onSubmit handler in UnifiedComposer
      // runs — no need for the component to know how to send.
      e.preventDefault()
      const form = e.currentTarget.form
      if (form && typeof form.requestSubmit === 'function') {
        form.requestSubmit()
      } else if (form) {
        // Older Safari fallback — synthesize a submit button click.
        form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
      }
    }
  }

  useEffect(() => () => clearTimeout(typingTimeoutRef.current), [])

  return (
    <textarea
      ref={elRef}
      rows={1}
      value={value}
      onChange={handleChange}
      onKeyDown={handleKeyDown}
      onFocus={onFocus}
      onBlur={onBlur}
      disabled={disabled}
      placeholder={placeholder}
      // `no-scrollbar` hides the scrollbar track once the textarea
      // grows past MAX_TEXTAREA_PX (content still scrolls — only the
      // visual rail is suppressed). See index.css.
      className={`no-scrollbar ${className ?? ''}`.trim()}
      style={{
        // Kill the native resize handle — our autosize effect owns the
        // height, and manual resize would fight it. `overflow: auto` so
        // once content passes MAX_TEXTAREA_PX the textarea scrolls
        // internally instead of clipping.
        resize: 'none',
        overflow: 'auto',
        // Let caller-supplied style win for background / border / padding
        // (UnifiedComposer styles the input surface), but force sensible
        // defaults for line behaviour.
        lineHeight: 1.4,
        ...style,
      }}
    />
  )
})

export default MessageInput
