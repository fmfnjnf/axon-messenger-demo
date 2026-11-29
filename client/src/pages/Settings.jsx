import { useState, useRef, useEffect, useMemo } from 'react'
import { useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import {
  User, Shield, Monitor, Languages, LogOut, ChevronLeft, ChevronRight,
  Camera, AtSign, Mail, Smartphone, QrCode, Check, AlertCircle, X,
  KeyRound, Download, Globe2, Image as ImageIcon, HardDrive,
} from 'lucide-react'
import { useAuth } from '../context/AuthContext'
import { usePwa } from '../context/PwaContext'
import {
  apiUpdateMe, apiSetUsername, apiDeleteUsername,
  apiUploadAvatar, apiChangePassword,
} from '../api/users'
import {
  apiForgotPassword, apiResetPassword,
  apiGetSessions, apiRevokeSession, apiRevokeAllOtherSessions,
} from '../api/auth'
import QrScannerModal from '../components/QrScannerModal'
import InviteCard from '../components/InviteCard'
import BrandMark from '../components/BrandMark'
import { resolveAvatarUrl, getInitials } from '../utils/avatar'
import './Settings.css'

// Rough upper bound on what the app's Cache Storage can realistically hold,
// used as the denominator in Settings → Storage on mobile. The browser's
// own `storage.estimate().quota` is the per-origin allowance (often >30 GB
// on Android, ~1 GB on iOS without persistent grant) — that's the disk-space
// the browser will GIVE us, not what we'll actually fill. Our self-imposed
// Workbox limits are much tighter:
//
//   bundle precache .................. ~5-10 MB
//   500 images × ~250 KB avg ......... ~125 MB
//   150 audio × ~200 KB avg .......... ~30 MB
//   ──────────────────────────────────────────
//   ~160 MB realistic ceiling, rounded to 200 for headroom and to make the
//   progress bar feel honest rather than alarmist when the user is at, say,
//   180 MB and the bar shows 100%.
//
// The denominator is rendered with a "~" prefix so the user reads it as
// approximate. If the Workbox maxEntries values change, update the math here
// to keep the bar meaningful.
const ESTIMATED_CACHE_BUDGET_BYTES = 200 * 1024 * 1024

// Mirrors `value` but defers falsy transitions by `delayMs`. Keeps the
// mobile content pane mounted for the duration of the slide-out (.42s).
// Without this, tapping back instantly unmounts the form mid-slide and
// the user watches an empty pane peel off-screen.
function useStickyValue(value, delayMs) {
  const [sticky, setSticky] = useState(value)
  useEffect(() => {
    if (value) return
    const t = setTimeout(() => setSticky(value), delayMs)
    return () => clearTimeout(t)
  }, [value, delayMs])
  return value ?? sticky
}

export default function Settings() {
  const { user, setUser, logout } = useAuth()
  const navigate = useNavigate()
  const { t, i18n } = useTranslation()
  const { canInstall, install } = usePwa()
  const avatarInputRef = useRef(null)
  const coverInputRef  = useRef(null)

  // Desktop (md+) starts on Profile so the content pane isn't empty.
  // Mobile starts null → the tile grid renders first; tapping a tile
  // opens that category full-screen (Telegram/iOS pattern).
  const [activeTab, setActiveTab] = useState(() => {
    if (typeof window === 'undefined') return 'profile'
    return window.matchMedia('(min-width: 768px)').matches ? 'profile' : null
  })
  const stickyActiveTab = useStickyValue(activeTab, 420)

  // ── Profile state ───────────────────────────────────────────────────
  const [fullName, setFullName] = useState(user?.full_name || '')
  const [avatarUrl, setAvatarUrl] = useState(user?.avatar_url || '')
  const [coverUrl,  setCoverUrl]  = useState(user?.cover_url || '')
  const [profileSaving, setProfileSaving] = useState(false)
  const [profileMsg, setProfileMsg] = useState(null)
  const [avatarUploading, setAvatarUploading] = useState(false)
  const [avatarLoadError, setAvatarLoadError] = useState(false)
  const [coverUploading,  setCoverUploading]  = useState(false)
  const [coverLoadError,  setCoverLoadError]  = useState(false)
  useEffect(() => { setAvatarLoadError(false) }, [avatarUrl])
  useEffect(() => { setCoverLoadError(false) },  [coverUrl])

  // ── Username state ──────────────────────────────────────────────────
  const [usernameInput, setUsernameInput] = useState(user?.username || '')
  const [usernameSaving, setUsernameSaving] = useState(false)
  const [usernameRemoving, setUsernameRemoving] = useState(false)
  const [usernameMsg, setUsernameMsg] = useState(null)

  // ── Password state ──────────────────────────────────────────────────
  const [pwMode, setPwMode] = useState('change') // 'change' | 'forgot'
  const [pwStep, setPwStep] = useState(1)        // forgot flow: 1 send / 2 enter
  const [currentPw, setCurrentPw] = useState('')
  const [newPw, setNewPw] = useState('')
  const [confirmPw, setConfirmPw] = useState('')
  const [forgotCode, setForgotCode] = useState('')
  const [pwSaving, setPwSaving] = useState(false)
  const [pwMsg, setPwMsg] = useState(null)

  const flashMsg = (setter, type, text) => {
    setter({ type, text })
    setTimeout(() => setter(null), 3500)
  }

  // ── Storage / cache (mobile-only) ───────────────────────────────────
  // Surfaces real persisted Cache Storage usage (Workbox SW precache;
  // no IDB in this app). "Clear cache" only deletes Cache Storage —
  // localStorage, sessionStorage, auth state, and IDB are untouched.
  const [storageEstimate, setStorageEstimate] = useState(null)
  const [cacheCount,      setCacheCount]      = useState(null)
  const [clearingCache,   setClearingCache]   = useState(false)
  const [storageMsg,      setStorageMsg]      = useState(null)

  const formatBytes = (bytes) => {
    if (bytes == null || !Number.isFinite(bytes)) return '0 B'
    if (bytes < 1024) return `${bytes} B`
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
    if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
    return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`
  }

  useEffect(() => {
    let cancelled = false
    ;(async () => {
      try {
        if (typeof caches !== 'undefined' && typeof caches.keys === 'function') {
          const keys = await caches.keys()
          if (!cancelled) setCacheCount(keys.length)
        }
        if (navigator?.storage?.estimate) {
          const est = await navigator.storage.estimate()
          if (!cancelled) setStorageEstimate({ usage: est.usage ?? 0, quota: est.quota ?? 0 })
        }
      } catch { /* feature detection failed — UI degrades gracefully */ }
    })()
    return () => { cancelled = true }
  }, [])

  const handleClearCache = async () => {
    if (clearingCache) return
    if (typeof caches === 'undefined' || typeof caches.keys !== 'function') return
    const confirmMsg = i18n.language === 'ru'
      ? 'Очистить кэш (ресурсы приложения, фото, голосовые)? Аутентификация и черновики не пострадают. Рекомендуется перезагрузить страницу после очистки.'
      : "Clear cache (app assets, images, voice messages)? Your sign-in and drafts are not affected. A reload is recommended afterwards."
    if (!window.confirm(confirmMsg)) return
    setClearingCache(true)
    try {
      const keys = await caches.keys()
      await Promise.all(keys.map(k => caches.delete(k)))
      let est = null
      if (navigator?.storage?.estimate) {
        const e = await navigator.storage.estimate()
        est = { usage: e.usage ?? 0, quota: e.quota ?? 0 }
      }
      setStorageEstimate(est)
      setCacheCount(0)
      flashMsg(setStorageMsg, 'ok',
        i18n.language === 'ru' ? 'Кэш очищен' : 'Cache cleared')
    } catch {
      flashMsg(setStorageMsg, 'err',
        i18n.language === 'ru' ? 'Не удалось очистить кэш' : 'Could not clear cache')
    } finally {
      setClearingCache(false)
    }
  }

  // ── Mobile dashboard derived data ─────────────────────────────────────
  // Profile completeness — 4 bool fields, each worth 25%. The "next hint"
  // is the first missing field in priority order (avatar > username > cover).
  const profileMetrics = useMemo(() => {
    const fields = [
      !!user?.full_name,
      !!user?.username,
      !!user?.avatar_url,
      !!user?.cover_url,
    ]
    const filled = fields.filter(Boolean).length
    const pct = Math.round((filled / fields.length) * 100)
    let nextHint
    if (!user?.avatar_url) nextHint = i18n.language === 'ru' ? 'Добавьте аватар' : 'Add an avatar'
    else if (!user?.username) nextHint = i18n.language === 'ru' ? 'Задайте @username' : 'Set @username'
    else if (!user?.cover_url) nextHint = i18n.language === 'ru' ? 'Добавьте обложку' : 'Add a cover'
    else nextHint = i18n.language === 'ru' ? 'Профиль заполнен' : 'Profile complete'
    return { pct, nextHint }
  }, [user?.full_name, user?.username, user?.avatar_url, user?.cover_url, i18n.language])

  // Compact relative-time formatter for the activity feed (e.g. "2h", "3d").
  const formatActivityTime = (dateStr) => {
    if (!dateStr) return ''
    const diffMs = Date.now() - new Date(dateStr).getTime()
    if (!Number.isFinite(diffMs) || diffMs < 0) return ''
    const min = Math.floor(diffMs / 60000)
    if (min < 1)  return i18n.language === 'ru' ? 'сейчас' : 'now'
    const hr = Math.floor(min / 60)
    if (hr  < 1)  return `${min}m`
    const day = Math.floor(hr / 24)
    if (day < 1)  return `${hr}h`
    if (day < 30) return `${day}d`
    const month = Math.floor(day / 30)
    if (month < 12) return `${month}mo`
    return `${Math.floor(day / 365)}y`
  }

  // Compress an uploaded image in-browser before sending. Caps the long
  // edge at `maxPx` and re-encodes as JPEG. Avatars use 512px (small,
  // displayed at <= 120px), covers use 1600px (rendered as a wide strip
  // up to ~1180px on desktop hero, retina-clean).
  const compressImage = (file, { maxPx = 512, quality = 0.88, name = 'photo.jpg' } = {}) =>
    new Promise((resolve, reject) => {
      const reader = new FileReader()
      reader.onerror = reject
      reader.onload = (ev) => {
        const img = new Image()
        img.onerror = reject
        img.onload = () => {
          const scale = Math.min(1, maxPx / Math.max(img.width, img.height))
          const w = Math.round(img.width * scale)
          const h = Math.round(img.height * scale)
          const canvas = document.createElement('canvas')
          canvas.width = w; canvas.height = h
          canvas.getContext('2d').drawImage(img, 0, 0, w, h)
          canvas.toBlob(
            blob => blob
              ? resolve(new File([blob], name, { type: 'image/jpeg' }))
              : reject(new Error('Compression failed')),
            'image/jpeg', quality,
          )
        }
        img.src = ev.target.result
      }
      reader.readAsDataURL(file)
    })

  const handleAvatarFileChange = async (e) => {
    const file = e.target.files?.[0]
    if (!file) return
    setAvatarUploading(true)
    try {
      const compressed = await compressImage(file, { maxPx: 512, name: 'avatar.jpg' })
      const res = await apiUploadAvatar(compressed)
      const url = res.data.data.url
      setAvatarUrl(url)
      const saved = await apiUpdateMe({
        full_name: fullName.trim() || undefined,
        avatar_url: url,
      })
      setUser(saved.data.data)
      flashMsg(setProfileMsg, 'ok', t('settings.profileUpdated'))
    } catch (err) {
      const msg = err?.response?.data?.error || t('settings.profileFailed')
      flashMsg(setProfileMsg, 'err', msg)
    } finally {
      setAvatarUploading(false)
      e.target.value = ''
    }
  }

  // Cover-photo upload — same /api/files/upload endpoint as avatar; the
  // server stores any image and returns a public path. We persist the
  // returned URL via apiUpdateMe with `cover_url`. Compress at a wider
  // dimension so the cover stays sharp on the desktop hero strip
  // (~1180px wide on the largest layout).
  const handleCoverFileChange = async (e) => {
    const file = e.target.files?.[0]
    if (!file) return
    setCoverUploading(true)
    try {
      const compressed = await compressImage(file, { maxPx: 1600, quality: 0.85, name: 'cover.jpg' })
      const res = await apiUploadAvatar(compressed)
      const url = res.data.data.url
      setCoverUrl(url)
      const saved = await apiUpdateMe({ cover_url: url })
      setUser(saved.data.data)
      flashMsg(setProfileMsg, 'ok', t('settings.profileUpdated'))
    } catch (err) {
      const msg = err?.response?.data?.error || t('settings.profileFailed')
      flashMsg(setProfileMsg, 'err', msg)
    } finally {
      setCoverUploading(false)
      e.target.value = ''
    }
  }

  const handleLogout = async () => {
    await logout()
    navigate('/login')
  }

  const handleProfileSave = async (e) => {
    e.preventDefault()
    if (!fullName.trim()) return
    setProfileSaving(true)
    try {
      const res = await apiUpdateMe({
        full_name:  fullName.trim() || undefined,
        avatar_url: avatarUrl.trim() || undefined,
      })
      setUser(res.data.data)
      flashMsg(setProfileMsg, 'ok', t('settings.profileUpdated'))
    } catch {
      flashMsg(setProfileMsg, 'err', t('settings.profileFailed'))
    } finally {
      setProfileSaving(false)
    }
  }

  const handleSetUsername = async (e) => {
    e.preventDefault()
    if (!usernameInput.trim()) return
    setUsernameSaving(true)
    try {
      const res = await apiSetUsername(usernameInput.trim())
      setUser(res.data.data)
      flashMsg(setUsernameMsg, 'ok', `@${res.data.data.username}`)
    } catch (err) {
      const msg = err?.response?.data?.error || 'Failed to set username'
      flashMsg(setUsernameMsg, 'err', msg)
    } finally {
      setUsernameSaving(false)
    }
  }

  const handleRemoveUsername = async () => {
    if (!user?.username || usernameRemoving) return
    setUsernameRemoving(true)
    try {
      const res = await apiDeleteUsername()
      setUser(res.data.data)
      setUsernameInput('')
      flashMsg(setUsernameMsg, 'ok', t('settings.usernameRemoved'))
    } catch {
      flashMsg(setUsernameMsg, 'err', t('settings.usernameFailed'))
    } finally {
      setUsernameRemoving(false)
    }
  }

  const handleChangePassword = async (e) => {
    e.preventDefault()
    if (newPw.length < 8) return flashMsg(setPwMsg, 'err', t('settings.passwordMin'))
    if (newPw !== confirmPw) return flashMsg(setPwMsg, 'err', t('settings.passwordsMismatch'))
    setPwSaving(true)
    try {
      await apiChangePassword({ current_password: currentPw, new_password: newPw })
      setCurrentPw(''); setNewPw(''); setConfirmPw('')
      flashMsg(setPwMsg, 'ok', t('settings.passwordChanged'))
    } catch (err) {
      const msg = err?.response?.data?.error === 'Current password is incorrect'
        ? t('settings.wrongPassword')
        : err?.response?.data?.error || t('settings.profileFailed')
      flashMsg(setPwMsg, 'err', msg)
    } finally {
      setPwSaving(false)
    }
  }

  const handleSendCode = async () => {
    setPwSaving(true)
    try {
      await apiForgotPassword({ email: user.email })
      setPwStep(2)
      flashMsg(setPwMsg, 'ok', t('settings.codeSent', { email: user.email }))
    } catch (err) {
      flashMsg(setPwMsg, 'err', err?.response?.data?.error || t('settings.profileFailed'))
    } finally {
      setPwSaving(false)
    }
  }

  const handleResetWithCode = async (e) => {
    e.preventDefault()
    if (newPw.length < 8) return flashMsg(setPwMsg, 'err', t('settings.passwordMin'))
    if (newPw !== confirmPw) return flashMsg(setPwMsg, 'err', t('settings.passwordsMismatch'))
    setPwSaving(true)
    try {
      await apiResetPassword({ email: user.email, code: forgotCode.trim(), password: newPw })
      setForgotCode(''); setNewPw(''); setConfirmPw('')
      setPwMode('change'); setPwStep(1)
      flashMsg(setPwMsg, 'ok', t('settings.passwordChanged'))
    } catch (err) {
      flashMsg(setPwMsg, 'err', err?.response?.data?.error || t('settings.profileFailed'))
    } finally {
      setPwSaving(false)
    }
  }

  // ── Sessions ────────────────────────────────────────────────────────
  const [sessions, setSessions] = useState([])
  const [sessionsLoading, setSessionsLoading] = useState(true)
  const [sessionBusy, setSessionBusy] = useState(null) // 'all' | <id> | null
  const [showQrScanner, setShowQrScanner] = useState(false)

  useEffect(() => {
    let cancelled = false
    apiGetSessions()
      .then(res => { if (!cancelled) setSessions(res.data.data || []) })
      .catch(() => {})
      .finally(() => { if (!cancelled) setSessionsLoading(false) })
    return () => { cancelled = true }
  }, [])

  // Intl.RelativeTimeFormat handles ru/en plural rules — same code
  // renders "5 минут назад" or "5 minutes ago" based on i18n.language.
  const formatLastActive = (iso) => {
    if (!iso) return null
    const diff = Date.now() - new Date(iso).getTime()
    if (diff < 60_000) return i18n.language === 'ru' ? 'только что' : 'just now'
    const rtf = new Intl.RelativeTimeFormat(i18n.language || 'ru', { numeric: 'auto' })
    if (diff < 3_600_000)      return rtf.format(-Math.round(diff / 60_000),    'minute')
    if (diff < 86_400_000)     return rtf.format(-Math.round(diff / 3_600_000), 'hour')
    if (diff < 7 * 86_400_000) return rtf.format(-Math.round(diff / 86_400_000),'day')
    return new Date(iso).toLocaleDateString(i18n.language, { day: 'numeric', month: 'short' })
  }

  const handleRevokeSession = async (id, isCurrent) => {
    if (sessionBusy) return
    const confirmMsg = isCurrent
      ? (i18n.language === 'ru'
          ? 'Завершить этот сеанс? Вы будете разлогинены.'
          : 'End this session? You will be signed out.')
      : (i18n.language === 'ru' ? 'Завершить этот сеанс?' : 'End this session?')
    if (!window.confirm(confirmMsg)) return
    setSessionBusy(id)
    try {
      await apiRevokeSession(id)
      if (isCurrent) {
        await logout()
        navigate('/login')
        return
      }
      setSessions(prev => prev.filter(s => s.id !== id))
    } catch { /* silent — list reloads next visit */ }
    finally { setSessionBusy(null) }
  }

  const handleRevokeAllOthers = async () => {
    if (sessionBusy) return
    const othersCount = sessions.filter(s => !s.is_current).length
    if (!othersCount) return
    const confirmMsg = i18n.language === 'ru'
      ? `Завершить все остальные сеансы (${othersCount})?`
      : `End all other sessions (${othersCount})?`
    if (!window.confirm(confirmMsg)) return
    setSessionBusy('all')
    try {
      await apiRevokeAllOtherSessions()
      setSessions(prev => prev.filter(s => s.is_current))
    } catch { /* silent */ }
    finally { setSessionBusy(null) }
  }

  // ── Joined date for the hero meta strip ─────────────────────────────
  const joinedLabel = useMemo(() => {
    if (!user?.created_at) return null
    return new Date(user.created_at).toLocaleDateString(
      i18n.language === 'ru' ? 'ru-RU' : 'en-US',
      { month: 'short', year: 'numeric' },
    )
  }, [user?.created_at, i18n.language])

  const initials = getInitials(user?.full_name)
  const resolvedAvatar = resolveAvatarUrl(avatarUrl)
  const resolvedCover  = resolveAvatarUrl(coverUrl)

  // ── Tab config ──────────────────────────────────────────────────────
  const tabs = [
    {
      id: 'profile',  Icon: User,
      labelRu: 'Профиль',      labelEn: 'Profile',
      descRu: 'Имя, аватар, @username',
      descEn: 'Name, avatar, @username',
      eyebrowRu: 'кто вы на AXON',
      eyebrowEn: 'your identity on AXON',
      blurbRu: 'Это то, как вы выглядите в чатах, звонках и общих пространствах. Обновите то, что увидят другие.',
      blurbEn: 'This is how you show up in chats, calls, and shared spaces. Update what other people see when they find or message you.',
    },
    {
      id: 'security', Icon: Shield,
      labelRu: 'Безопасность', labelEn: 'Security',
      descRu: 'Пароль и пригласительная ссылка',
      descEn: 'Password and invite link',
      eyebrowRu: 'защита аккаунта',
      eyebrowEn: 'protect your account',
      blurbRu: 'Управляйте паролем и поделитесь своей персональной ссылкой-приглашением.',
      blurbEn: 'Manage your password and share your personal invite link with new contacts.',
    },
    {
      id: 'devices',  Icon: Monitor,
      labelRu: 'Устройства',   labelEn: 'Devices',
      descRu: 'Активные сеансы и QR-вход',
      descEn: 'Active sessions and QR sign-in',
      eyebrowRu: 'где вы вошли',
      eyebrowEn: 'where you’re signed in',
      blurbRu: 'Устройства, на которых сейчас открыт ваш аккаунт. Завершите сеанс, который вы не узнаёте.',
      blurbEn: 'Devices currently signed in to your AXON account. Sign out anywhere you don’t recognize.',
    },
    {
      id: 'language', Icon: Languages,
      labelRu: 'Язык',         labelEn: 'Language',
      descRu: 'Язык интерфейса',
      descEn: 'Interface language',
      eyebrowRu: 'локализация',
      eyebrowEn: 'localize axon',
      blurbRu: 'Выберите язык интерфейса. Изменения применяются мгновенно.',
      blurbEn: 'Choose your interface language. Changes apply instantly.',
    },
  ]
  const currentTab = tabs.find(x => x.id === stickyActiveTab) || tabs[0]
  const tabLabel   = (tab) => i18n.language === 'ru' ? tab.labelRu   : tab.labelEn
  const tabDesc    = (tab) => i18n.language === 'ru' ? tab.descRu    : tab.descEn
  const tabEyebrow = (tab) => i18n.language === 'ru' ? tab.eyebrowRu : tab.eyebrowEn
  const tabBlurb   = (tab) => i18n.language === 'ru' ? tab.blurbRu   : tab.blurbEn

  // Mobile inside a tab → back to tile grid; otherwise leave Settings.
  // Re-evaluated per click so window resize is fine.
  const handleBackNavigation = () => {
    const isMobile = typeof window !== 'undefined'
      && window.matchMedia('(max-width: 767px)').matches
    if (activeTab && isMobile) setActiveTab(null)
    else navigate(-1)
  }

  return (
    <div className="settings-shell flex-1 flex flex-col overflow-hidden">
      {/* Mobile-only Settings header — settings-mobile.html mockup pattern.
          [back] [centered title] [invisible spacer to keep title centered].
          Hidden on desktop via .s-mobile-app-header CSS. Replaces the
          shared MobileAppBar (AXON wordmark) on this page only. */}
      <header className="s-mobile-app-header">
        <button
          type="button"
          className="s-mobile-app-header-btn"
          onClick={handleBackNavigation}
          aria-label={i18n.language === 'ru' ? 'Назад' : 'Back'}
        >
          <ChevronLeft strokeWidth={2.2} />
        </button>
        <span className="s-mobile-app-header-title">{t('settings.title')}</span>
        <span className="s-mobile-app-header-spacer" aria-hidden="true" />
      </header>

      <div className="s-grid">
        {/* ── Sidebar ─────────────────────────────────────────────── */}
        <aside className={`s-sidebar pane-nav${activeTab ? ' is-receded' : ''}`}>
          {/* Desktop brand row */}
          <div className="s-sb-top">
            <span className="s-sb-brand-mark"><BrandMark size={16} /></span>
            <span className="s-sb-brand-name">AXON</span>
          </div>
          <button
            type="button"
            className="s-sb-back"
            onClick={() => navigate('/chats')}
          >
            <ChevronLeft />
            {i18n.language === 'ru' ? 'К чатам' : 'Back to chats'}
          </button>

          {/* Mobile-only identity card. Hidden on desktop. Tap "Edit"
              opens the Profile tab (existing tab navigation). The old
              .s-mobile-head h1+p was removed in favour of the compact
              top header (.s-mobile-app-header above) which carries the
              "Settings" title alone — matches settings-mobile.html. */}
          <div className="s-identity-card">
            <div className="s-identity-avatar">
              {resolvedAvatar && !avatarLoadError ? (
                <img src={resolvedAvatar} alt="" onError={() => setAvatarLoadError(true)} />
              ) : (
                <span className="s-identity-initials">{initials}</span>
              )}
              <span className="s-identity-pip" aria-hidden="true" />
            </div>
            <div className="s-identity-text">
              <div className="s-identity-name">
                {user?.full_name || (i18n.language === 'ru' ? 'Без имени' : 'No name')}
              </div>
              <div className="s-identity-meta">
                <span className="s-identity-dot" aria-hidden="true" />
                {user?.username ? `@${user.username}` : user?.email}
                <span> · {i18n.language === 'ru' ? 'онлайн' : 'online'}</span>
              </div>
            </div>
            <button
              type="button"
              className="s-identity-edit"
              onClick={() => setActiveTab('profile')}
            >
              {i18n.language === 'ru' ? 'Изменить' : 'Edit'}
            </button>
          </div>

          <div className="s-account-nav-wrap">
            <div className="s-sb-section s-section-live">
              {i18n.language === 'ru' ? 'Настройки' : 'Settings'}
            </div>
            <nav className="s-sb-nav">
              {tabs.map(tab => {
                const active = tab.id === activeTab
                const Icon = tab.Icon
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setActiveTab(tab.id)}
                    className={`s-sb-link${active ? ' is-active' : ''}`}
                  >
                    {/* Mobile: big tile icon (visible only ≤767px). */}
                    <span className="s-sb-link-icon">
                      <Icon strokeWidth={1.8} />
                    </span>
                    {/* Desktop: small inline icon. */}
                    <Icon strokeWidth={1.8} aria-hidden="true" />
                    <span className="lbl">
                      <span className="lbl-title">{tabLabel(tab)}</span>
                      <span className="lbl-sub">{tabDesc(tab)}</span>
                    </span>
                    <span className="s-sb-chevron"><ChevronRight strokeWidth={2} /></span>
                  </button>
                )
              })}
            </nav>
          </div>

          {/* ── Mobile-only: Account health tile grid ─────────────────
              4 tiles: Profile completeness · Username status · Devices
              count · Storage usage. The Storage tile triggers Clear cache
              (with confirm); other tiles drill into their respective tab.
              "Clear cache" only deletes Cache Storage entries (Workbox
              precache) — never localStorage, sessionStorage, auth, or IDB. */}
          <div className="s-health-section">
            <div className="s-sb-section s-section-live">
              <span className="s-section-pulse" aria-hidden="true" />
              {i18n.language === 'ru' ? 'Состояние аккаунта' : 'Account health'}
            </div>
            <div className="s-health-grid">
              <button
                type="button"
                className="s-tile"
                onClick={() => setActiveTab('profile')}
              >
                <div className="s-tile-head">
                  <span className="s-tile-key">{i18n.language === 'ru' ? 'ПРОФИЛЬ' : 'PROFILE'}</span>
                  <span className={`s-tile-status ${profileMetrics.pct >= 75 ? 'ok' : 'warn'}`}>
                    {profileMetrics.pct >= 75
                      ? <Check strokeWidth={3.4} />
                      : <AlertCircle strokeWidth={2.4} />}
                  </span>
                </div>
                <div className="s-tile-value">
                  {profileMetrics.pct}<span className="s-tile-unit">% {i18n.language === 'ru' ? 'готово' : 'complete'}</span>
                </div>
                <div className="s-tile-sub">{profileMetrics.nextHint}</div>
              </button>

              <button
                type="button"
                className={`s-tile${user?.username ? '' : ' is-warn'}`}
                onClick={() => setActiveTab('profile')}
              >
                <div className="s-tile-head">
                  <span className="s-tile-key">USERNAME</span>
                  <span className={`s-tile-status ${user?.username ? 'ok' : 'warn'}`}>
                    {user?.username
                      ? <Check strokeWidth={3.4} />
                      : <AlertCircle strokeWidth={2.4} />}
                  </span>
                </div>
                <div className="s-tile-value s-tile-value--small">
                  {user?.username
                    ? `@${user.username}`
                    : (i18n.language === 'ru' ? 'Не задан' : 'Not set')}
                </div>
                <div className={`s-tile-sub${user?.username ? '' : ' warn'}`}>
                  {user?.username
                    ? (i18n.language === 'ru' ? 'Используется в чатах' : 'Used in @mentions')
                    : (i18n.language === 'ru' ? 'Нужен для упоминаний' : 'Recommended · set up')}
                </div>
              </button>

              <button
                type="button"
                className="s-tile"
                onClick={() => setActiveTab('devices')}
              >
                <div className="s-tile-head">
                  <span className="s-tile-key">{i18n.language === 'ru' ? 'УСТРОЙСТВА' : 'DEVICES'}</span>
                  <span className="s-tile-status neutral">
                    <Monitor strokeWidth={2.2} />
                  </span>
                </div>
                <div className="s-tile-value">
                  {sessionsLoading ? '—' : sessions.length}
                  <span className="s-tile-unit">{i18n.language === 'ru' ? 'активных' : 'active'}</span>
                </div>
                <div className="s-tile-sub">
                  {sessions.length === 0
                    ? '—'
                    : Array.from(new Set(sessions.map(s => s.os).filter(Boolean))).slice(0, 3).join(' · ') || '—'}
                </div>
              </button>

              <button
                type="button"
                className="s-tile"
                onClick={handleClearCache}
                disabled={clearingCache || typeof caches === 'undefined' || !cacheCount}
                title={typeof caches === 'undefined'
                  ? (i18n.language === 'ru' ? 'API недоступен' : 'Cache API unavailable')
                  : !cacheCount
                    ? (i18n.language === 'ru' ? 'Нечего очищать' : 'Nothing to clear')
                    : (i18n.language === 'ru' ? 'Нажмите чтобы очистить' : 'Tap to clear')}
              >
                <div className="s-tile-head">
                  <span className="s-tile-key">{i18n.language === 'ru' ? 'КЭШ' : 'STORAGE'}</span>
                  <span className="s-tile-status neutral">
                    <HardDrive strokeWidth={2.2} />
                  </span>
                </div>
                <div className="s-tile-value">
                  {formatBytes(storageEstimate?.usage ?? 0)}
                  <span className="s-tile-unit">/ ~{formatBytes(ESTIMATED_CACHE_BUDGET_BYTES)}</span>
                </div>
                <div className="s-tile-progress" aria-hidden="true">
                  <span style={{ width: `${Math.min(100, Math.max(0, ((storageEstimate?.usage ?? 0) / ESTIMATED_CACHE_BUDGET_BYTES) * 100))}%` }} />
                </div>
                {clearingCache && (
                  <div className="s-tile-sub" style={{ marginTop: 4 }}>
                    {i18n.language === 'ru' ? 'Очистка…' : 'Clearing…'}
                  </div>
                )}
              </button>
            </div>
            {storageMsg ? (
              <div className={`s-storage-msg ${storageMsg.type}`} role="status">
                {storageMsg.text}
              </div>
            ) : null}
          </div>

          {/* ── Mobile-only: Recent activity feed ──────────────────────
              Built from real session data (sign-ins) plus the account
              creation event. We don't have an audit log, so password
              changes / 2FA / etc. aren't surfaced here. */}
          <div className="s-activity-section">
            <div className="s-sb-section s-section-live">
              {i18n.language === 'ru' ? 'Недавняя активность' : 'Recent activity'}
            </div>
            <div className="s-activity-list">
              {sessions.slice(0, 4).map(s => (
                <div className="s-activity-row" key={s.id}>
                  <span className={`s-activity-icon ${s.is_current ? 'ok' : ''}`}>
                    {s.is_current
                      ? <Smartphone strokeWidth={2} />
                      : <Monitor strokeWidth={2} />}
                  </span>
                  <div className="s-activity-text">
                    <div className="s-activity-title">
                      {(i18n.language === 'ru' ? 'Вход с ' : 'Signed in from ')}
                      {s.location || s.ip_address || s.os || (i18n.language === 'ru' ? 'неизвестно' : 'unknown')}
                    </div>
                    <div className="s-activity-meta">
                      {[s.browser, s.os, s.ip_address].filter(Boolean).join(' · ') || '—'}
                    </div>
                    {s.is_current && (
                      <span className="s-activity-flag">
                        {i18n.language === 'ru' ? 'это устройство' : 'this device'}
                      </span>
                    )}
                  </div>
                  <span className="s-activity-time">
                    {formatActivityTime(s.last_active || s.created_at)}
                  </span>
                </div>
              ))}
              {user?.created_at && (
                <div className="s-activity-row">
                  <span className="s-activity-icon">
                    <User strokeWidth={2} />
                  </span>
                  <div className="s-activity-text">
                    <div className="s-activity-title">
                      {i18n.language === 'ru' ? 'Аккаунт создан' : 'Account created'}
                    </div>
                    <div className="s-activity-meta">
                      {new Date(user.created_at).toLocaleDateString(
                        i18n.language === 'ru' ? 'ru-RU' : 'en-US',
                        { month: 'short', day: 'numeric', year: 'numeric' }
                      )}
                    </div>
                  </div>
                  <span className="s-activity-time">
                    {formatActivityTime(user.created_at)}
                  </span>
                </div>
              )}
            </div>
          </div>

          {/* ── Mobile-only: Diagnostic footer ─────────────────────────
              Honest minimum: connection status, locale, active sessions.
              No latency probe, no build version (package.json says 0.0.0). */}
          <div className="s-diagnostic-section">
            <div className="s-diag-row">
              <span className="s-diag-key">{i18n.language === 'ru' ? 'соединение' : 'connection'}</span>
              <span className="s-diag-val ok">{i18n.language === 'ru' ? 'онлайн' : 'online'}</span>
            </div>
            <div className="s-diag-row">
              <span className="s-diag-key">{i18n.language === 'ru' ? 'локаль' : 'locale'}</span>
              <span className="s-diag-val">{i18n.language}</span>
            </div>
            <div className="s-diag-row">
              <span className="s-diag-key">{i18n.language === 'ru' ? 'активные сеансы' : 'active sessions'}</span>
              <span className="s-diag-val">{sessionsLoading ? '—' : sessions.length}</span>
            </div>
          </div>

          <div className="s-sb-spacer" />

          <button
            type="button"
            onClick={handleLogout}
            className="s-sb-link danger"
          >
            <span className="s-sb-link-icon">
              <LogOut strokeWidth={1.8} />
            </span>
            <LogOut strokeWidth={1.8} aria-hidden="true" />
            <span className="lbl">
              <span className="lbl-title">{t('settings.signOut')}</span>
              <span className="lbl-sub">
                {i18n.language === 'ru'
                  ? 'Выйти из аккаунта на этом устройстве'
                  : 'Sign out of this device'}
              </span>
            </span>
            <span className="s-sb-chevron"><ChevronRight strokeWidth={2} /></span>
          </button>

          {/* Desktop footer — small user identity. Hidden on mobile. */}
          <div className="s-sb-foot">
            <div className="s-sb-foot-avatar">
              {resolvedAvatar && !avatarLoadError
                ? <img src={resolvedAvatar} alt="" loading="lazy" decoding="async"
                    onError={() => setAvatarLoadError(true)} />
                : initials}
            </div>
            <div className="s-sb-foot-meta">
              <span className="s-sb-foot-name">{user?.full_name || '—'}</span>
              <span className="s-sb-foot-handle">
                {user?.username ? `@${user.username}` : user?.email}
              </span>
            </div>
            <span className="s-sb-foot-pip" title="Online" />
          </div>
        </aside>

        {/* ── Main ─────────────────────────────────────────────────── */}
        <main className={`s-main pane-content${activeTab ? ' is-foreground' : ''}`}>
          {/* Sticky desktop crumb bar */}
          <div className="s-crumb-bar">
            <span className="s-crumb">
              {i18n.language === 'ru' ? 'Настройки' : 'Settings'}
              <ChevronRight />
              <b>{tabLabel(currentTab)}</b>
            </span>
          </div>

          <div className="s-content">
            <p className="s-eyebrow">{tabEyebrow(currentTab)}</p>
            <h1 className="s-h1">{tabLabel(currentTab)}</h1>
            <p className="s-sub">{tabBlurb(currentTab)}</p>

            {/* ── Profile ─────────────────────────────────────────── */}
            {stickyActiveTab === 'profile' && (
              <>
                {/* Identity hero */}
                <div className="s-hero">
                  <div
                    className={`s-hero-cover${resolvedCover && !coverLoadError ? ' has-photo' : ''}`}
                    style={resolvedCover && !coverLoadError ? { backgroundImage: `url("${resolvedCover}")` } : undefined}
                  >
                    {/* Hidden img for onError detection — `background-image`
                        gives no failure callback, so we keep an off-screen
                        <img> with the same src to flip back to the gradient
                        if the cover URL turns out to be broken. */}
                    {resolvedCover && (
                      <img
                        src={resolvedCover}
                        alt=""
                        aria-hidden="true"
                        onError={() => setCoverLoadError(true)}
                        style={{ position: 'absolute', width: 1, height: 1, opacity: 0, pointerEvents: 'none' }}
                      />
                    )}
                    <button
                      type="button"
                      className="s-hero-cover-edit"
                      onClick={() => coverInputRef.current?.click()}
                      disabled={coverUploading}
                      title={i18n.language === 'ru' ? 'Изменить обложку' : 'Change cover'}
                    >
                      {coverUploading
                        ? <span className="spin" aria-hidden="true" />
                        : <ImageIcon strokeWidth={2} />}
                      <span>
                        {coverUploading
                          ? t('settings.uploading')
                          : (i18n.language === 'ru' ? 'Изменить обложку' : 'Change cover')}
                      </span>
                    </button>
                    <input
                      ref={coverInputRef}
                      type="file"
                      accept="image/*"
                      onChange={handleCoverFileChange}
                      style={{ display: 'none' }}
                    />
                  </div>
                  <div className="s-hero-body">
                    <div className="s-avatar-wrap">
                      <div className="s-avatar">
                        {resolvedAvatar && !avatarLoadError
                          ? <img
                              src={resolvedAvatar}
                              alt=""
                              loading="eager"
                              decoding="async"
                              onError={() => setAvatarLoadError(true)}
                            />
                          : <span>{initials}</span>}
                      </div>
                      <div className="s-avatar-pip" />
                      <button
                        type="button"
                        className="s-avatar-edit"
                        onClick={() => avatarInputRef.current?.click()}
                        disabled={avatarUploading}
                        title={t('settings.uploadPhoto')}
                        aria-label={t('settings.uploadPhoto')}
                      >
                        {avatarUploading
                          ? <span className="spin" aria-hidden="true" />
                          : <Camera strokeWidth={2.2} />}
                      </button>
                      <input
                        ref={avatarInputRef}
                        type="file"
                        accept="image/*"
                        onChange={handleAvatarFileChange}
                        style={{ display: 'none' }}
                      />
                    </div>

                    <div className="s-hero-id">
                      <h2 className="s-hero-name">
                        {user?.full_name || '—'}
                        <span className="verified" title="Verified">
                          <Check strokeWidth={3.5} />
                        </span>
                      </h2>
                      <div className="s-hero-handle">
                        {user?.username && <span>@{user.username}</span>}
                        {user?.username && (
                          <span style={{ color: 'var(--text-3)' }}>·</span>
                        )}
                        <span className="s-hero-online">
                          <span className="pip" />
                          {i18n.language === 'ru' ? 'В сети' : 'Online'}
                        </span>
                      </div>
                      <div className="s-hero-meta">
                        {joinedLabel && (
                          <span>
                            {i18n.language === 'ru' ? 'С нами с' : 'Joined'}{' '}
                            <b>{joinedLabel}</b>
                          </span>
                        )}
                        {sessions.length > 0 && (
                          <span>
                            <b>{sessions.length}</b>{' '}
                            {i18n.language === 'ru'
                              ? (sessions.length === 1 ? 'устройство' : sessions.length < 5 ? 'устройства' : 'устройств')
                              : `device${sessions.length === 1 ? '' : 's'}`}
                          </span>
                        )}
                        {user?.email && <span>{user.email}</span>}
                      </div>
                    </div>
                  </div>
                </div>

                {/* Basics card — display name */}
                <div className="s-card">
                  <div className="s-card-head">
                    <span className="s-card-icon">
                      <User strokeWidth={2} />
                    </span>
                    <div className="s-card-head-text">
                      <h3>{i18n.language === 'ru' ? 'Основное' : 'Basics'}</h3>
                      <p>
                        {i18n.language === 'ru'
                          ? 'Ваше имя отображается в чатах и общих пространствах.'
                          : 'Your full name appears on your profile and in shared chats.'}
                      </p>
                    </div>
                  </div>
                  <div className="s-card-body">
                    <form onSubmit={handleProfileSave} className="s-field">
                      <label className="s-field-label" htmlFor="s-fullname">
                        {t('settings.displayName')}
                        <span className="meter">
                          <b>{fullName.length}</b>/64
                        </span>
                      </label>
                      <div className="s-input-wrap">
                        <input
                          id="s-fullname"
                          type="text"
                          value={fullName}
                          onChange={e => setFullName(e.target.value.slice(0, 64))}
                          placeholder={t('settings.namePlaceholder')}
                          maxLength={64}
                        />
                      </div>
                      <div className="s-field-help">
                        {i18n.language === 'ru'
                          ? 'Используйте ваше настоящее или предпочитаемое имя — оно показывается в каждом чате.'
                          : 'Use your real or preferred name — it shows up in every chat.'}
                      </div>
                      <div className="s-btn-row">
                        <button
                          type="submit"
                          className="s-btn s-btn-primary"
                          disabled={profileSaving || !fullName.trim()}
                        >
                          {profileSaving ? t('settings.saving') : t('settings.saveProfile')}
                        </button>
                        {profileMsg && (
                          <span className={`s-status ${profileMsg.type}`}>
                            {profileMsg.type === 'ok' ? <Check strokeWidth={2.5} /> : <AlertCircle strokeWidth={2.2} />}
                            {profileMsg.text}
                          </span>
                        )}
                      </div>
                    </form>
                  </div>
                </div>

                {/* Username card */}
                <div className="s-card">
                  <div className="s-card-head">
                    <span className="s-card-icon">
                      <AtSign strokeWidth={2} />
                    </span>
                    <div className="s-card-head-text">
                      <h3>{t('settings.usernameTitle')}</h3>
                      <p>{t('settings.usernameDesc')}</p>
                    </div>
                  </div>
                  <div className="s-card-body">
                    <form onSubmit={handleSetUsername} className="s-field">
                      <label className="s-field-label" htmlFor="s-username">
                        {t('settings.usernameTitle')}
                        <span className="meter">
                          {usernameInput
                            ? <>axon.app/<b>{usernameInput}</b></>
                            : <b>{usernameInput.length}/32</b>}
                        </span>
                      </label>
                      <div className={`s-input-wrap${user?.username && user.username === usernameInput ? ' ok' : ''}`}>
                        <span className="leading">@</span>
                        <input
                          id="s-username"
                          type="text"
                          value={usernameInput}
                          onChange={e => setUsernameInput(
                            e.target.value.replace(/[^a-zA-Z0-9_]/g, '').slice(0, 32),
                          )}
                          placeholder="your_username"
                          maxLength={32}
                          autoCapitalize="off"
                          autoCorrect="off"
                          spellCheck={false}
                        />
                        <span className="trailing">{usernameInput.length}/32</span>
                      </div>
                      {user?.username && user.username === usernameInput && (
                        <div className="s-status ok">
                          <Check strokeWidth={2.5} />
                          <span>
                            <b style={{ color: 'var(--text-1)' }}>@{user.username}</b>{' '}
                            {i18n.language === 'ru' ? '— ваше, сохранено.' : 'is yours — saved.'}
                          </span>
                        </div>
                      )}
                      <div className="s-btn-row">
                        <button
                          type="submit"
                          className="s-btn s-btn-primary"
                          disabled={usernameSaving || usernameInput.length < 3 || user?.username === usernameInput}
                        >
                          {usernameSaving
                            ? t('settings.saving')
                            : user?.username
                              ? t('settings.updateUsername')
                              : t('settings.setUsername')}
                        </button>
                        {user?.username && (
                          <button
                            type="button"
                            onClick={handleRemoveUsername}
                            disabled={usernameRemoving}
                            className="s-btn s-btn-danger"
                          >
                            {usernameRemoving ? t('settings.removing') : t('settings.removeUsername')}
                          </button>
                        )}
                        {usernameMsg && (
                          <span className={`s-status ${usernameMsg.type}`}>
                            {usernameMsg.type === 'ok' ? <Check strokeWidth={2.5} /> : <AlertCircle strokeWidth={2.2} />}
                            {usernameMsg.text}
                          </span>
                        )}
                      </div>
                    </form>
                  </div>
                </div>

                {/* Email (read-only) */}
                <div className="s-card">
                  <div className="s-card-head">
                    <span className="s-card-icon">
                      <Mail strokeWidth={2} />
                    </span>
                    <div className="s-card-head-text">
                      <h3>{i18n.language === 'ru' ? 'Контакт' : 'Contact'}</h3>
                      <p>
                        {i18n.language === 'ru'
                          ? 'Email используется для входа и восстановления пароля.'
                          : 'Email is used to sign in and recover your password.'}
                      </p>
                    </div>
                  </div>
                  <div className="s-card-body">
                    <div className="s-field">
                      <label className="s-field-label">Email</label>
                      <div className="s-input-wrap">
                        <span className="leading">
                          <Mail strokeWidth={2} />
                        </span>
                        <input
                          type="email"
                          value={user?.email || ''}
                          readOnly
                          aria-readonly="true"
                        />
                        <span className="trailing ok">
                          <Check strokeWidth={2.4} />
                          {i18n.language === 'ru' ? 'подтверждён' : 'verified'}
                        </span>
                      </div>
                    </div>
                  </div>
                </div>
              </>
            )}

            {/* ── Security ────────────────────────────────────────── */}
            {stickyActiveTab === 'security' && (
              <>
                {/* Password card */}
                <div className="s-card">
                  <div className="s-card-head">
                    <span className="s-card-icon">
                      <KeyRound strokeWidth={2} />
                    </span>
                    <div className="s-card-head-text">
                      <h3>{t('settings.passwordTitle')}</h3>
                      <p>{t('settings.passwordDesc')}</p>
                    </div>
                  </div>
                  <div className="s-card-body">
                    {pwMode === 'change' && (
                      <form onSubmit={handleChangePassword} className="s-field" style={{ gap: 16 }}>
                        <div className="s-field">
                          <label className="s-field-label" htmlFor="s-pw-cur">
                            {t('settings.currentPassword')}
                          </label>
                          <div className="s-input-wrap">
                            <input
                              id="s-pw-cur"
                              type="password"
                              value={currentPw}
                              onChange={e => setCurrentPw(e.target.value)}
                              autoComplete="current-password"
                            />
                          </div>
                          <button
                            type="button"
                            onClick={() => {
                              setPwMode('forgot'); setPwStep(1)
                              setPwMsg(null); setNewPw(''); setConfirmPw('')
                              setCurrentPw(''); setForgotCode('')
                            }}
                            className="s-btn-link"
                          >
                            {t('settings.forgotPasswordLink')}
                          </button>
                        </div>

                        <div className="s-field-row">
                          <div className="s-field">
                            <label className="s-field-label" htmlFor="s-pw-new">
                              {t('settings.newPassword')}
                              <span className="meter">{newPw.length} / 8+</span>
                            </label>
                            <div className="s-input-wrap">
                              <input
                                id="s-pw-new"
                                type="password"
                                value={newPw}
                                onChange={e => setNewPw(e.target.value)}
                                autoComplete="new-password"
                              />
                            </div>
                          </div>
                          <div className="s-field">
                            <label className="s-field-label" htmlFor="s-pw-conf">
                              {t('settings.confirmPassword')}
                            </label>
                            <div className={`s-input-wrap${
                              confirmPw && newPw && confirmPw !== newPw ? ' err' : ''
                            }`}>
                              <input
                                id="s-pw-conf"
                                type="password"
                                value={confirmPw}
                                onChange={e => setConfirmPw(e.target.value)}
                                autoComplete="new-password"
                              />
                            </div>
                          </div>
                        </div>

                        <div className="s-btn-row">
                          <button
                            type="submit"
                            className="s-btn s-btn-primary"
                            disabled={pwSaving || !currentPw || !newPw || !confirmPw}
                          >
                            {pwSaving ? t('settings.saving') : t('settings.savePasswordBtn')}
                          </button>
                          {pwMsg && (
                            <span className={`s-status ${pwMsg.type}`}>
                              {pwMsg.type === 'ok'
                                ? <Check strokeWidth={2.5} />
                                : <AlertCircle strokeWidth={2.2} />}
                              {pwMsg.text}
                            </span>
                          )}
                        </div>
                      </form>
                    )}

                    {pwMode === 'forgot' && pwStep === 1 && (
                      <div className="s-field" style={{ gap: 14 }}>
                        <p style={{ fontSize: 13, color: 'var(--text-2)', lineHeight: 1.55, margin: 0 }}>
                          {t('settings.sendCodeBtn', { email: user?.email })}
                        </p>
                        <div className="s-btn-row">
                          <button
                            type="button"
                            disabled={pwSaving}
                            onClick={handleSendCode}
                            className="s-btn s-btn-primary"
                          >
                            {pwSaving
                              ? t('settings.saving')
                              : t('settings.sendCodeBtn', { email: '' }).trim()}
                          </button>
                          <button
                            type="button"
                            onClick={() => { setPwMode('change'); setPwStep(1); setPwMsg(null) }}
                            className="s-btn-link"
                          >
                            ← {t('settings.backToChange')}
                          </button>
                          {pwMsg && (
                            <span className={`s-status ${pwMsg.type}`}>
                              {pwMsg.type === 'ok'
                                ? <Check strokeWidth={2.5} />
                                : <AlertCircle strokeWidth={2.2} />}
                              {pwMsg.text}
                            </span>
                          )}
                        </div>
                      </div>
                    )}

                    {pwMode === 'forgot' && pwStep === 2 && (
                      <form onSubmit={handleResetWithCode} className="s-field" style={{ gap: 16 }}>
                        <div className="s-field">
                          <label className="s-field-label" htmlFor="s-pw-code">
                            {t('settings.codeLabel')}
                          </label>
                          <div className="s-input-wrap">
                            <input
                              id="s-pw-code"
                              type="text"
                              inputMode="numeric"
                              maxLength={6}
                              value={forgotCode}
                              onChange={e => setForgotCode(
                                e.target.value.replace(/\D/g, '').slice(0, 6),
                              )}
                              placeholder="000000"
                              className="code-in"
                            />
                          </div>
                        </div>

                        <div className="s-field-row">
                          <div className="s-field">
                            <label className="s-field-label" htmlFor="s-pw-new2">
                              {t('settings.newPassword')}
                            </label>
                            <div className="s-input-wrap">
                              <input
                                id="s-pw-new2"
                                type="password"
                                value={newPw}
                                onChange={e => setNewPw(e.target.value)}
                                autoComplete="new-password"
                              />
                            </div>
                          </div>
                          <div className="s-field">
                            <label className="s-field-label" htmlFor="s-pw-conf2">
                              {t('settings.confirmPassword')}
                            </label>
                            <div className={`s-input-wrap${
                              confirmPw && newPw && confirmPw !== newPw ? ' err' : ''
                            }`}>
                              <input
                                id="s-pw-conf2"
                                type="password"
                                value={confirmPw}
                                onChange={e => setConfirmPw(e.target.value)}
                                autoComplete="new-password"
                              />
                            </div>
                          </div>
                        </div>

                        <div className="s-btn-row">
                          <button
                            type="submit"
                            className="s-btn s-btn-primary"
                            disabled={pwSaving || forgotCode.length < 6 || !newPw || !confirmPw}
                          >
                            {pwSaving ? t('settings.saving') : t('settings.verifyAndChange')}
                          </button>
                          <button
                            type="button"
                            onClick={() => { setPwStep(1); setPwMsg(null) }}
                            className="s-btn-link"
                          >
                            ← {t('auth.tryAgain')}
                          </button>
                          {pwMsg && (
                            <span className={`s-status ${pwMsg.type}`}>
                              {pwMsg.type === 'ok'
                                ? <Check strokeWidth={2.5} />
                                : <AlertCircle strokeWidth={2.2} />}
                              {pwMsg.text}
                            </span>
                          )}
                        </div>
                      </form>
                    )}
                  </div>
                </div>

                {/* Invite card */}
                <div className="s-card">
                  <div className="s-card-head">
                    <span className="s-card-icon">
                      <AtSign strokeWidth={2} />
                    </span>
                    <div className="s-card-head-text">
                      <h3>{t('invite.cardTitle')}</h3>
                      <p>{t('invite.cardDesc')}</p>
                    </div>
                  </div>
                  <div className="s-card-body">
                    <InviteCard user={user} />
                  </div>
                </div>
              </>
            )}

            {/* ── Devices ─────────────────────────────────────────── */}
            {stickyActiveTab === 'devices' && (
              <>
                {canInstall && (
                  <div className="s-card">
                    <div className="s-card-body" style={{ paddingTop: 18, paddingBottom: 18 }}>
                      <button
                        type="button"
                        onClick={install}
                        className="s-callout plain"
                      >
                        <span className="s-callout-icon">
                          <Download strokeWidth={2} />
                        </span>
                        <span className="s-callout-text">
                          <p className="s-callout-title">{t('settings.installApp')}</p>
                          <p className="s-callout-sub">{t('settings.installAppDesc')}</p>
                        </span>
                        <span className="s-callout-chevron">
                          <ChevronRight strokeWidth={2} />
                        </span>
                      </button>
                    </div>
                  </div>
                )}

                <div className="s-card">
                  <div className="s-card-head">
                    <span className="s-card-icon">
                      <Smartphone strokeWidth={2} />
                    </span>
                    <div className="s-card-head-text">
                      <h3>
                        {i18n.language === 'ru'
                          ? 'Связать устройство'
                          : 'Link a device'}
                      </h3>
                      <p>
                        {i18n.language === 'ru'
                          ? 'Войти в аккаунт на компьютере, отсканировав QR с его экрана.'
                          : 'Sign in on a computer by scanning its QR code.'}
                      </p>
                    </div>
                  </div>
                  <div className="s-card-body">
                    <button
                      type="button"
                      onClick={() => setShowQrScanner(true)}
                      className="s-callout"
                    >
                      <span className="s-callout-icon">
                        <QrCode strokeWidth={1.8} />
                      </span>
                      <span className="s-callout-text">
                        <p className="s-callout-title">
                          {i18n.language === 'ru' ? 'Сканировать QR-код' : 'Scan QR code'}
                        </p>
                        <p className="s-callout-sub">
                          {i18n.language === 'ru'
                            ? 'Наведите камеру на код с экрана компьютера'
                            : 'Point your camera at the code on your computer screen'}
                        </p>
                      </span>
                      <span className="s-callout-chevron">
                        <ChevronRight strokeWidth={2} />
                      </span>
                    </button>
                  </div>
                </div>

                <div className="s-card">
                  <div className="s-card-head">
                    <span className="s-card-icon">
                      <Monitor strokeWidth={2} />
                    </span>
                    <div className="s-card-head-text">
                      <h3>
                        {i18n.language === 'ru' ? 'Активные сеансы' : 'Active sessions'}
                      </h3>
                      <p>
                        {i18n.language === 'ru'
                          ? 'Завершите сеанс на устройстве, которое вы не узнаёте.'
                          : 'Sign out anywhere you don’t recognize.'}
                      </p>
                    </div>
                  </div>
                  <div className="s-card-body">
                    <div className="s-sessions">
                      {sessionsLoading ? (
                        // Skeleton mirrors the real session shape so the
                        // pre-load layout matches the post-load layout —
                        // no jump, no spinner, anchors stay put.
                        Array.from({ length: 3 }).map((_, i) => (
                          <div key={i} className="s-session-skel">
                            <div className="skeleton" style={{ width: 44, height: 44, borderRadius: 11 }} />
                            <div style={{ display: 'flex', flexDirection: 'column', gap: 8, minWidth: 0 }}>
                              <div className="skeleton" style={{ height: 12, width: `${52 + (i * 7) % 18}%`, borderRadius: 5 }} />
                              <div className="skeleton" style={{ height: 9, width: `${36 + (i * 5) % 14}%`, borderRadius: 4 }} />
                            </div>
                          </div>
                        ))
                      ) : sessions.length === 0 ? (
                        <p style={{ fontSize: 13, color: 'var(--text-3)', margin: 0 }}>
                          {i18n.language === 'ru' ? 'Нет активных сеансов.' : 'No active sessions.'}
                        </p>
                      ) : (
                        sessions.map(s => {
                          const isMobile = /iOS|iPadOS|Android/i.test(s.os || '')
                          const lastActive = formatLastActive(s.last_active)
                          return (
                            <div
                              key={s.id}
                              className={`s-session${s.is_current ? ' current' : ''}`}
                            >
                              <div className="s-session-icon">
                                {isMobile
                                  ? <Smartphone strokeWidth={1.8} />
                                  : <Monitor strokeWidth={1.8} />}
                              </div>
                              <div className="s-session-meta">
                                <div className="s-session-name">
                                  <span style={{
                                    overflow: 'hidden',
                                    textOverflow: 'ellipsis',
                                    whiteSpace: 'nowrap',
                                    minWidth: 0,
                                  }}>
                                    {s.device_label || (i18n.language === 'ru' ? 'Неизвестное устройство' : 'Unknown device')}
                                  </span>
                                  {s.is_current && (
                                    <span className="s-session-now">
                                      {i18n.language === 'ru' ? 'это устройство' : 'this device'}
                                    </span>
                                  )}
                                </div>
                                <div className="s-session-sub">
                                  {s.location && <span>{s.location}</span>}
                                  {s.location && lastActive && <span className="sep">·</span>}
                                  {lastActive && <span>{lastActive}</span>}
                                  {s.ip_address && (lastActive || s.location) && <span className="sep">·</span>}
                                  {s.ip_address && <span style={{ opacity: 0.8 }}>{s.ip_address}</span>}
                                </div>
                              </div>
                              <button
                                type="button"
                                onClick={() => handleRevokeSession(s.id, s.is_current)}
                                disabled={sessionBusy === s.id}
                                className="s-session-revoke"
                                title={i18n.language === 'ru' ? 'Завершить сеанс' : 'End session'}
                                aria-label={i18n.language === 'ru' ? 'Завершить сеанс' : 'End session'}
                              >
                                <X strokeWidth={2.4} />
                              </button>
                            </div>
                          )
                        })
                      )}
                    </div>

                    {sessions.filter(s => !s.is_current).length > 0 && (
                      <div style={{ marginTop: 6 }}>
                        <button
                          type="button"
                          onClick={handleRevokeAllOthers}
                          disabled={sessionBusy === 'all'}
                          className="s-btn s-btn-danger"
                          style={{ height: 44 }}
                        >
                          {sessionBusy === 'all'
                            ? (i18n.language === 'ru' ? 'Завершаем…' : 'Ending…')
                            : (i18n.language === 'ru'
                                ? 'Завершить все остальные сеансы'
                                : 'End all other sessions')}
                        </button>
                      </div>
                    )}
                  </div>
                </div>

                {/* Storage card — desktop counterpart of the mobile health-grid
                    Storage tile. Hidden on ≤767px via .s-storage-card-desktop
                    so mobile users only see the tile, not both. Same handler,
                    same constants — single source of truth. */}
                <div className="s-card s-storage-card-desktop">
                  <div className="s-card-head">
                    <span className="s-card-icon">
                      <HardDrive strokeWidth={2} />
                    </span>
                    <div className="s-card-head-text">
                      <h3>
                        {i18n.language === 'ru' ? 'Хранилище' : 'Storage'}
                      </h3>
                      <p>
                        {i18n.language === 'ru'
                          ? 'Кэшированные ресурсы приложения, фото и голосовые. Очистка не затронет аутентификацию и черновики.'
                          : "Cached app assets, images, and voice messages. Clearing won't affect your sign-in or drafts."}
                      </p>
                    </div>
                  </div>
                  <div className="s-card-body">
                    <div className="s-storage-row">
                      <div className="s-storage-row-stats">
                        <span className="s-storage-row-num">
                          {formatBytes(storageEstimate?.usage ?? 0)}
                        </span>
                        <span className="s-storage-row-of">
                          / ~{formatBytes(ESTIMATED_CACHE_BUDGET_BYTES)}
                        </span>
                      </div>
                      <div className="s-storage-row-bar" aria-hidden="true">
                        <span style={{ width: `${Math.min(100, Math.max(0, ((storageEstimate?.usage ?? 0) / ESTIMATED_CACHE_BUDGET_BYTES) * 100))}%` }} />
                      </div>
                      <button
                        type="button"
                        className="s-btn s-btn-ghost"
                        onClick={handleClearCache}
                        disabled={clearingCache || typeof caches === 'undefined' || !cacheCount}
                        title={typeof caches === 'undefined'
                          ? (i18n.language === 'ru' ? 'API недоступен' : 'Cache API unavailable')
                          : !cacheCount
                            ? (i18n.language === 'ru' ? 'Нечего очищать' : 'Nothing to clear')
                            : ''}
                      >
                        {clearingCache
                          ? (i18n.language === 'ru' ? 'Очистка…' : 'Clearing…')
                          : (i18n.language === 'ru' ? 'Очистить кэш' : 'Clear cache')}
                      </button>
                    </div>
                    {storageMsg ? (
                      <div className={`s-storage-msg ${storageMsg.type}`} role="status">
                        {storageMsg.text}
                      </div>
                    ) : null}
                  </div>
                </div>
              </>
            )}

            {/* ── Language ────────────────────────────────────────── */}
            {stickyActiveTab === 'language' && (
              <div className="s-card">
                <div className="s-card-head">
                  <span className="s-card-icon">
                    <Globe2 strokeWidth={2} />
                  </span>
                  <div className="s-card-head-text">
                    <h3>{t('settings.language')}</h3>
                    <p>{t('settings.languageDesc')}</p>
                  </div>
                </div>
                <div className="s-card-body">
                  <div className="s-lang-list">
                    {[
                      { code: 'en', flag: '🇬🇧', name: 'English',  native: 'English'  },
                      { code: 'ru', flag: '🇷🇺', name: 'Русский',  native: 'Russian'  },
                    ].map(({ code, flag, name, native }) => {
                      const active = i18n.language === code
                      return (
                        <button
                          key={code}
                          type="button"
                          className={`s-lang-item${active ? ' on' : ''}`}
                          onClick={() => {
                            i18n.changeLanguage(code)
                            try { localStorage.setItem('lang', code) } catch { /* private mode */ }
                          }}
                        >
                          <span className="s-lang-flag">{flag}</span>
                          <span className="s-lang-name">
                            <b>{name}</b>
                            <span className="s-lang-native">
                              {i18n.language === 'ru' ? native : name} · 100%
                            </span>
                          </span>
                          <span className="s-lang-check">
                            <Check strokeWidth={3} />
                          </span>
                        </button>
                      )
                    })}
                  </div>
                </div>
              </div>
            )}

          </div>
        </main>
      </div>

      {showQrScanner && <QrScannerModal onClose={() => setShowQrScanner(false)} />}
    </div>
  )
}
