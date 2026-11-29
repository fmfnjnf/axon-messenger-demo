// Skeleton primitives + ChannelView holder + simple loading spinner.
//
// Shimmer is driven entirely by CSS (.skeleton rule in index.css).
// ChatListSkeleton / MessageListSkeleton used to live here but were
// judged too visually noisy on first open of a chat — they now use
// CenterSpinner instead (see Chats.jsx). ChannelViewSkeleton stays
// because a full-page channel view benefits from structural holders
// (top bar + 3 post cards) to avoid header-shift when data lands.

export function Skeleton({ w = '100%', h = 10, rounded = 4, circle = false, style, className = '' }) {
  return (
    <span
      className={`skeleton ${className}`}
      style={{
        display: 'block',
        width: typeof w === 'number' ? `${w}px` : w,
        height: `${h}px`,
        borderRadius: circle ? '50%' : `${rounded}px`,
        flexShrink: 0,
        ...style,
      }}
    />
  )
}

// ── Loading spinner (replacement for chat/message list skeletons) ────────
// Centered inside its parent's flex box. 22 px so it's visible on mobile
// without dominating the empty state. Uses --accent so it reads as part
// of the brand, not a generic grey ring.
export function CenterSpinner({ size = 22, label }) {
  return (
    <div
      className="flex-1 flex flex-col items-center justify-center gap-3"
      style={{ minHeight: 120 }}
    >
      <svg
        width={size}
        height={size}
        viewBox="0 0 24 24"
        fill="none"
        stroke="var(--accent)"
        strokeWidth="2.2"
        strokeLinecap="round"
        strokeLinejoin="round"
        style={{ animation: 'skeleton-spin 0.9s linear infinite', opacity: 0.85 }}
        aria-hidden
      >
        <path d="M21 12a9 9 0 1 1-6.2-8.55" />
      </svg>
      {label && (
        <span style={{ fontSize: 12, color: 'var(--text-3)', lineHeight: 1.3 }}>
          {label}
        </span>
      )}
      {/* Keyframes live inline so this component self-contains. The name
          is prefixed (`skeleton-spin`) to avoid collisions with any
          `spin` keyframe another component might define. */}
      <style>{`@keyframes skeleton-spin { to { transform: rotate(360deg) } }`}</style>
    </div>
  )
}

// ── Channel view (header + 3 posts) ──────────────────────────────────────
function ChannelPostSkeleton({ lines = 3 }) {
  const widths = ['96%', '88%', '62%', '78%']
  return (
    <div
      className="rounded-2xl flex flex-col gap-3"
      style={{
        padding: '12px 14px',
        background: 'rgba(20,26,38,0.55)',
        border: '1px solid var(--border)',
      }}
    >
      <div className="flex items-center gap-2.5">
        <Skeleton w={28} h={28} rounded={7} />
        <div className="flex-1 flex flex-col gap-1.5">
          <Skeleton w="42%" h={11} />
          <Skeleton w="22%" h={9} rounded={3} />
        </div>
      </div>
      <div className="flex flex-col gap-1.5">
        {Array.from({ length: lines }).map((_, i) => (
          <Skeleton key={i} w={widths[i % widths.length]} h={10} rounded={3} />
        ))}
      </div>
    </div>
  )
}

// Full-page replacement for ChannelView while `apiGetChannel` is pending.
// Matches the real page's top-bar geometry (incl. safe-area-inset-top) so
// when data arrives, the header doesn't shift.
export function ChannelViewSkeleton() {
  return (
    <main className="flex-1 flex flex-col overflow-hidden" style={{ background: 'var(--bg)', minWidth: 0 }}>
      <div
        className="flex items-center px-3 sm:px-5 shrink-0 glass"
        style={{
          height: 56,
          borderBottom: '1px solid rgba(255,255,255,0.06)',
        }}
      >
        <Skeleton w={32} h={32} rounded={8} style={{ marginRight: 12 }} />
        <div className="flex-1 flex flex-col gap-1.5 min-w-0">
          <Skeleton w={130} h={12} />
          <Skeleton w={70} h={9} rounded={3} />
        </div>
      </div>
      <div className="flex-1 overflow-y-auto px-5 py-5 flex flex-col gap-3">
        <ChannelPostSkeleton lines={3} />
        <ChannelPostSkeleton lines={2} />
        <ChannelPostSkeleton lines={4} />
      </div>
    </main>
  )
}
