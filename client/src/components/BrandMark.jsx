// AXON brand mark — node-graph topology rendered as a hex lattice.
//
// Geometry: pointy-top hexagon, R = 8.5 in a 24×24 viewBox, plus six
// spokes from a slightly enlarged centre node to each outer vertex.
// Reads as "neural network / connected nodes" at every size from
// 14 px (header) to 512 px (PWA icon). All strokes white; the
// gradient backdrop lives on the wrapping element per use site.
//
// Replaces the previous inline house-shaped path used across
// Header, MobileAppBar, admin Sidebar, Login and Register. One
// source of truth for the mark — change geometry once, propagate
// everywhere.

export default function BrandMark({ size = 14, stroke = 'white' }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <g stroke={stroke} strokeWidth="1.6" strokeLinecap="round">
        <line x1="12" y1="12" x2="12"    y2="3.5" />
        <line x1="12" y1="12" x2="19.36" y2="7.75" />
        <line x1="12" y1="12" x2="19.36" y2="16.25" />
        <line x1="12" y1="12" x2="12"    y2="20.5" />
        <line x1="12" y1="12" x2="4.64"  y2="16.25" />
        <line x1="12" y1="12" x2="4.64"  y2="7.75" />
      </g>
      <path
        d="M12 3.5 L19.36 7.75 L19.36 16.25 L12 20.5 L4.64 16.25 L4.64 7.75 Z"
        stroke={stroke}
        strokeWidth="1.8"
        strokeLinejoin="round"
        strokeLinecap="round"
      />
      <circle cx="12"    cy="3.5"   r="1.7" fill={stroke} />
      <circle cx="19.36" cy="7.75"  r="1.7" fill={stroke} />
      <circle cx="19.36" cy="16.25" r="1.7" fill={stroke} />
      <circle cx="12"    cy="20.5"  r="1.7" fill={stroke} />
      <circle cx="4.64"  cy="16.25" r="1.7" fill={stroke} />
      <circle cx="4.64"  cy="7.75"  r="1.7" fill={stroke} />
      <circle cx="12"    cy="12"    r="2.4" fill={stroke} />
    </svg>
  )
}
