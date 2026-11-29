import { useState, useEffect } from 'react'
import api from '../api/axios'

/**
 * Fetches a file from /api/files/:filename using the authenticated axios
 * instance and returns a local blob URL safe to pass to <img src> or
 * new Audio(). Cleans up the object URL on unmount or path change.
 *
 * - Blob URLs (optimistic voice messages) are passed through as-is.
 * - null / undefined resolves immediately with blobUrl = null.
 */
export function useFileBlob(relativePath) {
  const [blobUrl, setBlobUrl] = useState(null)
  const [loading, setLoading] = useState(false)
  const [error,   setError]   = useState(false)

  useEffect(() => {
    if (!relativePath) return

    // Already a blob: URL (optimistic upload) — use directly, no fetch needed
    if (relativePath.startsWith('blob:')) {
      setBlobUrl(relativePath)
      return
    }

    const filename = relativePath.split('/').pop()
    let objectUrl  = null
    let mounted    = true

    setLoading(true)
    setError(false)
    setBlobUrl(null)

    api.get(`/api/files/${encodeURIComponent(filename)}`, { responseType: 'blob' })
      .then(res => {
        if (!mounted) return
        objectUrl = URL.createObjectURL(res.data)
        setBlobUrl(objectUrl)
      })
      .catch(() => {
        if (mounted) setError(true)
      })
      .finally(() => {
        if (mounted) setLoading(false)
      })

    return () => {
      mounted = false
      if (objectUrl) {
        // Defer revoke by one tick so any <video>/<audio> element still
        // using this URL has time to detach from the DOM first. Revoking
        // in the same tick triggers a harmless-but-noisy
        // `net::ERR_FILE_NOT_FOUND blob:…` in the console when media
        // bubbles unmount during chat switches.
        const urlToRevoke = objectUrl
        setTimeout(() => URL.revokeObjectURL(urlToRevoke), 0)
      }
    }
  }, [relativePath])

  return { blobUrl, loading, error }
}
