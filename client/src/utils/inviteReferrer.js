const KEY = 'invite_referrer'
const TTL_MS = 60 * 60 * 1000

export function saveInviteReferrer(username) {
  if (!username) return
  try {
    localStorage.setItem(KEY, JSON.stringify({ username, at: Date.now() }))
  } catch { /* storage quota / disabled */ }
}

export function consumeInviteReferrer() {
  let raw = null
  try { raw = localStorage.getItem(KEY) } catch { return null }
  if (!raw) return null
  try { localStorage.removeItem(KEY) } catch { /* ignore */ }
  try {
    const { username, at } = JSON.parse(raw)
    if (!username || typeof at !== 'number') return null
    if (Date.now() - at > TTL_MS) return null
    return username
  } catch {
    return null
  }
}
