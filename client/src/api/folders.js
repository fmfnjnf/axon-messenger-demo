import api from './axios'

// Telegram-style folders — user-defined groupings of chats and channels
// that render as swipeable tabs above the chat list.
//
// Payload shape (returned by every endpoint except delete):
//   { id, name, icon, color, sort_order, created_at, updated_at,
//     chat_ids:    [int],
//     channel_ids: [int] }
//
// On create / update, chat_ids and channel_ids are the INTENDED FULL
// MEMBERSHIP — the server replaces the junction rows atomically. Omit
// either array to leave that side untouched.

export const apiGetFolders    = ()               => api.get('/api/folders')
export const apiCreateFolder  = (data)           => api.post('/api/folders', data)
export const apiUpdateFolder  = (id, data)       => api.put(`/api/folders/${id}`, data)
export const apiDeleteFolder  = (id)             => api.delete(`/api/folders/${id}`)
