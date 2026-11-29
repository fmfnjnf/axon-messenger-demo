// Desktop-side QR login panel. Rendered in Login.jsx when the user picks
// "Sign in by QR" instead of password. Flow:
//   1. POST /auth/qr/generate → get token
//   2. Connect to /qr socket namespace with token as handshake auth
//   3. Render QR encoding `axon-qr:<token>`
//   4. On `qr_approved` socket event → POST /auth/qr/claim → login + nav
//
// Countdown + state transitions keep the UI honest about what the user
// is waiting for.

import { useEffect, useRef, useState } from 'react'
import { QRCodeSVG } from 'qrcode.react'
import { io as ioClient } from 'socket.io-client'
import { motion, AnimatePresence } from 'framer-motion'
import { useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { useAuth } from '../context/AuthContext'
import { apiQrGenerate, apiQrClaim } from '../api/auth'
import { BASE_URL } from '../api/axios'

const QR_CONTENT_PREFIX = 'axon-qr:'

export default function QrLoginPanel({ onBackToPassword }) {
  const { t, i18n } = useTranslation()
  const navigate = useNavigate()
  const { login } = useAuth()

  const [token, setToken]             = useState(null)
  const [expiresAt, setExpiresAt]     = useState(null)
  const [status, setStatus]           = useState('loading') // loading | waiting | claiming | expired | error
  const [error, setError]             = useState(null)
  const [remaining, setRemaining]     = useState(null) // seconds

  const socketRef = useRef(null)
  const regenerateKeyRef = useRef(0) // incremented to retrigger generate effect

  // ── Generate a fresh QR token ───────────────────────────────────────────
  useEffect(() => {
    let cancelled = false
    setStatus('loading'); setError(null); setToken(null); setExpiresAt(null)
    apiQrGenerate()
      .then(res => {
        if (cancelled) return
        const { token: t, expires_at } = res.data.data
        setToken(t)
        setExpiresAt(expires_at)
        setStatus('waiting')
      })
      .catch(() => {
        if (cancelled) return
        setStatus('error')
        setError(i18n.language === 'ru' ? 'Не удалось сгенерировать QR' : 'Failed to generate QR')
      })
    return () => { cancelled = true }
  }, [regenerateKeyRef.current]) // eslint-disable-line react-hooks/exhaustive-deps

  // ── Socket for approval ────────────────────────────────────────────────
  useEffect(() => {
    if (!token || status !== 'waiting') return
    const socket = ioClient(`${BASE_URL}/qr`, {
      auth: { qrToken: token },
      transports: ['websocket'],
      path: '/socket.io',
    })
    socketRef.current = socket

    socket.on('qr_approved', async ({ claim_code }) => {
      setStatus('claiming')
      try {
        const res = await apiQrClaim(claim_code)
        const { token: accessToken, user } = res.data.data
        login(accessToken, user)
        navigate('/chats', { replace: true })
      } catch {
        setStatus('error')
        setError(i18n.language === 'ru' ? 'Не удалось завершить вход' : 'Could not complete sign-in')
      }
    })

    socket.on('qr_rejected', () => {
      setStatus('expired')
      setError(i18n.language === 'ru' ? 'Вход отменён на телефоне' : 'Cancelled on phone')
    })

    socket.on('connect_error', (err) => {
      // Token expired/used on the server side → the namespace will refuse handshake.
      // Treat as expired so the UI offers a fresh QR.
      if (/expired|closed|unknown|required/i.test(err.message || '')) {
        setStatus('expired')
      }
    })

    return () => { socket.disconnect(); socketRef.current = null }
  }, [token, status]) // eslint-disable-line react-hooks/exhaustive-deps

  // ── Countdown ──────────────────────────────────────────────────────────
  useEffect(() => {
    if (!expiresAt || status !== 'waiting') { setRemaining(null); return }
    const tick = () => {
      const left = Math.max(0, Math.round((new Date(expiresAt).getTime() - Date.now()) / 1000))
      setRemaining(left)
      if (left === 0) setStatus('expired')
    }
    tick()
    const id = setInterval(tick, 1000)
    return () => clearInterval(id)
  }, [expiresAt, status])

  const regenerate = () => { regenerateKeyRef.current += 1; /* force useEffect deps to re-run via state set */ setStatus('loading') }

  const qrValue = token ? `${QR_CONTENT_PREFIX}${token}` : null

  // ── Render ─────────────────────────────────────────────────────────────
  const label = (ru, en) => i18n.language === 'ru' ? ru : en

  return (
    <div className="flex flex-col items-center gap-5">
      {/* Heading */}
      <div className="text-center">
        <h2 style={{ fontFamily: 'var(--font-display)', fontWeight: 600, fontSize: 16, color: 'var(--text-1)', letterSpacing: '-0.01em' }}>
          {label('Вход по QR-коду', 'Sign in by QR')}
        </h2>
        <p style={{ fontSize: 12, color: 'var(--text-3)', marginTop: 6, lineHeight: 1.5, maxWidth: 260 }}>
          {label(
            'Откройте приложение на телефоне, зайдите в Настройки → Устройства и наведите камеру на этот код.',
            'Open the app on your phone, go to Settings → Devices and point the camera at this code.'
          )}
        </p>
      </div>

      {/* QR frame */}
      <div
        className="relative rounded-2xl flex items-center justify-center"
        style={{
          width: 232, height: 232,
          background: 'white',
          padding: 16,
          boxShadow: '0 12px 40px rgba(91,124,246,0.18), 0 0 0 1px rgba(255,255,255,0.08)',
        }}
      >
        <AnimatePresence mode="wait">
          {status === 'loading' && (
            <motion.div
              key="loading"
              initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
              className="flex items-center justify-center w-full h-full"
            >
              <motion.div
                animate={{ rotate: 360 }}
                transition={{ duration: 1.2, repeat: Infinity, ease: 'linear' }}
                className="w-8 h-8 rounded-full"
                style={{ border: '3px solid var(--accent-lo)', borderTopColor: 'var(--accent)' }}
              />
            </motion.div>
          )}

          {status === 'waiting' && qrValue && (
            <motion.div
              key="qr"
              initial={{ opacity: 0, scale: 0.96 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.96 }}
              transition={{ duration: 0.22 }}
            >
              <QRCodeSVG
                value={qrValue}
                size={200}
                level="M"
                bgColor="#ffffff"
                fgColor="#0b0f19"
                marginSize={0}
              />
            </motion.div>
          )}

          {(status === 'claiming' || status === 'expired' || status === 'error') && (
            <motion.div
              key={status}
              initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
              className="flex flex-col items-center justify-center gap-3 px-4 text-center"
              style={{ color: '#0b0f19' }}
            >
              {status === 'claiming' && (
                <>
                  <motion.div
                    animate={{ rotate: 360 }}
                    transition={{ duration: 1, repeat: Infinity, ease: 'linear' }}
                    className="w-9 h-9 rounded-full"
                    style={{ border: '3px solid rgba(91,124,246,0.22)', borderTopColor: '#2B4EDB' }}
                  />
                  <p style={{ fontSize: 13, fontWeight: 600 }}>{label('Входим…', 'Signing in…')}</p>
                </>
              )}
              {status === 'expired' && (
                <>
                  <svg width="30" height="30" viewBox="0 0 24 24" fill="none" stroke="#EF4444" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                    <circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/>
                  </svg>
                  <p style={{ fontSize: 13, fontWeight: 600 }}>
                    {error || label('Код истёк', 'Code expired')}
                  </p>
                </>
              )}
              {status === 'error' && (
                <>
                  <svg width="30" height="30" viewBox="0 0 24 24" fill="none" stroke="#EF4444" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                    <circle cx="12" cy="12" r="10"/><line x1="15" y1="9" x2="9" y2="15"/><line x1="9" y1="9" x2="15" y2="15"/>
                  </svg>
                  <p style={{ fontSize: 13, fontWeight: 600 }}>
                    {error || label('Ошибка', 'Error')}
                  </p>
                </>
              )}
            </motion.div>
          )}
        </AnimatePresence>

        {/* Corner accents — decorative */}
        {status === 'waiting' && (
          <>
            {[
              { top: 6, left: 6, borderTop: '2px solid var(--accent)', borderLeft: '2px solid var(--accent)' },
              { top: 6, right: 6, borderTop: '2px solid var(--accent)', borderRight: '2px solid var(--accent)' },
              { bottom: 6, left: 6, borderBottom: '2px solid var(--accent)', borderLeft: '2px solid var(--accent)' },
              { bottom: 6, right: 6, borderBottom: '2px solid var(--accent)', borderRight: '2px solid var(--accent)' },
            ].map((corner, i) => (
              <span key={i} className="absolute pointer-events-none" style={{ width: 14, height: 14, borderTopLeftRadius: i === 0 ? 4 : 0, borderTopRightRadius: i === 1 ? 4 : 0, borderBottomLeftRadius: i === 2 ? 4 : 0, borderBottomRightRadius: i === 3 ? 4 : 0, ...corner }} />
            ))}
          </>
        )}
      </div>

      {/* Timer / hint */}
      <div className="flex flex-col items-center gap-2 min-h-[28px]">
        {status === 'waiting' && remaining !== null && (
          <span style={{ fontSize: 12, color: 'var(--text-3)', letterSpacing: '0.02em' }}>
            {label(`Код действителен ${remaining} с`, `Valid for ${remaining} s`)}
          </span>
        )}
        {status === 'expired' && (
          <button
            type="button"
            onClick={regenerate}
            className="px-4 py-1.5 rounded-xl text-xs font-semibold transition-all hover:opacity-90 active:scale-95"
            style={{ background: 'var(--accent)', color: '#fff' }}
          >
            {label('Сгенерировать новый', 'Generate new code')}
          </button>
        )}
      </div>

      {/* Back to password */}
      <button
        type="button"
        onClick={onBackToPassword}
        className="text-xs font-medium transition-colors"
        style={{ color: 'var(--accent-hi)' }}
      >
        {label('← Войти через пароль', '← Sign in with password')}
      </button>
    </div>
  )
}
