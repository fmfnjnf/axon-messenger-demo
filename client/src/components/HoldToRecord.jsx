import { useState, useRef, useCallback, useEffect } from 'react'
import { createPortal } from 'react-dom'
import { motion, AnimatePresence } from 'framer-motion'
import { useTranslation } from 'react-i18next'
import { computeWaveformFromBlob } from '../utils/waveform'

const LONG_PRESS_MS         = 220     // desktop / audio long-press threshold
const MOBILE_LONG_PRESS_MS  = 1000    // mobile camera button — 1s hold to start video
const CANCEL_THRESHOLD      = 90      // px swiped left → cancel verdict
const AUTO_CANCEL           = 150     // px swiped left → auto-stop the audio path
const LOCK_THRESHOLD_Y      = 80      // px swiped up → lock the take (matches spec)
const MAX_DURATION_MS       = 5 * 60 * 1000
const MIN_DURATION_MS       = 400
const AUDIO_MIN_BYTES       = 800

function pickAudioMime() {
  // Put mp4 last — Chromium produces better opus/webm; iOS Safari only
  // supports mp4 variants and will fall through to them.
  const list = ['audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus', 'audio/ogg', 'audio/mp4;codecs=mp4a.40.2', 'audio/mp4']
  return list.find(m => { try { return MediaRecorder.isTypeSupported(m) } catch { return false } }) || ''
}
function pickVideoMime() {
  // iOS Safari's MediaRecorder supports ONLY MP4 (H.264 + AAC), so we
  // prioritise MP4 there. Everywhere else (Android Chrome, desktop
  // Chromium, Firefox) we prioritise WebM/VP8 + Opus — Android Chrome
  // reports `isTypeSupported('video/mp4')` as true but its MP4 emitter
  // routinely produces a fragmented file with a broken/missing moov
  // box when the input is canvas.captureStream + an audio track,
  // which made playback freeze in the first seconds (and again at
  // any encode hiccup like a camera swap). VP8/Opus in WebM is the
  // native, well-tested path on Android Chrome.
  const ua = (typeof navigator !== 'undefined' && navigator.userAgent) || ''
  const isIOS = /iPad|iPhone|iPod/.test(ua) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1) // iPadOS
  const list = isIOS
    ? [
        'video/mp4;codecs=avc1.42E01E,mp4a.40.2',
        'video/mp4;codecs=avc1,mp4a',
        'video/mp4',
        'video/webm;codecs=vp9,opus',
        'video/webm;codecs=vp8,opus',
        'video/webm',
      ]
    : [
        'video/webm;codecs=vp8,opus',
        'video/webm;codecs=vp9,opus',
        'video/webm',
        'video/mp4;codecs=avc1.42E01E,mp4a.40.2',
        'video/mp4;codecs=avc1,mp4a',
        'video/mp4',
      ]
  return list.find(m => { try { return MediaRecorder.isTypeSupported(m) } catch { return false } }) || ''
}

// Chrome 88+ intervention: navigator.vibrate is blocked outside an
// "active" user gesture window, including from setTimeout callbacks
// (e.g. our 1s long-press timer). Calling it anyway logs a noisy
// console warning. We skip when navigator.userActivation reports
// !isActive; older browsers that lack the API attempt the call (the
// surrounding try/catch would swallow any actual throw, which mobile
// Safari has historically not done — it just succeeds silently).
function safeVibrate(ms) {
  if (typeof navigator === 'undefined' || !navigator.vibrate) return
  if (navigator.userActivation && navigator.userActivation.isActive === false) return
  try { navigator.vibrate(ms) } catch { /* unavailable */ }
}

function MicIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.85" strokeLinecap="round" strokeLinejoin="round">
      <path d="M12 1a3 3 0 0 0-3 3v8a3 3 0 0 0 6 0V4a3 3 0 0 0-3-3z" />
      <path d="M19 10v2a7 7 0 0 1-14 0v-2" />
      <line x1="12" y1="19" x2="12" y2="23" />
      <line x1="8"  y1="23" x2="16" y2="23" />
    </svg>
  )
}
function VideoIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="12" cy="12" r="9" />
      <circle cx="12" cy="12" r="3.6" fill="currentColor" stroke="none" />
    </svg>
  )
}
function CameraIcon() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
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
// Lock pill floating above the mobile camera button while the user
// holds. `near` is a 0..1 progress toward the lock threshold; we fade
// from neutral white-on-dark at 0 → accent fill at 1, so the user sees
// the pill "light up" as their finger nears the catch point.
function MobileHoldLockPill({ near }) {
  const lit = near >= 1
  return (
    <div
      className="rounded-full flex items-center justify-center"
      style={{
        width: 40, height: 40,
        background: lit ? 'rgba(91,124,246,0.95)' : 'rgba(15,22,38,0.9)',
        backdropFilter: 'blur(12px)',
        WebkitBackdropFilter: 'blur(12px)',
        border: `1px solid ${lit ? 'rgba(91,124,246,1)' : 'rgba(255,255,255,0.18)'}`,
        boxShadow: lit
          ? '0 8px 22px rgba(91,124,246,0.55), 0 0 0 3px rgba(91,124,246,0.28)'
          : '0 6px 18px rgba(0,0,0,0.45)',
        color: lit ? '#fff' : 'rgba(255,255,255,0.92)',
        transition: 'background 0.18s, border-color 0.18s, box-shadow 0.2s, color 0.18s',
      }}
    >
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none"
        stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round">
        <rect x="4.5" y="11" width="15" height="10" rx="2.4" />
        <path d="M8 11V7a4 4 0 0 1 8 0v4" />
      </svg>
    </div>
  )
}
function TrashIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
      <polyline points="3 6 5 6 21 6" /><path d="M19 6l-1 14a2 2 0 01-2 2H8a2 2 0 01-2-2L5 6" />
      <path d="M10 11v6M14 11v6" /><path d="M9 6V4a1 1 0 011-1h4a1 1 0 011 1v2" />
    </svg>
  )
}
function SendIcon() {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
      <path d="M12 19l9 2-9-18-9 18 9-2zm0 0v-8" />
    </svg>
  )
}

function LockPill({ closed }) {
  return (
    <div
      className="rounded-full flex flex-col items-center justify-center overflow-hidden"
      style={{
        width: 36,
        height: closed ? 36 : 52,
        background: 'rgba(15, 22, 38, 0.78)',
        backdropFilter: 'blur(14px)',
        WebkitBackdropFilter: 'blur(14px)',
        border: `1px solid ${closed ? 'var(--accent)' : 'rgba(255,255,255,0.12)'}`,
        boxShadow: closed
          ? '0 10px 26px rgba(91,124,246,0.45), 0 0 0 3px rgba(91,124,246,0.28)'
          : '0 8px 22px rgba(0,0,0,0.45), inset 0 1px 0 rgba(255,255,255,0.06)',
        transition: 'width 0.28s cubic-bezier(0.34,1.56,0.64,1), height 0.28s cubic-bezier(0.34,1.56,0.64,1), border-color 0.2s, box-shadow 0.24s',
        gap: closed ? 0 : 3,
        padding: '6px 0',
      }}
    >
      <svg
        width="14" height="14" viewBox="0 0 24 24" fill="none"
        stroke={closed ? 'var(--accent)' : 'var(--text-2)'} strokeWidth="2.2"
        strokeLinecap="round" strokeLinejoin="round"
        style={{ transition: 'stroke 0.2s', flexShrink: 0 }}
      >
        <rect x="4.5" y="11" width="15" height="10" rx="2.4" />
        {closed
          ? <path d="M8 11V7a4 4 0 0 1 8 0v4" />
          : <path d="M8 11V7a4 4 0 0 1 7.4-2.1" />}
      </svg>
      {!closed && (
        <svg width="9" height="9" viewBox="0 0 24 24" fill="none" stroke="var(--text-3)" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" style={{ flexShrink: 0 }}>
          <polyline points="18 15 12 9 6 15" />
        </svg>
      )}
    </div>
  )
}

function fmtDuration(ms) {
  const s = Math.floor(ms / 1000)
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`
}

// `onOpenFullscreenVideo` — when provided AND the user is in video mode,
// the hold-to-record gesture is short-circuited: instead of mounting the
// inline preview circle and starting a MediaRecorder here, we hand control
// off to the parent to open a fullscreen recorder (VideoMessageRecorder).
// The audio path is unaffected. Pass `undefined` to keep the legacy inline
// behaviour for video too.
//
// `mobile` — when true the idle button renders Telegram-style: round
// (rounded-full instead of rounded-xl) with a surface-3 background +
// camera icon. Long-press threshold is 1000ms (vs 220ms desktop) so a
// regular tap doesn't accidentally trigger a take. While the user is
// holding (post-handoff), the same button crossfades to an accent-blue
// circle with an ArrowUp icon, and a lock-pill floats above. Short tap
// (< 1000ms) calls `onShowHoldHint` so the parent can render a toast.
//
// Long-press streams pointer deltas into the recorder via
// `recorderControlsRef` for swipe-to-cancel / swipe-up-to-lock /
// release-to-send. Audio recording (mic) is unreachable on the mobile
// camera button — voice notes flow through other entry points if at all.
//
// `recorderControlsRef` — useRef pointing at the imperative API exposed
// by VideoMessageRecorder ({ setSwipe(dx,dy), lock(), release(cancel) }).
// Read inside pointermove / pointerup / pointercancel; null-safe so the
// hook still works on desktop where recorderControlsRef is not provided.
//
// `onShowHoldHint` — fired on a short tap (< MOBILE_LONG_PRESS_MS) on
// mobile. Parent (UnifiedComposer) decides how to render the hint
// (currently a local toast over the composer with 3s debounce).
export default function HoldToRecord({ onVoiceSend, onVideoSend, disabled, onError, onRecordingChange, onOpenFullscreenVideo, mobile = false, recorderControlsRef, onShowHoldHint }) {
  const { t } = useTranslation()
  // Mobile defaults to 'video' so the idle camera icon greets the user;
  // desktop defaults to 'audio' (its long-standing behaviour) so a tap
  // on the existing mic still flips to video as before.
  const [mode,       setMode]       = useState(mobile ? 'video' : 'audio')
  const [recording,  setRecording]  = useState(false)
  const [cancelling, setCancelling] = useState(false)
  const [isLocked,   setIsLocked]   = useState(false)
  const [durationMs, setDurationMs] = useState(0)
  const [swipeX,     setSwipeX]     = useState(0)
  const [swipeY,     setSwipeY]     = useState(0)
  const [level,      setLevel]      = useState(0)
  // Mobile video-hold state — declared up here (BEFORE the
  // visuallyRecording effect that depends on them) to avoid TDZ on
  // first render. videoHolding = pre-lock; videoLocked = post-lock.
  const [videoHolding,    setVideoHolding]    = useState(false)
  const [videoLocked,     setVideoLocked]     = useState(false)
  const [videoDurationMs, setVideoDurationMs] = useState(0)
  const [lockProgress,    setLockProgress]    = useState(0)
  // `visuallyRecording` lags `recording` (or videoHolding/videoLocked)
  // by one animation cycle on exit. Child AnimatePresence blocks
  // (counter, hint, cancel, lock pill…) need ~260ms to finish their
  // fade-outs; if the root snapped straight back to `shrink-0` the
  // moment the take ended, those exits would play inside a 40-px box
  // and look clipped. Keeping the root in its absolute-overlay layout
  // for the exit window lets the whole UI dissolve as a single smooth
  // frame.
  const [visuallyRecording, setVisuallyRecording] = useState(false)
  useEffect(() => {
    if (recording || videoHolding || videoLocked) {
      setVisuallyRecording(true)
      return
    }
    const t = setTimeout(() => setVisuallyRecording(false), 260)
    return () => clearTimeout(t)
  }, [recording, videoHolding, videoLocked])

  // Camera direction state for the video-note flip button. Default 'user'
  // matches the legacy hardcoded `facingMode: 'user'` in startRecording's
  // constraints. Toggled by the flip button overlay on the video preview
  // circle (rendered below). UA-sniffed `isMobileDevice` AND post-permission
  // enumerateDevices() drive whether the button is even shown — single-camera
  // laptops never see it, so we don't draw a control that can only fail.
  const [facingMode, setFacingMode] = useState('user')
  const [hasMultipleCameras, setHasMultipleCameras] = useState(false)
  const [switchingCamera, setSwitchingCamera] = useState(false)
  const isMobileDevice = (typeof navigator !== 'undefined') &&
    /iPhone|iPad|iPod|Android/i.test(navigator.userAgent || '')

  // Pre-permission camera count check. enumerateDevices() works without
  // permission but iOS Safari hides labels until getUserMedia resolves;
  // the *count* is enough to decide visibility, and re-running it
  // post-permission (inside startRecording's success path) catches the
  // older-Android-Chrome case where pre-permission count comes back wrong.
  useEffect(() => {
    if (typeof navigator?.mediaDevices?.enumerateDevices !== 'function') return
    let cancelled = false
    navigator.mediaDevices.enumerateDevices().then(devices => {
      if (cancelled) return
      const cams = devices.filter(d => d.kind === 'videoinput')
      if (cams.length > 1) setHasMultipleCameras(true)
    }).catch(() => {})
    return () => { cancelled = true }
  }, [])

  const pressStartRef     = useRef(0)
  const pressOriginXRef   = useRef(0)
  const pressOriginYRef   = useRef(0)
  const pressTimerRef     = useRef(null)
  const startingRef       = useRef(false)

  // Mobile hold-and-release on the camera button. videoHoldRef = true
  // once startRecording's video handoff path has fired; while true,
  // pointermove pushes swipe deltas into recorderControlsRef and
  // pointerup commits/cancels via release(). Reset to false on lock
  // crossing, on commit, on cancel — anywhere the gesture ends. The
  // matching React state (videoHolding/videoLocked/videoDurationMs/
  // lockProgress) is declared near the top of this function so the
  // visuallyRecording effect can depend on them without hitting TDZ.
  const videoHoldRef      = useRef(false)
  const lastDxRef         = useRef(0)
  const lastDyRef         = useRef(0)
  const videoTimerRef     = useRef(null)
  const videoStartedAtRef = useRef(0)

  const streamRef         = useRef(null)
  const recorderRef       = useRef(null)
  const chunksRef         = useRef([])
  const recordStartRef    = useRef(0)
  const durationTimerRef  = useRef(null)
  const cancelledRef      = useRef(false)
  const videoElRef        = useRef(null)
  // Canvas-relay machinery for camera-flip-while-recording. The user's
  // camera track is rendered into a hidden offscreen canvas at 24 fps
  // (paintRafRef drives the rAF loop); MediaRecorder reads from
  // canvas.captureStream(...) (recordingStreamRef) so the recorded video
  // pipeline never references the camera track directly. When toggleCamera
  // swaps cameras, only the paint source changes — MediaRecorder doesn't
  // see a track end and the take continues seamlessly across the swap.
  const canvasRef         = useRef(null)
  const paintVideoRef     = useRef(null)
  const paintRafRef       = useRef(null)
  const recordingStreamRef = useRef(null)

  const audioCtxRef       = useRef(null)
  const analyserRef       = useRef(null)
  const rafRef            = useRef(null)

  // Latest-state refs so stable handlers can branch without being re-created.
  const recordingRef      = useRef(false)
  const cancellingRef     = useRef(false)
  const isLockedRef       = useRef(false)
  useEffect(() => { recordingRef.current  = recording  }, [recording])
  useEffect(() => { cancellingRef.current = cancelling }, [cancelling])
  useEffect(() => { isLockedRef.current   = isLocked   }, [isLocked])

  const resetTransientState = useCallback(() => {
    setRecording(false)
    setCancelling(false)
    setIsLocked(false)
    setDurationMs(0)
    setSwipeX(0)
    setSwipeY(0)
    setLevel(0)
  }, [])

  const cleanupMedia = useCallback(() => {
    if (rafRef.current) { cancelAnimationFrame(rafRef.current); rafRef.current = null }
    if (durationTimerRef.current) { clearInterval(durationTimerRef.current); durationTimerRef.current = null }
    if (audioCtxRef.current) { try { audioCtxRef.current.close() } catch { /* closed */ } audioCtxRef.current = null }
    analyserRef.current = null
    // Stop the canvas paint loop and tear down its hidden video source
    // BEFORE we stop the underlying camera tracks, so the rAF callback
    // doesn't try to draw from a half-stopped track on its way out.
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
      streamRef.current.getTracks().forEach(tr => tr.stop())
      streamRef.current = null
    }
    if (videoElRef.current) {
      try { videoElRef.current.srcObject = null } catch { /* detach */ }
    }
    recorderRef.current = null
    chunksRef.current = []
  }, [])

  // Unmount cleanup
  useEffect(() => () => {
    clearTimeout(pressTimerRef.current)
    cleanupMedia()
  }, [cleanupMedia])

  // Notify parent whenever recording toggles so it can hide input siblings.
  useEffect(() => {
    onRecordingChange?.(recording)
  }, [recording, onRecordingChange])

  // Attach the media stream to the preview element AFTER React mounts it.
  useEffect(() => {
    if (!recording || mode !== 'video') return
    const el = videoElRef.current
    const stream = streamRef.current
    if (el && stream) {
      el.srcObject = stream
      el.play().catch(() => { /* autoplay policy */ })
    }
  }, [recording, mode])

  const attachAudioMeter = useCallback((stream) => {
    try {
      const AudioCtx = window.AudioContext || window.webkitAudioContext
      if (!AudioCtx) return
      const ctx = new AudioCtx()
      audioCtxRef.current = ctx
      const src = ctx.createMediaStreamSource(stream)
      const analyser = ctx.createAnalyser()
      analyser.fftSize = 256
      analyser.smoothingTimeConstant = 0.75
      src.connect(analyser)
      analyserRef.current = analyser
      const buf = new Uint8Array(analyser.frequencyBinCount)
      const tick = () => {
        if (!analyserRef.current) return
        analyserRef.current.getByteTimeDomainData(buf)
        let sum = 0
        for (let i = 0; i < buf.length; i++) { const d = buf[i] - 128; sum += d * d }
        const rms = Math.sqrt(sum / buf.length) / 128
        setLevel(Math.min(1, rms * 3))
        rafRef.current = requestAnimationFrame(tick)
      }
      rafRef.current = requestAnimationFrame(tick)
    } catch { /* no audio meter */ }
  }, [])

  const stopRecording = useCallback((cancel) => {
    if (durationTimerRef.current) { clearInterval(durationTimerRef.current); durationTimerRef.current = null }
    cancelledRef.current = !!cancel
    const rec = recorderRef.current
    if (rec && rec.state !== 'inactive') {
      try { rec.stop() } catch { /* already stopped */ }
    } else {
      cleanupMedia()
      resetTransientState()
    }
  }, [cleanupMedia, resetTransientState])

  // ── Camera flip ─────────────────────────────────────────────────────────
  // iOS Safari has hard hardware constraints around the front/rear camera
  // pair: it refuses to open the second camera (via getUserMedia OR
  // applyConstraints) while the first camera's track is still alive AND
  // bound to a <video> element's srcObject. The previous "applyConstraints
  // first, fall back to track replacement" approach kept hitting
  // OverconstrainedError on iPhone because we left both holds in place.
  //
  // The fix follows iOS's release-then-acquire ordering strictly:
  //
  //   1. Stop + removeTrack the current video track on the live stream.
  //   2. Detach the preview <video> by clearing srcObject. WebKit only
  //      releases the camera hardware once BOTH the track is stopped AND
  //      no element is referencing the stream.
  //   3. Request the new direction via getUserMedia(audio:false). Try
  //      facingMode:{exact:targetMode} first; some iPhones reject `exact`
  //      even when the camera physically exists, so we fall back to the
  //      non-exact form which is treated as a hint the iOS picker resolves
  //      against the available cameras.
  //   4. Add the new video track back into the same MediaStream so any
  //      readers (preview, MediaRecorder when present) keep their reference.
  //   5. Re-bind srcObject and force play() — iOS pauses the <video> on
  //      srcObject change and requires an explicit play call to start
  //      decoding the new track.
  //
  // The flip button itself is gated to the LOCKED recording state by the
  // render code below, so on iOS this also avoids the "release-on-pointerup
  // terminates the take" path: by the time toggleCamera runs the user is
  // no longer holding the record button.
  const toggleCamera = useCallback(async () => {
    if (switchingCamera) return
    if (mode !== 'video') return
    const stream = streamRef.current
    if (!stream) return

    setSwitchingCamera(true)

    // Pause MediaRecorder for the duration of the swap. Without this,
    // canvas.captureStream keeps emitting the LAST drawn frame at its
    // configured fps for the ~200-500 ms gap between the old track
    // ending and the new track delivering decoded frames. On Android
    // playback that long stretch of identical pixels reads as a hard
    // freeze ("video stuck mid-clip"). Pausing the recorder removes
    // those duplicate frames from the encoded stream entirely; resume
    // happens once the new paintVideo has data ready (loadeddata).
    const rec = recorderRef.current
    const wasRecording = rec && rec.state === 'recording'
    if (wasRecording) {
      try { rec.pause() } catch { /* ignore */ }
    }

    const targetMode = facingMode === 'user' ? 'environment' : 'user'

    // Step 1 — hard-stop and remove the existing video track(s).
    const oldVideoTracks = stream.getVideoTracks()
    oldVideoTracks.forEach(t => {
      try { t.stop() } catch {}
      try { stream.removeTrack(t) } catch {}
    })

    // Step 2 — detach the preview element so WebKit fully releases the
    // camera hardware. Without this, iOS keeps the camera "claimed" by
    // the <video> element even after the track itself has stopped, and
    // the next getUserMedia call below will reject with OverconstrainedError
    // ("camera busy"-shaped, but reported as `exact` failing).
    if (videoElRef.current) {
      try { videoElRef.current.srcObject = null } catch {}
    }

    // Step 3 — request the new direction. Try `exact` first; if iOS rejects
    // it (OverconstrainedError / ConstraintNotSatisfiedError, both observed
    // on iPhone 12 / 13 series even though the camera physically exists),
    // retry without `exact` so the UA picks the closest match.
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
            video: {
              facingMode: targetMode, // hint, not strict
              width:  { ideal: 480, max: 640 },
              height: { ideal: 480, max: 640 },
              frameRate: { ideal: 24, max: 30 },
            },
            audio: false,
          })
        } catch (err2) {
          console.warn('Camera flip failed (non-exact retry):', err2.name || err2)
        }
      } else {
        // NotAllowedError / NotFoundError / NotReadableError / etc.
        console.warn('Camera flip failed:', err.name || err)
      }
    }

    if (!newVideoStream) {
      // Could not open the target direction. Try to recover the original
      // direction so the preview comes back instead of staying frozen
      // black — we already destroyed the old track in step 1. Also re-
      // bind the canvas paint source if we're in an active recording so
      // the recorder keeps getting frames.
      try {
        const recoveryStream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: facingMode },
          audio: false,
        })
        recoveryStream.getVideoTracks().forEach(t => {
          try { stream.addTrack(t) } catch {}
        })
      } catch { /* preview + recording paint stays black; user can cancel */ }
      if (paintVideoRef.current) {
        try {
          paintVideoRef.current.srcObject = new MediaStream(stream.getVideoTracks())
        } catch {}
        paintVideoRef.current.play().catch(() => {})
      }
      if (videoElRef.current) {
        try { videoElRef.current.srcObject = stream } catch {}
        videoElRef.current.play().catch(() => {})
      }
      setSwitchingCamera(false)
      return
    }

    // Step 4 — add the new video track back into the original stream so
    // the audio track instance survives the swap. (MediaRecorder isn't
    // reading from `stream` directly any more — the canvas relay set up
    // in startRecording fed it canvas.captureStream + audio. But we still
    // mutate `stream` in place because the visible preview reads from it.)
    newVideoStream.getVideoTracks().forEach(t => {
      try { stream.addTrack(t) } catch {}
    })

    // Step 5a — re-bind the CANVAS PAINT SOURCE to the new track. The
    // recording stream that MediaRecorder owns never references the camera
    // track directly; it reads canvas.captureStream(...). Updating the
    // hidden paint <video>'s srcObject re-points the rAF render loop at
    // the new camera, frames keep flowing, the recorder doesn't notice.
    // This is what lets the in-progress take continue across the flip.
    if (paintVideoRef.current) {
      try {
        paintVideoRef.current.srcObject = new MediaStream(stream.getVideoTracks())
      } catch {}
      paintVideoRef.current.play().catch(() => {})
    }

    // Step 5b — re-bind srcObject on the visible preview and force play().
    // iOS leaves <video> paused after a srcObject swap; the catch is
    // required because some browsers throw "play() interrupted" when the
    // old play promise is still settling.
    if (videoElRef.current) {
      try { videoElRef.current.srcObject = stream } catch {}
      videoElRef.current.play().catch(() => { /* autoplay-policy or already-playing */ })
    }

    // Step 6 — resume MediaRecorder once the new paintVideo has at least
    // one decoded frame (readyState ≥ HAVE_CURRENT_DATA). Listening for
    // `loadeddata` is the precise trigger; the 800 ms timeout is a
    // safety net so a stuck decode never leaves the recorder paused
    // forever (the user can still finish the take, just with a brief
    // dropped span at the swap).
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
    setSwitchingCamera(false)
  }, [facingMode, mode, switchingCamera])

  const startRecording = useCallback(async () => {
    if (startingRef.current || recordingRef.current || disabled) return
    // Fullscreen-video handoff: when the parent provides
    // `onOpenFullscreenVideo` and the user is in video mode, skip the
    // inline recorder entirely. The parent mounts <VideoMessageRecorder>
    // which owns the camera + recording lifecycle from here on. We don't
    // touch any of HoldToRecord's own refs/state in this path so a later
    // audio recording session starts cleanly.
    if (mode === 'video' && typeof onOpenFullscreenVideo === 'function') {
      startingRef.current = false
      // Mobile hold-and-release path: the recorder mounts and auto-starts;
      // we now stream pointer deltas into it via recorderControlsRef.
      // On desktop the user just long-pressed to open the recorder — they
      // tap inside it to start/stop, no pointer streaming needed.
      if (mobile) {
        videoHoldRef.current = true
        setVideoHolding(true)
        setVideoLocked(false)
        setLockProgress(0)
        lastDxRef.current = 0
        lastDyRef.current = 0
        // Local UI counter (the inline pill on the composer). Recorder
        // owns its own elapsed clock for blob duration; this is a pure
        // visual mirror.
        videoStartedAtRef.current = Date.now()
        setVideoDurationMs(0)
        if (videoTimerRef.current) clearInterval(videoTimerRef.current)
        videoTimerRef.current = setInterval(() => {
          setVideoDurationMs(Date.now() - videoStartedAtRef.current)
        }, 80)
        // Tactile confirmation that the gesture caught — same vibration
        // length the spec calls for at lock-cross. Wrapped in try/catch
        // because some browsers gate vibrate() behind a user-activation
        // ladder we can't always satisfy.
        safeVibrate(50)
      }
      onOpenFullscreenVideo()
      return
    }
    startingRef.current = true
    const capturedMode = mode
    try {
      const constraints = capturedMode === 'audio'
        ? { audio: true }
        // `max` is a hard constraint; `ideal` is a hint iOS Safari silently
        // ignores, which is why we saw 1280×720 camera frames even with an
        // ideal:480 request. Pairing ideal+max keeps Android/Chromium on 480p
        // too while forcing iOS off the native sensor size.
        // facingMode is taken from state (default 'user'); toggleCamera
        // hot-swaps the video track on the live stream without going through
        // here again.
        : { audio: true, video: { facingMode: { ideal: facingMode }, width: { ideal: 480, max: 640 }, height: { ideal: 480, max: 640 }, frameRate: { ideal: 24, max: 30 } } }
      const stream = await navigator.mediaDevices.getUserMedia(constraints)
      streamRef.current = stream

      // Re-check post-permission. iOS Safari only reveals labels (and
      // sometimes the second camera) after getUserMedia resolves — pre-
      // permission `enumerateDevices` can lie about the camera count.
      if (capturedMode === 'video') {
        try {
          const devices = await navigator.mediaDevices.enumerateDevices()
          const cams = devices.filter(d => d.kind === 'videoinput')
          if (cams.length > 1) setHasMultipleCameras(true)
        } catch { /* ignore */ }
      }

      attachAudioMeter(stream)

      const mime = capturedMode === 'audio' ? pickAudioMime() : pickVideoMime()
      // Explicit bitrate is load-bearing on iOS Safari: omit it and
      // MediaRecorder defaults to 4–8+ Mbps for video/mp4 on iPhone,
      // which pushes a 5-second clip past the server's size limit.
      // 600 kbps video + 64 kbps audio keeps the full 60-second MAX_DURATION
      // under ~5 MB even when Safari overshoots the hint by 2–3×.
      const recOpts = mime ? { mimeType: mime } : {}
      if (capturedMode === 'video') {
        recOpts.videoBitsPerSecond = 600_000
        recOpts.audioBitsPerSecond = 64_000
      }

      // ── Canvas relay (video mode only) ────────────────────────────────
      // The MediaRecorder we hand back to the rest of the flow doesn't read
      // the camera stream directly. Instead, frames from the camera are
      // painted into an offscreen <canvas> at 24 fps, and MediaRecorder
      // reads canvas.captureStream(...) merged with the existing audio
      // track. This decouples the recording pipeline from the camera track
      // identity — toggleCamera can stop the old camera and open a new one
      // (the iOS-mandated release-then-acquire dance), and the recorder
      // never sees the camera-track end event that would otherwise fire
      // its onstop and terminate the take. The visible preview <video>
      // (videoElRef) keeps reading the user stream directly for snappy
      // first-frame and one-frame-of-latency feedback.
      let recordingStream = stream
      if (capturedMode === 'video') {
        const canvas = document.createElement('canvas')
        canvas.width  = 480
        canvas.height = 480
        canvasRef.current = canvas

        const paintVideo = document.createElement('video')
        paintVideo.muted       = true
        paintVideo.playsInline = true
        paintVideo.autoplay    = true
        // Bind only the video tracks so the hidden element doesn't try to
        // produce sound (which would conflict with the live audio meter).
        paintVideo.srcObject = new MediaStream(stream.getVideoTracks())
        paintVideoRef.current = paintVideo

        const ctx = canvas.getContext('2d', { alpha: false })

        const paintFrame = () => {
          const v = paintVideoRef.current
          // readyState ≥ 2 (HAVE_CURRENT_DATA) means the next paint call
          // has at least one decoded frame to draw. Skip frames before
          // that to avoid drawing the canvas's grey clear colour.
          if (v && v.readyState >= 2 && v.videoWidth > 0 && v.videoHeight > 0) {
            const vw = v.videoWidth
            const vh = v.videoHeight
            const size = Math.min(vw, vh)
            const sx = (vw - size) / 2
            const sy = (vh - size) / 2
            // No mirror in the canvas paint — the recorded video should
            // be un-mirrored (recipient sees what the sender's camera
            // saw, not a mirror image). Visible preview's CSS transform
            // handles the user-friendly mirror separately.
            ctx.drawImage(v, sx, sy, size, size, 0, 0, canvas.width, canvas.height)
          }
          paintRafRef.current = requestAnimationFrame(paintFrame)
        }
        paintVideo.play().catch(() => { /* autoplay policy on hidden video */ })

        // Wait for paintVideo to actually have a decoded frame BEFORE we
        // start the recorder. Without this gate, recorder.start() fires
        // while the canvas is still its clear-colour (black) — the first
        // ~50-100ms of the recording is solid black, and VideoNotePlayer's
        // poster trick (currentTime = 0.05 → play → pause) lands on a
        // black frame, leaving every sent video note showing a black
        // circle in the chat until tapped.
        await new Promise(resolve => {
          let done = false
          const finish = () => {
            if (done) return
            done = true
            paintVideo.removeEventListener('loadeddata', finish)
            paintVideo.removeEventListener('playing', finish)
            resolve()
          }
          if (paintVideo.readyState >= 2 && paintVideo.videoWidth > 0) {
            finish()
            return
          }
          paintVideo.addEventListener('loadeddata', finish)
          paintVideo.addEventListener('playing', finish)
          // Hard cap so a stalled stream doesn't block startRecording
          // forever. iOS Safari occasionally never fires loadeddata for
          // srcObject-backed video; the 800ms safety lets us proceed
          // (canvas may still be black for a moment, but not forever).
          setTimeout(finish, 800)
        })

        // Force a single synchronous paint so the canvas isn't its clear
        // colour at t=0 of canvas.captureStream(). The rAF loop below
        // continues painting from here on.
        if (paintVideo.videoWidth > 0 && paintVideo.videoHeight > 0) {
          const vw = paintVideo.videoWidth
          const vh = paintVideo.videoHeight
          const size = Math.min(vw, vh)
          const sx = (vw - size) / 2
          const sy = (vh - size) / 2
          ctx.drawImage(paintVideo, sx, sy, size, size, 0, 0, canvas.width, canvas.height)
        }

        paintRafRef.current = requestAnimationFrame(paintFrame)

        // canvas.captureStream is supported on Chrome / Firefox / Safari 14+.
        // 24 fps matches the camera-input frameRate cap so we don't paint
        // duplicate frames while still keeping the recording smooth.
        const canvasStream = canvas.captureStream(24)
        recordingStream = new MediaStream([
          ...canvasStream.getVideoTracks(),
          ...stream.getAudioTracks(),
        ])
        recordingStreamRef.current = recordingStream
      }

      const rec = new MediaRecorder(recordingStream, recOpts)
      recorderRef.current = rec
      chunksRef.current = []
      cancelledRef.current = false

      rec.ondataavailable = (e) => { if (e.data && e.data.size) chunksRef.current.push(e.data) }
      rec.onstop = () => {
        const chunks = chunksRef.current
        const elapsed = Date.now() - recordStartRef.current
        const tooShort = elapsed < MIN_DURATION_MS
        const mimeType = chunks[0]?.type || mime || (capturedMode === 'audio' ? 'audio/webm' : 'video/webm')
        const blob = chunks.length ? new Blob(chunks, { type: mimeType }) : null
        const shouldSend = !cancelledRef.current && !tooShort && blob && (capturedMode === 'video' ? blob.size > 0 : blob.size > AUDIO_MIN_BYTES)
        cleanupMedia()
        resetTransientState()
        if (!shouldSend) return
        if (capturedMode === 'video') {
          onVideoSend?.(blob)
          return
        }
        // Audio: decode the blob into a ≤56-point amplitude envelope so
        // VoicePlayer can draw bars without redecoding on every scroll.
        // Decode is async but small — hand the blob to the consumer with
        // the envelope once it's ready (or null if it couldn't decode).
        const durationSec = Math.max(1, Math.round(elapsed / 1000))
        computeWaveformFromBlob(blob)
          .then(envelope => onVoiceSend?.(blob, durationSec, envelope))
          .catch(() => onVoiceSend?.(blob, durationSec, null))
      }
      // No timeslice — iOS Safari's MediaRecorder with video/mp4 + timeslice
      // produces fragmented chunks that arrive with size 0 or fail to concat
      // into a playable file. Without a timeslice, one complete blob fires at
      // stop() on every platform. Audio meter uses AudioContext, not this.
      rec.start()

      recordStartRef.current = Date.now()
      setRecording(true)
      setDurationMs(0)
      durationTimerRef.current = setInterval(() => {
        const d = Date.now() - recordStartRef.current
        setDurationMs(d)
        if (d >= MAX_DURATION_MS) stopRecording(false)
      }, 80)
    } catch (err) {
      cleanupMedia()
      resetTransientState()
      onError?.(err)
    } finally {
      startingRef.current = false
    }
  }, [mode, disabled, attachAudioMeter, cleanupMedia, resetTransientState, onError, onVoiceSend, onVideoSend, stopRecording, onOpenFullscreenVideo, facingMode])

  const handlePointerDown = (e) => {
    if (disabled) return
    e.preventDefault()
    try { e.currentTarget.setPointerCapture?.(e.pointerId) } catch { /* unsupported */ }
    pressStartRef.current = Date.now()
    pressOriginXRef.current = e.clientX
    pressOriginYRef.current = e.clientY
    clearTimeout(pressTimerRef.current)
    // Mobile camera button: 1s threshold per the spec — keeps a casual
    // tap from accidentally firing the camera. Desktop (and mobile audio
    // path, which never reaches here) keeps the original 220ms.
    const threshold = mobile ? MOBILE_LONG_PRESS_MS : LONG_PRESS_MS
    pressTimerRef.current = setTimeout(() => { startRecording() }, threshold)
  }

  const handlePointerMove = (e) => {
    // Mobile video-hold path: stream swipe deltas into the recorder ref;
    // crossing the up-swipe threshold flips it to lock-mode and releases
    // pointer capture so the user's next taps register on the recorder's
    // own buttons (pause, trash, send, camera-switch).
    if (videoHoldRef.current && recorderControlsRef?.current) {
      const dx = e.clientX - pressOriginXRef.current
      const dy = e.clientY - pressOriginYRef.current
      lastDxRef.current = dx
      lastDyRef.current = dy
      // Mirror the deltas into React state so the inline overlay's
      // slide-hint, send-button translateX, and `cancelling` derivation
      // all track the gesture in real time. Same state the audio path
      // uses — keeps the render conditions unified.
      setSwipeX(dx)
      setSwipeY(dy)
      if (dx < -CANCEL_THRESHOLD) {
        if (!cancellingRef.current) setCancelling(true)
      } else if (cancellingRef.current) {
        setCancelling(false)
      }
      const upDelta = Math.max(0, -dy)
      setLockProgress(Math.min(1, upDelta / LOCK_THRESHOLD_Y))
      if (dy <= -LOCK_THRESHOLD_Y) {
        videoHoldRef.current = false
        setVideoHolding(false)
        setVideoLocked(true)
        setLockProgress(0)
        // Locked-mode UI shouldn't carry over swipe deltas or
        // cancelling flag from the pre-lock gesture.
        setSwipeX(0)
        setSwipeY(0)
        setCancelling(false)
        try { e.currentTarget.releasePointerCapture?.(e.pointerId) } catch { /* unsupported */ }
        recorderControlsRef.current.lock?.()
        safeVibrate(50)
        return
      }
      recorderControlsRef.current.setSwipe?.(dx, dy)
      return
    }

    if (!recordingRef.current || isLockedRef.current) return
    const dx = e.clientX - pressOriginXRef.current
    const dy = e.clientY - pressOriginYRef.current

    // Vertical lock axis takes priority when upward motion dominates.
    if (dy < 0 && Math.abs(dy) >= Math.abs(dx) - 6) {
      if (dy <= -LOCK_THRESHOLD_Y) {
        setIsLocked(true)
        setSwipeY(-LOCK_THRESHOLD_Y)
        setSwipeX(0)
        if (cancellingRef.current) setCancelling(false)
        try { e.currentTarget.releasePointerCapture?.(e.pointerId) } catch { /* ignore */ }
        return
      }
      // Allow a small elastic overshoot past the threshold for feel.
      setSwipeY(Math.max(dy, -LOCK_THRESHOLD_Y - 18))
      setSwipeX(0)
      if (cancellingRef.current) setCancelling(false)
      return
    }

    if (swipeY !== 0) setSwipeY(0)

    // Horizontal cancel
    if (dx >= 0) {
      if (swipeX !== 0) setSwipeX(0)
      if (cancellingRef.current) setCancelling(false)
      return
    }
    setSwipeX(dx)
    if (dx < -AUTO_CANCEL) {
      stopRecording(true)
    } else if (dx < -CANCEL_THRESHOLD) {
      if (!cancellingRef.current) setCancelling(true)
    } else if (cancellingRef.current) {
      setCancelling(false)
    }
  }

  const handlePointerUp = () => {
    clearTimeout(pressTimerRef.current)
    pressTimerRef.current = null

    // Mobile video-hold path: pointerup before lock = release verdict.
    // cancel = swipe past the left threshold (or finger lifted before
    // the recorder even started recording — the recorder's own
    // release() handles that case by treating it as cancel).
    if (videoHoldRef.current && recorderControlsRef?.current) {
      videoHoldRef.current = false
      setVideoHolding(false)
      setLockProgress(0)
      setSwipeX(0)
      setSwipeY(0)
      setCancelling(false)
      const cancel = lastDxRef.current < -CANCEL_THRESHOLD
      recorderControlsRef.current.release?.(cancel)
      lastDxRef.current = 0
      lastDyRef.current = 0
      // Stop the inline counter timer — gesture is over.
      if (videoTimerRef.current) {
        clearInterval(videoTimerRef.current)
        videoTimerRef.current = null
      }
      setVideoDurationMs(0)
      return
    }

    // LOCK: do not stop recording on pointer release.
    if (recordingRef.current && isLockedRef.current) return
    if (recordingRef.current) {
      stopRecording(cancellingRef.current)
      return
    }
    if (startingRef.current) {
      // Pressed past the threshold but stream wasn't ready yet — drop the pending record.
      cancelledRef.current = true
      return
    }
    const elapsed = Date.now() - pressStartRef.current
    const tapThreshold = mobile ? MOBILE_LONG_PRESS_MS : LONG_PRESS_MS
    if (elapsed < tapThreshold) {
      // Telegram-style toggle: short tap flips between mic (audio) and
      // camera (video). Long-press in the new mode records — audio
      // inline, video via the fullscreen handoff (mobile only). Same
      // behaviour on desktop and mobile so the user can always reach
      // either recording mode with a single tap.
      setMode(m => (m === 'audio' ? 'video' : 'audio'))
    }
  }

  const handlePointerCancel = () => {
    clearTimeout(pressTimerRef.current)
    pressTimerRef.current = null

    // Mobile video-hold path: treat pointercancel like pointerup — iOS
    // Safari fires it for system reasons (touch-callout, layout reflow)
    // and we'd rather commit the take than silently drop it. Honour an
    // explicit swipe-left as cancel.
    if (videoHoldRef.current && recorderControlsRef?.current) {
      videoHoldRef.current = false
      setVideoHolding(false)
      setLockProgress(0)
      setSwipeX(0)
      setSwipeY(0)
      setCancelling(false)
      const cancel = lastDxRef.current < -CANCEL_THRESHOLD
      recorderControlsRef.current.release?.(cancel)
      lastDxRef.current = 0
      lastDyRef.current = 0
      if (videoTimerRef.current) {
        clearInterval(videoTimerRef.current)
        videoTimerRef.current = null
      }
      setVideoDurationMs(0)
      return
    }

    if (!recordingRef.current || isLockedRef.current) return
    // iOS Safari fires pointercancel mid-recording for reasons outside the
    // user's intent: touch-callout, system gestures, layout reflow when the
    // recording UI mounts, haptic/3D-touch takeover. Previously we treated
    // every cancel as "user discarded" — that silently dropped iPhone video
    // recordings longer than ~3s (Safari interrupts the pointer around then,
    // shorter holds complete on pointerup first). Honour an explicit swipe-
    // to-cancel or a too-short clip; otherwise preserve what was recorded.
    const elapsed = Date.now() - recordStartRef.current
    const shouldCancel = cancellingRef.current || elapsed < MIN_DURATION_MS
    stopRecording(shouldCancel)
  }

  const handleLockedSend   = () => stopRecording(false)
  const handleLockedCancel = () => stopRecording(true)

  // Video-locked counterparts. The recorder owns the MediaRecorder
  // lifecycle, so commit/discard goes through its imperative ref.
  // We also tear down the local video-state (timer + flags) so the
  // composer row exits its overlay on the same tick.
  const teardownVideoLocal = () => {
    setVideoLocked(false)
    if (videoTimerRef.current) {
      clearInterval(videoTimerRef.current)
      videoTimerRef.current = null
    }
    setVideoDurationMs(0)
    setLockProgress(0)
  }
  const handleVideoLockedSend = () => {
    recorderControlsRef?.current?.release?.(false)
    teardownVideoLocal()
  }
  const handleVideoLockedCancel = () => {
    recorderControlsRef?.current?.release?.(true)
    teardownVideoLocal()
  }

  // Visual feedback during active (unlocked) recording
  const pulseScale  = (recording && !isLocked) ? 1 + level * 0.35 : 1
  const ringOpacity = (recording && !isLocked) ? 0.22 + level * 0.35 : 0

  const bottomInset = '12px'

  return (
    <motion.div
      // When idle: sit inline as the row's trailing record-button.
      // When recording (and for the 260 ms exit tail): detach into a
      // full-row absolute overlay so the composer's paperclip + text
      // input stay put underneath without being pushed. The whole
      // overlay (backdrop + recording UI) fades out as ONE unit via
      // the framer-motion `animate` opacity below — no cross-fade of
      // backdrop vs. children, no stacking-context swaps that could
      // paint over the cancel button. The paperclip/input already
      // live underneath, so as the overlay opacity reaches 0 the
      // default composer naturally reveals.
      className={
        visuallyRecording
          ? 'absolute inset-0 flex items-center justify-between px-4'
          : 'relative flex items-center shrink-0'
      }
      style={{
        touchAction: 'none',
        WebkitTouchCallout: 'none',
        WebkitUserSelect: 'none',
        userSelect: 'none',
        paddingBottom: visuallyRecording ? bottomInset : undefined,
        minHeight: visuallyRecording ? 40 : undefined,
        // Solid backdrop only while we're actually the overlay.
        // surface-2 matches the form's own background so there's no
        // visible seam between this overlay and the rest of the
        // composer chrome (paddingBottom + safe-area chin). With a
        // mismatched colour the user saw a dark strip below the
        // counter / cancel / send buttons that read like a "dark
        // rectangle left over from the input".
        background: visuallyRecording ? 'var(--surface-2)' : undefined,
        ...(visuallyRecording ? { zIndex: 1 } : {}),
      }}
      // Single opacity fade on the overlay root. Visible when ANY take
      // is active (audio recording OR video-hold OR video-locked) or
      // when we're not overlaid at all. The 0-opacity state is only
      // the exit window (visuallyRecording lingers ~260ms after the
      // actual flags drop so child AnimatePresence blocks can finish).
      // Transition duration is conditional: 180 ms during the exit
      // window, 0 otherwise — that way the entry into recording is
      // instant (no awkward fade-IN over the freshly-pressed button),
      // and the collapse back to the idle button at t=260 is also
      // instant so the record button doesn't awkwardly re-fade in.
      animate={{
        opacity: (recording || videoHolding || videoLocked) || !visuallyRecording ? 1 : 0,
      }}
      transition={{
        duration: visuallyRecording && !(recording || videoHolding || videoLocked) ? 0.18 : 0,
        ease: 'easeOut',
      }}
    >
      {/* ── Counter — absolute left-4, vertically centered above safe-area ─ */}
      <AnimatePresence>
        {(recording || videoHolding || videoLocked) && (
          <motion.div
            key="rec-counter"
            initial={{ opacity: 0, x: -8 }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0, x: -8 }}
            transition={{ duration: 0.2 }}
            className="absolute left-4 flex items-center gap-2 h-10 px-3 rounded-xl shrink-0 pointer-events-none"
            style={{
              top: 0,
              bottom: bottomInset,
              margin: 'auto 0',
              background: 'var(--surface-2)',
              border: '1px solid var(--border-md)',
            }}
          >
            <motion.span
              aria-hidden
              animate={{ opacity: [1, 0.3, 1] }}
              transition={{ repeat: Infinity, duration: 1.1 }}
              style={{
                width: 9, height: 9, borderRadius: '50%',
                background: 'var(--danger)',
                // Audio meters the input level on the dot's glow; video
                // has no audio meter to read here, so we use a steady
                // glow.
                boxShadow: recording
                  ? `0 0 ${6 + level * 18}px var(--danger)`
                  : '0 0 8px var(--danger)',
                flexShrink: 0,
              }}
            />
            <span style={{
              fontSize: 13, color: 'var(--text-1)',
              fontFamily: 'var(--font-ui)', fontVariantNumeric: 'tabular-nums',
              fontWeight: 600, letterSpacing: '0.02em', minWidth: 44,
            }}>
              {fmtDuration(recording ? durationMs : videoDurationMs)}
            </span>
          </motion.div>
        )}
      </AnimatePresence>

      {/* ── Slide-to-cancel hint — mx-auto, centered (unlocked state) ──────
          `mode="popLayout"` is load-bearing: when the user swipes up to
          lock, the hint's exit animation runs for ~200ms while the
          Cancel button's enter animation ALSO runs. Both wear
          `mx-auto` in the same flex row — without popLayout, flexbox
          treats them as two auto-margin siblings and splits the
          available space between them, landing the Cancel at the
          right-of-center. popLayout detaches the exiting hint from
          flex flow (applies `position: absolute`) so the Cancel is
          immediately the only flex item and mx-auto centers it on the
          very first frame of its enter animation. */}
      <AnimatePresence mode="popLayout">
        {((recording && !isLocked) || videoHolding) && (
          <motion.span
            key="slide-hint"
            initial={{ opacity: 0 }}
            animate={{
              x: Math.max(swipeX * 0.5, -60),
              opacity: cancelling
                ? 0
                : (swipeY < 0
                    ? Math.max(0, 1 + swipeY / 24)
                    : 0.6 + (recording ? level * 0.3 : 0.2)),
            }}
            exit={{ opacity: 0 }}
            transition={{ type: 'spring', stiffness: 500, damping: 32 }}
            className="mx-auto flex items-center gap-1 pointer-events-none"
            style={{ fontSize: 13, color: 'var(--text-3)', letterSpacing: '0.01em' }}
          >
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <polyline points="15 18 9 12 15 6" />
            </svg>
            {t('chat.slideToCancel')}
          </motion.span>
        )}
      </AnimatePresence>

      {/* ── Cancel — mx-auto, centers between the left counter and right btn ─
          Old entrance used `type: spring, stiffness: 420, damping: 24`
          (damping ratio ≈ 0.59 — visibly underdamped) with
          `scale: 0.85 → 1`. The simultaneous bounce-scale + `mx-auto`
          flex-centering produced a horizontally-jittery pop-in that
          read as a glitch. Swap to a deceleration-only tween: subtle
          upward slide (8px) + opacity fade, no scale. `ease-out-expo`
          cubic-bezier lands the button firmly without overshoot.
          `mode="popLayout"` mirrors the hint's AnimatePresence — if
          Cancel ever exits while another flex sibling enters (e.g.
          the future un-lock path returning to the slide-hint),
          Cancel detaches from flex flow during exit instead of
          fighting the newcomer for mx-auto space. */}
      <AnimatePresence mode="popLayout">
        {recording && isLocked && (
          <motion.button
            key="cancel-btn"
            type="button"
            onClick={handleLockedCancel}
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 4 }}
            transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
            whileTap={{ scale: 0.96 }}
            className="mx-auto h-10 px-5 rounded-xl text-sm font-semibold transition-colors"
            style={{
              background: 'rgba(248,113,113,0.14)',
              color: 'var(--danger)',
              border: '1px solid rgba(248,113,113,0.28)',
              fontFamily: 'var(--font-ui)',
              letterSpacing: '0.02em',
              whiteSpace: 'nowrap',
              boxShadow: '0 4px 14px rgba(248,113,113,0.18)',
            }}
            onMouseEnter={e => { e.currentTarget.style.background = 'rgba(248,113,113,0.22)' }}
            onMouseLeave={e => { e.currentTarget.style.background = 'rgba(248,113,113,0.14)' }}
          >
            {t('chat.cancelRecording')}
          </motion.button>
        )}
      </AnimatePresence>

      {/* Video locked Cancel — blue text per the spec, distinct from
          the audio path's red trash-style. Calls release(true) on
          the recorder ref. */}
      <AnimatePresence mode="popLayout">
        {videoLocked && (
          <motion.button
            key="video-cancel-btn"
            type="button"
            onClick={handleVideoLockedCancel}
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 4 }}
            transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
            whileTap={{ opacity: 0.5 }}
            className="mx-auto font-medium"
            style={{
              background: 'transparent',
              border: 'none',
              color: '#3b82f6',
              fontSize: 16,
              padding: '6px 14px',
              fontFamily: 'var(--font-ui)',
              whiteSpace: 'nowrap',
              cursor: 'pointer',
            }}
          >
            Отмена
          </motion.button>
        )}
      </AnimatePresence>

      {/* ── Right cluster — absolute right-4 while any take is active
          (audio or video), inline at idle. */}
      <div
        className={(recording || videoHolding || videoLocked) ? 'absolute right-4 flex items-center' : 'flex items-center'}
        style={(recording || videoHolding || videoLocked) ? { top: 0, bottom: bottomInset, margin: 'auto 0' } : undefined}
      >
        {/* Mobile video-hold lock pill is rendered inside
            VideoMessageRecorder (not here) — the recorder owns z-50
            fullscreen and would visually obscure any lock-pill placed
            above this composer button. The recorder reads swipeY from
            HoldToRecord via the imperative ref and draws its own pill
            at the right viewport position. */}

        {/* Lock pill — above the button (audio path) */}
        <AnimatePresence>
          {recording && (
            <div
              className="absolute pointer-events-none"
              style={{
                bottom: 'calc(100% + 10px)',
                left: '50%',
                marginLeft: -18,
                zIndex: 50,
              }}
            >
              <motion.div
                key="lock-pill"
                initial={{ opacity: 0, y: 14, scale: 0.4 }}
                animate={{
                  opacity: isLocked
                    ? 1
                    : Math.min(1, Math.max(0.45, Math.abs(swipeY) / 28 + 0.45)),
                  y: isLocked ? -8 : swipeY * 0.92,
                  scale: isLocked ? 1 : 0.88 + Math.min(Math.abs(swipeY), LOCK_THRESHOLD_Y) / 280,
                }}
                exit={{ opacity: 0, y: 14, scale: 0.3 }}
                transition={{ type: 'spring', stiffness: 340, damping: 22 }}
              >
                <LockPill closed={isLocked} />
              </motion.div>
            </div>
          )}
        </AnimatePresence>

        {/* Lock pill — above the button (mobile video-hold path).
            Portaled to <body> at z-100 so it floats ABOVE the
            VideoMessageRecorder overlay (z-50). Without the portal,
            the pill would render inside this composer's stacking
            context and the recorder's blurred backdrop would obscure
            it. Position is fixed in viewport coords: right edge ~18px
            in from the right (matches the composer camera button's
            centre), bottom anchored above the composer chrome. */}
        {videoHolding && typeof document !== 'undefined' && createPortal(
          <AnimatePresence>
            <motion.div
              key="video-lock-pill"
              className="fixed pointer-events-none"
              style={{
                right: 18,
                bottom: 'calc(env(safe-area-inset-bottom, 16px) + 88px)',
                zIndex: 100,
              }}
              initial={{ opacity: 0, y: 14, scale: 0.4 }}
              animate={{
                opacity: Math.min(1, Math.max(0.55, lockProgress + 0.55)),
                y: -lockProgress * 64,
                scale: 0.88 + 0.12 * lockProgress,
              }}
              exit={{ opacity: 0, y: 14, scale: 0.3 }}
              transition={{ type: 'spring', stiffness: 340, damping: 22 }}
            >
              <LockPill closed={lockProgress >= 1} />
            </motion.div>
          </AnimatePresence>,
          document.body,
        )}

        {/* Video preview — above the button */}
        <AnimatePresence>
          {recording && mode === 'video' && (
            <motion.div
              key="video-preview"
              initial={{ opacity: 0, scale: 0.5, y: 16 }}
              animate={{ opacity: cancelling ? 0.4 : 1, scale: cancelling ? 0.85 : 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.4, y: 16 }}
              transition={{ type: 'spring', stiffness: 320, damping: 28 }}
              className="absolute aspect-square rounded-full overflow-hidden"
              style={{
                bottom: 'calc(100% + 62px)',
                right: -4,
                width: 200,
                boxShadow: cancelling
                  ? '0 0 0 3px var(--danger), 0 16px 48px rgba(0,0,0,0.55)'
                  : '0 0 0 3px var(--accent), 0 16px 48px rgba(0,0,0,0.55)',
                background: 'var(--surface-2)',
                zIndex: 40,
              }}
            >
              <video
                ref={videoElRef}
                autoPlay muted playsInline
                style={{
                  width: '100%', height: '100%', objectFit: 'cover',
                  // Mirror only the FRONT camera — recipients see the
                  // un-mirrored frames (CSS transform is paint-only;
                  // MediaRecorder reads raw track data).
                  transform: facingMode === 'user' ? 'scaleX(-1)' : 'scaleX(1)',
                }}
              />
              <motion.span
                animate={{ opacity: [1, 0.35, 1] }}
                transition={{ repeat: Infinity, duration: 1.2 }}
                style={{
                  position: 'absolute', top: 14, left: 14,
                  width: 10, height: 10, borderRadius: '50%',
                  background: 'var(--danger)',
                  boxShadow: '0 0 10px var(--danger)',
                }}
              />
              {/* Camera-flip overlay — top-right of the preview circle.
                 Gated to the LOCKED state: while the user is still holding
                 the record button, the parent has setPointerCapture'd the
                 pointer onto the record button (handlePointerDown line ~453),
                 which routes pointer events away from this flip button.
                 On Android the click never fires; on iOS the click fires
                 BUT the parent's pointerup also fires on release and
                 stopRecording terminates the take. Once the user slides up
                 to lock (handlePointerMove line ~473 calls
                 releasePointerCapture), the pointer is free and tapping the
                 flip button works cleanly without affecting the recording. */}
              {isLocked && (isMobileDevice || hasMultipleCameras) && (
                <motion.button
                  type="button"
                  onClick={toggleCamera}
                  whileTap={!switchingCamera ? { scale: 0.92, opacity: 0.7 } : undefined}
                  className="absolute flex items-center justify-center rounded-full"
                  style={{
                    top: 10, right: 10,
                    width: 36, height: 36,
                    background: 'rgba(0,0,0,0.55)',
                    backdropFilter: 'blur(8px)',
                    border: '1px solid rgba(255,255,255,0.22)',
                    color: '#fff',
                    cursor: switchingCamera ? 'wait' : 'pointer',
                    opacity: switchingCamera ? 0.55 : 1,
                    transition: 'opacity 0.15s',
                    zIndex: 2,
                  }}
                  disabled={switchingCamera}
                  aria-label="Переключить камеру"
                  title={facingMode === 'user' ? 'На тыловую камеру' : 'На фронтальную камеру'}
                >
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="none"
                    stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M11 19H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h2l1.5-2h2" />
                    <path d="M13 5h2L16.5 7H19a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2h-6" />
                    <circle cx="12" cy="12" r="3" />
                    <polyline points="9 22 6 19 9 16" />
                    <polyline points="15 2 18 5 15 8" />
                  </svg>
                </motion.button>
              )}
              <AnimatePresence>
                {cancelling && (
                  <motion.div
                    initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
                    className="absolute inset-0 flex items-center justify-center"
                    style={{ background: 'rgba(248,113,113,0.35)', backdropFilter: 'blur(4px)' }}
                  >
                    <div style={{ color: '#fff', fontSize: 12, fontWeight: 700, letterSpacing: '0.1em', textTransform: 'uppercase' }}>
                      {t('chat.releaseToCancel')}
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
            </motion.div>
          )}
        </AnimatePresence>

      {/* ── Main button — record (hold) OR send (locked tap) ─────────────── */}
      <AnimatePresence mode="wait" initial={false}>
        {videoLocked ? (
          <motion.button
            key="video-locked-send"
            type="button"
            onClick={handleVideoLockedSend}
            aria-label={t('chat.sendRecording')}
            title={t('chat.sendRecording')}
            initial={{ scale: 0.5, opacity: 0, rotate: -90 }}
            animate={{ scale: 1,   opacity: 1, rotate: 0 }}
            exit={{   scale: 0.5, opacity: 0, rotate: 90 }}
            transition={{ type: 'spring', stiffness: 420, damping: 26 }}
            whileTap={{ scale: 0.94 }}
            className="w-10 h-10 rounded-full flex items-center justify-center text-white shrink-0"
            style={{
              background: 'var(--accent)',
              boxShadow: '0 6px 20px var(--accent-glow), inset 0 1px 0 rgba(255,255,255,0.18)',
            }}
          >
            <ArrowUpIcon />
          </motion.button>
        ) : recording && isLocked ? (
          <motion.button
            key="locked-send"
            type="button"
            onClick={handleLockedSend}
            aria-label={t('chat.sendRecording')}
            title={t('chat.sendRecording')}
            initial={{ scale: 0.5, opacity: 0, rotate: -90 }}
            animate={{ scale: 1,   opacity: 1, rotate: 0 }}
            exit={{   scale: 0.5, opacity: 0, rotate: 90 }}
            transition={{ type: 'spring', stiffness: 420, damping: 26 }}
            whileTap={{ scale: 0.94 }}
            className={
              mobile
                ? "w-10 h-10 rounded-full flex items-center justify-center text-white shrink-0"
                : "w-10 h-10 rounded-xl flex items-center justify-center text-white shrink-0"
            }
            style={{
              background: 'var(--accent)',
              boxShadow: '0 6px 20px var(--accent-glow), inset 0 1px 0 rgba(255,255,255,0.18)',
            }}
          >
            <SendIcon />
          </motion.button>
        ) : (
          <motion.button
            key="record-btn"
            type="button"
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerCancel={handlePointerCancel}
            onContextMenu={e => e.preventDefault()}
            disabled={disabled}
            aria-label={mode === 'audio' ? t('chat.recordVoice') : t('chat.recordVideo')}
            title={recording ? '' : (mode === 'audio' ? t('chat.recordVoice') : t('chat.recordVideo'))}
            className={
              mobile
                ? "w-10 h-10 rounded-full flex items-center justify-center shrink-0 relative disabled:opacity-30"
                : "w-10 h-10 rounded-xl flex items-center justify-center shrink-0 relative disabled:opacity-30"
            }
            style={{
              // Mobile + video-hold: accent fill with white ArrowUp icon
              // (signals "release to send"). Otherwise the existing
              // recording / idle / cancel logic stands.
              color: videoHolding
                ? '#fff'
                : recording
                  ? (cancelling ? 'var(--danger)' : '#fff')
                  : (mobile ? 'var(--text-2)' : 'var(--text-3)'),
              background: videoHolding
                ? 'var(--accent)'
                : recording
                  ? (cancelling ? 'rgba(248,113,113,0.18)' : 'var(--accent)')
                  : (mobile ? 'var(--surface-3)' : 'transparent'),
              transition: 'background 0.2s, color 0.2s',
              WebkitUserSelect: 'none',
              userSelect: 'none',
              WebkitTouchCallout: 'none',
              touchAction: 'none',
            }}
            animate={{
              // Video-hold: scale gently (1.0 → 1.08) as lockProgress
              // climbs so the button "swells" toward the lock pill;
              // gets dragged horizontally with swipeX (cancel
              // direction). Vertical drag is intentionally clamped to
              // ~12px on the video path: the button lives inside the
              // composer form, but the area above the form belongs to
              // the recorder's blurred backdrop — translating further
              // up would push the button past the form's edge into a
              // region where ancestor stacking contexts pin it behind
              // the blur. The lock-pill (portaled to body at z-100)
              // is the element that visibly "rises to the finger";
              // the button just nudges to suggest the gesture. Audio
              // path keeps its full ‑48 movement because its lock-pill
              // sits inside the same composer stacking context.
              scale: videoHolding ? 1 + 0.08 * lockProgress : pulseScale,
              x: (recording || videoHolding) ? Math.max(swipeX * 0.7, -AUTO_CANCEL * 0.7) : 0,
              y: videoHolding
                ? Math.max(swipeY * 0.18, -12)
                : recording
                  ? Math.max(swipeY * 0.5, -LOCK_THRESHOLD_Y * 0.6)
                  : 0,
            }}
            transition={{ duration: 0.08 }}
          >
            <motion.span
              aria-hidden
              className={
                mobile
                  ? "absolute inset-0 rounded-full pointer-events-none"
                  : "absolute inset-0 rounded-xl pointer-events-none"
              }
              animate={{
                scale: 1 + (recording ? 0.3 + level * 0.6 : 0),
                opacity: ringOpacity,
              }}
              transition={{ type: 'spring', stiffness: 320, damping: 22 }}
              style={{ background: cancelling ? 'var(--danger)' : 'var(--accent)' }}
            />

            <AnimatePresence mode="wait" initial={false}>
              {recording && cancelling ? (
                <motion.span
                  key="trash"
                  initial={{ rotate: -90, opacity: 0, scale: 0.5 }}
                  animate={{ rotate: 0,   opacity: 1, scale: 1 }}
                  exit={{   rotate:  90, opacity: 0, scale: 0.5 }}
                  transition={{ duration: 0.2, ease: 'easeOut' }}
                  style={{ display: 'flex' }}
                >
                  <TrashIcon />
                </motion.span>
              ) : (
                <motion.span
                  key={videoHolding ? 'mobile-arrow-up' : mode}
                  initial={{ rotate: -110, opacity: 0, scale: 0.5 }}
                  animate={{ rotate: 0,    opacity: 1, scale: 1 }}
                  exit={{   rotate:  110, opacity: 0, scale: 0.5 }}
                  transition={{ duration: 0.2, ease: [0.34, 1.56, 0.64, 1] }}
                  style={{ display: 'flex' }}
                >
                  {/* Three icon states:
                      • videoHolding (mobile only): ArrowUp — accent
                        bg, "release to send" affordance.
                      • mobile idle:                  Camera.
                      • desktop:                      Mic / Video by mode. */}
                  {videoHolding
                    ? <ArrowUpIcon />
                    : mobile
                      ? (mode === 'audio' ? <MicIcon /> : <CameraIcon />)
                      : (mode === 'audio' ? <MicIcon /> : <VideoIcon />)}
                </motion.span>
              )}
            </AnimatePresence>
          </motion.button>
        )}
      </AnimatePresence>
      </div>
    </motion.div>
  )
}
