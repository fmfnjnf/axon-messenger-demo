import { useEffect, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { AnimatePresence, motion } from 'framer-motion'
import QrLoginPanel from '../components/QrLoginPanel'
import { apiLogin } from '../api/auth'
import { useAuth } from '../context/AuthContext'
import { consumeInviteReferrer } from '../utils/inviteReferrer'
import { subscribePushAfterPermission } from '../hooks/usePushSubscription'
import './Login.css'

// Marketing-side copy for the left art panel + form-top eyebrow/title.
// Auth-form labels (email/password/sign in/etc.) come from the existing
// `auth.*` i18n keys so they stay consistent with Register / forgot-flow.
const LOGIN_COPY = {
  en: {
    artEyebrow: 'your conversations are waiting',
    artHeadlineA: 'Pick up exactly ',
    artHeadlineEm: 'where you left off.',
    artSub: "Everything stays in sync — across the desktop you closed, the phone in your pocket, and the laptop you'll open next.",
    artBubbles: ['Welcome back 👋', '3 new messages while you were away', 'Loading them now'],
    artBubbleTime: 'just now',
    artStatusOk: 'All systems operational',
    artStatusVer: 'v1.0.4',
    artStatusRtt: 'median RTT',

    formEyebrow: 'sign in',
    title: 'Welcome back.',
    subtitle: 'Sign in to your AXON account.',

    emailLabel: 'Email',
    emailPlaceholder: 'you@example.com',
    passwordLabel: 'Password',
    passwordPlaceholder: 'Your password',
    forgot: 'Forgot?',
    capsLock: 'Caps Lock is on',
    rememberMe: 'Keep me signed in',
    submit: 'Sign in',
    submitting: 'Signing in…',
    or: 'OR',
    qrCta: 'Sign in with QR code',
    qrBack: 'Back to password',

    footQuestion: 'New to AXON?',
    footRegister: 'Create an account',
    footLegal: { terms: 'Terms', privacy: 'Privacy', status: 'Status' },
  },
  ru: {
    artEyebrow: 'твои разговоры ждут',
    artHeadlineA: 'Продолжи ровно ',
    artHeadlineEm: 'с того места.',
    artSub: 'Всё синхронизировано — между ноутбуком, который ты закрыл, телефоном в кармане и десктопом, который сейчас откроешь.',
    artBubbles: ['С возвращением 👋', '3 новых сообщения, пока тебя не было', 'Загружаю их'],
    artBubbleTime: 'только что',
    artStatusOk: 'Все системы работают',
    artStatusVer: 'v1.0.4',
    artStatusRtt: 'медиан. RTT',

    formEyebrow: 'вход',
    title: 'С возвращением.',
    subtitle: 'Войди в свой аккаунт AXON.',

    emailLabel: 'Email',
    emailPlaceholder: 'ты@example.com',
    passwordLabel: 'Пароль',
    passwordPlaceholder: 'Твой пароль',
    forgot: 'Забыл?',
    capsLock: 'Включён Caps Lock',
    rememberMe: 'Запомнить меня',
    submit: 'Войти',
    submitting: 'Входим…',
    or: 'ИЛИ',
    qrCta: 'Войти по QR-коду',
    qrBack: 'Вернуться к паролю',

    footQuestion: 'Ещё нет аккаунта?',
    footRegister: 'Создать аккаунт',
    footLegal: { terms: 'Условия', privacy: 'Приватность', status: 'Статус' },
  },
}

export default function Login() {
  const navigate = useNavigate()
  const { login } = useAuth()
  const { t, i18n } = useTranslation()
  const passwordRef = useRef(null)

  const [mode, setMode] = useState('password') // 'password' | 'qr'
  const [form, setForm] = useState({ email: '', password: '' })
  const [errors, setErrors] = useState({})
  const [serverError, setServerError] = useState('')
  const [banError, setBanError] = useState({ active: false, reason: null })
  const [loading, setLoading] = useState(false)
  const [showPassword, setShowPassword] = useState(false)
  const [capsOn, setCapsOn] = useState(false)
  const [rememberMe, setRememberMe] = useState(true)

  const lang = i18n.language?.startsWith('ru') ? 'ru' : 'en'
  const c = LOGIN_COPY[lang]
  const currentLang = lang.toUpperCase()

  // Caps Lock detection — only while the password field has focus.
  useEffect(() => {
    const el = passwordRef.current
    if (!el) return
    const onKey = (e) => {
      if (e.getModifierState && typeof e.getModifierState === 'function') {
        setCapsOn(e.getModifierState('CapsLock'))
      }
    }
    const onBlur = () => setCapsOn(false)
    el.addEventListener('keydown', onKey)
    el.addEventListener('keyup', onKey)
    el.addEventListener('blur', onBlur)
    return () => {
      el.removeEventListener('keydown', onKey)
      el.removeEventListener('keyup', onKey)
      el.removeEventListener('blur', onBlur)
    }
  }, [mode]) // re-attach when mode flips back to 'password'

  const validate = () => {
    const errs = {}
    if (!form.email.trim()) errs.email = t('auth.emailRequired')
    else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.email)) errs.email = t('auth.emailInvalid')
    if (!form.password) errs.password = t('auth.passwordRequired')
    return errs
  }

  const handleSubmit = async (e) => {
    e.preventDefault()
    const errs = validate()
    if (Object.keys(errs).length) { setErrors(errs); return }
    setLoading(true); setServerError(''); setBanError({ active: false, reason: null })
    try {
      const res = await apiLogin({ email: form.email, password: form.password })
      const { token, user } = res.data.data
      login(token, user)
      Notification.requestPermission().then((permission) => {
        if (permission === 'granted') subscribePushAfterPermission()
      }).catch(() => {})
      const referrer = consumeInviteReferrer()
      navigate(referrer ? `/invite/${referrer}` : '/chats', { replace: true })
    } catch (err) {
      if (err.response?.status === 403) {
        setBanError({ active: true, reason: err.response.data?.data?.ban_reason || null })
      } else {
        setServerError(err.response?.data?.error || t('auth.incorrectCredentials'))
      }
    } finally {
      setLoading(false)
    }
  }

  const set = (field) => (e) => {
    setForm((f) => ({ ...f, [field]: e.target.value }))
    setErrors((errs) => ({ ...errs, [field]: undefined }))
  }

  const toggleLang = () => {
    // Manual toggle is in-session; useLanguageDetection re-resolves
    // from IP on the next page load for unauthenticated users.
    i18n.changeLanguage(lang === 'ru' ? 'en' : 'ru')
  }

  return (
    <div className="auth-shell">
      <div className="shell">

        {/* ── Left: brand + ambient art (hidden ≤920px) ───────────── */}
        <aside className="panel-art">
          {/* Desktop brand mark — clickable, navigates to /about. The
              mobile counterpart uses .brand-mobile (also a Link). */}
          <Link to="/about" className="brand" aria-label="AXON — back to homepage">
            <span className="brand-mark">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="white" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <circle cx="12" cy="12" r="2.5" />
                <circle cx="5"  cy="6"  r="1.5" />
                <circle cx="19" cy="6"  r="1.5" />
                <circle cx="5"  cy="18" r="1.5" />
                <circle cx="19" cy="18" r="1.5" />
                <path d="M12 9.5L5.5 7M12 9.5L18.5 7M12 14.5L5.5 17M12 14.5L18.5 17" />
              </svg>
            </span>
            AXON
          </Link>

          <div className="art-center">
            <p className="art-eyebrow">{c.artEyebrow}</p>
            <h2 className="art-headline">
              {c.artHeadlineA}<em>{c.artHeadlineEm}</em>
            </h2>
            <p className="art-sub">{c.artSub}</p>

            <div className="art-bubbles">
              <div className="bubble them">{c.artBubbles[0]}</div>
              <div className="bubble them">{c.artBubbles[1]}</div>
              <div className="bubble me">
                {c.artBubbles[2]}
                <span className="time">{c.artBubbleTime}</span>
              </div>
              <div className="typing-row">
                <div className="typing"><span /><span /><span /></div>
              </div>
            </div>
          </div>

          <div className="art-foot">
            <span className="stat"><span className="pip-on" />{c.artStatusOk}</span>
            <span className="stat"><b>{c.artStatusVer}</b></span>
            <span className="stat">{c.artStatusRtt} <b>142ms</b></span>
          </div>
        </aside>

        {/* ── Right: form ─────────────────────────────────────────── */}
        <main className="panel-form">

          <div className="form-top">
            <Link to="/about" className="brand-mobile" aria-label="AXON — back to homepage">AXON</Link>
            <span />
            <button
              type="button"
              className="lang"
              aria-label={`Language: ${currentLang}`}
              onClick={toggleLang}
            >
              <span className="pip" />
              {currentLang}
            </button>
          </div>

          <div className="form-wrap">
            <AnimatePresence mode="wait">
              {mode === 'qr' ? (
                <motion.div
                  key="qr"
                  className="qr-mode"
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -8 }}
                  transition={{ duration: 0.22 }}
                >
                  {/* QrLoginPanel ships its own "← Sign in with password"
                      link at the bottom of the panel — don't add a second
                      one here. */}
                  <QrLoginPanel onBackToPassword={() => setMode('password')} />
                </motion.div>
              ) : (
                <motion.div
                  key="password"
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -8 }}
                  transition={{ duration: 0.22 }}
                >
                  <p className="form-eyebrow">{c.formEyebrow}</p>
                  <h1>{c.title}</h1>
                  <p className="form-sub">{c.subtitle}</p>

                  {serverError && (
                    <div className="form-error" role="alert">
                      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><circle cx="12" cy="12" r="10" /><line x1="12" y1="8" x2="12" y2="12" /><line x1="12" y1="16" x2="12.01" y2="16" /></svg>
                      <span>{serverError}</span>
                    </div>
                  )}

                  {banError.active && (
                    <div className="form-error" role="alert">
                      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><circle cx="12" cy="12" r="10" /><line x1="4.93" y1="4.93" x2="19.07" y2="19.07" /></svg>
                      <span>
                        {t('auth.accessRestricted')}
                        {banError.reason && (
                          <span className="reason">{t('auth.banReason', { reason: banError.reason })}</span>
                        )}
                      </span>
                    </div>
                  )}

                  <form onSubmit={handleSubmit} noValidate>
                    {/* Email */}
                    <div className="field">
                      <label className="field-label" htmlFor="email">{c.emailLabel}</label>
                      <div className={`input-wrap${errors.email ? ' has-error' : ''}`}>
                        <span className="leading">
                          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                            <rect x="3" y="5" width="18" height="14" rx="2" />
                            <path d="M3 7l9 6 9-6" />
                          </svg>
                        </span>
                        <input
                          id="email"
                          type="email"
                          value={form.email}
                          onChange={set('email')}
                          placeholder={c.emailPlaceholder}
                          autoComplete="email"
                          required
                        />
                      </div>
                      <div className={`field-meta${errors.email ? ' error' : ''}`}>
                        {errors.email && (
                          <>
                            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="10" /><line x1="12" y1="8" x2="12" y2="12" /><line x1="12" y1="16" x2="12.01" y2="16" /></svg>
                            {errors.email}
                          </>
                        )}
                      </div>
                    </div>

                    {/* Password */}
                    <div className="field">
                      <label className="field-label" htmlFor="password">
                        {c.passwordLabel}
                        <Link to="/forgot-password" className="hint">{c.forgot}</Link>
                      </label>
                      <div className={`input-wrap${errors.password ? ' has-error' : ''}`}>
                        <span className="leading">
                          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                            <rect x="4" y="11" width="16" height="10" rx="2" />
                            <path d="M8 11V7a4 4 0 018 0v4" />
                          </svg>
                        </span>
                        <input
                          id="password"
                          ref={passwordRef}
                          type={showPassword ? 'text' : 'password'}
                          value={form.password}
                          onChange={set('password')}
                          placeholder={c.passwordPlaceholder}
                          autoComplete="current-password"
                          required
                        />
                        <button
                          type="button"
                          className="trailing"
                          onClick={() => setShowPassword((v) => !v)}
                          aria-label={showPassword ? 'Hide password' : 'Show password'}
                        >
                          {showPassword ? (
                            <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                              <path d="M17.94 17.94A10.94 10.94 0 0112 20c-7 0-11-8-11-8a19.5 19.5 0 015.06-5.94M9.9 4.24A11 11 0 0112 4c7 0 11 8 11 8a19.5 19.5 0 01-2.16 3.19m-6.72-1.07a3 3 0 11-4.24-4.24" />
                              <path d="M1 1l22 22" />
                            </svg>
                          ) : (
                            <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                              <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" />
                              <circle cx="12" cy="12" r="3" />
                            </svg>
                          )}
                        </button>
                      </div>
                      <div className={`field-meta${errors.password ? ' error' : capsOn ? ' warn' : ''}`}>
                        {errors.password ? (
                          <>
                            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="10" /><line x1="12" y1="8" x2="12" y2="12" /><line x1="12" y1="16" x2="12.01" y2="16" /></svg>
                            {errors.password}
                          </>
                        ) : capsOn ? (
                          <>
                            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M12 8l-6 6h12z" /><rect x="6" y="16" width="12" height="3" rx="1" /></svg>
                            {c.capsLock}
                          </>
                        ) : null}
                      </div>
                    </div>

                    <div className="form-row">
                      <label className="check">
                        <input
                          type="checkbox"
                          checked={rememberMe}
                          onChange={(e) => setRememberMe(e.target.checked)}
                        />
                        <span className="box">
                          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3.5" strokeLinecap="round" strokeLinejoin="round">
                            <polyline points="20 6 9 17 4 12" />
                          </svg>
                        </span>
                        {c.rememberMe}
                      </label>
                    </div>

                    <button className="btn-submit" type="submit" disabled={loading}>
                      {loading ? c.submitting : c.submit}
                      {!loading && (
                        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
                          <path d="M5 12h14M13 5l7 7-7 7" />
                        </svg>
                      )}
                    </button>

                    <div className="divider">{c.or}</div>

                    <button className="btn-passkey" type="button" onClick={() => setMode('qr')}>
                      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                        <rect x="3" y="3" width="7" height="7" rx="1" />
                        <rect x="14" y="3" width="7" height="7" rx="1" />
                        <rect x="3" y="14" width="7" height="7" rx="1" />
                        <path d="M14 14h3v3h-3zM18 18h3v3h-3zM14 19h2M19 14v2" />
                      </svg>
                      {c.qrCta}
                    </button>
                  </form>
                </motion.div>
              )}
            </AnimatePresence>
          </div>

          <div className="form-foot">
            <span>
              {c.footQuestion}{' '}
              <Link to="/register" className="register-link">
                {c.footRegister}
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M5 12h14M13 5l7 7-7 7" />
                </svg>
              </Link>
            </span>
            <span className="legal">
              <Link to="/terms">{c.footLegal.terms}</Link>
              <Link to="/terms">{c.footLegal.privacy}</Link>
              <a href="#">{c.footLegal.status}</a>
            </span>
          </div>
        </main>
      </div>
    </div>
  )
}
