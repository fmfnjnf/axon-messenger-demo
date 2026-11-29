import api from './axios'

// Server endpoint fetches og:title / og:description / og:image for the
// given URL, with caching + SSRF protection. See
// server/controllers/linkPreviewController.js.
//
// Response shape (success):
//   { success: true, data: { title, description, image, site_name } }
export const apiGetLinkPreview = (url) =>
  api.get('/api/link-preview', { params: { url } })
