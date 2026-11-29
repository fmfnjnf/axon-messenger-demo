import { useRef, useState, useEffect, useMemo } from 'react'
import { motion } from 'framer-motion'

const MAX_SECONDS = 60
const MAX_MS      = MAX_SECONDS * 1000

// iOS Safari's MediaRecorder only supports MP4 (H.264 + AAC). Put MP4 variants
// first so Safari picks a supported codec; Chromium/Firefox fall through to
// WebM/VP8/VP9 which they render best. If MediaRecorder itself is missing
// (very old iOS), getMimeType() is never called — start() throws earlier.
function getMimeType() {
  const types = [
    'video/mp4;codecs=avc1.42E01E,mp4a.40.2',
    'video/mp4;codecs=avc1,mp4a',
    'video/mp4',
    'video/webm;codecs=vp8,opus',
    'video/webm;codecs=vp9,opus',
    'video/webm',
  ]
  const chosen = types.find(t => {
    try { return MediaRecorder.isTypeSupported(t) } catch { return false }
  }) || ''
  console.log('VideoNote MIME type selected:', chosen || '(browser default)')
  return chosen
}

// Best-effort mobile UA sniff. Used only to decide whether to show the camera-
// flip button BEFORE we've successfully called getUserMedia (on iOS Safari,
// enumerateDevices() returns video inputs without labels until permission has
// been granted, but the *count* is reliable — so this is mostly a paint-on-
// mount fallback for the rare device that exposes only one camera label
// pre-permission yet has both physically).
function detectMobile() {
  if (typeof navigator === 'undefined') return false
  return /iPhone|iPad|iPod|Android/i.test(navigator.userAgent || '')
}

// Tabular timer. Format matches the design: M:SS,CC where CC is centiseconds
// (00–99). The comma separator is intentional — RU locale + matches the
// reference mock. `tabular-nums` on the rendered span keeps the digits from
// reflowing as their widths change.
function formatTime(ms) {
  const total   = Math.max(0, Math.floor(ms))
  const minutes = Math.floor(total / 60000)
  const seconds = Math.floor((total % 60000) / 1000)
  const cs      = Math.floor((total % 1000) / 10)
  return `${minutes}:${String(seconds).padStart(2, '0')},${String(cs).padStart(2, '0')}`
}

export default function VideoNoteRecorder({ onSend, onCancel, disabled }) {
  // Phase machine:
  //   starting  → camera + mic permission pending
  //   ready     → preview is live; user can flip camera or tap circle to record
  //   recording → MediaRecorder running, timer ticking
  //   error     → permission denied / hardware busy / etc.
  // The explicit `ready` step (instead of the previous auto-start) is what
  // makes the camera-flip button useful at all: WebKit's MediaRecorder is
  // unstable across track replacement during an active recording, so the
  // only safe time to swap the video track is BEFORE recorder.start().
  const [phase,    setPhase]    = useState('starting')
  const [errorMsg, setErrorMsg] = useState(null)
  const [isPaused, setIsPaused] = useState(false)
  // Timer is driven by rAF + performance.now() so the centisecond column
  // can update smoothly. setState at ~60fps is cheap because the only
  // subtree that re-renders is the timer span.
  const [elapsedMs, setElapsedMs] = useState(0)

  // 'user' = front (selfie) camera, 'environment' = rear. Default matches
  // the legacy behaviour (the recorder always opened the front camera).
  const [facingMode, setFacingMode] = useState('user')
  const [hasMultipleCameras, setHasMultipleCameras] = useState(false)
  const [switchingCamera, setSwitchingCamera] = useState(false)

  const liveRef    = useRef(null)
  // streamRef holds the combined audio+video MediaStream the preview reads
  // from, and the one MediaRecorder will eventually consume. Camera flip
  // mutates this stream in place (removes the old video track, adds the
  // new one) so the audio track instance survives the swap untouched —
  // that's what keeps the mic from glitching across a flip.
  const streamRef  = useRef(null)
  const recRef     = useRef(null)
  const chunksRef  = useRef([])
  const rafRef     = useRef(0)
  // Recording uses a two-part time accounting pattern so pause/resume don't
  // require any guesswork about elapsed-during-pause:
  //   accumulatedMsRef = total ms recorded across all play segments,
  //                       frozen on every pause()
  //   resumedAtRef     = performance.now() at the start of the current
  //                       active segment (recording or just-resumed)
  // Live elapsed = accumulatedMsRef + (now - resumedAtRef) while running.
  const accumulatedMsRef = useRef(0)
  const resumedAtRef     = useRef(0)

  const isMobileDevice = useMemo(detectMobile, [])

  const stopStream = () => {
    cancelAnimationFrame(rafRef.current)
    rafRef.current = 0
    if (streamRef.current) {
      streamRef.current.getTracks().forEach(t => t.stop())
      streamRef.current = null
    }
    if (liveRef.current) liveRef.current.srcObject = null
  }

  // ── Multi-camera detection (pre-permission) ─────────────────────────────
  // enumerateDevices() works without permission, but iOS Safari hides the
  // labels until getUserMedia has resolved. The *count* of videoinput
  // entries is enough to decide whether to surface the flip button.
  useEffect(() => {
    if (typeof navigator?.mediaDevices?.enumerateDevices !== 'function') return
    let cancelled = false
    navigator.mediaDevices.enumerateDevices()
      .then(devices => {
        if (cancelled) return
        const cams = devices.filter(d => d.kind === 'videoinput')
        if (cams.length > 1) setHasMultipleCameras(true)
      })
      .catch(() => { /* ignore — fall back to UA sniff */ })
    return () => { cancelled = true }
  }, [])

  // ── Camera + mic acquisition ────────────────────────────────────────────
  useEffect(() => {
    if (disabled) { onCancel(); return }

    let alive = true

    ;(async () => {
      try {
        let stream
        try {
          // ONE getUserMedia call for both audio and video so iOS Safari
          // shows ONE permission prompt instead of two. After this resolves,
          // toggleCamera below opens video-only streams (audio: false) so
          // the mic prompt never reappears on flip.
          stream = await navigator.mediaDevices.getUserMedia({
            video: { facingMode: { ideal: 'user' } },
            audio: true,
          })
        } catch (err) {
          if ((err.name === 'NotAllowedError' || err.name === 'PermissionDeniedError') && alive) {
            // Distinguish: camera allowed but mic blocked vs both blocked
            let cameraWorks = false
            try {
              const testStream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false })
              testStream.getTracks().forEach(t => t.stop())
              cameraWorks = true
            } catch (_) {}
            setErrorMsg(cameraWorks
              ? 'Нужен доступ к микрофону для записи звука'
              : 'Нет доступа к камере')
            setPhase('error')
            return
          }
          throw err
        }
        if (!alive) { stream.getTracks().forEach(t => t.stop()); return }

        if (stream.getAudioTracks().length === 0) {
          console.warn('VideoNoteRecorder: stream has no audio tracks — mic may be blocked')
        }

        streamRef.current = stream
        if (liveRef.current) {
          liveRef.current.srcObject = stream
          liveRef.current.muted = true
          liveRef.current.play().catch(() => {})
        }

        // Re-check now that permission is granted — older Android Chrome
        // only reports cameras accurately post-permission.
        try {
          const devices = await navigator.mediaDevices.enumerateDevices()
          const cams = devices.filter(d => d.kind === 'videoinput')
          if (alive && cams.length > 1) setHasMultipleCameras(true)
        } catch { /* ignore */ }

        chunksRef.current      = []
        accumulatedMsRef.current = 0
        setPhase('ready')
      } catch (err) {
        if (!alive) return
        console.error('Camera/mic error:', err)
        if (err.name === 'NotReadableError' || err.name === 'TrackStartError') {
          setErrorMsg('Камера используется другим приложением')
          setPhase('error')
        } else {
          onCancel()
        }
      }
    })()

    return () => {
      alive = false
      cancelAnimationFrame(rafRef.current)
      stopStream()
    }
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  // ── Camera flip ─────────────────────────────────────────────────────────
  // Hot-swaps the video track on the live MediaStream while leaving the
  // audio track untouched. Strictly gated to the `ready` phase: WebKit's
  // MediaRecorder does NOT correctly handle removeTrack/addTrack on a
  // running recorder.
  const toggleCamera = async () => {
    if (phase !== 'ready' || switchingCamera) return
    const stream = streamRef.current
    if (!stream) return

    setSwitchingCamera(true)
    const targetMode = facingMode === 'user' ? 'environment' : 'user'

    // Step 1 — hard-stop and remove the existing video track(s) FIRST. iOS
    // Safari refuses to open the second camera (via getUserMedia or
    // applyConstraints) while the previous track is still alive, which is
    // why the previous "request new, then stop old" ordering kept hitting
    // OverconstrainedError on iPhone.
    stream.getVideoTracks().forEach(t => {
      try { t.stop() } catch {}
      try { stream.removeTrack(t) } catch {}
    })

    // Step 2 — detach the preview <video> element. WebKit only releases the
    // camera hardware once BOTH the track is stopped AND no element is
    // referencing the stream; without the srcObject=null the new
    // getUserMedia below will reject as if the camera were busy.
    if (liveRef.current) {
      try { liveRef.current.srcObject = null } catch {}
    }

    // Step 3 — request the new direction. Try `exact` first; some iPhones
    // reject `exact:'environment'` even when the rear camera physically
    // exists, so we retry without `exact` (treated as a hint) before
    // giving up.
    let newVideoStream = null
    try {
      newVideoStream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { exact: targetMode } },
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
      // Recovery: re-acquire the original direction so the preview comes
      // back instead of staying frozen-black (we already destroyed the
      // old track in step 1).
      try {
        const recoveryStream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: facingMode },
          audio: false,
        })
        recoveryStream.getVideoTracks().forEach(t => {
          try { stream.addTrack(t) } catch {}
        })
      } catch { /* preview stays black; user can cancel + retry */ }
      if (liveRef.current) {
        try { liveRef.current.srcObject = stream } catch {}
        liveRef.current.muted = true
        liveRef.current.play().catch(() => {})
      }
      setSwitchingCamera(false)
      return
    }

    // Step 4 — add the new video track back into the SAME MediaStream
    // object so the audio track instance keeps its identity (matters for
    // any future MediaRecorder consumer that reads the stream by reference).
    newVideoStream.getVideoTracks().forEach(t => {
      try { stream.addTrack(t) } catch {}
    })

    // Step 5 — re-bind srcObject and force play(). iOS pauses the <video>
    // on srcObject change and requires an explicit play call to begin
    // decoding the new track. The .catch swallows "play() interrupted"
    // when the previous play promise is still settling.
    if (liveRef.current) {
      try { liveRef.current.srcObject = stream } catch {}
      liveRef.current.muted = true
      liveRef.current.play().catch(() => { /* autoplay-policy or already-playing */ })
    }

    setFacingMode(targetMode)
    setSwitchingCamera(false)
  }

  // ── Timer tick (rAF-driven for centisecond resolution) ──────────────────
  // Pause/resume math: `accumulated` freezes on pause(), `resumedAt` is reset
  // on each play start; live total is accumulated + (now - resumedAt). At
  // MAX_MS the recording is auto-stopped and the blob is sent.
  const tick = () => {
    if (recRef.current && recRef.current.state === 'recording') {
      const now    = performance.now()
      const total  = accumulatedMsRef.current + (now - resumedAtRef.current)
      setElapsedMs(total)
      if (total >= MAX_MS) {
        // Hit the 60-second cap — stop & deliver.
        cancelAnimationFrame(rafRef.current)
        rafRef.current = 0
        try { recRef.current.stop() } catch {}
        return
      }
    }
    rafRef.current = requestAnimationFrame(tick)
  }

  // ── Start recording (manual, after preview) ─────────────────────────────
  const handleStartRecording = () => {
    if (phase !== 'ready' || !streamRef.current) return

    const mimeType = getMimeType()
    const recOpts = mimeType
      ? { mimeType, videoBitsPerSecond: 1_200_000, audioBitsPerSecond: 128_000 }
      : { videoBitsPerSecond: 1_200_000, audioBitsPerSecond: 128_000 }

    let recorder
    try {
      recorder = new MediaRecorder(streamRef.current, recOpts)
    } catch (err) {
      console.error('MediaRecorder construction failed:', err)
      setErrorMsg('Не удалось начать запись')
      setPhase('error')
      return
    }

    recorder.ondataavailable = e => { if (e.data.size > 0) chunksRef.current.push(e.data) }
    recorder.onstop = () => {
      const rawType = chunksRef.current[0]?.type || recorder.mimeType || mimeType || 'video/webm'
      const cleanType = rawType.split(';')[0].trim().toLowerCase() || 'video/webm'
      const blob = new Blob(chunksRef.current, { type: cleanType })
      // Compute the final elapsed seconds at stop time. accumulatedMsRef
      // already includes any active segment because handleStop / cap-hit
      // freezes it before this fires.
      const seconds = Math.max(1, Math.round(accumulatedMsRef.current / 1000))
      stopStream()
      onSend(blob, seconds)
    }

    recorder.start()
    recRef.current = recorder
    chunksRef.current = []
    accumulatedMsRef.current = 0
    resumedAtRef.current = performance.now()
    setElapsedMs(0)
    setIsPaused(false)
    setPhase('recording')
    cancelAnimationFrame(rafRef.current)
    rafRef.current = requestAnimationFrame(tick)
  }

  // ── Pause / resume ──────────────────────────────────────────────────────
  // Note: iOS Safari's MediaRecorder.pause / resume is supported (16.4+) but
  // historically buggy on older builds — the catch blocks keep the UI from
  // crashing if pause() throws or no-ops. The visual state still reflects
  // what the user requested.
  const handlePauseResume = () => {
    if (phase !== 'recording' || !recRef.current) return
    if (isPaused) {
      try { recRef.current.resume() } catch (err) { console.warn('resume failed:', err) }
      resumedAtRef.current = performance.now()
      setIsPaused(false)
      cancelAnimationFrame(rafRef.current)
      rafRef.current = requestAnimationFrame(tick)
    } else {
      try { recRef.current.pause() } catch (err) { console.warn('pause failed:', err) }
      // Fold the active segment into accumulated, then freeze.
      accumulatedMsRef.current += performance.now() - resumedAtRef.current
      setIsPaused(true)
      cancelAnimationFrame(rafRef.current)
      rafRef.current = 0
    }
  }

  const handleStop = () => {
    cancelAnimationFrame(rafRef.current)
    rafRef.current = 0
    if (recRef.current && recRef.current.state !== 'inactive') {
      // Fold the final active segment before stop fires onstop, otherwise
      // the seconds count handed to onSend would be 0 for the last segment.
      if (!isPaused) {
        accumulatedMsRef.current += performance.now() - resumedAtRef.current
      }
      try { recRef.current.stop() } catch {}
    }
  }

  const handleCancel = () => {
    cancelAnimationFrame(rafRef.current)
    rafRef.current = 0
    if (recRef.current && recRef.current.state !== 'inactive') {
      recRef.current.onstop = () => {}
      try { recRef.current.stop() } catch {}
    }
    stopStream()
    onCancel()
  }

  // Visibility decoupled from detection: the flip button is rendered
  // unconditionally in ready + recording phases. The original "hide on
  // single-camera desktop" gate (isMobileDevice || hasMultipleCameras)
  // turned out too strict in practice — iOS Safari hides camera labels
  // pre-permission AND occasionally only reports one videoinput even
  // when both physical cameras are available, so the gate sometimes
  // hid the button on real iPhones. We now always show, and let the
  // click handler graceful-fail if the requested direction isn't
  // available (toggleCamera catches OverconstrainedError → revert).
  //
  // Recording phase keeps rendering the button as DISABLED, both so the
  // layout doesn't reflow on phase transitions AND so the user knows
  // the flip control still exists — it's just locked because WebKit's
  // MediaRecorder can't survive a track replacement mid-recording.
  const showFlipButton    = phase === 'ready' || phase === 'recording'
  const flipButtonEnabled = phase === 'ready' && !switchingCamera

  // Mirror only the FRONT camera preview. Recorded blob is unaffected —
  // CSS transform is paint-only; MediaRecorder reads raw frames from the
  // track.
  const previewMirror = facingMode === 'user' ? 'scaleX(-1)' : 'scaleX(1)'

  // Progress arc geometry. SVG viewBox is 0..100, the circle radius leaves
  // a hairline of margin so the stroke isn't clipped at the edge.
  const ARC_R = 48
  const ARC_C = 2 * Math.PI * ARC_R
  const arcOffset = ARC_C * (1 - Math.min(1, elapsedMs / MAX_MS))

  return (
    <motion.div
      // Full-screen overlay. inset-0 covers the entire viewport above the
      // chat composer. The two-stop background — purple radial glow at top,
      // near-black base — recreates the "blurred chat content showing
      // through" effect from the spec without needing a real backdrop-filter
      // (which on some Androids tanks framerate during the camera preview).
      className="fixed inset-0 z-50 flex flex-col"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{    opacity: 0 }}
      transition={{ duration: 0.22, ease: 'easeOut' }}
      style={{
        background: `
          radial-gradient(ellipse 100% 45% at 50% 0%, rgba(124, 58, 158, 0.45), transparent 65%),
          #0a0a0a
        `,
        // Honour iOS notch / home-indicator without the children having to
        // know about safe-area at every layout point.
        paddingTop:    'env(safe-area-inset-top, 0px)',
        paddingBottom: 'env(safe-area-inset-bottom, 0px)',
      }}
    >
      {/* ── Viewfinder area ────────────────────────────────────────────── */}
      {/* The circle sits in the upper portion of the screen — flex-grow on
          this row pushes the bottom panel down to the safe-area edge while
          biasing the circle slightly above the absolute centre by giving
          the row a smaller bottom padding. */}
      <div
        className="flex-1 flex items-center justify-center"
        style={{ paddingTop: 24, paddingBottom: 8 }}
      >
        <motion.div
          className="relative"
          // Spec: 85vw, capped at 400px so tablets don't render a giant
          // round bubble. aspectRatio 1:1 keeps the circle perfectly round
          // regardless of available height.
          style={{ width: 'min(85vw, 400px)', aspectRatio: '1 / 1' }}
          initial={{ scale: 0.7, opacity: 0 }}
          animate={{ scale: 1,   opacity: 1 }}
          transition={{ type: 'spring', stiffness: 240, damping: 22 }}
        >
          {/* Progress arc — top-edge stroke that fills clockwise as the
             timer advances. Hidden in ready/error phases so the circle
             reads as a clean preview before the user taps. */}
          <svg
            className="absolute inset-0 pointer-events-none"
            viewBox="0 0 100 100"
            style={{ transform: 'rotate(-90deg)', zIndex: 3, width: '100%', height: '100%' }}
          >
            <circle cx="50" cy="50" r={ARC_R}
              fill="none" stroke="rgba(255,255,255,0.10)" strokeWidth="0.9" />
            {phase === 'recording' && (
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

          {/* Round mask wrapper — overflow-hidden + a webkit radial mask
             because Safari sometimes refuses to clip a transformed video
             with border-radius alone. */}
          <div
            className="absolute rounded-full overflow-hidden"
            style={{
              inset: 4,
              background: '#0a0a0a',
              zIndex: 1,
              transform: 'translateZ(0)',
              WebkitMaskImage: '-webkit-radial-gradient(white, black)',
              isolation: 'isolate',
              display: phase === 'error' ? 'none' : 'block',
            }}
          >
            <video
              ref={liveRef}
              playsInline
              autoPlay
              muted
              style={{
                width: '100%',
                height: '100%',
                objectFit: 'cover',
                objectPosition: 'center',
                transform: previewMirror,
                display: 'block',
                background: '#0a0a0a',
              }}
            />
          </div>

          {/* Tap-to-record overlay (ready phase). The whole circle is the
             start-recording target. */}
          {phase === 'ready' && (
            <motion.button
              type="button"
              onClick={handleStartRecording}
              className="absolute rounded-full flex flex-col items-center justify-center"
              style={{
                inset: 4,
                zIndex: 4,
                background: 'rgba(0,0,0,0.18)',
                color: '#fff',
              }}
              whileTap={{ scale: 0.97 }}
            >
              <div
                className="rounded-full"
                style={{
                  width: 72, height: 72,
                  background: '#FF3B30',
                  boxShadow: '0 6px 24px rgba(255, 59, 48, 0.35)',
                }}
              />
              <span
                className="mt-3 pointer-events-none"
                style={{
                  fontSize: 14, fontWeight: 500,
                  color: '#fff',
                  textShadow: '0 1px 4px rgba(0,0,0,0.55)',
                }}
              >
                Нажмите, чтобы записать
              </span>
            </motion.button>
          )}

          {/* Error overlay */}
          {phase === 'error' && (
            <div
              className="absolute rounded-full flex flex-col items-center justify-center gap-2 px-5 text-center"
              style={{ inset: 4, background: '#111', zIndex: 5 }}
            >
              <span style={{ fontSize: 28 }}>📷</span>
              <span style={{ fontSize: 13, color: '#ef4444', fontWeight: 600, lineHeight: 1.4 }}>
                {errorMsg}
              </span>
              <button
                type="button"
                onClick={handleCancel}
                className="mt-1 px-4 py-1.5 rounded-full text-sm font-semibold"
                style={{ background: 'rgba(239,68,68,0.15)', color: '#ef4444' }}
              >
                Закрыть
              </button>
            </div>
          )}
        </motion.div>
      </div>

      {/* ── Bottom control panel ───────────────────────────────────────── */}
      {/* Three-column grid: left icons | centre stack | right stack. items-end
          aligns each column's bottom to the panel's bottom so the SEND
          button (deepest element) sets the panel's lower bound while the
          shorter columns sit on the same baseline. The slide-up entrance
          comes from a single motion.div wrapping the whole panel. */}
      <motion.div
        className="grid w-full"
        style={{
          gridTemplateColumns: '1fr auto 1fr',
          alignItems: 'end',
          gap: 12,
          paddingLeft: 16,
          paddingRight: 16,
          paddingBottom: 24,
          paddingTop: 12,
        }}
        initial={{ y: 80, opacity: 0 }}
        animate={{ y: 0,  opacity: 1 }}
        transition={{ delay: 0.06, type: 'spring', stiffness: 220, damping: 22 }}
      >
        {/* ── Left zone: flip + flash icons ── */}
        <div className="flex items-center" style={{ gap: 16 }}>
          {showFlipButton && (
            <motion.button
              type="button"
              onClick={toggleCamera}
              disabled={!flipButtonEnabled}
              whileTap={flipButtonEnabled ? { opacity: 0.6, scale: 0.92 } : undefined}
              className="flex items-center justify-center shrink-0"
              style={{
                // Bumped 44 → 48 and lighter background so the button
                // is unambiguously "there" against the dark panel —
                // the previous 8% white background visually blended
                // into the gradient and was the source of the "I don't
                // see the flip button" report.
                width: 48, height: 48,
                background: flipButtonEnabled ? 'rgba(255,255,255,0.16)' : 'rgba(255,255,255,0.05)',
                border: '1px solid rgba(255,255,255,0.22)',
                borderRadius: '50%',
                color: '#fff',
                opacity: flipButtonEnabled ? 1 : 0.45,
                cursor: !flipButtonEnabled ? (switchingCamera ? 'wait' : 'not-allowed') : 'pointer',
                transition: 'opacity 0.15s, background 0.15s',
              }}
              title={
                phase === 'recording'
                  ? 'Смена камеры недоступна во время записи'
                  : (facingMode === 'user' ? 'Переключить на тыловую камеру' : 'Переключить на фронтальную камеру')
              }
              aria-label="Переключить камеру"
            >
              {/* Lucide-style "camera-switch" glyph: camera body split into
                 two halves with arrows hinting rotation, lens in the middle.
                 Reads unambiguously as "swap camera" at icon size, unlike
                 the previous camera-with-tiny-arrows-on-top variant. */}
              <svg width="26" height="26" viewBox="0 0 24 24" fill="none"
                stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
                <path d="M11 19H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h2l1.5-2h2" />
                <path d="M13 5h2L16.5 7H19a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2h-6" />
                <circle cx="12" cy="12" r="3" />
                <polyline points="9 22 6 19 9 16" />
                <polyline points="15 2 18 5 15 8" />
              </svg>
            </motion.button>
          )}
          {/* "Flash / effects off" icon. Visual placeholder per the spec —
             clicking it is a no-op for now. */}
          <motion.button
            type="button"
            onClick={() => { /* hook future filters / torch toggle here */ }}
            whileTap={{ opacity: 0.55 }}
            className="flex items-center justify-center"
            style={{
              width: 44, height: 44,
              background: 'transparent',
              border: 'none',
              color: '#fff',
              cursor: 'pointer',
            }}
            title="Эффекты выключены"
          >
            <svg width="26" height="26" viewBox="0 0 24 24" fill="none"
              stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
              <polygon points="13 2 3 14 10 14 9 22 21 10 14 10 15 2" />
              <line x1="3" y1="3" x2="21" y2="21" />
            </svg>
          </motion.button>
        </div>

        {/* ── Centre zone: indicator + timer (top), Cancel (bottom) ── */}
        <div className="flex flex-col items-center" style={{ gap: 6 }}>
          {phase === 'recording' && (
            <div className="flex items-center" style={{ gap: 8 }}>
              {/* Pulsing red dot — opacity-only animation per the spec.
                  Pause flips it to a steady-on state so the user knows
                  the recording is on hold. */}
              <motion.span
                className="rounded-full block"
                style={{ width: 8, height: 8, background: '#FF3B30' }}
                animate={isPaused ? { opacity: 1 } : { opacity: [1, 0.3, 1] }}
                transition={isPaused
                  ? { duration: 0 }
                  : { duration: 1.1, repeat: Infinity, ease: 'easeInOut' }}
              />
              <span
                style={{
                  fontSize: 15,
                  color: '#fff',
                  fontVariantNumeric: 'tabular-nums',
                  fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif',
                  fontWeight: 400,
                  letterSpacing: '0.01em',
                }}
              >
                {formatTime(elapsedMs)}
              </span>
            </div>
          )}
          <motion.button
            type="button"
            onClick={handleCancel}
            whileTap={{ opacity: 0.5 }}
            style={{
              background: 'none',
              border: 'none',
              color: '#007AFF',
              fontSize: 16,
              fontWeight: 500,
              padding: '6px 14px',
              cursor: 'pointer',
              fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif',
            }}
          >
            Отмена
          </motion.button>
        </div>

        {/* ── Right zone: pause (small) above send (large) ── */}
        {/* Fixed-width column = send button width, so pause is centred on
            send's horizontal axis without manual offsets. marginLeft:auto
            pushes the column to the cell's right edge for the spec's
            "margin-right ~20px" alignment. */}
        <div
          className="flex flex-col items-center"
          style={{ width: 64, gap: 14, marginLeft: 'auto', marginRight: 4 }}
        >
          {phase === 'recording' && (
            <motion.button
              type="button"
              onClick={handlePauseResume}
              whileTap={{ scale: 0.94, opacity: 0.85 }}
              className="rounded-full flex items-center justify-center"
              style={{
                width: 40, height: 40,
                background: 'rgba(0,0,0,0.42)',
                backdropFilter: 'blur(8px)',
                border: '1px solid rgba(255,255,255,0.16)',
                color: '#fff',
                cursor: 'pointer',
              }}
              title={isPaused ? 'Продолжить' : 'Пауза'}
            >
              {isPaused ? (
                // Play triangle when paused.
                <svg width="14" height="14" viewBox="0 0 24 24" fill="#fff">
                  <polygon points="6 4 20 12 6 20" />
                </svg>
              ) : (
                // Two vertical bars with rounded ends — true "pause" glyph.
                <svg width="14" height="14" viewBox="0 0 24 24" fill="#fff">
                  <rect x="6"  y="4" width="4" height="16" rx="1.6" />
                  <rect x="14" y="4" width="4" height="16" rx="1.6" />
                </svg>
              )}
            </motion.button>
          )}
          {phase === 'recording' ? (
            <motion.button
              type="button"
              onClick={handleStop}
              whileTap={{ scale: 0.94 }}
              className="rounded-full flex items-center justify-center"
              style={{
                width: 64, height: 64,
                background: '#007AFF',
                color: '#fff',
                border: 'none',
                cursor: 'pointer',
                boxShadow: '0 8px 22px rgba(0, 122, 255, 0.38)',
              }}
              title="Отправить"
            >
              {/* Up-arrow send glyph: vertical stem + chevron at top. */}
              <svg width="22" height="22" viewBox="0 0 24 24" fill="none"
                stroke="#fff" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round">
                <line x1="12" y1="20" x2="12" y2="5" />
                <polyline points="5 12 12 5 19 12" />
              </svg>
            </motion.button>
          ) : (
            // Ready / starting / error: keep the column sized so the grid
            // doesn't reflow when the send button mounts.
            <div style={{ width: 64, height: 64 }} aria-hidden />
          )}
        </div>
      </motion.div>
    </motion.div>
  )
}
