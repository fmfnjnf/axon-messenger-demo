// VideoMessageRecorder — fullscreen Telegram-style video-note recorder.
//
// Tap-to-start, tap-to-stop. The blue button is a single toggle:
//   • Tap it to begin recording (red dot icon)
//   • Tap it again to stop and send (arrow-up icon — Telegram convention)
// Cancel button discards the take. Pause button suspends/resumes mid-take.
//
// Recording reads the camera stream DIRECTLY (no canvas-relay). This is the
// most reliable path on Chrome/Firefox/Safari — canvas.captureStream() can
// silently produce empty chunks on some Chrome configurations. Trade-off:
// camera flip is disabled DURING recording (releasing the active video
// track would end the take). Flip is still available pre-recording.
//
// Props
//   • isOpen        — controls mount; pair with <AnimatePresence> upstream
//                     for an exit animation.
//   • onClose()     — called on cancel, error close, and after a successful
//                     send. Caller flips isOpen → false on this signal.
//   • onSend(blob, durationSec) — fired exactly once when a take is sent.
//                     Blob's MIME matches the codec MediaRecorder produced
//                     (mp4 on iOS Safari, webm elsewhere).
//   • maxDuration   — hard cap in seconds (default 60). Reaching it auto-
//                     stops and sends.

import { forwardRef, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'

// Hold-and-release thresholds — kept in sync with HoldToRecord so the
// gesture feels identical between inline-audio and fullscreen-video paths.
// (HoldToRecord owns the pointer; values here only drive the visual
// response inside the recorder.)
const HOLD_CANCEL_THRESHOLD = 90  // px swiped left → cancel verdict
const HOLD_LOCK_THRESHOLD_Y = 60  // px swiped up → handoff to lock-mode

// MediaRecorder MIME negotiation: iOS Safari only supports MP4 (H.264 + AAC),
// so the iOS branch leads with MP4. Chromium / Firefox lead with WebM/VP8/VP9
// because their MP4 path through MediaRecorder is patchy — `isTypeSupported`
// can return true while the actual encoder fails to produce chunks.
function pickVideoMime() {
  const ua = (typeof navigator !== 'undefined' && navigator.userAgent) || ''
  const isIOS = /iPad|iPhone|iPod/.test(ua) || (/Macintosh/.test(ua) && 'ontouchend' in (typeof document !== 'undefined' ? document : {}))
  const isSafari = /^((?!chrome|android).)*safari/i.test(ua)
  const list = (isIOS || isSafari)
    ? [
        'video/mp4;codecs=avc1.42E01E,mp4a.40.2',
        'video/mp4;codecs=avc1,mp4a',
        'video/mp4',
        'video/webm;codecs=vp8,opus',
        'video/webm',
      ]
    : [
        'video/webm;codecs=vp8,opus',
        'video/webm;codecs=vp9,opus',
        'video/webm',
        'video/mp4;codecs=avc1.42E01E,mp4a.40.2',
        'video/mp4',
      ]
  return list.find(m => {
    try { return MediaRecorder.isTypeSupported(m) } catch { return false }
  }) || ''
}

function detectMobile() {
  if (typeof navigator === 'undefined') return false
  return /iPhone|iPad|iPod|Android/i.test(navigator.userAgent || '')
}

// iOS Safari does NOT expose a torch capability through getCapabilities()
// or applyConstraints({ advanced: [{ torch }] }) on any device, even
// iPhones with a physical LED flash. We hide the button entirely on iOS
// instead of rendering a control that can only fail. On Android/desktop,
// refreshFlashCapability() still does the per-track torch check, so
// single-camera laptops and front-only streams hide it the same way.
function detectIOS() {
  if (typeof navigator === 'undefined') return false
  const ua = navigator.userAgent || ''
  return /iPad|iPhone|iPod/.test(ua) ||
    (/Macintosh/.test(ua) && typeof document !== 'undefined' && 'ontouchend' in document)
}

// Lock-pill that floats above the send button while the user holds
// to record. Telegram-style: closed (locked) variant fills with the
// accent colour and shrinks; open variant has a chevron-up hint.
// Used only in holdMode; recorder unlocks/closes after release().
function LockPill({ closed }) {
  return (
    <div
      className="rounded-full flex flex-col items-center justify-center overflow-hidden"
      style={{
        width: 36,
        height: closed ? 36 : 52,
        background: 'rgba(15, 22, 38, 0.85)',
        backdropFilter: 'blur(14px)',
        WebkitBackdropFilter: 'blur(14px)',
        border: `1px solid ${closed ? '#5B7CF6' : 'rgba(255,255,255,0.18)'}`,
        boxShadow: closed
          ? '0 10px 26px rgba(91,124,246,0.45), 0 0 0 3px rgba(91,124,246,0.28)'
          : '0 8px 22px rgba(0,0,0,0.45)',
        transition: 'width 0.28s, height 0.28s, border-color 0.2s, box-shadow 0.24s',
        gap: closed ? 0 : 3,
        padding: '6px 0',
      }}
    >
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none"
        stroke={closed ? '#5B7CF6' : 'rgba(255,255,255,0.85)'}
        strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"
        style={{ transition: 'stroke 0.2s', flexShrink: 0 }}>
        <rect x="4.5" y="11" width="15" height="10" rx="2.4" />
        {closed
          ? <path d="M8 11V7a4 4 0 0 1 8 0v4" />
          : <path d="M8 11V7a4 4 0 0 1 7.4-2.1" />}
      </svg>
      {!closed && (
        <svg width="9" height="9" viewBox="0 0 24 24" fill="none"
          stroke="rgba(255,255,255,0.5)" strokeWidth="2.6"
          strokeLinecap="round" strokeLinejoin="round" style={{ flexShrink: 0 }}>
          <polyline points="18 15 12 9 6 15" />
        </svg>
      )}
    </div>
  )
}

// M:SS,CC — minutes : seconds , centiseconds. Russian-locale comma matches
// the design mock; tabular-nums on the rendered span keeps digits stable.
function formatTime(ms) {
  const total   = Math.max(0, Math.floor(ms))
  const minutes = Math.floor(total / 60000)
  const seconds = Math.floor((total % 60000) / 1000)
  const cs      = Math.floor((total % 1000) / 10)
  return `${minutes}:${String(seconds).padStart(2, '0')},${String(cs).padStart(2, '0')}`
}

const RecorderInner = forwardRef(function RecorderInner({ onClose, onSend, maxDuration, holdMode }, ref) {
  const MAX_MS = maxDuration * 1000

  // ── State ────────────────────────────────────────────────────────────
  const [phase,            setPhase]            = useState('starting')   // starting | ready | error
  const [errorMsg,         setErrorMsg]         = useState(null)
  const [facingMode,       setFacingMode]       = useState('user')
  const [hasMultipleCams,  setHasMultipleCams]  = useState(false)
  const [switchingCamera,  setSwitchingCamera]  = useState(false)
  const [recording,        setRecording]        = useState(false)
  const [isPaused,         setIsPaused]         = useState(false)
  const [elapsedMs,        setElapsedMs]        = useState(0)
  const [flashSupported,   setFlashSupported]   = useState(false)
  const [flashOn,          setFlashOn]          = useState(false)

  // ── Hold-mode gesture state ───────────────────────────────────────────
  // Only meaningful when holdMode === true. The owning HoldToRecord
  // computes pointer deltas and pushes them through the imperative ref
  // (setSwipe / lock / release). Locked = user crossed the swipe-up
  // threshold; from then on, regular controls become interactive and
  // a tap on the blue button (or trash) finishes the take.
  const [swipeX,           setSwipeX]           = useState(0)
  const [swipeY,           setSwipeY]           = useState(0)
  const [locked,           setLocked]           = useState(false)

  // ── Refs ─────────────────────────────────────────────────────────────
  const liveRef    = useRef(null)   // visible <video> preview
  const streamRef  = useRef(null)   // user's camera + mic stream
  const recRef     = useRef(null)   // MediaRecorder
  const chunksRef  = useRef([])

  // Canvas-relay refs (mid-take camera flip support). Camera frames are
  // painted into an offscreen <canvas> at 24fps; MediaRecorder reads
  // canvas.captureStream() merged with the audio track. When toggleCamera
  // swaps the video track on streamRef, only the paintVideo source
  // changes — MediaRecorder doesn't see a track-end and the take
  // continues seamlessly across the flip. Same approach HoldToRecord
  // uses for inline video; ported here so the fullscreen recorder
  // doesn't need a stop-restart cycle on flip.
  const canvasRef          = useRef(null)
  const paintVideoRef      = useRef(null)
  const paintRafRef        = useRef(null)
  const recordingStreamRef = useRef(null)

  // Pause-aware time accounting. accumulated freezes on pause(); resumedAt
  // is set on each play start. Live elapsed = accumulated + (now - resumedAt)
  // while running.
  const accumulatedMsRef = useRef(0)
  const resumedAtRef     = useRef(0)
  const cancelledRef     = useRef(false)

  // Latest-state ref so stable handlers can branch without re-creating.
  const recordingRef = useRef(false)

  // Set true while we're swapping cameras mid-recording: tells onstop to
  // skip cleanup/onSend/onClose so the camera stream survives the swap and
  // a fresh take can start with the new direction.
  const restartingRef = useRef(false)
  // Set true alongside restartingRef when the swap should PRESERVE the
  // accumulated chunks + elapsed time (so the user sees the timer keep
  // ticking and the final blob contains video from both cameras). Set
  // false to fall back to the legacy "discard and restart" behaviour.
  const restartContinueRef = useRef(false)

  const isMobileDevice = useMemo(detectMobile, [])
  const isIOSDevice    = useMemo(detectIOS, [])
  // Reactive viewport check — used to disable the heavy backdrop-filter
  // blur on desktop. Mobile retains the blurred backdrop because it
  // matches the Telegram look on phones and the GPU cost is negligible
  // for a single overlay layer there. Desktop drops it for a cleaner
  // look + perf headroom on bigger viewports.
  const [isMobileViewport, setIsMobileViewport] = useState(() =>
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(max-width: 767px)').matches
  )
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return
    const mq = window.matchMedia('(max-width: 767px)')
    const handler = (e) => setIsMobileViewport(e.matches)
    if (mq.addEventListener) mq.addEventListener('change', handler)
    else mq.addListener(handler)
    return () => {
      if (mq.removeEventListener) mq.removeEventListener('change', handler)
      else mq.removeListener(handler)
    }
  }, [])

  // ── Cleanup ──────────────────────────────────────────────────────────
  // Called on unmount and after every recording finishes. Tear down the
  // canvas-relay machinery BEFORE stopping the camera tracks so the rAF
  // callback doesn't try to draw from a half-stopped track on its way
  // out (would noisily error on iOS Safari).
  const cleanup = useCallback(() => {
    if (paintRafRef.current) {
      cancelAnimationFrame(paintRafRef.current)
      paintRafRef.current = null
    }
    if (paintVideoRef.current) {
      try { paintVideoRef.current.pause() } catch {}
      try { paintVideoRef.current.srcObject = null } catch {}
      paintVideoRef.current = null
    }
    if (recordingStreamRef.current) {
      try { recordingStreamRef.current.getTracks().forEach(tr => tr.stop()) } catch {}
      recordingStreamRef.current = null
    }
    canvasRef.current = null
    if (streamRef.current) {
      streamRef.current.getTracks().forEach(t => { try { t.stop() } catch {} })
      streamRef.current = null
    }
    if (liveRef.current) {
      try { liveRef.current.srcObject = null } catch {}
    }
    recRef.current = null
    chunksRef.current = []
  }, [])

  // ── Flash / torch ────────────────────────────────────────────────────
  // Re-evaluate torch availability whenever the active video track changes
  // (mount + after a camera flip). Front cameras never have torch even on
  // Android, so swapping back-to-front correctly hides the button.
  const refreshFlashCapability = useCallback(() => {
    if (isIOSDevice) {
      setFlashSupported(false)
      setFlashOn(false)
      return
    }
    const track = streamRef.current?.getVideoTracks?.()[0]
    const caps = track?.getCapabilities?.()
    if (caps?.torch) {
      setFlashSupported(true)
    } else {
      setFlashSupported(false)
      setFlashOn(false)
    }
  }, [isIOSDevice])

  const toggleFlash = useCallback(async () => {
    if (!flashSupported) return
    const track = streamRef.current?.getVideoTracks?.()[0]
    if (!track) return
    const next = !flashOn
    try {
      await track.applyConstraints({ advanced: [{ torch: next }] })
      setFlashOn(next)
    } catch (err) {
      console.warn('[recorder] Flash toggle failed:', err)
    }
  }, [flashOn, flashSupported])

  // ── Pre-permission camera count ──────────────────────────────────────
  // enumerateDevices() works without permission but iOS Safari hides the
  // labels until getUserMedia resolves; the *count* is enough to decide
  // flip-button visibility, and the count is reliable on most platforms
  // even pre-permission.
  useEffect(() => {
    if (typeof navigator?.mediaDevices?.enumerateDevices !== 'function') return
    let cancelled = false
    navigator.mediaDevices.enumerateDevices().then(devices => {
      if (cancelled) return
      const cams = devices.filter(d => d.kind === 'videoinput')
      if (cams.length > 1) setHasMultipleCams(true)
    }).catch(() => {})
    return () => { cancelled = true }
  }, [])

  // ── Camera + mic acquisition (mount) ─────────────────────────────────
  useEffect(() => {
    let alive = true
    ;(async () => {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: { ideal: 'user' },
            width:  { ideal: 480, max: 640 },
            height: { ideal: 480, max: 640 },
            frameRate: { ideal: 24, max: 30 },
          },
          audio: true,
        })
        if (!alive) { stream.getTracks().forEach(t => t.stop()); return }
        streamRef.current = stream
        if (liveRef.current) {
          liveRef.current.srcObject = stream
          liveRef.current.muted = true
          liveRef.current.play().catch(() => {})
        }
        // Re-enumerate post-permission — iOS Safari often only reveals
        // the second camera after the first getUserMedia resolves.
        try {
          const devices = await navigator.mediaDevices.enumerateDevices()
          if (alive) {
            const cams = devices.filter(d => d.kind === 'videoinput')
            if (cams.length > 1) setHasMultipleCams(true)
          }
        } catch { /* ignore */ }
        if (alive) {
          setPhase('ready')
          refreshFlashCapability()
        }
      } catch (err) {
        if (!alive) return
        if (err.name === 'NotAllowedError' || err.name === 'PermissionDeniedError') {
          let cameraOk = false
          try {
            const t = await navigator.mediaDevices.getUserMedia({ video: true, audio: false })
            t.getTracks().forEach(tr => tr.stop())
            cameraOk = true
          } catch {}
          setErrorMsg(cameraOk
            ? 'Нужен доступ к микрофону для записи звука'
            : 'Нет доступа к камере. Разрешите его в настройках браузера.')
        } else if (err.name === 'NotReadableError' || err.name === 'TrackStartError') {
          setErrorMsg('Камера используется другим приложением')
        } else if (err.name === 'NotFoundError' || err.name === 'OverconstrainedError') {
          setErrorMsg('Камера не найдена')
        } else {
          setErrorMsg('Не удалось включить камеру')
        }
        setPhase('error')
      }
    })()
    return () => {
      alive = false
      cleanup()
    }
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  // ── Camera flip ──────────────────────────────────────────────────────
  // Pre-recording: just swap the camera. Mid-recording: handleFlipClick
  // (below) stops the current rec with restartingRef set, then calls this,
  // then starts a fresh take with the new camera. Recording reads
  // streamRef.current directly, so swapping the video track via getUserMedia
  // release-then-acquire would end an active take — we explicitly stop it
  // first to keep the lifecycle clean.
  const toggleCamera = useCallback(async () => {
    if (switchingCamera) return
    const stream = streamRef.current
    if (!stream) return

    setSwitchingCamera(true)

    // Pause the MediaRecorder for the swap. canvas.captureStream emits
    // the LAST drawn frame at its configured fps for the ~200-500 ms
    // gap between the old camera ending and the new track delivering
    // decoded frames; on Android playback that span of identical
    // pixels reads as a hard freeze. Pausing while the swap is in
    // flight keeps those duplicate frames out of the encoded blob.
    const rec = recRef.current
    const wasRecording = rec && rec.state === 'recording'
    if (wasRecording) {
      try { rec.pause() } catch { /* ignore */ }
    }

    const targetMode = facingMode === 'user' ? 'environment' : 'user'

    stream.getVideoTracks().forEach(t => {
      try { t.stop() } catch {}
      try { stream.removeTrack(t) } catch {}
    })
    if (liveRef.current) {
      try { liveRef.current.srcObject = null } catch {}
    }

    let newVideoStream = null
    try {
      newVideoStream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: { exact: targetMode },
          width:  { ideal: 480, max: 640 },
          height: { ideal: 480, max: 640 },
          frameRate: { ideal: 24, max: 30 },
        },
        audio: false,
      })
    } catch (err) {
      const isConstraint = err && (err.name === 'OverconstrainedError' || err.name === 'ConstraintNotSatisfiedError')
      if (isConstraint) {
        try {
          newVideoStream = await navigator.mediaDevices.getUserMedia({
            video: { facingMode: targetMode },
            audio: false,
          })
        } catch (err2) {
          console.warn('Camera flip failed (non-exact retry):', err2.name || err2)
        }
      } else {
        console.warn('Camera flip failed:', err.name || err)
      }
    }

    if (!newVideoStream) {
      try {
        const recovery = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: facingMode },
          audio: false,
        })
        recovery.getVideoTracks().forEach(t => {
          try { stream.addTrack(t) } catch {}
        })
      } catch { /* preview stays black; user can press Cancel */ }
      // Re-point the canvas paint source at whichever video tracks are
      // now on the stream — without this, MediaRecorder (which reads
      // canvas.captureStream) would keep painting frames from the dead
      // track and the recording would silently freeze.
      if (paintVideoRef.current) {
        try {
          paintVideoRef.current.srcObject = new MediaStream(stream.getVideoTracks())
        } catch {}
        paintVideoRef.current.play().catch(() => {})
      }
      if (liveRef.current) {
        try { liveRef.current.srcObject = stream } catch {}
        liveRef.current.muted = true
        liveRef.current.play().catch(() => {})
      }
      setSwitchingCamera(false)
      return
    }

    newVideoStream.getVideoTracks().forEach(t => {
      try { stream.addTrack(t) } catch {}
    })

    // Re-point the canvas paint source at the new track. The recording
    // pipeline (MediaRecorder ← canvas.captureStream ← canvas ← rAF
    // paintFrame ← paintVideo) doesn't reference the camera track
    // directly any more, so it keeps producing chunks across the swap.
    if (paintVideoRef.current) {
      try {
        paintVideoRef.current.srcObject = new MediaStream(stream.getVideoTracks())
      } catch {}
      paintVideoRef.current.play().catch(() => {})
    }

    if (liveRef.current) {
      try { liveRef.current.srcObject = stream } catch {}
      liveRef.current.muted = true
      liveRef.current.play().catch(() => {})
    }

    // Resume MediaRecorder once paintVideo has at least one decoded
    // frame ready. `loadeddata` is the precise trigger; the 800 ms
    // safety timeout guards against a stuck decode leaving the recorder
    // paused indefinitely — better to ship a tiny visible glitch than
    // hold the take hostage.
    if (wasRecording && rec.state === 'paused') {
      const pv = paintVideoRef.current
      let safety = null
      const finalResume = () => {
        if (safety) { clearTimeout(safety); safety = null }
        if (rec.state === 'paused') {
          try { rec.resume() } catch { /* ignore */ }
        }
      }
      if (pv && pv.readyState < 2) {
        const onReady = () => { pv.removeEventListener('loadeddata', onReady); finalResume() }
        pv.addEventListener('loadeddata', onReady, { once: true })
        safety = setTimeout(() => {
          pv.removeEventListener('loadeddata', onReady)
          finalResume()
        }, 800)
      } else {
        finalResume()
      }
    }

    setFacingMode(targetMode)
    // Camera swap drops any active torch on the previous track. Reset our
    // local flag and re-check capability against the new track (front
    // cameras never have torch, so the button hides itself when flipping
    // back to user-facing).
    setFlashOn(false)
    refreshFlashCapability()
    setSwitchingCamera(false)
  }, [facingMode, switchingCamera, refreshFlashCapability])

  // ── Timer tick (setInterval, robust against rAF throttling) ─────────
  useEffect(() => {
    if (!recording || isPaused) return
    const id = setInterval(() => {
      const total = accumulatedMsRef.current + (performance.now() - resumedAtRef.current)
      setElapsedMs(total)
      if (total >= MAX_MS) {
        // Hit the cap — auto-stop & deliver.
        if (recRef.current && recRef.current.state !== 'inactive') {
          try { recRef.current.stop() } catch {}
        }
      }
    }, 60)
    return () => clearInterval(id)
  }, [recording, isPaused, MAX_MS])

  // ── Sync recordingRef directly (avoid useEffect timing gap) ─────────
  // Setting the ref inside the same JS task as setRecording(true) means
  // any synchronous re-entry guard sees the latest value immediately —
  // no commit-wait window where stale state can slip through.
  useEffect(() => { recordingRef.current = recording }, [recording])

  const autoStartedRef = useRef(false)

  // ── Start recording ──────────────────────────────────────────────────
  // Camera frames go through an offscreen canvas (paint loop) before the
  // MediaRecorder reads them, so toggleCamera can swap the camera track
  // mid-take without the recorder noticing. Lifecycle:
  //   1. paintVideo (hidden <video>) is bound to the camera's video tracks.
  //   2. rAF paintFrame() draws each frame into a 480x480 offscreen canvas.
  //   3. canvas.captureStream(24) gives us a stable video stream.
  //   4. MediaRecorder reads `[canvasVideoTracks, ...streamAudioTracks]`.
  //   5. On flip: only paintVideo's srcObject changes; canvas + recorder
  //      are unaffected, so chunks keep flowing as one continuous take.
  const startRecording = useCallback(async () => {
    if (recRef.current && recRef.current.state !== 'inactive') {
      console.warn('[recorder] startRecording: already recording, ignoring')
      return
    }
    if (phase !== 'ready' || !streamRef.current) return

    const stream = streamRef.current
    const mime = pickVideoMime()
    const recOpts = mime
      ? { mimeType: mime, videoBitsPerSecond: 600_000, audioBitsPerSecond: 64_000 }
      : { videoBitsPerSecond: 600_000, audioBitsPerSecond: 64_000 }

    // Canvas-relay setup (once per take). recordingStreamRef is torn
    // down in cleanup, so a fresh take re-creates everything.
    let recordingStream = recordingStreamRef.current
    if (!recordingStream) {
      const canvas = document.createElement('canvas')
      canvas.width  = 480
      canvas.height = 480
      canvasRef.current = canvas

      const paintVideo = document.createElement('video')
      paintVideo.muted       = true
      paintVideo.playsInline = true
      paintVideo.autoplay    = true
      // Bind ONLY the camera's video tracks to paintVideo so the hidden
      // element doesn't try to play audio (audio is added separately to
      // the recording stream via stream.getAudioTracks()).
      paintVideo.srcObject = new MediaStream(stream.getVideoTracks())
      paintVideoRef.current = paintVideo

      const ctx = canvas.getContext('2d', { alpha: false })

      // captureStream(0) puts the video track in "manual frame" mode —
      // frames are only emitted when we call `requestFrame()` ourselves.
      // This is the Android Chrome fix: with the auto-fps form
      // `captureStream(24)`, the track fires at the browser's own
      // cadence, which doesn't always line up with our rAF redraw
      // cadence; the encoder ends up with non-monotonic timestamps and
      // delta-frames that reference a stale paint state, and playback
      // freezes 1-2 seconds in (audio keeps decoding because the audio
      // track's clock is independent — the exact symptom the user
      // described). Manual mode pairs each emitted frame 1-to-1 with a
      // completed drawImage so timestamps stay clean.
      const canvasStream = canvas.captureStream(0)
      const captureVideoTrack = canvasStream.getVideoTracks()[0] || null

      const paintFrame = () => {
        const v = paintVideoRef.current
        // readyState ≥ 2 (HAVE_CURRENT_DATA) means there's a decoded
        // frame to draw. Skip earlier states to avoid drawing the
        // canvas's grey clear colour.
        if (v && v.readyState >= 2 && v.videoWidth > 0 && v.videoHeight > 0) {
          const vw = v.videoWidth
          const vh = v.videoHeight
          const size = Math.min(vw, vh)
          const sx = (vw - size) / 2
          const sy = (vh - size) / 2
          // No mirror at canvas paint — the recorded video should be
          // un-mirrored (recipient sees what the sender's camera saw).
          // The visible <video> preview applies its own CSS mirror.
          ctx.drawImage(v, sx, sy, size, size, 0, 0, canvas.width, canvas.height)
          // Hand-shake with the captureStream: emit exactly one frame
          // for the paint we just completed. Older browsers (Safari)
          // ignore captureStream(0) and treat it as auto — `requestFrame`
          // is then a no-op-ish; harmless either way.
          if (captureVideoTrack && typeof captureVideoTrack.requestFrame === 'function') {
            try { captureVideoTrack.requestFrame() } catch { /* ignore */ }
          }
        }
        paintRafRef.current = requestAnimationFrame(paintFrame)
      }
      paintVideo.play().catch(() => { /* autoplay-policy on hidden el */ })

      // Wait for paintVideo to have a decoded frame BEFORE we start
      // the recorder. Without this gate, the first ~100ms of recording
      // is solid black on the canvas.
      await new Promise(resolve => {
        let done = false
        const finish = () => {
          if (done) return
          done = true
          paintVideo.removeEventListener('loadeddata', finish)
          paintVideo.removeEventListener('playing', finish)
          resolve()
        }
        if (paintVideo.readyState >= 2 && paintVideo.videoWidth > 0) { finish(); return }
        paintVideo.addEventListener('loadeddata', finish)
        paintVideo.addEventListener('playing', finish)
        // Hard cap so a stalled srcObject (iOS Safari sometimes never
        // fires loadeddata) doesn't block startRecording forever.
        setTimeout(finish, 800)
      })

      // Force a synchronous paint so the canvas isn't its clear colour
      // at t=0 of canvas.captureStream().
      if (paintVideo.videoWidth > 0 && paintVideo.videoHeight > 0) {
        const vw = paintVideo.videoWidth
        const vh = paintVideo.videoHeight
        const size = Math.min(vw, vh)
        const sx = (vw - size) / 2
        const sy = (vh - size) / 2
        ctx.drawImage(paintVideo, sx, sy, size, size, 0, 0, canvas.width, canvas.height)
      }

      paintRafRef.current = requestAnimationFrame(paintFrame)

      recordingStream = new MediaStream([
        ...canvasStream.getVideoTracks(),
        ...stream.getAudioTracks(),
      ])
      recordingStreamRef.current = recordingStream
    }

    let rec
    try {
      rec = new MediaRecorder(recordingStream, recOpts)
    } catch (err) {
      console.warn('[recorder] MediaRecorder ctor with', recOpts, 'failed:', err)
      try { rec = new MediaRecorder(recordingStream) }
      catch (err2) {
        console.error('[recorder] MediaRecorder ctor failed entirely:', err2)
        cleanup()
        onClose?.()
        return
      }
    }

    rec.ondataavailable = (e) => { if (e.data && e.data.size) chunksRef.current.push(e.data) }
    rec.onerror = (e) => { console.error('[recorder] MediaRecorder error:', e?.error || e) }
    rec.onstop = () => {
      const chunks  = chunksRef.current
      const elapsed = accumulatedMsRef.current

      const rawType = chunks[0]?.type || rec.mimeType || mime || 'video/webm'
      const cleanType = rawType.split(';')[0].trim().toLowerCase() || 'video/webm'
      const blob = chunks.length ? new Blob(chunks, { type: cleanType }) : null
      const shouldSend = !cancelledRef.current && blob && blob.size > 0
      console.log('[recorder] onstop', {
        elapsedMs: elapsed, blobSize: blob?.size, chunks: chunks.length,
        cancelled: cancelledRef.current, shouldSend,
      })
      cleanup()
      setRecording(false)
      setIsPaused(false)
      setElapsedMs(0)
      if (shouldSend) {
        const seconds = Math.max(1, Math.round(elapsed / 1000))
        onSend?.(blob, seconds)
      }
      onClose?.()
    }

    chunksRef.current        = []
    cancelledRef.current     = false
    accumulatedMsRef.current = 0
    resumedAtRef.current     = performance.now()

    // Timeslice strategy:
    //   • iOS Safari: 250 ms timeslice. iOS's MP4 emitter has a known
    //     edge case where the FINAL chunk on stop() can be dropped,
    //     truncating the take. Periodic dataavailable forces chunks to
    //     flush during the take instead of relying on the final emit.
    //   • Everywhere else (Android Chrome / desktop): NO timeslice.
    //     With timeslice, Android Chrome writes fragmented WebM where
    //     segment boundaries aren't always preceded by a keyframe; the
    //     decoder hits one of those boundaries 1-2 seconds in and stalls
    //     on the next delta-frame, producing the "video freezes after
    //     a couple of seconds" behaviour. A single dataavailable on stop
    //     gives a complete, contiguous WebM that plays through cleanly.
    const ua = (typeof navigator !== 'undefined' && navigator.userAgent) || ''
    const isIOS = /iPad|iPhone|iPod/.test(ua)
      || (/Macintosh/.test(ua) && 'ontouchend' in (typeof document !== 'undefined' ? document : {}))
    try {
      if (isIOS) rec.start(250)
      else       rec.start()
    } catch (err) {
      console.error('[recorder] rec.start() failed:', err)
      cleanup()
      onClose?.()
      return
    }
    recRef.current = rec
    recordingRef.current = true   // sync immediately so re-entry guard sees it
    console.log('[recorder] startRecording: rec started, state=', rec.state)
    setElapsedMs(0)
    setIsPaused(false)
    setRecording(true)
  }, [phase, cleanup, onClose, onSend])

  // ── Auto-start recording on phase=ready ──────────────────────────────
  // The user already committed to recording by long-pressing the composer
  // button — making them tap a second time to start adds friction without
  // value. Auto-start the take as soon as the camera is ready. autoStartedRef
  // ensures this fires exactly once over the overlay's lifetime even though
  // startRecording's useCallback identity changes each render.
  useEffect(() => {
    if (phase === 'ready' && !autoStartedRef.current && !recordingRef.current) {
      autoStartedRef.current = true
      startRecording()
    }
  }, [phase, startRecording])

  // ── Stop recording (commit accumulated time, fire onstop) ────────────
  const stopRecording = useCallback((cancel) => {
    cancelledRef.current = !!cancel
    if (recRef.current && recRef.current.state !== 'inactive') {
      if (recRef.current.state === 'recording') {
        accumulatedMsRef.current += performance.now() - resumedAtRef.current
      }
      try { recRef.current.stop() } catch {}
    } else {
      cleanup()
      setRecording(false)
      onClose?.()
    }
  }, [cleanup, onClose])

  // ── Pause / resume ───────────────────────────────────────────────────
  const togglePause = useCallback(() => {
    if (!recRef.current || !recording) return
    if (isPaused) {
      try { recRef.current.resume() } catch (err) { console.warn('resume failed:', err) }
      resumedAtRef.current = performance.now()
      setIsPaused(false)
    } else {
      try { recRef.current.pause() } catch (err) { console.warn('pause failed:', err) }
      accumulatedMsRef.current += performance.now() - resumedAtRef.current
      setIsPaused(true)
    }
  }, [recording, isPaused])

  // ── Camera flip (with mid-recording restart) ────────────────────────
  // If the user is recording when they tap flip, the current take is
  // discarded (cancelledRef + restartingRef so onstop bails early), the
  // camera is swapped, and a fresh take starts. If they're not recording,
  // we just swap.
  const handleFlipClick = useCallback(async () => {
    if (switchingCamera) return
    // Canvas-relay path: MediaRecorder reads from the canvas (via
    // captureStream), not from the camera track directly. toggleCamera
    // re-points the hidden paintVideo at the new camera; the recorder
    // doesn't notice. No stop-restart, no chunk-concat surgery — the
    // take continues uninterrupted across the flip.
    await toggleCamera()
  }, [switchingCamera, toggleCamera])

  // ── Single-tap toggle for the blue button ────────────────────────────
  // Tap to start; tap again to stop and send. onClick (rather than
  // onPointerDown) gives mobile browsers their natural debounce so a
  // double-touch can't fire twice in the same gesture.
  const handleButtonClick = useCallback(() => {
    if (recordingRef.current) {
      stopRecording(false)
    } else {
      startRecording()
    }
  }, [startRecording, stopRecording])

  // ── External buttons ────────────────────────────────────────────────
  const handleCancelClick = () => {
    if (recording) {
      stopRecording(true)
    } else {
      cleanup()
      onClose?.()
    }
  }

  // ── Imperative API for hold-mode parents (HoldToRecord) ───────────────
  // The owning pointer capture lives on the right composer button; this
  // ref just lets HoldToRecord stream gesture state in (setSwipe), flip
  // us into lock-mode when the user swipes up past the threshold, and
  // commit the take (release(false)) or discard it (release(true)) when
  // the finger lifts. We defer the imperative attach to the bottom of
  // the function so every referenced callback is in scope.
  useImperativeHandle(ref, () => ({
    setSwipe: (dx, dy) => {
      setSwipeX(dx)
      setSwipeY(dy)
    },
    lock: () => { setLocked(true); setSwipeX(0); setSwipeY(0) },
    release: (cancel) => {
      if (recordingRef.current) {
        stopRecording(!!cancel)
      } else {
        // Camera was still acquiring when the user let go. Treat as
        // cancel — there's nothing to send.
        cancelledRef.current = true
        cleanup()
        onClose?.()
      }
    },
  }), [stopRecording, cleanup, onClose])

  // ── Render ───────────────────────────────────────────────────────────
  const ARC_R = 48
  const ARC_C = 2 * Math.PI * ARC_R
  const arcOffset = ARC_C * (1 - Math.min(1, elapsedMs / MAX_MS))
  // Flip button is visible whenever the camera is ready, including during
  // a recording — handleFlipClick discards the current take and restarts
  // with the new camera so the user can change their mind any time. In
  // holdMode pre-lock, flip + flash are hidden (the user is mid-gesture
  // and shouldn't be able to lose the take by tapping); they reappear
  // once the user has swiped up to lock.
  const showFlipButton = (isMobileDevice || hasMultipleCams) && phase === 'ready'

  // Hold-mode derived booleans:
  //   • holdActive   — user is recording but hasn't crossed the lock
  //                    threshold yet; pre-recording controls hide and
  //                    the send button becomes a non-interactive cue.
  //   • cancelling   — swipeX past the cancel threshold; flips the
  //                    send button into a red trash icon, paints a
  //                    red ring on the preview circle, and fades the
  //                    circle on its way out.
  //   • holdLockedUI — locked-mode UI (interactive trash + pause + send).
  const holdActive   = holdMode && !locked && recording
  const cancelling   = holdActive && swipeX < -HOLD_CANCEL_THRESHOLD
  const holdLockedUI = holdMode && locked
  // Progress toward the swipe-up lock threshold (0..1). Drives the
  // lock-pill highlight and the preview-circle scale-up so the user
  // sees a visible response as they near the catch point.
  const lockProgress = holdActive
    ? Math.min(1, Math.max(0, -swipeY / HOLD_LOCK_THRESHOLD_Y))
    : 0

  return (
    <motion.div
      key="recorder-overlay"
      className="fixed top-0 left-0 right-0 z-50"
      initial={{ opacity: 0 }}
      animate={{
        opacity: 1,
        // Mobile keeps the dim semi-transparent backdrop so the
        // preview circle has visual contrast against the blurred
        // chat below. Desktop renders the overlay fully transparent —
        // user wants no dimming at all there, just the floating
        // preview + on-composer controls.
        backgroundColor: isMobileViewport
          ? (recording ? 'rgba(0,0,0,0.35)' : 'rgba(0,0,0,0.22)')
          : 'rgba(0,0,0,0)',
      }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.22, ease: 'easeOut' }}
      style={{
        // Overlay stops above the composer instead of covering the full
        // viewport so the composer stays sharp + interactive in every
        // sub-state. 76px ≈ composer's intrinsic height (1px borderTop
        // + paddingTop 12 + 44px button row + paddingBottom 20 ≈ 77,
        // rounded to 76 so the recorder edge overlaps the composer
        // top by 1px and no thin gap shows).
        //
        // The padding-bottom side of the formula HAS to mirror exactly
        // what UnifiedComposer puts in its own paddingBottom — when
        // they diverge, the blur stops short of the composer top edge
        // and the user sees a strip of un-blurred chat there. Composer
        // recently switched from env(safe-area-inset-bottom) to
        // var(--system-nav-inset) for stability across keyboard
        // states; we follow that change here so they stay aligned.
        bottom: 'calc(var(--system-nav-inset, 0px) + 76px)',
        paddingTop: 'env(safe-area-inset-top, 0px)',
        // Backdrop blur is mobile-only; on desktop the overlay relies
        // on the dim semi-transparent background colour alone.
        backdropFilter:        isMobileViewport ? (recording ? 'blur(28px) saturate(1.05)' : 'blur(16px)') : 'none',
        WebkitBackdropFilter:  isMobileViewport ? (recording ? 'blur(28px) saturate(1.05)' : 'blur(16px)') : 'none',
        transition: 'background 0.32s ease, backdrop-filter 0.32s ease, -webkit-backdrop-filter 0.32s ease',
        // Pre-lock holdMode: route all pointers through to the captured
        // composer button below (HoldToRecord owns the gesture). Inner
        // controls in locked or tap-mode override this with their own
        // pointer-events: auto inline.
        pointerEvents: holdActive ? 'none' : 'auto',
      }}
    >
      {/* ── Viewfinder area ──────────────────────────────────────────── */}
      <motion.div
        className="absolute aspect-square"
        style={{
          width: 'min(85vw, 320px)',
          left: '50%',
          top:  '44%',
        }}
        initial={{ x: '-50%', y: '-50%', scale: 0.7, opacity: 0 }}
        animate={{ x: '-50%', y: '-50%', scale: 1,   opacity: 1 }}
        transition={{ type: 'spring', stiffness: 220, damping: 24 }}
      >
        <AnimatePresence>
          {recording && (
            <motion.div
              key="circle-halo"
              className="absolute rounded-full pointer-events-none"
              style={{
                inset: -28,
                background: 'radial-gradient(closest-side, rgba(255,255,255,0.12), rgba(255,255,255,0) 75%)',
                filter: 'blur(20px)',
                zIndex: 0,
              }}
              initial={{ opacity: 0, scale: 0.85 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{    opacity: 0, scale: 0.85 }}
              transition={{ duration: 0.25 }}
            />
          )}
        </AnimatePresence>
        <motion.div
          className="relative w-full h-full"
          // Mid-hold visualisation:
          //   • Swipe-up only — circle scales up to 1.15× (lockProgress
          //     drives the magnification) so the user feels their gesture
          //     is "locking" the take.
          //   • Swipe-left does NOT move the preview circle; the SEND
          //     BUTTON tracks the horizontal swipe instead (Telegram-
          //     style "drag the send button to the trash"). The preview
          //     still gets the red cancel-ring at threshold so the user
          //     knows release-now will discard.
          animate={{
            scale: 1 + 0.15 * lockProgress,
          }}
          transition={{ type: 'spring', stiffness: 480, damping: 30 }}
        >
          {/* Progress arc on the top edge of the circle. */}
          <svg
            className="absolute inset-0 pointer-events-none w-full h-full"
            viewBox="0 0 100 100"
            style={{ transform: 'rotate(-90deg)' }}
          >
            <circle cx="50" cy="50" r={ARC_R}
              fill="none" stroke="rgba(255,255,255,0.10)" strokeWidth="0.9" />
            {recording && (
              <circle cx="50" cy="50" r={ARC_R}
                fill="none"
                stroke="rgba(255,255,255,0.92)"
                strokeWidth="0.9"
                strokeLinecap="round"
                strokeDasharray={ARC_C}
                strokeDashoffset={arcOffset}
                style={{ transition: 'stroke-dashoffset 80ms linear' }}
              />
            )}
          </svg>

          <div
            className="absolute rounded-full overflow-hidden"
            style={{
              inset: 4,
              background: '#0a0a0a',
              transform: 'translateZ(0)',
              WebkitMaskImage: '-webkit-radial-gradient(white, black)',
              isolation: 'isolate',
              display: phase === 'error' ? 'none' : 'block',
            }}
          >
            <video
              ref={liveRef}
              playsInline autoPlay muted
              className="w-full h-full object-cover"
              style={{
                transform: facingMode === 'user' ? 'scaleX(-1)' : 'scaleX(1)',
              }}
            />
          </div>

          {/* Cancel-state ring — fades in once the user passes the
              swipe-left threshold so they understand "let go now and the
              take is discarded". Inset:4 matches the inner video circle. */}
          <AnimatePresence>
            {cancelling && (
              <motion.div
                key="cancel-ring"
                className="absolute rounded-full pointer-events-none"
                style={{
                  inset: 4,
                  boxShadow: '0 0 0 3px rgba(239,68,68,0.92), 0 0 28px rgba(239,68,68,0.55)',
                }}
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.15 }}
              />
            )}
          </AnimatePresence>

          {/* Error overlay */}
          {phase === 'error' && (
            <div
              className="absolute rounded-full flex flex-col items-center justify-center gap-2 px-5 text-center"
              style={{ inset: 4, background: '#111' }}
            >
              <span style={{ fontSize: 28 }}>📷</span>
              <span className="text-red-500 text-xs font-semibold leading-tight">{errorMsg}</span>
              <button
                type="button"
                onClick={handleCancelClick}
                className="mt-1 px-4 py-1.5 rounded-full text-sm font-semibold bg-red-500/20 text-red-500"
              >
                Закрыть
              </button>
            </div>
          )}
        </motion.div>
      </motion.div>

      {/* ── Hold-mode lock controls (only after the user has locked) ───
          Telegram-style: timer + cancel-text + send-button live ON the
          composer (rendered by HoldToRecord), not in this overlay. The
          recorder owns only the preview circle + cancel-ring + the
          camera-side controls (flip / flash / pause) which surface
          after lock. */}
      {holdMode && (
        <>
          {/* Lock-mode-only controls. Container pointer-events:auto
              already (because holdActive=false → not in pre-lock
              gate). */}
          {holdLockedUI && (
            <>
              {/* Camera switch — sits directly above the bottom-left
                  timer pill (44px tall + 12px gap = bottom + 60px).
                  Locked-mode only; pre-lock has no UI to switch. */}
              {showFlipButton && (
                <motion.button
                  key="hold-flip"
                  type="button"
                  onClick={handleFlipClick}
                  disabled={switchingCamera}
                  initial={{ opacity: 0, scale: 0.7 }}
                  animate={{ opacity: 1, scale: 1 }}
                  whileTap={!switchingCamera ? { scale: 0.92, opacity: 0.7 } : undefined}
                  className="absolute flex items-center justify-center rounded-full"
                  style={{
                    left: 16,
                    bottom: 60,
                    width: 44, height: 44,
                    background: 'rgba(255,255,255,0.14)',
                    border: '1px solid rgba(255,255,255,0.20)',
                    color: '#fff',
                    opacity: switchingCamera ? 0.45 : 1,
                    cursor: switchingCamera ? 'wait' : 'pointer',
                    transition: 'opacity 0.15s',
                  }}
                  aria-label="Переключить камеру"
                  title={facingMode === 'user' ? 'На тыловую камеру' : 'На фронтальную камеру'}
                >
                  <svg width="20" height="20" viewBox="0 0 24 24" fill="none"
                    stroke="currentColor" strokeWidth="1.7"
                    strokeLinecap="round" strokeLinejoin="round">
                    <path d="M11 19H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h2l1.5-2h2" />
                    <path d="M13 5h2L16.5 7H19a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2h-6" />
                    <circle cx="12" cy="12" r="3" />
                    <polyline points="9 22 6 19 9 16" />
                    <polyline points="15 2 18 5 15 8" />
                  </svg>
                </motion.button>
              )}

              {/* Pause button removed per spec — the recorder no longer
                  exposes pause/resume mid-take. togglePause / isPaused
                  state remain in the file as dead code (still used by
                  the timer effect to halt elapsed counting on pause)
                  in case a future iteration brings it back. */}

              {/* Flash moved to top-right corner now that the bottom-
                  left column is owned by the timer + camera-switch
                  stack. Stays locked-mode only. */}
              {flashSupported && (
                <motion.button
                  key="hold-flash"
                  type="button"
                  onClick={toggleFlash}
                  initial={{ opacity: 0, scale: 0.7 }}
                  animate={{ opacity: 1, scale: 1 }}
                  whileTap={{ scale: 0.92, opacity: 0.7 }}
                  className="absolute rounded-full flex items-center justify-center"
                  style={{
                    top: 'calc(env(safe-area-inset-top, 0px) + 16px)',
                    right: 16,
                    width: 44, height: 44,
                    background: flashOn ? 'rgba(253,224,71,0.22)' : 'rgba(255,255,255,0.14)',
                    border: `1px solid ${flashOn ? 'rgba(253,224,71,0.55)' : 'rgba(255,255,255,0.20)'}`,
                    color: flashOn ? '#FDE047' : '#fff',
                    cursor: 'pointer',
                    transition: 'background 0.15s, border-color 0.15s, color 0.15s',
                  }}
                  aria-label={flashOn ? 'Выключить вспышку' : 'Включить вспышку'}
                  title={flashOn ? 'Выключить вспышку' : 'Включить вспышку'}
                >
                  {flashOn ? (
                    <svg width="20" height="20" viewBox="0 0 24 24"
                      fill="currentColor" stroke="currentColor" strokeWidth="1.4"
                      strokeLinecap="round" strokeLinejoin="round">
                      <path d="M13 2 3 14h9l-1 8 10-12h-9l1-8z" />
                    </svg>
                  ) : (
                    <svg width="20" height="20" viewBox="0 0 24 24" fill="none"
                      stroke="currentColor" strokeWidth="1.7"
                      strokeLinecap="round" strokeLinejoin="round">
                      <path d="M12.41 6.75 13 2l-2.43 2.92" />
                      <path d="M18.57 12.91 21 10h-5.34" />
                      <path d="M8 8 3 14h9l-1 8 5-6" />
                      <line x1="2" x2="22" y1="2" y2="22" />
                    </svg>
                  )}
                </motion.button>
              )}

              {/* "Отмена" cancel-text rendered by HoldToRecord on the
                  composer (Telegram-style — controls live on the
                  panel, not in the overlay). */}
            </>
          )}
        </>
      )}
    </motion.div>
  )
})

// forwardRef so HoldToRecord (mobile hold-and-release) can drive the
// gesture state (setSwipe / lock / release) imperatively without
// bouncing through Chats.jsx. ref is forwarded straight to RecorderInner;
// the AnimatePresence wrapper just owns mount/unmount on isOpen.
const VideoMessageRecorder = forwardRef(function VideoMessageRecorder(
  { isOpen, onClose, onSend, maxDuration = 60, holdMode = false },
  ref,
) {
  return (
    <AnimatePresence>
      {isOpen && (
        <RecorderInner
          ref={ref}
          onClose={onClose}
          onSend={onSend}
          maxDuration={maxDuration}
          holdMode={holdMode}
        />
      )}
    </AnimatePresence>
  )
})
export default VideoMessageRecorder
