import { useRef, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { useNavigate, useLocation } from 'react-router-dom'
import { useMediaPlayer } from '../context/MediaPlayerContext'
import { cycleRate, saveRate, formatRate } from '../utils/playbackRate'

// Tap anywhere on the panel body (outside the action buttons) → scroll the
// origin chat/channel view to the currently-playing message. If the user
// isn't on the origin route yet, navigate there first and keep retrying
// the scroll for up to ~3s while the destination mounts + paginates in.
function scrollToCurrentMessage(id) {
  if (id == null) return
  const key = String(id)
  // The message-id in the global player store might be a raw id (DM / channel
  // chat message) or prefixed ("post-<id>" for channel-feed posts, "fwd-post-
  // <id>" for forwarded cards). Try each selector shape.
  const stripped = key.replace(/^post-/, '').replace(/^fwd-post-/, '')
  const selectors = [
    `[data-message-id="${CSS.escape(key)}"]`,
    `[data-post-id="${CSS.escape(stripped)}"]`,
    `[data-message-id="${CSS.escape(stripped)}"]`,
  ]
  let attempts = 0
  const tick = () => {
    for (const sel of selectors) {
      const el = document.querySelector(sel)
      if (el) {
        el.scrollIntoView({ behavior: 'smooth', block: 'center' })
        el.classList.add('msg-highlight')
        setTimeout(() => el.classList.remove('msg-highlight'), 2000)
        return true
      }
    }
    return false
  }
  if (tick()) return
  const iv = setInterval(() => {
    attempts += 1
    if (tick() || attempts > 20) clearInterval(iv)
  }, 150)
}

// Sticky top panel that surfaces whatever voice / video note is currently
// playing. Sits in normal flex flow (below the app Header) so the route
// content stays accessible — nothing below it gets covered.
//
// To avoid the "page jumps" feeling a bare sticky mount produces, BOTH the
// container height AND the inner translate animate in lockstep: the flex
// container grows smoothly from 0 → content-height while the panel slides
// down from y:-56 → 0. Everything below moves as one continuous motion
// rather than teleporting 56px.
export default function MediaHeader() {
  const { current, requestToggle, requestRate, requestClose, requestSeek } = useMediaPlayer()
  const navigate = useNavigate()
  const { pathname } = useLocation()

  // Scrub state for the bottom progress line. `isLineHovered` powers
  // the desktop-style "thumb appears on hover" affordance; on touch
  // the dragging flag takes over so the thumb shows up the moment the
  // finger lands. The drag itself runs off a ref so pointermove writes
  // don't churn re-renders any faster than React's batching needs.
  const [isLineHovered,  setIsLineHovered]  = useState(false)
  const [isLineDragging, setIsLineDragging] = useState(false)
  const lineDragRef = useRef(null)  // { left, width, pointerId }

  const handleLineDown = (e) => {
    // Don't bubble into handlePanelClick (which scrolls the chat) — the
    // scrub gesture and the panel-click intent are mutually exclusive.
    e.stopPropagation()
    if (!current) return
    const rect = e.currentTarget.getBoundingClientRect()
    lineDragRef.current = { left: rect.left, width: rect.width, pointerId: e.pointerId }
    setIsLineDragging(true)
    try { e.currentTarget.setPointerCapture(e.pointerId) } catch { /* ignore */ }
    requestSeek(Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width)))
  }

  const handleLineMove = (e) => {
    const ds = lineDragRef.current
    if (!ds || ds.pointerId !== e.pointerId) return
    requestSeek(Math.max(0, Math.min(1, (e.clientX - ds.left) / ds.width)))
  }

  const handleLineUp = (e) => {
    const ds = lineDragRef.current
    if (!ds || ds.pointerId !== e.pointerId) return
    try { e.currentTarget.releasePointerCapture(e.pointerId) } catch { /* ignore */ }
    lineDragRef.current = null
    setIsLineDragging(false)
  }

  const handlePanelClick = () => {
    if (!current) return
    const target = current.contextPath
    // If we're already on the origin route, just scroll. Otherwise navigate
    // there and let the retry loop pick the element up once the chat mounts.
    if (target && pathname !== target) navigate(target)
    scrollToCurrentMessage(current.id)
  }

  return (
    <AnimatePresence initial={false}>
      {current && (
        <motion.div
          key="media-header"
          initial={{ height: 0, opacity: 0 }}
          animate={{ height: 'auto', opacity: 1 }}
          exit={{ height: 0, opacity: 0 }}
          transition={{ type: 'spring', stiffness: 300, damping: 30 }}
          style={{
            position: 'sticky',
            top: 0,
            zIndex: 40,
            width: '100%',
            flexShrink: 0,
            overflow: 'hidden',
          }}
        >
        <motion.div
          initial={{ y: -56 }}
          animate={{ y: 0 }}
          exit={{ y: -56 }}
          transition={{ type: 'spring', stiffness: 300, damping: 30 }}
          style={{
            background: 'rgba(15, 22, 38, 0.72)',
            backdropFilter:        'blur(14px) saturate(1.3)',
            WebkitBackdropFilter:  'blur(14px) saturate(1.3)',
            borderBottom: '1px solid rgba(255,255,255,0.08)',
            boxShadow: '0 6px 24px rgba(0,0,0,0.28)',
          }}
        >
          <div
            className="flex items-center gap-3 px-3 py-2.5 cursor-pointer"
            style={{ minHeight: 54 }}
            onClick={handlePanelClick}
            role="button"
            tabIndex={0}
            onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); handlePanelClick() } }}
          >
            {/* Play / Pause */}
            <button
              type="button"
              onClick={(e) => { e.stopPropagation(); requestToggle() }}
              className="w-9 h-9 rounded-full flex items-center justify-center shrink-0 transition-opacity hover:opacity-85 active:scale-95"
              style={{
                background: 'var(--accent)',
                color: '#fff',
                border: 'none',
                cursor: 'pointer',
                boxShadow: '0 4px 14px var(--accent-glow, rgba(91,124,246,0.45))',
              }}
              aria-label={current.isPlaying ? 'Pause' : 'Play'}
            >
              {current.isPlaying ? (
                <svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor">
                  <rect x="5"  y="3" width="5" height="18" rx="1.5" />
                  <rect x="14" y="3" width="5" height="18" rx="1.5" />
                </svg>
              ) : (
                <svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor" style={{ marginLeft: 2 }}>
                  <path d="M7 4v16l13-8z" />
                </svg>
              )}
            </button>

            {/* Primary label prefers the chat/channel title (shown as
                "Чат <name>") over the individual sender — makes forwarded
                posts and system messages readable instead of "Unknown", and
                tells the user at a glance where playback will scroll to. */}
            <div className="flex flex-col min-w-0 flex-1">
              <span
                className="truncate"
                style={{
                  color: 'var(--text-1)',
                  fontSize: 14,
                  fontWeight: 700,
                  letterSpacing: '-0.01em',
                  fontFamily: 'var(--font-display, inherit)',
                  lineHeight: 1.25,
                }}
              >
                {current.chatTitle
                  ? `Чат ${current.chatTitle}`
                  : current.senderName || 'Unknown'}
              </span>
              <span style={{ color: 'var(--text-3)', fontSize: 11, lineHeight: 1.2 }}>
                {current.kind === 'video' ? 'Видеосообщение' : 'Голосовое сообщение'}
              </span>
            </div>

            {/* Speed cycle */}
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation()
                const next = cycleRate(current.rate || 1)
                requestRate(next)
                saveRate(next)
              }}
              className="flex items-center justify-center rounded-full shrink-0 transition-opacity hover:opacity-80 active:scale-95"
              style={{
                minWidth: 36, height: 24, padding: '0 9px',
                background: 'rgba(255,255,255,0.1)',
                color: 'var(--text-1)',
                fontSize: 11,
                fontWeight: 700,
                letterSpacing: '0.02em',
                fontVariantNumeric: 'tabular-nums',
                border: 'none',
                cursor: 'pointer',
              }}
              title={`Playback speed: ${formatRate(current.rate || 1)}`}
            >
              {formatRate(current.rate || 1)}
            </button>

            {/* Close */}
            <button
              type="button"
              onClick={(e) => { e.stopPropagation(); requestClose() }}
              className="w-7 h-7 rounded-full flex items-center justify-center shrink-0 transition-opacity hover:opacity-80"
              style={{
                background: 'rgba(255,255,255,0.1)',
                color: 'var(--text-1)',
                border: 'none',
                cursor: 'pointer',
              }}
              aria-label="Close"
            >
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round">
                <line x1="18" y1="6"  x2="6"  y2="18"/>
                <line x1="6"  y1="6"  x2="18" y2="18"/>
              </svg>
            </button>
          </div>

          {/* Scrubbable progress line. The hit area is 14px tall so a
             cursor or fingertip doesn't have to land on the 2px line
             exactly; the visible track + fill stay anchored at the
             bottom edge so the panel's resting silhouette is unchanged.
             A white thumb fades in on hover (desktop) or drag (touch). */}
          <div
            onPointerDown={handleLineDown}
            onPointerMove={handleLineMove}
            onPointerUp={handleLineUp}
            onPointerCancel={handleLineUp}
            onMouseEnter={() => setIsLineHovered(true)}
            onMouseLeave={() => setIsLineHovered(false)}
            style={{
              position: 'relative',
              height: 14,
              width: '100%',
              cursor: 'pointer',
              // Capture all gestures (incl. vertical) — without this the
              // browser hijacks vertical drift as a page-scroll on mobile
              // and our pointermove never fires.
              touchAction: 'none',
            }}
          >
            <div
              style={{
                position: 'absolute',
                left: 0, right: 0, bottom: 0,
                height: (isLineHovered || isLineDragging) ? 4 : 2,
                background: 'rgba(255,255,255,0.08)',
                transition: 'height 120ms ease',
              }}
            >
              <div
                style={{
                  position: 'absolute',
                  inset: 0,
                  width: `${Math.max(0, Math.min(1, current.progress || 0)) * 100}%`,
                  background: 'var(--accent)',
                  // Tween only during free playback — while scrubbing,
                  // the fill must lock-step with the thumb or the user
                  // sees a ~180ms lag between cursor and progress.
                  transition: isLineDragging ? 'none' : 'width 0.18s linear',
                }}
              />
            </div>
          </div>
        </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  )
}
