import { useState, useRef, useEffect, useMemo } from 'react'
import { useFileBlob } from '../hooks/useFileBlob'
import { downloadFile } from '../api/files'
import { getSavedRate, cycleRate, saveRate, formatRate } from '../utils/playbackRate'
import { useMediaPlayer } from '../context/MediaPlayerContext'

const PLAYER_WIDTH  = 180
const PLAYER_HEIGHT = 28
const BAR_WIDTH     = 2.5
const BAR_GAP       = 2
const MIN_BAR_H     = 3
const FALLBACK_BARS = 56

function fmtSecs(totalSecs) {
  if (!totalSecs && totalSecs !== 0) return '0:00'
  const s = Math.floor(Math.max(0, totalSecs))
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

function normalizeWaveform(raw) {
  if (!raw) return null
  let arr = raw
  if (typeof raw === 'string') {
    try { arr = JSON.parse(raw) } catch { return null }
  }
  if (!Array.isArray(arr) || arr.length === 0) return null
  return arr.map(v => {
    const n = Number(v)
    return isFinite(n) ? Math.max(0, Math.min(255, n)) : 0
  })
}

/**
 * Voice-message bubble. The <audio> lives as a standalone JS object
 * (not a DOM child of this component), so playback survives when the
 * user leaves the chat — just like the floating video-note PiP. When
 * this bubble is the currently-active media it renders state from the
 * global MediaPlayer store; otherwise it shows an idle preview.
 */
export default function VoicePlayer({
  voiceUrl, duration, waveform, isMine, senderName,
  messageId, chatId, contextPath, chatTitle,
  // Optional inline-timestamp props — when any is set the footer row
  // becomes a justify-between layout: duration on the left, edited tag
  // / send-time / read-status on the right. Used by the chat-message
  // caller (MessageBubble) to integrate the message timestamp INTO the
  // bubble Telegram-style instead of letting it sit detached below.
  // Channel chat / channel post / single-post page callers leave these
  // unset and keep their own external timestamp layout.
  messageTime, messageEdited, messageStatus,
}) {
  const {
    current, setCurrent,
    requestToggle, requestRate, requestSeek,
  } = useMediaPlayer()

  const isActive = current && current.kind === 'voice' && current.url === voiceUrl

  // Local rate only matters while THIS bubble isn't the active one — it
  // pre-sets the rate a click would start playback at.
  const [localRate, setLocalRate] = useState(getSavedRate)
  useEffect(() => {
    if (isActive && current?.rate != null && current.rate !== localRate) {
      setLocalRate(current.rate)
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isActive, current?.rate])

  const rate     = isActive ? (current?.rate ?? localRate) : localRate
  const playing  = isActive ? !!current?.isPlaying : false
  const progress = isActive ? (current?.progress ?? 0) : 0
  const elapsed  = isActive && current?.duration ? progress * current.duration : 0

  const canvasRef  = useRef(null)
  const { blobUrl, loading: blobLoading } = useFileBlob(voiceUrl ?? null)

  const samples = useMemo(() => {
    const norm = normalizeWaveform(waveform)
    if (norm && norm.length > 0) return norm
    const out = new Array(FALLBACK_BARS)
    for (let i = 0; i < FALLBACK_BARS; i++) out[i] = 80 + ((i * 47) % 60)
    return out
  }, [waveform])

  // Draw the waveform whenever progress or theme-affecting props change.
  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d', { alpha: true })
    const dpr = window.devicePixelRatio || 1
    if (canvas.width !== PLAYER_WIDTH * dpr || canvas.height !== PLAYER_HEIGHT * dpr) {
      canvas.width  = Math.round(PLAYER_WIDTH  * dpr)
      canvas.height = Math.round(PLAYER_HEIGHT * dpr)
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    }

    const colorPlayed = isMine ? 'rgba(255,255,255,0.95)' : getAccentColor(canvas)
    const colorAhead  = isMine ? 'rgba(255,255,255,0.42)' : 'rgba(91,124,246,0.35)'

    ctx.clearRect(0, 0, PLAYER_WIDTH, PLAYER_HEIGHT)

    const totalBars = Math.max(1, Math.floor((PLAYER_WIDTH + BAR_GAP) / (BAR_WIDTH + BAR_GAP)))
    const progressX = progress * PLAYER_WIDTH
    const centerY   = PLAYER_HEIGHT / 2
    const maxBarH   = PLAYER_HEIGHT

    for (let i = 0; i < totalBars; i++) {
      const sampleIdx = Math.floor((i / totalBars) * samples.length)
      const s = samples[sampleIdx] || 0
      const norm = Math.sqrt(s / 255)
      const h = Math.max(MIN_BAR_H, norm * maxBarH)
      const x = i * (BAR_WIDTH + BAR_GAP)
      const y = centerY - h / 2
      ctx.fillStyle = (x + BAR_WIDTH) <= progressX ? colorPlayed : colorAhead
      roundRect(ctx, x, y, BAR_WIDTH, h, BAR_WIDTH / 2)
    }
  }, [samples, progress, isMine])

  // Announce the intent to play. The actual <audio> is owned by
  // <GlobalAudioPlayer /> — it creates / swaps the element, registers
  // controls, and drives the autoplay chain via signalEnded.
  const startPlayback = (seekRatio = 0) => {
    if (!blobUrl) return
    setCurrent({
      id:          String(messageId ?? voiceUrl),
      kind:        'voice',
      url:         voiceUrl,
      senderName:  senderName || 'Unknown',
      chatTitle:   chatTitle || '',
      chatId:      chatId != null ? String(chatId) : null,
      contextPath: contextPath || null,
      duration:   duration || null,
      rate,
    })
    // If the user clicked into the middle of the waveform, seek to that
    // position once the owner's audio has metadata. requestSeek is a
    // no-op until GlobalAudioPlayer installs controls, so defer it.
    if (seekRatio > 0) {
      const tryAfterReady = (attempt = 0) => {
        if (attempt > 20) return
        // 20 * 50ms = 1s window to decode metadata on slow connections.
        setTimeout(() => {
          requestSeek(seekRatio)
        }, 50 + attempt * 25)
      }
      tryAfterReady()
    }
  }

  const handlePlayPause = () => {
    if (blobLoading || !blobUrl) return
    if (isActive) requestToggle()
    else          startPlayback()
  }

  const handleSeek = (e) => {
    const rect  = e.currentTarget.getBoundingClientRect()
    const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width))
    if (isActive) {
      requestSeek(ratio)
    } else {
      // Starting from a scrubbed position when the bubble isn't active
      // yet — play from there so clicks always feel responsive.
      startPlayback(ratio)
    }
  }

  const handleCycleRate = (e) => {
    e.stopPropagation()
    const next = cycleRate(rate)
    saveRate(next)
    setLocalRate(next)
    if (isActive) requestRate(next)
  }

  const isServerFile = voiceUrl && !voiceUrl.startsWith('blob:')
  const displayTime  = playing ? fmtSecs(elapsed) : fmtSecs(duration)

  const playBg    = isMine ? 'rgba(255,255,255,0.18)' : 'var(--accent-lo)'
  const playColor = isMine ? 'rgba(255,255,255,0.9)'  : 'var(--accent)'
  const timeColor = isMine ? 'rgba(255,255,255,0.55)' : 'var(--text-3)'

  return (
    <div className="flex items-center gap-2.5 px-3 py-2.5" style={{ minWidth: PLAYER_WIDTH + 80 }}>
      <button
        onClick={handlePlayPause}
        disabled={blobLoading}
        className="w-8 h-8 rounded-full flex items-center justify-center shrink-0 transition-opacity hover:opacity-80 active:scale-95 disabled:opacity-40 disabled:cursor-not-allowed"
        style={{ background: playBg, color: playColor }}
        aria-label={blobLoading ? 'Loading…' : playing ? 'Pause' : 'Play'}
      >
        {blobLoading ? (
          <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" className="animate-spin">
            <path d="M12 2v4M12 18v4M4.93 4.93l2.83 2.83M16.24 16.24l2.83 2.83M2 12h4M18 12h4" strokeLinecap="round" />
          </svg>
        ) : playing ? (
          <svg width="11" height="11" viewBox="0 0 24 24" fill="currentColor">
            <rect x="5"  y="3" width="5" height="18" rx="1.5" />
            <rect x="14" y="3" width="5" height="18" rx="1.5" />
          </svg>
        ) : (
          <svg width="11" height="11" viewBox="0 0 24 24" fill="currentColor">
            <path d="M7 4v16l13-8z" />
          </svg>
        )}
      </button>

      <div className="flex flex-col gap-1">
        <div
          className="relative cursor-pointer select-none"
          style={{ width: PLAYER_WIDTH, height: PLAYER_HEIGHT }}
          onClick={handleSeek}
          role="slider"
          aria-valuenow={Math.round(progress * 100)}
          aria-valuemin={0}
          aria-valuemax={100}
        >
          <canvas
            ref={canvasRef}
            style={{ width: PLAYER_WIDTH, height: PLAYER_HEIGHT, display: 'block' }}
            aria-hidden
          />
        </div>
        {(messageTime || messageStatus || messageEdited) ? (
          // Footer row stretches to the waveform's width via the
          // flex-col's default align-items: stretch, so the right span
          // lands on the bubble's right edge — same horizontal anchor
          // as Telegram. The waveform sets PLAYER_WIDTH above; this row
          // inherits that width without an explicit value.
          <div
            className="flex items-center justify-between gap-3"
            style={{ fontSize: 10, lineHeight: 1, color: timeColor, fontVariantNumeric: 'tabular-nums' }}
          >
            <span>{displayTime}</span>
            <span className="inline-flex items-center gap-1">
              {messageEdited && <span style={{ fontStyle: 'italic' }}>({messageEdited})</span>}
              {messageTime && <span>{messageTime}</span>}
              {messageStatus}
            </span>
          </div>
        ) : (
          <span style={{ fontSize: 10, lineHeight: 1, color: timeColor, fontVariantNumeric: 'tabular-nums' }}>
            {displayTime}
          </span>
        )}
      </div>

      <button
        type="button"
        onClick={handleCycleRate}
        disabled={blobLoading}
        className="shrink-0 flex items-center justify-center rounded-full transition-opacity hover:opacity-80 active:scale-95 disabled:opacity-40 disabled:cursor-not-allowed"
        style={{
          minWidth: 32, height: 22, padding: '0 8px',
          background: playBg,
          color: playColor,
          fontSize: 10,
          fontWeight: 700,
          letterSpacing: '0.02em',
          fontVariantNumeric: 'tabular-nums',
          border: 'none',
          cursor: 'pointer',
        }}
        title={`Playback speed: ${formatRate(rate)}`}
      >
        {formatRate(rate)}
      </button>

      {isServerFile && (
        <button
          onClick={() => downloadFile(voiceUrl)}
          className="w-7 h-7 rounded-full flex items-center justify-center shrink-0 transition-opacity hover:opacity-80"
          style={{ background: playBg, color: playColor }}
          title="Download voice message"
        >
          <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M12 3v13M5 14l7 7 7-7" />
            <path d="M3 21h18" />
          </svg>
        </button>
      )}
    </div>
  )
}

function getAccentColor(el) {
  const v = getComputedStyle(el).getPropertyValue('--accent').trim()
  return v || '#5b7cf6'
}

function roundRect(ctx, x, y, w, h, r) {
  if (w <= 0 || h <= 0) return
  const rr = Math.min(r, w / 2, h / 2)
  ctx.beginPath()
  ctx.moveTo(x + rr, y)
  ctx.lineTo(x + w - rr, y)
  ctx.quadraticCurveTo(x + w, y, x + w, y + rr)
  ctx.lineTo(x + w, y + h - rr)
  ctx.quadraticCurveTo(x + w, y + h, x + w - rr, y + h)
  ctx.lineTo(x + rr, y + h)
  ctx.quadraticCurveTo(x, y + h, x, y + h - rr)
  ctx.lineTo(x, y + rr)
  ctx.quadraticCurveTo(x, y, x + rr, y)
  ctx.closePath()
  ctx.fill()
}

