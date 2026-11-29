import axios from 'axios'

// Fallback to empty string (same-origin) when VITE_API_URL isn't injected
// at build time. Without this, `${BASE_URL}/api/files/public/...` template-
// concatenated in resolveAvatarUrl produced the literal string "undefined/api/..."
// which the browser then resolved RELATIVE to the current page — so the
// hardcoded /api/ nginx location was bypassed and the SPA fallback served
// index.html as the avatar response. Same-origin is the natural production
// default when frontend + backend share a domain (axon.example.test behind nginx).
export const BASE_URL = import.meta.env.VITE_API_URL || ''

const api = axios.create({
  baseURL: BASE_URL,
  withCredentials: true, // send the HttpOnly refresh_token cookie on every request
  // Cap requests at 30s. Without a timeout the browser hangs as long
  // as the OS allows (TCP retries can stretch into minutes), which
  // matters under a VPN/network switch: a single stalled /api/users/me
  // used to leave the boot sequence frozen indefinitely, and any
  // user who gave up and closed the tab would be greeted by the
  // logout path (the catch in AuthContext blindly cleared the token).
  // 30s is well beyond legitimate slow paths but short enough that a
  // wedged route produces a recoverable error instead of a wedged UI.
  timeout: 30000,
})

api.interceptors.request.use(config => {
  const token = localStorage.getItem('token')
  if (token) config.headers.Authorization = `Bearer ${token}`
  // FormData uploads (avatar, chat photos, voice messages, video
  // notes) and blob downloads can legitimately take much longer than
  // a JSON RPC over a slow uplink; let them run without the global
  // 30s cap so we don't truncate a 90-second voice upload at 30s.
  if (config.data instanceof FormData || config.responseType === 'blob') {
    config.timeout = 0
  }
  return config
})

// ── Silent refresh interceptor ────────────────────────────────────────────────
// When the server returns 401, attempt one silent token refresh using the
// HttpOnly cookie. Queue any concurrent requests that also fail with 401 so
// they all resolve after a single refresh round-trip instead of each trying
// to refresh independently.

let isRefreshing = false
let failedQueue = []

const processQueue = (error, token = null) => {
  failedQueue.forEach(({ resolve, reject }) => {
    if (error) reject(error)
    else resolve(token)
  })
  failedQueue = []
}

api.interceptors.response.use(
  res => res,
  async err => {
    const original = err.config

    // Don't intercept the refresh endpoint itself — that would loop forever.
    // Also skip requests that already retried once.
    if (
      err.response?.status !== 401 ||
      original._retry ||
      original.url === '/api/auth/refresh'
    ) {
      return Promise.reject(err)
    }

    if (isRefreshing) {
      // Another refresh is already in flight — queue this request.
      return new Promise((resolve, reject) => {
        failedQueue.push({ resolve, reject })
      }).then(token => {
        original.headers.Authorization = `Bearer ${token}`
        return api(original)
      })
    }

    original._retry = true
    isRefreshing = true

    try {
      const { data } = await api.post('/api/auth/refresh')
      const newToken = data.data.token
      localStorage.setItem('token', newToken)
      api.defaults.headers.common.Authorization = `Bearer ${newToken}`
      processQueue(null, newToken)
      original.headers.Authorization = `Bearer ${newToken}`
      return api(original)
    } catch (refreshErr) {
      processQueue(refreshErr, null)
      // Distinguish "refresh token is invalid" (server explicitly said
      // 401/403) from "refresh request never reached the server" (network
      // error, axios timeout, 5xx). Only the former means the session is
      // actually dead; the latter is transient and must NOT log the user
      // out — users on mobile were getting bounced to /login every time
      // they toggled VPN, because the in-flight refresh stalled on the
      // old route and rejected before the new route stabilized. Surface
      // the error to the caller instead; socket.io reconnects and the
      // next user-initiated request will try again once the network
      // settles.
      const status = refreshErr.response?.status
      if (status === 401 || status === 403) {
        localStorage.removeItem('token')
        window.location.href = '/login'
      }
      return Promise.reject(refreshErr)
    } finally {
      isRefreshing = false
    }
  }
)

export default api
