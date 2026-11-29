import { useEffect, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { apiRegister, apiVerifyRegistration, apiResendRegistrationCode } from '../api/auth'
import { useAuth } from '../context/AuthContext'
import { consumeInviteReferrer } from '../utils/inviteReferrer'
import './Login.css'

// Two-step register flow:
//   step 1 — collect full_name + email + password + ToS
//   step 2 — enter the 6-digit code that landed in the candidate's inbox
//
// Step 2 mirrors the ForgotPassword wizard's verify pane exactly: six
// single-char inputs, paste-into-cell support, auto-advance on the 6th
// digit, shake on bad code, 30-second resend cooldown. Reusing the
// .pane / .code-grid / .resend CSS classes from Login.css keeps both
// flows visually identical so users build one mental model.
//
// On successful verify we call login(token, user) — same as the old
// one-shot register did — and route to the original destination
// (invite referrer if present, otherwise /chats).
const REGISTER_COPY = {
  en: {
    artEyebrow: '30 seconds, no friction',
    artHeadlineA: 'Make a home for ',
    artHeadlineEm: 'your conversations.',
    artSub: "Email + password, pick a username — that's the whole signup. No phone number, no ad SDKs, no follow-up emails.",
    artBubbles: ['Welcome to AXON 👋', 'Pick a @username', "You're in — let's go"],
    artBubbleTime: 'just now',
    artStatusOk: 'All systems operational',
    artStatusVer: 'v1.0.4',
    artStatusRtt: 'median RTT',

    stepForm:   'Account',
    stepVerify: 'Verify',

    s1Eyebrow: 'sign up',
    s1Title: 'Create your account.',
    s1Subtitle: 'Free forever. No phone number required.',

    nameLabel: 'Full name',
    namePlaceholder: 'Jane Doe',
    emailLabel: 'Email',
    emailPlaceholder: 'you@example.com',
    passwordLabel: 'Password',
    passwordPlaceholder: 'At least 8 characters',
    confirmLabel: 'Confirm password',
    confirmPlaceholder: 'Re-enter your password',
    capsLock: 'Caps Lock is on',

    agreePrefix: 'I agree to the',
    agreeTerms: 'Terms',
    agreeMid: 'and',
    agreeAbuse: 'Abuse policy',
    agreeSuffix: '.',

    s1Submit: 'Send verification code',
    s1Submitting: 'Sending…',

    s2Eyebrow: 'almost there',
    s2Title: 'Check your email.',
    s2SubA: 'We sent a 6-digit code to ',
    s2SubB: '. Enter it to finish creating your account.',
    s2Resend: "Didn't get it? Check spam or",
    s2ResendIn: 'resend in',
    s2ResendNow: 'resend code',
    s2Submit: 'Confirm & sign in',
    s2Submitting: 'Verifying…',
    s2Back: 'Use a different email',

    footQuestion: 'Already have an account?',
    footLogin: 'Sign in',
    footLegal: { terms: 'Terms', privacy: 'Privacy', status: 'Status' },
  },
  ru: {
    artEyebrow: '30 секунд — и ты в деле',
    artHeadlineA: 'Создай дом для ',
    artHeadlineEm: 'своих разговоров.',
    artSub: 'Почта и пароль, выбери юзернейм — это вся регистрация. Без номера телефона, без рекламных SDK, без писем-напоминалок.',
    artBubbles: ['Добро пожаловать в AXON 👋', 'Возьми @юзернейм', 'Готово — поехали'],
    artBubbleTime: 'только что',
    artStatusOk: 'Все системы работают',
    artStatusVer: 'v1.0.4',
    artStatusRtt: 'медиан. RTT',

    stepForm:   'Аккаунт',
    stepVerify: 'Подтверждение',

    s1Eyebrow: 'регистрация',
    s1Title: 'Создай аккаунт.',
    s1Subtitle: 'Бесплатно навсегда. Без номера телефона.',

    nameLabel: 'Полное имя',
    namePlaceholder: 'Иван Иванов',
    emailLabel: 'Email',
    emailPlaceholder: 'ты@example.com',
    passwordLabel: 'Пароль',
    passwordPlaceholder: 'Не менее 8 символов',
    confirmLabel: 'Подтверди пароль',
    confirmPlaceholder: 'Повтори пароль',
    capsLock: 'Включён Caps Lock',

    agreePrefix: 'Я принимаю',
    agreeTerms: 'Условия',
    agreeMid: 'и',
    agreeAbuse: 'Политику жалоб',
    agreeSuffix: '.',

    s1Submit: 'Отправить код',
    s1Submitting: 'Отправляем…',

    s2Eyebrow: 'почти готово',
    s2Title: 'Проверь почту.',
    s2SubA: 'Отправили 6-значный код на ',
    s2SubB: '. Введи его, чтобы завершить регистрацию.',
    s2Resend: 'Не пришёл? Проверь спам или',
    s2ResendIn: 'отправить снова через',
    s2ResendNow: 'отправить ещё раз',
    s2Submit: 'Подтвердить и войти',
    s2Submitting: 'Проверяем…',
    s2Back: 'Другая почта',

    footQuestion: 'Уже есть аккаунт?',
    footLogin: 'Войти',
    footLegal: { terms: 'Условия', privacy: 'Приватность', status: 'Статус' },
  },
}

const UserIcon = () => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <path d="M20 21v-2a4 4 0 00-4-4H8a4 4 0 00-4 4v2" />
    <circle cx="12" cy="7" r="4" />
  </svg>
)
const MailIcon = () => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <rect x="3" y="5" width="18" height="14" rx="2" />
    <path d="M3 7l9 6 9-6" />
  </svg>
)
const LockIcon = () => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <rect x="4" y="11" width="16" height="10" rx="2" />
    <path d="M8 11V7a4 4 0 018 0v4" />
  </svg>
)
const EyeShown = () => (
  <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <path d="M17.94 17.94A10.94 10.94 0 0112 20c-7 0-11-8-11-8a19.5 19.5 0 015.06-5.94M9.9 4.24A11 11 0 0112 4c7 0 11 8 11 8a19.5 19.5 0 01-2.16 3.19m-6.72-1.07a3 3 0 11-4.24-4.24" />
    <path d="M1 1l22 22" />
  </svg>
)
const EyeHidden = () => (
  <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" />
    <circle cx="12" cy="12" r="3" />
  </svg>
)
const FieldErrorIcon = () => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
    <circle cx="12" cy="12" r="10" />
    <line x1="12" y1="8" x2="12" y2="12" />
    <line x1="12" y1="16" x2="12.01" y2="16" />
  </svg>
)
const CapsIcon = () => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <path d="M12 8l-6 6h12z" />
    <rect x="6" y="16" width="12" height="3" rx="1" />
  </svg>
)
const ArrowRight = () => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
    <path d="M5 12h14M13 5l7 7-7 7" />
  </svg>
)
export default function Register() {
  const navigate = useNavigate()
  const { login } = useAuth()
  const { t, i18n } = useTranslation()

  const passwordRef = useRef(null)
  const confirmRef = useRef(null)
  const codeRefs = useRef([])
  const codeGridRef = useRef(null)

  // Wizard state. step 1 = form, step 2 = verify code. We hold the
  // form in state across both steps so a click on s2Back reveals it
  // pre-filled (less re-typing if the user mistyped the email).
  const [step, setStep] = useState(1)
  const [form, setForm] = useState({ full_name: '', email: '', password: '', confirm: '' })
  const [agreed, setAgreed] = useState(false)
  const [errors, setErrors] = useState({})
  const [serverError, setServerError] = useState('')
  const [loading, setLoading] = useState(false)
  const [showPw, setShowPw] = useState(false)
  const [showCf, setShowCf] = useState(false)
  const [capsOn, setCapsOn] = useState(false)

  // Step-2 state.
  const [code, setCode] = useState(['', '', '', '', '', ''])
  const [codeError, setCodeError] = useState(false)
  const [resendIn, setResendIn] = useState(0)

  const lang = i18n.language?.startsWith('ru') ? 'ru' : 'en'
  const c = REGISTER_COPY[lang]
  const currentLang = lang.toUpperCase()

  // Caps Lock detection across both password fields. Either field having
  // focus + caps-lock on flips the meta to "warn". Only attaches when
  // the form pane is mounted so we don't bind listeners on stale refs.
  useEffect(() => {
    if (step !== 1) return
    const els = [passwordRef.current, confirmRef.current].filter(Boolean)
    if (!els.length) return
    const onKey = (e) => {
      if (e.getModifierState && typeof e.getModifierState === 'function') {
        setCapsOn(e.getModifierState('CapsLock'))
      }
    }
    const onBlur = () => setCapsOn(false)
    els.forEach((el) => {
      el.addEventListener('keydown', onKey)
      el.addEventListener('keyup', onKey)
      el.addEventListener('blur', onBlur)
    })
    return () => {
      els.forEach((el) => {
        el.removeEventListener('keydown', onKey)
        el.removeEventListener('keyup', onKey)
        el.removeEventListener('blur', onBlur)
      })
    }
  }, [step])

  // Resend countdown — ticks down once per second; the resend button is
  // disabled while > 0. Restarted explicitly on enter-step-2 and on resend.
  useEffect(() => {
    if (resendIn <= 0) return
    const id = setInterval(() => setResendIn((s) => Math.max(0, s - 1)), 1000)
    return () => clearInterval(id)
  }, [resendIn])

  // Land on step 2: focus the first cell + start the 30s resend cooldown.
  // The 350 ms delay matches the .pane fade-in animation; focusing
  // immediately steals focus before the pane is visible and the focus
  // ring flashes off-screen on some browsers.
  useEffect(() => {
    if (step === 2) {
      setResendIn(30)
      setTimeout(() => codeRefs.current[0]?.focus(), 350)
    }
  }, [step])

  const validate = () => {
    const errs = {}
    if (!form.full_name.trim()) errs.full_name = t('auth.fullNameRequired')
    if (!form.email.trim()) errs.email = t('auth.emailRequired')
    else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.email)) errs.email = t('auth.emailInvalid')
    if (!form.password) errs.password = t('auth.passwordRequired')
    else if (form.password.length < 8) errs.password = t('auth.passwordMin')
    if (!form.confirm) errs.confirm = t('auth.confirmRequired')
    else if (form.password !== form.confirm) errs.confirm = t('auth.passwordsMismatch')
    if (!agreed) errs.agreed = t('auth.mustAgree')
    return errs
  }

  // ── Step 1 → 2: ask server to send the verification email ──────────
  const handleSubmit = async (e) => {
    e.preventDefault()
    const errs = validate()
    if (Object.keys(errs).length) { setErrors(errs); return }
    setLoading(true); setServerError('')
    try {
      await apiRegister({
        full_name: form.full_name,
        email: form.email,
        password: form.password,
      })
      // Move to verify pane. Reset code state in case the user is
      // re-entering after a back→edit cycle.
      setCode(['', '', '', '', '', ''])
      setCodeError(false)
      setStep(2)
    } catch (err) {
      setServerError(err.response?.data?.error || t('auth.registerFailed'))
    } finally {
      setLoading(false)
    }
  }

  const codeStr = code.join('')

  // ── Step 2: verify the code, log in, navigate ──────────────────────
  // Auto-fires when six digits are present (matches the password-reset
  // verify pane) so the user doesn't have to also click "Confirm".
  const submitCode = async (codeOverride) => {
    const value = codeOverride ?? codeStr
    if (value.length !== 6) return
    setCodeError(false)
    setServerError('')
    setLoading(true)
    try {
      const res = await apiVerifyRegistration({ email: form.email, code: value })
      const { token, user } = res.data.data
      login(token, user)
      const referrer = consumeInviteReferrer()
      navigate(referrer ? `/invite/${referrer}` : '/chats', { replace: true })
    } catch (err) {
      // Shake the grid + clear it so the user can re-type without
      // backspacing. The 900 ms timeout matches ForgotPassword so both
      // flows feel the same.
      setCodeError(true)
      if (codeGridRef.current) {
        codeGridRef.current.classList.add('shake')
        setTimeout(() => codeGridRef.current?.classList.remove('shake'), 400)
      }
      setServerError(err.response?.data?.error || t('auth.codeInvalid'))
      setTimeout(() => {
        setCodeError(false)
        setCode(['', '', '', '', '', ''])
        codeRefs.current[0]?.focus()
      }, 900)
    } finally {
      setLoading(false)
    }
  }

  const onCodeInput = (idx, raw) => {
    const v = raw.replace(/\D/g, '')
    if (v.length > 1) {
      // Paste-into-cell: spread across remaining cells. Handles autofill
      // from mail-app SMS-OTP autofill where the whole code lands in
      // the first focused input.
      const chars = v.split('')
      const next = [...code]
      for (let k = 0; k < chars.length && idx + k < 6; k++) next[idx + k] = chars[k]
      setCode(next)
      const focusIdx = Math.min(idx + chars.length, 5)
      codeRefs.current[focusIdx]?.focus()
      if (next.join('').length === 6) submitCode(next.join(''))
    } else {
      const next = [...code]
      next[idx] = v
      setCode(next)
      if (v && idx < 5) codeRefs.current[idx + 1]?.focus()
      if (next.join('').length === 6) submitCode(next.join(''))
    }
  }

  const onCodeKey = (idx, e) => {
    if (e.key === 'Backspace' && !code[idx] && idx > 0) {
      // Backspace on an empty cell jumps back AND clears the previous
      // cell — natural OTP UX, prevents the "I have to click each cell"
      // friction.
      e.preventDefault()
      const next = [...code]
      next[idx - 1] = ''
      setCode(next)
      codeRefs.current[idx - 1]?.focus()
    }
    if (e.key === 'ArrowLeft' && idx > 0) codeRefs.current[idx - 1]?.focus()
    if (e.key === 'ArrowRight' && idx < 5) codeRefs.current[idx + 1]?.focus()
  }

  const onCodePaste = (e) => {
    const txt = (e.clipboardData?.getData('text') || '').replace(/\D/g, '').slice(0, 6)
    if (!txt) return
    e.preventDefault()
    const chars = txt.split('')
    const next = ['', '', '', '', '', '']
    chars.forEach((ch, k) => { next[k] = ch })
    setCode(next)
    codeRefs.current[Math.min(chars.length, 6) - 1]?.focus()
    if (next.join('').length === 6) submitCode(next.join(''))
  }

  const handleResend = async () => {
    if (resendIn > 0 || loading) return
    setLoading(true); setServerError('')
    try {
      await apiResendRegistrationCode({ email: form.email })
      setCode(['', '', '', '', '', ''])
      codeRefs.current[0]?.focus()
      setResendIn(30)
    } catch {
      setServerError(t('auth.somethingWrong'))
    } finally {
      setLoading(false)
    }
  }

  const goBackToForm = () => {
    // Back-to-form bail-out. The previous code becomes orphan-but-still-
    // alive in pending_registrations; submitting the form again
    // invalidates it server-side (used=TRUE) and issues a fresh one.
    setStep(1)
    setCodeError(false)
    setServerError('')
  }

  const set = (field) => (e) => {
    setForm((f) => ({ ...f, [field]: e.target.value }))
    setErrors((errs) => ({ ...errs, [field]: undefined }))
  }

  const toggleLang = () => {
    i18n.changeLanguage(lang === 'ru' ? 'en' : 'ru')
  }

  return (
    <div className="auth-shell">
      <div className="shell">

        {/* ── Left: brand + ambient art (hidden ≤1024px) ──────────── */}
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
        <main className="panel-form has-progress">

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

          {/* Progress strip — same component the ForgotPassword wizard uses.
              Two steps total here (form + verify); the third slot is implicit
              (success = navigate away). */}
          <div className="progress" aria-hidden="true">
            {[
              { n: 1, label: c.stepForm },
              { n: 2, label: c.stepVerify },
            ].map(({ n, label }) => {
              const done = step > n
              const active = step === n
              return (
                <div key={n} className={`step${done ? ' done' : ''}${active ? ' active' : ''}`}>
                  <div className="step-bar" />
                  <div className="step-meta">
                    <span className="step-num">
                      {done ? (
                        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3.5" strokeLinecap="round" strokeLinejoin="round">
                          <polyline points="20 6 9 17 4 12" />
                        </svg>
                      ) : n}
                    </span>
                    <span className="step-label">{label}</span>
                  </div>
                </div>
              )
            })}
          </div>

          <div className="form-wrap">

            {serverError && (
              <div className="form-error" role="alert">
                <FieldErrorIcon />
                <span>{serverError}</span>
              </div>
            )}

            {/* ── Step 1: form ─────────────────────────────── */}
            <section className={`pane${step === 1 ? ' on' : ''}`}>
              <p className="form-eyebrow">{c.s1Eyebrow}</p>
              <h1>{c.s1Title}</h1>
              <p className="form-sub">{c.s1Subtitle}</p>

              <form onSubmit={handleSubmit} noValidate>
                {/* Full name */}
                <div className="field">
                  <label className="field-label" htmlFor="full_name">{c.nameLabel}</label>
                  <div className={`input-wrap${errors.full_name ? ' has-error' : ''}`}>
                    <span className="leading"><UserIcon /></span>
                    <input
                      id="full_name"
                      type="text"
                      value={form.full_name}
                      onChange={set('full_name')}
                      placeholder={c.namePlaceholder}
                      autoComplete="name"
                      required
                    />
                  </div>
                  <div className={`field-meta${errors.full_name ? ' error' : ''}`}>
                    {errors.full_name && (<><FieldErrorIcon />{errors.full_name}</>)}
                  </div>
                </div>

                {/* Email */}
                <div className="field">
                  <label className="field-label" htmlFor="email">{c.emailLabel}</label>
                  <div className={`input-wrap${errors.email ? ' has-error' : ''}`}>
                    <span className="leading"><MailIcon /></span>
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
                    {errors.email && (<><FieldErrorIcon />{errors.email}</>)}
                  </div>
                </div>

                {/* Password */}
                <div className="field">
                  <label className="field-label" htmlFor="password">{c.passwordLabel}</label>
                  <div className={`input-wrap${errors.password ? ' has-error' : ''}`}>
                    <span className="leading"><LockIcon /></span>
                    <input
                      id="password"
                      ref={passwordRef}
                      type={showPw ? 'text' : 'password'}
                      value={form.password}
                      onChange={set('password')}
                      placeholder={c.passwordPlaceholder}
                      autoComplete="new-password"
                      required
                    />
                    <button
                      type="button"
                      className="trailing"
                      onClick={() => setShowPw((v) => !v)}
                      aria-label={showPw ? 'Hide password' : 'Show password'}
                    >
                      {showPw ? <EyeShown /> : <EyeHidden />}
                    </button>
                  </div>
                  <div className={`field-meta${errors.password ? ' error' : capsOn ? ' warn' : ''}`}>
                    {errors.password ? (
                      <><FieldErrorIcon />{errors.password}</>
                    ) : capsOn ? (
                      <><CapsIcon />{c.capsLock}</>
                    ) : null}
                  </div>
                </div>

                {/* Confirm */}
                <div className="field">
                  <label className="field-label" htmlFor="confirm">{c.confirmLabel}</label>
                  <div className={`input-wrap${errors.confirm ? ' has-error' : ''}`}>
                    <span className="leading"><LockIcon /></span>
                    <input
                      id="confirm"
                      ref={confirmRef}
                      type={showCf ? 'text' : 'password'}
                      value={form.confirm}
                      onChange={set('confirm')}
                      placeholder={c.confirmPlaceholder}
                      autoComplete="new-password"
                      required
                    />
                    <button
                      type="button"
                      className="trailing"
                      onClick={() => setShowCf((v) => !v)}
                      aria-label={showCf ? 'Hide password' : 'Show password'}
                    >
                      {showCf ? <EyeShown /> : <EyeHidden />}
                    </button>
                  </div>
                  <div className={`field-meta${errors.confirm ? ' error' : ''}`}>
                    {errors.confirm && (<><FieldErrorIcon />{errors.confirm}</>)}
                  </div>
                </div>

                {/* Agree to ToS + AUP */}
                <div className="form-row" style={{ margin: '8px 0 18px' }}>
                  <label className="check check-agree">
                    <input
                      type="checkbox"
                      checked={agreed}
                      onChange={(e) => {
                        setAgreed(e.target.checked)
                        setErrors((errs) => ({ ...errs, agreed: undefined }))
                      }}
                    />
                    <span className="box">
                      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3.5" strokeLinecap="round" strokeLinejoin="round">
                        <polyline points="20 6 9 17 4 12" />
                      </svg>
                    </span>
                    <span className="agree-text">
                      {c.agreePrefix}{' '}
                      <Link to="/terms" target="_blank" rel="noopener">{c.agreeTerms}</Link>
                      {' '}{c.agreeMid}{' '}
                      <Link to="/abuse" target="_blank" rel="noopener">{c.agreeAbuse}</Link>
                      {c.agreeSuffix}
                    </span>
                  </label>
                </div>
                {errors.agreed && (
                  <p className="agree-error">
                    <FieldErrorIcon />{errors.agreed}
                  </p>
                )}

                <button className="btn-submit" type="submit" disabled={loading || !agreed}>
                  {loading ? c.s1Submitting : c.s1Submit}
                  {!loading && <ArrowRight />}
                </button>
              </form>
            </section>

            {/* ── Step 2: verify code ───────────────────────── */}
            <section className={`pane${step === 2 ? ' on' : ''}`}>
              <p className="form-eyebrow">{c.s2Eyebrow}</p>
              <h1>{c.s2Title}</h1>
              <p className="form-sub">
                {c.s2SubA}<b>{form.email}</b>{c.s2SubB}
              </p>

              <div
                className={`code-grid${codeError ? ' error' : ''}`}
                ref={codeGridRef}
                onPaste={onCodePaste}
              >
                {code.map((digit, idx) => (
                  <input
                    key={idx}
                    ref={(el) => { codeRefs.current[idx] = el }}
                    type="text"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    maxLength={1}
                    value={digit}
                    className={digit ? 'filled' : ''}
                    onChange={(e) => onCodeInput(idx, e.target.value)}
                    onKeyDown={(e) => onCodeKey(idx, e)}
                  />
                ))}
              </div>

              <div className="code-meta">
                <span>
                  {c.s2Resend}{' '}
                  <button
                    type="button"
                    className="resend"
                    onClick={handleResend}
                    disabled={resendIn > 0 || loading}
                  >
                    {resendIn > 0 ? `${c.s2ResendIn} ${resendIn}s` : c.s2ResendNow}
                  </button>
                </span>
              </div>

              <button
                type="button"
                className="btn-submit"
                onClick={() => submitCode()}
                disabled={codeStr.length !== 6 || loading}
              >
                {loading ? c.s2Submitting : c.s2Submit}
                {!loading && <ArrowRight />}
              </button>

              <button
                type="button"
                className="back-inline"
                onClick={goBackToForm}
                style={{
                  marginTop: 14,
                  background: 'transparent',
                  border: 'none',
                  color: 'var(--text-3)',
                  fontSize: 13,
                  cursor: 'pointer',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 6,
                  padding: 0,
                }}
              >
                {/* Inline-sized SVG instead of <ArrowLeft />. The icon
                    components in this file have no intrinsic dimensions —
                    they rely on per-class CSS rules in Login.css (e.g.
                    `.btn-submit svg { width: 16px }`). This button uses
                    a custom `.back-inline` class with no matching rule,
                    so the icon would render at default unsized SVG
                    behavior and stretch in the flex container. */}
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M19 12H5M12 19l-7-7 7-7" />
                </svg>
                {c.s2Back}
              </button>
            </section>

          </div>

          <div className="form-foot">
            <span>
              {c.footQuestion}{' '}
              <Link to="/login" className="register-link">
                {c.footLogin}
                <ArrowRight />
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
