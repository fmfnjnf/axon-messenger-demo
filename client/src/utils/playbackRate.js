// Cycle & persist the playback-rate selection the user prefers for voice
// and video notes. Matches Telegram's stepping: 1× → 1.5× → 2× → 1×.
// Value is stored globally (one setting applies to every note) so flipping
// it on one message instantly carries over when the user opens the next.

const KEY  = 'max.playbackRate'
const OPTS = [1, 1.5, 2]

export function getSavedRate() {
  try {
    const v = parseFloat(localStorage.getItem(KEY))
    return OPTS.includes(v) ? v : 1
  } catch {
    return 1
  }
}

export function cycleRate(current) {
  const i = OPTS.indexOf(current)
  if (i === -1) return OPTS[0]
  return OPTS[(i + 1) % OPTS.length]
}

export function saveRate(rate) {
  try { localStorage.setItem(KEY, String(rate)) } catch { /* storage full / private mode */ }
}

// "1x" / "1.5x" / "2x"
export function formatRate(rate) {
  const n = Number(rate)
  if (!isFinite(n) || n <= 0) return '1x'
  return (Number.isInteger(n) ? String(n) : n.toString()) + 'x'
}
