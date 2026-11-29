import api from './axios'

// Cross-chat media aggregation for the global-search discovery panel.
// Both endpoints are cursor-paginated by created_at — pass the oldest
// timestamp from the previous page as `before` to load older entries
// without OFFSET drift.

export const apiGetMediaPhotos = (params = {}) =>
  api.get('/api/media/photos', { params })

export const apiGetMediaLinks = (params = {}) =>
  api.get('/api/media/links', { params })
