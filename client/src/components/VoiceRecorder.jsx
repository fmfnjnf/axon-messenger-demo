import { useEffect, useRef, useState } from 'react'
import { motion, useMotionValue, useTransform } from 'framer-motion'
import { Trash2, Send } from 'lucide-react'

// ── Constants ──────────────────────────────────────────────────────────────────

const MAX_DURATION_S  = 1800
const BARS            = 26
const VOICE_FREQ_FRAC = 0.6
const VIZ_INTERVAL_MS = 55   // ≈ 18 fps — smooth enough, cheap enough

function fmtTime(totalSecs) {
  const s = Math.floor(totalSecs)
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

function bestMime() {
  const candidates = [
    'audio/webm;codecs=opus', 'audio/webm',
    'audio/ogg;codecs=opus',  'audio/ogg', 'audio/mp4',
  ]
  return candidates.find(m => {
    try { return MediaRecorder.isTypeSupported(m) } catch { return false }
  }) ?? ''
}

// ── Visualizer (module-level — no React, no closures over state) ───────────────
//
// Starts an AnalyserNode interval that pushes bar-height arrays into setBarHeights.
// All AudioContext resources are stored in refs so the effect cleanup can close them.

function startVisualizer(stream, refs) {
  const { audioCtxRef, analyserRef, freqBufRef, vizIntervalRef, setBarHeights } = refs
  try {
    const audioCtx = new AudioContext()
    const source   = audioCtx.createMediaStreamSource(stream)
    const analyser = audioCtx.createAnalyser()
    analyser.fftSize              = 64
    analyser.smoothingTimeConstant = 0.82
    source.connect(analyser)

    audioCtxRef.current = audioCtx
    analyserRef.current = analyser
    freqBufRef.current  = new Uint8Array(analyser.frequencyBinCount)

    vizIntervalRef.current = setInterval(() => {
      const an  = analyserRef.current
      const buf = freqBufRef.current
      if (!an || !buf) return
      an.getByteFrequencyData(buf)
      setBarHeights(
        Array.from({ length: BARS }, (_, i) => {
          const idx  = Math.floor((i / BARS) * buf.length * VOICE_FREQ_FRAC)
          const norm = buf[idx] / 255
          return Math.max(2, norm * 28)
        })
      )
    }, VIZ_INTERVAL_MS)
  } catch (_) {
    // AudioContext unavailable — bars stay at minimum height, recording continues
  }
}

// ── Component ──────────────────────────────────────────────────────────────────

/**
 * VoiceRecorder — starts recording immediately on mount.
 *
 * React state: 3 variables.
 *   status      — 'requesting' | 'recording' | 'stopping' | 'denied'
 *   hasData     — gates the send button; set true on first chunk
 *   barHeights  — array of 26 heights (px) fed by the visualizer interval
 *
 * Everything time-critical is outside React:
 *   - Timer mutates timerSpanRef directly (zero re-renders)
 *   - Visualizer pushes barHeights via setInterval at ≈18 fps
 *   - StrictMode double-mount handled via closure-local effectCancelled flag
 */
export default function VoiceRecorder({ onSend, onCancel, disabled }) {
  const [status,     setStatus]     = useState('requesting')
  const [hasData,    setHasData]    = useState(false)
  const [barHeights, setBarHeights] = useState(Array(BARS).fill(3))

  // Recording
  const mrRef          = useRef(null)
  const streamRef      = useRef(null)
  const chunksRef      = useRef([])
  const mimeRef        = useRef('')
  const durationRef    = useRef(0)
  const cancelledRef   = useRef(false)
  const hasDataRef     = useRef(false)
  const timerRef       = useRef(null)
  const vizIntervalRef = useRef(null)

  // Audio analysis
  const audioCtxRef  = useRef(null)
  const analyserRef  = useRef(null)
  const freqBufRef   = useRef(null)

  // Timer display (DOM-direct — avoids 1 re-render/sec just for the clock)
  const timerSpanRef = useRef(null)

  // Drag for slide-to-cancel
  const dragX        = useMotionValue(0)
  const waveOpacity  = useTransform(dragX, [-115, 0], [0.08, 1])
  const slideOpacity = useTransform(dragX, [-115, -20, 0], [1, 0.72, 0.38])

  // ── Effect ───────────────────────────────────────────────────────────────────

  useEffect(() => {
    // Closure-local so StrictMode's first (discarded) invocation self-aborts
    // before getUserMedia resolves, without racing the second invocation.
    let effectCancelled = false

    navigator.mediaDevices
      .getUserMedia({
        audio: {
          channelCount:     1,
          sampleRate:       48000,
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl:  true,
        },
      })
      .then((stream) => {
        if (effectCancelled) { stream.getTracks().forEach(t => t.stop()); return }

        durationRef.current  = 0
        cancelledRef.current = false
        hasDataRef.current   = false
        streamRef.current    = stream
        chunksRef.current    = []

        const mime = bestMime()
        mimeRef.current = mime

        const mr = new MediaRecorder(stream, {
          ...(mime && { mimeType: mime }),
          audioBitsPerSecond: 24_000,
        })
        mrRef.current = mr

        mr.ondataavailable = (e) => {
          if (e.data.size > 0) {
            chunksRef.current.push(e.data)
            if (!hasDataRef.current) {
              hasDataRef.current = true
              setHasData(true)          // one setState, ever, for this session
            }
          }
        }

        mr.onstop = () => {
          streamRef.current?.getTracks().forEach(t => t.stop())
          streamRef.current = null
          audioCtxRef.current?.close()
          audioCtxRef.current = null
          analyserRef.current = null
          clearInterval(vizIntervalRef.current)
          vizIntervalRef.current = null

          if (effectCancelled || cancelledRef.current) return

          const blob = new Blob(chunksRef.current, { type: mimeRef.current || 'audio/webm' })
          onSend(blob, durationRef.current)
        }

        // Start MediaRecorder before AudioContext — keeps first-chunk latency minimal
        mr.start(100)
        setStatus('recording')

        const vizRefs = { audioCtxRef, analyserRef, freqBufRef, vizIntervalRef, setBarHeights }
        startVisualizer(stream, vizRefs)

        // Date.now delta timer — stays accurate even when the tab is backgrounded
        const startTime   = Date.now()
        let lastDisplayed = -1

        timerRef.current = setInterval(() => {
          if (effectCancelled) return

          const elapsed = Math.floor((Date.now() - startTime) / 1000)
          durationRef.current = elapsed

          if (elapsed !== lastDisplayed) {
            lastDisplayed = elapsed
            if (timerSpanRef.current) {
              timerSpanRef.current.textContent = fmtTime(elapsed)
              timerSpanRef.current.style.color =
                elapsed >= MAX_DURATION_S - 30 ? '#ef4444' : ''
            }
          }

          if (elapsed >= MAX_DURATION_S) {
            clearInterval(timerRef.current)
            timerRef.current = null
            if (mrRef.current?.state !== 'inactive') mrRef.current?.stop()
          }
        }, 500)
      })
      .catch(() => { if (!effectCancelled) setStatus('denied') })

    return () => {
      effectCancelled = true
      clearInterval(timerRef.current)
      timerRef.current = null
      clearInterval(vizIntervalRef.current)
      vizIntervalRef.current = null
      if (mrRef.current?.state !== 'inactive') {
        try { mrRef.current?.stop() } catch (_) {}
      }
      mrRef.current = null
      streamRef.current?.getTracks().forEach(t => t.stop())
      streamRef.current = null
      audioCtxRef.current?.close()
      audioCtxRef.current = null
      analyserRef.current = null
    }
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  // ── Handlers ─────────────────────────────────────────────────────────────────

  const handleStop = () => {
    setStatus('stopping')
    clearInterval(timerRef.current)
    timerRef.current = null
    clearInterval(vizIntervalRef.current)
    vizIntervalRef.current = null
    if (mrRef.current?.state !== 'inactive') mrRef.current?.stop()
    // mr.onstop fires async → calls onSend
  }

  const handleCancel = () => {
    cancelledRef.current = true
    clearInterval(timerRef.current)
    timerRef.current = null
    clearInterval(vizIntervalRef.current)
    vizIntervalRef.current = null
    if (mrRef.current?.state !== 'inactive') {
      try { mrRef.current?.stop() } catch (_) {}
    }
    mrRef.current = null
    streamRef.current?.getTracks().forEach(t => t.stop())
    streamRef.current = null
    audioCtxRef.current?.close()
    audioCtxRef.current = null
    analyserRef.current = null
    onCancel?.()
  }

  const handleDragEnd = (_, info) => {
    if (info.offset.x < -85) {
      handleCancel()
    } else {
      dragX.set(0)
    }
  }

  // ── Render ────────────────────────────────────────────────────────────────────

  if (status === 'denied') {
    return (
      <motion.div
        initial={{ opacity: 0, y: 4 }}
        animate={{ opacity: 1, y: 0 }}
        exit={{ opacity: 0, y: 4 }}
        transition={{ duration: 0.18 }}
        className="flex items-center gap-2.5 flex-1 px-3 py-2.5 rounded-xl"
        style={{ background: 'var(--surface-2)', border: '1px solid var(--border-md)', color: 'var(--text-3)' }}
      >
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="var(--danger)" strokeWidth="2" className="shrink-0">
          <circle cx="12" cy="12" r="10" />
          <path strokeLinecap="round" strokeLinejoin="round" d="M15 9l-6 6M9 9l6 6" />
        </svg>
        <span style={{ fontSize: 12 }}>Microphone access denied</span>
        <button
          type="button" onClick={handleCancel}
          className="ml-auto text-xs px-2 py-1 rounded-lg transition-colors"
          style={{ color: 'var(--accent)', background: 'var(--accent-lo)' }}
        >
          Dismiss
        </button>
      </motion.div>
    )
  }

  if (status === 'requesting') {
    return (
      <motion.div
        initial={{ opacity: 0, y: 4 }}
        animate={{ opacity: 1, y: 0 }}
        exit={{ opacity: 0, y: 4 }}
        transition={{ duration: 0.18 }}
        className="flex items-center gap-2.5 flex-1 px-3 py-2.5 rounded-xl"
        style={{ background: 'var(--surface-2)', border: '1px solid var(--border-md)' }}
      >
        <svg
          width="13" height="13" viewBox="0 0 24 24" fill="none"
          stroke="var(--text-3)" strokeWidth="1.75"
          className="shrink-0 animate-pulse"
        >
          <path strokeLinecap="round" strokeLinejoin="round" d="M12 1a3 3 0 00-3 3v8a3 3 0 006 0V4a3 3 0 00-3-3z" />
          <path strokeLinecap="round" strokeLinejoin="round" d="M19 10v2a7 7 0 01-14 0v-2M12 19v4M8 23h8" />
        </svg>
        <span style={{ fontSize: 12, color: 'var(--text-3)' }}>Requesting microphone…</span>
        <button
          type="button" onClick={handleCancel}
          className="ml-auto w-6 h-6 rounded-full flex items-center justify-center transition-colors"
          style={{ background: 'var(--surface-3)', color: 'var(--text-3)' }}
        >
          <svg width="9" height="9" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
            <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
          </svg>
        </button>
      </motion.div>
    )
  }

  // status === 'recording' | 'stopping'
  const isStopping = status === 'stopping'

  return (
    <motion.div
      initial={{ opacity: 0, scale: 0.98, y: 4 }}
      animate={{ opacity: 1, scale: 1, y: 0 }}
      exit={{ opacity: 0, scale: 0.97, y: 4 }}
      transition={{ type: 'spring', damping: 22, stiffness: 320 }}
      className="flex items-center gap-2 flex-1 rounded-2xl px-2 py-1.5 overflow-hidden"
      style={{
        background: 'var(--surface-2)',
        border: '1px solid rgba(239,68,68,0.2)',
        minWidth: 0,
      }}
    >
      {/* Discard button */}
      <motion.button
        type="button"
        onClick={handleCancel}
        disabled={isStopping}
        whileHover={{ scale: 1.12 }}
        whileTap={{ scale: 0.88 }}
        className="w-8 h-8 rounded-full flex items-center justify-center shrink-0 transition-colors disabled:opacity-30"
        style={{ color: 'var(--text-3)', background: 'transparent' }}
        onMouseEnter={e => { if (!isStopping) e.currentTarget.style.color = '#ef4444' }}
        onMouseLeave={e => { e.currentTarget.style.color = 'var(--text-3)' }}
        title="Discard recording"
      >
        <Trash2 size={15} />
      </motion.button>

      {/* Red dot + live timer */}
      <div className="flex items-center gap-1.5 shrink-0">
        <motion.div
          className="w-2 h-2 rounded-full shrink-0"
          style={{ background: '#ef4444' }}
          animate={{ opacity: [1, 0.2, 1] }}
          transition={{ duration: 1.1, repeat: Infinity, ease: 'easeInOut' }}
        />
        <span
          ref={timerSpanRef}
          style={{
            fontSize: 12,
            color: 'var(--text-2)',
            fontVariantNumeric: 'tabular-nums',
            minWidth: 30,
            fontFamily: 'var(--font-ui)',
          }}
        >
          0:00
        </span>
      </div>

      {/* Draggable zone — waveform + slide-to-cancel hint */}
      <motion.div
        drag={isStopping ? false : 'x'}
        dragConstraints={{ left: -120, right: 0 }}
        dragElastic={{ left: 0.08, right: 0 }}
        style={{ x: dragX, cursor: isStopping ? 'default' : 'grab' }}
        onDragEnd={handleDragEnd}
        className="flex items-center gap-3 flex-1 min-w-0 select-none active:cursor-grabbing"
      >
        {/* Framer Motion waveform bars */}
        <motion.div
          style={{ opacity: waveOpacity }}
          className="flex items-center gap-[2.5px] h-8 flex-1 min-w-0 overflow-hidden"
        >
          {barHeights.map((h, i) => (
            <motion.div
              key={i}
              className="rounded-full shrink-0"
              style={{
                width: 3,
                background: 'var(--accent)',
                opacity: 0.4 + (h / 28) * 0.6,
              }}
              animate={{ height: Math.max(2, h) }}
              transition={{ type: 'spring', damping: 11, stiffness: 220, mass: 0.4 }}
            />
          ))}
        </motion.div>

        {/* Slide-to-cancel */}
        <motion.div
          style={{ opacity: slideOpacity }}
          className="flex items-center gap-1 shrink-0 pointer-events-none"
        >
          <motion.svg
            width="10" height="10" viewBox="0 0 24 24" fill="none"
            stroke="var(--text-3)" strokeWidth="2.5"
            animate={{ x: [0, -4, 0] }}
            transition={{ duration: 1.4, repeat: Infinity, ease: 'easeInOut' }}
          >
            <path strokeLinecap="round" strokeLinejoin="round" d="M19 12H5M12 5l-7 7 7 7" />
          </motion.svg>
          <span className="voice-cancel-shimmer" style={{ fontSize: 11, whiteSpace: 'nowrap' }}>
            Slide to cancel
          </span>
        </motion.div>
      </motion.div>

      {/* Send / stopping spinner */}
      <motion.button
        type="button"
        onClick={handleStop}
        disabled={disabled || !hasData || isStopping}
        whileHover={{ scale: 1.07, opacity: 0.9 }}
        whileTap={{ scale: 0.88 }}
        className="w-8 h-8 rounded-xl flex items-center justify-center shrink-0 text-white disabled:opacity-30"
        style={{ background: 'var(--accent)' }}
        title={isStopping ? 'Sending…' : 'Stop and send'}
      >
        {isStopping ? (
          <motion.div
            animate={{ rotate: 360 }}
            transition={{ duration: 0.9, repeat: Infinity, ease: 'linear' }}
          >
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
              <path strokeLinecap="round" d="M12 2v4M12 18v4M4.93 4.93l2.83 2.83M16.24 16.24l2.83 2.83M2 12h4M18 12h4M4.93 19.07l2.83-2.83M16.24 7.76l2.83-2.83" />
            </svg>
          </motion.div>
        ) : (
          <Send size={13} />
        )}
      </motion.button>
    </motion.div>
  )
}
