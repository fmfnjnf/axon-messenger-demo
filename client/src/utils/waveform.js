// Turns a recorded voice blob into a ≤128-point amplitude envelope the
// backend can persist as JSONB. Each value is a byte (0–255) so the DB
// payload stays tiny — ~200 bytes per voice message after JSON.stringify.
//
// Uses OfflineAudioContext so decoding is done in a worker-like thread
// and the main thread isn't jammed while the user records the next one.
// If decodeAudioData rejects (unsupported codec, corrupt blob), returns
// null and the server will store NULL — the player will fall back to a
// flat silhouette.
const DEFAULT_BUCKETS = 56

export async function computeWaveformFromBlob(blob, buckets = DEFAULT_BUCKETS) {
  if (!blob || blob.size === 0) return null
  const AudioCtx = window.AudioContext || window.webkitAudioContext
  if (!AudioCtx) return null

  let ctx
  try {
    const arrayBuf = await blob.arrayBuffer()
    ctx = new AudioCtx()
    const audioBuf = await ctx.decodeAudioData(arrayBuf.slice(0))
    return downsampleEnvelope(audioBuf, buckets)
  } catch (err) {
    console.warn('waveform: decode failed', err)
    return null
  } finally {
    try { await ctx?.close?.() } catch { /* older Safari */ }
  }
}

// Downsample an AudioBuffer to `buckets` peak amplitudes in [0, 255].
// Uses max-abs per window — preserves the silhouette shape better than
// a mean, which flattens out plosives and speech attacks.
function downsampleEnvelope(audioBuf, buckets) {
  const chan = audioBuf.getChannelData(0)
  const samples = chan.length
  if (samples === 0) return null

  const size   = Math.max(1, Math.floor(samples / buckets))
  const out    = new Array(buckets).fill(0)
  let maxPeak  = 0

  for (let b = 0; b < buckets; b++) {
    const start = b * size
    const end   = Math.min(samples, start + size)
    let peak    = 0
    for (let i = start; i < end; i++) {
      const v = Math.abs(chan[i])
      if (v > peak) peak = v
    }
    out[b] = peak
    if (peak > maxPeak) maxPeak = peak
  }

  if (maxPeak === 0) return out.map(() => 0)

  // Normalize to the loudest bucket and scale to byte range.
  const norm = 255 / maxPeak
  for (let i = 0; i < buckets; i++) {
    out[i] = Math.max(0, Math.min(255, Math.round(out[i] * norm)))
  }
  return out
}
