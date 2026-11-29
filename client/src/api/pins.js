import api from './axios'

// ── User sidebar pins (chats + channels) ─────────────────────────────────────
// Unified pin model backed by the server's user_pins table (migration 032).
// Replaces the old chat-only apiPinChat/apiUnpinChat/apiReorderPins that
// used to live in api/chats.js.
//
//   kind:  'chat' | 'channel'
//   items: [{ kind, id }, ...]  — topmost first
export const apiPinItem     = (kind, id) => api.post  (`/api/pins/${kind}/${id}`)
export const apiUnpinItem   = (kind, id) => api.delete(`/api/pins/${kind}/${id}`)
export const apiReorderPins = (items)    => api.patch ('/api/pins/reorder', { items })

// ── Chat / Group messages ─────────────────────────────────────────────────────
export const apiPinMessage        = (chatId, messageId) => api.post(`/api/messages/${chatId}/pin/${messageId}`)
export const apiUnpinMessage      = (chatId, messageId) => api.delete(`/api/messages/${chatId}/pin/${messageId}`)
export const apiUnpinAllMessages  = (chatId)            => api.delete(`/api/messages/${chatId}/pins`)
export const apiGetPinnedMessages = (chatId)            => api.get(`/api/messages/${chatId}/pinned`)

// ── Channel posts ─────────────────────────────────────────────────────────────
export const apiPinPost        = (channelId, postId) => api.post(`/api/channels/${channelId}/posts/${postId}/pin`)
export const apiUnpinPost      = (channelId, postId) => api.delete(`/api/channels/${channelId}/posts/${postId}/pin`)
export const apiUnpinAllPosts  = (channelId)         => api.delete(`/api/channels/${channelId}/pinned-posts`)
export const apiGetPinnedPosts = (channelId)         => api.get(`/api/channels/${channelId}/pinned-posts`)

// ── Channel chat messages ─────────────────────────────────────────────────────
export const apiPinChannelChatMessage           = (channelId, messageId) => api.post(`/api/channels/${channelId}/chat/messages/${messageId}/pin`)
export const apiUnpinChannelChatMessage         = (channelId, messageId) => api.delete(`/api/channels/${channelId}/chat/messages/${messageId}/pin`)
export const apiUnpinAllChannelChatMessages     = (channelId)            => api.delete(`/api/channels/${channelId}/chat/pins`)
export const apiGetPinnedChannelChatMessages    = (channelId)            => api.get(`/api/channels/${channelId}/chat/pinned`)

// ── Channel chat moderation ───────────────────────────────────────────────────
export const apiSetChannelChatMemberRole  = (channelId, userId, role)    => api.patch(`/api/channels/${channelId}/chat/members/${userId}/role`, { role })
export const apiKickFromChannelChat       = (channelId, userId)           => api.delete(`/api/channels/${channelId}/chat/members/${userId}`)
export const apiRemoveFromChannel         = (channelId, userId)           => api.delete(`/api/channels/${channelId}/subscribers/${userId}`)
export const apiMuteInChannelChat         = (channelId, userId, minutes)  => api.patch(`/api/channels/${channelId}/chat/members/${userId}/mute`, { minutes })
export const apiModeratorDeleteMessage    = (channelId, messageId)        => api.delete(`/api/channels/${channelId}/chat/messages/${messageId}`)
