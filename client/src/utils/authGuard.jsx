import { Navigate } from 'react-router-dom'
import { useAuth } from '../context/AuthContext'

/**
 * Wraps admin routes. Redirects to / if:
 *   - Not authenticated (no user)
 *   - User role is not 'admin' or 'moderator'
 *
 * Shows nothing while auth state is still loading (avoids flash-redirect).
 * The backend still enforces role on every request — this is UX-only protection.
 */
export function AdminGuard({ children }) {
  const { user, loading } = useAuth()

  if (loading) return null

  if (!user) return <Navigate to="/login" replace />

  if (user.role !== 'admin' && user.role !== 'moderator') {
    return <Navigate to="/" replace />
  }

  return children
}
