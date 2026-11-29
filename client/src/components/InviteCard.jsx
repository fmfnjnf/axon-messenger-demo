import { useState, useMemo, useCallback } from 'react'
import { motion } from 'framer-motion'
import { QRCodeSVG } from 'qrcode.react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import { resolveAvatarUrl, avatarClass, getInitials } from '../utils/avatar'

export default function InviteCard({ user }) {
  const { t } = useTranslation()
  const [copied, setCopied] = useState(false)
  const [shareState, setShareState] = useState('idle')

  const inviteUrl = useMemo(
    () => user?.username
      ? `${window.location.origin}/invite/${user.username}`
      : null,
    [user?.username]
  )

  const avatarSrc = useMemo(() => resolveAvatarUrl(user?.avatar_url), [user?.avatar_url])

  const handleShare = useCallback(async () => {
    if (!inviteUrl) return
    if (navigator.share) {
      try {
        await navigator.share({
          title: t('invite.shareTitle'),
          text:  t('invite.shareText', { name: user.full_name || user.username }),
          url:   inviteUrl,
        })
        setShareState('shared')
        setTimeout(() => setShareState('idle'), 2000)
        return
      } catch (err) {
        if (err?.name === 'AbortError') return
      }
    }
    try {
      await navigator.clipboard.writeText(inviteUrl)
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    } catch {
      setShareState('error')
      setTimeout(() => setShareState('idle'), 2500)
    }
  }, [inviteUrl, t, user?.full_name, user?.username])

  // No username yet — show CTA instead of broken card
  if (!user?.username) {
    return (
      <motion.div
        initial={{ opacity: 0, y: 12 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.3, ease: 'easeOut' }}
        className="relative rounded-3xl p-6 overflow-hidden"
        style={{
          background: 'linear-gradient(135deg, rgba(91,124,246,0.06) 0%, rgba(91,124,246,0.02) 100%)',
          backdropFilter: 'blur(18px)',
          WebkitBackdropFilter: 'blur(18px)',
          border: '1px solid rgba(255,255,255,0.08)',
        }}
      >
        <div className="flex items-start gap-3">
          <div
            className="w-10 h-10 rounded-xl flex items-center justify-center shrink-0"
            style={{ background: 'var(--accent-lo)', border: '1px solid var(--accent-glow)' }}
          >
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="var(--accent-hi)" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
              <rect x="3" y="3" width="7" height="7" rx="1"/>
              <rect x="14" y="3" width="7" height="7" rx="1"/>
              <rect x="3" y="14" width="7" height="7" rx="1"/>
              <path d="M14 14h3v3m0 4h4v-4m-4 0h4"/>
            </svg>
          </div>
          <div className="flex-1 min-w-0">
            <h3 style={{ fontFamily: 'var(--font-display)', fontSize: 15, fontWeight: 700, color: 'var(--text-1)', letterSpacing: '-0.02em', marginBottom: 4 }}>
              {t('invite.setUsernameTitle')}
            </h3>
            <p style={{ fontSize: 12.5, color: 'var(--text-2)', lineHeight: 1.5 }}>
              {t('invite.setUsernameHint')}
            </p>
          </div>
        </div>
      </motion.div>
    )
  }

  return (
    <motion.div
      initial={{ opacity: 0, y: 24, scale: 0.96 }}
      animate={{ opacity: 1, y: 0,  scale: 1 }}
      transition={{ type: 'spring', stiffness: 240, damping: 26 }}
      className="relative overflow-hidden rounded-3xl"
      style={{
        background: 'linear-gradient(145deg, rgba(91,124,246,0.10) 0%, rgba(15,22,38,0.60) 60%, rgba(8,12,22,0.92) 100%)',
        backdropFilter: 'blur(28px)',
        WebkitBackdropFilter: 'blur(28px)',
        border: '1px solid rgba(255,255,255,0.09)',
        boxShadow: '0 24px 64px rgba(0,0,0,0.55), inset 0 1px 0 rgba(255,255,255,0.07)',
        padding: 28,
      }}
    >
      {/* Accent glow — behind QR */}
      <motion.div
        aria-hidden
        initial={{ opacity: 0, scale: 0.6 }}
        animate={{ opacity: 1, scale: 1 }}
        transition={{ delay: 0.15, duration: 0.9, ease: 'easeOut' }}
        style={{
          position: 'absolute',
          top: '10%', right: '-25%',
          width: 340, height: 340,
          background: 'radial-gradient(circle, rgba(91,124,246,0.35) 0%, transparent 65%)',
          pointerEvents: 'none',
          filter: 'blur(8px)',
        }}
      />
      {/* Secondary glow — bottom-left */}
      <motion.div
        aria-hidden
        initial={{ opacity: 0, scale: 0.6 }}
        animate={{ opacity: 0.65, scale: 1 }}
        transition={{ delay: 0.25, duration: 1.0, ease: 'easeOut' }}
        style={{
          position: 'absolute',
          bottom: '-30%', left: '-15%',
          width: 260, height: 260,
          background: 'radial-gradient(circle, rgba(129,140,248,0.28) 0%, transparent 70%)',
          pointerEvents: 'none',
          filter: 'blur(8px)',
        }}
      />

      {/* Grain texture for analog feel */}
      <div
        aria-hidden
        className="absolute inset-0 pointer-events-none opacity-[0.04] mix-blend-overlay"
        style={{
          backgroundImage:
            "url(\"data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='200' height='200'><filter id='n'><feTurbulence type='fractalNoise' baseFrequency='0.85'/></filter><rect width='100%' height='100%' filter='url(%23n)'/></svg>\")",
        }}
      />

      <div className="relative flex flex-col items-center gap-5">
        {/* Avatar + name */}
        <motion.div
          initial={{ opacity: 0, y: -8 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.08, duration: 0.35 }}
          className="flex flex-col items-center gap-2"
        >
          <div
            className={`relative w-16 h-16 rounded-2xl flex items-center justify-center text-white font-semibold overflow-hidden ${avatarSrc ? '' : avatarClass(user.full_name)}`}
            style={{
              fontSize: 22,
              boxShadow: '0 8px 24px rgba(0,0,0,0.45), 0 0 0 3px rgba(91,124,246,0.25), 0 0 0 1.5px rgba(91,124,246,0.6)',
            }}
          >
            {avatarSrc
              ? <img src={avatarSrc} alt={user.full_name} width={64} height={64} loading="lazy" decoding="async" className="w-full h-full object-cover" />
              : getInitials(user.full_name)
            }
          </div>
          <div className="text-center">
            <h3 style={{ fontFamily: 'var(--font-display)', fontSize: 17, fontWeight: 700, color: 'var(--text-1)', letterSpacing: '-0.025em', lineHeight: 1.2 }}>
              {user.full_name || user.username}
            </h3>
            <p style={{ fontSize: 12.5, color: 'var(--accent-hi)', marginTop: 2, letterSpacing: '0.02em', fontVariantNumeric: 'tabular-nums' }}>
              @{user.username}
            </p>
          </div>
        </motion.div>

        {/* QR */}
        <motion.div
          initial={{ opacity: 0, scale: 0.85, rotate: -2 }}
          animate={{ opacity: 1, scale: 1,    rotate: 0 }}
          transition={{ delay: 0.18, duration: 0.55, ease: [0.34, 1.56, 0.64, 1] }}
          className="rounded-2xl"
          style={{
            background: '#fff',
            padding: 14,
            boxShadow: '0 12px 32px rgba(0,0,0,0.4), 0 0 0 1px rgba(255,255,255,0.06)',
          }}
        >
          <QRCodeSVG
            value={inviteUrl}
            size={168}
            level="M"
            marginSize={0}
            fgColor="#080C16"
            bgColor="#ffffff"
          />
        </motion.div>

        {/* Link preview */}
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{ delay: 0.28, duration: 0.3 }}
          className="w-full rounded-xl px-3 py-2 flex items-center gap-2"
          style={{
            background: 'rgba(255,255,255,0.04)',
            border: '1px solid rgba(255,255,255,0.07)',
          }}
        >
          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="var(--text-3)" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" className="shrink-0">
            <path d="M10 13a5 5 0 007.54.54l3-3a5 5 0 00-7.07-7.07l-1.72 1.71"/>
            <path d="M14 11a5 5 0 00-7.54-.54l-3 3a5 5 0 007.07 7.07l1.71-1.71"/>
          </svg>
          <span className="truncate" style={{ fontSize: 11.5, color: 'var(--text-2)', fontFamily: 'var(--font-ui)', letterSpacing: '0.01em' }}>
            {inviteUrl.replace(/^https?:\/\//, '')}
          </span>
        </motion.div>

        {/* Share button */}
        <motion.button
          type="button"
          onClick={handleShare}
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.32, duration: 0.3 }}
          whileTap={{ scale: 0.97 }}
          className="w-full py-3 rounded-xl font-semibold text-sm flex items-center justify-center gap-2 transition-all"
          style={{
            background: copied
              ? 'linear-gradient(135deg, var(--online), #34D399)'
              : shareState === 'error'
              ? 'var(--danger)'
              : 'linear-gradient(135deg, var(--accent), var(--accent-hi))',
            color: '#fff',
            boxShadow: copied
              ? '0 8px 24px rgba(34,197,94,0.35)'
              : shareState === 'error'
              ? '0 8px 24px rgba(248,113,113,0.35)'
              : '0 8px 24px rgba(91,124,246,0.45)',
            fontFamily: 'var(--font-ui)',
            letterSpacing: '0.01em',
          }}
        >
          {copied ? (
            <>
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                <polyline points="20 6 9 17 4 12"/>
              </svg>
              {t('invite.copied')}
            </>
          ) : shareState === 'error' ? (
            t('invite.copyFailed')
          ) : (
            <>
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.85" strokeLinecap="round" strokeLinejoin="round">
                <circle cx="18" cy="5"  r="3"/>
                <circle cx="6"  cy="12" r="3"/>
                <circle cx="18" cy="19" r="3"/>
                <line x1="8.59"  y1="13.51" x2="15.42" y2="17.49"/>
                <line x1="15.41" y1="6.51"  x2="8.59"  y2="10.49"/>
              </svg>
              {t('invite.shareLink')}
            </>
          )}
        </motion.button>

        {/* Hint */}
        <motion.p
          initial={{ opacity: 0 }}
          animate={{ opacity: 0.7 }}
          transition={{ delay: 0.38, duration: 0.3 }}
          style={{ fontSize: 11, color: 'var(--text-3)', textAlign: 'center', letterSpacing: '0.02em', lineHeight: 1.5, margin: 0 }}
        >
          {t('invite.hint')}
        </motion.p>
      </div>

      {/* Hidden Link for keyboard users / assistive tech */}
      <Link to={`/invite/${user.username}`} aria-label={t('invite.openDirectly')} style={{ position: 'absolute', width: 1, height: 1, overflow: 'hidden', clip: 'rect(0 0 0 0)' }} />
    </motion.div>
  )
}
