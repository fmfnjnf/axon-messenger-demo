import { useState, useEffect } from 'react'
import { motion } from 'framer-motion'
import { useNavigate, useLocation } from 'react-router-dom'
import { useAuth } from '../context/AuthContext'
import { resolveAvatarUrl, avatarClass } from '../utils/avatar'
import BrandMark from './BrandMark'

// ── Profile button — exported so callers can slot it into MobileAppBar ───
export function MobileProfileButton() {
  const { user } = useAuth()
  const navigate  = useNavigate()
  const [avatarError, setAvatarError] = useState(false)
  const initials  = (user?.full_name || '?')
    .split(' ').map(n => n[0]).join('').toUpperCase().slice(0, 2)
  const avatarSrc = resolveAvatarUrl(user?.avatar_url, user?.created_at)

  useEffect(() => { setAvatarError(false) }, [user?.avatar_url])

  return (
    <motion.button
      onClick={() => setTimeout(() => navigate('/settings'), 100)}
      className="relative flex items-center justify-center rounded-full shrink-0"
      style={{ width: 44, height: 44 }}
      whileTap={{ scale: 0.82 }}
      transition={{ type: 'spring', stiffness: 500, damping: 22 }}
      aria-label="Profile & settings"
    >
      {/* 40 px avatar with ring */}
      <div
        className="relative rounded-full overflow-hidden"
        style={{
          width: 40,
          height: 40,
          boxShadow: '0 0 0 2px var(--surface-1), 0 0 0 3.5px rgba(255,255,255,0.10)',
        }}
      >
        {avatarSrc && !avatarError ? (
          // NOT lazy: MobileAppBar is conditionally rendered — it unmounts
          // when the user enters a chat and remounts on exit (Chats.jsx
          // gates it on !stickyHasDetailView). A lazy <img> on remount
          // goes through Intersection Observer before painting, even
          // when the resource is already in the HTTP cache, producing
          // one empty frame → visible "avatar reload" on every chat
          // exit. eager + the 24h Cache-Control on /api/files/public
          // (server fileController.js) means the avatar is painted
          // from memory on the same frame as the remount.
          <img
            src={avatarSrc}
            alt={user?.full_name}
            decoding="async"
            fetchPriority="high"
            width={40}
            height={40}
            className="w-full h-full object-cover"
            onError={() => setAvatarError(true)}
          />
        ) : (
          <div
            className={`w-full h-full flex items-center justify-center text-white font-semibold ${avatarClass(user?.full_name)}`}
            style={{ fontSize: 13 }}
          >
            {initials}
          </div>
        )}
      </div>
      {/* Online dot */}
      <div
        style={{
          position: 'absolute',
          bottom: 1,
          right: 1,
          width: 10,
          height: 10,
          borderRadius: '50%',
          background: 'var(--online)',
          border: '2px solid var(--surface-1)',
          boxShadow: '0 0 5px rgba(34,197,94,0.55)',
          pointerEvents: 'none',
        }}
      />
    </motion.button>
  )
}

// ── MobileAppBar ──────────────────────────────────────────────────────────
// Height: 56 px — identical to the Chats detail-view mobile header.
// Always sm:hidden so it never competes with the desktop global Header.
//
// Props
//   showBack  — renders a back chevron on the left (navigates -1 by default)
//   onBack    — override the back action
//   children  — right-side slot (e.g. <MobileProfileButton />)
export default function MobileAppBar({ showBack = false, onBack, children }) {
  const navigate  = useNavigate()
  const { pathname } = useLocation()
  const handleBack = onBack ?? (() => navigate(-1))
  // Hide the gradient brand mark on /chats and /settings — those are
  // full-app surfaces where the wordmark alone is the right brand
  // weight. Other consumers (if any) keep the full logo.
  const hideBrandMark = pathname.startsWith('/chats') || pathname === '/settings'

  return (
    <div
      className="sm:hidden flex items-center gap-1 px-2 shrink-0"
      style={{
        height: 56,
        background: 'var(--surface-1)',
        borderBottom: '1px solid var(--border)',
        zIndex: 20,
      }}
    >
      {/* Back button */}
      {showBack && (
        <button
          onClick={handleBack}
          className="flex items-center justify-center rounded-xl active:scale-90 transition-transform shrink-0"
          style={{ width: 44, height: 44, color: 'var(--accent-hi)' }}
          aria-label="Go back"
        >
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
            <path strokeLinecap="round" strokeLinejoin="round" d="M15 19l-7-7 7-7" />
          </svg>
        </button>
      )}

      {/* AXON logo — pl-2 so it lands at 16 px from the screen edge
          matching the global Header's px-4 container on desktop */}
      <div className="flex items-center gap-2.5 pl-2">
        {!hideBrandMark && (
          <div
            className="w-7 h-7 rounded-lg flex items-center justify-center shrink-0"
            style={{ background: 'linear-gradient(135deg, var(--accent), var(--accent-hi))' }}
          >
            <BrandMark size={14} />
          </div>
        )}
        <span style={{
          fontFamily: 'var(--font-display)',
          fontWeight: 700,
          fontSize: 'var(--fs-header-name)',
          letterSpacing: '0.04em',
          color: 'var(--text-1)',
        }}>
          AXON
        </span>
      </div>

      {/* Right slot */}
      {children && (
        <div className="ml-auto pr-2 flex items-center">
          {children}
        </div>
      )}
    </div>
  )
}
