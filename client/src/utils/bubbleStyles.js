// Shared message-bubble styles so DM, channel-chat and channel-post voice
// cards render pixel-identically. MessageBubble owned these inline before —
// now every voice surface imports the same objects, so any future polish
// ships to all three places at once.

// userSelect is no longer set inline. The behaviour is split per device
// via the .bubble-text class in index.css: desktop allows text selection
// with the mouse, touch devices block it (so a long-press can't trigger
// the OS Copy callout — long-press already opens our own context menu
// which carries a Copy item).
export const SENT_BUBBLE_STYLE = {
  color: 'var(--text-1)',
  background: 'linear-gradient(145deg, rgba(43,78,219,0.92) 0%, rgba(59,98,240,0.85) 100%)',
  border: '1px solid rgba(91,124,246,0.32)',
  boxShadow: '0 4px 28px rgba(43,78,219,0.4), inset 0 1px 0 rgba(255,255,255,0.14)',
  backdropFilter: 'blur(8px)',
  WebkitBackdropFilter: 'blur(8px)',
  // `wordBreak: break-word` is the widely-supported legacy alias for
  // `overflow-wrap: break-word`; `overflow-wrap: anywhere` is the modern,
  // stronger form that creates break opportunities inside otherwise
  // unbreakable tokens (64-char hashes, long URLs, path strings) so a
  // single word can't stretch the bubble past its 62% cap. Keeping both
  // as belt-and-braces — browsers that understand `anywhere` use it,
  // older ones fall back to the legacy alias.
  wordBreak:    'break-word',
  overflowWrap: 'anywhere',
}

export const RECV_BUBBLE_STYLE = {
  color: 'var(--text-1)',
  background: 'rgba(27,34,53,0.82)',
  border: '1px solid rgba(255,255,255,0.09)',
  boxShadow: '0 2px 20px rgba(0,0,0,0.28), inset 0 1px 0 rgba(255,255,255,0.05)',
  backdropFilter: 'blur(8px)',
  WebkitBackdropFilter: 'blur(8px)',
  wordBreak:    'break-word',
  overflowWrap: 'anywhere',
}

// Matching class strings so the rounded corners asymmetry is consistent.
export const SENT_BUBBLE_CLASS = 'text-sm break-words leading-relaxed overflow-hidden bubble-sent rounded-2xl rounded-br-md'
export const RECV_BUBBLE_CLASS = 'text-sm break-words leading-relaxed overflow-hidden bubble-recv rounded-2xl rounded-bl-md'
