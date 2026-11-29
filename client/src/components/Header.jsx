import { useState, useRef, useEffect } from 'react'
import { Link, useNavigate, useLocation } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { useAuth } from '../context/AuthContext'
import { resolveAvatarUrl, avatarClass } from '../utils/avatar'
import BrandMark from './BrandMark'

export default function Header() {
  const { user, logout } = useAuth()
  const navigate = useNavigate()
  const { t } = useTranslation()
  const { pathname } = useLocation()
  const [showUserMenu, setShowUserMenu] = useState(false)
  const [avatarError, setAvatarError]   = useState(false)
  const menuRef = useRef(null)

  const handleLogout = () => { logout(); navigate('/login') }

  const initials = user?.full_name
    ? user.full_name.split(' ').map(n => n[0]).join('').toUpperCase().slice(0, 2)
    : '?'

  const avatarSrc = resolveAvatarUrl(user?.avatar_url, user?.created_at)

  // Reset error flag whenever the avatar URL changes so a new valid URL renders
  useEffect(() => { setAvatarError(false) }, [user?.avatar_url])

  // Close menu on outside click
  useEffect(() => {
    if (!showUserMenu) return
    const handler = (e) => {
      if (menuRef.current && !menuRef.current.contains(e.target)) setShowUserMenu(false)
    }
    document.addEventListener('mousedown', handler)
    return () => document.removeEventListener('mousedown', handler)
  }, [showUserMenu])

  // /about, /login, /register, /forgot-password, /settings, /create-chat
  // render their own brand identity (marketing nav / split-shell / Settings
  // sidebar with its own brand mark and breadcrumb / CreateChat topbar with
  // crumbs + sticky action bar). Returning null here means the global header
  // doesn't compete with the page's own chrome.
  const ownsHeader = ['/about', '/login', '/register', '/forgot-password', '/settings', '/create-chat']
  if (ownsHeader.includes(pathname)) return null

  // Catch-all 404 — NotFound.jsx renders its own top bar. The known-route
  // list mirrors the routes mounted in App.jsx; anything else is treated
  // as 404 and the global header steps aside. `/` itself is always known
  // (the index route redirects to /about). Keep this list in sync if a
  // new top-level route is added — otherwise the global header will
  // double-stack on top of NotFound's own brand.
  const KNOWN_ROUTE_PREFIXES = [
    '/about', '/login', '/register', '/create-password', '/forgot-password',
    '/verify-code', '/reset-password', '/settings', '/chats', '/create-chat',
    '/invite', '/abuse', '/terms', '/admin',
  ]
  const isKnownRoute = pathname === '/' || KNOWN_ROUTE_PREFIXES.some(
    p => pathname === p || pathname.startsWith(p + '/'),
  )
  if (!isKnownRoute) return null

  // /chats renders its own mobile header — hide the global one below sm
  const isChatsRoute = pathname.startsWith('/chats')
  const mobileHidden = isChatsRoute

  return (
    <header
      className={`shrink-0 z-50 border-b glass${mobileHidden ? ' hidden sm:block' : ''}`}
      style={{
        borderColor: 'var(--border)',
        position: 'sticky',
        top: 0,
        paddingTop: 0,
        backdropFilter: 'blur(16px) saturate(1.6)',
        WebkitBackdropFilter: 'blur(16px) saturate(1.6)',
      }}
    >
      <div className="max-w-screen-xl mx-auto px-4 sm:px-5 h-14 flex flex-nowrap items-center justify-between gap-2 sm:gap-6">
        {/* ── Logo ── (gradient mark hidden on /chats and /settings —
            those pages are full-app surfaces, not marketing pages, so
            the wordmark alone is enough). */}
        <Link
          to={user ? '/chats' : '/about'}
          className="flex items-center gap-2.5 shrink-0 select-none"
        >
          {!isChatsRoute && (
            <div
              className="w-7 h-7 rounded-lg flex items-center justify-center shrink-0"
              style={{ background: 'linear-gradient(135deg, var(--accent), var(--accent-hi))' }}
            >
              <BrandMark size={14} />
            </div>
          )}
          <span
            className="text-[var(--text-1)] font-bold tracking-wide"
            style={{ fontFamily: 'var(--font-display)', fontSize: 'var(--fs-header-name)', letterSpacing: '0.08em' }}
          >
            AXON
          </span>
        </Link>

        {/* ── User area ── */}
        <div className="flex items-center gap-3 shrink-0 ml-auto" style={{ overflow: 'visible' }}>
          {user ? (
            /* ── User dropdown trigger ── */
            <div className="relative shrink-0" ref={menuRef} style={{ overflow: 'visible' }}>
              <button
                onClick={() => setShowUserMenu(v => !v)}
                className="flex items-center gap-2 px-2 py-2 rounded-xl transition-all duration-200 min-h-[44px] shrink-0"
                style={{
                  background: showUserMenu ? 'var(--surface-2)' : 'transparent',
                  border: `1px solid ${showUserMenu ? 'var(--border-md)' : 'transparent'}`,
                }}
                onMouseEnter={e => { if (!showUserMenu) { e.currentTarget.style.background = 'var(--surface-2)'; e.currentTarget.style.borderColor = 'var(--border)' } }}
                onMouseLeave={e => { if (!showUserMenu) { e.currentTarget.style.background = 'transparent'; e.currentTarget.style.borderColor = 'transparent' } }}
              >
                <div
                  className={`w-7 h-7 rounded-full flex items-center justify-center text-white text-xs font-semibold shrink-0 overflow-hidden ${avatarClass(user.full_name)}`}
                >
                  {avatarSrc && !avatarError
                    ? <img
                        src={avatarSrc}
                        alt={user.full_name}
                        // NOT lazy: the Header is hidden via `hidden sm:block`
                        // on mobile while the user is inside a chat. `lazy`
                        // images don't start loading until they become
                        // visible, so the moment the user navigates back
                        // and CSS un-hides the header, the browser only
                        // then kicks off a fetch — one empty frame → visible
                        // flicker. `eager` (default) + the 24h cache header
                        // on /api/files/public means the avatar is painted
                        // from memory on every subsequent mount.
                        decoding="async"
                        fetchPriority="high"
                        width={28}
                        height={28}
                        className="w-full h-full object-cover"
                        onError={() => setAvatarError(true)}
                      />
                    : initials
                  }
                </div>
                <span
                  className="hidden sm:block max-w-[120px] truncate"
                  style={{ color: 'var(--text-1)', fontWeight: 500, fontSize: 'var(--fs-header-status)' }}
                >
                  {user.full_name}
                </span>
                {/* Chevron — hidden on mobile to save space */}
                <svg
                  className="hidden sm:block shrink-0"
                  width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="var(--text-3)" strokeWidth="2.5"
                  style={{ transition: 'transform 0.2s ease', transform: showUserMenu ? 'rotate(180deg)' : 'rotate(0deg)' }}
                >
                  <path strokeLinecap="round" strokeLinejoin="round" d="M19 9l-7 7-7-7" />
                </svg>
              </button>

              {/* Dropdown panel */}
              {showUserMenu && (
                <div
                  className="absolute right-0 top-full mt-2 rounded-xl overflow-hidden flex flex-col"
                  style={{ minWidth: 188, background: 'var(--surface-2)', border: '1px solid var(--border-md)', boxShadow: 'var(--shadow-lg)', zIndex: 60 }}
                >
                  {/* User info row */}
                  <div className="px-4 py-3" style={{ borderBottom: '1px solid var(--border)' }}>
                    <p className="text-sm font-semibold truncate" style={{ color: 'var(--text-1)' }}>{user.full_name}</p>
                    <p className="text-xs truncate mt-0.5" style={{ color: 'var(--text-3)' }}>{user.email}</p>
                  </div>
                  {/* Settings */}
                  <Link
                    to="/settings"
                    onClick={() => setShowUserMenu(false)}
                    className="flex items-center gap-3 px-4 text-sm transition-colors"
                    style={{ color: 'var(--text-1)', height: 44, background: 'transparent' }}
                    onMouseEnter={e => e.currentTarget.style.background = 'var(--surface-3)'}
                    onMouseLeave={e => e.currentTarget.style.background = 'transparent'}
                  >
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75">
                      <path strokeLinecap="round" strokeLinejoin="round" d="M10.325 4.317c.426-1.756 2.924-1.756 3.35 0a1.724 1.724 0 002.573 1.066c1.543-.94 3.31.826 2.37 2.37a1.724 1.724 0 001.065 2.572c1.756.426 1.756 2.924 0 3.35a1.724 1.724 0 00-1.066 2.573c.94 1.543-.826 3.31-2.37 2.37a1.724 1.724 0 00-2.572 1.065c-.426 1.756-2.924 1.756-3.35 0a1.724 1.724 0 00-2.573-1.066c-1.543.94-3.31-.826-2.37-2.37a1.724 1.724 0 00-1.065-2.572c-1.756-.426-1.756-2.924 0-3.35a1.724 1.724 0 001.066-2.573c-.94-1.543.826-3.31 2.37-2.37.996.608 2.296.07 2.572-1.065z" />
                      <path strokeLinecap="round" strokeLinejoin="round" d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
                    </svg>
                    {t('settings.title')}
                  </Link>
                  {/* Sign out */}
                  <button
                    onClick={() => { setShowUserMenu(false); handleLogout() }}
                    className="flex items-center gap-3 px-4 text-sm transition-colors text-left w-full"
                    style={{ color: 'var(--danger)', height: 44, background: 'transparent', borderTop: '1px solid var(--border)' }}
                    onMouseEnter={e => e.currentTarget.style.background = 'rgba(248,113,113,0.06)'}
                    onMouseLeave={e => e.currentTarget.style.background = 'transparent'}
                  >
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75">
                      <path strokeLinecap="round" strokeLinejoin="round" d="M17 16l4-4m0 0l-4-4m4 4H7m6 4v1a3 3 0 01-3 3H6a3 3 0 01-3-3V7a3 3 0 013-3h4a3 3 0 013 3v1" />
                    </svg>
                    {t('nav.signOut')}
                  </button>
                </div>
              )}
            </div>
          ) : (
            <div className="flex items-center gap-2">
              <Link
                to="/login"
                className="text-sm text-[var(--text-2)] hover:text-[var(--text-1)] transition-colors px-3 py-1.5"
              >
                {t('nav.signIn')}
              </Link>
              <Link
                to="/register"
                className="text-sm font-medium text-white px-3.5 py-1.5 rounded-lg transition-all hover:opacity-90 active:scale-95"
                style={{ background: 'var(--accent)' }}
              >
                {t('nav.register')}
              </Link>
            </div>
          )}
        </div>
      </div>
    </header>
  )
}
