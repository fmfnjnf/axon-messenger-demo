import api from './axios'

export const apiGetChannelChatInfo     = (channelId)         => api.get(`/api/channels/${channelId}/chat`)
export const apiGetChannelChatMessages = (channelId, params) => api.get(`/api/channels/${channelId}/chat/messages`, { params })
export const apiSendChannelChatMessage = (channelId, content)=> api.post(`/api/channels/${channelId}/chat/messages`, { content })
export const apiGetChannelChatMembers  = (channelId)         => api.get(`/api/channels/${channelId}/chat/members`)
export const apiSearchChannelChatMessages = (channelId, q)   => api.get(`/api/channels/${channelId}/chat/messages/search`, { params: { q } })

export const apiSendChannelChatVoice = (channelId, formData) =>
  api.post(`/api/channels/${channelId}/chat/voice`, formData, { headers: { 'Content-Type': undefined } })

export const apiSendChannelChatVideoNote = (channelId, formData) =>
  api.post(`/api/channels/${channelId}/chat/video-note`, formData, { headers: { 'Content-Type': undefined } })

// Author-edit (PATCH): only the message owner can hit this, and only
// for text messages. Server stamps is_edited=true + edited_at and
// emits a channel_chat_message_updated socket event for other
// viewers in the same chat.
export const apiEditChannelChatMessage = (channelId, messageId, content) =>
  api.patch(`/api/channels/${channelId}/chat/messages/${messageId}`, { content })
