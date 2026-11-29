import { useState, useEffect, useRef } from 'react'

/**
 * Listens for spam_warning and user_muted socket events.
 *
 * Returns:
 *   isMuted       – true while the auto-mute is in effect
 *   muteExpiresAt – Date when the mute lifts (or null)
 *   warning       – { message, severity, duration_minutes? } | null
 *   clearWarning  – call to dismiss a transient warning toast
 */
export function useMuteStatus(socket) {
  const [isMuted,       setIsMuted]       = useState(false)
  const [muteExpiresAt, setMuteExpiresAt] = useState(null)
  const [warning,       setWarning]       = useState(null)
  const timerRef = useRef(null)

  useEffect(() => {
    if (!socket) return

    const handleSpamWarning = ({ message, severity }) => {
      setWarning({ message, severity })
    }

    const handleUserMuted = ({ muted_until, reason, duration_minutes }) => {
      const expiry = new Date(muted_until)
      setIsMuted(true)
      setMuteExpiresAt(expiry)
      setWarning({ message: reason, severity: 'mute', duration_minutes })

      // Auto-lift mute state when the server-set expiry is reached
      clearTimeout(timerRef.current)
      const ms = expiry - Date.now()
      if (ms > 0) {
        timerRef.current = setTimeout(() => {
          setIsMuted(false)
          setMuteExpiresAt(null)
          setWarning(null)
        }, ms)
      }
    }

    socket.on('spam_warning', handleSpamWarning)
    socket.on('user_muted',   handleUserMuted)

    return () => {
      socket.off('spam_warning', handleSpamWarning)
      socket.off('user_muted',   handleUserMuted)
    }
  }, [socket])

  // Clean up the expiry timer on unmount
  useEffect(() => () => clearTimeout(timerRef.current), [])

  const clearWarning = () => {
    // Only allow dismissing non-mute warnings; mutes clear automatically
    setWarning(prev => (prev?.severity === 'mute' ? prev : null))
  }

  return { isMuted, muteExpiresAt, warning, clearWarning }
}
