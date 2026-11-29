import api from '../api/axios'

// ── Admin: stats + user management ───────────────────────────────────────────

export const adminGetStats = () =>
  api.get('/api/admin/stats')

// Live snapshot of the server-side video-note transcoder queue. Cheap
// (~1 ms on the server, no DB hit) — safe to poll from the dashboard.
export const adminGetVideoTranscoderStats = () =>
  api.get('/api/admin/video-transcoder/stats')

export const adminGetUsers = ({ q, role, page = 1, limit = 20 } = {}) =>
  api.get('/api/admin/users', { params: { q, role, page, limit } })

export const adminSetRole = (userId, role) =>
  api.put(`/api/admin/users/${userId}/role`, { role })

export const adminBanUser = (userId, reason) =>
  api.post(`/api/admin/users/${userId}/ban`, { reason })

export const adminUnbanUser = (userId) =>
  api.delete(`/api/admin/users/${userId}/ban`)

// ── Moderation: reports + content + mutes ────────────────────────────────────

export const moderationGetReports = ({ status, page = 1, limit = 20 } = {}) =>
  api.get('/api/moderation/reports', { params: { status, page, limit } })

export const moderationReviewReport = (reportId, status, action_taken) =>
  api.put(`/api/moderation/reports/${reportId}`, { status, action_taken })

export const moderationDeleteMessage = (messageId) =>
  api.delete(`/api/moderation/messages/${messageId}`)

export const moderationDeletePost = (postId) =>
  api.delete(`/api/moderation/posts/${postId}`)

export const moderationMuteUser = (userId, duration_minutes, reason) =>
  api.post(`/api/moderation/users/${userId}/mute`, { duration_minutes, reason })

export const moderationUnmuteUser = (userId) =>
  api.delete(`/api/moderation/users/${userId}/mute`)

// Adds the perceptual hash of a message/post image to the known-bad
// bank AND soft-deletes the source. Subsequent uploads with a near-
// identical hash get auto-blocked at the safety pipeline.
// payload: { messageId | postId, category, reason?, source? }
export const moderationHashAsBad = (payload) =>
  api.post('/api/moderation/hash-as-bad', payload)
