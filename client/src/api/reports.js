import api from './axios'

// `category` is the structured taxonomy key — backend uses it to
// route to the high-priority queue and to lower the auto-hide
// threshold for sensitive categories (csam, terrorism, drugs,
// extremism, doxxing). `reason` stays as user-supplied free text.
export const apiCreateReport = (target_type, target_id, reason, category = null) =>
  api.post('/api/moderation/reports', { target_type, target_id, reason, category })
