// Stable sort for the raw `chats` list. Used by in-place mutations
// like incoming socket updates so the list order stays consistent
// with what the backend would return on a fresh fetch.
//
// Order: Saved Messages first → user-pinned chats by pin_order DESC →
// everything else by latest activity. Keeping this consistent with
// the backend's ORDER BY prevents a "new message from X pushes your
// pinned chat below it" regression after socket events.
export function sortChats(list) {
  return [...list].sort((a, b) => {
    if (a.is_self_chat && !b.is_self_chat) return -1
    if (!a.is_self_chat && b.is_self_chat) return 1
    const aPin = Number(a.pin_order) || 0
    const bPin = Number(b.pin_order) || 0
    if (aPin !== bPin) return bPin - aPin
    const tA = a.last_message_at ? new Date(a.last_message_at).getTime() : new Date(a.created_at || 0).getTime()
    const tB = b.last_message_at ? new Date(b.last_message_at).getTime() : new Date(b.created_at || 0).getTime()
    return tB - tA
  })
}
