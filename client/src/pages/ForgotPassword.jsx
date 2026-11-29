import { useEffect, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { apiForgotPassword, apiVerifyCode, apiResetPassword } from '../api/auth'
import './Login.css'

// Single-route /forgot-password flow — replaces the previous
// /forgot-password → /verify-code → /reset-password chain. All three
// API calls happen inside this one component, panes swap with a
// simple `step` state machine. Both auth.* i18n keys (form errors)
// and the page-local FORGOT_COPY object (marketing/UI copy) drive
// what the user sees.
const FORGOT_COPY = {
  en: {
    artEyebrow: 'password recovery',
    artHeadlineA: 'Forgotten happens. ',
    artHeadlineEm: "Locked out doesn't.",
    artSub: "We'll email a 6-digit code. Enter it, set a new password, and you're back in your conversations within a minute.",
    inboxFromGitHub: 'GitHub', inboxSubjGitHub: 'Your weekly digest is ready', inboxTimeGitHub: '2h',
    inboxFromMaya: 'Maya Chen', inboxSubjMaya: 'Re: design review notes', inboxTimeMaya: '12m',
    inboxFromAxon: 'AXON Security', inboxTimeAxon: 'just now',
    inboxSubjAxonA: 'Reset your password', inboxSubjAxonB: ' — Use this code to continue',
    inboxCodeLbl: 'code',
    envCap: 'expires in 10 minutes · single use',
    artFootA: 'Encrypted in transit',
    artFootB: '10-min code expiry',
    artFootC: 'single-use',

    back: 'Back to sign in',
    stepEmail: 'Email',
    stepVerify: 'Verify',
    stepNewPw: 'New password',

    s1Eyebrow: 'step 1 of 3',
    s1Title: 'Forgot your password?',
    s1Sub: "Enter the email tied to your AXON account. We'll send a 6-digit code.",
    s1EmailLabel: 'Email',
    s1EmailPlaceholder: 'you@example.com',
    s1Submit: 'Send code',
    s1Submitting: 'Sending…',

    s2Eyebrow: 'step 2 of 3',
    s2Title: 'Check your email.',
    s2SubA: 'We sent a 6-digit code to ',
    s2SubB: '. Enter it below to continue.',
    s2Resend: "Didn't get it? Check spam or",
    s2ResendIn: 'resend in',
    s2ResendNow: 'resend code',
    s2Submit: 'Verify code',
    s2Submitting: 'Verifying…',

    s3Eyebrow: 'step 3 of 3',
    s3Title: 'Set a new password.',
    s3Sub: "Make it strong — you'll only need to remember it once.",
    s3PwLabel: 'New password',
    s3PwPlaceholder: 'At least 8 characters',
    s3CfLabel: 'Confirm password',
    s3CfPlaceholder: 'Repeat new password',
    s3Submit: 'Reset password',
    s3Submitting: 'Saving…',
    badgeWeak: 'WEAK', badgeFair: 'FAIR', badgeGood: 'GOOD', badgeStrong: 'STRONG',
    badgeMatch: 'MATCH', badgeNoMatch: 'NO MATCH',
    reqLen: '8+ characters',
    reqCase: 'Upper & lowercase',
    reqNum: 'A number',
    reqSym: 'A symbol',

    s4Eyebrow: 'all set',
    s4Title: "You're back in.",
    s4Sub: 'Your password has been updated and all other sessions have been signed out for safety.',
    s4SummaryA: 'Password updated for ',
    s4Cta: 'Continue to sign in',

    footQ: 'Remembered it?',
    footLogin: 'Sign in',
    footLegal: { terms: 'Terms', privacy: 'Privacy', status: 'Status' },
  },
  ru: {
    artEyebrow: 'восстановление пароля',
    artHeadlineA: 'Забыл — бывает. ',
    artHeadlineEm: 'Запертым — нет.',
    artSub: 'Отправим 6-значный код на почту. Введёшь его, поставишь новый пароль — и через минуту снова в своих чатах.',
    inboxFromGitHub: 'GitHub', inboxSubjGitHub: 'Твой еженедельный дайджест готов', inboxTimeGitHub: '2ч',
    inboxFromMaya: 'Майя Чен', inboxSubjMaya: 'Re: заметки с ревью дизайна', inboxTimeMaya: '12м',
    inboxFromAxon: 'AXON Security', inboxTimeAxon: 'только что',
    inboxSubjAxonA: 'Сброс пароля', inboxSubjAxonB: ' — введи код, чтобы продолжить',
    inboxCodeLbl: 'код',
    envCap: 'действует 10 минут · одноразовый',
    artFootA: 'Зашифровано в транзите',
    artFootB: 'Код живёт 10 минут',
    artFootC: 'одноразовый',

    back: 'Назад ко входу',
    stepEmail: 'Почта',
    stepVerify: 'Подтверждение',
    stepNewPw: 'Новый пароль',

    s1Eyebrow: 'шаг 1 из 3',
    s1Title: 'Забыл пароль?',
    s1Sub: 'Укажи почту, привязанную к твоему AXON-аккаунту. Отправим 6-значный код.',
    s1EmailLabel: 'Email',
    s1EmailPlaceholder: 'ты@example.com',
    s1Submit: 'Отправить код',
    s1Submitting: 'Отправляем…',

    s2Eyebrow: 'шаг 2 из 3',
    s2Title: 'Проверь почту.',
    s2SubA: 'Отправили 6-значный код на ',
    s2SubB: '. Введи его, чтобы продолжить.',
    s2Resend: 'Не пришёл? Проверь спам или',
    s2ResendIn: 'отправить снова через',
    s2ResendNow: 'отправить ещё раз',
    s2Submit: 'Подтвердить код',
    s2Submitting: 'Проверяем…',

    s3Eyebrow: 'шаг 3 из 3',
    s3Title: 'Задай новый пароль.',
    s3Sub: 'Сделай его надёжным — запомнить нужно только один раз.',
    s3PwLabel: 'Новый пароль',
    s3PwPlaceholder: 'Не менее 8 символов',
    s3CfLabel: 'Подтверди пароль',
    s3CfPlaceholder: 'Повтори новый пароль',
    s3Submit: 'Сбросить пароль',
    s3Submitting: 'Сохраняем…',
    badgeWeak: 'СЛАБЫЙ', badgeFair: 'СРЕДНИЙ', badgeGood: 'ХОРОШИЙ', badgeStrong: 'СИЛЬНЫЙ',
    badgeMatch: 'СОВПАДАЕТ', badgeNoMatch: 'НЕ СОВПАДАЕТ',
    reqLen: '8+ символов',
    reqCase: 'Большие и маленькие',
    reqNum: 'Цифра',
    reqSym: 'Символ',

    s4Eyebrow: 'всё готово',
    s4Title: 'Ты снова внутри.',
    s4Sub: 'Пароль обновлён, все остальные сессии завершены для безопасности.',
    s4SummaryA: 'Пароль обновлён для ',
    s4Cta: 'Перейти ко входу',

    footQ: 'Вспомнил?',
    footLogin: 'Войти',
    footLegal: { terms: 'Условия', privacy: 'Приватность', status: 'Статус' },
  },
}

// Password scoring identical to the mockup: 1-4 levels, capped to 4.
function scorePw(s) {
  if (!s) return 0
  let pts = 0
  if (s.length >= 8) pts++
  if (s.length >= 12) pts++
  if (/[A-Z]/.test(s) && /[a-z]/.test(s)) pts++
  if (/\d/.test(s)) pts++
  if (/[^A-Za-z0-9]/.test(s)) pts++
  return Math.min(4, Math.max(1, pts - 1))
}
function reqsForPw(s) {
  return {
    len: s.length >= 8,
    case: /[A-Z]/.test(s) && /[a-z]/.test(s),
    num: /\d/.test(s),
    sym: /[^A-Za-z0-9]/.test(s),
  }
}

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
const ArrowRight = () => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
    <path d="M5 12h14M13 5l7 7-7 7" />
  </svg>
)
const ArrowLeft = () => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
    <path d="M19 12H5M12 19l-7-7 7-7" />
  </svg>
)
const CheckIcon = (p) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={p.thick ? '3' : '2.4'} strokeLinecap="round" strokeLinejoin="round">
    <polyline points="20 6 9 17 4 12" />
  </svg>
)
const FieldErrorIcon = () => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
    <circle cx="12" cy="12" r="10" />
    <line x1="12" y1="8" x2="12" y2="12" />
    <line x1="12" y1="16" x2="12.01" y2="16" />
  </svg>
)

export default function ForgotPassword() {
  const navigate = useNavigate()
  const { t, i18n } = useTranslation()

  const [step, setStep] = useState(1)
  const [email, setEmail] = useState('')
  const [code, setCode] = useState(['', '', '', '', '', ''])
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [showPw, setShowPw] = useState(false)
  const [serverError, setServerError] = useState('')
  const [emailError, setEmailError] = useState('')
  const [codeError, setCodeError] = useState(false)
  const [loading, setLoading] = useState(false)
  const [resendIn, setResendIn] = useState(0)

  const codeRefs = useRef([])
  const codeGridRef = useRef(null)

  const lang = i18n.language?.startsWith('ru') ? 'ru' : 'en'
  const c = FORGOT_COPY[lang]
  const currentLang = lang.toUpperCase()

  // Resend countdown — restarts each time we land on step 2 / explicitly resend.
  useEffect(() => {
    if (resendIn <= 0) return
    const id = setInterval(() => setResendIn((s) => Math.max(0, s - 1)), 1000)
    return () => clearInterval(id)
  }, [resendIn])

  // Whenever step 2 loads, focus the first code cell + start the timer.
  useEffect(() => {
    if (step === 2) {
      setResendIn(30)
      setTimeout(() => codeRefs.current[0]?.focus(), 350)
    }
  }, [step])

  const codeStr = code.join('')

  // ── Step 1: email ──────────────────────────────────────────────
  const handleSendCode = async (e) => {
    e?.preventDefault()
    setEmailError('')
    setServerError('')
    if (!email.trim()) return setEmailError(t('auth.emailRequired'))
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return setEmailError(t('auth.emailInvalid'))
    setLoading(true)
    try {
      await apiForgotPassword({ email })
      setCode(['', '', '', '', '', ''])
      setCodeError(false)
      setStep(2)
    } catch {
      setServerError(t('auth.somethingWrong'))
    } finally {
      setLoading(false)
    }
  }

  // ── Step 2: verify code ───────────────────────────────────────
  // Auto-advances when 6 digits are entered, with a shake on bad code.
  const submitCode = async (codeOverride) => {
    const value = codeOverride ?? codeStr
    if (value.length !== 6) return
    setCodeError(false)
    setServerError('')
    setLoading(true)
    try {
      await apiVerifyCode({ email, code: value })
      setStep(3)
    } catch {
      setCodeError(true)
      // Shake animation runs via CSS class while .error is present.
      if (codeGridRef.current) {
        codeGridRef.current.classList.add('shake')
        setTimeout(() => codeGridRef.current?.classList.remove('shake'), 400)
      }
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
      // Paste-into-cell: spread across remaining cells.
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
    setLoading(true)
    try {
      await apiForgotPassword({ email })
      setCode(['', '', '', '', '', ''])
      codeRefs.current[0]?.focus()
      setResendIn(30)
    } catch {
      setServerError(t('auth.somethingWrong'))
    } finally {
      setLoading(false)
    }
  }

  // ── Step 3: new password ──────────────────────────────────────
  const pwLevel = scorePw(password)
  const reqs = reqsForPw(password)
  const matchOk = !!confirm && password === confirm
  const matchFail = !!confirm && password !== confirm
  const canSubmitPw = pwLevel >= 2 && password.length >= 8 && matchOk

  const handleResetPw = async (e) => {
    e?.preventDefault()
    if (!canSubmitPw) return
    setServerError('')
    setLoading(true)
    try {
      await apiResetPassword({ email, code: codeStr, password })
      setStep(4)
    } catch (err) {
      setServerError(err.response?.data?.error || t('auth.somethingWrong'))
    } finally {
      setLoading(false)
    }
  }

  const toggleLang = () => {
    i18n.changeLanguage(lang === 'ru' ? 'en' : 'ru')
  }

  const labels = ['', c.badgeWeak, c.badgeFair, c.badgeGood, c.badgeStrong]

  return (
    <div className="auth-shell">
      <div className="shell">

        {/* ── Left: brand + envelope visual ─────────────────────── */}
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

            <div className="inbox">
              <div className="inbox-card peek peek-2">
                <div className="inbox-avatar">G</div>
                <div className="inbox-body">
                  <div className="inbox-row1">
                    <span className="inbox-from">{c.inboxFromGitHub}</span>
                    <span className="inbox-time">{c.inboxTimeGitHub}</span>
                  </div>
                  <div className="inbox-subj">{c.inboxSubjGitHub}</div>
                </div>
              </div>
              <div className="inbox-card peek peek-1">
                <div className="inbox-avatar">M</div>
                <div className="inbox-body">
                  <div className="inbox-row1">
                    <span className="inbox-from">{c.inboxFromMaya}</span>
                    <span className="inbox-time">{c.inboxTimeMaya}</span>
                  </div>
                  <div className="inbox-subj">{c.inboxSubjMaya}</div>
                </div>
              </div>
              <div className="inbox-card top">
                <div className="inbox-avatar">
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
                    <circle cx="12" cy="12" r="2.5" />
                    <circle cx="5"  cy="6"  r="1.5" />
                    <circle cx="19" cy="6"  r="1.5" />
                    <circle cx="5"  cy="18" r="1.5" />
                    <circle cx="19" cy="18" r="1.5" />
                    <path d="M12 9.5L5.5 7M12 9.5L18.5 7M12 14.5L5.5 17M12 14.5L18.5 17" />
                  </svg>
                </div>
                <div className="inbox-body">
                  <div className="inbox-row1">
                    <span className="inbox-from">{c.inboxFromAxon}</span>
                    <span className="inbox-time">{c.inboxTimeAxon}</span>
                  </div>
                  <div className="inbox-subj">
                    <b>{c.inboxSubjAxonA}</b>{c.inboxSubjAxonB}
                  </div>
                  <div className="inbox-code">
                    <span className="lbl">{c.inboxCodeLbl}</span>
                    <span className="digits">428 071</span>
                  </div>
                </div>
              </div>
            </div>
            <div className="env-cap">{c.envCap}</div>
          </div>

          <div className="art-foot">
            <span className="stat"><span className="pip" />{c.artFootA}</span>
            <span className="stat"><b>{c.artFootB}</b></span>
            <span className="stat">{c.artFootC}</span>
          </div>
        </aside>

        {/* ── Right: multi-step form ────────────────────────────── */}
        <main className="panel-form has-progress">

          <div className="form-top">
            <Link to="/login" className="back" aria-label={c.back}>
              <ArrowLeft />
              {c.back}
            </Link>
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

          {/* Progress strip */}
          <div className="progress" aria-hidden="true">
            {[
              { n: 1, label: c.stepEmail },
              { n: 2, label: c.stepVerify },
              { n: 3, label: c.stepNewPw },
            ].map(({ n, label }) => {
              const done = step > n || step === 4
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

            {/* ── Step 1: email ─────────────────────────────── */}
            <section className={`pane${step === 1 ? ' on' : ''}`}>
              <p className="form-eyebrow">{c.s1Eyebrow}</p>
              <h1>{c.s1Title}</h1>
              <p className="form-sub">{c.s1Sub}</p>

              <form onSubmit={handleSendCode} noValidate>
                <div className="field">
                  <label className="field-label" htmlFor="fpw-email">{c.s1EmailLabel}</label>
                  <div className={`input-wrap${emailError ? ' has-error' : ''}`}>
                    <span className="leading"><MailIcon /></span>
                    <input
                      id="fpw-email"
                      type="email"
                      value={email}
                      onChange={(e) => { setEmail(e.target.value); setEmailError('') }}
                      placeholder={c.s1EmailPlaceholder}
                      autoComplete="email"
                      required
                    />
                  </div>
                  <div className={`field-meta${emailError ? ' error' : ''}`}>
                    {emailError && (<><FieldErrorIcon />{emailError}</>)}
                  </div>
                </div>
                <button className="btn-submit" type="submit" disabled={loading} style={{ marginTop: 12 }}>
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
                {c.s2SubA}<b>{email}</b>{c.s2SubB}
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
            </section>

            {/* ── Step 3: new password ──────────────────────── */}
            <section className={`pane${step === 3 ? ' on' : ''}`}>
              <p className="form-eyebrow">{c.s3Eyebrow}</p>
              <h1>{c.s3Title}</h1>
              <p className="form-sub">{c.s3Sub}</p>

              <form onSubmit={handleResetPw} noValidate>
                <div className="field">
                  <label className="field-label" htmlFor="fpw-pw">
                    {c.s3PwLabel}
                    {pwLevel > 0 && (
                      <span className={`badge ${pwLevel <= 1 ? 'err' : pwLevel === 2 ? 'warn' : 'ok'}`}>
                        {labels[pwLevel]}
                      </span>
                    )}
                  </label>
                  <div className="input-wrap">
                    <span className="leading"><LockIcon /></span>
                    <input
                      id="fpw-pw"
                      type={showPw ? 'text' : 'password'}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder={c.s3PwPlaceholder}
                      minLength={8}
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
                  <div className="strength" data-level={pwLevel}>
                    <span /><span /><span /><span />
                  </div>
                </div>

                <ul className="reqs">
                  <li className={reqs.len ? 'ok' : ''}><span className="dot" />{c.reqLen}</li>
                  <li className={reqs.case ? 'ok' : ''}><span className="dot" />{c.reqCase}</li>
                  <li className={reqs.num ? 'ok' : ''}><span className="dot" />{c.reqNum}</li>
                  <li className={reqs.sym ? 'ok' : ''}><span className="dot" />{c.reqSym}</li>
                </ul>

                <div className="field">
                  <label className="field-label" htmlFor="fpw-cf">
                    {c.s3CfLabel}
                    {confirm && (
                      <span className={`badge ${matchOk ? 'ok' : 'err'}`}>
                        {matchOk ? c.badgeMatch : c.badgeNoMatch}
                      </span>
                    )}
                  </label>
                  <div className={`input-wrap${matchFail ? ' has-error' : ''}`}>
                    <span className="leading"><LockIcon /></span>
                    <input
                      id="fpw-cf"
                      type={showPw ? 'text' : 'password'}
                      value={confirm}
                      onChange={(e) => setConfirm(e.target.value)}
                      placeholder={c.s3CfPlaceholder}
                      minLength={8}
                      autoComplete="new-password"
                      required
                    />
                  </div>
                </div>

                <button
                  className="btn-submit"
                  type="submit"
                  disabled={!canSubmitPw || loading}
                  style={{ marginTop: 12 }}
                >
                  {loading ? c.s3Submitting : c.s3Submit}
                  {!loading && <ArrowRight />}
                </button>
              </form>
            </section>

            {/* ── Step 4: success ───────────────────────────── */}
            <section className={`pane pane-done${step === 4 ? ' on' : ''}`}>
              <div className="success-mark">
                <CheckIcon thick />
              </div>
              <p className="form-eyebrow" style={{ textAlign: 'center' }}>{c.s4Eyebrow}</p>
              <h1>{c.s4Title}</h1>
              <p className="form-sub">{c.s4Sub}</p>

              <div className="summary">
                <CheckIcon />
                <span>{c.s4SummaryA}<b>{email}</b></span>
              </div>

              <button
                type="button"
                className="btn-submit"
                onClick={() => navigate('/login')}
              >
                {c.s4Cta}
                <ArrowRight />
              </button>
            </section>
          </div>

          <div className="form-foot">
            <span>
              {c.footQ}{' '}
              <Link to="/login" className="alt-link">
                {c.footLogin} <ArrowRight />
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
