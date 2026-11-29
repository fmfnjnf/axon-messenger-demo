import { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Camera, Check, HelpCircle, X } from 'lucide-react'
import { apiCreateChannel } from '../api/channels'
import { AVATAR_GRADIENTS } from '../utils/groupChat'
import {
  slugFromName,
  validateChannelHandle,
} from '../utils/channelHandle'
import SpamWarningToast from './SpamWarningToast'
import './CreateChannelModal.css'

// Debounce window for the "checking availability" pulse. Real backend
// has no per-handle availability endpoint yet, so we just gate on
// client-side validation — but we preserve the spinner/transition the
// mockup defines so when the endpoint lands, the UX doesn't shift.
const AVAIL_CHECK_DELAY = 450

export default function CreateChannelModal({ onClose, onCreate }) {
  const { t } = useTranslation()

  // ── Core form state ────────────────────────────────────────
  const [name, setName]               = useState('')
  const [username, setUsername]       = useState('')
  const [description, setDescription] = useState('')
  const [isPrivate, setIsPrivate]     = useState(false)

  // ── Decorative (UI-only) state ─────────────────────────────
  const [avatarG, setAvatarG] = useState(0)
  const [showPalette, setShowPalette] = useState(false)
  // Avatar image preview — set when the user picks a file via the
  // camera button. Stored as a data URL so it can be rendered into the
  // <img> tag immediately, no upload round-trip. NOT persisted: the
  // channels API has no avatar field today, so the preview lives
  // only for the duration of this modal. When backend grows
  // POST /api/channels/:id/avatar (or accepts multipart in create),
  // wire it up in handleSubmit before navigation.
  const [avatarPreview, setAvatarPreview] = useState(null)
  const fileInputRef = useRef(null)
  const handleAvatarFile = (e) => {
    const file = e.target.files?.[0]
    if (!file) return
    if (!file.type.startsWith('image/')) return
    const reader = new FileReader()
    reader.onload = (ev) => setAvatarPreview(ev.target.result)
    reader.readAsDataURL(file)
    e.target.value = ''
  }
  const clearAvatar = () => setAvatarPreview(null)

  // ── Handle availability sub-state ──────────────────────────
  // `userTouched`: once the user types into the handle field, stop
  // auto-syncing from the name. Auto-slug is a convenience for first-
  // typing, not an authority.
  // `checking`: drives the spinner in the username badge. Resets when
  // the user types again so consecutive edits don't show stale states.
  // `availabilityValid`: only true after the debounce settles AND the
  // local validator returns valid. The submit button gates on this.
  const [userTouched, setUserTouched] = useState(false)
  const [checking, setChecking] = useState(false)
  const [availabilityValid, setAvailabilityValid] = useState(false)
  const checkTimer = useRef(null)

  // ── Server interaction ─────────────────────────────────────
  const [error, setError]     = useState('')
  const [loading, setLoading] = useState(false)
  const [rateLimitToast, setRateLimitToast] = useState(null)

  const paletteRef = useRef(null)
  const avatarBtnRef = useRef(null)

  // ── Auto-slug from name (until user touches handle) ────────
  useEffect(() => {
    if (userTouched) return
    setUsername(slugFromName(name))
  }, [name, userTouched])

  // ── Debounced availability check ───────────────────────────
  // Validation itself is synchronous (regex + reserved-set lookup),
  // but we model the *flow* of a future async check so the UX is
  // already wired. When a real endpoint exists, replace the body of
  // the timeout with an actual fetch — the surrounding state machine
  // already handles the loading and result transitions.
  useEffect(() => {
    clearTimeout(checkTimer.current)
    setAvailabilityValid(false)

    const local = validateChannelHandle(username)
    if (!local.valid) {
      setChecking(false)
      return
    }
    setChecking(true)
    checkTimer.current = setTimeout(() => {
      setChecking(false)
      setAvailabilityValid(true)
    }, AVAIL_CHECK_DELAY)
    return () => clearTimeout(checkTimer.current)
  }, [username])

  // ── Palette popover: close on outside click ────────────────
  useEffect(() => {
    if (!showPalette) return
    const onDocClick = (e) => {
      if (
        paletteRef.current?.contains(e.target) ||
        avatarBtnRef.current?.contains(e.target)
      ) return
      setShowPalette(false)
    }
    document.addEventListener('mousedown', onDocClick)
    return () => document.removeEventListener('mousedown', onDocClick)
  }, [showPalette])

  // ── Esc to close ───────────────────────────────────────────
  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const handleUsernameChange = (e) => {
    setUserTouched(true)
    // Strip illegal chars on the way in so the input never displays
    // invalid intermediate state (e.g. uppercase the user typed gets
    // visibly lowercased here, not just on submit).
    setUsername(e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, ''))
  }

  const initials = useMemo(() => {
    const parts = (name || '').trim().split(/\s+/).filter(Boolean)
    const a = (parts[0] || '')[0] || ''
    const b = (parts[1] || '')[0] || ''
    return (a + b).toUpperCase() || 'CH'
  }, [name])

  // Validate locally for the hint dispatch; the boolean used to gate
  // submit is `availabilityValid` (which folds in the debounce settle).
  const handleCheck = useMemo(() => validateChannelHandle(username), [username])
  const usernameState =
    username.length === 0 ? null
    : checking            ? 'checking'
    : handleCheck.valid && availabilityValid ? 'ok'
    : 'bad'

  const hintText = (() => {
    if (username.length === 0) return t('createChannel.usernameHint')
    if (checking) return t('createChannel.usernameCheckingAvailability')
    if (handleCheck.valid && availabilityValid) {
      return t('createChannel.usernameAvailable')
    }
    switch (handleCheck.reason) {
      case 'too_short':    return t('createChannel.usernameTooShort')
      case 'too_long':     return t('createChannel.usernameTooLong')
      case 'not_a_letter': return t('createChannel.usernameNotLetter')
      case 'bad_format':   return t('createChannel.usernameBadFormat')
      case 'reserved':     return t('createChannel.usernameReserved')
      default:             return t('createChannel.usernameHint')
    }
  })()

  const hintKind =
    username.length === 0 || checking ? '' :
    handleCheck.valid && availabilityValid ? 'ok' : 'bad'

  const handleSubmit = async (e) => {
    e?.preventDefault?.()
    setError('')

    if (!name.trim())      return setError(t('createChannel.nameRequired'))
    if (!username.trim())  return setError(t('createChannel.usernameRequired'))
    if (!handleCheck.valid) return setError(t('createChannel.usernameInvalid'))

    setLoading(true)
    try {
      const res = await apiCreateChannel({
        name: name.trim(),
        username,
        description: description.trim(),
        // is_private is decorative for now — backend doesn't model
        // unlisted channels yet, and apiCreateChannel ignores unknown
        // fields. Kept in the payload so a backend column lands wired.
        is_private: isPrivate,
      })
      onCreate(res.data.data)
      onClose()
    } catch (err) {
      if (err.response?.status === 429) {
        setRateLimitToast({
          message: t('createChannel.rateLimited'),
          severity: 'warning',
        })
      } else {
        setError(err.response?.data?.error || t('createChannel.failed'))
      }
    } finally {
      setLoading(false)
    }
  }

  const canSubmit =
    name.trim().length > 0 &&
    handleCheck.valid &&
    availabilityValid &&
    !loading

  const gradient = AVATAR_GRADIENTS[avatarG]

  return (
    <>
      <SpamWarningToast warning={rateLimitToast} onClose={() => setRateLimitToast(null)} />
      <div
        className="cch-scrim"
        role="presentation"
        onClick={(e) => { if (e.target === e.currentTarget) onClose() }}
      >
        <div className="cch-modal" role="dialog" aria-modal="true" aria-labelledby="cch-title">

          {/* ── Mobile header (Cancel / Title / Help) ──
              Per create-channel-mobile.html. Hidden on desktop via
              .cch-head-mobile { display: none } default + flex on
              the @media (max-width: 640px) override. */}
          <header className="cch-head-mobile">
            <button
              type="button"
              className="cch-mhead-btn"
              onClick={onClose}
            >
              {t('createChannel.cancel')}
            </button>
            <span className="cch-mhead-title">{t('createChannel.title')}</span>
            <button
              type="button"
              className="cch-mhead-btn cch-mhead-btn-icon"
              aria-label="Help"
            >
              <HelpCircle strokeWidth={2} />
            </button>
          </header>

          {/* ── Desktop header (Title + Sub, X close) ── */}
          <div className="cch-head">
            <div>
              <div className="cch-title" id="cch-title">{t('createChannel.title')}</div>
              <div className="cch-sub">{t('createChannel.subtitle')}</div>
            </div>
            <button
              type="button"
              className="cch-close"
              onClick={onClose}
              aria-label={t('createChannel.cancel')}
            >
              <X strokeWidth={2.4} />
            </button>
          </div>

          {/* ── Mobile intro (eyebrow + title + sub) ──
              Sits between header and form body on phones; the
              desktop header carries the title/sub itself so this
              block is hidden via CSS on desktop. */}
          <div className="cch-intro">
            <div className="cch-intro-eyebrow">Broadcast</div>
            <h1 className="cch-intro-title">{t('createChannel.title')}</h1>
            <p className="cch-intro-sub">{t('createChannel.subtitle')}</p>
          </div>

          {/* ── Body ── */}
          <form className="cch-body" onSubmit={handleSubmit} noValidate autoComplete="off">

            {error && (
              <div className="cch-server-error" role="alert">{error}</div>
            )}

            {/* Identity */}
            <div>
              {/* Desktop label — hidden on mobile (the centered name input
                  shows the counter under itself instead). */}
              <div className="cch-label cch-label-name">
                <span>{t('createChannel.channelName')}</span>
                <span className={`counter${name.length > 90 ? ' warn' : ''}`}>
                  {name.length}/100
                </span>
              </div>
              <div className="cch-identity">
                <div className="cch-avatar-wrap">
                  {/* Avatar body — toggles the colour palette. The cam
                      sub-button is a SIBLING (not a child) so that it
                      can independently open the file picker without
                      nesting <button> elements (invalid HTML) and
                      without click-bubbling triggering the palette. */}
                  <button
                    type="button"
                    className={`cch-avatar${avatarPreview ? ' has-image' : ''}`}
                    ref={avatarBtnRef}
                    style={avatarPreview ? undefined : { background: gradient }}
                    onClick={() => setShowPalette(s => !s)}
                    aria-label="Change avatar color"
                  >
                    {avatarPreview && (
                      <img src={avatarPreview} alt="" className="cch-avatar-img" />
                    )}
                    <span className="cch-avatar-initials">{initials}</span>
                  </button>
                  {/* Camera button — opens the OS file picker. The mockup
                      shows the camera icon visually inside the avatar
                      but assigned it no separate action; the user expects
                      a camera icon to open media (sensible default), so
                      we split it off into its own affordance. */}
                  <button
                    type="button"
                    className="cch-avatar-cam"
                    onClick={() => fileInputRef.current?.click()}
                    aria-label="Upload avatar"
                  >
                    <Camera strokeWidth={2} />
                  </button>
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="image/*"
                    onChange={handleAvatarFile}
                    style={{ display: 'none' }}
                  />
                  {showPalette && (
                    <div className="cch-palette-pop" ref={paletteRef}>
                      {AVATAR_GRADIENTS.map((g, i) => (
                        <button
                          key={i}
                          type="button"
                          className={`cch-swatch${avatarG === i && !avatarPreview ? ' on' : ''}`}
                          style={{ background: g }}
                          onClick={() => { setAvatarG(i); setAvatarPreview(null); setShowPalette(false) }}
                          aria-label={`Color ${i + 1}`}
                          aria-pressed={avatarG === i && !avatarPreview}
                        />
                      ))}
                      {avatarPreview && (
                        <button
                          type="button"
                          className="cch-palette-clear"
                          onClick={clearAvatar}
                          aria-label="Remove image"
                        >
                          <X strokeWidth={2.5} />
                        </button>
                      )}
                    </div>
                  )}
                </div>
                <input
                  type="text"
                  className="cch-name-input"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder={t('createChannel.channelNamePlaceholder')}
                  maxLength={100}
                  /* No autoFocus — on mobile it pops the virtual keyboard
                     the instant the modal opens, covering half the sheet
                     and the user's first impression. Desktop loses a tiny
                     convenience (one extra click to focus the name field)
                     but that's a fair trade for mobile not being hostile. */
                />
                {/* Mobile-only underline indicator + counter — sit
                    under the centered name input inside the identity
                    centerpiece. Hidden on desktop via CSS. */}
                <div className="cch-name-underline" aria-hidden="true" />
                <span className={`cch-name-counter-m${name.length > 90 ? ' warn' : ''}`}>
                  {name.length}/100
                </span>
                {/* Mobile inline palette — always rendered, but on
                    desktop the popover above takes over (this stays
                    hidden via .cch-palette-inline display:none). */}
                <div className="cch-palette-inline">
                  {AVATAR_GRADIENTS.map((g, i) => (
                    <button
                      key={i}
                      type="button"
                      className={`cch-swatch${avatarG === i && !avatarPreview ? ' on' : ''}`}
                      style={{ background: g }}
                      onClick={() => { setAvatarG(i); setAvatarPreview(null) }}
                      aria-label={`Color ${i + 1}`}
                      aria-pressed={avatarG === i && !avatarPreview}
                    />
                  ))}
                  {avatarPreview && (
                    <button
                      type="button"
                      className="cch-palette-clear"
                      onClick={clearAvatar}
                      aria-label="Remove image"
                    >
                      <X strokeWidth={2.5} />
                    </button>
                  )}
                </div>
              </div>
            </div>

            {/* Public link (handle) */}
            <div>
              <div className="cch-label">
                <span>{t('createChannel.publicLink')}</span>
                <span className={`counter${username.length > 28 ? ' warn' : ''}`}>
                  {username.length}/32
                </span>
              </div>
              <div
                className={`cch-username-row${usernameState === 'ok' ? ' valid' : usernameState === 'bad' ? ' invalid' : ''}`}
                onFocus={(e) => e.currentTarget.classList.add('focused')}
                onBlur={(e) => e.currentTarget.classList.remove('focused')}
              >
                <span className="cch-username-prefix">axon.dev/c/</span>
                <input
                  type="text"
                  className="cch-username-input"
                  value={username}
                  onChange={handleUsernameChange}
                  placeholder={t('createChannel.usernamePlaceholder')}
                  maxLength={32}
                  autoComplete="off"
                  spellCheck="false"
                />
                {usernameState && (
                  <span className={`cch-username-state${usernameState === 'ok' ? ' ok' : usernameState === 'bad' ? ' bad' : ''}`}>
                    <span className="badge">
                      {usernameState === 'checking' && <span className="cch-spinner" />}
                      {usernameState === 'ok' && <Check strokeWidth={3} />}
                      {usernameState === 'bad' && <X strokeWidth={3} />}
                    </span>
                  </span>
                )}
              </div>
              <div className={`cch-username-hint${hintKind ? ' ' + hintKind : ''}`}>
                {hintKind === 'ok' ? (
                  <>
                    {hintText} · <span className="url">axon.dev/c/{username}</span>
                  </>
                ) : (
                  hintText
                )}
              </div>
            </div>

            {/* Description */}
            <div>
              <div className="cch-label">
                <span>
                  {t('createChannel.description')}{' '}
                  <span className="opt">{t('createChannel.optional')}</span>
                </span>
                <span className={`counter${description.length > 250 ? ' warn' : ''}`}>
                  {description.length}/280
                </span>
              </div>
              <textarea
                className="cch-textarea"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder={t('createChannel.descriptionPlaceholder')}
                rows={3}
                maxLength={280}
              />
            </div>

            {/* Visibility */}
            <div>
              <div className="cch-label">
                <span>{t('createChannel.visibility')}</span>
              </div>
              <div className="cch-vis-seg">
                <button
                  type="button"
                  className={`cch-vis${!isPrivate ? ' on' : ''}`}
                  onClick={() => setIsPrivate(false)}
                  aria-pressed={!isPrivate}
                >
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <circle cx="12" cy="12" r="9" />
                    <path d="M3 12h18M12 3a14 14 0 010 18M12 3a14 14 0 000 18" />
                  </svg>
                  {t('createChannel.public')}
                </button>
                <button
                  type="button"
                  className={`cch-vis${isPrivate ? ' on' : ''}`}
                  onClick={() => setIsPrivate(true)}
                  aria-pressed={isPrivate}
                >
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <rect x="3" y="11" width="18" height="11" rx="2" />
                    <path d="M7 11V7a5 5 0 0110 0v4" />
                  </svg>
                  {t('createChannel.private')}
                </button>
              </div>
              <div className="cch-vis-helper">
                {isPrivate ? t('createChannel.privateHelper') : t('createChannel.publicHelper')}
              </div>
            </div>

          </form>

          {/* ── Footer ── */}
          <div className="cch-foot">
            <button
              type="button"
              className="cch-btn cch-btn-ghost"
              onClick={onClose}
            >
              {t('createChannel.cancel')}
            </button>
            <button
              type="button"
              className="cch-btn cch-btn-primary"
              disabled={!canSubmit}
              onClick={handleSubmit}
            >
              {loading ? t('createChannel.creating') : t('createChannel.create')}
            </button>
          </div>

        </div>
      </div>
    </>
  )
}
