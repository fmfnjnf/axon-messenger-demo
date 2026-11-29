import api from './axios'

// page/offset is kept for initial load + anchor-deeplink, beforeId is for
// the cursor-based "load older" pagination triggered by scrolling to the
// top of the chat, afterId is the symmetric "load newer" cursor needed
// after a search/anchor jump (the loaded slice doesn't reach the live
// tail and the user has to be able to scroll back down to it).
// Only one of anchorId / beforeId / afterId should be set per call.
export const apiGetMessages = (chatId, page = 1, limit = 30, anchorId = null, beforeId = null, afterId = null) =>
  api.get(`/api/messages/${chatId}`, { params: {
    page,
    limit,
    ...(anchorId ? { anchor_id: anchorId } : {}),
    ...(beforeId ? { before_id: beforeId } : {}),
    ...(afterId  ? { after_id:  afterId  } : {}),
  } })

// Distinct calendar dates that have at least one message in this chat,
// regardless of whether those messages have been paginated into the
// client yet. Used by ActivityCalendar so the dotted "has messages"
// markers reflect the FULL chat history, not just the loaded slice.
// `tz` is the IANA timezone name from the browser so day-buckets line
// up with the user's local "today" rather than UTC.
export const apiGetActiveDays = (chatId, tz) =>
  api.get(`/api/messages/${chatId}/active-days`, { params: { tz } })

// apiSendMessage — second arg lets callers hook into upload progress
// so the composer can render a progress bar during large uploads.
// axios passes { loaded, total } to onUploadProgress; callers usually
// want a percent and so compute it inside their handler.
export const apiSendMessage = (data, { onUploadProgress } = {}) => {
  const isForm = data instanceof FormData
  const config = {
    ...(isForm ? { headers: { 'Content-Type': undefined } } : {}),
    ...(onUploadProgress ? { onUploadProgress } : {}),
  }
  return api.post('/api/messages', data, config)
}

export const apiSendVoiceMessage = (formData) =>
  api.post('/api/messages/voice', formData, { headers: { 'Content-Type': undefined } })

/** @deprecated use apiDeleteMessageForMe / apiDeleteMessageForAll */
export const apiDeleteMessage = (messageId) =>
  api.delete(`/api/messages/${messageId}`, { params: { forEveryone: true } })

/** Hide this message only for the current user. */
export const apiDeleteMessageForMe = (messageId) =>
  api.delete(`/api/messages/${messageId}`, { params: { forEveryone: false } })

/** Soft-delete this message for all participants (sender only). */
export const apiDeleteMessageForAll = (messageId) =>
  api.delete(`/api/messages/${messageId}`, { params: { forEveryone: true } })

export const apiSearchMessages = (q, chatId) =>
  api.get('/api/search/messages', { params: { q, ...(chatId ? { chatId } : {}) } })

export const apiSearchChatMessages = (chatId, q) =>
  api.get(`/api/messages/${chatId}/search`, { params: { q } })

export const apiForwardMessage = (data) =>
  api.post('/api/messages/forward', data)

export const apiEditMessage = (messageId, content) =>
  api.patch(`/api/messages/${messageId}`, { content })

export const apiSendVideoNote = (formData) =>
  api.post('/api/messages/video-note', formData, { headers: { 'Content-Type': undefined } })

export const apiSendChannelVideoNote = (channelId, formData) =>
  api.post(`/api/channels/${channelId}/video-note`, formData, { headers: { 'Content-Type': undefined } })
