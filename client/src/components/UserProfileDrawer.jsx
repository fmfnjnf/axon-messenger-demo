import { useEffect, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'
import { useAuth } from '../context/AuthContext'
import { resolveAvatarUrl, avatarClass } from '../utils/avatar'
import { apiGetUserProfile } from '../api/users'

function formatLastSeen(dateStr, t, language) {
  if (!dateStr) return null
  const date = new Date(dateStr)
  const diff = Date.now() - date.getTime()
  const minutes = Math.floor(diff / 60000)
  if (minutes < 1) return t('profile.justNow')
  if (minutes < 60) return t('profile.minutesAgo', { count: minutes })
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return t('profile.hoursAgo', { count: hours })
  const days = Math.floor(hours / 24)
  if (days < 7) return t('profile.daysAgo', { count: days })
  return date.toLocaleDateString(language, { day: 'numeric', month: 'short', year: 'numeric' })
}

const CloseIcon = () => (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round">
    <line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" />
  </svg>
)
const MessageIcon = () => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <path d="M21 15a2 2 0 01-2 2H7l-4 4V5a2 2 0 012-2h14a2 2 0 012 2z" />
  </svg>
)
const ClockIcon = () => (
  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
    <circle cx="12" cy="12" r="10" /><polyline points="12 6 12 12 16 14" />
  </svg>
)
const CalendarIcon = () => (
  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
    <rect x="3" y="4" width="18" height="18" rx="2" /><line x1="16" y1="2" x2="16" y2="6" />
    <line x1="8" y1="2" x2="8" y2="6" /><line x1="3" y1="10" x2="21" y2="10" />
  </svg>
)

// AnimatePresence must live INSIDE the portal so exit animations work correctly
export default function UserProfileDrawer({ userId, isOnline, isDmChat, onClose, onOpenDm }) {
  const { t, i18n } = useTranslation()
  const { user: me } = useAuth()
  const [profile, setProfile] = useState(null)
  const [loading, setLoading] = useState(true)
  // Internal visible state drives AnimatePresence so exit animation plays before unmount
  const [visible, setVisible] = useState(true)

  useEffect(() => {
    if (!userId) return
    setLoading(true)
    setProfile(null)
    apiGetUserProfile(userId)
      .then(res => setProfile(res.data.data))
      .catch(() => {})
      .finally(() => setLoading(false))
  }, [userId])

  // Reset visible when a new userId is supplied
  useEffect(() => { setVisible(true) }, [userId])

  const isSelf = String(userId) === String(me?.id)
  const avatarSrc = resolveAvatarUrl(profile?.avatar_url)
  // Cover photo — same /api/files/public/ path resolution as the avatar.
  // Falls back to the gradient stack below when null/undefined.
  const coverSrc  = resolveAvatarUrl(profile?.cover_url)
  const initial = (profile?.full_name || '?')[0].toUpperCase()
  const isMobile = typeof window !== 'undefined' && window.innerWidth < 640

  // Animate out, then tell parent to unmount us
  const handleClose = () => {
    setVisible(false)
    setTimeout(onClose, 320)
  }

  const handleMessageClick = () => {
    handleClose()
    if (!isSelf && !isDmChat && onOpenDm && profile) {
      setTimeout(() => onOpenDm({ id: userId, full_name: profile.full_name }), 320)
    }
  }

  const mobileVariants = {
    hidden:  { y: '100%' },
    visible: { y: 0 },
    exit:    { y: '100%' },
  }
  const desktopVariants = {
    hidden:  { opacity: 0, scale: 0.93, y: 20 },
    visible: { opacity: 1, scale: 1,    y: 0  },
    exit:    { opacity: 0, scale: 0.93, y: 20 },
  }

  return createPortal(
    <AnimatePresence>
      {visible && (
        <>
          {/* Backdrop — cursor:pointer fixes iOS Safari click */}
          <motion.div
            key="profile-backdrop"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.22 }}
            onClick={handleClose}
            style={{
              position: 'fixed', inset: 0, zIndex: 10100,
              background: 'rgba(0,0,0,0.62)',
              backdropFilter: 'blur(8px)',
              WebkitBackdropFilter: 'blur(8px)',
              cursor: 'pointer',
              WebkitTapHighlightColor: 'transparent',
            }}
          />

          {/* Panel */}
          <motion.div
            key="profile-panel"
            variants={isMobile ? mobileVariants : desktopVariants}
            initial="hidden"
            animate="visible"
            exit="exit"
            transition={{ type: 'spring', stiffness: 380, damping: 34 }}
            style={{
              position: 'fixed',
              zIndex: 10101,
              ...(isMobile
                ? { bottom: 0, left: 0, right: 0, borderRadius: '24px 24px 0 0', maxHeight: '88vh' }
                : { top: '50%', left: '50%', width: 360, borderRadius: 24, maxHeight: '82vh', marginTop: '-41vh', marginLeft: -180 }
              ),
              background: 'rgba(10,13,22,0.97)',
              backdropFilter: 'blur(36px)',
              WebkitBackdropFilter: 'blur(36px)',
              border: '1px solid rgba(255,255,255,0.09)',
              boxShadow: '0 32px 80px rgba(0,0,0,0.85), inset 0 1px 0 rgba(255,255,255,0.07)',
              display: 'flex',
              flexDirection: 'column',
              overflow: 'hidden',
            }}
          >
            {/* Mobile drag handle */}
            {isMobile && (
              <div style={{ display: 'flex', justifyContent: 'center', padding: '14px 0 6px', flexShrink: 0 }}>
                <div style={{ width: 40, height: 4, borderRadius: 99, background: 'rgba(255,255,255,0.18)' }} />
              </div>
            )}

            {/* Close button */}
            <button
              type="button"
              onClick={handleClose}
              style={{
                position: 'absolute',
                top: isMobile ? 20 : 14,
                right: 14,
                width: 32, height: 32,
                display: 'flex', alignItems: 'center', justifyContent: 'center',
                borderRadius: 99, border: 'none', cursor: 'pointer',
                background: 'rgba(255,255,255,0.08)',
                color: 'var(--text-2)',
                transition: 'background 0.15s',
                WebkitTapHighlightColor: 'transparent',
                zIndex: 1,
              }}
              onMouseEnter={e => { e.currentTarget.style.background = 'rgba(255,255,255,0.14)' }}
              onMouseLeave={e => { e.currentTarget.style.background = 'rgba(255,255,255,0.08)' }}
            >
              <CloseIcon />
            </button>

            <div style={{
              overflowY: 'auto', flex: 1,
              padding: isMobile ? '20px 24px 0' : '28px 24px 0',
              paddingBottom: 32,
            }}>
              {loading ? (
                <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', height: 200 }}>
                  <div style={{
                    width: 28, height: 28,
                    border: '2.5px solid rgba(255,255,255,0.12)',
                    borderTopColor: 'var(--accent)',
                    borderRadius: '50%',
                    animation: 'spin 0.7s linear infinite',
                  }} />
                </div>
              ) : profile ? (
                <>
                  {/* Cover hero — full-bleed strip at the top of the drawer.
                      Negative side/top margins cancel the parent's 20/24
                      padding so the cover extends edge-to-edge of the
                      panel; `overflow: hidden` on the panel itself clips
                      it cleanly into the rounded corners. Falls back to
                      a gradient stack mirroring the Settings hero when
                      the profile has no uploaded cover. */}
                  <div
                    style={{
                      marginLeft:  -24,
                      marginRight: -24,
                      /* Cancel the wrapping scroll-area's top padding so
                         the cover hugs the panel's top edge (or, on
                         mobile, sits flush under the 24-px drag handle
                         strip — its scroll area starts at padding-top:
                         20). Side margins cancel the 24-px x-padding. */
                      marginTop:   isMobile ? -20 : -28,
                      height: 112,
                      position: 'relative',
                      overflow: 'hidden',
                      backgroundColor: 'var(--surface-3)',
                      backgroundImage: coverSrc
                        ? `url("${coverSrc}")`
                        : `radial-gradient(ellipse 60% 80% at 20% 50%, rgba(91,124,246,0.45) 0%, transparent 60%),
                           radial-gradient(ellipse 50% 70% at 80% 50%, rgba(123,150,248,0.30) 0%, transparent 60%)`,
                      backgroundSize: 'cover',
                      backgroundPosition: 'center',
                    }}
                    aria-hidden="true"
                  >
                    {/* Bottom shade so the avatar's white ring still reads
                        against bright photos. Overlay only when an actual
                        photo is shown — the gradient fallback is already
                        dim enough not to need it. */}
                    {coverSrc && (
                      <div style={{
                        position: 'absolute', inset: 0,
                        background: 'linear-gradient(180deg, transparent 55%, rgba(8,12,22,0.55) 100%)',
                        pointerEvents: 'none',
                      }} />
                    )}
                  </div>

                  {/* Avatar + identity. Pulled up to overlap the cover by
                      half-the-avatar so the silhouette breaks the cover
                      bottom edge — same idiom as the Settings hero. */}
                  <div style={{
                    display: 'flex', flexDirection: 'column', alignItems: 'center',
                    gap: 10, marginBottom: 24, marginTop: -48,
                    position: 'relative',
                  }}>
                    <div
                      className={avatarClass(profile.full_name)}
                      style={{
                        width: 96, height: 96, borderRadius: '50%',
                        display: 'flex', alignItems: 'center', justifyContent: 'center',
                        fontSize: 38, fontWeight: 700, color: 'white',
                        overflow: 'hidden', flexShrink: 0,
                        /* 4-px solid ring in the panel color punches the
                           silhouette out of the cover; the outer soft
                           shadow stays for depth. */
                        boxShadow: '0 0 0 4px rgba(10,13,22,0.97), 0 0 0 5px rgba(255,255,255,0.10), 0 8px 32px rgba(0,0,0,0.5)',
                      }}
                    >
                      {avatarSrc
                        ? <img src={avatarSrc} alt="" loading="lazy" decoding="async" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                        : initial
                      }
                    </div>

                    {/* Online indicator */}
                    {isOnline && (
                      <div style={{ display: 'flex', alignItems: 'center', gap: 5, marginTop: -4 }}>
                        <div style={{
                          width: 8, height: 8, borderRadius: '50%',
                          background: 'var(--online, #4ade80)',
                          boxShadow: '0 0 6px var(--online, #4ade80)',
                        }} />
                        <span style={{ fontSize: 11, color: 'var(--online, #4ade80)', fontWeight: 600 }}>{t('profile.online')}</span>
                      </div>
                    )}

                    {/* Name + username */}
                    <div style={{ textAlign: 'center' }}>
                      <h2 style={{
                        margin: 0, lineHeight: 1.2,
                        color: 'var(--text-1)', fontSize: 21,
                        fontWeight: 700, letterSpacing: '-0.025em',
                        fontFamily: 'var(--font-display)',
                      }}>
                        {profile.full_name}
                      </h2>
                      {profile.username && (
                        <p style={{ color: 'var(--text-3)', fontSize: 13, marginTop: 5, fontWeight: 400 }}>
                          @{profile.username}
                        </p>
                      )}
                    </div>
                  </div>

                  {/* Info cards */}
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                    {profile.bio && (
                      <div style={{
                        background: 'rgba(255,255,255,0.04)',
                        border: '1px solid rgba(255,255,255,0.07)',
                        borderRadius: 14, padding: '13px 16px',
                      }}>
                        <p style={{ fontSize: 10, fontWeight: 700, color: 'var(--text-3)', letterSpacing: '0.07em', textTransform: 'uppercase', marginBottom: 6 }}>
                          {t('profile.bio')}
                        </p>
                        <p style={{ fontSize: 14, color: 'var(--text-2)', lineHeight: 1.55, margin: 0 }}>
                          {profile.bio}
                        </p>
                      </div>
                    )}

                    {!isOnline && profile.last_seen && (
                      <div style={{
                        background: 'rgba(255,255,255,0.04)',
                        border: '1px solid rgba(255,255,255,0.07)',
                        borderRadius: 14, padding: '13px 16px',
                        display: 'flex', alignItems: 'center', gap: 12,
                      }}>
                        <span style={{ color: 'var(--text-3)', flexShrink: 0 }}><ClockIcon /></span>
                        <div>
                          <p style={{ fontSize: 10, fontWeight: 700, color: 'var(--text-3)', letterSpacing: '0.07em', textTransform: 'uppercase', marginBottom: 3 }}>
                            {t('profile.lastSeen')}
                          </p>
                          <p style={{ fontSize: 13, color: 'var(--text-2)', margin: 0 }}>
                            {formatLastSeen(profile.last_seen, t, i18n.language)}
                          </p>
                        </div>
                      </div>
                    )}

                    <div style={{
                      background: 'rgba(255,255,255,0.04)',
                      border: '1px solid rgba(255,255,255,0.07)',
                      borderRadius: 14, padding: '13px 16px',
                      display: 'flex', alignItems: 'center', gap: 12,
                    }}>
                      <span style={{ color: 'var(--text-3)', flexShrink: 0 }}><CalendarIcon /></span>
                      <div>
                        <p style={{ fontSize: 10, fontWeight: 700, color: 'var(--text-3)', letterSpacing: '0.07em', textTransform: 'uppercase', marginBottom: 3 }}>
                          {t('profile.joined')}
                        </p>
                        <p style={{ fontSize: 13, color: 'var(--text-2)', margin: 0 }}>
                          {new Date(profile.created_at).toLocaleDateString(i18n.language, { month: 'long', year: 'numeric' })}
                        </p>
                      </div>
                    </div>
                  </div>

                  {/* CTA button */}
                  {!isSelf && (
                    <button
                      type="button"
                      onClick={handleMessageClick}
                      style={{
                        marginTop: 20, width: '100%',
                        padding: '14px 20px', borderRadius: 14, border: 'none',
                        background: 'linear-gradient(135deg, rgba(43,78,219,0.92) 0%, rgba(59,98,240,0.88) 100%)',
                        color: '#fff', fontSize: 14, fontWeight: 600, cursor: 'pointer',
                        letterSpacing: '-0.01em',
                        boxShadow: '0 4px 20px rgba(43,78,219,0.38)',
                        display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8,
                        WebkitTapHighlightColor: 'transparent',
                        transition: 'opacity 0.15s',
                      }}
                      onMouseEnter={e => { e.currentTarget.style.opacity = '0.88' }}
                      onMouseLeave={e => { e.currentTarget.style.opacity = '1' }}
                    >
                      <MessageIcon />
                      {isDmChat ? t('profile.close') : t('profile.sendMessage')}
                    </button>
                  )}

                  {/* Extra bottom spacer so content clears the button on iOS */}
                  <div style={{ height: 8 }} />
                </>
              ) : (
                <div style={{ textAlign: 'center', color: 'var(--text-3)', fontSize: 13, padding: '48px 0' }}>
                  {t('profile.loadError')}
                </div>
              )}
            </div>
          </motion.div>
        </>
      )}
    </AnimatePresence>,
    document.body
  )
}
