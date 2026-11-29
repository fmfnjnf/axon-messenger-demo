import api from './axios'

/**
 * Uploads a photo (chat photo, avatar, etc.) to the server.
 * Returns the relative path, e.g. "/uploads/photo_123.jpg".
 * Callers should prefix with BASE_URL for use in <img src>.
 */
export async function uploadPhoto(file) {
  const form = new FormData()
  form.append('photo', file)
  const res = await api.post('/api/files/upload', form)
  return res.data.data.url
}

/**
 * Fetches a file from the authenticated endpoint and triggers a browser
 * download. Works for both images and voice messages.
 *
 * @param {string} relativePath  e.g. "/uploads/msg_123.jpg"
 * @param {string} [suggestedName]  optional override for the saved filename
 */
export async function downloadFile(relativePath, suggestedName) {
  const filename = relativePath.split('/').pop()
  const res = await api.get(
    `/api/files/${encodeURIComponent(filename)}?download=true`,
    { responseType: 'blob' }
  )
  const url = URL.createObjectURL(res.data)
  const a   = document.createElement('a')
  a.href     = url
  a.download = suggestedName || filename
  // Must be in the DOM for Firefox to honour the download attribute
  document.body.appendChild(a)
  a.click()
  document.body.removeChild(a)
  URL.revokeObjectURL(url)
}
