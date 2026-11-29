import { createContext, useContext, useState, useEffect, useCallback } from 'react'
import { apiGetMe } from '../api/users'
import { apiLogout as apiLogoutCall } from '../api/auth'

const AuthContext = createContext(null)

// Cached snapshot of the last-known user, so we can boot the
// logged-in shell instantly on cold start instead of waiting for
// /api/users/me to come back. Critical on mobile, where toggling
// VPN or switching cell→wifi can leave the first request stalling
// for 10–30 seconds after the app reopens.
const USER_CACHE_KEY = 'user_cache'

function readCachedUser() {
  try {
    const raw = localStorage.getItem(USER_CACHE_KEY)
    return raw ? JSON.parse(raw) : null
  } catch {
    return null
  }
}

function writeCachedUser(user) {
  try {
    if (user) localStorage.setItem(USER_CACHE_KEY, JSON.stringify(user))
    else      localStorage.removeItem(USER_CACHE_KEY)
  } catch {
    /* quota / privacy mode — non-fatal, just skip caching */
  }
}

export function AuthProvider({ children }) {
  // Optimistic hydration. If we have both a token and a cached user
  // snapshot, render the app immediately and refresh /api/users/me
  // in the background. Without this, every cold open under a slow
  // or switching network used to show a blank shell while the
  // request crawled — and any timeout / transient error during the
  // wait would log the user out (the old `.catch(() => removeItem)`
  // didn't distinguish "your session is dead" from "I can't reach
  // the server right now").
  const [user, setUser] = useState(() => {
    const token = localStorage.getItem('token')
    if (!token) {
      // Drop a stale cache that has no token to back it.
      writeCachedUser(null)
      return null
    }
    return readCachedUser()
  })

  // The loading gate only blocks the UI when we have a token but no
  // cache to render — i.e. true cold start. With a cache, the app
  // is already usable; the background refresh just freshens the data.
  const [loading, setLoading] = useState(() => {
    const token = localStorage.getItem('token')
    if (!token) return false
    return !readCachedUser()
  })

  useEffect(() => {
    // No token → nothing to refresh. Initial `loading` is already
    // false in that branch, so don't trigger an extra render.
    const token = localStorage.getItem('token')
    if (!token) return
    let cancelled = false
    apiGetMe()
      .then(res => {
        if (cancelled) return
        const fresh = res.data.data
        setUser(fresh)
        writeCachedUser(fresh)
      })
      .catch(err => {
        if (cancelled) return
        // Only treat the session as dead when the server explicitly
        // says so. The axios interceptor already handles 401-after-
        // failed-refresh by clearing the token and redirecting to
        // /login; here we just sync the in-memory state with that.
        // Anything else (network error, axios timeout, 5xx) is
        // transient — keep the cached user logged in optimistically
        // so a flaky network doesn't masquerade as a forced logout.
        const status = err.response?.status
        if (status === 401 || status === 403) {
          writeCachedUser(null)
          setUser(null)
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => { cancelled = true }
  }, [])

  // Wrap setUser so external callers (Settings.jsx — profile edits,
  // avatar swap, etc.) keep the cache in sync without each callsite
  // having to remember to do it.
  const setUserAndCache = useCallback((next) => {
    setUser(prev => {
      const value = typeof next === 'function' ? next(prev) : next
      writeCachedUser(value)
      return value
    })
  }, [])

  const login = (token, userData) => {
    localStorage.setItem('token', token)
    writeCachedUser(userData)
    setUser(userData)
  }

  const logout = async () => {
    try { await apiLogoutCall() } catch { /* ignore — cookie cleared server-side best-effort */ }
    localStorage.removeItem('token')
    writeCachedUser(null)
    setUser(null)
  }

  return (
    <AuthContext.Provider value={{ user, setUser: setUserAndCache, loading, login, logout }}>
      {children}
    </AuthContext.Provider>
  )
}

export function useAuth() {
  return useContext(AuthContext)
}
