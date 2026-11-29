// Frequent-contacts scoring — a small client-side approximation of
// "who does this user actually talk to" for the global-search
// discovery panel. Until there's a server endpoint that exposes a
// real per-user message volume, we score on the strongest signal
// available locally: outgoing message count, decayed over time.
//
// Why outgoing only?
//   Receiving messages tells you someone is messaging YOU, which is
//   the wrong direction — a stranger spamming a chat would dominate
//   the rankings. Sending is the user's deliberate action, so each
//   send is a vote for "this contact matters to me right now".
//
// Why exponential decay?
//   A flat lifetime count would lock in whoever you messaged most
//   five years ago, regardless of current activity. With a 14-day
//   half-life, contacts you used to chat with daily but stopped
//   two weeks ago count as half-weight; six weeks of silence and
//   they fall out of the rankings entirely. Matches the intuition
//   "frequent = currently frequent, not historically frequent".

const STORAGE_KEY     = 'axon.frequentScores'
const HALF_LIFE_DAYS  = 14
const DAY_MS          = 86400000
// Outgoing weight relative to passive recency. 3× means "one message
// you sent this week is worth three times more than this chat being
// the most recent in your inbox". Tuned so cold-start (no local
// scores yet) still produces a sensible Frequent strip from recency
// alone, but the moment you send anything that contact climbs past
// the recency-only candidates.
const SEND_WEIGHT     = 3
// Recency falloff — separate from the outgoing-score half-life
// because passive activity should decay faster than active
// engagement. A week of silence on a chat halves its recency bonus
// even if your earlier messages there are still scoring.
const RECENCY_HALF    = 7

function loadStore() {
  if (typeof localStorage === 'undefined') return {}
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    const obj = raw ? JSON.parse(raw) : {}
    return (obj && typeof obj === 'object') ? obj : {}
  } catch { return {} }
}

function saveStore(store) {
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(store)) } catch { /* quota */ }
}

// Apply exponential decay over `halfLifeDays` to a stored score.
// Idempotent: calling decayed(decayed(s, t), t) === decayed(s, t),
// so it's safe to call from rankFrequent on every read.
function decayed(score, lastTs, halfLifeDays = HALF_LIFE_DAYS) {
  if (!score || !lastTs) return 0
  const ageDays = (Date.now() - lastTs) / DAY_MS
  if (ageDays <= 0) return score              // clock skew safety
  if (ageDays > halfLifeDays * 6) return 0    // < 1.5% of original — round down
  return score * Math.pow(0.5, ageDays / halfLifeDays)
}

/**
 * Bump a contact's score on every outgoing message. Re-decays the
 * existing score BEFORE adding +1 so an old contact doesn't leap to
 * the top after one message — they have to actually catch up to
 * contacts the user has been steadily messaging.
 */
export function bumpFrequent(chatId) {
  if (chatId == null) return
  const store = loadStore()
  const key   = String(chatId)
  const prev  = store[key]
  const decayedPrev = prev ? decayed(prev.score, prev.lastSentAt) : 0
  store[key] = {
    score:      decayedPrev + 1,
    lastSentAt: Date.now(),
  }
  saveStore(store)
}

/**
 * Rank DM chats by combined (decayed outgoing score) + (recency
 * bonus). Returns up to `limit` chats sorted score-descending.
 *
 * Cold-start behaviour: with no scores yet, every DM has explicit=0
 * so the order falls back to recency — exactly what the user expects
 * when they install the app and haven't done anything yet. As they
 * send messages, contacts they message most often pull ahead of
 * contacts that just happen to be recent.
 */
export function rankFrequent(chats, limit = 8) {
  if (!Array.isArray(chats) || chats.length === 0) return []
  const store = loadStore()
  const now   = Date.now()
  const scored = []
  for (const c of chats) {
    if (!c.is_dm || c.is_self_chat) continue
    const entry    = store[String(c.id)]
    const explicit = entry ? decayed(entry.score, entry.lastSentAt) : 0
    const lastTs   = c.last_message_at ? new Date(c.last_message_at).getTime() : 0
    const recency  = lastTs && lastTs > 0
      ? Math.pow(0.5, ((now - lastTs) / DAY_MS) / RECENCY_HALF)
      : 0
    const total = explicit * SEND_WEIGHT + recency
    if (total <= 0) continue                  // no signal — drop
    scored.push({ chat: c, total })
  }
  scored.sort((a, b) => b.total - a.total)
  return scored.slice(0, limit).map(s => s.chat)
}

/**
 * Wipe the entire score store. Useful for tests, or if we ever
 * surface a "Reset suggestions" affordance in user settings.
 */
export function clearFrequent() {
  try { localStorage.removeItem(STORAGE_KEY) } catch { /* ignore */ }
}
