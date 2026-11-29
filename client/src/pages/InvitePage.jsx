import { useEffect, useState } from 'react'
import { useParams, useNavigate, Link } from 'react-router-dom'
import { motion } from 'framer-motion'
import { useTranslation } from 'react-i18next'
import { useAuth } from '../context/AuthContext'
import { apiSearchUsers } from '../api/users'
import { apiStartDm } from '../api/chats'
import { saveInviteReferrer } from '../utils/inviteReferrer'

export default function InvitePage() {
  const { username } = useParams()
  const { user, loading: authLoading } = useAuth()
  const navigate = useNavigate()
  const { t } = useTranslation()
  const [state, setState] = useState('resolving')

  useEffect(() => {
    if (authLoading) return
    if (!username) { navigate('/', { replace: true }); return }

    if (!user) {
      saveInviteReferrer(username)
      navigate('/login', { replace: true })
      return
    }

    let cancelled = false
    ;(async () => {
      try {
        const res = await apiSearchUsers('@' + username)
        const found = (res.data?.data || []).find(
          u => u.username && u.username.toLowerCase() === username.toLowerCase()
        )
        if (cancelled) return
        if (!found) { setState('not_found'); return }
        if (String(found.id) === String(user.id)) {
          navigate('/chats', { replace: true })
          return
        }
        const dm = await apiStartDm(found.id)
        if (cancelled) return
        const chatId = dm.data?.data?.id
        if (!chatId) { setState('error'); return }
        navigate(`/chats/${chatId}`, { replace: true })
      } catch {
        if (!cancelled) setState('error')
      }
    })()

    return () => { cancelled = true }
  }, [username, user, authLoading, navigate])

  const isError = state === 'not_found' || state === 'error'

  return (
    <main
      className="flex-1 flex items-center justify-center px-4 py-12 relative overflow-hidden"
      style={{ background: 'var(--bg)' }}
    >
      {/* Ambient orbs to match auth pages */}
      <div
        aria-hidden
        className="absolute"
        style={{
          width: 500, height: 500, top: '-20%', left: '-15%',
          background: 'var(--accent)', opacity: 0.10, filter: 'blur(90px)',
          borderRadius: '50%', pointerEvents: 'none',
        }}
      />
      <div
        aria-hidden
        className="absolute"
        style={{
          width: 380, height: 380, bottom: '-15%', right: '-10%',
          background: '#818CF8', opacity: 0.08, filter: 'blur(90px)',
          borderRadius: '50%', pointerEvents: 'none',
        }}
      />

      <motion.div
        initial={{ opacity: 0, y: 16, scale: 0.98 }}
        animate={{ opacity: 1, y: 0,  scale: 1 }}
        transition={{ type: 'spring', stiffness: 260, damping: 26 }}
        className="relative z-10 w-full max-w-sm rounded-3xl overflow-hidden"
        style={{
          background: 'linear-gradient(145deg, rgba(91,124,246,0.08) 0%, rgba(15,22,38,0.55) 60%, rgba(8,12,22,0.9) 100%)',
          backdropFilter: 'blur(24px)',
          WebkitBackdropFilter: 'blur(24px)',
          border: '1px solid rgba(255,255,255,0.09)',
          boxShadow: '0 20px 60px rgba(0,0,0,0.5), inset 0 1px 0 rgba(255,255,255,0.06)',
          padding: '36px 28px 28px',
        }}
      >
        <div className="relative flex flex-col items-center gap-4">
          {isError ? (
            <>
              <div
                className="w-14 h-14 rounded-2xl flex items-center justify-center"
                style={{ background: 'rgba(248,113,113,0.12)', border: '1px solid rgba(248,113,113,0.3)' }}
              >
                <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="var(--danger)" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
                  <circle cx="12" cy="12" r="10"/>
                  <line x1="15" y1="9"  x2="9"  y2="15"/>
                  <line x1="9"  y1="9"  x2="15" y2="15"/>
                </svg>
              </div>
              <div className="text-center">
                <h2 style={{ fontFamily: 'var(--font-display)', fontSize: 19, fontWeight: 700, color: 'var(--text-1)', letterSpacing: '-0.025em' }}>
                  {state === 'not_found' ? t('invite.userNotFoundTitle') : t('invite.openFailedTitle')}
                </h2>
                <p style={{ fontSize: 13, color: 'var(--text-2)', marginTop: 6, lineHeight: 1.5 }}>
                  {state === 'not_found'
                    ? t('invite.userNotFoundBody', { username })
                    : t('invite.openFailedBody')}
                </p>
              </div>
              <Link
                to="/chats"
                className="mt-2 px-5 py-2.5 rounded-xl text-sm font-semibold transition-all hover:opacity-90 active:scale-95"
                style={{ background: 'var(--accent)', color: '#fff', fontFamily: 'var(--font-ui)', boxShadow: '0 6px 20px var(--accent-glow)' }}
              >
                {t('invite.goToChats')}
              </Link>
            </>
          ) : (
            <>
              <motion.div
                animate={{ rotate: 360 }}
                transition={{ repeat: Infinity, duration: 1.2, ease: 'linear' }}
                className="w-14 h-14 rounded-full flex items-center justify-center"
                style={{
                  border: '2.5px solid rgba(91,124,246,0.22)',
                  borderTopColor: 'var(--accent)',
                }}
              />
              <div className="text-center">
                <h2 style={{ fontFamily: 'var(--font-display)', fontSize: 19, fontWeight: 700, color: 'var(--text-1)', letterSpacing: '-0.025em' }}>
                  {t('invite.openingChat')}
                </h2>
                <p style={{ fontSize: 13, color: 'var(--text-2)', marginTop: 6, letterSpacing: '0.01em' }}>
                  @{username}
                </p>
              </div>
            </>
          )}
        </div>
      </motion.div>
    </main>
  )
}
