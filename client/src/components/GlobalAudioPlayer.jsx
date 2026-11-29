import { useEffect, useRef } from 'react'
import { useMediaPlayer } from '../context/MediaPlayerContext'
import { useFileBlob } from '../hooks/useFileBlob'

// Invisible component that owns the <audio> element for the currently
// active voice message. Kept at the root of the app so playback survives
// chat switches and so the Auto-play chain can swap the audio without
// needing the bubble to re-render.
//
// The bubble (VoicePlayer) merely `setCurrent()`s the intent to play —
// this component then:
//   1. Fetches the blob via useFileBlob (auth-aware).
//   2. Creates / swaps in an <audio> bound to the fresh src.
//   3. Registers controls (play/pause/rate/seek) with the context.
//   4. Pushes timeupdate / play / pause into updateState().
//   5. On `ended`, calls signalEnded() to advance the chain (or clear).
export default function GlobalAudioPlayer() {
  const { current } = useMediaPlayer()
  const show = current && current.kind === 'voice'
  return show ? <ActiveAudio key={current.url} /> : null
}

function ActiveAudio() {
  const {
    current, setControls, updateState, signalEnded,
  } = useMediaPlayer()

  const audioRef = useRef(null)
  const { blobUrl } = useFileBlob(current?.url ?? null)

  // Bind everything once per source swap.
  useEffect(() => {
    const a = audioRef.current
    if (!a || !blobUrl) return

    a.src = blobUrl
    a.playbackRate          = current?.rate ?? 1
    a.preservesPitch        = true
    a.mozPreservesPitch     = true
    a.webkitPreservesPitch  = true

    const onPlay   = () => updateState({ isPlaying: true })
    const onPause  = () => updateState({ isPlaying: false })
    const onTime   = () => {
      if (a.duration && isFinite(a.duration)) {
        updateState({ progress: a.currentTime / a.duration, duration: a.duration })
      }
    }
    const onEnded  = () => signalEnded()

    a.addEventListener('play',       onPlay)
    a.addEventListener('pause',      onPause)
    a.addEventListener('timeupdate', onTime)
    a.addEventListener('ended',      onEnded)

    // Install controls — MediaHeader and the origin bubble use these.
    setControls({
      play:  () => a.play().catch(() => {}),
      pause: () => { try { a.pause() } catch { /* ignore */ } },
      setRate: r => { a.playbackRate = r },
      seek: r => {
        if (a.duration && isFinite(a.duration)) {
          a.currentTime = Math.max(0, Math.min(1, r)) * a.duration
        }
      },
    })

    // Auto-start. The preceding user gesture (clicking the bubble, or
    // the prior audio ending during an autoplay chain that was itself
    // started by a gesture) carries over — browsers accept the play().
    a.play().catch(() => updateState({ isPlaying: false }))

    return () => {
      a.removeEventListener('play',       onPlay)
      a.removeEventListener('pause',      onPause)
      a.removeEventListener('timeupdate', onTime)
      a.removeEventListener('ended',      onEnded)
      try { a.pause() } catch { /* ignore */ }
      // Detach from the (soon-to-be-revoked) blob URL — same reasoning
      // as FloatingPlayer: prevents a stray `ERR_FILE_NOT_FOUND` after
      // the voice message ends and useFileBlob revokes on the next tick.
      try {
        a.removeAttribute('src')
        a.load()
      } catch { /* ignore */ }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [blobUrl])

  // Keep playbackRate in sync with state-level rate flips (MediaHeader).
  useEffect(() => {
    if (audioRef.current && current?.rate != null) {
      audioRef.current.playbackRate = current.rate
    }
  }, [current?.rate])

  return (
    <audio
      ref={audioRef}
      preload="auto"
      style={{ display: 'none' }}
      aria-hidden
    />
  )
}
