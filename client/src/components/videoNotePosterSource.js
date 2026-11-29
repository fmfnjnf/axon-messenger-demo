// Tiny pure helper that picks the initial poster URL for a video-note bubble.
// Order of preference:
//   1. Server-generated poster (passed via props, ~10-30 KB JPEG, instant
//      first paint — saves the 5 MB video download + canvas-capture pipeline).
//   2. In-memory client capture cache hit (re-mount of a kruzhok that was
//      already captured earlier in this SPA session).
//   3. null  — caller falls through to its capture-on-visible flow.
//
// Kept as a separate module so it stays trivially testable: no React, no
// browser APIs, no module-level state. Pure inputs in, single value out.
export function pickInitialPoster({ serverUrl, videoUrl, cache }) {
  if (serverUrl) return serverUrl
  if (videoUrl)  return cache.get(videoUrl) || null
  return null
}
