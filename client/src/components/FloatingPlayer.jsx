import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { useLocation } from 'react-router-dom'
import { useMediaPlayer } from '../context/MediaPlayerContext'
import { useFileBlob } from '../hooks/useFileBlob'

const PLAYER_W = 168
const EDGE_PAD = 8

// Singleton owner of THE <video> element. The element is created once
// imperatively (never rendered by React), and is physically moved via
// appendChild between two targets:
//
//   • A slot inside the VideoNotePlayer bubble — when the user is in the
//     chat that originated the media AND that bubble is mounted. Keeps
//     video frames decoding (browsers freeze playback for hidden media).
//   • A slot in the floating PiP chrome in the viewport corner — for
//     every other route.
//
// Only one <video> exists at a time, so no audio dedup, no reload when
// switching contexts, and the PiP "disappears → reappears" transition
// is literally free.
export default function FloatingPlayer() {
  const { current } = useMediaPlayer()
  const hasMedia = !!(current && current.kind === 'video')

  const videoRef   = useRef(null)    // actual <video> element (imperative)
  const parkingRef = useRef(null)    // hidden default parent for the video

  // Create the element once on mount, park it in a hidden div. Always
  // there so the FloatingPlayer body can grab it by ref without a
  // complicated lifecycle.
  useEffect(() => {
    const v = document.createElement('video')
    v.setAttribute('playsinline', '')
    v.playsInline = true
    v.preload = 'auto'
    v.muted = true
    Object.assign(v.style, {
      width:          '100%',
      height:         '100%',
      objectFit:      'cover',
      objectPosition: 'center',
      display:        'block',
      background:     '#111',
      pointerEvents:  'none',
      // GPU-layer hint. Without this, Android Chrome's compositor
      // sometimes loses the video's rendering surface after the element
      // is moved between parents via appendChild — the decoder keeps
      // running (currentTime advances, audio plays, `ended` fires) but
      // no frames are painted, exactly the symptom we caught in the
      // heartbeat trace. Forcing a stable GPU layer + will-change keeps
      // the surface alive across reparenting.
      transform:      'translateZ(0)',
      willChange:     'transform',
    })
    videoRef.current = v
    if (parkingRef.current) parkingRef.current.appendChild(v)

    return () => {
      try { v.pause() } catch { /* ignore */ }
      if (v.parentNode) v.parentNode.removeChild(v)
      videoRef.current = null
    }
  }, [])

  return (
    <>
      {/*
        Off-screen parking lot for the <video> when it's not in a slot
        yet. Crucially NOT `display: none`: a hidden parent denies the
        video a real layout box, and on Android Chrome the compositor
        never establishes a rendering surface for it. When we later
        appendChild the same element into a visible slot, the decoder
        runs (audio plays, currentTime advances, `ended` fires) but no
        frames ever paint on screen — confirmed via heartbeat trace.
        Positioning the parking off-screen instead gives the video a
        proper layout the entire time, and the GPU surface survives the
        appendChild move.
      */}
      <div
        ref={parkingRef}
        aria-hidden
        style={{
          position: 'fixed',
          left: -9999,
          top: -9999,
          width: 1,
          height: 1,
          overflow: 'hidden',
          pointerEvents: 'none',
        }}
      />
      <AnimatePresence>
        {hasMedia && <ActivePlayer key={current.url} videoRef={videoRef} />}
      </AnimatePresence>
    </>
  )
}

function ActivePlayer({ videoRef }) {
  const {
    current, updateState, setControls, signalEnded,
    bubbleSlotsRef, slotVersion,
  } = useMediaPlayer()
  const { blobUrl, loading } = useFileBlob(current?.url ?? null)

  const floatingSlotRef = useRef(null)
  const location = useLocation()

  const [constraints, setConstraints] = useState(() => computeConstraints())
  useEffect(() => {
    const onResize = () => setConstraints(computeConstraints())
    window.addEventListener('resize', onResize)
    window.addEventListener('orientationchange', onResize)
    return () => {
      window.removeEventListener('resize', onResize)
      window.removeEventListener('orientationchange', onResize)
    }
  }, [])

  // ── Video lifecycle ───────────────────────────────────────────────────
  useEffect(() => {
    const v = videoRef.current
    if (!v || !blobUrl) return
    v.src = blobUrl
    v.playbackRate          = current?.rate || 1
    v.preservesPitch        = true
    v.mozPreservesPitch     = true
    v.webkitPreservesPitch  = true
    // Try unmuted from the start. The previous `muted=true → play() →
    // muted=false on .then()` dance was lifted from the autoplay-policy
    // playbook for SILENT autoplay (no user gesture available), but here
    // playback is always triggered by a user tap on a bubble — the
    // gesture is fresh and audible play() is allowed. Toggling muted
    // mid-playback was specifically what caused Android Chrome to
    // hiccup the video decoder a few frames in (audio kept decoding
    // because its track has an independent clock). Falling back to
    // muted only if play() actually rejects keeps the autoplay-blocked
    // edge cases working without affecting the common path.
    v.muted = false

    const onPlay   = () => updateState({ isPlaying: true })
    const onPause  = () => updateState({ isPlaying: false })
    const onTime   = () => {
      if (v.duration && isFinite(v.duration)) {
        updateState({ progress: v.currentTime / v.duration, duration: v.duration })
      }
    }
    const onEnded  = () => signalEnded()

    // ── Diagnostic listeners (Android freeze investigation) ──────────
    // Mirror every meaningful media event into the console with the
    // current playback time + readyState. When a freeze repro happens,
    // chrome://inspect's console will show the exact sequence right up
    // to the stall — `waiting` / `stalled` / `error` / `suspend` are
    // the smoking guns; `MEDIA_ERR_DECODE` (3) on `error` confirms a
    // bad video-track payload, `MEDIA_ERR_SRC_NOT_SUPPORTED` (4)
    // points at codec / container negotiation.
    const debugLog = (label) => () => {
      try {
        const e = v.error
        // eslint-disable-next-line no-console
        console.log(
          `[video-debug] ${label}`,
          'currentTime=', v.currentTime?.toFixed?.(3),
          'readyState=', v.readyState,
          'networkState=', v.networkState,
          'paused=', v.paused,
          'ended=', v.ended,
          e ? `error.code=${e.code} error.message=${e.message}` : '',
        )
      } catch { /* never let logging itself break playback */ }
    }
    const dbgLoadStart   = debugLog('loadstart')
    const dbgLoadedMeta  = debugLog('loadedmetadata')
    const dbgLoadedData  = debugLog('loadeddata')
    const dbgCanPlay     = debugLog('canplay')
    const dbgPlaying     = debugLog('playing')
    const dbgWaiting     = debugLog('waiting')   // ← decoder ran out of data
    const dbgStalled     = debugLog('stalled')   // ← network kept silent ≥ 3s
    const dbgSuspend     = debugLog('suspend')
    const dbgError       = debugLog('error')
    const dbgEnded       = debugLog('ended')
    const dbgRateChange  = debugLog('ratechange')
    v.addEventListener('loadstart',      dbgLoadStart)
    v.addEventListener('loadedmetadata', dbgLoadedMeta)
    v.addEventListener('loadeddata',     dbgLoadedData)
    v.addEventListener('canplay',        dbgCanPlay)
    v.addEventListener('playing',        dbgPlaying)
    v.addEventListener('waiting',        dbgWaiting)
    v.addEventListener('stalled',        dbgStalled)
    v.addEventListener('suspend',        dbgSuspend)
    v.addEventListener('error',          dbgError)
    v.addEventListener('ended',          dbgEnded)
    v.addEventListener('ratechange',     dbgRateChange)

    // Half-second heartbeat: logs currentTime + parent-node identity
    // even when no media event fires. If the user perceives a freeze
    // while currentTime KEEPS advancing here, the issue is render-only
    // (frames decode, but Android Chrome's compositor lost the surface
    // — usually after `appendChild` reparented the element). If
    // currentTime ALSO stops advancing, decoder genuinely stalled.
    const heartbeat = setInterval(() => {
      try {
        const parent = v.parentNode
        const parentTag = parent ? `${parent.tagName?.toLowerCase?.() || '?'}#${parent.id || ''}.${parent.className || ''}` : 'detached'
        // eslint-disable-next-line no-console
        console.log(
          `[video-debug] heartbeat`,
          'currentTime=', v.currentTime?.toFixed?.(3),
          'paused=', v.paused,
          'readyState=', v.readyState,
          'visible=', v.offsetWidth > 0 && v.offsetHeight > 0,
          'parent=', parentTag.slice(0, 80),
        )
      } catch { /* never let logging break playback */ }
    }, 500)

    v.addEventListener('play',       onPlay)
    v.addEventListener('pause',      onPause)
    v.addEventListener('timeupdate', onTime)
    v.addEventListener('ended',      onEnded)

    setControls({
      play:    () => v.play().catch(() => {}),
      pause:   () => { try { v.pause() } catch { /* ignore */ } },
      setRate: r => { v.playbackRate = r },
      seek: r => {
        if (v.duration && isFinite(v.duration)) {
          v.currentTime = Math.max(0, Math.min(1, r)) * v.duration
        }
      },
    })

    // Direct unmuted play; only fall back to a muted retry if the UA
    // refuses (autoplay-blocked / no fresh user activation). On the
    // happy path (user tapped a bubble) this avoids the muted-toggle
    // race on Android Chrome that froze the video decoder mid-stream.
    const p = v.play()
    if (p && typeof p.then === 'function') {
      p.then(() => updateState({ isPlaying: true }))
       .catch(() => {
         try {
           v.muted = true
           const p2 = v.play()
           if (p2 && typeof p2.then === 'function') {
             p2.then(() => updateState({ isPlaying: true }))
               .catch(() => updateState({ isPlaying: false }))
           }
         } catch { updateState({ isPlaying: false }) }
       })
    }

    return () => {
      v.removeEventListener('play',       onPlay)
      v.removeEventListener('pause',      onPause)
      v.removeEventListener('timeupdate', onTime)
      v.removeEventListener('ended',      onEnded)
      v.removeEventListener('loadstart',      dbgLoadStart)
      v.removeEventListener('loadedmetadata', dbgLoadedMeta)
      v.removeEventListener('loadeddata',     dbgLoadedData)
      v.removeEventListener('canplay',        dbgCanPlay)
      v.removeEventListener('playing',        dbgPlaying)
      v.removeEventListener('waiting',        dbgWaiting)
      v.removeEventListener('stalled',        dbgStalled)
      v.removeEventListener('suspend',        dbgSuspend)
      v.removeEventListener('error',          dbgError)
      v.removeEventListener('ended',          dbgEnded)
      v.removeEventListener('ratechange',     dbgRateChange)
      clearInterval(heartbeat)
      try { v.pause() } catch { /* ignore */ }
      // Detach from the (soon-to-be-revoked) blob URL before useFileBlob's
      // cleanup tick runs. Otherwise the browser prints a harmless but
      // noisy `net::ERR_FILE_NOT_FOUND blob:…` whenever the video ends
      // or the chain swaps to the next media.
      try {
        v.removeAttribute('src')
        v.load()
      } catch { /* ignore */ }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [blobUrl, current?.id])

  // Keep playbackRate in sync when MediaHeader flips speed.
  useEffect(() => {
    if (videoRef.current && current?.rate != null) {
      videoRef.current.playbackRate = current.rate
    }
  }, [current?.rate])

  // ── Imperative DOM placement ──────────────────────────────────────────
  // Runs every time the location, active URL or bubble-slot registry
  // changes. Picks the bubble slot when we're in the origin chat, else
  // the floating-PiP slot. appendChild on a playing <video> does NOT
  // pause it — frames continue to decode wherever it's parented.
  // Inline when the user is on the route that owns this media. contextPath
  // is explicit (set by the caller — channels use /chats/channel/<id>); for
  // legacy callers that only passed chatId we fall back to the old /chats/<id>.
  const originPath = current?.contextPath
    || (current?.chatId != null ? `/chats/${current.chatId}` : null)
  const inSameChat = !!(originPath && location.pathname === originPath)
  const bubbleSlot = current?.url ? bubbleSlotsRef.current.get(String(current.url)) : null
  const showFloating = !(inSameChat && bubbleSlot)

  useLayoutEffect(() => {
    const v = videoRef.current
    if (!v || !current) return
    const target = (inSameChat && bubbleSlot) ? bubbleSlot : floatingSlotRef.current
    if (target && v.parentNode !== target) {
      target.appendChild(v)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [current?.url, location.pathname, slotVersion, showFloating])

  if (!current) return null

  const { isPlaying, progress, senderName, isMine } = current
  const ringColor = isMine ? 'rgba(255,255,255,0.92)' : 'var(--accent)'

  const handleTogglePlay = (e) => {
    e.stopPropagation()
    const v = videoRef.current
    if (!v) return
    if (v.paused) v.play().catch(() => {})
    else          v.pause()
  }

  return (
    <AnimatePresence>
      {showFloating && (
        <motion.div
          key="floating-pip"
          drag
          dragConstraints={constraints}
          dragElastic={0.12}
          dragMomentum={false}
          initial={{ opacity: 0, scale: 0.85, y: 20 }}
          animate={{ opacity: 1, scale: 1,    y: 0 }}
          exit={{    opacity: 0, scale: 0.85, y: 20 }}
          transition={{ type: 'spring', stiffness: 320, damping: 28 }}
          className="fixed select-none"
          style={{
            bottom: 16,
            right:  16,
            width:  PLAYER_W,
            height: PLAYER_W,
            zIndex: 9999,
            borderRadius: '50%',
            touchAction: 'none',
            cursor: 'grab',
            boxShadow: '0 24px 56px rgba(0,0,0,0.55)',
          }}
          whileDrag={{ cursor: 'grabbing', scale: 1.04 }}
        >
          <div
            onClick={handleTogglePlay}
            onPointerDown={e => e.stopPropagation()}
            className="relative cursor-pointer"
            style={{ width: PLAYER_W, height: PLAYER_W }}
          >
            {/* Progress ring */}
            <svg
              className="absolute inset-0 pointer-events-none"
              width={PLAYER_W} height={PLAYER_W}
              style={{ transform: 'rotate(-90deg)', zIndex: 2 }}
            >
              <circle cx={PLAYER_W / 2} cy={PLAYER_W / 2} r={PLAYER_W / 2 - 3}
                fill="none" stroke="rgba(255,255,255,0.14)" strokeWidth={3} />
              <circle cx={PLAYER_W / 2} cy={PLAYER_W / 2} r={PLAYER_W / 2 - 3}
                fill="none" stroke={ringColor} strokeWidth={3}
                strokeLinecap="round"
                strokeDasharray={2 * Math.PI * (PLAYER_W / 2 - 3)}
                strokeDashoffset={2 * Math.PI * (PLAYER_W / 2 - 3) * (1 - (progress || 0))}
                style={{ transition: 'stroke-dashoffset 0.18s linear' }}
              />
            </svg>

            {/* Video lives inside this slot — FloatingPlayer imperatively
               appends the one global <video> here via appendChild. */}
            <div
              ref={floatingSlotRef}
              className="absolute rounded-full overflow-hidden"
              style={{
                top: 6, left: 6, right: 6, bottom: 6,
                background: '#111',
                zIndex: 1,
                transform: 'translateZ(0)',
              }}
            />

            {/* Play/pause overlay */}
            <AnimatePresence>
              {(!isPlaying || loading) && (
                <motion.div
                  key="pip-playpause"
                  initial={{ opacity: 0, scale: 0.7 }}
                  animate={{ opacity: 1, scale: 1 }}
                  exit={{ opacity: 0, scale: 0.7 }}
                  transition={{ duration: 0.14 }}
                  className="absolute inset-0 flex items-center justify-center pointer-events-none"
                  style={{ zIndex: 3 }}
                >
                  <div
                    className="rounded-full flex items-center justify-center"
                    style={{
                      width: 48, height: 48,
                      background: 'rgba(0,0,0,0.55)',
                      backdropFilter: 'blur(6px)',
                      WebkitBackdropFilter: 'blur(6px)',
                      border: '1px solid rgba(255,255,255,0.22)',
                    }}
                  >
                    {loading ? (
                      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="white" strokeWidth="2.5" strokeLinecap="round" className="animate-spin">
                        <path d="M12 2v4M12 18v4M4.93 4.93l2.83 2.83M16.24 16.24l2.83 2.83M2 12h4M18 12h4" />
                      </svg>
                    ) : (
                      <svg width="18" height="18" viewBox="0 0 24 24" fill="white" style={{ marginLeft: 2 }}>
                        <path d="M7 4v16l13-8z"/>
                      </svg>
                    )}
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
          </div>

          {senderName && (
            <div
              className="absolute left-1/2 -translate-x-1/2 pointer-events-none"
              style={{
                bottom: -22,
                fontSize: 10.5,
                color: '#fff',
                background: 'rgba(0,0,0,0.55)',
                padding: '2px 10px',
                borderRadius: 999,
                backdropFilter: 'blur(6px)',
                WebkitBackdropFilter: 'blur(6px)',
                maxWidth: PLAYER_W + 40,
                whiteSpace: 'nowrap',
                overflow: 'hidden',
                textOverflow: 'ellipsis',
              }}
            >
              {senderName}
            </div>
          )}
        </motion.div>
      )}
    </AnimatePresence>
  )
}

function computeConstraints() {
  if (typeof window === 'undefined') {
    return { top: -9999, left: -9999, right: 9999, bottom: 9999 }
  }
  const w = window.innerWidth
  const h = window.innerHeight
  return {
    top:    -(h - PLAYER_W - EDGE_PAD * 2),
    left:   -(w - PLAYER_W - EDGE_PAD * 2),
    right:  0,
    bottom: 0,
  }
}
