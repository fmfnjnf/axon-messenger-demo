// ── Push helpers ────────────────────────────────────────────────────────────
// Small predicates used by controllers to decide whether a Web Push is still
// needed at send time. The key intuition: if any of the recipient's live
// sockets is currently in the chat/channel room, they're seeing the message
// in real time already, so an OS notification would duplicate the alert.

/**
 * Is any of this user's connected sockets currently a member of `roomName`?
 * Socket.io rooms mirror the app's "user is watching this chat" state via
 * `join_chat` / `leave_chat`, so this doubles as an "active chat" check
 * without needing a parallel tracking map.
 *
 * Falls through to `false` (i.e. "send the push") for any edge case —
 * missing map, stale socket refs, etc. — so we err on the side of delivery.
 */
function isUserWatchingRoom(io, onlineUsers, userId, roomName) {
  if (!io || !onlineUsers) return false
  const sockIds = onlineUsers.get(userId)
  if (!sockIds || sockIds.size === 0) return false
  for (const sid of sockIds) {
    const sock = io.sockets.sockets.get(sid)
    if (sock && sock.rooms.has(roomName)) return true
  }
  return false
}

module.exports = { isUserWatchingRoom }
