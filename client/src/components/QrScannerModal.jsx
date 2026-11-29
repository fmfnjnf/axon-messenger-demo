// Mobile-side QR scanner + password-confirm modal. Opened from Settings
// → Devices → "Scan QR". Flow:
//   1. Request camera, render live <video>.
//   2. Each animation frame: grab frame into canvas, run jsQR on imageData.
//   3. On decode → extract token from "axon-qr:<token>" prefix.
//   4. POST /qr/scan → show confirm card with desktop device / location.
//   5. User types password → POST /qr/confirm → close modal on success.
//
// jsQR is pure JS so it works on iOS Safari where BarcodeDetector isn't
// available. Camera constraints prefer the back camera on phones.

import { useEffect, useRef, useState } from 'react'
import jsQR from 'jsqr'
import { motion, AnimatePresence } from 'framer-motion'
import { useTranslation } from 'react-i18next'
import { apiQrScan, apiQrConfirm, apiQrReject } from '../api/auth'

const QR_CONTENT_PREFIX = 'axon-qr:'

export default function QrScannerModal({ onClose }) {
  const { i18n } = useTranslation()
  const label = (ru, en) => i18n.language === 'ru' ? ru : en

  const videoRef   = useRef(null)
  const canvasRef  = useRef(null)
  const rafRef     = useRef(null)
  const streamRef  = useRef(null)

  const [phase, setPhase] = useState('scanning')
    // scanning | scanned | confirming | success | error
  const [error, setError] = useState(null)
  const [scannedInfo, setScannedInfo] = useState(null) // { token, device_label, location, ip_address }
  const [password, setPassword] = useState('')
  const [submitting, setSubmitting] = useState(false)

  // ── Camera + jsQR loop ─────────────────────────────────────────────────
  useEffect(() => {
    if (phase !== 'scanning') return
    let cancelled = false
    ;(async () => {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } },
          audio: false,
        })
        if (cancelled) { stream.getTracks().forEach(t => t.stop()); return }
        streamRef.current = stream
        const video = videoRef.current
        if (!video) return
        video.srcObject = stream
        video.setAttribute('playsinline', 'true')
        await video.play().catch(() => {})

        const canvas = canvasRef.current
        const ctx = canvas.getContext('2d', { willReadFrequently: true })

        const loop = () => {
          if (cancelled || !videoRef.current) return
          if (video.readyState === video.HAVE_ENOUGH_DATA) {
            const w = video.videoWidth
            const h = video.videoHeight
            if (w && h) {
              canvas.width = w
              canvas.height = h
              ctx.drawImage(video, 0, 0, w, h)
              const imageData = ctx.getImageData(0, 0, w, h)
              const code = jsQR(imageData.data, w, h, { inversionAttempts: 'dontInvert' })
              if (code && code.data && code.data.startsWith(QR_CONTENT_PREFIX)) {
                handleDecoded(code.data.slice(QR_CONTENT_PREFIX.length))
                return // stop the loop — handleDecoded moves phase
              }
            }
          }
          rafRef.current = requestAnimationFrame(loop)
        }
        rafRef.current = requestAnimationFrame(loop)
      } catch (err) {
        if (cancelled) return
        setPhase('error')
        setError(
          err.name === 'NotAllowedError'
            ? label('Нет доступа к камере', 'Camera permission denied')
            : label('Камера недоступна', 'Camera unavailable')
        )
      }
    })()

    return () => {
      cancelled = true
      if (rafRef.current) cancelAnimationFrame(rafRef.current)
      if (streamRef.current) {
        streamRef.current.getTracks().forEach(t => t.stop())
        streamRef.current = null
      }
    }
  }, [phase]) // eslint-disable-line react-hooks/exhaustive-deps

  const handleDecoded = async (token) => {
    setPhase('scanned')
    try {
      const res = await apiQrScan(token)
      setScannedInfo({ token, ...res.data.data })
      setPhase('confirming')
    } catch (err) {
      setPhase('error')
      setError(err?.response?.data?.error || label('Недействительный код', 'Invalid code'))
    }
  }

  const handleConfirm = async (e) => {
    e?.preventDefault?.()
    if (!scannedInfo?.token || !password) return
    setSubmitting(true)
    try {
      await apiQrConfirm(scannedInfo.token, password)
      setPhase('success')
      setTimeout(() => onClose?.(), 900)
    } catch (err) {
      setError(err?.response?.data?.error || label('Неверный пароль', 'Incorrect password'))
    } finally {
      setSubmitting(false)
    }
  }

  const handleCancel = async () => {
    if (scannedInfo?.token) {
      try { await apiQrReject(scannedInfo.token) } catch { /* best effort */ }
    }
    onClose?.()
  }

  const handleRetry = () => {
    setError(null)
    setScannedInfo(null)
    setPassword('')
    setPhase('scanning')
  }

  // ── Render ─────────────────────────────────────────────────────────────
  return (
    <motion.div
      initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
      className="fixed inset-0 z-[200] flex flex-col"
      style={{ background: 'rgba(5,8,14,0.96)', backdropFilter: 'blur(12px)', WebkitBackdropFilter: 'blur(12px)' }}
    >
      {/* Header */}
      <div
        className="flex items-center justify-between px-4 shrink-0"
        style={{
          height: 56,
        }}
      >
        <button
          onClick={handleCancel}
          className="w-10 h-10 rounded-xl flex items-center justify-center active:scale-90 transition-transform"
          style={{ color: 'var(--text-1)' }}
          aria-label={label('Закрыть', 'Close')}
        >
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
            <path strokeLinecap="round" strokeLinejoin="round" d="M18 6L6 18M6 6l12 12" />
          </svg>
        </button>
        <span style={{ fontSize: 15, fontWeight: 600, color: 'var(--text-1)', fontFamily: 'var(--font-display)' }}>
          {label('Сканер QR', 'QR scanner')}
        </span>
        <div style={{ width: 40 }} />
      </div>

      {/* Body — viewport swaps between scanner / confirm card */}
      <div className="flex-1 overflow-hidden relative">
        <AnimatePresence mode="wait">
          {/* ── Scanning ── */}
          {(phase === 'scanning' || phase === 'scanned') && (
            <motion.div
              key="scanner"
              initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
              className="absolute inset-0 flex flex-col"
            >
              <div className="flex-1 relative overflow-hidden">
                <video
                  ref={videoRef}
                  className="absolute inset-0 w-full h-full object-cover"
                  muted
                  playsInline
                />
                <canvas ref={canvasRef} className="hidden" />

                {/* Dimmed overlay with a window cut-out */}
                <div className="absolute inset-0 pointer-events-none flex items-center justify-center">
                  <div
                    className="relative"
                    style={{
                      width: 'min(72vw, 280px)',
                      height: 'min(72vw, 280px)',
                      boxShadow: '0 0 0 9999px rgba(5,8,14,0.55)',
                      borderRadius: 24,
                    }}
                  >
                    {/* scan line */}
                    {phase === 'scanning' && (
                      <motion.div
                        className="absolute left-3 right-3 rounded-full"
                        style={{ height: 2, background: 'linear-gradient(90deg, transparent, var(--accent-hi), transparent)' }}
                        animate={{ top: ['5%', '92%', '5%'] }}
                        transition={{ duration: 2.2, repeat: Infinity, ease: 'easeInOut' }}
                      />
                    )}
                    {/* corner frame */}
                    {[
                      { top: 0, left: 0, borderTop: '3px solid var(--accent-hi)', borderLeft: '3px solid var(--accent-hi)', borderTopLeftRadius: 22 },
                      { top: 0, right: 0, borderTop: '3px solid var(--accent-hi)', borderRight: '3px solid var(--accent-hi)', borderTopRightRadius: 22 },
                      { bottom: 0, left: 0, borderBottom: '3px solid var(--accent-hi)', borderLeft: '3px solid var(--accent-hi)', borderBottomLeftRadius: 22 },
                      { bottom: 0, right: 0, borderBottom: '3px solid var(--accent-hi)', borderRight: '3px solid var(--accent-hi)', borderBottomRightRadius: 22 },
                    ].map((c, i) => (
                      <span key={i} className="absolute" style={{ width: 28, height: 28, ...c }} />
                    ))}
                  </div>
                </div>
              </div>
              {/* Instruction */}
              <div className="shrink-0 py-5 px-6 text-center" style={{ paddingBottom: 24 }}>
                <p style={{ fontSize: 13, color: 'var(--text-2)', lineHeight: 1.5 }}>
                  {phase === 'scanning'
                    ? label('Наведите камеру на QR-код на экране компьютера', 'Point the camera at the QR code shown on your computer')
                    : label('Обрабатываем…', 'Processing…')}
                </p>
              </div>
            </motion.div>
          )}

          {/* ── Confirm password ── */}
          {phase === 'confirming' && scannedInfo && (
            <motion.div
              key="confirm"
              initial={{ opacity: 0, y: 16 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: 16 }}
              className="absolute inset-0 flex items-center justify-center px-5"
            >
              <form
                onSubmit={handleConfirm}
                className="w-full max-w-sm rounded-2xl p-6 flex flex-col gap-5"
                style={{ background: 'var(--surface-1)', border: '1px solid var(--border-md)', boxShadow: '0 24px 60px rgba(0,0,0,0.45)' }}
              >
                <div className="flex flex-col items-center gap-3">
                  <div
                    className="w-14 h-14 rounded-2xl flex items-center justify-center"
                    style={{ background: 'var(--accent-lo)', border: '1px solid var(--accent-glow)' }}
                  >
                    <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="var(--accent-hi)" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
                      <rect x="2" y="4" width="20" height="12" rx="2" />
                      <line x1="8" y1="20" x2="16" y2="20" />
                      <line x1="12" y1="16" x2="12" y2="20" />
                    </svg>
                  </div>
                  <div className="text-center">
                    <h3 style={{ fontFamily: 'var(--font-display)', fontWeight: 600, fontSize: 16, color: 'var(--text-1)' }}>
                      {label('Подтвердить вход?', 'Authorize sign-in?')}
                    </h3>
                    <p style={{ fontSize: 12, color: 'var(--text-3)', marginTop: 4, lineHeight: 1.5 }}>
                      {label('Разрешить вход в ваш аккаунт на этом устройстве:', 'Allow sign-in to your account on this device:')}
                    </p>
                  </div>
                </div>

                <div
                  className="rounded-xl px-3.5 py-3 flex flex-col gap-1"
                  style={{ background: 'var(--surface-2)', border: '1px solid var(--border-md)' }}
                >
                  <span className="truncate" style={{ fontSize: 13, fontWeight: 600, color: 'var(--text-1)' }}>
                    {scannedInfo.device_label || label('Неизвестное устройство', 'Unknown device')}
                  </span>
                  <span className="flex items-center gap-1.5 flex-wrap" style={{ fontSize: 11, color: 'var(--text-3)' }}>
                    {scannedInfo.location && <span>{scannedInfo.location}</span>}
                    {scannedInfo.location && scannedInfo.ip_address && <span>·</span>}
                    {scannedInfo.ip_address && <span style={{ opacity: 0.75 }}>{scannedInfo.ip_address}</span>}
                  </span>
                </div>

                <label className="flex flex-col gap-1.5">
                  <span style={{ fontSize: 11, fontWeight: 500, color: 'var(--text-3)', letterSpacing: '0.04em', textTransform: 'uppercase' }}>
                    {label('Пароль', 'Password')}
                  </span>
                  <input
                    type="password"
                    autoFocus
                    autoComplete="current-password"
                    value={password}
                    onChange={e => { setPassword(e.target.value); setError(null) }}
                    className="rounded-xl outline-none text-sm"
                    style={{ background: 'var(--surface-2)', border: '1px solid var(--border-md)', color: 'var(--text-1)', padding: '11px 14px', fontFamily: 'var(--font-ui)' }}
                    onFocus={e => { e.target.style.borderColor = 'var(--accent)'; e.target.style.boxShadow = '0 0 0 3px var(--accent-lo)' }}
                    onBlur={e  => { e.target.style.borderColor = 'var(--border-md)'; e.target.style.boxShadow = 'none' }}
                  />
                </label>

                {error && (
                  <p style={{ fontSize: 12, color: 'var(--danger)', marginTop: -8 }}>{error}</p>
                )}

                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={handleCancel}
                    className="flex-1 py-2.5 rounded-xl text-sm font-semibold transition-all hover:opacity-90 active:scale-95"
                    style={{ background: 'var(--surface-2)', color: 'var(--text-2)', border: '1px solid var(--border-md)' }}
                  >
                    {label('Отмена', 'Cancel')}
                  </button>
                  <button
                    type="submit"
                    disabled={submitting || !password}
                    className="flex-1 py-2.5 rounded-xl text-sm font-semibold text-white transition-all hover:opacity-90 active:scale-95 disabled:opacity-40"
                    style={{ background: 'var(--accent)' }}
                  >
                    {submitting ? label('Входим…', 'Signing in…') : label('Подтвердить', 'Authorize')}
                  </button>
                </div>
              </form>
            </motion.div>
          )}

          {/* ── Success ── */}
          {phase === 'success' && (
            <motion.div
              key="success"
              initial={{ opacity: 0, scale: 0.9 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0 }}
              className="absolute inset-0 flex items-center justify-center"
            >
              <div className="flex flex-col items-center gap-4">
                <motion.div
                  initial={{ scale: 0.4, opacity: 0 }}
                  animate={{ scale: 1, opacity: 1 }}
                  transition={{ type: 'spring', stiffness: 260, damping: 18 }}
                  className="w-16 h-16 rounded-full flex items-center justify-center"
                  style={{ background: 'var(--online)', boxShadow: '0 0 32px rgba(34,197,94,0.45)' }}
                >
                  <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
                    <polyline points="20 6 9 17 4 12" />
                  </svg>
                </motion.div>
                <p style={{ fontSize: 15, fontWeight: 600, color: 'var(--text-1)', fontFamily: 'var(--font-display)' }}>
                  {label('Готово — вход подтверждён', 'Done — sign-in authorized')}
                </p>
              </div>
            </motion.div>
          )}

          {/* ── Error ── */}
          {phase === 'error' && (
            <motion.div
              key="error"
              initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
              className="absolute inset-0 flex items-center justify-center px-6 text-center"
            >
              <div className="flex flex-col items-center gap-4 max-w-xs">
                <div
                  className="w-14 h-14 rounded-2xl flex items-center justify-center"
                  style={{ background: 'rgba(248,113,113,0.14)', border: '1px solid rgba(248,113,113,0.3)' }}
                >
                  <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="var(--danger)" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/>
                  </svg>
                </div>
                <p style={{ fontSize: 14, fontWeight: 600, color: 'var(--text-1)' }}>
                  {error || label('Что-то пошло не так', 'Something went wrong')}
                </p>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={handleRetry}
                    className="px-5 py-2 rounded-xl text-sm font-semibold text-white transition-all hover:opacity-90 active:scale-95"
                    style={{ background: 'var(--accent)' }}
                  >
                    {label('Повторить', 'Try again')}
                  </button>
                  <button
                    type="button"
                    onClick={onClose}
                    className="px-5 py-2 rounded-xl text-sm font-semibold transition-all hover:opacity-90 active:scale-95"
                    style={{ background: 'var(--surface-2)', color: 'var(--text-2)', border: '1px solid var(--border-md)' }}
                  >
                    {label('Закрыть', 'Close')}
                  </button>
                </div>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </motion.div>
  )
}
