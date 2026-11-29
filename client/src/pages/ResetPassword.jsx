import { useState } from 'react'
import { useNavigate, useLocation } from 'react-router-dom'
import FormInput from '../components/FormInput'
import { apiResetPassword } from '../api/auth'
import { LIQUID_GLASS } from '../utils/liquidGlass'

function getStrength(pw) {
  if (!pw) return 0
  let s = 0
  if (pw.length >= 8) s++
  if (/[A-Z]/.test(pw)) s++
  if (/[0-9]/.test(pw)) s++
  if (/[^A-Za-z0-9]/.test(pw)) s++
  return s
}

const STRENGTH_LABEL = ['', 'Weak', 'Fair', 'Good', 'Strong']
const STRENGTH_COLOR = ['', '#F87171', '#FBBF24', 'var(--accent)', '#22C55E']

export default function ResetPassword() {
  const navigate = useNavigate()
  const { state } = useLocation()
  const email = state?.email || ''
  const code = state?.code || ''

  const [form, setForm] = useState({ password: '', confirm: '' })
  const [errors, setErrors] = useState({})
  const [serverError, setServerError] = useState('')
  const [showPw, setShowPw] = useState(false)
  const [showCf, setShowCf] = useState(false)
  const [loading, setLoading] = useState(false)
  const [saved, setSaved] = useState(false)

  const strength = getStrength(form.password)

  // Redirect away if state is missing (user landed here directly)
  if (!email || !code) {
    navigate('/forgot-password', { replace: true })
    return null
  }

  const validate = () => {
    const errs = {}
    if (!form.password) errs.password = 'Password is required'
    else if (form.password.length < 8) errs.password = 'At least 8 characters'
    else if (!/[A-Z]/.test(form.password)) errs.password = 'Add at least one uppercase letter'
    else if (!/[0-9]/.test(form.password)) errs.password = 'Add at least one number'
    if (!form.confirm) errs.confirm = 'Please confirm your password'
    else if (form.password !== form.confirm) errs.confirm = 'Passwords do not match'
    return errs
  }

  const handleSubmit = async (e) => {
    e.preventDefault()
    const errs = validate()
    if (Object.keys(errs).length) { setErrors(errs); return }

    setLoading(true)
    setServerError('')
    try {
      await apiResetPassword({ email, code, password: form.password })
      setSaved(true)
      setTimeout(() => navigate('/login'), 1800)
    } catch (err) {
      setServerError(err.response?.data?.error || 'Something went wrong. Please try again.')
    } finally {
      setLoading(false)
    }
  }

  const set = (field) => (e) => {
    setForm(f => ({ ...f, [field]: e.target.value }))
    setErrors(errs => ({ ...errs, [field]: undefined }))
  }

  const Eye = ({ show, toggle }) => (
    <button type="button" onClick={toggle} style={{ color: 'var(--text-3)', lineHeight: 0 }}>
      {show
        ? <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75"><path strokeLinecap="round" strokeLinejoin="round" d="M13.875 18.825A10.05 10.05 0 0112 19c-4.478 0-8.268-2.943-9.543-7a9.97 9.97 0 011.563-3.029m5.858.908a3 3 0 114.243 4.243M9.878 9.878l4.242 4.242M9.88 9.88l-3.29-3.29m7.532 7.532l3.29 3.29M3 3l3.59 3.59m0 0A9.953 9.953 0 0112 5c4.478 0 8.268 2.943 9.543 7a10.025 10.025 0 01-4.132 5.411m0 0L21 21"/></svg>
        : <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75"><path strokeLinecap="round" strokeLinejoin="round" d="M15 12a3 3 0 11-6 0 3 3 0 016 0z"/><path strokeLinecap="round" strokeLinejoin="round" d="M2.458 12C3.732 7.943 7.523 5 12 5c4.478 0 8.268 2.943 9.542 7-1.274 4.057-5.064 7-9.542 7-4.477 0-8.268-2.943-9.542-7z"/></svg>
      }
    </button>
  )

  if (saved) {
    return (
      <main className="flex-1 flex items-center justify-center" style={{ background: 'var(--bg)' }}>
        <div className="text-center">
          <div
            className="w-14 h-14 rounded-full flex items-center justify-center mx-auto mb-4"
            style={{ background: 'rgba(34,197,94,0.12)', border: '1px solid rgba(34,197,94,0.25)' }}
          >
            <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="#22C55E" strokeWidth="2.5">
              <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7"/>
            </svg>
          </div>
          <p style={{ color: 'var(--text-1)', fontFamily: 'var(--font-display)', fontWeight: 600, fontSize: 16 }}>Password updated</p>
          <p style={{ color: 'var(--text-3)', fontSize: 13, marginTop: 4 }}>Redirecting to sign in…</p>
        </div>
      </main>
    )
  }

  return (
    <main
      className="flex-1 flex items-center justify-center px-4 py-12 relative overflow-hidden noise"
      style={{ background: 'var(--bg)', paddingBottom: 48 }}
    >
      <div className="orb orb-1" style={{ width: 500, height: 500, top: '-20%', right: '-15%', background: '#818CF8', opacity: 0.11, filter: 'blur(90px)' }} />
      <div className="orb orb-2" style={{ width: 400, height: 400, bottom: '-15%', left: '-10%', background: 'var(--accent)', opacity: 0.10, filter: 'blur(90px)' }} />

      <div className="relative z-10 w-full max-w-sm">
        <div className="text-center mb-8">
          <div
            className="inline-flex items-center justify-center w-12 h-12 rounded-2xl mb-4"
            style={{ background: 'linear-gradient(135deg, var(--accent), var(--accent-hi))' }}
          >
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="white" strokeWidth="1.75">
              <path strokeLinecap="round" strokeLinejoin="round" d="M12 15v2m-6 4h12a2 2 0 002-2v-6a2 2 0 00-2-2H6a2 2 0 00-2 2v6a2 2 0 002 2zm10-10V7a4 4 0 00-8 0v4h8z"/>
            </svg>
          </div>
          <h1
            className="mb-1"
            style={{ fontFamily: 'var(--font-display)', fontWeight: 700, fontSize: 22, color: 'var(--text-1)', letterSpacing: '-0.02em' }}
          >
            New password
          </h1>
          <p style={{ color: 'var(--text-2)', fontSize: 13 }}>Choose a strong password for your account</p>
        </div>

        <div
          className="rounded-2xl p-7 liquid-glass"
          style={LIQUID_GLASS}
        >
          {serverError && (
            <div
              className="mb-5 px-3.5 py-2.5 rounded-xl text-sm flex items-center gap-2"
              style={{ background: 'rgba(248,113,113,0.08)', border: '1px solid rgba(248,113,113,0.2)', color: 'var(--danger)' }}
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg>
              {serverError}
            </div>
          )}

          <form onSubmit={handleSubmit} className="flex flex-col gap-4" noValidate>
            <div className="flex flex-col gap-2">
              <FormInput
                label="New Password"
                id="password"
                type={showPw ? 'text' : 'password'}
                value={form.password}
                onChange={set('password')}
                placeholder="Min. 8 characters"
                error={errors.password}
                rightElement={<Eye show={showPw} toggle={() => setShowPw(v => !v)} />}
              />
              {form.password && (
                <div>
                  <div className="flex gap-1 mb-1.5">
                    {[1,2,3,4].map(i => (
                      <div
                        key={i}
                        className="flex-1 h-0.5 rounded-full transition-all duration-300"
                        style={{ background: i <= strength ? STRENGTH_COLOR[strength] : 'var(--surface-4)' }}
                      />
                    ))}
                  </div>
                  <span style={{ fontSize: 11, color: STRENGTH_COLOR[strength], fontWeight: 500 }}>
                    {STRENGTH_LABEL[strength]}
                  </span>
                </div>
              )}
            </div>

            <FormInput
              label="Confirm Password"
              id="confirm"
              type={showCf ? 'text' : 'password'}
              value={form.confirm}
              onChange={set('confirm')}
              placeholder="Repeat your password"
              error={errors.confirm}
              rightElement={<Eye show={showCf} toggle={() => setShowCf(v => !v)} />}
            />

            <div
              className="rounded-xl p-3.5 flex flex-col gap-1.5"
              style={{ background: 'var(--surface-2)', border: '1px solid var(--border)' }}
            >
              {[
                ['At least 8 characters', form.password.length >= 8],
                ['One uppercase letter', /[A-Z]/.test(form.password)],
                ['One number', /[0-9]/.test(form.password)],
              ].map(([label, met]) => (
                <div key={label} className="flex items-center gap-2" style={{ fontSize: 12 }}>
                  <svg width="12" height="12" viewBox="0 0 12 12" fill="none">
                    {met
                      ? <><circle cx="6" cy="6" r="5.5" fill="rgba(34,197,94,0.15)" stroke="#22C55E" strokeWidth="0.8"/><path d="M3.5 6l1.8 1.8L8.5 4.2" stroke="#22C55E" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round"/></>
                      : <circle cx="6" cy="6" r="5.5" fill="var(--surface-3)" stroke="var(--border-md)" strokeWidth="0.8"/>
                    }
                  </svg>
                  <span style={{ color: met ? 'var(--text-2)' : 'var(--text-3)' }}>{label}</span>
                </div>
              ))}
            </div>

            <button
              type="submit"
              disabled={loading}
              className="w-full py-2.5 rounded-xl text-white font-semibold text-sm transition-all hover:opacity-90 active:scale-95 disabled:opacity-50 mt-1"
              style={{ background: 'var(--accent)', fontFamily: 'var(--font-ui)', boxShadow: loading ? 'none' : '0 0 20px var(--accent-glow)' }}
            >
              {loading ? 'Saving…' : 'Save Password'}
            </button>
          </form>
        </div>
      </div>
    </main>
  )
}
