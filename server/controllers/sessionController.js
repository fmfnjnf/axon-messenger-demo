// Sessions / Devices controller — lists, revokes, and cascade-revokes the
// current user's active sessions. The session_id ('sid') is embedded in
// every JWT we issue, so `req.user.sid` tells us which session made the
// current request — that's how we flag `is_current` and exclude self from
// "terminate all others".
//
// When a session is revoked we do two things in addition to flipping the
// DB column:
//   1. Emit force_logout to every socket authenticated with that sid so
//      the kicked device disconnects immediately (no 15-min access-token
//      lag).
//   2. Disconnect those sockets server-side to prevent zombies that never
//      reconnect.

const pool = require('../db')

// ── Internal: kick any live sockets that belong to this session ──────────
function kickSockets(io, sid) {
  if (!io || !sid) return
  for (const sock of io.sockets.sockets.values()) {
    if (sock.user && sock.user.sid === sid) {
      try { sock.emit('force_logout') } catch { /* already closing */ }
      try { sock.disconnect(true) }     catch { /* already closed */ }
    }
  }
}

// GET /api/auth/sessions
// Returns active (non-revoked) sessions for the current user, newest first,
// with is_current pre-computed.
const getSessions = async (req, res) => {
  try {
    const { rows } = await pool.query(
      `SELECT id, device_label, browser, os, ip_address, location,
              user_agent, last_active, created_at
       FROM sessions
       WHERE user_id = $1 AND revoked_at IS NULL
       ORDER BY last_active DESC NULLS LAST, created_at DESC`,
      [req.user.id]
    )
    const currentSid = req.user.sid || null
    const sessions = rows.map(r => ({ ...r, is_current: currentSid != null && r.id === currentSid }))
    return res.json({ success: true, data: sessions })
  } catch (err) {
    console.error('getSessions error:', err)
    return res.status(500).json({ success: false, error: 'Server error' })
  }
}

// DELETE /api/auth/sessions/:id
// Revokes a specific session. Works on both the current session (= force
// self-logout) and any other session of the same user. 404 if the session
// doesn't belong to this user or is already revoked.
const deleteSession = async (req, res) => {
  const id = parseInt(req.params.id, 10)
  if (Number.isNaN(id)) {
    return res.status(400).json({ success: false, error: 'Invalid session id' })
  }
  try {
    const { rowCount } = await pool.query(
      `UPDATE sessions SET revoked_at = NOW()
       WHERE id = $1 AND user_id = $2 AND revoked_at IS NULL`,
      [id, req.user.id]
    )
    if (!rowCount) {
      return res.status(404).json({ success: false, error: 'Session not found' })
    }
    kickSockets(req.app.get('io'), id)
    return res.json({ success: true })
  } catch (err) {
    console.error('deleteSession error:', err)
    return res.status(500).json({ success: false, error: 'Server error' })
  }
}

// DELETE /api/auth/sessions/all-others
// Revokes every active session of this user EXCEPT the one that made the
// request. Safe to call when `sid` is missing from the token (e.g. legacy
// tokens): in that case we refuse rather than risk kicking the caller too.
const deleteAllOtherSessions = async (req, res) => {
  const currentSid = req.user.sid
  if (!currentSid) {
    return res.status(400).json({ success: false, error: 'Re-login required to manage sessions' })
  }
  try {
    const { rows } = await pool.query(
      `UPDATE sessions SET revoked_at = NOW()
       WHERE user_id = $1 AND revoked_at IS NULL AND id <> $2
       RETURNING id`,
      [req.user.id, currentSid]
    )
    const io = req.app.get('io')
    for (const r of rows) kickSockets(io, r.id)
    return res.json({ success: true, data: { revoked_count: rows.length } })
  } catch (err) {
    console.error('deleteAllOtherSessions error:', err)
    return res.status(500).json({ success: false, error: 'Server error' })
  }
}

module.exports = { getSessions, deleteSession, deleteAllOtherSessions }
