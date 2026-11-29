import api from './axios'

export const apiGetMyChannels  = ()           => api.get('/api/channels/my')
export const apiSearchChannels = (q)          => api.get(`/api/channels/search?q=${encodeURIComponent(q)}`)
export const apiGetChannel     = (id)         => api.get(`/api/channels/${id}`)
export const apiCreateChannel  = (data)       => api.post('/api/channels', data)
export const apiSubscribe      = (id)         => api.post(`/api/channels/${id}/subscribe`)
export const apiUnsubscribe    = (id)         => api.delete(`/api/channels/${id}/unsubscribe`)
export const apiGetPosts       = (id)         => api.get(`/api/channels/${id}/posts`)
export const apiGetPost        = (channelId, postId) => api.get(`/api/channels/${channelId}/posts/${postId}`)
export const apiCreatePost     = (id, formData)=> api.post(`/api/channels/${id}/posts`, formData, { headers: { 'Content-Type': undefined } })
// Voice POST (not chat) — multipart form with `voice`, `duration`, `waveform`.
export const apiSendChannelVoice = (id, formData) => api.post(`/api/channels/${id}/voice`, formData, { headers: { 'Content-Type': undefined } })
export const apiDeletePost     = (channelId, postId) => api.delete(`/api/channels/${channelId}/posts/${postId}`)
export const apiEditPost       = (channelId, postId, content) => api.patch(`/api/channels/${channelId}/posts/${postId}`, { content })
export const apiDeleteChannel  = (id)                => api.delete(`/api/channels/${id}`)
export const apiMuteChannel    = (id, minutes)       => api.post(`/api/channels/${id}/mute`, { minutes })

// ── Channel settings ─────────────────────────────────────────────────────────
export const apiUpdateChannel        = (id, data)       => api.patch(`/api/channels/${id}`, data)
export const apiListSubscribers      = (id)             => api.get(`/api/channels/${id}/subscribers`)
export const apiListModerators       = (id)             => api.get(`/api/channels/${id}/moderators`)
export const apiAddModerator         = (id, userId)     => api.post(`/api/channels/${id}/moderators/${userId}`)
export const apiRemoveModerator      = (id, userId)     => api.delete(`/api/channels/${id}/moderators/${userId}`)
export const apiListBanned           = (id)             => api.get(`/api/channels/${id}/bans`)
export const apiBanUser              = (id, userId, reason) => api.post(`/api/channels/${id}/ban/${userId}`, { reason })
export const apiUnbanUser            = (id, userId)     => api.delete(`/api/channels/${id}/ban/${userId}`)
export const apiGenerateInviteToken  = (id)             => api.post(`/api/channels/${id}/invite`)
export const apiRevokeInviteToken    = (id)             => api.delete(`/api/channels/${id}/invite`)
export const apiJoinByInviteToken    = (token)          => api.post(`/api/channels/invite/${token}/join`)
export const apiGetChannelStats      = (id)             => api.get(`/api/channels/${id}/stats`)

// ── Shared Media — photos/videos, files, links posted in the channel ────────
// type: 'photo' | 'file' | 'link'. cursor: last id from previous page, or null
// for the first page. Returns { data, nextCursor }.
export const apiGetChannelMedia = (id, type, cursor = null, limit = 30) =>
  api.get(`/api/channels/${id}/media`, { params: { type, limit, ...(cursor ? { cursor } : {}) } })
