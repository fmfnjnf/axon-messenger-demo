// iOS 26 "Liquid Glass" surface treatment.
//
// Layered recipe shared by every glass card on the marketing surfaces
// (About hero features + CTA, Login card, Register card). Applied via
// inline style spread:
//
//     <div style={{ ...LIQUID_GLASS, ...otherStyles }}>
//
// Hover variant is in LIQUID_GLASS_HOVER — set via mouseenter /
// mouseleave handlers when a card needs to brighten on hover.
//
// What the layers do:
//
//   1. background
//      A cool-tinted top-down gradient (rgba(180,200,255,0.13) →
//      transparent at 45%) layered over a near-clear white base. The
//      gradient simulates the lit specular sheen you see along the
//      top of a curved-glass element.
//
//   2. backdropFilter
//      blur(36px) + saturate(180%). The high saturation is the visual
//      tell of Apple's material — content behind the surface reads as
//      colour-rich, not washed out.
//
//   3. boxShadow (four stacked layers)
//      • inset 0 1px white(0.30)  — bright top edge specular
//      • inset 0 -1px white(0.05) — subtle bottom reflected highlight
//      • 0 22px 56px black(0.60)  — deep ambient drop for lift
//      • 0 2px 8px black(0.10)    — close contact shadow

const BG_BASE = `
  linear-gradient(180deg, rgba(180, 200, 255, 0.13) 0%, rgba(255, 255, 255, 0) 45%),
  rgba(255, 255, 255, 0.04)
`
const BG_HOVER = `
  linear-gradient(180deg, rgba(180, 200, 255, 0.18) 0%, rgba(255, 255, 255, 0) 45%),
  rgba(255, 255, 255, 0.07)
`
const SHADOW = [
  'inset 0 1px 0 0 rgba(255, 255, 255, 0.30)',
  'inset 0 -1px 0 0 rgba(255, 255, 255, 0.05)',
  '0 22px 56px -18px rgba(0, 0, 0, 0.60)',
  '0 2px 8px rgba(0, 0, 0, 0.10)',
].join(', ')
const BORDER       = '1px solid rgba(255, 255, 255, 0.10)'
const BORDER_HOVER = '1px solid rgba(255, 255, 255, 0.16)'
const BLUR         = 'blur(36px) saturate(180%)'

export const LIQUID_GLASS = {
  background:           BG_BASE,
  backdropFilter:       BLUR,
  WebkitBackdropFilter: BLUR,
  border:               BORDER,
  boxShadow:            SHADOW,
}

export const LIQUID_GLASS_HOVER = {
  background: BG_HOVER,
  border:     BORDER_HOVER,
}

// Helper for inline mouseenter/mouseleave handlers on hover-aware
// surfaces. Applies the hover overlay without touching shadow / blur,
// which should stay constant across states for visual stability.
//
// Gated to true mouse devices via matchMedia. iOS synthesizes mouseenter
// /mouseleave on tap and on scroll-touch — without this gate, scrolling
// past a stack of cards flashed each one's hover overlay in turn, which
// reads as flicker. Same pattern the rest of the app uses for hover
// styling (see index.css "@media (hover: hover) and (pointer: fine)").
const HAS_HOVER = typeof window !== 'undefined' &&
  window.matchMedia?.('(hover: hover) and (pointer: fine)').matches

export function applyHover(el) {
  if (!HAS_HOVER) return
  el.style.background = BG_HOVER
  el.style.border     = BORDER_HOVER
}
export function clearHover(el) {
  if (!HAS_HOVER) return
  el.style.background = BG_BASE
  el.style.border     = BORDER
}
