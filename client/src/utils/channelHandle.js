// Channel-handle helpers — auto-slug from name + validation for the
// public link field on the channel-creation modal. Pure functions, no
// React, no network. Kept module-scoped for unit testing and reused
// between desktop modal and mobile sheet renderings.

// ── Reserved handles ──────────────────────────────────────────────
// These shadow names AXON wants to keep for system / official use.
// Backend will reject them too, but failing client-side gives instant
// feedback so a user doesn't go all the way to submit just to bounce.
// Matches the TAKEN set inlined in claudedesign/create-channel.html.
export const RESERVED_CHANNEL_HANDLES = new Set([
  'axon', 'admin', 'news', 'help', 'team', 'announcements', 'app', 'channel',
  'support', 'official', 'root', 'staff', 'system',
])

// Auto-suggest a channel handle from a freshly-typed channel name.
// Lowercases, strips non-ASCII-alphanumeric (except whitespace and
// dashes for boundary detection), collapses runs of those boundary
// chars into single underscores, caps at 32 chars.
//
// Cyrillic-only names produce an empty string — that's intentional.
// Channels require ASCII handles per backend, and an empty slug lets
// the UI fall back to the placeholder rather than rendering a
// confusing one-character stub.
export function slugFromName(name) {
  if (!name) return ''
  return name
    .toLowerCase()
    // Keep only [a-z0-9_], whitespace, and dashes. Everything else
    // (Cyrillic, punctuation, emoji) gets dropped before boundary
    // collapsing so it doesn't accidentally create false word breaks.
    .replace(/[^a-z0-9_\s-]/g, '')
    .trim()
    // Boundary chars (whitespace and dashes) collapse to single _
    .replace(/[\s-]+/g, '_')
    .slice(0, 32)
}

// Validate a typed channel handle against the backend regex
// /^[a-z0-9_]{3,32}$/ with a leading-letter requirement and the
// reserved-handles list. Returns `{ valid, reason }` so the caller
// can render hint text per failure mode.
//
// `reason` priority (most-actionable first):
//   1. bad_format    — has chars outside [a-z0-9_] (often fixes length too)
//   2. not_a_letter  — first char isn't [a-z]
//   3. too_short     — fewer than 3 chars
//   4. too_long      — more than 32 chars
//   5. reserved      — matches RESERVED_CHANNEL_HANDLES
//
// Empty input returns `{ valid: false, reason: null }` so the UI can
// render the default "type to check" hint instead of a complaint.
export function validateChannelHandle(handle) {
  const v = handle || ''
  if (v.length === 0) return { valid: false, reason: null }

  // bad_format first — runs into the format issue before evaluating
  // length so "A-" surfaces the more useful fix.
  if (!/^[a-z0-9_]+$/.test(v)) {
    return { valid: false, reason: 'bad_format' }
  }
  if (!/^[a-z]/.test(v)) {
    return { valid: false, reason: 'not_a_letter' }
  }
  if (v.length < 3) return { valid: false, reason: 'too_short' }
  if (v.length > 32) return { valid: false, reason: 'too_long' }
  if (RESERVED_CHANNEL_HANDLES.has(v)) {
    return { valid: false, reason: 'reserved' }
  }

  return { valid: true, reason: null }
}
