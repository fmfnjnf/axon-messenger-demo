// Reaction palette is shared with MessageBubble's long-press context menu
// — exported so the menu's emoji strip stays in lock-step with whatever
// reactions the pills below the message actually display.
export const REACTIONS = [
  { type: 'like',  emoji: '👍' },
  { type: 'love',  emoji: '❤️' },
  { type: 'laugh', emoji: '😂' },
  { type: 'wow',   emoji: '😮' },
  { type: 'sad',   emoji: '😢' },
  { type: 'fire',  emoji: '🔥' },
]

export const EMOJI = Object.fromEntries(REACTIONS.map(r => [r.type, r.emoji]))

// Optimistic update helper — exported so Chats.jsx and ChannelView.jsx can reuse it.
// Applies a reaction click to the current reactions array without hitting the server.
export function optimisticReact(reactions, clickedType) {
  const hadMine = reactions.find(r => r.mine)

  // Remove the user's previous reaction from counts
  let updated = reactions
    .map(r => r.mine ? { ...r, count: Math.max(0, r.count - 1), mine: false } : r)
    .filter(r => r.count > 0)

  if (hadMine?.type === clickedType) {
    // Same emoji clicked again → toggle off (already removed above)
    return updated
  }

  // Add the new reaction
  const hit = updated.find(r => r.type === clickedType)
  if (hit) {
    updated = updated.map(r => r.type === clickedType ? { ...r, count: r.count + 1, mine: true } : r)
  } else {
    updated = [...updated, { type: clickedType, count: 1, mine: true }]
  }
  return updated
}

// Merges a socket broadcast (counts only, no mine flag) with the current local
// reactions — preserving the current user's mine flag from local state.
export function mergeSocketReactions(localReactions, broadcastReactions) {
  return broadcastReactions.map(r => ({
    ...r,
    mine: (localReactions || []).some(ex => ex.type === r.type && ex.mine),
  }))
}

// ── Component ──────────────────────────────────────────────────────────────────
// Props:
//   reactions  – [{ type, count, mine }]
//   onReact    – (type: string) => void
//   disabled   – hides the bar entirely (used for unsaved temp messages)
//
// The standalone "+" emoji-picker button has been retired: reactions are
// now added via double-tap (heart) or the long-press context menu's
// reaction strip. This bar just *displays* whatever's already on the
// message and lets the user tap a pill to toggle their own reaction.
export default function ReactionBar({ reactions = [], onReact, disabled = false }) {
  if (disabled || reactions.length === 0) return null

  return (
    <div className="flex items-center gap-1 flex-wrap" style={{ minHeight: 24 }}>
      {reactions.map(r => {
        // Single-reaction pills hide the "1" — the emoji on its own
        // already says "one person reacted". Counts kick in only at
        // ≥2, which matches Telegram / iMessage behaviour and keeps
        // a one-reactor message from looking artificially noisy.
        const showCount = Number(r.count) > 1
        return (
          <button
            key={r.type}
            onClick={() => onReact(r.type)}
            className="flex items-center rounded-full transition-all active:scale-95"
            style={{
              gap: showCount ? 4 : 0,
              // Symmetric horizontal padding when there's no count to
              // balance — otherwise the emoji-only pill reads visually
              // off-centre because the right-side count would have
              // contributed its own gutter.
              padding: showCount ? '2px 7px 2px 5px' : '2px 6px',
              background: r.mine ? 'rgba(91,124,246,0.18)' : 'var(--surface-3)',
              border: `1px solid ${r.mine ? 'rgba(91,124,246,0.4)' : 'transparent'}`,
              fontSize: 12,
              lineHeight: 1,
              cursor: 'pointer',
            }}
            title={r.type}
          >
            <span style={{ fontSize: 14 }}>{EMOJI[r.type]}</span>
            {showCount && (
              <span style={{
                color: r.mine ? 'var(--accent-hi)' : 'var(--text-3)',
                fontWeight: r.mine ? 600 : 400,
                fontSize: 11,
                fontVariantNumeric: 'tabular-nums',
              }}>
                {r.count}
              </span>
            )}
          </button>
        )
      })}
    </div>
  )
}
