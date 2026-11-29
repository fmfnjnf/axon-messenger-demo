// FullImageModal — premium fullscreen viewer for chat images.
//
// Opens from a MessageBubble thumbnail with a Framer layoutId-driven
// morph (image "grows" out of the bubble into fullscreen), backdrop
// fades in independently. Drag-down-to-dismiss gesture closes it on
// mobile — past a small velocity/distance threshold we run the close
// animation; under it, the image springs back to centre.
//
// Portal'd to <body> so it escapes any ancestor overflow/transform
// stacking context in the chat tree. Safe-area insets respected on
// both top (iOS Dynamic Island / notch) and bottom (home indicator)
// so the action bar doesn't hide behind the system UI.
//
// Props:
//   blobUrl      — required. The already-loaded blob URL from the bubble's
//                  useFileBlob. Passing it in (instead of re-fetching here)
//                  means the image renders on the first paint — otherwise
//                  the user sees a black frame while the modal fetches the
//                  same bytes the bubble already has.
//   url          — auth-gated /uploads/... path — used by Save to stream
//                  a true download through the server's Content-Disposition
//                  path (blob URLs can't carry the attachment filename).
//   senderName   — shown in the top bar
//   createdAt    — ISO string; rendered locale-aware below the name
//   isMine       — gates the Delete affordance
//   layoutId     — must match the motion.img in the source bubble; when
//                  they share an id, Framer animates between them.
//   onClose
//   onForward    — optional; hides the button if absent
//   onDelete     — optional; when present AND isMine, shows the Delete button

import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { motion, AnimatePresence, useMotionValue, useTransform, animate } from 'framer-motion'
import { useTranslation } from 'react-i18next'
import { downloadFile } from '../api/files'

// Drag thresholds: either a big offset OR a fast downward flick triggers
// a dismiss. Matching iOS sheet dismissal feel.
const DISMISS_OFFSET_PX    = 140
const DISMISS_VELOCITY_PX  = 900

// Zoom config — Telegram / iOS Photos style. Double-tap toggles between
// fit (1×) and ZOOM_LEVEL (2.5×). Pinch is bounded to MAX_ZOOM. The tap
// classifier: a pointer-down → up moving < TAP_MAX_MOVE within
// TAP_MAX_TIME_MS counts as a tap; two such taps within DOUBLE_TAP_MS at
// < DOUBLE_TAP_DIST is a double-tap. Single taps fire on a DOUBLE_TAP_MS
// timer so a follow-up tap can promote the gesture to a zoom toggle
// before the chrome toggle commits.
const MIN_ZOOM          = 1
const ZOOM_LEVEL        = 2.5
const MAX_ZOOM          = 4
const TAP_MAX_MOVE      = 8
const TAP_MAX_TIME_MS   = 280
const DOUBLE_TAP_MS     = 280
const DOUBLE_TAP_DIST   = 30
const ZOOM_EPSILON      = 1.05
const ZOOM_SPRING       = { type: 'spring', stiffness: 300, damping: 30 }

function IconBack() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <polyline points="15 18 9 12 15 6" />
    </svg>
  )
}
function IconDownload() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M12 3v13M5 14l7 7 7-7" />
      <path d="M3 21h18" />
    </svg>
  )
}
function IconForward() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <polyline points="15 17 20 12 15 7" />
      <path d="M4 18v-2a4 4 0 0 1 4-4h12" />
    </svg>
  )
}
function IconTrash() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <polyline points="3 6 5 6 21 6" />
      <path d="M19 6l-1 14a2 2 0 01-2 2H8a2 2 0 01-2-2L5 6" />
      <path d="M10 11v6M14 11v6" />
      <path d="M9 6V4a1 1 0 011-1h4a1 1 0 011 1v2" />
    </svg>
  )
}

function ActionButton({ label, onClick, tone = 'default' }) {
  const isDanger = tone === 'danger'
  return (
    <button
      type="button"
      onClick={onClick}
      title={label}
      aria-label={label}
      className="flex flex-col items-center justify-center gap-1 rounded-2xl transition-colors active:scale-95"
      style={{
        width: 56,
        height: 56,
        background: 'rgba(255,255,255,0.08)',
        color: isDanger ? '#ff6b6b' : '#fff',
        border: '1px solid rgba(255,255,255,0.08)',
        backdropFilter: 'blur(10px)',
        WebkitBackdropFilter: 'blur(10px)',
      }}
      onMouseEnter={e => { e.currentTarget.style.background = 'rgba(255,255,255,0.14)' }}
      onMouseLeave={e => { e.currentTarget.style.background = 'rgba(255,255,255,0.08)' }}
    >
      {/* Icon placed by caller via children */}
    </button>
  )
}
void ActionButton  // kept for potential future use; actions below are inline

function formatDateLabel(iso, lang) {
  if (!iso) return ''
  try {
    return new Date(iso).toLocaleString(lang || 'en', {
      day: 'numeric', month: 'long',
      hour: '2-digit', minute: '2-digit',
    })
  } catch { return '' }
}

export default function FullImageModal({
  blobUrl,
  url,
  senderName,
  createdAt,
  isMine,
  layoutId,
  onClose,
  onForward,
  onDelete,
}) {
  const { t, i18n } = useTranslation()

  // ── Transform motion values ─────────────────────────────────────────
  // x / y / scale drive the image's CSS transform. Pinch writes scale and
  // (after recentre) x / y; pan writes x / y; dismiss-drag writes y; all
  // of them animate via framer's `animate()` on release for a spring
  // settle. Backdrop opacity reads y AND scale — it dims with the
  // dismiss drag at scale 1, but holds at full opacity when zoomed
  // (panning a zoomed image shouldn't dim the room).
  const x     = useMotionValue(0)
  const y     = useMotionValue(0)
  const scale = useMotionValue(1)

  const backdropOpacity = useTransform([y, scale], ([yV, sV]) => {
    if (sV > 1.001) return 1
    return Math.max(0, 1 - Math.abs(yV) / 260)
  })

  const [closing, setClosing] = useState(false)
  // Tap-on-photo toggles the header + footer chrome so nothing covers
  // the image when the user wants to inspect it, and a second tap
  // brings the action bar back. Matches the Telegram / Photos idiom.
  const [chromeVisible, setChromeVisible] = useState(true)

  // ── Pointer / gesture state ─────────────────────────────────────────
  // pointersRef tracks every active pointer on the image so we can detect
  // pinch (size === 2). The other refs hold the snapshot taken at gesture
  // start so we can compute deltas without re-render churn. tapTimerRef
  // defers the chrome toggle by DOUBLE_TAP_MS so a second tap can promote
  // the gesture to a zoom toggle instead of toggling chrome.
  const imgRef           = useRef(null)
  const pointersRef      = useRef(new Map())
  const pinchStartRef    = useRef(null)
  const panStartRef      = useRef(null)
  const dismissStartRef  = useRef(null)
  const tapMetaRef       = useRef(null)
  const lastTapRef       = useRef({ t: 0, x: 0, y: 0 })
  const tapTimerRef      = useRef(null)

  const handleClose = () => {
    if (closing) return
    // Reset transforms instantly so the layoutId morph back to the source
    // bubble starts from a fit-sized image, not a zoomed one. Without
    // this, a zoomed dismiss runs two simultaneous transitions
    // (transform-scale + layoutId-resize) that overshoot and land
    // off-centre on the bubble.
    x.set(0); y.set(0); scale.set(1)
    setClosing(true)
    setTimeout(onClose, 220)
  }

  // ESC to close — standard modal keybinding. iOS users usually swipe;
  // desktop users expect Esc.
  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') handleClose() }
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('keydown', onKey)
      if (tapTimerRef.current) clearTimeout(tapTimerRef.current)
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Clamp pan offset (px, py) so the scaled image cannot fly fully off
  // the screen. offsetWidth / offsetHeight read the pre-transform layout;
  // multiplying by `sc` gives the post-zoom rendered footprint. When the
  // scaled axis is ≤ viewport on a side, overflow is 0 and the image
  // stays centred on that axis.
  const clampPan = (px, py, sc) => {
    const img = imgRef.current
    if (!img) return { x: px, y: py }
    const w  = img.offsetWidth
    const h  = img.offsetHeight
    const vw = window.innerWidth
    const vh = window.innerHeight
    const overflowX = Math.max(0, (w * sc - vw) / 2)
    const overflowY = Math.max(0, (h * sc - vh) / 2)
    return {
      x: Math.max(-overflowX, Math.min(overflowX, px)),
      y: Math.max(-overflowY, Math.min(overflowY, py)),
    }
  }

  const animateReset = () => {
    animate(scale, MIN_ZOOM, ZOOM_SPRING)
    animate(x, 0, ZOOM_SPRING)
    animate(y, 0, ZOOM_SPRING)
  }

  // Animate to (sc, originClient): zoom around the client-space point so
  // it stays under the user's finger after the scale change. Image's
  // transform-origin is "center center" — the offset needed to keep
  // `originClient` fixed equals (centre − origin) × (newScale − 1).
  const animateZoomTo = (sc, originClient) => {
    const img = imgRef.current
    let tx = 0, ty = 0
    if (img && originClient) {
      const r  = img.getBoundingClientRect()
      const cx = r.left + r.width  / 2
      const cy = r.top  + r.height / 2
      tx = (cx - originClient.x) * (sc - 1)
      ty = (cy - originClient.y) * (sc - 1)
    }
    const clamped = clampPan(tx, ty, sc)
    animate(scale, sc, ZOOM_SPRING)
    animate(x, clamped.x, ZOOM_SPRING)
    animate(y, clamped.y, ZOOM_SPRING)
  }

  const handlePointerDown = (e) => {
    e.currentTarget.setPointerCapture?.(e.pointerId)
    pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
    const pts = Array.from(pointersRef.current.values())

    if (pts.length === 2) {
      // Second finger landed — promote unambiguously to a pinch. Cancel
      // any tap / pan / dismiss tracking from the first pointer.
      tapMetaRef.current      = null
      panStartRef.current     = null
      dismissStartRef.current = null
      const dx = pts[1].x - pts[0].x
      const dy = pts[1].y - pts[0].y
      pinchStartRef.current = {
        distance: Math.max(1, Math.hypot(dx, dy)),
        scale:    scale.get(),
      }
    } else if (pts.length === 1) {
      // First finger — could be tap, double-tap, pan (if zoomed), or
      // dismiss-drag (if at scale 1). Record start state for all paths.
      tapMetaRef.current = {
        startX: e.clientX,
        startY: e.clientY,
        startT: performance.now(),
        moved:  false,
      }
      if (scale.get() > ZOOM_EPSILON) {
        panStartRef.current = {
          startX:   e.clientX,
          startY:   e.clientY,
          initialX: x.get(),
          initialY: y.get(),
        }
        dismissStartRef.current = null
      } else {
        dismissStartRef.current = {
          startX: e.clientX,
          startY: e.clientY,
          startT: performance.now(),
        }
        panStartRef.current = null
      }
    }
  }

  const handlePointerMove = (e) => {
    if (!pointersRef.current.has(e.pointerId)) return
    pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
    const pts = Array.from(pointersRef.current.values())

    if (pts.length === 2 && pinchStartRef.current) {
      const dx       = pts[1].x - pts[0].x
      const dy       = pts[1].y - pts[0].y
      const dist     = Math.hypot(dx, dy)
      const ratio    = dist / pinchStartRef.current.distance
      const newScale = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, pinchStartRef.current.scale * ratio))
      scale.set(newScale)
      // Re-clamp current pan to the new scale's overflow band so the
      // image stays anchored as it shrinks back toward fit.
      const clamped = clampPan(x.get(), y.get(), newScale)
      x.set(clamped.x)
      y.set(clamped.y)
      return
    }

    if (pts.length !== 1) return

    const meta = tapMetaRef.current
    if (meta) {
      const dx = e.clientX - meta.startX
      const dy = e.clientY - meta.startY
      if (Math.hypot(dx, dy) > TAP_MAX_MOVE) meta.moved = true
    }

    if (panStartRef.current) {
      const ps = panStartRef.current
      const newX = ps.initialX + (e.clientX - ps.startX)
      const newY = ps.initialY + (e.clientY - ps.startY)
      const clamped = clampPan(newX, newY, scale.get())
      x.set(clamped.x)
      y.set(clamped.y)
    } else if (dismissStartRef.current) {
      const ds = dismissStartRef.current
      const dY = e.clientY - ds.startY
      // Asymmetric elastic: 1× downward (the dismiss direction), 0.3×
      // upward, 0.2× horizontal — visibly draggable but doesn't fight
      // the user out of the photo on accidental motion.
      y.set(dY > 0 ? dY : dY * 0.3)
      x.set((e.clientX - ds.startX) * 0.2)
    }
  }

  const handlePointerUp = (e) => {
    pointersRef.current.delete(e.pointerId)
    const pts = Array.from(pointersRef.current.values())

    // ── End-of-pinch ──────────────────────────────────────────────────
    if (pinchStartRef.current && pts.length < 2) {
      pinchStartRef.current = null
      const sc = scale.get()
      if (sc < ZOOM_EPSILON) {
        animateReset()
      } else {
        const clamped = clampPan(x.get(), y.get(), sc)
        animate(x, clamped.x, ZOOM_SPRING)
        animate(y, clamped.y, ZOOM_SPRING)
      }
      // Pinch eats the gesture — don't fall through to tap / dismiss.
      tapMetaRef.current      = null
      panStartRef.current     = null
      dismissStartRef.current = null
      return
    }

    if (pts.length !== 0) return

    const now   = performance.now()
    const meta  = tapMetaRef.current
    const isTap = meta && !meta.moved && (now - meta.startT) < TAP_MAX_TIME_MS

    // ── End-of-pan ────────────────────────────────────────────────────
    if (panStartRef.current) {
      panStartRef.current = null
      const clamped = clampPan(x.get(), y.get(), scale.get())
      animate(x, clamped.x, ZOOM_SPRING)
      animate(y, clamped.y, ZOOM_SPRING)
    }

    // ── End-of-dismiss-drag ───────────────────────────────────────────
    if (dismissStartRef.current && !isTap) {
      const ds   = dismissStartRef.current
      const dY   = e.clientY - ds.startY
      const dt   = now - ds.startT
      const velY = dt > 0 ? (dY / dt) * 1000 : 0
      if (dY > DISMISS_OFFSET_PX || velY > DISMISS_VELOCITY_PX) {
        dismissStartRef.current = null
        tapMetaRef.current      = null
        handleClose()
        return
      }
      animate(x, 0, ZOOM_SPRING)
      animate(y, 0, ZOOM_SPRING)
    }
    dismissStartRef.current = null

    // ── Tap / double-tap classification ───────────────────────────────
    if (isTap && meta) {
      const lt      = lastTapRef.current
      const tapDist = Math.hypot(meta.startX - lt.x, meta.startY - lt.y)
      const tapDt   = now - lt.t
      if (tapDt < DOUBLE_TAP_MS && tapDist < DOUBLE_TAP_DIST) {
        // Double-tap → toggle zoom around the tap point.
        if (tapTimerRef.current) {
          clearTimeout(tapTimerRef.current)
          tapTimerRef.current = null
        }
        lastTapRef.current = { t: 0, x: 0, y: 0 }
        if (scale.get() > ZOOM_EPSILON) {
          animateReset()
        } else {
          animateZoomTo(ZOOM_LEVEL, { x: meta.startX, y: meta.startY })
        }
      } else {
        // Single tap — defer chrome toggle so a follow-up tap inside
        // DOUBLE_TAP_MS can upgrade the gesture to a double-tap zoom.
        lastTapRef.current = { t: now, x: meta.startX, y: meta.startY }
        if (tapTimerRef.current) clearTimeout(tapTimerRef.current)
        tapTimerRef.current = setTimeout(() => {
          tapTimerRef.current = null
          lastTapRef.current  = { t: 0, x: 0, y: 0 }
          setChromeVisible(v => !v)
        }, DOUBLE_TAP_MS)
      }
    }
    tapMetaRef.current = null
  }

  const handlePointerCancel = (e) => {
    pointersRef.current.delete(e.pointerId)
    if (pointersRef.current.size === 0) {
      pinchStartRef.current   = null
      panStartRef.current     = null
      dismissStartRef.current = null
      tapMetaRef.current      = null
    }
  }

  // Backdrop tap. At fit (scale ≈ 1) closes the modal. While zoomed it
  // resets to fit instead — Telegram / iOS Photos idiom; closing a
  // zoomed image with one tap feels destructive ("I just wanted to
  // un-zoom"). User can always tap again to close, or swipe down.
  const handleBackdropClick = () => {
    if (scale.get() > ZOOM_EPSILON) animateReset()
    else handleClose()
  }

  const handleSave = () => {
    // downloadFile uses the server's ?download=true path which sets
    // Content-Disposition: attachment. Works for blob-URLs implicitly
    // because we pass the original relative URL, not the blob.
    downloadFile(url).catch(() => {})
  }

  const handleForward = () => {
    if (!onForward) return
    onForward()
    handleClose()
  }

  const handleDelete = () => {
    if (!onDelete) return
    onDelete()
    handleClose()
  }

  return createPortal(
    <AnimatePresence>
      {!closing && (
        <motion.div
          key="fim-root"
          className="fixed inset-0"
          style={{ zIndex: 9999 }}
          initial={{ pointerEvents: 'auto' }}
          animate={{ pointerEvents: 'auto' }}
          exit={{ pointerEvents: 'none' }}
        >
          {/* Deep-black backdrop. Near-opaque so the only light source
              in the frame is the photo itself. Fades with drag so the
              photo appears to lift off the screen toward the user.
              z-index 0 keeps it strictly below the image layer. */}
          <motion.div
            key="fim-backdrop"
            className="absolute inset-0"
            style={{ background: 'rgba(0,0,0,0.96)', opacity: backdropOpacity, zIndex: 0 }}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.22 }}
            onClick={handleBackdropClick}
          />

          {/* Image layer — wrapped in an absolutely-positioned centering
              container so it gets its own z-index above the backdrop.
              Without an explicit layer, the positioned backdrop would
              paint on top of the static img in normal stacking order. */}
          <div
            className="absolute inset-0 flex items-center justify-center"
            style={{ zIndex: 1, pointerEvents: 'none' }}
          >
            <motion.img
              ref={imgRef}
              key="fim-img"
              layoutId={layoutId}
              src={blobUrl || undefined}
              alt=""
              // Custom gesture pipeline — see handlePointerDown/Move/Up
              // above. Pinch zoom (2 fingers), double-tap zoom toggle,
              // 1-finger pan when zoomed, 1-finger swipe-down to dismiss
              // when at fit. Single tap toggles chrome (deferred so a
              // double-tap can promote it to a zoom toggle first).
              onPointerDown={handlePointerDown}
              onPointerMove={handlePointerMove}
              onPointerUp={handlePointerUp}
              onPointerCancel={handlePointerCancel}
              style={{
                x, y, scale,
                maxWidth:  '100vw',
                maxHeight: '100dvh',
                objectFit: 'contain',
                // Block native pinch-zoom + scroll so our pointer pipeline
                // owns every gesture on the image. Without this, iOS
                // Safari hijacks two-finger pinch to scale the document,
                // and our element-level scale never sees the gesture.
                touchAction: 'none',
                cursor: 'grab',
                userSelect: 'none',
                WebkitUserDrag: 'none',
                WebkitTouchCallout: 'none',
                pointerEvents: 'auto',
                transformOrigin: 'center center',
                // Hint the compositor that this layer changes transform
                // every frame during pinch / pan — avoids per-frame layer
                // re-creation on Safari at high zoom levels.
                willChange: 'transform',
              }}
              className="block select-none"
              draggable={false}
              transition={{ type: 'spring', stiffness: 300, damping: 30 }}
            />
          </div>

          {/* Header — blur plate with Back + sender + date. Safe-area
              aware on top (notch/Dynamic Island). pointer-events are
              off on the wrapper so taps between controls fall through
              to the backdrop for quick-dismiss. z-index 2 keeps the
              header above the image layer. */}
          <motion.div
            key="fim-header"
            className="absolute top-0 left-0 right-0 flex items-center gap-3 px-3"
            style={{
              height: 56,
              background: 'rgba(10,12,18,0.55)',
              backdropFilter: 'blur(20px) saturate(1.2)',
              WebkitBackdropFilter: 'blur(20px) saturate(1.2)',
              borderBottom: '1px solid rgba(255,255,255,0.06)',
              pointerEvents: 'none',
              zIndex: 2,
            }}
            initial={{ opacity: 0, y: -8 }}
            animate={{
              opacity: chromeVisible ? 1 : 0,
              y:       chromeVisible ? 0 : -8,
            }}
            exit={{ opacity: 0, y: -8 }}
            transition={{ duration: 0.22, ease: [0.2, 0.8, 0.2, 1] }}
            aria-hidden={!chromeVisible}
          >
            <button
              type="button"
              onClick={handleClose}
              aria-label={t('chat.cancel', { defaultValue: 'Закрыть' })}
              tabIndex={chromeVisible ? 0 : -1}
              className="w-10 h-10 flex items-center justify-center rounded-xl transition-colors"
              style={{
                color: '#fff',
                background: 'rgba(255,255,255,0.08)',
                border: '1px solid rgba(255,255,255,0.08)',
                // Hidden chrome must not intercept taps — otherwise a blind
                // tap in the top-left corner would fire Close when the user
                // meant to toggle chrome back on.
                pointerEvents: chromeVisible ? 'auto' : 'none',
              }}
              onMouseEnter={e => { e.currentTarget.style.background = 'rgba(255,255,255,0.14)' }}
              onMouseLeave={e => { e.currentTarget.style.background = 'rgba(255,255,255,0.08)' }}
            >
              <IconBack />
            </button>

            <div className="flex-1 min-w-0" style={{ pointerEvents: 'none' }}>
              {senderName && (
                <p className="truncate" style={{ color: '#fff', fontSize: 14, fontWeight: 600, lineHeight: 1.2 }}>
                  {senderName}
                </p>
              )}
              {createdAt && (
                <p style={{ color: 'rgba(255,255,255,0.6)', fontSize: 11, lineHeight: 1.3 }}>
                  {formatDateLabel(createdAt, i18n.language)}
                </p>
              )}
            </div>
          </motion.div>

          {/* Footer — Save / Forward / Delete. Safe-area aware on the
              bottom (home indicator). Delete only when the photo is
              mine AND the parent passed onDelete. z-index matches the
              header so both chrome layers sit above the image. */}
          <motion.div
            key="fim-footer"
            className="absolute bottom-0 left-0 right-0 flex items-center justify-center gap-3 px-5"
            style={{
              paddingTop: 12,
              paddingBottom: 16,
              background: 'linear-gradient(to top, rgba(0,0,0,0.75), rgba(0,0,0,0))',
              pointerEvents: 'none',
              zIndex: 2,
            }}
            initial={{ opacity: 0, y: 12 }}
            animate={{
              opacity: chromeVisible ? 1 : 0,
              y:       chromeVisible ? 0 : 12,
            }}
            exit={{ opacity: 0, y: 12 }}
            transition={{ duration: 0.22, ease: [0.2, 0.8, 0.2, 1] }}
            aria-hidden={!chromeVisible}
          >
            <FooterButton
              label={t('chat.downloadImage', { defaultValue: 'Сохранить' })}
              icon={<IconDownload />}
              onClick={handleSave}
              interactive={chromeVisible}
            />
            {onForward && (
              <FooterButton
                label={t('message.forward')}
                icon={<IconForward />}
                onClick={handleForward}
                interactive={chromeVisible}
              />
            )}
            {isMine && onDelete && (
              <FooterButton
                label={t('chat.delete', { defaultValue: 'Удалить' })}
                icon={<IconTrash />}
                onClick={handleDelete}
                tone="danger"
                interactive={chromeVisible}
              />
            )}
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>,
    document.body,
  )
}

// Footer action — glass pill with icon + label underneath. Big enough
// for a thumb to hit on mobile (56×56) but compact enough that three
// fit comfortably at the bottom of a portrait iPhone screen.
function FooterButton({ label, icon, onClick, tone = 'default', interactive = true }) {
  const isDanger = tone === 'danger'
  return (
    <button
      type="button"
      onClick={onClick}
      title={label}
      aria-label={label}
      tabIndex={interactive ? 0 : -1}
      className="flex flex-col items-center justify-center gap-1 rounded-2xl transition-all active:scale-95"
      style={{
        minWidth: 72,
        padding: '10px 14px',
        background: 'rgba(255,255,255,0.1)',
        color: isDanger ? '#ff7a7a' : '#fff',
        border: '1px solid rgba(255,255,255,0.1)',
        backdropFilter: 'blur(14px)',
        WebkitBackdropFilter: 'blur(14px)',
        // Flipped to 'none' by the parent when chrome is hidden so a blind
        // tap through the footer zone doesn't fire a destructive action
        // while the buttons are fading out.
        pointerEvents: interactive ? 'auto' : 'none',
      }}
      onMouseEnter={e => { e.currentTarget.style.background = 'rgba(255,255,255,0.18)' }}
      onMouseLeave={e => { e.currentTarget.style.background = 'rgba(255,255,255,0.1)' }}
    >
      {icon}
      <span style={{ fontSize: 11, fontWeight: 600, letterSpacing: '0.01em' }}>
        {label}
      </span>
    </button>
  )
}
