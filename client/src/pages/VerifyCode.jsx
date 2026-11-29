import { useState } from 'react'
import { useNavigate, useLocation, Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { apiVerifyCode } from '../api/auth'

export default function VerifyCode() {
  const navigate = useNavigate()
  const { state } = useLocation()
  const { t } = useTranslation()
  const email = state?.email || ''

  const [code, setCode] = useState('')
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)

  // Redirect away if there's no email in state (user landed here directly)
  if (!email) {
    navigate('/forgot-password', { replace: true })
    return null
  }

  const handleSubmit = async (e) => {
    e.preventDefault()
    if (code.length !== 6) return setError(t('auth.codeRequired'))

    setLoading(true)
    setError('')
    try {
      await apiVerifyCode({ email, code })
      navigate('/reset-password', { state: { email, code } })
    } catch (err) {
      setError(err.response?.data?.error || t('auth.codeInvalid'))
    } finally {
      setLoading(false)
    }
  }

  return (
    <main
      className="flex-1 flex items-center justify-center px-4 py-12 relative overflow-hidden noise"
      style={{ background: 'var(--bg)' }}
    >
      <div className="orb orb-1" style={{ width: 400, height: 400, top: '-20%', left: '30%', background: 'var(--accent)', opacity: 0.10, filter: 'blur(90px)' }} />

      <div className="relative z-10 w-full max-w-sm">
        {/* Logo */}
        <div className="text-center mb-8">
          <div
            className="inline-flex items-center justify-center w-12 h-12 rounded-2xl mb-4"
            style={{ background: 'var(--accent-lo)', border: '1px solid rgba(91,124,246,0.25)' }}
          >
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="var(--accent-hi)" strokeWidth="1.75">
              <path strokeLinecap="round" strokeLinejoin="round" d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z"/>
            </svg>
          </div>
          <h1
            className="mb-1"
            style={{ fontFamily: 'var(--font-display)', fontWeight: 700, fontSize: 22, color: 'var(--text-1)', letterSpacing: '-0.02em' }}
          >
            {t('auth.verifyTitle')}
          </h1>
          <p style={{ color: 'var(--text-2)', fontSize: 13 }}>
            {t('auth.verifySubtitle')}
          </p>
          <p style={{ color: 'var(--text-1)', fontSize: 13, fontWeight: 600, marginTop: 2 }}>
            {email}
          </p>
        </div>

        {/* Card */}
        <div
          className="rounded-2xl p-7"
          style={{ background: 'var(--surface-1)', border: '1px solid var(--border-md)' }}
        >
          {error && (
            <div
              className="mb-5 px-3.5 py-2.5 rounded-xl text-sm flex items-center gap-2"
              style={{ background: 'rgba(248,113,113,0.08)', border: '1px solid rgba(248,113,113,0.2)', color: 'var(--danger)' }}
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg>
              {error}
            </div>
          )}

          <form onSubmit={handleSubmit} className="flex flex-col gap-4" noValidate>
            <div className="flex flex-col gap-1.5">
              <label
                htmlFor="code"
                className="text-xs font-semibold uppercase tracking-widest"
                style={{ color: 'var(--text-3)', letterSpacing: '0.1em' }}
              >
                {t('auth.verificationCodeLabel')}
              </label>
              <input
                id="code"
                type="text"
                inputMode="numeric"
                maxLength={6}
                value={code}
                onChange={(e) => { setCode(e.target.value.replace(/\D/g, '')); setError('') }}
                placeholder="000000"
                autoComplete="one-time-code"
                className="w-full rounded-xl text-sm outline-none transition-all duration-150 text-center"
                style={{
                  background: 'var(--surface-2)',
                  border: `1px solid ${error ? 'var(--danger)' : 'var(--border-md)'}`,
                  color: 'var(--text-1)',
                  padding: '14px',
                  fontFamily: 'var(--font-ui)',
                  fontSize: 28,
                  fontWeight: 700,
                  letterSpacing: 12,
                }}
                onFocus={e => {
                  e.target.style.borderColor = error ? 'var(--danger)' : 'var(--accent)'
                  e.target.style.boxShadow = error
                    ? '0 0 0 3px rgba(248,113,113,0.12)'
                    : '0 0 0 3px var(--accent-lo)'
                }}
                onBlur={e => {
                  e.target.style.borderColor = error ? 'var(--danger)' : 'var(--border-md)'
                  e.target.style.boxShadow = 'none'
                }}
              />
              {error && (
                <span className="text-xs flex items-center gap-1" style={{ color: 'var(--danger)' }}>
                  <svg width="12" height="12" viewBox="0 0 12 12" fill="currentColor">
                    <path d="M6 1a5 5 0 100 10A5 5 0 006 1zm0 7.5a.75.75 0 110-1.5.75.75 0 010 1.5zm.5-3a.5.5 0 01-1 0V4a.5.5 0 011 0v1.5z"/>
                  </svg>
                  {error}
                </span>
              )}
            </div>

            <button
              type="submit"
              disabled={loading || code.length !== 6}
              className="w-full py-2.5 rounded-xl text-white font-semibold text-sm transition-all hover:opacity-90 active:scale-95 disabled:opacity-50 mt-1"
              style={{ background: 'var(--accent)', fontFamily: 'var(--font-ui)', boxShadow: loading ? 'none' : '0 0 20px var(--accent-glow)' }}
            >
              {loading ? t('auth.verifying') : t('auth.verifyCode')}
            </button>
          </form>
        </div>

        <p className="text-center text-sm mt-5" style={{ color: 'var(--text-3)' }}>
          {t('auth.didntReceive')}{' '}
          <Link to="/forgot-password" style={{ color: 'var(--accent-hi)' }} className="font-medium hover:underline">
            {t('auth.tryAgain')}
          </Link>
        </p>
      </div>
    </main>
  )
}
