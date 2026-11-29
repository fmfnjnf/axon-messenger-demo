import api from './axios'

// Scheduled messages — long-press "Send later" queue.
//
// Mirrors the /api/messages/ shape: apiScheduleMessage accepts a plain
// object for text-only sends or a FormData for multipart (image attach).
// apiListScheduled can be scoped to a single chat or left global to
// populate the top-level "Scheduled" pane.

export const apiScheduleMessage = (payload) => {
  // FormData hits the multipart branch on the server; plain JSON hits
  // the JSON parser. `Content-Type: undefined` lets axios set the
  // multipart boundary itself when FormData is passed.
  if (typeof FormData !== 'undefined' && payload instanceof FormData) {
    return api.post('/api/messages/scheduled', payload, {
      headers: { 'Content-Type': undefined },
    })
  }
  return api.post('/api/messages/scheduled', payload)
}

export const apiListScheduled = (chatId) =>
  api.get('/api/messages/scheduled', { params: chatId ? { chat_id: chatId } : {} })

export const apiCancelScheduled = (id) =>
  api.delete(`/api/messages/scheduled/${id}`)
