import { createContext, useContext, useEffect, useRef, useState } from 'react'
import { io } from 'socket.io-client'
import { useAuth } from './AuthContext'
import api from '../api/axios'

const SocketContext = createContext(null)

export function SocketProvider({ children }) {
  const { user, logout } = useAuth()
  const socketRef = useRef(null)
  const [onlineUsers, setOnlineUsers] = useState(new Set())
  // Incremented each time the socket successfully reconnects after a drop.
  // Consumers (e.g. Chats) watch this to trigger gap-recovery fetches.
  const [reconnectAt, setReconnectAt] = useState(null)

  useEffect(() => {
    const token = localStorage.getItem('token')
    if (!user || !token) return

    const socket = io(import.meta.env.VITE_API_URL, {
      auth: { token },
      // Try WebSocket first; fall back to long-polling if the upgrade
      // fails. WS is the right transport for chat — lower latency, no
      // periodic-poll overhead — but on misconfigured reverse proxies
      // (nginx without `Upgrade` / `Connection: upgrade`, Cloudflare
      // free-tier routes with WS disabled) the upgrade silently fails
      // with "WebSocket is closed before the connection is established"
      // and the app sits there with no realtime. Polling lets it limp
      // along until the proxy is fixed, instead of hard-failing.
      transports: ['websocket', 'polling'],
      path: '/socket.io',
      pingInterval: 25000,
      pingTimeout:  20000,
    })

    socketRef.current = socket

    // ── Auth recovery ─────────────────────────────────────────────────────
    // Fires when the server rejects the handshake (e.g. after a 15-minute
    // access token expiry and a reconnect attempt).
    socket.on('connect_error', async (err) => {
      if (err.message !== 'Authentication error') return

      // Case 1: the HTTP interceptor already refreshed the token silently.
      const freshToken = localStorage.getItem('token')
      if (freshToken && freshToken !== socket.auth.token) {
        socket.auth.token = freshToken
        socket.connect()
        return
      }

      // Case 2: token not yet refreshed — do it ourselves then reconnect.
      try {
        const { data } = await api.post('/api/auth/refresh')
        const newToken = data.data.token
        localStorage.setItem('token', newToken)
        socket.auth.token = newToken
        socket.connect()
      } catch (refreshErr) {
        // Only log out when the server actually invalidated the
        // session (refresh returned 401/403). A network error /
        // timeout during the refresh round-trip is transient — the
        // user just toggled VPN or jumped between Wi-Fi and cell —
        // and socket.io's own reconnection loop will keep retrying.
        // Forcing a logout here is what made every VPN switch on
        // mobile feel like the app had kicked the user out.
        const status = refreshErr.response?.status
        if (status === 401 || status === 403) {
          localStorage.removeItem('token')
          logout()
          window.location.href = '/login'
        }
      }
    })

    // ── Reconnect tracking ────────────────────────────────────────────────
    // We need to distinguish the first connect from subsequent ones so we
    // don't trigger gap-recovery on cold boot.
    let didDisconnect = false

    socket.on('disconnect', () => {
      didDisconnect = true
    })

    socket.on('connect', () => {
      if (didDisconnect) {
        didDisconnect = false
        setReconnectAt(Date.now())
      }
    })

    // ── App-level events ──────────────────────────────────────────────────
    // Initial snapshot — server sends this right after connection.
    // Normalize every id to a string so consumers can lookup with
    // `onlineUsers.has(String(id))` without type mismatch. Previously the
    // snapshot arrived as numbers while deltas came through another code
    // path that strings them, which made online look sticky/broken after
    // typing events.
    socket.on('online_users', ({ userIds }) => {
      setOnlineUsers(new Set((userIds || []).map(String)))
    })

    socket.on('user_online', ({ userId }) => {
      setOnlineUsers(prev => new Set([...prev, String(userId)]))
    })

    socket.on('user_offline', ({ userId }) => {
      setOnlineUsers(prev => {
        const next = new Set(prev)
        next.delete(String(userId))
        return next
      })
    })

    socket.on('force_logout', () => {
      socket.disconnect()
      logout()
      window.location.replace('/login')
    })

    return () => {
      socket.disconnect()
      socketRef.current = null
    }
  }, [user])

  return (
    <SocketContext.Provider value={{ socket: socketRef.current, onlineUsers, reconnectAt }}>
      {children}
    </SocketContext.Provider>
  )
}

export function useSocket() {
  return useContext(SocketContext)
}
