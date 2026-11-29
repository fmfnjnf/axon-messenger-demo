// UnifiedComposer — single source of truth for the bottom-bar composer used
// by 1-to-1 chats, channel POSTS and channel CHATS. Encapsulates the visual
// row (file attach + text input + send|edit|HoldToRecord) and the perm-gated
// hide states. The complex hold-to-record / lock / waveform logic lives in
// the existing HoldToRecord — this component only wires it.
//
// The parent owns network calls and optimistic state. UnifiedComposer just
// turns user gestures into onSend* callbacks.
//
// Mode is a hint, not a switch — it picks the default placeholder. Caller
// can override anything via explicit props.
import { forwardRef, useCallback, useImperativeHandle, useRef, useState, useEffect } from 'react'
import { motion, AnimatePresence } from 'framer-motion'
import { useTranslation } from 'react-i18next'
import { createPortal } from 'react-dom'
import MessageInput from './MessageInput'
import HoldToRecord from './HoldToRecord'
import EmojiPicker from './EmojiPicker'

// On mobile (especially iOS Safari), opening the soft keyboard shrinks
// the visual viewport via the Visual Viewport API but doesn't always
// reposition a focused input that sits at the bottom of the layout —
// users would tap the composer, watch the keyboard slide up, and find
// themselves staring at the area where the textarea WAS, with the
// actual input hidden behind the keyboard. We force the issue by
// scrolling the focused input into view AFTER the keyboard finishes
// animating in. The 320 ms delay covers iOS (~250 ms slide) and
// Android (~200 ms) with margin; running too early lands a scroll
// against the pre-keyboard viewport size and ends up off by exactly
// the keyboard's height. Touch-only feature — desktops never have
// this problem and an extra scroll on click would be jarring.
function ensureInputVisibleOnFocus(el) {
  if (!el) return
  if (typeof matchMedia === 'function' && !matchMedia('(pointer: coarse)').matches) return
  setTimeout(() => {
    try { el.scrollIntoView({ block: 'end', behavior: 'smooth' }) } catch { /* old WebView */ }
  }, 320)
}

// Long-press detection for the send button. 480ms is the same window
// HoldToRecord uses for voice capture — users already have muscle
// memory there.
const SEND_LONG_PRESS_MS   = 480
const SEND_MOVE_THRESHOLD  = 10  // px — pointer jitter tolerance

function PaperclipIcon() {
  return (
    <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75">
      <rect x="3" y="3" width="18" height="18" rx="2" ry="2" />
      <circle cx="8.5" cy="8.5" r="1.5" />
      <path strokeLinecap="round" strokeLinejoin="round" d="M21 15l-5-5L5 21" />
    </svg>
  )
}

function SendIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
      <path strokeLinecap="round" strokeLinejoin="round" d="M12 19l9 2-9-18-9 18 9-2zm0 0v-8" />
    </svg>
  )
}

function ClockIcon({ size = 15 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="12" cy="12" r="9" />
      <polyline points="12 7 12 12 15.5 14" />
    </svg>
  )
}

// Small popover rendered above the send button when long-press or
// context-menu fires. Kept in a portal so it escapes any overflow-
// hidden ancestors (e.g. the mobile chat pane slide container).
function SendPopover({ anchor, onClose, onScheduleLater }) {
  if (!anchor) return null

  // Anchor rect is from getBoundingClientRect(); we position the popover
  // with its right edge aligned to the button and its bottom 10px above
  // the button's top, so the tail visually points at the send button.
  // safe-area-inset-bottom is baked into the anchor rect already because
  // the button already sits above it — no extra math needed.
  const top    = anchor.top - 10
  const right  = Math.max(8, window.innerWidth - anchor.right)

  return createPortal(
    <>
      <div
        onPointerDown={onClose}
        style={{ position: 'fixed', inset: 0, zIndex: 9998 }}
      />
      <motion.div
        initial={{ opacity: 0, y: 6, scale: 0.96 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        exit={{    opacity: 0, y: 6, scale: 0.96 }}
        transition={{ type: 'spring', stiffness: 480, damping: 32 }}
        role="menu"
        style={{
          position: 'fixed',
          top, right,
          transform: 'translateY(-100%)',
          zIndex: 9999,
          minWidth: 220,
          padding: 4,
          borderRadius: 14,
          background: 'rgba(14,19,34,0.96)',
          border: '1px solid rgba(91,124,246,0.28)',
          boxShadow: '0 18px 44px rgba(0,0,0,0.55), 0 0 0 1px rgba(255,255,255,0.02) inset',
          backdropFilter: 'blur(22px) saturate(1.3)',
          WebkitBackdropFilter: 'blur(22px) saturate(1.3)',
        }}
      >
        <button
          type="button"
          role="menuitem"
          onClick={(e) => { e.stopPropagation(); onScheduleLater() }}
          className="w-full flex items-center gap-2.5 px-3 py-2.5 rounded-xl text-left transition-colors"
          style={{
            background: 'transparent',
            color: 'var(--text-1)',
            fontSize: 13,
            fontWeight: 500,
            fontFamily: 'var(--font-ui)',
          }}
          onMouseEnter={e => { e.currentTarget.style.background = 'rgba(91,124,246,0.16)' }}
          onMouseLeave={e => { e.currentTarget.style.background = 'transparent' }}
        >
          <span
            className="flex items-center justify-center rounded-lg shrink-0"
            style={{
              width: 28, height: 28,
              background: 'rgba(91,124,246,0.18)',
              color: 'var(--accent-hi)',
            }}
          >
            <ClockIcon size={15} />
          </span>
          <div className="flex flex-col min-w-0">
            <span style={{ fontSize: 13, fontWeight: 600 }}>Отправить позже</span>
            <span style={{ fontSize: 11, color: 'var(--text-3)', fontWeight: 400 }}>
              Выбрать дату и время
            </span>
          </div>
        </button>
      </motion.div>
    </>,
    document.body,
  )
}

function CheckIcon() {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
      <polyline points="20 6 9 17 4 12" />
    </svg>
  )
}

// ── Mobile-only icons (Telegram-style row, <768px) ──────────────────────────
// Drawn inline in the lucide.dev geometry so the bundle stays free of an
// extra icon-pack import. Sized for 40×40 round buttons (visible content
// ~20×20). Strokes match the existing component conventions.

function PaperclipMobileIcon() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.85" strokeLinecap="round" strokeLinejoin="round">
      <path d="M21.44 11.05l-9.19 9.19a6 6 0 0 1-8.49-8.49l9.19-9.19a4 4 0 0 1 5.66 5.66l-9.2 9.19a2 2 0 0 1-2.83-2.83l8.49-8.48" />
    </svg>
  )
}

function SmileIcon() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="12" cy="12" r="10" />
      <path d="M8 14s1.5 2 4 2 4-2 4-2" />
      <line x1="9" x2="9.01" y1="9" y2="9" />
      <line x1="15" x2="15.01" y1="9" y2="9" />
    </svg>
  )
}

function CameraIconMobile() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.85" strokeLinecap="round" strokeLinejoin="round">
      <path d="M14.5 4h-5L7 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3l-2.5-3z" />
      <circle cx="12" cy="13" r="3" />
    </svg>
  )
}

function ArrowUpIcon() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
      <path d="M12 19V5" />
      <path d="m5 12 7-7 7 7" />
    </svg>
  )
}

const UnifiedComposer = forwardRef(function UnifiedComposer({
  // Identity
  mode = 'chat',                  // 'chat' | 'channel' | 'channel-chat'
  placeholder,                    // explicit override
  disabledPlaceholder,            // shown when `disabled === true`

  // Permission gating — when canPost is false, the disabled bar replaces the form.
  canPost = true,
  disabledMessage,                // string shown when !canPost
  // Optional render-prop for the disabled bar (e.g. a Subscribe button).
  // If provided AND !canPost, rendered instead of the default text bar.
  renderDisabled,

  // Soft-disabled — bar is shown but typing/recording are blocked (e.g. spam mute).
  disabled = false,

  // Capabilities — channel-chat historically had no attach button.
  enableImageAttach = mode !== 'channel-chat',
  enableVoice = true,
  enableVideoNote = true,

  // Send handlers — parent owns network + optimistic state.
  onSendText,
  onSendVoice,
  onSendVideoNote,

  // When provided, pressing the recorder button in video mode hands off
  // to the parent (which mounts a fullscreen recorder) instead of using
  // HoldToRecord's inline preview circle. Audio is unaffected.
  onOpenFullscreenVideo,

  // Mobile-only: imperative ref to the VideoMessageRecorder mounted in
  // the parent (Chats.jsx). HoldToRecord (mobile branch) reads
  // recorderControlsRef.current?.{ setSwipe, lock, release } during the
  // hold-and-release gesture so the user's finger drives the recorder's
  // swipe / lock / commit state directly. Ignored on desktop; on mobile
  // when not provided the press-and-hold flow degrades gracefully —
  // the recorder still opens, but the user has to tap inside the
  // fullscreen UI to stop and send.
  recorderControlsRef,
  // Set true while the fullscreen recorder is mounted; lifts the
  // form's z-index above the recorder's z-50 backdrop so the
  // composer's send button (and any animation that drags it upward
  // into the recorder area, like the lock swipe) renders above the
  // blurred overlay instead of slipping behind it.
  recorderOpen = false,

  // Scheduled-message hooks — long-press / right-click on send opens a
  // menu offering "Send later"; when picked, the composer hands the
  // current text up so the parent can show its datetime picker.
  onRequestSchedule,      // (text) => void
  scheduledCount = 0,     // shows the clock affix in the input bar when > 0
  onOpenScheduled,        // () => void — opens the pending-list modal

  // Attachment — parent controls preview state for upload tracking.
  // imagePreview stays the primary hook (blob URL for <img> preview).
  // When the selected file is NOT an image, parent also passes
  // attachmentMeta = { name, size, mime } and the composer renders a
  // compact file chip instead of the thumbnail.
  imagePreview = null,
  attachmentMeta = null,
  onImageSelect,
  onImageClear,
  // Upload progress (0..100 or null). When set, a thin bar renders
  // above the form so the user sees bytes flying.
  uploadProgress = null,

  // Edit mode (chat).
  editingMessage = null,
  onConfirmEdit,
  onCancelEdit,
  renderEditPreview,              // optional — caller-supplied JSX above the form

  // Reply preview (chat).
  replyTo = null,
  onCancelReply,
  renderReplyPreview,             // optional — caller-supplied JSX above the form

  // MessageInput passthrough.
  onTypingStart, onTypingStop,
  onValueChange,
  // Fires after the input gets focus. Parents wire this to a
  // scroll-to-bottom so the mobile keyboard opening doesn't land on
  // top of the last visible message.
  onInputFocus,

  // Container styling.
  formClassName,
  formStyle,
  inputClassName,
  inputStyle,
}, ref) {
  const { t } = useTranslation()
  const inputRef = useRef(null)
  const fileInputRef = useRef(null)
  const sendButtonRef = useRef(null)
  const [isRecording, setIsRecording] = useState(false)
  const [isEmpty, setIsEmpty] = useState(true)

  // Focus handoff around the recording overlay:
  //   • ENTER: blur the textarea immediately AND explicitly reset
  //     its inline focus styles. Without the explicit reset, the
  //     focused-border + glow painted by the input's own `onFocus`
  //     handler stay on the DOM: browsers set `disabled` on a
  //     focused element without reliably firing `blur` (spec calls
  //     it implementation-defined), so the `onBlur` that would
  //     normally clear the styles never runs. On the next
  //     recording cycle the overlay fades in over a textarea that
  //     still paints the accent outline, producing a ghosted
  //     focus ring under the timer / cancel / send buttons.
  //   • EXIT: put the caret back after one rAF so the
  //     `disabled={disabled || recordingMode}` prop has flipped
  //     back to `false` before we try to focus — focus() is a
  //     no-op on a still-disabled input.
  // `wasRecordingRef` suppresses the EXIT branch on initial mount.
  const wasRecordingRef = useRef(false)
  useEffect(() => {
    const el = inputRef.current?.element()
    if (isRecording && el) {
      el.blur()
      el.style.borderColor = 'var(--border-md)'
      el.style.boxShadow = 'none'
    } else if (wasRecordingRef.current && !isRecording) {
      requestAnimationFrame(() => { inputRef.current?.focus() })
    }
    wasRecordingRef.current = isRecording
  }, [isRecording])

  // The Telegram-style mobile row (round paperclip + pill input +
  // round camera/ArrowUp button + fullscreen video recorder) is now
  // used on every viewport — desktop included, per request. The
  // original `<768px` matchMedia gate has been replaced with a
  // hard-coded `true`. The desktop-only branch JSX remains in place
  // as dead code so we can flip back per-call later if needed.
  const isMobile = true

  // Track whether the input is focused (≈ keyboard is open). visual-
  // Viewport-based detection didn't work reliably on iOS Safari
  // (Earlier this component flipped paddingBottom between "hugs the
  // keyboard top" and "respects iOS safe-area" via a focus-driven
  // keyboardOpen state. The flip caused a visible jump on focus —
  // 38-42 px on iOS — so the input row appeared to drop the moment
  // the user tapped it. The padding is now stable: see the
  // paddingBottom calc below, which derives only from
  // --system-nav-inset (cached once by main.jsx, ignores keyboard
  // state) plus a fixed 20 px buffer.)

  // Emoji picker visibility. Toggled by the smile button next to / inside
  // the input; closes on outside-click + Escape (handled inside EmojiPicker).
  const [emojiPickerOpen, setEmojiPickerOpen] = useState(false)
  const handleEmojiSelect = useCallback((emoji) => {
    inputRef.current?.insertText?.(emoji)
  }, [])

  // Hold-hint toast for the mobile camera button. Fires when the user
  // taps the camera button shorter than the 1s long-press threshold.
  // Visible 1.8s with 150ms in / 250ms out fade; debounced to once per
  // 3s so a flurry of accidental taps doesn't spam the user.
  const [showHoldHint, setShowHoldHint] = useState(false)
  const lastHintAtRef = useRef(0)
  const hintTimerRef  = useRef(null)
  const handleShowHoldHint = useCallback(() => {
    const now = Date.now()
    if (now - lastHintAtRef.current < 3000) return
    lastHintAtRef.current = now
    setShowHoldHint(true)
    if (hintTimerRef.current) clearTimeout(hintTimerRef.current)
    hintTimerRef.current = setTimeout(() => {
      setShowHoldHint(false)
      hintTimerRef.current = null
    }, 1800)
  }, [])
  useEffect(() => () => {
    if (hintTimerRef.current) clearTimeout(hintTimerRef.current)
  }, [])


  // Long-press / context-menu affordance on the send button. `menuAnchor`
  // is the button's rect at the moment of opening, used to position the
  // popover in fixed coordinates.
  const [menuAnchor, setMenuAnchor]       = useState(null)
  const longPressTimerRef                 = useRef(null)
  const longPressOriginRef                = useRef(null)
  const longPressFiredRef                 = useRef(false)

  const cancelLongPress = useCallback(() => {
    if (longPressTimerRef.current) {
      clearTimeout(longPressTimerRef.current)
      longPressTimerRef.current = null
    }
  }, [])

  const openSendMenu = useCallback(() => {
    const rect = sendButtonRef.current?.getBoundingClientRect()
    if (!rect) return
    setMenuAnchor({ top: rect.top, right: rect.right, left: rect.left, bottom: rect.bottom })
    if (typeof navigator !== 'undefined' && navigator.vibrate) {
      try { navigator.vibrate(10) } catch { /* unavailable */ }
    }
  }, [])

  const handleScheduleLater = useCallback(() => {
    setMenuAnchor(null)
    if (!onRequestSchedule) return
    const text = (inputRef.current?.getValue() || '').trim()
    // For now, scheduling runs on text only; the parent decides how to
    // handle empty text (could forbid or warn). We still forward the
    // current value either way so the parent can prefill its picker.
    onRequestSchedule(text)
  }, [onRequestSchedule])

  // Resolve placeholder: explicit override > disabled override > mode default.
  const resolvedPlaceholder = (() => {
    if (disabled && disabledPlaceholder) return disabledPlaceholder
    if (placeholder) return placeholder
    if (mode === 'channel') return t('channel.writePost')
    if (mode === 'channel-chat') return t('channelChat.writePlaceholder')
    return t('chat.writeMessage')
  })()

  // Latest-state refs so the imperative handle stays stable.
  useImperativeHandle(ref, () => ({
    focus:    () => inputRef.current?.focus(),
    clear:    () => inputRef.current?.clear(),
    setValue: (v) => inputRef.current?.setValue(v),
    getValue: () => inputRef.current?.getValue() ?? '',
    element:  () => inputRef.current?.element(),
    isRecording: () => isRecording,
  }), [isRecording])

  // Lift draft of empty-ness so the send/voice button switches in real time.
  const handleEmptyChange = (empty) => setIsEmpty(empty)

  const handleSubmit = (e) => {
    e?.preventDefault?.()
    if (disabled) return
    const text = (inputRef.current?.getValue() || '').trim()
    if (editingMessage) {
      if (!text) return
      // Clear optimistically so the field is empty while the edit flies to
      // the server. Parent restores via setValue on error.
      inputRef.current?.clear()
      onConfirmEdit?.(text)
      return
    }
    // Allow send when there's text OR an image (image-only post is valid).
    if (!text && !imagePreview) return
    // Same optimistic-clear contract as edit — parent handlers capture `text`
    // from the argument, so clearing synchronously before the network call
    // is always safe and prevents accidental double-sends via Enter.
    inputRef.current?.clear()
    onSendText?.(text)
  }

  const handleAttachClick = () => {
    if (disabled) return
    fileInputRef.current?.click()
  }

  // Drag-and-drop over the composer. We accept the first file of the
  // drop list — MAX currently supports one attachment per message, so
  // multi-drop would be misleading UX. The drag-over highlight is a
  // class toggle so Tailwind can ring the form; dragLeave/drop clear
  // it. onImageSelect is the same callback the paperclip uses, so the
  // parent's upload flow is identical whether the file came from the
  // file picker or a drop.
  const [dragActive, setDragActive] = useState(false)
  const handleDragOver = useCallback((e) => {
    if (disabled || !onImageSelect) return
    e.preventDefault()
    // dataTransfer.types contains 'Files' only for real file drags —
    // skips text drags / plain DOM drags that shouldn't activate the
    // attach flow.
    if (!e.dataTransfer?.types?.includes('Files')) return
    setDragActive(true)
  }, [disabled, onImageSelect])
  const handleDragLeave = useCallback((e) => {
    if (!e.currentTarget.contains(e.relatedTarget)) setDragActive(false)
  }, [])
  const handleDrop = useCallback((e) => {
    if (disabled || !onImageSelect) return
    e.preventDefault()
    setDragActive(false)
    const file = e.dataTransfer?.files?.[0]
    if (file) onImageSelect(file)
  }, [disabled, onImageSelect])

  const handleFileChange = (e) => {
    const file = e.target.files?.[0]
    if (!file) return
    onImageSelect?.(file)
    // Reset so the same filename can be re-picked next time.
    e.target.value = ''
  }

  // Paste-to-attach — pairs with drag-drop and the paperclip for the
  // third obvious way to add an image. The OS screenshot tools
  // (Win+Shift+S, macOS Shift+Cmd+4, iOS control-centre screenshot
  // "copy") all put the bitmap on the clipboard as an image/* blob
  // with no filename, so we synthesise one from the MIME extension
  // for the server. Plain text pastes into the textarea pass through
  // untouched — we only consume the event when we actually handle
  // an image, so normal Ctrl+V keeps working.
  const handlePaste = useCallback((e) => {
    if (disabled || !onImageSelect) return
    const items = e.clipboardData?.items
    if (!items || !items.length) return
    for (const item of items) {
      if (item.kind !== 'file') continue
      const type = (item.type || '').toLowerCase()
      if (!type.startsWith('image/')) continue
      const file = item.getAsFile()
      if (!file) continue
      e.preventDefault()
      // Clipboard files arrive as "image.png" or blank — normalise to a
      // timestamped name so parallel pastes get unique filenames on the
      // server and extension detection (from MIME) is deterministic.
      const ext = type.split('/')[1]?.split(';')[0] || 'png'
      const named = new File([file], `pasted-${Date.now()}.${ext}`, { type: file.type })
      onImageSelect(named)
      return
    }
  }, [disabled, onImageSelect])

  const handleVoiceSend = (blob, durationSec, waveform) => {
    if (disabled) return
    onSendVoice?.(blob, durationSec, waveform)
  }

  const handleVideoSend = (blob) => {
    if (disabled) return
    onSendVideoNote?.(blob)
  }

  // ── Disabled bar (perm-gated hide) ────────────────────────────────────────
  if (!canPost) {
    if (renderDisabled) return renderDisabled()
    return (
      <div
        className="shrink-0 px-4 flex items-center justify-center"
        style={{
          borderTop: '1px solid var(--border)',
          background: 'var(--surface-2)',
          paddingTop: 12,
          paddingBottom: 12,
        }}
      >
        <p style={{ fontSize: 13, color: 'var(--text-3)', textAlign: 'center' }}>
          {disabledMessage || t('channel.noPostPermission')}
        </p>
      </div>
    )
  }

  // Whether the trailing button is the send/edit affordance vs HoldToRecord.
  const showSendButton = !!editingMessage || !isEmpty || !!imagePreview
  const recordingMode = isRecording

  return (
    <form
      onSubmit={handleSubmit}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
      onPaste={handlePaste}
      // Marker for the message-context-menu lift logic. The menu's
      // clip-wrapper queries [data-chat-bottom-overlay] to find the
      // top edge of the lowest sticky bottom panel so the lifted
      // clone never paints over the composer on its way up or back.
      data-chat-bottom-overlay
      className={formClassName ?? 'shrink-0 w-full h-auto flex flex-col gap-2 px-4 py-3'}
      style={{
        // Caller-tunable cosmetics first — border, opacity, transition.
        // Applied BEFORE formStyle so callers can override them, but
        // BEFORE the non-negotiable baselines below so they can't strip
        // the background or padding off the root.
        borderTop: '1px solid var(--border)',
        opacity: disabled ? 0.6 : 1,
        transition: 'opacity 0.2s, box-shadow 0.2s',
        ...(formStyle ?? {}),
        // Non-negotiable baselines — locked onto the OUTERMOST container
        // (this <form>) so the panel color paints all the way through
        // the safe-area inset region. Both MUST live on this same
        // element: moving `background` to an inner child or nesting
        // `paddingBottom` on a transparent wrapper exposes the iOS home-
        // indicator chin (the "transparent подбородок" bug). `margin-
        // bottom` is deliberately never used for the screen-edge offset
        // — only padding, because only padding inherits the background.
        // --safe-bottom collapses to 0 when the keyboard is open (see
        // index.css / main.jsx) so the composer still hugs the keyboard
        // edge without a dead band.
        background: 'var(--surface-2)',
        // Idle (no keyboard): 20px lift + iOS safe-area chin so the
        // form's bg paints all the way to the viewport's true bottom
        // and the recorder's overlay edge meets the composer top
        // seamlessly. Keyboard open: drop back to a flat 12px so
        // the row hugs the keyboard's top edge — no dead band, no
        // chin (the keyboard itself replaces the home-indicator
        // safe-area on iOS).
        //
        // `max(env(...), var(--system-nav-inset))` is the Android
        // Stable padding regardless of keyboard state. Reads only
        // --system-nav-inset, which main.jsx caches once at boot
        // (and refreshes on orientationchange) and explicitly skips
        // updating while the keyboard is up — so the value never
        // jumps under the user. Dropped env(safe-area-inset-bottom)
        // because iOS Safari flips it 34→0 the moment the keyboard
        // appears, which produced the same focus-time jump even
        // without the JS keyboardOpen flag. iOS gets a 20 px gap
        // above the home indicator (acceptable — the indicator strip
        // itself is tiny and the gap is consistent with how the
        // chat list above it sits). Samsung classic-nav users get
        // navbar_height + 20.
        paddingBottom: 'calc(var(--system-nav-inset, 0px) + 20px)',
        position: 'relative',
        // Float above the fullscreen recorder (z-50) so any composer
        // affordances dragged into its area (e.g. the send button
        // sliding up toward the lock pill) stay visible. Form's
        // own surface-2 background still hides what's behind it.
        ...(recorderOpen ? { zIndex: 60 } : {}),
        // Drag-active glow overrides the baseline background so the
        // accent tint is visible during drop.
        ...(dragActive ? {
          boxShadow: 'inset 0 0 0 2px rgba(91,124,246,0.48), 0 -8px 28px rgba(91,124,246,0.18)',
          background: 'rgba(91,124,246,0.06)',
        } : {}),
      }}
    >
      {/* Upload progress bar — 2px rail pinned to the top edge of the
          form. Visible only while parent reports a non-null
          uploadProgress. */}
      {uploadProgress !== null && uploadProgress !== undefined && uploadProgress >= 0 && (
        <div
          style={{
            position: 'absolute', top: 0, left: 0, right: 0,
            height: 2,
            background: 'rgba(91,124,246,0.12)',
            overflow: 'hidden',
            pointerEvents: 'none',
          }}
        >
          <motion.div
            initial={{ width: '0%' }}
            animate={{ width: `${Math.min(100, Math.max(0, uploadProgress))}%` }}
            transition={{ duration: 0.18, ease: 'easeOut' }}
            style={{ height: '100%', background: 'var(--accent)', boxShadow: '0 0 8px var(--accent-glow)' }}
          />
        </div>
      )}
      {/* Edit + reply previews — caller-supplied JSX so the composer stays
          payload-shape agnostic. Edit preview takes priority because both
          can't be active at once. */}
      {editingMessage && renderEditPreview && renderEditPreview()}
      {replyTo && renderReplyPreview && renderReplyPreview()}

      {/* Attachment preview row — sits above the input. Two modes:
            • Image: blob-URL thumbnail (existing behaviour).
            • Document/media: compact chip with extension badge + name +
              size. Lets users see what they're about to send without
              trying to render a PDF as an image. */}
      <AnimatePresence>
        {imagePreview && !recordingMode && (() => {
          const isNonImage = attachmentMeta && !String(attachmentMeta.mime || '').startsWith('image/')
          if (isNonImage) {
            // Human-readable size — inline so we don't drag another
            // dependency just for one call site.
            const bytes = Number(attachmentMeta.size) || 0
            const sizeStr = bytes < 1024 ? `${bytes} Б`
              : bytes < 1024*1024 ? `${(bytes/1024).toFixed(bytes < 10240 ? 1 : 0)} КБ`
              : `${(bytes/1048576).toFixed(bytes < 10*1048576 ? 1 : 0)} МБ`
            const name = attachmentMeta.name || 'Файл'
            const dot  = name.lastIndexOf('.')
            const ext  = dot !== -1 ? name.slice(dot + 1).toUpperCase() : ''
            return (
              <motion.div
                key="file-chip"
                initial={{ opacity: 0, y: 4, scale: 0.96 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: 4, scale: 0.96 }}
                transition={{ duration: 0.18 }}
                className="relative flex items-center gap-2.5 rounded-xl px-2.5 py-2 w-fit"
                style={{
                  background: 'rgba(91,124,246,0.10)',
                  border: '1px solid rgba(91,124,246,0.28)',
                  maxWidth: 280,
                }}
              >
                <span
                  className="flex items-center justify-center rounded-lg shrink-0"
                  style={{
                    width: 30, height: 30,
                    background: 'rgba(91,124,246,0.22)',
                    color: 'var(--accent-hi)',
                    fontSize: 10,
                    fontWeight: 700,
                  }}
                >
                  {ext.slice(0, 4) || 'FILE'}
                </span>
                <div className="flex-1 min-w-0">
                  <p className="truncate" style={{ color: 'var(--text-1)', fontSize: 12, fontWeight: 600 }}>
                    {name}
                  </p>
                  <p style={{ color: 'var(--text-3)', fontSize: 10 }}>{sizeStr}</p>
                </div>
                <button
                  type="button"
                  onClick={onImageClear}
                  className="w-5 h-5 rounded-full flex items-center justify-center text-white shrink-0"
                  style={{ background: '#ef4444', fontSize: 11, boxShadow: '0 2px 8px rgba(239,68,68,0.4)' }}
                  aria-label="Убрать файл"
                >
                  ×
                </button>
              </motion.div>
            )
          }
          return (
            <motion.div
              key="img-preview"
              initial={{ opacity: 0, y: 4, scale: 0.96 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 4, scale: 0.96 }}
              transition={{ duration: 0.18 }}
              className="relative w-fit"
            >
              <img
                src={imagePreview}
                alt="preview"
                className="rounded-xl block"
                style={{ maxHeight: 120, maxWidth: 200, objectFit: 'cover' }}
              />
              <button
                type="button"
                onClick={onImageClear}
                className="absolute -top-1.5 -right-1.5 w-5 h-5 rounded-full flex items-center justify-center text-white"
                style={{ background: '#ef4444', fontSize: 11, boxShadow: '0 2px 8px rgba(239,68,68,0.4)' }}
                aria-label="Remove image"
              >
                ×
              </button>
            </motion.div>
          )
        })()}
      </AnimatePresence>

      {/* Overlay host: the composer row is `position: relative` with a
          locked min-height so HoldToRecord can float ABOVE the default
          UI (paperclip + text input + send) as a full-row absolute
          overlay when recording. The default children stay in flex
          flow — no `hidden` / `display:none` toggling — which kills
          the one-frame gap where the old icons + the new timer briefly
          co-existed and wrapped / pushed each other around. */}
      {/* items-end so the 40×40 buttons hug the bottom edge of the row as
          the textarea grows multi-line — matches Telegram/WhatsApp, and
          keeps the send button visually next to the user's caret on the
          last line instead of floating to the middle. height:auto +
          minHeight lets the row grow with content while the form's
          safe-area padding-bottom never eats into the row's usable area. */}
      {isMobile ? (
        // ── Mobile Telegram-style row (≤767px) ───────────────────────────
        // Round paperclip + rounded-full pill input (with a placeholder
        // emoji affordance pinned inside on the right) + round camera/
        // ArrowUp button. The right button toggles between camera and
        // mic on a short tap (Telegram convention). Long-press in
        // camera mode → fullscreen VideoMessageRecorder with hold-and-
        // release gesture (swipe up = lock, swipe left = cancel,
        // release = send); long-press in mic mode → inline audio
        // recording (slide-to-cancel + lock UI same as desktop).
        // Caller-supplied inputClassName/inputStyle are intentionally
        // NOT honoured on mobile — the pill geometry is the whole
        // point of the layout.
        <div
          className="flex items-center gap-2 w-full"
          style={{ position: 'relative', minHeight: 44, background: 'transparent' }}
        >
          {/* Hold-hint toast — fires on a short tap (< 1s) of the
              camera button. 1.8s visible, 3s debounce inside
              handleShowHoldHint. pointer-events:none so taps that
              drift over it during the dismiss fade don't get
              swallowed. */}
          <AnimatePresence>
            {showHoldHint && (
              <motion.div
                key="hold-hint"
                initial={{ opacity: 0, y: 4 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: 4 }}
                transition={{
                  opacity: { duration: 0.15 },
                  y:       { duration: 0.15 },
                }}
                className="absolute pointer-events-none"
                style={{
                  bottom: 'calc(100% + 8px)',
                  left: '50%',
                  transform: 'translateX(-50%)',
                  background: 'rgba(14,19,34,0.96)',
                  backdropFilter: 'blur(14px)',
                  WebkitBackdropFilter: 'blur(14px)',
                  border: '1px solid rgba(91,124,246,0.32)',
                  color: 'var(--text-1)',
                  fontSize: 12,
                  fontWeight: 500,
                  fontFamily: 'var(--font-ui)',
                  padding: '8px 14px',
                  borderRadius: 10,
                  boxShadow: '0 8px 22px rgba(0,0,0,0.45)',
                  whiteSpace: 'nowrap',
                  zIndex: 60,
                }}
              >
                Удерживайте, чтобы записать видеосообщение
              </motion.div>
            )}
          </AnimatePresence>

          {enableImageAttach && (
            <>
              <button
                type="button"
                onClick={handleAttachClick}
                disabled={disabled || recordingMode}
                className="w-10 h-10 rounded-full flex items-center justify-center shrink-0 transition-all active:scale-95 disabled:opacity-30"
                style={{
                  background: 'var(--surface-3)',
                  color: imagePreview ? 'var(--accent-hi)' : 'var(--text-2)',
                  WebkitTapHighlightColor: 'transparent',
                }}
                title={t('chat.attachImage')}
                aria-label={t('chat.attachImage')}
              >
                <PaperclipMobileIcon />
              </button>
              <input
                ref={fileInputRef}
                type="file"
                accept="*"
                className="hidden"
                onChange={handleFileChange}
              />
            </>
          )}

          <div className="relative flex-1 min-w-0">
            <MessageInput
              ref={inputRef}
              disabled={disabled || recordingMode}
              placeholder={resolvedPlaceholder}
              className="w-full outline-none"
              style={{
                background: 'var(--surface-3)',
                border: 'none',
                color: 'var(--text-1)',
                padding: '10px 40px 10px 16px',
                // 22 px = half the single-line height (44 px), so a
                // single-line input renders as a pill. Multi-line input
                // keeps the same radius and reads as a rounded rectangle
                // instead of a stretched oval — the "donut" effect the
                // user reported when typing long messages with line
                // breaks. Min-height 44 hits the iOS / Android tap
                // minimum so the larger --fs-input doesn't push the
                // baseline against the pill's bottom edge.
                borderRadius: 22,
                minHeight: 44,
                fontFamily: 'var(--font-ui)',
                fontSize: 'var(--fs-input)',
                lineHeight: 1.4,
                resize: 'none',
              }}
              onFocus={(e) => {
                // Pill input keeps the same surface on focus — the round
                // shape itself is the active affordance, no accent ring.
                if (!disabled) e.target.style.background = 'var(--surface-3)'
                onInputFocus?.(e)
                ensureInputVisibleOnFocus(e.target)
              }}
              onBlur={(e) => {
                e.target.style.background = 'var(--surface-3)'
              }}
              onTypingStart={onTypingStart}
              onTypingStop={onTypingStop}
              onEmptyChange={handleEmptyChange}
              onValueChange={onValueChange}
              onEscape={(e) => { if (editingMessage) { e.preventDefault(); onCancelEdit?.() } }}
            />
            {/* Emoji toggle. Lives inside the pill on the right, so the
                picker can anchor against the same edge. pointerdown stop-
                Propagation prevents EmojiPicker's outside-close listener
                from firing on the same gesture that's about to toggle it. */}
            <button
              type="button"
              onPointerDown={(e) => e.stopPropagation()}
              onClick={(e) => {
                e.stopPropagation()
                setEmojiPickerOpen((o) => !o)
              }}
              className="absolute flex items-center justify-center transition-colors"
              style={{
                right: 8, top: '50%', transform: 'translateY(-50%)',
                width: 28, height: 28,
                borderRadius: '50%',
                background: 'transparent',
                color: emojiPickerOpen ? 'var(--accent)' : 'var(--text-3)',
                border: 'none',
                cursor: 'pointer',
                WebkitTapHighlightColor: 'transparent',
              }}
              aria-label="Emoji"
            >
              <SmileIcon />
            </button>
            <EmojiPicker
              open={emojiPickerOpen}
              onClose={() => setEmojiPickerOpen(false)}
              onSelect={handleEmojiSelect}
              anchor="right"
            />
          </div>

          {editingMessage ? (
            <button
              type="submit"
              disabled={disabled}
              className="w-10 h-10 rounded-full flex items-center justify-center text-white shrink-0 transition-all active:scale-95 disabled:opacity-30"
              style={{ background: 'var(--online)', WebkitTapHighlightColor: 'transparent' }}
              title={t('chat.sendRecording')}
            >
              <CheckIcon />
            </button>
          ) : showSendButton ? (
            <button
              ref={sendButtonRef}
              type="submit"
              disabled={disabled}
              onClick={(e) => {
                if (longPressFiredRef.current) {
                  e.preventDefault()
                  e.stopPropagation()
                  longPressFiredRef.current = false
                }
              }}
              onContextMenu={onRequestSchedule ? (e) => { e.preventDefault(); openSendMenu() } : undefined}
              onPointerDown={onRequestSchedule ? (e) => {
                if (disabled) return
                longPressFiredRef.current = false
                longPressOriginRef.current = { x: e.clientX, y: e.clientY }
                longPressTimerRef.current = setTimeout(() => {
                  longPressFiredRef.current = true
                  openSendMenu()
                }, SEND_LONG_PRESS_MS)
              } : undefined}
              onPointerMove={onRequestSchedule ? (e) => {
                if (!longPressTimerRef.current || !longPressOriginRef.current) return
                const dx = e.clientX - longPressOriginRef.current.x
                const dy = e.clientY - longPressOriginRef.current.y
                if (Math.hypot(dx, dy) > SEND_MOVE_THRESHOLD) cancelLongPress()
              } : undefined}
              onPointerUp={onRequestSchedule ? cancelLongPress : undefined}
              onPointerCancel={onRequestSchedule ? cancelLongPress : undefined}
              onPointerLeave={onRequestSchedule ? cancelLongPress : undefined}
              className="w-10 h-10 rounded-full flex items-center justify-center text-white shrink-0 transition-all active:scale-95 disabled:opacity-30"
              style={{ background: 'var(--accent)', touchAction: 'manipulation', WebkitTapHighlightColor: 'transparent' }}
              title={onRequestSchedule ? 'Отправить (долгое нажатие — запланировать)' : undefined}
            >
              <ArrowUpIcon />
            </button>
          ) : (enableVoice || enableVideoNote) ? (
            <HoldToRecord
              mobile
              recorderControlsRef={recorderControlsRef}
              onShowHoldHint={handleShowHoldHint}
              onVoiceSend={enableVoice ? handleVoiceSend : () => {}}
              onVideoSend={enableVideoNote ? handleVideoSend : () => {}}
              onOpenFullscreenVideo={enableVideoNote ? onOpenFullscreenVideo : undefined}
              disabled={disabled}
              onRecordingChange={setIsRecording}
            />
          ) : (
            <button
              type="button"
              disabled
              className="w-10 h-10 rounded-full flex items-center justify-center shrink-0 opacity-30"
              style={{ background: 'var(--surface-3)', color: 'var(--text-3)' }}
              aria-hidden
            >
              <CameraIconMobile />
            </button>
          )}
        </div>
      ) : (
      <div
        className="flex items-end justify-center gap-2 w-full"
        style={{ position: 'relative', height: 'auto', minHeight: 44, background: 'transparent' }}
      >
        {enableImageAttach && (
          <>
            <button
              type="button"
              onClick={handleAttachClick}
              disabled={disabled || recordingMode}
              className="w-10 h-10 rounded-lg flex items-center justify-center shrink-0 transition-colors"
              style={{
                color: imagePreview ? 'var(--accent-hi)' : 'var(--text-3)',
                background: 'transparent',
              }}
              onMouseEnter={e => { e.currentTarget.style.background = 'var(--surface-3)' }}
              onMouseLeave={e => { e.currentTarget.style.background = 'transparent' }}
              title={t('chat.attachImage')}
            >
              <PaperclipIcon />
            </button>
            <input
              ref={fileInputRef}
              type="file"
              /* accept attribute uses an exclusion pattern via MIME types
                 rather than an allowlist — the server's extension
                 blacklist + magic-byte check is the real gate. Keeping
                 accept="*" lets users pick documents, archives, media,
                 etc. from the native picker. */
              accept="*"
              className="hidden"
              onChange={handleFileChange}
            />
          </>
        )}

        <MessageInput
          ref={inputRef}
          // Disable (not hide) during recording: the input stays in flex
          // flow under the HoldToRecord overlay so the row's geometry
          // doesn't reshuffle when the state flips. `disabled` blocks
          // keystrokes that would otherwise land on a hidden focus.
          disabled={disabled || recordingMode}
          placeholder={resolvedPlaceholder}
          className={inputClassName ?? 'flex-1 rounded-xl text-sm outline-none transition-all'}
          style={inputStyle ?? {
            background: 'var(--surface-2)',
            border: '1px solid var(--border-md)',
            color: 'var(--text-1)',
            padding: '11px 14px',
            minHeight: 44,
            fontFamily: 'var(--font-ui)',
          }}
          onFocus={e => {
            if (!disabled) {
              e.target.style.borderColor = 'var(--accent)'
              e.target.style.boxShadow = '0 0 0 3px var(--accent-lo)'
            }
            onInputFocus?.(e)
            ensureInputVisibleOnFocus(e.target)
          }}
          onBlur={e => {
            e.target.style.borderColor = 'var(--border-md)'
            e.target.style.boxShadow = 'none'
          }}
          onTypingStart={onTypingStart}
          onTypingStop={onTypingStop}
          onEmptyChange={handleEmptyChange}
          onValueChange={onValueChange}
          onEscape={(e) => { if (editingMessage) { e.preventDefault(); onCancelEdit?.() } }}
        />

        {editingMessage ? (
          <button
            type="submit"
            disabled={disabled}
            className="w-10 h-10 rounded-xl flex items-center justify-center text-white shrink-0 transition-all hover:opacity-90 active:scale-95 disabled:opacity-30"
            style={{ background: 'var(--online)' }}
            title={t('chat.sendRecording')}
          >
            <CheckIcon />
          </button>
        ) : showSendButton ? (
          <button
            ref={sendButtonRef}
            type="submit"
            disabled={disabled}
            onClick={(e) => {
              // Long-press already surfaced the menu — swallow the click
              // so the form doesn't also submit.
              if (longPressFiredRef.current) {
                e.preventDefault()
                e.stopPropagation()
                longPressFiredRef.current = false
              }
            }}
            onContextMenu={onRequestSchedule ? (e) => { e.preventDefault(); openSendMenu() } : undefined}
            onPointerDown={onRequestSchedule ? (e) => {
              if (disabled) return
              longPressFiredRef.current = false
              longPressOriginRef.current = { x: e.clientX, y: e.clientY }
              longPressTimerRef.current = setTimeout(() => {
                longPressFiredRef.current = true
                openSendMenu()
              }, SEND_LONG_PRESS_MS)
            } : undefined}
            onPointerMove={onRequestSchedule ? (e) => {
              if (!longPressTimerRef.current || !longPressOriginRef.current) return
              const dx = e.clientX - longPressOriginRef.current.x
              const dy = e.clientY - longPressOriginRef.current.y
              if (Math.hypot(dx, dy) > SEND_MOVE_THRESHOLD) cancelLongPress()
            } : undefined}
            onPointerUp={onRequestSchedule ? cancelLongPress : undefined}
            onPointerCancel={onRequestSchedule ? cancelLongPress : undefined}
            onPointerLeave={onRequestSchedule ? cancelLongPress : undefined}
            className="w-10 h-10 rounded-xl flex items-center justify-center text-white shrink-0 transition-all hover:opacity-90 active:scale-95 disabled:opacity-30"
            style={{ background: 'var(--accent)', touchAction: 'manipulation' }}
            title={onRequestSchedule ? 'Отправить (долгое нажатие — запланировать)' : undefined}
          >
            <SendIcon />
          </button>
        ) : (enableVoice || enableVideoNote) ? (
          <HoldToRecord
            onVoiceSend={enableVoice ? handleVoiceSend : () => {}}
            onVideoSend={enableVideoNote ? handleVideoSend : () => {}}
            onOpenFullscreenVideo={enableVideoNote ? onOpenFullscreenVideo : undefined}
            disabled={disabled}
            onRecordingChange={setIsRecording}
          />
        ) : (
          // Voice/video disabled AND no text/image: render a no-op grey send so
          // the row keeps its right-edge alignment.
          <button
            type="button"
            disabled
            className="w-10 h-10 rounded-xl flex items-center justify-center shrink-0 opacity-30"
            style={{ background: 'var(--surface-2)', color: 'var(--text-3)' }}
            aria-hidden
          >
            <SendIcon />
          </button>
        )}
      </div>
      )}

      {/* Edit-mode hint shows only when caller didn't supply its own preview. */}
      {editingMessage && !renderEditPreview && (
        <p style={{ fontSize: 11, color: 'var(--text-3)', textAlign: 'center', marginTop: -4 }}>
          ✎ Editing — press Esc to cancel
        </p>
      )}

      {/* Scheduled-messages affix — visible when the current chat has
          pending queued rows. Sits above the composer so it's always
          reachable without blocking text entry. Tap opens the list. */}
      {scheduledCount > 0 && onOpenScheduled && !recordingMode && (
        <motion.button
          type="button"
          onClick={onOpenScheduled}
          initial={{ opacity: 0, y: 4 }}
          animate={{ opacity: 1, y: 0 }}
          whileTap={{ scale: 0.97 }}
          className="flex items-center gap-1.5 rounded-full px-2.5 py-1 self-start"
          style={{
            background: 'rgba(91,124,246,0.12)',
            border: '1px solid rgba(91,124,246,0.28)',
            color: 'var(--accent-hi)',
            fontSize: 11,
            fontWeight: 600,
            fontFamily: 'var(--font-ui)',
            WebkitTapHighlightColor: 'transparent',
          }}
          title="Отложенные сообщения"
        >
          <ClockIcon size={12} />
          {scheduledCount === 1 ? '1 запланировано' : `${scheduledCount} запланировано`}
        </motion.button>
      )}

      <AnimatePresence>
        {menuAnchor && (
          <SendPopover
            anchor={menuAnchor}
            onClose={() => setMenuAnchor(null)}
            onScheduleLater={handleScheduleLater}
          />
        )}
      </AnimatePresence>
    </form>
  )
})

export default UnifiedComposer
