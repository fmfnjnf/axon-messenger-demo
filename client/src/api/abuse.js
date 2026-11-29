import api from './axios'

// Public abuse report — does not require authentication.
// Returns { ticket_id, created_at } on success.
export const apiSubmitAbuseReport = (payload) =>
  api.post('/api/abuse', payload)
