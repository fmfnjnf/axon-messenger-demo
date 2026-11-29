import { useRef, useEffect, useLayoutEffect, useState } from 'react'
import { motion, AnimatePresence } from 'framer-motion'
import { useMediaPlayer } from '../context/MediaPlayerContext'
import { getSavedRate } from '../utils/playbackRate'
import { pickInitialPoster } from './videoNotePosterSource'
import api from '../api/axios'

// Idle circle size (pre-tap, or after playback ends). SIZE_ACTIVE is used
// while this bubble is the currently-playing media — the layout slot grows,
// neighbouring messages reflow, and it shrinks back to SIZE_IDLE when the
// video ends (FloatingPlayer flips isThisActive off via signalEnded).
//
// These are the desktop / large-phone *ideals*. Actual rendered size is
// capped per-viewport by useResponsiveCircleSize below — phones narrower
// than ≈430 CSS px (everything below iPhone Pro Max) used to push the
// fixed 350 px active circle past the chat container's right edge,
// producing horizontal page scroll. The cap reserves 72 px of horizontal
// budget on every viewport: 40 (messagesContainer px-5 total) + 24
// (received-message avatar w-6) + 8 (gap-2). Sent-message kruzhki get a
// tiny extra gutter on phones — visually invisible.
const SIZE_IDLE   = 260
const SIZE_ACTIVE = 350
const HORIZONTAL_RESERVE = 72
const MIN_USABLE_SIZE   = 160

function useResponsiveCircleSize(idle, active) {
  const [vw, setVw] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth : Infinity
  )
  useEffect(() => {
    if (typeof window === 'undefined') return
    const onResize = () => setVw(window.innerWidth)
    window.addEventListener('resize', onResize)
    // iOS Safari doesn't always fire `resize` on rotation, but does on
    // `orientationchange`. Listening to both keeps the cap accurate
    // through portrait↔landscape and split-view transitions.
    window.addEventListener('orientationchange', onResize)
    return () => {
      window.removeEventListener('resize', onResize)
      window.removeEventListener('orientationchange', onResize)
    }
  }, [])
  const cap = Math.max(MIN_USABLE_SIZE, vw - HORIZONTAL_RESERVE)
  return {
    idle:   Math.min(idle, cap),
    active: Math.min(active, cap),
  }
}

// ── First-frame poster cache ─────────────────────────────────────────────
// Module-level cache of captured first-frame poster blob URLs, keyed by
// the durable videoUrl. Re-mounts of the same kruzhok (scroll, chat
// switch and back) render instantly from cache without re-fetching the
// video or re-running canvas capture. Lives for the SPA session — each
// JPEG is ≈10 KB so a few dozen entries are cheap.
//
// Why bother capturing posters instead of just rendering <video> for the
// thumbnail: iOS Safari has a hard cap on simultaneous video decoders
// (≈4-16 on modern iOS, fewer on older). Each kruzhok used to be a
// <video> element with src set, which counted against that cap. When
// the user tapped a kruzhok, the global FloatingPlayer's <video> kicked
// off a new decoder, iOS evicted GPU surfaces of the others to free
// room, and every thumbnail flashed to the dark wrapper background for
// a moment until iOS got around to repainting them. Rendering
// thumbnails as <img> from a one-time canvas snapshot leaves only one
// <video> in the DOM at a time (the global FloatingPlayer one), so iOS
// never has to evict anything to make room.
const posterCache     = new Map()  // videoUrl → posterBlobUrl
const captureInFlight = new Map()  // videoUrl → Promise<posterBlobUrl>

// ── Capture concurrency throttle ─────────────────────────────────────────
// iOS Safari caps simultaneous video decoders at ~4-16 (fewer on older
// devices). When the user scrolls fast and a dozen VideoNotePlayer
// bubbles enter the viewport in the same frame, each fires capturePoster
// → each creates a hidden <video> → the cap saturates → late-comers
// never fire `loadeddata` → 8s timeout → posterError gets latched on
// those bubble instances, and the gate at the capture effect's deps
// won't retry, leaving the gray "play button only" placeholder the user
// reported. Serialising captures to MAX_CONCURRENT keeps decoder pressure
// well under the cap. The 8s timeout below counts from when the queued
// run starts, not from enqueue, so queue wait time is free.
const MAX_CONCURRENT_CAPTURES = 2
let activeCaptures = 0
const captureQueue = []
function pumpCaptureQueue() {
  while (activeCaptures < MAX_CONCURRENT_CAPTURES && captureQueue.length > 0) {
    const job = captureQueue.shift()
    activeCaptures++
    job.run().then(job.resolve, job.reject).finally(() => {
      activeCaptures--
      pumpCaptureQueue()
    })
  }
}
function enqueueCapture(runFn) {
  return new Promise((resolve, reject) => {
    captureQueue.push({ run: runFn, resolve, reject })
    pumpCaptureQueue()
  })
}

// One end-to-end capture attempt: fetch (or borrow) the bytes, decode in
// a hidden <video>, draw the first frame, return a poster blob URL.
// Wrapped by `capturePoster` below in a retry loop because iOS Safari
// loses captures under transient pressure (decoder cap, scroll-driven
// resource throttling, page-visibility changes mid-pipeline) and a
// single failure used to latch the gray "play-only" placeholder for
// the rest of the bubble's mount lifetime.
async function captureOnce(videoUrl) {
  return enqueueCapture(async () => {
    // Pull the video bytes ourselves rather than borrowing a blob URL
    // from a bubble's lifecycle: when the bubble unmounts mid-capture
    // its cleanup would revoke the URL out from under our in-flight
    // decoder, and the capture would reject spuriously.
    let tmpBlobUrl
    let ownTmpBlob = false
    if (videoUrl.startsWith('blob:')) {
      tmpBlobUrl = videoUrl
    } else {
      const filename = videoUrl.split('/').pop()
      const res = await api.get(
        `/api/files/${encodeURIComponent(filename)}`,
        { responseType: 'blob' }
      )
      tmpBlobUrl = URL.createObjectURL(res.data)
      ownTmpBlob = true
    }

    // Hidden host keeps the temp <video> in a real layout box during
    // capture. iOS Safari refuses to paint a frame for a video that
    // doesn't have a layout slot — play() resolves but no pixels ever
    // land in the decoder surface, and drawImage paints the wrapper
    // background instead. Same off-screen-but-positioned trick the
    // FloatingPlayer parking lot uses for the global player.
    const host = document.createElement('div')
    Object.assign(host.style, {
      position: 'fixed',
      left: '-9999px',
      top:  '-9999px',
      width:  '1px',
      height: '1px',
      overflow: 'hidden',
      pointerEvents: 'none',
    })
    document.body.appendChild(host)

    try {
      const v = document.createElement('video')
      v.muted = true
      v.playsInline = true
      // Legacy iOS Safari (iOS 9) attribute — modern `playsInline` JSX
      // prop covers the rest, but setting both avoids fullscreen
      // takeover on older iPadOS/iOS builds still in the wild.
      v.setAttribute('webkit-playsinline', 'true')
      v.setAttribute('playsinline', 'true')
      // `metadata` alone leaves iOS Safari with a decoded header but no
      // painted frame; `auto` pulls enough data for the play→pause
      // trick below to produce a real frame. Bandwidth is fine — the
      // kruzhok is already capped at 320×320 / 600 kbps server-side.
      v.preload = 'auto'
      host.appendChild(v)
      v.src = tmpBlobUrl

      await new Promise((resolve, reject) => {
        let done = false
        const finish = (cb) => {
          if (done) return
          done = true
          v.removeEventListener('loadeddata', onReady)
          v.removeEventListener('error',      onError)
          cb()
        }
        const onReady = () => finish(() => resolve())
        const onError = () => finish(() => reject(new Error('video load error')))
        v.addEventListener('loadeddata', onReady)
        v.addEventListener('error',      onError)
        // Worst-case ceiling — corrupt uploads or unsupported codecs
        // would otherwise leave the bubble stuck in a permanent
        // spinner. 8s is plenty for a 5 MB capped clip on cellular.
        setTimeout(() => finish(() => reject(new Error('video load timeout'))), 8000)
      })

      // iOS Safari refuses to paint the first frame from a seek alone,
      // but allows silent autoplay for muted+playsinline media — so a
      // quick play→pause forces the decoder to render one frame, which
      // drawImage can then read. Desktop / Android usually have a
      // frame ready by `loadeddata` so this is a no-op for them; we
      // run it unconditionally because the cost is negligible.
      try { v.currentTime = 0.05 } catch { /* not seekable yet */ }
      try {
        const p = v.play()
        if (p && typeof p.then === 'function') await p
        v.pause()
      } catch { /* drawImage may still succeed; outer catch handles failure */ }

      const w = v.videoWidth  || SIZE_IDLE
      const h = v.videoHeight || SIZE_IDLE
      const canvas = document.createElement('canvas')
      canvas.width  = w
      canvas.height = h
      canvas.getContext('2d').drawImage(v, 0, 0, w, h)

      const posterUrl = await new Promise((resolve, reject) => {
        canvas.toBlob(
          b => b ? resolve(URL.createObjectURL(b)) : reject(new Error('toBlob returned null')),
          'image/jpeg',
          0.85
        )
      })

      // Release this temp video's decoder before we leave so iOS stops
      // counting it against its simultaneous-decoder cap before GC
      // runs. Same hygiene as FloatingPlayer's cleanup path.
      try {
        v.removeAttribute('src')
        v.load()
      } catch { /* element will be GC'd anyway */ }

      posterCache.set(videoUrl, posterUrl)
      return posterUrl
    } finally {
      try { document.body.removeChild(host) } catch { /* ignore */ }
      if (ownTmpBlob) URL.revokeObjectURL(tmpBlobUrl)
    }
  })
}

// Backoff between attempts. Spreads load over time so a transient iOS
// resource squeeze (decoder cap saturated, scroll-throttled fetches,
// page hidden mid-decode) has room to clear before we try again. All
// mounted bubbles for the same URL share one promise via captureInFlight,
// so retries are paid once globally — not per-bubble.
const CAPTURE_RETRY_DELAYS = [1200, 3000]

async function capturePoster(videoUrl) {
  const cached = posterCache.get(videoUrl)
  if (cached) return cached
  const inflight = captureInFlight.get(videoUrl)
  if (inflight) return inflight

  const promise = (async () => {
    let lastErr = null
    for (let attempt = 0; attempt <= CAPTURE_RETRY_DELAYS.length; attempt++) {
      if (attempt > 0) {
        await new Promise(r => setTimeout(r, CAPTURE_RETRY_DELAYS[attempt - 1]))
      }
      try {
        return await captureOnce(videoUrl)
      } catch (err) {
        lastErr = err
      }
    }
    throw lastErr || new Error('capture failed')
  })()

  captureInFlight.set(videoUrl, promise)
  promise
    .catch(() => { /* surfaced to callers via their own .catch */ })
    .finally(() => captureInFlight.delete(videoUrl))
  return promise
}

// Thumbnail of a video note in the message list. Tapping hands off
// playback to the global <FloatingPlayer /> (PiP) — no inline playback
// happens here so the list can't have multiple sounds fighting each
// other, and the video survives navigation away from the chat.
export default function VideoNotePlayer({
  videoUrl, isMine, senderName,
  messageId, chatId, contextPath, chatTitle,
  // Lock the bubble to a single fixed pixel size for both idle AND
  // active states — bypasses the SIZE_IDLE → SIZE_ACTIVE grow-on-play
  // animation and the viewport-aware cap. Channel chat passes 260 so
  // the kruzhok keeps the same footprint while playback is in flight,
  // matching the Telegram-style "post bubble" layout the user wants
  // there. Falsy → standard responsive idle/active behaviour.
  fixedSize,
  // Server-generated poster URL (the JPEG written by the upload pipeline
  // alongside the MP4). When present, we skip the IntersectionObserver +
  // capture-from-video pipeline entirely and render this URL straight as
  // an <img>. Saves a 5 MB video download per kruzhok on history scroll
  // — that pipeline took 10-20s on cellular for queued bubbles. Falsy
  // (legacy rows from before this column existed, or upload-time poster
  // failure) → falls through to the existing capture flow.
  serverPosterUrl,
}) {
  const {
    current, setCurrent, requestToggle, requestSeek,
    registerBubbleSlot, unregisterBubbleSlot,
  } = useMediaPlayer()
  const bubbleSlotRef = useRef(null)
  const containerRef  = useRef(null)

  // Resolution order: server poster (instant) → in-memory capture cache
  // (re-mount of an already-captured kruzhok) → null (capture pipeline
  // takes over via the effects below).
  const [posterUrl, setPosterUrl] = useState(() => pickInitialPoster({
    serverUrl: serverPosterUrl,
    videoUrl,
    cache:     posterCache,
  }))
  const [posterError,    setPosterError]    = useState(false)
  // Lazy init handles environments without IntersectionObserver (very
  // old browsers, some test runners) — pretend the bubble is already
  // visible so the capture effect kicks off immediately. Avoids a
  // synchronous setState inside the IO effect below.
  const [hasBeenVisible, setHasBeenVisible] = useState(
    () => typeof IntersectionObserver === 'undefined'
  )

  const isThisActive = current && current.kind === 'video' && current.url === videoUrl

  // Defer capture until the bubble has been on screen at least once —
  // an initial chat load with dozens of video notes would otherwise
  // hammer the network with full-video downloads for clips the user
  // may never scroll to. This matches the original's lazy-paint
  // pattern (IntersectionObserver) so visible bubbles still appear
  // immediately on first paint.
  useEffect(() => {
    if (hasBeenVisible || posterUrl) return
    const node = containerRef.current
    if (!node) return
    const obs = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          if (e.isIntersecting) {
            setHasBeenVisible(true)
            obs.disconnect()
            break
          }
        }
      },
      { threshold: 0.01 }
    )
    obs.observe(node)
    return () => obs.disconnect()
  }, [hasBeenVisible, posterUrl])

  // Kick off capture once visible. Bubbles for the same videoUrl share
  // a single in-flight promise via captureInFlight, so a chat with
  // multiple references to the same kruzhok (forward, reply preview,
  // …) only fetches once.
  //
  // Quick-fail UX: if the first attempt is still pending after 5s we
  // surface the fallback glyph so the bubble reads as "tap to play"
  // instead of leaving the user staring at a spinner. The capture
  // promise keeps running in the background through the retry loop in
  // capturePoster — when (if) it eventually resolves we swap the glyph
  // out for the real poster. This is what fixes the iOS "gray circle
  // with a play button after the video downloaded" symptom for late-
  // mounted bubbles: previously a single transient failure latched
  // posterError for the rest of the bubble's life.
  useEffect(() => {
    if (!videoUrl || !hasBeenVisible || posterUrl) return
    let cancelled = false
    const fallbackTimer = setTimeout(() => {
      if (!cancelled) setPosterError(true)
    }, 5000)
    capturePoster(videoUrl)
      .then(url => {
        if (cancelled) return
        setPosterUrl(url)
        // Capture succeeded after the quick-fail timer already flipped
        // the glyph on — clear the latch so the <img> can take over.
        setPosterError(false)
      })
      .catch(() => {
        if (cancelled) return
        setPosterError(true)
      })
    return () => {
      cancelled = true
      clearTimeout(fallbackTimer)
    }
    // posterError is intentionally not a dep: we don't want the effect
    // to re-fire when the quick-fail timer flips it — capturePoster is
    // already in-flight and shared globally via captureInFlight.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [videoUrl, hasBeenVisible, posterUrl])

  // Register / unregister this bubble's in-place video slot with the
  // media context. FloatingPlayer watches the registry and, when this
  // bubble is both the active media and we're in the chat, physically
  // moves the global <video> into this slot — same mechanism as
  // before, untouched by the thumbnail change.
  useLayoutEffect(() => {
    if (!isThisActive) return
    const slot = bubbleSlotRef.current
    if (!slot) return
    registerBubbleSlot(videoUrl, slot)
    return () => unregisterBubbleSlot(videoUrl, slot)
  }, [isThisActive, videoUrl, registerBubbleSlot, unregisterBubbleSlot])

  // Angular drag-to-seek state. The user grabs anywhere on the bubble
  // and rotates around its centre — clockwise advances, counter-
  // clockwise rewinds, mirroring the white progress ring on the rim.
  // We accumulate the swept angle (instead of mapping pointer angle
  // directly to ratio) so the user can spin past 12 o'clock multiple
  // times to scrub a long way without the ratio jumping.
  const dragRef        = useRef(null)   // { cx, cy, prevAngle, ratio, pointerId, startX, startY, moved }
  const wasDraggingRef = useRef(false)  // suppresses the synthetic click after a drag
  // Reactive flag so the scrub handle (the white knob on the ring) can
  // appear during a drag without the handle living off a ref. Refs
  // don't trigger re-render, and we want the knob to fade in the
  // moment the gesture passes the threshold.
  const [isDragging, setIsDragging] = useState(false)

  const SEEK_DRAG_THRESHOLD = 6  // px before we treat motion as a scrub

  const handlePointerDown = (e) => {
    // Scrub only when this bubble is the active media — otherwise the
    // drag would have nothing to seek against (no <video> attached yet).
    if (!isThisActive) return
    const rect = e.currentTarget.getBoundingClientRect()
    const cx   = rect.left + rect.width  / 2
    const cy   = rect.top  + rect.height / 2
    dragRef.current = {
      cx, cy,
      // Pointer angle relative to the bubble centre. atan2's screen
      // convention (Y grows downward) means clockwise rotation = angle
      // increasing, which matches the visual ring direction so we don't
      // need to negate anything.
      prevAngle: Math.atan2(e.clientY - cy, e.clientX - cx),
      // Anchor at the current playback position; deltas accumulate from
      // here. Snapshot — `current?.progress` keeps drifting via
      // timeupdate while we drag, but our `requestSeek` writes win on
      // every move.
      ratio:     current?.progress ?? 0,
      pointerId: e.pointerId,
      startX:    e.clientX,
      startY:    e.clientY,
      moved:     false,
    }
    wasDraggingRef.current = false
    try { e.currentTarget.setPointerCapture(e.pointerId) } catch { /* ignore */ }
  }

  const handlePointerMove = (e) => {
    const ds = dragRef.current
    if (!ds || ds.pointerId !== e.pointerId) return
    if (!ds.moved &&
        Math.hypot(e.clientX - ds.startX, e.clientY - ds.startY) < SEEK_DRAG_THRESHOLD) {
      return
    }
    if (!ds.moved) setIsDragging(true)   // edge: tap → scrub
    ds.moved = true
    wasDraggingRef.current = true

    const angle = Math.atan2(e.clientY - ds.cy, e.clientX - ds.cx)
    let delta = angle - ds.prevAngle
    // Keep delta in (-π, π] so a sweep across the 9-o'clock seam — where
    // atan2 jumps from +π to -π — is counted as one tiny step, not a
    // full lap in the wrong direction.
    if (delta >  Math.PI) delta -= 2 * Math.PI
    if (delta < -Math.PI) delta += 2 * Math.PI
    ds.prevAngle = angle

    ds.ratio = Math.max(0, Math.min(1, ds.ratio + delta / (2 * Math.PI)))
    requestSeek(ds.ratio)
  }

  const handlePointerUp = (e) => {
    const ds = dragRef.current
    if (!ds || ds.pointerId !== e.pointerId) return
    try { e.currentTarget.releasePointerCapture(e.pointerId) } catch { /* ignore */ }
    dragRef.current = null
    setIsDragging(false)
    // wasDraggingRef stays true through the synthetic click that follows;
    // handleClick reads + clears it.
  }

  // Spinner shows while we have neither a poster nor a definitive
  // capture failure (and we're not the active bubble — the global
  // player draws on top there). Once capture errors out we drop the
  // spinner and just show the dark wrapper plus a subtle play glyph
  // so the bubble still reads as a video note; tapping still works
  // (FloatingPlayer fetches the video itself for active playback).
  const showSpinner = !isThisActive && !posterUrl && !posterError
  const showFallbackGlyph = !isThisActive && !posterUrl && posterError

  const handleClick = (e) => {
    e.stopPropagation()
    if (!videoUrl) return
    // Just finished a scrub — swallow the click so we don't toggle
    // play/pause on top of the seek the user just performed.
    if (wasDraggingRef.current) {
      wasDraggingRef.current = false
      return
    }
    if (showSpinner) return
    // Re-tap on the active bubble = play/pause toggle. Calling setCurrent
    // again would otherwise pause via its prev-controls side-effect, null
    // out controlsRef, and reset progress to 0 — making the next tap look
    // like the video restarted from the beginning instead of resuming.
    if (isThisActive) {
      requestToggle()
      return
    }
    // The full controls + state wiring is done inside <FloatingPlayer />
    // when it detects `current.kind === 'video'`. Here we just seed the
    // global store so both the PiP and the sticky MediaHeader appear.
    setCurrent({
      id:          String(messageId ?? videoUrl),
      kind:        'video',
      url:         videoUrl,
      senderName:  senderName || 'Unknown',
      chatTitle:   chatTitle || '',
      chatId:      chatId != null ? String(chatId) : null,
      // Explicit origin route — channels pass /chats/channel/<id>.
      // Falls back to derived DM path inside MediaPlayerContext.
      contextPath: contextPath || null,
      rate:        getSavedRate(),
    })
  }

  // Viewport-aware sizes — the SIZE_* ideals capped to fit on narrow phones.
  // Reactive to resize / orientationchange so a portrait→landscape rotation
  // (or split-view on iPad) resizes the circle in the same frame as the
  // layout reflow instead of leaving a stale 350-px box for one tick.
  //
  // When the caller passes `fixedSize`, both idle and active collapse to
  // that single value — no grow-on-play, no viewport cap. The progress
  // ring below also reads activeSize, so it auto-tracks the lock too.
  const responsive = useResponsiveCircleSize(SIZE_IDLE, SIZE_ACTIVE)
  const idleSize   = fixedSize || responsive.idle
  const activeSize = fixedSize || responsive.active
  const size = isThisActive ? activeSize : idleSize

  return (
    <motion.div
      ref={containerRef}
      className="relative cursor-pointer select-none rounded-full"
      onClick={handleClick}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerUp}
      // Explicit width / height in `initial` so framer-motion doesn't
      // spring them up from the computed-style default (0) over ~300ms
      // on every mount. That mount-growth churned scrollHeight while a
      // cached chat was entering, leaving the user ~one kruzhok short
      // of the true bottom after re-entry. Only opacity fades in;
      // size changes (e.g. idle ↔ active when the user taps to play)
      // still animate via the transition below because the `animate`
      // values differ from `initial` in those cases.
      initial={{ opacity: 0, width: size, height: size }}
      animate={{
        width:   size,
        height:  size,
        opacity: 1,
        boxShadow: '0 0 0 0 rgba(0,0,0,0)',
      }}
      transition={{ type: 'spring', stiffness: 260, damping: 24 }}
      // touch-action: none while active so the browser doesn't claim
      // the vertical leg of a circular scrub as a chat-scroll gesture
      // halfway through the rotation. The chat scrolls fine around the
      // bubble; idle bubbles keep default behaviour so nothing feels
      // weird on Android Chrome before the user taps to play.
      style={{ flexShrink: 0, touchAction: isThisActive ? 'none' : 'auto' }}
      title="Open video message"
    >
      {/* Progress ring — only while this bubble is the active media. Traces
         a white stroke around the circle from 0 → 100% of playback, mirroring
         Telegram's round-video style. Hidden when idle so the circle has no
         visible frame until you tap it. */}
      {isThisActive && (() => {
        // Use activeSize (the viewport-capped value), not SIZE_ACTIVE —
        // otherwise on phones narrower than 430 px the SVG would paint at
        // the 350-px ideal while the parent <motion.div> sat at the
        // capped size, leaving the progress ring half off-circle.
        const r    = activeSize / 2 - 3
        const circ = 2 * Math.PI * r
        const progress = current?.progress ?? 0
        return (
          <svg
            className="absolute inset-0 pointer-events-none"
            width={activeSize}
            height={activeSize}
            style={{ transform: 'rotate(-90deg)', zIndex: 4 }}
          >
            <circle
              cx={activeSize / 2} cy={activeSize / 2} r={r}
              fill="none"
              stroke="rgba(255,255,255,0.18)"
              strokeWidth={3}
            />
            <circle
              cx={activeSize / 2} cy={activeSize / 2} r={r}
              fill="none"
              stroke="#fff"
              strokeWidth={3}
              strokeLinecap="round"
              strokeDasharray={circ}
              strokeDashoffset={circ * (1 - progress)}
              style={{
                // No tween while scrubbing — the handle moves instantly
                // with the finger and the arc has to lock-step with it,
                // otherwise the stroke trails ~180ms behind the knob.
                transition: isDragging
                  ? 'none'
                  : 'stroke-dashoffset 0.18s linear',
              }}
            />
            {/* Scrub knob — white dot riding the leading edge of the progress
               arc. Position: progress=0 lands on (cx+r, cy) in the unrotated
               SVG, which the parent's rotate(-90°) carries up to 12 o'clock,
               so increasing progress walks it clockwise around the rim. cx/cy
               get the same transition as the stroke so the dot tracks the
               arc instead of skipping ahead during normal playback ticks. */}
            {(isDragging || current?.isPlaying === false) && (
              <circle
                cx={activeSize / 2 + r * Math.cos(progress * 2 * Math.PI)}
                cy={activeSize / 2 + r * Math.sin(progress * 2 * Math.PI)}
                r={6}
                fill="#fff"
                style={{
                  transition: isDragging
                    ? 'none'
                    : 'cx 0.18s linear, cy 0.18s linear',
                  filter: 'drop-shadow(0 1px 2px rgba(0,0,0,0.35))',
                }}
              />
            )}
          </svg>
        )
      })()}

      {/* Round mask wrapper — overflow:hidden so iOS Safari actually clips.
         When this bubble is the active media (isThisActive), FloatingPlayer
         physically appends the global <video> element into the slot div,
         which then sits ON TOP of the captured poster <img> below. */}
      <div
        className="absolute inset-0 rounded-full overflow-hidden"
        style={{
          background: '#111',
          zIndex: 1,
          transform: 'translateZ(0)',
        }}
      >
        {posterUrl && (
          <img
            src={posterUrl}
            alt=""
            draggable={false}
            style={{
              width: '100%',
              height: '100%',
              objectFit: 'cover',
              objectPosition: 'center',
              display: isThisActive ? 'none' : 'block',
              background: '#111',
              pointerEvents: 'none',
              userSelect: 'none',
              WebkitUserSelect: 'none',
            }}
          />
        )}
        {/* Active-playback slot — global video is appended here at runtime. */}
        <div
          ref={bubbleSlotRef}
          style={{
            position: 'absolute',
            inset: 0,
            display: isThisActive ? 'block' : 'none',
            pointerEvents: 'none',
          }}
        />
        {/* Pause overlay — dim the frame and surface a centered play glyph
           while this video is the active media but on pause. Lives inside
           the rounded mask so it inherits the circle clip; mirrors the
           PiP overlay in FloatingPlayer for a consistent visual language. */}
        <AnimatePresence>
          {isThisActive && current?.isPlaying === false && !isDragging && (
            <motion.div
              key="pause-overlay"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.18 }}
              className="absolute inset-0 flex items-center justify-center pointer-events-none"
              style={{ background: 'rgba(0,0,0,0.32)' }}
            >
              <svg
                width="50" height="50" viewBox="0 0 24 24" fill="white"
                style={{
                  marginLeft: 3,                              // optical centering of the asymmetric play triangle
                  filter: 'drop-shadow(0 2px 8px rgba(0,0,0,0.55))',
                }}
              >
                <path d="M7 4v16l13-8z"/>
              </svg>
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      {/* Loading spinner — shows while we're fetching the video and
         capturing its first frame. Replaced by the poster <img> as
         soon as capture resolves. */}
      {showSpinner && (
        <div
          className="absolute inset-0 flex items-center justify-center pointer-events-none"
          style={{ zIndex: 3 }}
        >
          <div className="w-10 h-10 rounded-full flex items-center justify-center"
            style={{ background: 'rgba(0,0,0,0.42)' }}>
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none"
              stroke="white" strokeWidth="2.5" strokeLinecap="round"
              className="animate-spin">
              <path d="M12 2v4M12 18v4M4.93 4.93l2.83 2.83M16.24 16.24l2.83 2.83M2 12h4M18 12h4"/>
            </svg>
          </div>
        </div>
      )}

      {/* Fallback glyph — when capture fails (corrupt clip, codec
         we can't decode in a hidden <video>) we still want the
         bubble to read as a video note rather than a featureless
         dark circle. Tapping still hands off to FloatingPlayer,
         which has its own decoder path. */}
      {showFallbackGlyph && (
        <div
          className="absolute inset-0 flex items-center justify-center pointer-events-none"
          style={{ zIndex: 3 }}
        >
          <svg width="46" height="46" viewBox="0 0 24 24" fill="rgba(255,255,255,0.55)">
            <path d="M7 4v16l13-8z"/>
          </svg>
        </div>
      )}
    </motion.div>
  )
}
