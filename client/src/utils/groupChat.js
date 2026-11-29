// Helpers for the new CreateChat redesign — pure functions, no React, no
// network. Kept module-scoped for easy unit testing.

// Turn a group name into a URL-safe slug for the invite-link preview.
// Strips non-ASCII (Cyrillic groups don't get a meaningful slug — caller
// should hide the preview if the result is empty), collapses whitespace
// to single dashes, caps length at 40 chars to fit the preview line.
export function slugifyForInvite(name) {
  if (!name) return ''
  return name
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9\s-]/g, '')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
}

// Eight gradient presets matching the create-chat mockup palette. Index 0
// is the brand-default (accent → violet); rest are decorative variety.
// Returned as inline-style values so the caller can spread them onto any
// element without a stylesheet hop.
export const AVATAR_GRADIENTS = [
  'linear-gradient(135deg, #5b7cf6, #c084fc)',
  'linear-gradient(135deg, #22c55e, #06b6d4)',
  'linear-gradient(135deg, #f59e0b, #ec4899)',
  'linear-gradient(135deg, #ec4899, #c084fc)',
  'linear-gradient(135deg, #14b8a6, #5b7cf6)',
  'linear-gradient(135deg, #f87171, #f59e0b)',
  'linear-gradient(135deg, #6366f1, #8b5cf6)',
  'linear-gradient(135deg, #84cc16, #14b8a6)',
]

// Two-letter initials for the avatar tile. Mirrors the mockup: first char
// of first two whitespace-split words, uppercased. Falls back to "AX"
// (the brand mark) so the avatar never reads empty.
export function groupInitials(name) {
  const parts = (name || '').trim().split(/\s+/).filter(Boolean)
  const a = (parts[0] || '')[0] || ''
  const b = (parts[1] || '')[0] || ''
  return (a + b).toUpperCase() || 'AX'
}

// Maps the tri-state privacy choice from the UI to the bool that the
// chats API expects. Backend currently has no E2E (`secret`) flag —
// secret chats are stored as private so the UI can still render the
// extra card per the mockup without breaking the contract. Once the
// backend grows an `is_encrypted` column or similar, wire it up
// separately here.
//
// Fail-closed default: anything we don't recognize gets treated as
// private rather than accidentally exposing a chat as public.
export function privacyToIsPrivate(privacy) {
  return privacy !== 'public'
}
