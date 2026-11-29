import { AnimatePresence, motion } from 'framer-motion'
import { memo, useState, useCallback, useEffect, useRef, useMemo, useLayoutEffect } from 'react'
import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'
import { useAuth } from '../context/AuthContext'
import ReactionBar, { REACTIONS } from './ReactionBar'
import VoicePlayer from './VoicePlayer'
import RichText from './RichText'
import { useFileBlob } from '../hooks/useFileBlob'
import { downloadFile } from '../api/files'
import { resolveAvatarUrl, avatarClass } from '../utils/avatar'
import { useLongPress } from '../hooks/useLongPress'
import VideoNotePlayer from './VideoNotePlayer'
import DocumentCard from './DocumentCard'
import FilePreviewModal from './FilePreviewModal'
import FullImageModal from './FullImageModal'
import { SENT_BUBBLE_STYLE, RECV_BUBBLE_STYLE } from '../utils/bubbleStyles'

// True only on real mouse / trackpad devices. Gates the desktop right-click
// menu: touch devices synthesize a `contextmenu` event at the end of a
// long-press, but there the lifted-clone long-press menu already owns the
// gesture — so on coarse pointers we suppress the native menu and bail,
// letting the touch handlers run. Mirrors the (hover: hover) and
// (pointer: fine) gate used elsewhere (index.css, utils/liquidGlass.js).
function isFinePointer() {
  return typeof window !== 'undefined'
    && typeof window.matchMedia === 'function'
    && window.matchMedia('(hover: hover) and (pointer: fine)').matches
}

function formatTime(dateStr) {
  if (!dateStr) return ''
  return new Date(dateStr).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
}

function ReadStatus({ isRead = false }) {
  const tickStyle = { width: 10, height: 10, strokeWidth: 2.5, strokeLinecap: 'round', strokeLinejoin: 'round', fill: 'none' }
  const color = isRead ? 'var(--accent)' : 'var(--text-3)'
  const tick = (
    <svg viewBox="0 0 24 24" stroke={color} style={tickStyle}>
      <polyline points="20 6 9 17 4 12" />
    </svg>
  )
  // Spans (not divs) so the component can be safely embedded inside the
  // markdown <p> as part of the inline timestamp pill — <p> can't contain
  // <div> per HTML spec, and React will throw a hydration error if it
  // does.
  return (
    <span className="inline-flex items-center" style={{ gap: 1 }}>
      <motion.span animate={{ stroke: color }} style={{ display: 'inline-flex' }}>
        {tick}
      </motion.span>
      <AnimatePresence>
        {isRead && (
          <motion.span
            initial={{ opacity: 0, x: -6, scale: 0.5 }}
            animate={{ opacity: 1, x: 0, scale: 1 }}
            exit={{ opacity: 0 }}
            transition={{ type: 'spring', stiffness: 400, damping: 22 }}
            style={{ display: 'inline-flex', marginLeft: -4 }}
          >
            <svg viewBox="0 0 24 24" stroke="var(--accent)" style={tickStyle}>
              <polyline points="20 6 9 17 4 12" />
            </svg>
          </motion.span>
        )}
      </AnimatePresence>
    </span>
  )
}

function SendingIndicator() {
  // span not div — see ReadStatus comment about <p> not allowing <div>
  // descendants once the inline-time pill lives inside the markdown <p>.
  return (
    <span
      aria-label="sending"
      style={{ display: 'inline-flex', color: 'var(--text-3)', opacity: 0.85 }}
    >
      <svg viewBox="0 0 24 24" width={10} height={10} fill="none" stroke="currentColor" strokeWidth={2.5} strokeLinecap="round" strokeLinejoin="round">
        <circle cx={12} cy={12} r={9} />
        <polyline points="12 7.5 12 12 15 13.5" />
      </svg>
    </span>
  )
}

function ConfirmDialog({ onConfirm, onCancel, t }) {
  return createPortal(
    <motion.div
      key="confirm-backdrop"
      initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
      transition={{ duration: 0.15 }}
      onClick={onCancel}
      style={{
        position: 'fixed', inset: 0, zIndex: 10001,
        background: 'rgba(0,0,0,0.65)',
        backdropFilter: 'blur(10px)', WebkitBackdropFilter: 'blur(10px)',
        display: 'flex', alignItems: 'center', justifyContent: 'center',
      }}
    >
      <motion.div
        key="confirm-dialog"
        initial={{ opacity: 0, scale: 0.92, y: 14 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.92, y: 14 }}
        transition={{ type: 'spring', stiffness: 380, damping: 26 }}
        onClick={e => e.stopPropagation()}
        style={{
          zIndex: 10002,
          width: '90%', maxWidth: 320,
          background: 'rgba(10,13,22,0.98)',
          backdropFilter: 'blur(28px)', WebkitBackdropFilter: 'blur(28px)',
          border: '1px solid rgba(255,255,255,0.09)',
          borderRadius: 22,
          boxShadow: '0 32px 80px rgba(0,0,0,0.85), inset 0 1px 0 rgba(255,255,255,0.07)',
          padding: '24px 24px 20px',
          display: 'flex', flexDirection: 'column', gap: 12,
        }}
      >
        <div style={{ color: 'var(--text-1)', fontSize: 15, fontWeight: 700, letterSpacing: '-0.02em', fontFamily: 'var(--font-display)' }}>
          {t('message.deleteAllConfirmTitle')}
        </div>
        <div style={{ color: 'var(--text-2)', fontSize: 13, lineHeight: 1.6 }}>
          {t('message.deleteAllConfirmBody')}
        </div>
        <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', marginTop: 4 }}>
          <button
            type="button" onClick={onCancel}
            style={{
              padding: '9px 18px', borderRadius: 12,
              border: '1px solid rgba(255,255,255,0.1)',
              background: 'rgba(255,255,255,0.05)', color: 'var(--text-2)',
              fontSize: 13, fontWeight: 500, cursor: 'pointer', transition: 'background 0.15s',
            }}
            onMouseEnter={e => { e.currentTarget.style.background = 'rgba(255,255,255,0.09)' }}
            onMouseLeave={e => { e.currentTarget.style.background = 'rgba(255,255,255,0.05)' }}
          >
            {t('message.deleteAllConfirmCancel')}
          </button>
          <button
            type="button" onClick={onConfirm}
            style={{
              padding: '9px 18px', borderRadius: 12, border: 'none',
              background: 'var(--danger)', color: '#fff', fontSize: 13, fontWeight: 600,
              cursor: 'pointer', transition: 'opacity 0.15s',
              boxShadow: '0 4px 20px rgba(248,113,113,0.35)',
            }}
            onMouseEnter={e => { e.currentTarget.style.opacity = '0.85' }}
            onMouseLeave={e => { e.currentTarget.style.opacity = '1' }}
          >
            {t('message.deleteAllConfirmOk')}
          </button>
        </div>
      </motion.div>
    </motion.div>,
    document.body
  )
}

const pinIcon = (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <line x1="12" y1="17" x2="12" y2="22"/><path d="M5 17h14v-1.76a2 2 0 00-1.11-1.79l-1.78-.9A2 2 0 0115 10.76V6h1a2 2 0 000-4H8a2 2 0 000 4h1v4.76a2 2 0 01-1.11 1.79l-1.78.9A2 2 0 005 15.24V17z"/>
  </svg>
)

// MessageContextMenu — long-press lifted-message panel. Architecture:
//
//   z 9998: backdrop + blur(8px) — full-viewport, taps close the menu.
//   z 9999: cloned bubble, position:fixed at the original's screen rect,
//           transform: scale(1.04). cloneNode keeps the visual identical
//           without re-running React rendering for media inside.
//   z 10000: reactions strip (above bubble) and actions menu (below).
//            Both edge-clamp into the viewport; if the bubble is near
//            the top, reactions flip below; if the menu wouldn't fit
//            below the bubble + reactions, it flips above.
//
// The cloneNode approach is the trick that lets the original message
// stay sharp above the blur. A z-index hoist alone wouldn't work — the
// bubble's React parent is inside the chat scroll container, which has
// its own stacking context, and the backdrop's blur is what's actually
// in the way. Lifting a portaled clone to <body> escapes both.
function MessageContextMenu({ x, y, rect, bubbleEl, isMine, onCopy, onEdit, onReply, onForward, onPin, onUnpin, onReport, onDeleteMe, onRequestDeleteAll, onReact, myReactionType, onClose, t }) {
  const cloneRef = useRef(null)
  // Set when the user starts scrolling the chat with the menu open OR
  // mid-close. The clone's anchor.top is captured at long-press time
  // (viewport coords); once the chat scrolls, the original is no longer
  // at that position, so animating the clone back to the captured rect
  // would land it in empty space — the user reported "the message
  // stays visible at its old position until the spring lands". Hiding
  // the clip wrapper via display:none kills the visual instantly while
  // the rest of the menu (backdrop, action sheet) does its normal fade.
  const [scrollDismissed, setScrollDismissed] = useState(false)
  // The long-press lifts the menu under a finger that's still down. The
  // touchend that follows when the user releases used to fire a click on
  // whichever item happened to land under their finger — accidental
  // taps on Edit / Delete / Forward right after every long-press. Gate
  // the action handlers on this ref: it flips to true after a short
  // window the user could not reasonably react in, so the lifting
  // touchend always fizzles. A deliberate fresh tap (300+ ms after
  // mount) goes through normally. Same intent as Telegram's "press,
  // release, tap" two-step.
  const armedRef = useRef(false)
  useEffect(() => {
    armedRef.current = false
    const id = setTimeout(() => { armedRef.current = true }, 320)
    return () => clearTimeout(id)
  }, [])

  useLayoutEffect(() => {
    if (!bubbleEl || !cloneRef.current) return
    const clone = bubbleEl.cloneNode(true)
    clone.style.pointerEvents = 'none'
    if (rect) {
      clone.style.width    = `${rect.width}px`
      clone.style.maxWidth = `${rect.width}px`
    }

    // cloneNode(true) only copies the canvas ELEMENT, not its bitmap —
    // every <canvas> in the clone comes up blank. The voice-message
    // waveform is drawn this way, so a long-press on a voice bubble
    // would lift a copy with a missing waveform until the user dropped
    // the menu. Walk the clone, pair each canvas with its source by
    // index, and copy the pixels via drawImage. Index pairing is robust
    // because cloneNode(true) preserves DOM order. Wrapped in try/catch
    // so a paint glitch on one canvas can't kill the whole long-press.
    try {
      const sourceCanvases = bubbleEl.querySelectorAll('canvas')
      const cloneCanvases  = clone.querySelectorAll('canvas')
      for (let i = 0; i < cloneCanvases.length && i < sourceCanvases.length; i++) {
        const src = sourceCanvases[i]
        const dst = cloneCanvases[i]
        if (!src.width || !src.height) continue
        dst.width  = src.width
        dst.height = src.height
        const ctx = dst.getContext('2d')
        if (ctx) ctx.drawImage(src, 0, 0)
      }
    } catch { /* canvas copy is best-effort, don't break the menu */ }

    cloneRef.current.appendChild(clone)
    return () => {
      try { clone.parentNode?.removeChild(clone) } catch { /* unmount race */ }
    }
  }, [bubbleEl, rect])

  // Scroll-to-dismiss. Listening on capture catches scrolls inside any
  // descendant container (the messages list has its own overflow:auto
  // scroll, not the document). 5 px threshold filters out incidental
  // bumps while keeping intentional swipes responsive. Once tripped,
  // we both flip scrollDismissed (kills the clone visual) and call
  // onClose (lets the parent unmount the menu via AnimatePresence).
  useEffect(() => {
    const initialPositions = new WeakMap()
    const onScroll = (e) => {
      const target = e.target
      // Ignore scrolls that originate INSIDE the cloned bubble — for
      // tall messages the clone has its own overflow-y:auto so the
      // user can swipe up/down to read more, and that internal scroll
      // shouldn't dismiss the menu. Without this guard the capture
      // listener catches it and the menu vanishes mid-read.
      if (cloneRef.current && target instanceof Node && cloneRef.current.contains(target)) return
      const el = target instanceof Document ? target.scrollingElement : target
      if (!el || !(el instanceof Element)) return
      if (!initialPositions.has(el)) initialPositions.set(el, el.scrollTop)
      if (Math.abs(el.scrollTop - initialPositions.get(el)) > 5) {
        setScrollDismissed(true)
        onClose()
      }
    }
    window.addEventListener('scroll', onScroll, { capture: true, passive: true })
    return () => {
      window.removeEventListener('scroll', onScroll, { capture: true })
    }
  }, [onClose])

  const items = []
  if (onCopy)                       items.push({ key: 'copy',       label: t('message.copy'),       icon: copyIcon,    danger: false, skipClose: false, action: onCopy })
  if (onEdit && isMine)             items.push({ key: 'edit',       label: t('message.edit'),       icon: editIcon,    danger: false, skipClose: false, action: onEdit })
  if (onReply)                      items.push({ key: 'reply',      label: t('message.reply'),      icon: replyIcon,   danger: false, skipClose: false, action: onReply })
  if (onForward)                    items.push({ key: 'forward',    label: t('message.forward'),    icon: forwardIcon, danger: false, skipClose: false, action: onForward })
  if (onPin)                        items.push({ key: 'pin',        label: t('message.pin'),        icon: pinIcon,     danger: false, skipClose: false, action: onPin })
  if (onUnpin)                      items.push({ key: 'unpin',      label: t('message.unpin'),      icon: pinIcon,     danger: false, skipClose: false, action: onUnpin })
  if (onReport && !isMine)          items.push({ key: 'report',     label: t('report.buttonTitle'), icon: reportIcon,  danger: true,  skipClose: false, action: onReport })
  if (onDeleteMe)                   items.push({ key: 'delete_me',  label: t('message.delete_me'),  icon: trashIcon,   danger: false, skipClose: false, action: onDeleteMe })
  if (onRequestDeleteAll && isMine) items.push({ key: 'delete_all', label: t('message.delete_all'), icon: trashIcon,   danger: true,  skipClose: true,  action: onRequestDeleteAll })

  // Layout constants for placement math.
  const SAFE = 12
  const REACTION_W = onReact ? (REACTIONS.length * 38 + 16) : 0
  const REACTION_H = onReact ? 52 : 0
  const MENU_W = 220
  const MENU_H = items.length * 44 + 12

  // Fallback anchor when no rect was captured (defensive — keeps the
  // menu from collapsing to (0, 0) if the call site forgets to pass).
  const anchor = rect || { top: y, left: x, width: 200, height: 60 }
  const vw = typeof window !== 'undefined' ? window.innerWidth  : 360
  const vh = typeof window !== 'undefined' ? window.innerHeight : 640

  // topSafe / bottomSafe — the available band on screen for the lifted
  // clone. topSafe sits below the LOWEST top overlay (pinned-message
  // banner, chat header). bottomSafe sits above the HIGHEST bottom
  // overlay (the composer). Without bottomSafe, the lifted clone could
  // sweep over the composer on its way up from a low message — visible
  // as a flicker.
  const topSafe = (() => {
    if (typeof document === 'undefined') return SAFE
    const overlays = document.querySelectorAll('[data-chat-top-overlay]')
    let bottom = SAFE
    overlays.forEach(el => {
      const r = el.getBoundingClientRect()
      if (r.bottom > 0 && r.top < vh / 2) bottom = Math.max(bottom, r.bottom + 8)
    })
    return bottom
  })()
  const bottomSafe = (() => {
    if (typeof document === 'undefined') return vh - SAFE
    const overlays = document.querySelectorAll('[data-chat-bottom-overlay]')
    let top = vh - SAFE
    overlays.forEach(el => {
      const r = el.getBoundingClientRect()
      // Only count overlays that are visible at the bottom of the
      // viewport. Hidden / scrolled-away ones shouldn't shift the pad.
      if (r.top < vh && r.bottom > vh / 2) top = Math.min(top, r.top - 8)
    })
    return top
  })()

  // ── Vertical lift + scroll logic ──────────────────────────────────
  // Spec: reactions ALWAYS above the bubble, menu ALWAYS below — never
  // flipped. Three regimes by message height:
  //
  //   1. Bubble fits with room above & below → no lift, render at the
  //      bubble's actual position.
  //   2. Bubble fits but the menu would clip the bottom → lift the clone
  //      upward (transform translateY) so the menu lands on screen.
  //      Horizontal position is preserved (sent right-aligned, received
  //      left-aligned) so the user still recognises the message as theirs.
  //   3. Bubble is taller than the available band between reactions and
  //      menu → constrain the clone wrapper height and let it scroll
  //      internally with overflow-y: auto. The user can swipe up/down
  //      on the lifted message to read its full content. Tap on the
  //      clone closes (onClick={onClose}) — only swipes scroll.
  //
  // If the bubble is too close to the TOP for the reactions strip to
  // fit above, we DON'T push the bubble down — the reactions strip
  // clamps to the safe pad and may overlap the bubble visually. That's
  // acceptable: the strip is a floating glass plate, the bubble below
  // stays sharp. Pushing the bubble down would break the lifted-clone
  // metaphor (the chat content shouldn't appear to be "shoved").
  const menuSpaceBelow = items.length > 0 ? MENU_H + 8 : 0
  // Height the clone wrapper is allowed to occupy. Bounded by topSafe
  // and bottomSafe (which already include any sticky overlays — the
  // pinned-message banner above and the composer below). Reactions
  // strip and menu eat further into the band.
  const cloneMaxH = bottomSafe - topSafe - (onReact ? REACTION_H + 8 : 0) - menuSpaceBelow
  const cloneNeedsScroll = anchor.height > cloneMaxH
  // Rendered height — anchor.height for normal messages, cloneMaxH for
  // tall ones (the inner cloned bubble overflows and scrolls).
  const cloneRenderedH = cloneNeedsScroll ? cloneMaxH : anchor.height

  // Lifted resting position.
  //   minAllowedTop = topSafe + reactions strip → clones above this
  //                   would clip behind a top overlay.
  //   maxAllowedTop = bottomSafe − menu height − bubble height →
  //                   clones below this would have their menu collide
  //                   with the composer.
  const minAllowedTop = topSafe + (onReact ? REACTION_H + 8 : 0)
  const maxAllowedTop = bottomSafe - menuSpaceBelow - anchor.height
  let liftedTop
  if (cloneNeedsScroll) {
    // Tall message: pin to the top of the available band so the menu
    // can fit below the constrained clone.
    liftedTop = minAllowedTop
  } else if (anchor.top < topSafe) {
    // Bubble's top is at or above the topSafe boundary — either it's
    // off-screen above the viewport, or it's sitting under a sticky
    // overlay like the pinned-message banner. Push the clone DOWN to
    // minAllowedTop so the whole bubble + reactions land below the
    // overlay and above the menu.
    liftedTop = minAllowedTop
  } else if (anchor.top > maxAllowedTop) {
    // Bubble's bottom would clip below the menu — lift the clone up
    // toward the centre. Same horizontal alignment is preserved so
    // the user still recognises the message as theirs.
    liftedTop = Math.max(minAllowedTop, maxAllowedTop)
  } else {
    // Comfortable fit — render at the bubble's true position. The
    // reactions strip may clamp into a slight overlap with the bubble
    // when anchor.top is small but ≥ 0 (per spec: don't push the
    // bubble down for marginal cases, only for genuinely off-screen).
    liftedTop = anchor.top
  }
  // Delta is negative when lifted (clone slides up). Used by the clone's
  // animate.y so the lift reads as a smooth spring rise from the
  // original position rather than a teleport.
  const liftDelta = liftedTop - anchor.top

  // Reactions: always above the LIFTED bubble. Clamp to topSafe so the
  // strip never lands behind the pinned-message banner (or any other
  // [data-chat-top-overlay]).
  const reactionsTop = onReact
    ? Math.max(topSafe, liftedTop - REACTION_H - 8)
    : 0
  const reactionsLeft = onReact
    ? Math.max(SAFE, Math.min(vw - REACTION_W - SAFE, anchor.left + anchor.width / 2 - REACTION_W / 2))
    : 0

  // Menu: directly below the lifted, possibly-constrained clone.
  const menuTop = liftedTop + cloneRenderedH + 8
  // Side: align to the bubble's own side (sent → right edge, received
  // → left edge). Feels like the menu drops out of the bubble itself.
  const menuLeft = isMine
    ? Math.max(SAFE, Math.min(vw - MENU_W - SAFE, anchor.left + anchor.width - MENU_W))
    : Math.max(SAFE, Math.min(vw - MENU_W - SAFE, anchor.left))

  return createPortal(
    <>
      {/* Backdrop — full-viewport blur. Tap anywhere closes.
          Open fades fast (0.18 s) so the menu opens snappy. CLOSE fades
          slow (0.34 s) on a different cubic curve so the blur lingers
          while the clone is springing back. Without the lingering blur,
          the backdrop disappeared at ~180 ms and the still-descending
          clone painted sharply on top of any sticky chat overlay it
          passed through (pinned-message banner, headers) — visible as
          a brief "the message swept the top of the screen" flash on
          close. Keeping the backdrop in place for the full descent
          means the banner stays blurred until the clone has landed
          and AnimatePresence has unmounted it. */}
      <motion.div
        key="ctx-backdrop"
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        // Direction-specific transition via Framer's per-state
        // transition object: open is snappy (0.18 s), close drags out
        // (0.34 s) so the blur outlasts the clone's spring descent
        // and the chat's pinned-message banner / sticky overlays stay
        // blurred until the clone has landed and unmounted.
        exit={{
          opacity: 0,
          transition: { duration: 0.34, ease: [0.2, 0.8, 0.2, 1] },
        }}
        transition={{ duration: 0.18, ease: [0.2, 0.8, 0.2, 1] }}
        onClick={onClose}
        style={{
          position: 'fixed', inset: 0, zIndex: 9998,
          background: 'rgba(8, 12, 22, 0.42)',
          backdropFilter: 'blur(8px) saturate(1.05)',
          WebkitBackdropFilter: 'blur(8px) saturate(1.05)',
        }}
      />

      {/* Lifted clone of the original bubble.
          The clone is wrapped in a clipping <div> that starts at topSafe
          and runs to the bottom of the viewport. overflow:hidden on the
          wrapper means anything painted ABOVE topSafe (i.e., behind a
          sticky overlay like the pinned-message banner or the chat
          header) is clipped — the clone visually slides under those
          panels instead of sweeping across them on close. Without this
          wrapper the clone painted at z-9999 over every overlay during
          its descent and the user reported "the return animation
          covers the pinned-message panel and the top header for a
          moment". The wrapper itself has pointer-events:none so taps
          in the wrapper's empty space fall through to the backdrop. */}
      {rect && bubbleEl && (
        <div
          key="ctx-clone-clip"
          style={{
            position: 'fixed',
            top:    topSafe,
            left:   0,
            right:  0,
            // Bottom edge sits at bottomSafe (above the composer) so the
            // clipped band ends there. `vh - bottomSafe` is the gap from
            // the viewport bottom up to bottomSafe — that's how `bottom`
            // works on a fixed positioned element.
            bottom: vh - bottomSafe,
            // Killed instantly on scroll — the clone's anchor.top is
            // viewport-fixed and would lag behind the scrolling chat.
            display: scrollDismissed ? 'none' : 'block',
            zIndex: 9999,
            pointerEvents: 'none',
            overflow: 'hidden',
          }}
        >
          <motion.div
            key="ctx-clone"
            ref={cloneRef}
            // y animates from 0 to liftDelta — when the bubble is too
            // low for the menu to fit below it, liftDelta is negative
            // and the clone springs up smoothly to its new resting
            // position; when push-down is needed, liftDelta is positive.
            // Either direction reads as a smooth spring rather than a
            // teleport. transformOrigin keeps the scale anchored to
            // the user's own side of the chat.
            //
            // Exit deliberately omits `opacity` — the clone descends
            // back to anchor.top fully opaque and only unmounts once
            // the spring settles. Earlier we faded the clone to 0
            // during descent, which left a gap where the clone was
            // already invisible but the original hadn't faded back in
            // yet (the user reported it as "the message disappears
            // for a moment before returning"). Keeping the clone
            // solid + timing the original's fade-in to finish BEFORE
            // AnimatePresence unmounts the clone produces a seamless
            // hand-off.
            //
            // The drop-shadow filter is animated alongside the spring
            // so the halo dissolves gradually rather than vanishing in
            // one frame at unmount.
            initial={{ y: 0,         scale: 1,    opacity: 0.92, filter: 'drop-shadow(0px 0px 0px rgba(0,0,0,0))' }}
            animate={{ y: liftDelta, scale: 1.04, opacity: 1,    filter: 'drop-shadow(0px 14px 36px rgba(0,0,0,0.5))' }}
            exit   ={{ y: 0,         scale: 1,                   filter: 'drop-shadow(0px 0px 0px rgba(0,0,0,0))' }}
            transition={{ type: 'spring', stiffness: 360, damping: 26 }}
            // For tall messages the clone is height-constrained and
            // gets its own internal scroll, so a tap on it (no
            // movement) is the user's "close" intent — pointer events
            // have to be on for the swipe to scroll, so we route taps
            // explicitly.
            onClick={cloneNeedsScroll ? onClose : undefined}
            className={cloneNeedsScroll ? 'no-scrollbar' : undefined}
            style={{
              position: 'absolute',
              // Translate from viewport-rect coords into the clipping
              // wrapper's coord system (which starts at topSafe).
              top:    rect.top - topSafe,
              left:   rect.left,
              width:  rect.width,
              height: cloneNeedsScroll ? cloneMaxH : undefined,
              overflowY: cloneNeedsScroll ? 'auto' : 'visible',
              overscrollBehavior: cloneNeedsScroll ? 'contain' : undefined,
              touchAction: cloneNeedsScroll ? 'pan-y' : 'none',
              WebkitOverflowScrolling: cloneNeedsScroll ? 'touch' : undefined,
              pointerEvents: cloneNeedsScroll ? 'auto' : 'none',
              transformOrigin: isMine ? 'right center' : 'left center',
              // filter is owned by the motion props above (initial /
              // animate / exit) so the drop-shadow blooms in on enter
              // and dissolves on exit — both directions matching the
              // spring duration. Setting it inline here would conflict
              // with Framer's animated value.
            }}
          />
        </div>
      )}

      {/* Reactions strip — emoji rail near the bubble. Mounts after the
          clone so the eye lands on the message first, then the choices. */}
      {onReact && (
        <motion.div
          key="ctx-reactions"
          initial={{ opacity: 0, y: 8, scale: 0.92 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit   ={{ opacity: 0, y: 8, scale: 0.92 }}
          transition={{ type: 'spring', stiffness: 480, damping: 30, delay: 0.06 }}
          style={{
            position: 'fixed',
            top:  reactionsTop,
            left: reactionsLeft,
            zIndex: 10000,
            display: 'flex', gap: 4,
            padding: '6px 8px',
            background: 'rgba(10,13,22,0.97)',
            backdropFilter: 'blur(24px) saturate(1.2)',
            WebkitBackdropFilter: 'blur(24px) saturate(1.2)',
            border: '1px solid rgba(255,255,255,0.09)',
            borderRadius: 999,
            boxShadow: '0 18px 44px rgba(0,0,0,0.55), inset 0 1px 0 rgba(255,255,255,0.06)',
          }}
        >
          {REACTIONS.map(r => {
            const mine = myReactionType === r.type
            return (
              <button
                key={r.type}
                type="button"
                onClick={() => {
                  // Same long-press grace as the action items below —
                  // the touchend that ends the long-press would land
                  // on whatever reaction sits under the user's finger
                  // and react with it accidentally. armedRef flips
                  // true 320 ms after mount.
                  if (!armedRef.current) return
                  onReact(r.type); onClose()
                }}
                className="flex items-center justify-center rounded-full"
                style={{
                  width: 36, height: 36, fontSize: 22,
                  background: mine ? 'rgba(91,124,246,0.22)' : 'transparent',
                  border: 'none', cursor: 'pointer',
                  transition: 'transform 140ms cubic-bezier(0.2,0.8,0.2,1), background 140ms ease',
                }}
                onMouseEnter={e => { e.currentTarget.style.transform = 'scale(1.22)' }}
                onMouseLeave={e => { e.currentTarget.style.transform = 'scale(1)' }}
                title={r.type}
              >
                {r.emoji}
              </button>
            )
          })}
        </motion.div>
      )}

      {/* Actions menu — Reply / Forward / Edit / Pin / Delete. Aligned
          to the bubble's own horizontal edge so it reads as "drops out
          of the bubble" rather than centering arbitrarily. */}
      <motion.div
        key="ctx-menu"
        initial={{ opacity: 0, scale: 0.95, y: -6 }}
        animate={{ opacity: 1, scale: 1,    y: 0  }}
        exit   ={{ opacity: 0, scale: 0.95, y: -6 }}
        transition={{ type: 'spring', stiffness: 460, damping: 30, delay: 0.10 }}
        style={{
          position: 'fixed',
          left: menuLeft,
          top:  menuTop,
          width: MENU_W,
          zIndex: 10000,
          background: 'rgba(10,13,22,0.97)',
          backdropFilter: 'blur(24px) saturate(1.2)',
          WebkitBackdropFilter: 'blur(24px) saturate(1.2)',
          border: '1px solid rgba(255,255,255,0.09)',
          borderRadius: 18,
          boxShadow: '0 24px 64px rgba(0,0,0,0.75), 0 8px 24px rgba(0,0,0,0.4), inset 0 1px 0 rgba(255,255,255,0.08)',
          overflow: 'hidden',
          padding: '6px 0',
          transformOrigin: isMine ? 'right top' : 'left top',
        }}
      >
        {items.map((item, idx) => (
          <motion.button
            key={item.key}
            type="button"
            onClick={() => {
              // armedRef is false for the first ~320 ms after the menu
              // mounts — the user's long-press finger is still down,
              // so the touchend that fires when they release would
              // otherwise count as a click on whatever item it lands
              // on. Drop those events; require an intentional tap.
              if (!armedRef.current) return
              item.action()
              if (!item.skipClose) onClose()
            }}
            initial={{ opacity: 0, x: -4 }}
            animate={{ opacity: 1, x: 0 }}
            transition={{ delay: 0.10 + idx * 0.025, duration: 0.18 }}
            style={{
              display: 'flex', alignItems: 'center', gap: 12,
              width: '100%', padding: '11px 16px',
              background: 'transparent', border: 'none', cursor: 'pointer',
              color: item.danger ? 'var(--danger)' : 'var(--text-1)',
              fontSize: 14, fontWeight: 500, letterSpacing: '-0.01em',
              borderTop: idx > 0 ? '1px solid rgba(255,255,255,0.05)' : 'none',
            }}
            whileHover={{ background: item.danger ? 'rgba(248,113,113,0.08)' : 'rgba(255,255,255,0.06)' }}
            onTouchStart={e => { e.currentTarget.style.background = 'rgba(255,255,255,0.09)' }}
            onTouchEnd  ={e => { e.currentTarget.style.background = 'transparent' }}
          >
            <span style={{ opacity: item.danger ? 1 : 0.6, display: 'flex' }}>{item.icon}</span>
            {item.label}
          </motion.button>
        ))}
      </motion.div>
    </>,
    document.body
  )
}

// DesktopContextMenu — the right-click menu for mouse / trackpad users.
//
// Deliberately NOT the mobile treatment: there is no full-viewport blur
// backdrop and no lifted clone of the bubble. The chat behind stays fully
// sharp; the only thing behind the panel is a transparent click-catcher
// that dismisses on an outside click or another right-click. The action
// set mirrors MessageContextMenu so right-click and long-press stay in
// lock-step. The menu opens at the cursor, then clamps/flips into the
// viewport once its measured size is known.
function DesktopContextMenu({ x, y, isMine, onCopy, onEdit, onReply, onForward, onPin, onUnpin, onReport, onDeleteMe, onRequestDeleteAll, onReact, myReactionType, onClose, t }) {
  const menuRef = useRef(null)
  // Start at the cursor; hide until the clamp pass runs so the menu never
  // paints at the raw point and then visibly jumps to its clamped spot.
  const [pos, setPos] = useState({ left: x, top: y, ready: false })

  const items = []
  if (onCopy)                       items.push({ key: 'copy',       label: t('message.copy'),       icon: copyIcon,    danger: false, action: onCopy })
  if (onEdit && isMine)             items.push({ key: 'edit',       label: t('message.edit'),       icon: editIcon,    danger: false, action: onEdit })
  if (onReply)                      items.push({ key: 'reply',      label: t('message.reply'),      icon: replyIcon,   danger: false, action: onReply })
  if (onForward)                    items.push({ key: 'forward',    label: t('message.forward'),    icon: forwardIcon, danger: false, action: onForward })
  if (onPin)                        items.push({ key: 'pin',        label: t('message.pin'),        icon: pinIcon,     danger: false, action: onPin })
  if (onUnpin)                      items.push({ key: 'unpin',      label: t('message.unpin'),      icon: pinIcon,     danger: false, action: onUnpin })
  if (onReport && !isMine)          items.push({ key: 'report',     label: t('report.buttonTitle'), icon: reportIcon,  danger: true,  action: onReport })
  if (onDeleteMe)                   items.push({ key: 'delete_me',  label: t('message.delete_me'),  icon: trashIcon,   danger: false, action: onDeleteMe })
  if (onRequestDeleteAll && isMine) items.push({ key: 'delete_all', label: t('message.delete_all'), icon: trashIcon,   danger: true,  action: onRequestDeleteAll })

  // Escape closes; any chat scroll closes too — the menu is viewport-fixed,
  // so a scroll would otherwise leave it floating detached from its message.
  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') onClose() }
    const onScroll = () => onClose()
    window.addEventListener('keydown', onKey)
    window.addEventListener('scroll', onScroll, { capture: true, passive: true })
    return () => {
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('scroll', onScroll, { capture: true })
    }
  }, [onClose])

  useLayoutEffect(() => {
    const el = menuRef.current
    if (!el) return
    const SAFE = 8
    const vw = window.innerWidth
    const vh = window.innerHeight
    const { width, height } = el.getBoundingClientRect()
    // Prefer down-right of the cursor; flip to the other side when it would
    // overflow, then hard-clamp so the panel never leaves the viewport.
    let left = x + width + SAFE > vw ? x - width : x
    let top  = y + height + SAFE > vh ? y - height : y
    left = Math.max(SAFE, Math.min(left, vw - width - SAFE))
    top  = Math.max(SAFE, Math.min(top,  vh - height - SAFE))
    setPos({ left, top, ready: true })
  }, [x, y])

  return createPortal(
    <>
      {/* Transparent click-catcher — NO blur, NO dim. The chat stays sharp;
          this only exists to dismiss the menu on an outside click or a
          second right-click anywhere. */}
      <div
        data-testid="msg-ctx-overlay"
        onClick={onClose}
        onContextMenu={(e) => { e.preventDefault(); onClose() }}
        style={{ position: 'fixed', inset: 0, zIndex: 9998, background: 'transparent' }}
      />
      <motion.div
        ref={menuRef}
        initial={{ opacity: 0, scale: 0.96 }}
        animate={{ opacity: 1, scale: 1 }}
        transition={{ duration: 0.12, ease: [0.2, 0.8, 0.2, 1] }}
        style={{
          position: 'fixed',
          left: pos.left,
          top: pos.top,
          visibility: pos.ready ? 'visible' : 'hidden',
          zIndex: 9999,
          minWidth: 210,
          maxWidth: 264,
          // Same frosted-glass panel as the app's other menus. This blurs
          // only the small slice of chat directly under the panel (a panel
          // material), not the whole screen — distinct from the mobile
          // long-press menu's full-viewport background blur, which is the
          // effect we deliberately omit here.
          background: 'rgba(10,13,22,0.97)',
          backdropFilter: 'blur(24px) saturate(1.2)',
          WebkitBackdropFilter: 'blur(24px) saturate(1.2)',
          border: '1px solid rgba(255,255,255,0.09)',
          borderRadius: 14,
          boxShadow: '0 24px 64px rgba(0,0,0,0.7), 0 8px 24px rgba(0,0,0,0.4), inset 0 1px 0 rgba(255,255,255,0.08)',
          overflow: 'hidden',
          padding: '6px 0',
          transformOrigin: 'top left',
        }}
      >
        {onReact && (
          <div
            style={{
              display: 'flex', gap: 2, padding: '2px 8px 8px',
              borderBottom: '1px solid rgba(255,255,255,0.06)',
              marginBottom: 4,
            }}
          >
            {REACTIONS.map(r => {
              const mine = myReactionType === r.type
              return (
                <button
                  key={r.type}
                  type="button"
                  onClick={() => { onReact(r.type); onClose() }}
                  className="flex items-center justify-center rounded-full"
                  style={{
                    width: 32, height: 32, fontSize: 19,
                    background: mine ? 'rgba(91,124,246,0.22)' : 'transparent',
                    border: 'none', cursor: 'pointer',
                    transition: 'transform 130ms cubic-bezier(0.2,0.8,0.2,1), background 130ms ease',
                  }}
                  onMouseEnter={e => { e.currentTarget.style.transform = 'scale(1.18)' }}
                  onMouseLeave={e => { e.currentTarget.style.transform = 'scale(1)' }}
                  title={r.type}
                >
                  {r.emoji}
                </button>
              )
            })}
          </div>
        )}
        {items.map((item, idx) => (
          <button
            key={item.key}
            type="button"
            onClick={() => { item.action(); onClose() }}
            style={{
              display: 'flex', alignItems: 'center', gap: 12,
              width: '100%', padding: '9px 14px',
              background: 'transparent', border: 'none', cursor: 'pointer',
              color: item.danger ? 'var(--danger)' : 'var(--text-1)',
              fontSize: 13.5, fontWeight: 500, letterSpacing: '-0.01em',
              textAlign: 'left',
              borderTop: idx > 0 ? '1px solid rgba(255,255,255,0.04)' : 'none',
            }}
            onMouseEnter={e => { e.currentTarget.style.background = item.danger ? 'rgba(248,113,113,0.08)' : 'rgba(255,255,255,0.06)' }}
            onMouseLeave={e => { e.currentTarget.style.background = 'transparent' }}
          >
            <span style={{ opacity: item.danger ? 1 : 0.6, display: 'flex' }}>{item.icon}</span>
            {item.label}
          </button>
        ))}
      </motion.div>
    </>,
    document.body
  )
}

const editIcon = (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <path d="M11 4H4a2 2 0 00-2 2v14a2 2 0 002 2h14a2 2 0 002-2v-7"/>
    <path d="M18.5 2.5a2.121 2.121 0 013 3L12 15l-4 1 1-4 9.5-9.5z"/>
  </svg>
)
const replyIcon = (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <polyline points="9 17 4 12 9 7" /><path d="M20 18v-2a4 4 0 00-4-4H4" />
  </svg>
)
const forwardIcon = (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <polyline points="15 17 20 12 15 7" /><path d="M4 18v-2a4 4 0 014-4h12" />
  </svg>
)
const reportIcon = (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <path d="M4 15s1-1 4-1 5 2 8 2 4-1 4-1V3s-1 1-4 1-5-2-8-2-4 1-4 1z"/><line x1="4" y1="22" x2="4" y2="15"/>
  </svg>
)
const copyIcon = (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <rect x="9" y="9" width="13" height="13" rx="2" ry="2" />
    <path d="M5 15H4a2 2 0 01-2-2V4a2 2 0 012-2h9a2 2 0 012 2v1" />
  </svg>
)
const trashIcon = (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <polyline points="3 6 5 6 21 6" />
    <path d="M19 6l-1 14a2 2 0 01-2 2H8a2 2 0 01-2-2L5 6" />
    <path d="M10 11v6M14 11v6" />
    <path d="M9 6V4a1 1 0 011-1h4a1 1 0 011 1v2" />
  </svg>
)

// Chat image slot.
//
// Renders a fixed-aspect container (max 280 × 4:3) so the message's
// geometry is known before the blob finishes downloading or the
// <img> finishes decoding — zero layout shift on load.
//
// While the image isn't decoded yet, an absolutely-positioned
// `.skeleton` span fills the slot (branded shimmer from index.css).
// AnimatePresence fades it out the moment onLoad fires; the image
// itself is already at opacity 1 underneath, so the reveal reads
// as a single smooth cross-fade instead of a pop-in.
//
// `fullImage` handling preserves the existing FullImageModal morph:
// when the modal owns the shared layoutId, the thumbnail hides
// (opacity 0) so Framer Motion doesn't render both at once.
function ChatImage({ message, blobUrl, layoutIdVal, isTemp, fullImage, onOpen, onMediaLoad }) {
  const [loaded, setLoaded] = useState(false)

  // Dynamic aspect-ratio reservation: the server writes file_width /
  // file_height at upload time (sharp metadata) so we know the exact
  // slot geometry before the blob downloads. Zero layout shift, zero
  // cropping regardless of portrait / landscape / panorama.
  //
  // Width cap — `min()` of three definite lengths so the browser
  // picks the tightest:
  //   1. natW px   — natural pixel width. Stops upscaling small
  //                  images (a 150×150 sticker stays 150×150, not
  //                  stretched to 320).
  //   2. 320px     — desktop cap, keeps bubbles sane on wide monitors.
  //   3. 62vw      — tracks the flex column's `max-width: 62%` so the
  //                  slot fits inside the bubble on phones.
  // No percent width, no circular sizing. `height: auto` delegates
  // the cross-axis to `aspect-ratio`, which reads the natural ratio
  // from file_width / file_height.
  //
  // Legacy rows (no dims saved) fall back to 4:3 at a 280-wide slot
  // — close enough default, no crash.
  const natW = message.file_width
  const natH = message.file_height
  const hasDims = natW > 0 && natH > 0
  const containerWidth = hasDims
    ? `min(${natW}px, 320px, 62vw)`
    : 'min(280px, 62vw)'
  const aspectRatio = hasDims ? `${natW} / ${natH}` : '4 / 3'

  return (
    <div className="relative group/img" style={{ width: 'fit-content' }}>
      <div
        style={{
          position: 'relative',
          width: containerWidth,
          height: 'auto',
          aspectRatio,
          borderRadius: message.content ? '0' : 'inherit',
          overflow: 'hidden',
        }}
      >
        {blobUrl && (
          <motion.img
            layoutId={layoutIdVal}
            src={blobUrl}
            alt=""
            loading="lazy"
            decoding="async"
            className="cursor-pointer"
            style={{
              position: 'absolute',
              inset: 0,
              width: '100%',
              height: '100%',
              objectFit: 'cover',
              display: 'block',
              opacity: fullImage ? 0 : 1,
            }}
            onClick={onOpen}
            onLoad={(e) => { setLoaded(true); onMediaLoad?.(e) }}
          />
        )}
        <AnimatePresence>
          {(!blobUrl || !loaded) && (
            <motion.span
              key="skel"
              className="skeleton"
              aria-hidden
              initial={{ opacity: 1 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.2, ease: 'easeIn' }}
              style={{ position: 'absolute', inset: 0, display: 'block' }}
            />
          )}
        </AnimatePresence>
      </div>
      {blobUrl && loaded && !isTemp && (
        <button
          onClick={e => { e.stopPropagation(); downloadFile(message.file_url) }}
          className="absolute top-2 right-2 opacity-0 group-hover/img:opacity-100 transition-opacity duration-150 flex items-center justify-center rounded-lg"
          style={{ width: 28, height: 28, background: 'rgba(0,0,0,0.62)', color: '#fff', backdropFilter: 'blur(6px)' }}
          title="Download image"
        >
          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M12 3v13M5 14l7 7 7-7" />
            <path d="M3 21h18" />
          </svg>
        </button>
      )}
    </div>
  )
}

function PollView({ poll, onVote, isMine }) {
  const [votersFor, setVotersFor] = useState(null)

  if (!poll) return null
  const totalVotes = poll.options.reduce((s, o) => s + (o.vote_count || 0), 0)

  return (
    <div className="px-3.5 py-3" style={{ minWidth: 220, maxWidth: 320 }}>
      <div style={{ fontSize: 13, fontWeight: 700, color: 'var(--text-1)', marginBottom: 10, lineHeight: 1.35, letterSpacing: '-0.02em', fontFamily: 'var(--font-display)' }}>
        {poll.question}
      </div>

      <div style={{ display: 'flex', flexDirection: 'column', gap: 7 }}>
        {(poll.options || []).map(opt => {
          const pct = totalVotes > 0 ? Math.round((opt.vote_count / totalVotes) * 100) : 0
          const isVoted = !!opt.voted
          const canSeeVoters = !poll.is_anonymous && opt.voters?.length > 0

          return (
            <div key={opt.id}>
              <button
                type="button"
                onClick={() => onVote?.(poll.id, opt.id)}
                className="w-full text-left rounded-lg overflow-hidden transition-opacity active:opacity-70"
                style={{
                  position: 'relative',
                  background: isMine ? 'rgba(0,0,0,0.18)' : 'rgba(255,255,255,0.06)',
                  border: isVoted ? '1.5px solid var(--accent)' : '1.5px solid rgba(255,255,255,0.08)',
                  boxShadow: isVoted ? '0 0 12px rgba(91,124,246,0.2)' : 'none',
                  transition: 'border-color 0.2s, box-shadow 0.2s',
                }}
              >
                <div
                  style={{
                    position: 'absolute', inset: 0,
                    width: `${pct}%`,
                    background: isVoted ? 'var(--accent-lo)' : (isMine ? 'rgba(255,255,255,0.07)' : 'rgba(255,255,255,0.04)'),
                    transition: 'width 0.6s cubic-bezier(0.34,1.56,0.64,1)',
                    borderRadius: 7,
                  }}
                />
                <div className="relative flex items-center justify-between px-3 py-2" style={{ gap: 8 }}>
                  <span style={{ fontSize: 12.5, color: 'var(--text-1)', lineHeight: 1.3, flex: 1 }}>{opt.text}</span>
                  <div className="flex items-center gap-1.5 shrink-0">
                    {isVoted && (
                      <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="var(--accent)" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
                        <polyline points="20 6 9 17 4 12" />
                      </svg>
                    )}
                    <span style={{ fontSize: 11, color: isVoted ? 'var(--accent)' : 'var(--text-3)', fontWeight: isVoted ? 600 : 400, fontVariantNumeric: 'tabular-nums' }}>
                      {pct}%
                    </span>
                  </div>
                </div>
              </button>

              {canSeeVoters && (
                <button
                  type="button"
                  onClick={() => setVotersFor(votersFor === opt.id ? null : opt.id)}
                  className="w-full text-left px-1"
                  style={{ fontSize: 10.5, color: 'var(--text-3)', marginTop: 2, background: 'none', border: 'none', cursor: 'pointer', transition: 'color 0.15s' }}
                  onMouseEnter={e => e.currentTarget.style.color = 'var(--text-2)'}
                  onMouseLeave={e => e.currentTarget.style.color = 'var(--text-3)'}
                >
                  {opt.vote_count} vote{opt.vote_count !== 1 ? 's' : ''} ▾
                </button>
              )}
              {votersFor === opt.id && (
                <div className="px-1 pb-1" style={{ display: 'flex', flexWrap: 'wrap', gap: 4, marginTop: 2 }}>
                  {opt.voters.map(v => (
                    <span key={v.id} style={{ fontSize: 10.5, color: 'var(--text-2)', background: 'rgba(255,255,255,0.07)', borderRadius: 6, padding: '1px 6px' }}>
                      {v.full_name}
                    </span>
                  ))}
                </div>
              )}
            </div>
          )
        })}
      </div>

      <div style={{ fontSize: 10.5, color: 'var(--text-3)', marginTop: 8, letterSpacing: '0.03em' }}>
        {totalVotes} vote{totalVotes !== 1 ? 's' : ''}{poll.is_anonymous ? ' · Anonymous' : ''}{poll.multiple_choice ? ' · Multiple choice' : ''}
      </div>
    </div>
  )
}

function MessageBubble({ message, onReact, onDeleteMe, onDeleteAll, onReply, onForward, onReport, onEdit, onPin, onUnpin, isPinned, onScrollTo, onMediaLoad, onVotePoll, showStatus = false, onProfileClick, chatTitle = '' }) {
  const { user } = useAuth()
  const { t } = useTranslation()
  const [ctxMenu, setCtxMenu]               = useState(null)
  // Desktop right-click menu — { x, y } at the cursor, or null. Kept
  // separate from ctxMenu (the mobile long-press menu) because the two
  // render completely differently: the mobile one lifts a blurred clone,
  // the desktop one is a flat menu at the pointer with the chat left sharp.
  const [desktopMenu, setDesktopMenu]       = useState(null)
  const [confirmDeleteAll, setConfirmDeleteAll] = useState(false)
  // File preview modal state — DocumentCard fires onPreview with
  // { url, name, mime, size } and we feed that to FilePreviewModal.
  // Null means no preview is open.
  const [filePreview, setFilePreview]         = useState(null)
  // Image viewer uses a dedicated premium UI (FullImageModal) instead of
  // the generic FilePreviewModal — layoutId morph, drag-to-dismiss,
  // sender header, save/forward/delete footer. Null means closed.
  const [fullImage, setFullImage]             = useState(false)

  const menuOpenedAtRef = useRef(0)

  const openMenu = useCallback((x, y, bubbleEl) => {
    menuOpenedAtRef.current = Date.now()
    // Snapshot the bubble's viewport rect so the lifted clone in the
    // menu lands exactly where the original is sitting. Reading it here
    // (right at fire time) accounts for any auto-scroll that may have
    // shifted the message between touchstart and the 500 ms long-press
    // threshold. The DOM ref itself is also passed through so the menu
    // can cloneNode the original bubble — that keeps the lifted copy
    // pixel-identical without re-rendering a parallel React tree.
    const r = bubbleEl?.getBoundingClientRect?.()
    const rect = r
      ? { top: r.top, left: r.left, width: r.width, height: r.height }
      : null
    setCtxMenu({ x, y, rect, bubbleEl: bubbleEl || null })
    // Native-feeling tactile click. Gated by navigator.userActivation
    // because the long-press fires from a setTimeout (~500 ms after
    // touchstart), and Chrome considers user activation "sticky" only
    // within a small window — past it, vibrate gets blocked and emits
    // an Intervention console warning that can't be caught by try/catch.
    // The userActivation API is widely supported (Chrome/Edge/Opera);
    // iOS Safari doesn't have vibrate at all so the optional chain
    // short-circuits there harmlessly.
    if (navigator.userActivation?.isActive) {
      try { navigator.vibrate?.(45) } catch { /* unsupported */ }
    }
  }, [])
  const closeMenu = useCallback(() => {
    if (Date.now() - menuOpenedAtRef.current < 400) return
    setCtxMenu(null)
  }, [])

  const longPress = useLongPress(openMenu)

  // Double-tap → toggle love reaction. Stored time + position so the
  // detector resets on stale taps (>350 ms since last) or finger drift
  // (>16 px) — both are signals the user wasn't trying to react. The
  // long-press handler already preventDefault's the click that follows
  // a fired long-press, so this only sees genuine taps.
  const lastTapRef = useRef({ at: 0, x: 0, y: 0 })
  const handleBubbleTap = useCallback((e) => {
    // `isTemp` const is declared further down (after the early-return
    // guard) so we can't capture it here without a TDZ; recompute the
    // optimistic-id check inline. Cheap.
    if (String(message?.id ?? '').startsWith('temp-')) return
    const now = Date.now()
    const last = lastTapRef.current
    const dx = Math.abs((e.clientX ?? 0) - last.x)
    const dy = Math.abs((e.clientY ?? 0) - last.y)
    if (now - last.at < 350 && dx < 16 && dy < 16) {
      lastTapRef.current = { at: 0, x: 0, y: 0 }
      onReact?.(message?.id, 'love')
    } else {
      lastTapRef.current = { at: now, x: e.clientX ?? 0, y: e.clientY ?? 0 }
    }
  }, [onReact, message?.id])

  // Copy the message text to the clipboard. Shared by both menus. Prefers
  // the async Clipboard API; falls back to the hidden-textarea + execCommand
  // trick for non-secure contexts (HTTP dev / older Safari) so copy still
  // works during local development. Each menu closes itself afterwards.
  const handleCopy = useCallback(async () => {
    if (!message?.content) return
    const text = message.content
    try {
      if (navigator?.clipboard?.writeText) {
        await navigator.clipboard.writeText(text)
      } else {
        const ta = document.createElement('textarea')
        ta.value = text
        ta.setAttribute('readonly', '')
        ta.style.position = 'fixed'
        ta.style.top = '-1000px'
        document.body.appendChild(ta)
        ta.select()
        try { document.execCommand('copy') } catch { /* ignore */ }
        document.body.removeChild(ta)
      }
    } catch { /* clipboard rejected — silent */ }
  }, [message?.content])

  const closeDesktopMenu = useCallback(() => setDesktopMenu(null), [])

  // Right-click handler. Always suppress the browser's native menu on a
  // message. On a fine pointer (mouse / trackpad) open the flat desktop
  // menu at the cursor; on coarse pointers (touch — which synthesize a
  // contextmenu at the end of a long-press) bail and let the long-press
  // lifted-clone menu own the gesture. Temp (optimistic, un-acked) messages
  // have no actions yet, so they get neither menu.
  const handleContextMenu = useCallback((e) => {
    e.preventDefault()
    if (!isFinePointer()) return
    if (String(message?.id ?? '').startsWith('temp-')) return
    setDesktopMenu({ x: e.clientX, y: e.clientY })
  }, [message?.id])

  if (!message?.id) return null

  const isMine = String(message.sender_id) === String(user?.id)
  const initial = (message.sender_name || '?')[0].toUpperCase()
  const isTemp  = String(message.id).startsWith('temp-')

  // Telegram-style inline timestamp: text-only single-paragraph messages
  // get the time pill float-right'd inside the last paragraph (so it
  // sits at the bottom-right corner of the bubble, sharing the last
  // line of text when there's room). Multi-paragraph or markdown-block
  // content keeps the legacy below-bubble timestamp because the float
  // trick would otherwise repeat per paragraph or fail to render at all.
  const isTextOnly = !!message.content
    && !message.file_url
    && !message.voice_url
    && !message.video_note_url
    && !message.poll
  const isSimpleParagraph = useMemo(() => {
    if (!isTextOnly || !message.content) return false
    const trimmed = message.content.trim()
    // Multi-paragraph (any blank line in the source) → fall back.
    if (/\n\s*\n/.test(trimmed)) return false
    // Anything that opens a non-<p> top-level block (heading, list,
    // quote, fenced code, hr) → no <p> override is hit, tail wouldn't
    // appear.
    if (/^(#|>|```|---|\*\s|-\s|\+\s|\d+\.\s)/.test(trimmed)) return false
    return true
  }, [isTextOnly, message.content])

  const inlineTimeColor = isMine ? 'rgba(255,255,255,0.7)' : 'var(--text-3)'
  const inlineTimeTail = useMemo(() => {
    if (!isSimpleParagraph) return null
    return (
      <span
        style={{
          float: 'right',
          display: 'inline-flex',
          // Pin the pill content to the BOTTOM of the line-box. Without
          // this it floats at the line's top edge, which read like the
          // timestamp was vertically centred with the text. Height tracks
          // --lh-msg (the same line-height the paragraph uses), so the
          // pill bottom always lands on the baseline of the last line —
          // no manual tuning when the type scale shifts between desktop
          // (1.4) and mobile (1.35).
          alignItems: 'flex-end',
          height: 'calc(1em * var(--lh-msg))',
          gap: 4,
          // Pull the pill apart from the last word so it doesn't crowd
          // the punctuation.
          marginLeft: 8,
          // Tight internal line-height so the pill's text baselines are
          // measured from its content, not from inherited line-height.
          lineHeight: 1,
          // userSelect:none so a "select all in bubble" copy doesn't pull
          // the timestamp into the clipboard with the message text.
          userSelect: 'none',
          WebkitUserSelect: 'none',
        }}
      >
        {message.is_edited && !isTemp && (
          <span style={{ color: inlineTimeColor, fontSize: 'var(--fs-bubble-time)', fontStyle: 'italic' }}>
            ({t('message.edited')})
          </span>
        )}
        <span style={{
          color: inlineTimeColor,
          fontSize: 'var(--fs-bubble-time)',
          letterSpacing: '0.02em',
          fontVariantNumeric: 'tabular-nums',
        }}>
          {formatTime(message.created_at)}
        </span>
        {isMine && showStatus && (
          isTemp ? <SendingIndicator /> : <ReadStatus isRead={!!message.is_read} />
        )}
      </span>
    )
  }, [isSimpleParagraph, message.is_edited, isTemp, message.created_at, isMine, showStatus, message.is_read, t, inlineTimeColor])

  const { blobUrl: imageBlobUrl } = useFileBlob(message.file_url ?? null)
  const senderAvatarSrc = useMemo(() => resolveAvatarUrl(message.sender_avatar), [message.sender_avatar])

  const forwardedFromName = message.forwarded_from_channel_name
    ? `#${message.forwarded_from_channel_name}`
    : message.forwarded_from_user_name || null

  const replySnippet = message.reply_to
    ? (message.reply_to.voice_url
        ? '🎙 Voice message'
        : message.reply_to.file_url
          ? '📎 Attachment'
          : message.reply_to.content || '…')
    : null

  // Shared bubble styles — see utils/bubbleStyles.js. Channels and the
  // single-post page use the same objects so voice cards render identically
  // across every surface.
  const sentStyle = SENT_BUBBLE_STYLE
  const recvStyle = RECV_BUBBLE_STYLE

  // Single source of truth for the per-message actions, parameterised by the
  // menu's own close fn. Both the mobile long-press menu and the desktop
  // right-click menu render from this, so they always offer the same set.
  // Each menu closes itself after an action runs (delete-for-everyone is the
  // exception: it must close BEFORE the confirm dialog opens, so it closes
  // here explicitly).
  const makeActions = (close) => ({
    onCopy:    message.content ? handleCopy : null,
    onEdit:    (onEdit && isMine && message.content && !message.voice_url && !message.video_note_url && !message.poll_id)
      ? () => onEdit(message) : null,
    onReply:   onReply   ? () => onReply(message)        : null,
    onForward: onForward ? () => onForward(message)      : null,
    onPin:     (onPin && !isPinned)   ? () => onPin(message.id)   : null,
    onUnpin:   (onUnpin && isPinned)  ? () => onUnpin(message.id) : null,
    onReport:  onReport  ? () => onReport(message)       : null,
    onDeleteMe: onDeleteMe ? () => onDeleteMe(message.id) : null,
    onRequestDeleteAll: (onDeleteAll && isMine) ? () => { close(); setConfirmDeleteAll(true) } : null,
    onReact:   onReact ? (type) => onReact(message.id, type) : null,
    myReactionType: (message.reactions || []).find(r => r.mine)?.type || null,
  })

  return (
    <motion.div
      className={`msg-row group flex items-end gap-2 ${isMine ? 'flex-row-reverse' : 'flex-row'}`}
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ type: 'spring', stiffness: 420, damping: 32 }}
    >
      {/* Avatar — received only */}
      {!isMine && (
        <button
          type="button"
          onClick={() => onProfileClick?.(message.sender_id)}
          className={`w-6 h-6 rounded-full flex items-center justify-center text-white font-semibold shrink-0 mb-0.5 overflow-hidden ${avatarClass(message.sender_name)}`}
          style={{
            fontSize: '10px',
            boxShadow: '0 0 0 2px rgba(255,255,255,0.08), 0 2px 10px rgba(0,0,0,0.4)',
            cursor: onProfileClick ? 'pointer' : 'default',
            border: 'none', padding: 0,
            transition: 'transform 0.15s, opacity 0.15s',
          }}
          onMouseEnter={e => { if (onProfileClick) e.currentTarget.style.opacity = '0.82' }}
          onMouseLeave={e => { e.currentTarget.style.opacity = '1' }}
        >
          {senderAvatarSrc
            ? <img src={senderAvatarSrc} alt="" width={24} height={24} loading="lazy" decoding="async" className="w-full h-full object-cover" />
            : initial
          }
        </button>
      )}

      <div
        className="flex flex-col gap-1 min-w-0"
        style={{
          maxWidth: '62%',
          alignItems: isMine ? 'flex-end' : 'flex-start',
          // While the context menu is open, hide the original bubble +
          // sender row so the user only sees the lifted clone above
          // the blur. Without this, a long-press at the bottom of the
          // chat would lift a clone upward but leave the original
          // ghost-blurred at the original spot — two copies of the
          // same message visible simultaneously, which reads as a
          // glitch. The clone's `cloneNode(true)` was made BEFORE this
          // re-render so it carries the full-opacity bubble; setting
          // the parent's CSS opacity to 0 here doesn't affect the
          // already-detached clone in the portal.
          opacity: ctxMenu ? 0 : 1,
          // Block taps while hidden so the user can't accidentally hit
          // the invisible bubble underneath the backdrop.
          pointerEvents: ctxMenu ? 'none' : 'auto',
          // Direction-specific transition timing tuned to the clone's
          // spring descent:
          //
          //   Open  → 0.16 s instant fade-out so the clone visibly
          //           "lifts off" the original's slot. (No delay.)
          //   Close → 0.18 s fade-in starting at 0.08 s, finishing at
          //           0.26 s. The clone keeps full opacity throughout
          //           its ~0.28 s spring back to anchor.top, then
          //           AnimatePresence unmounts it. By that point the
          //           original is already fully visible underneath, so
          //           clone removal causes zero visual change — the
          //           "message returned to its place" reads as a
          //           single seamless motion instead of a fade-gap.
          transition: ctxMenu
            ? 'opacity 0.16s ease'
            : 'opacity 0.18s ease 0.08s',
        }}
      >
        {/* Forwarded-from label */}
        {forwardedFromName && (
          <div
            className="flex items-center gap-1 px-1"
            style={{
              fontSize: 'var(--fs-bubble-time)',
              color: 'var(--text-3)',
              fontStyle: 'italic',
              letterSpacing: '0.01em',
            }}
          >
            <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <polyline points="15 10 20 15 15 20" />
              <path d="M4 4v7a4 4 0 004 4h12" />
            </svg>
            {t('message.forwardedFrom', { name: forwardedFromName })}
          </div>
        )}

        {/* Sender name — received only. Sized between bubble-time and msg
            so it reads as a "label" above the bubble without competing
            with the body text. */}
        {!isMine && (
          <span
            style={{
              color: 'var(--accent)',
              fontSize: 'var(--fs-service)',
              fontWeight: 600,
              paddingLeft: 2,
              letterSpacing: '-0.005em',
              lineHeight: 1.25,
            }}
          >
            {message.sender_name}
          </span>
        )}

        {/* Video note — standalone circle */}
        {message.video_note_url ? (
          <div
            onContextMenu={handleContextMenu}
            onClick={handleBubbleTap}
            style={{ userSelect: 'none', WebkitUserSelect: 'none' }}
            {...(!isTemp ? longPress : {})}
          >
            <VideoNotePlayer
              videoUrl={message.video_note_url}
              serverPosterUrl={message.video_note_poster_url}
              isMine={isMine}
              senderName={isMine ? 'Вы' : (message.sender_name || 'Неизвестный')}
              messageId={message.id}
              chatId={message.chat_id}
              chatTitle={chatTitle}
            />
          </div>
        ) : (
          /* Bubble — width/height: fit-content so the bubble hugs its
              children (image, text, attachment card) instead of letting
              the flex column's 62% slot dictate geometry. Prevents the
              old effect where a small image sat inside an oversized
              bubble. Flex col's max-width still caps long text. */
          <div
            className={`bubble-text break-words overflow-hidden ${isMine ? 'bubble-sent rounded-2xl rounded-br-md' : 'bubble-recv rounded-2xl rounded-bl-md'}`}
            style={{
              ...(isMine ? sentStyle : recvStyle),
              width: 'fit-content',
              height: 'fit-content',
              // Tailwind's text-sm (14 px) didn't track the responsive
              // type scale; reading from --fs-msg means desktop bubbles
              // sit at 14 / 1.4 and mobile bubbles bump to 16 / 1.35 to
              // match Telegram's iOS body text.
              fontSize: 'var(--fs-msg)',
              lineHeight: 'var(--lh-msg)',
            }}
            onContextMenu={handleContextMenu}
            onClick={handleBubbleTap}
            {...(!isTemp ? longPress : {})}
          >
            {/* Quoted reply-to block */}
            {message.reply_to && (
              <button
                type="button"
                onClick={() => onScrollTo?.(message.reply_to.id)}
                className="w-full text-left block"
                style={{
                  borderLeft: '3px solid var(--accent)',
                  background: isMine ? 'rgba(0,0,0,0.18)' : 'rgba(255,255,255,0.06)',
                  padding: '6px 10px',
                  margin: '8px 8px 0 8px',
                  borderRadius: 9,
                  cursor: 'pointer',
                  width: 'calc(100% - 16px)',
                  boxShadow: 'inset 0 1px 0 rgba(255,255,255,0.05)',
                }}
              >
                <div
                  style={{
                    fontSize: 'var(--fs-bubble-time)',
                    color: 'var(--accent)',
                    fontWeight: 700,
                    marginBottom: 2,
                    letterSpacing: '0.01em',
                    lineHeight: 1.25,
                  }}
                >
                  {message.reply_to.sender_name}
                </div>
                <div
                  style={{
                    fontSize: 'var(--fs-list-preview)',
                    lineHeight: 1.3,
                    color: 'var(--text-2)',
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    whiteSpace: 'nowrap',
                  }}
                >
                  {replySnippet}
                </div>
              </button>
            )}

            {message.poll ? (
              <PollView
                poll={message.poll}
                onVote={(pollId, optId) => onVotePoll?.(message.id, pollId, optId)}
                isMine={isMine}
              />
            ) : message.voice_url ? (
              <VoicePlayer
                voiceUrl={message.voice_url}
                duration={message.voice_duration}
                waveform={message.waveform_data}
                isMine={isMine}
                senderName={isMine ? 'Вы' : (message.sender_name || 'Неизвестный')}
                messageId={message.id}
                chatId={message.chat_id}
                chatTitle={chatTitle}
                // Pull the message timestamp + read status INTO the player
                // (footer row becomes "duration | spacer | edited / time /
                // status"). The external timestamp block below skips voice
                // when these props are set, so the time is no longer
                // floating detached under the avatar.
                messageTime={formatTime(message.created_at)}
                messageEdited={message.is_edited && !isTemp ? t('message.edited') : null}
                messageStatus={
                  isMine && showStatus
                    ? (isTemp ? <SendingIndicator /> : <ReadStatus isRead={!!message.is_read} />)
                    : null
                }
              />
            ) : (
              <>
                {message.file_url && (() => {
                  // Branch on file_mime for rich attachments. Legacy rows
                  // (inserted before file_mime existed) have no mime — we
                  // default them to the original image-only path so
                  // existing chat history keeps rendering the same way.
                  const mime = (message.file_mime || '').toLowerCase()
                  const isImage = !mime || mime.startsWith('image/')
                  const isVideo = mime.startsWith('video/')
                  const isAudio = mime.startsWith('audio/')

                  if (isImage) {
                    return (
                      <ChatImage
                        message={message}
                        blobUrl={imageBlobUrl}
                        layoutIdVal={`msg-img-${message.id}`}
                        isTemp={isTemp}
                        fullImage={fullImage}
                        onOpen={() => setFullImage(true)}
                        onMediaLoad={onMediaLoad}
                      />
                    )
                  }

                  if (isVideo) {
                    return (
                      <div className="p-2">
                        <video
                          // iOS Safari renders a gray box for `<video preload="metadata">`
                          // until the user taps it — the decoder loads metadata
                          // (duration, dimensions) but never paints a frame.
                          // Belt-and-braces fix: the `#t=0.1` media-fragment URI
                          // tells the browser to seek to 0.1s on load (works on
                          // HTTP URLs reliably; some browsers also honour it on
                          // blob URLs), AND the imperative `currentTime = 0.1`
                          // in onLoadedMetadata covers the cases where the
                          // fragment is ignored. Both flow into the same render
                          // — once a frame is decoded at 0.1s the bubble shows
                          // it as a thumbnail until the user hits play.
                          src={imageBlobUrl ? `${imageBlobUrl}#t=0.1` : undefined}
                          controls
                          preload="metadata"
                          playsInline
                          style={{
                            maxWidth: '100%',
                            maxHeight: 320,
                            borderRadius: 10,
                            background: '#000',
                            display: 'block',
                          }}
                          onLoadedMetadata={(e) => {
                            try { e.currentTarget.currentTime = 0.1 } catch { /* element gone */ }
                            onMediaLoad?.()
                          }}
                        />
                      </div>
                    )
                  }

                  if (isAudio) {
                    return (
                      <div className="p-2">
                        <audio
                          src={imageBlobUrl || undefined}
                          controls
                          preload="metadata"
                          style={{ width: '100%', minWidth: 220 }}
                        />
                      </div>
                    )
                  }

                  // Document — PDF, DOCX, archives, TXT, anything
                  // non-media. Click the card body to preview
                  // inline (FilePreviewModal); click the download
                  // icon for the old "save to disk" flow.
                  return (
                    <div className="p-2">
                      <DocumentCard
                        url={message.file_url}
                        name={message.file_name}
                        size={message.file_size}
                        mime={message.file_mime}
                        isMine={isMine}
                        onPreview={setFilePreview}
                      />
                    </div>
                  )
                })()}
                {message.content && (
                  <div className="px-3.5 py-2">
                    <RichText content={message.content} tail={inlineTimeTail} />
                  </div>
                )}
                {/* When a message is image-only (no caption) the bubble
                    used to render an 8-px spacer below the image for
                    "breathing room" — which actually read as a solid
                    coloured band under the photo. The bubble's own
                    border-radius + overflow-hidden already rounds the
                    bottom corners cleanly, so no filler is needed. */}
              </>
            )}
          </div>
        )}

        {/* Timestamp + read status — only rendered for non-text-only or
           multi-paragraph / markdown-block content. Simple text bubbles
           get the time pill embedded inside the last paragraph (see
           inlineTimeTail) so the layout matches Telegram. Voice messages
           also opt out: the time + status is rendered INSIDE the
           VoicePlayer's footer row (right side, opposite the duration)
           so it sits on the bubble's edge instead of detaching beneath
           the avatar. See VoicePlayer's messageTime / messageStatus. */}
        {!isSimpleParagraph && !message.voice_url && (
          <div className="flex items-center gap-1.5">
            {message.is_edited && !isTemp && (
              <span style={{ color: 'var(--text-3)', fontSize: 'var(--fs-bubble-time)', fontStyle: 'italic' }}>
                ({t('message.edited')})
              </span>
            )}
            <span
              style={{
                color: 'var(--text-3)',
                fontSize: 'var(--fs-bubble-time)',
                paddingLeft: 2,
                paddingRight: 2,
                letterSpacing: '0.02em',
                fontVariantNumeric: 'tabular-nums',
              }}
            >
              {formatTime(message.created_at)}
            </span>
            {isMine && showStatus && (
              isTemp
                ? <SendingIndicator />
                : <ReadStatus isRead={!!message.is_read} />
            )}
          </div>
        )}

        {/* Reactions — pills only. The "+" picker has been retired in favour
           of double-tap (heart) and the long-press menu's reaction strip. */}
        <ReactionBar
          reactions={message.reactions || []}
          onReact={(type) => onReact?.(message.id, type)}
          disabled={String(message.id).startsWith('temp-')}
        />
      </div>

      {/* Context menu — mobile long-press (lifted clone + full-screen blur) */}
      <AnimatePresence>
        {ctxMenu && !isTemp && (
          <MessageContextMenu
            x={ctxMenu.x}
            y={ctxMenu.y}
            rect={ctxMenu.rect}
            bubbleEl={ctxMenu.bubbleEl}
            isMine={isMine}
            {...makeActions(closeMenu)}
            onClose={closeMenu}
            t={t}
          />
        )}
      </AnimatePresence>

      {/* Context menu — desktop right-click (flat menu at the cursor, no
          full-screen blur; the chat behind stays sharp) */}
      <AnimatePresence>
        {desktopMenu && !isTemp && (
          <DesktopContextMenu
            x={desktopMenu.x}
            y={desktopMenu.y}
            isMine={isMine}
            {...makeActions(closeDesktopMenu)}
            onClose={closeDesktopMenu}
            t={t}
          />
        )}
      </AnimatePresence>

      {/* "Delete for everyone" confirmation */}
      <AnimatePresence>
        {confirmDeleteAll && !isTemp && (
          <ConfirmDialog
            onConfirm={() => { onDeleteAll(message.id); setConfirmDeleteAll(false) }}
            onCancel={() => { setConfirmDeleteAll(false) }}
            t={t}
          />
        )}
      </AnimatePresence>

      {/* File preview modal — portal'd so it escapes the bubble's
          overflow clip. Unmounts on close, so useFileBlob inside the
          modal revokes the blob URL for free. */}
      {filePreview && (
        <FilePreviewModal
          url={filePreview.url}
          name={filePreview.name}
          mime={filePreview.mime}
          size={filePreview.size}
          onClose={() => setFilePreview(null)}
        />
      )}

      {/* Premium fullscreen viewer for photos. Kept separate from
          FilePreviewModal because the image UX deserves sender/date
          context and action buttons that don't apply to PDFs / text.
          We pass the bubble's already-loaded blob URL through so the
          modal renders its image on the first frame — re-fetching via
          useFileBlob inside the modal produced a black viewer for
          the ~100ms the server round-trip took. */}
      {fullImage && message.file_url && (
        <FullImageModal
          blobUrl={imageBlobUrl}
          url={message.file_url}
          senderName={isMine ? 'Вы' : (message.sender_name || '')}
          createdAt={message.created_at}
          isMine={isMine}
          layoutId={`msg-img-${message.id}`}
          onClose={() => setFullImage(false)}
          onForward={onForward ? () => onForward(message) : undefined}
          onDelete={onDeleteAll ? () => onDeleteAll(message.id) : undefined}
        />
      )}
    </motion.div>
  )
}

export default memo(MessageBubble)
