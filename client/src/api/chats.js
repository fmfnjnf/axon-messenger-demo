import api from './axios'

export const apiGetChats           = ()                    => api.get('/api/chats')
export const apiCreateChat         = (data)                => api.post('/api/chats', data)
export const apiGetChat            = (id)                  => api.get(`/api/chats/${id}`)
export const apiUpdateChat         = (id, data)            => api.put(`/api/chats/${id}`, data)
export const apiAddMember          = (id, user_id)         => api.post(`/api/chats/${id}/members`, { user_id })
export const apiLeaveChat          = (id)                  => api.delete(`/api/chats/${id}/leave`)
export const apiDeleteChat         = (id)                  => api.delete(`/api/chats/${id}/delete`)
export const apiGetSavedMessages   = ()                    => api.get('/api/chats/saved')
export const apiStartDm            = (userId)              => api.post(`/api/chats/dm/${userId}`)

export const apiGetBlockStatus     = (id)                  => api.get(`/api/chats/${id}/block-status`)

// ── Member management ────────────────────────────────────────────────────────
export const apiGetChatMembers     = (id)                  => api.get(`/api/chats/${id}/members`)
export const apiKickMember         = (id, userId)          => api.delete(`/api/chats/${id}/members/${userId}`)
export const apiUpdateMemberRole   = (id, userId, role)    => api.patch(`/api/chats/${id}/members/${userId}/role`, { role })
export const apiToggleChatMute     = (id, userId)          => api.patch(`/api/chats/${id}/members/${userId}/mute`)
export const apiMuteChat           = (id, minutes)         => api.post(`/api/chats/${id}/mute`, { minutes })

// ── Shared Media + clear-history ────────────────────────────────────────────
// Same contract as apiGetChannelMedia: cursor is the id of the last row from
// the previous page, or null for the first page.
export const apiGetChatMedia = (id, type, cursor = null, limit = 30) =>
  api.get(`/api/chats/${id}/media`, { params: { type, limit, ...(cursor ? { cursor } : {}) } })

export const apiClearChatHistory = (id) =>
  api.delete(`/api/chats/${id}/history`)

// Pin management moved to api/pins.js (apiPinItem / apiUnpinItem /
// apiReorderPins). That layer is polymorphic — the same three calls
// handle chats AND channels — so nothing chat-specific lives here
// anymore.
