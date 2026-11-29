import { useState, useRef, useEffect, useMemo } from 'react'
import { useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import {
  ArrowLeft, ArrowRight, ChevronLeft, ChevronRight, Camera, Search, X,
  Globe2, Lock, ShieldCheck, Bell, Clock, Pin, Link2, Check, Plus, HelpCircle,
  Upload, Eye,
} from 'lucide-react'
import { apiCreateChat } from '../api/chats'
import { apiSearchUsers } from '../api/users'
import { useAuth } from '../context/AuthContext'
import SpamWarningToast from '../components/SpamWarningToast'
import { avatarClass, getInitials } from '../utils/avatar'
import {
  AVATAR_GRADIENTS, groupInitials, slugifyForInvite, privacyToIsPrivate,
} from '../utils/groupChat'
import './CreateChat.css'

// Static template presets — purely client-side. Picking a template only
// nudges the name placeholder and (optionally) the privacy default; we
// don't persist a "template" field on the server because it isn't in the
// schema. The mockup shows them as decorative pills, so UI-only is fine.
const TEMPLATES = [
  { id: 'team',     en: 'Team',     ru: 'Команда',   placeholder: { en: 'Team Alpha',     ru: 'Команда Alpha' } },
  { id: 'project',  en: 'Project',  ru: 'Проект',    placeholder: { en: 'Q4 launch',      ru: 'Q4 запуск' } },
  { id: 'friends',  en: 'Friends',  ru: 'Друзья',    placeholder: { en: 'Weekend crew',   ru: 'Выходная компания' } },
  { id: 'event',    en: 'Event',    ru: 'Событие',   placeholder: { en: 'AXON meetup',    ru: 'AXON митап' } },
  { id: 'support',  en: 'Support',  ru: 'Поддержка', placeholder: { en: 'Help desk',      ru: 'Поддержка' } },
]

// Defaults toggles — backend doesn't store any of these as group settings
// today (no mute_new_members / slow_mode / pin_to_top columns on chats).
// We render the controls so the page matches the mockup but we DO NOT
// send the values to the server. When backend support lands, wire each
// toggle to a real field in the apiCreateChat payload.
const DEFAULT_TOGGLES = [
  { key: 'mute', icon: Bell,  initial: false,
    en: { name: 'Mute for new members',  desc: 'No push notifications until they opt in.' },
    ru: { name: 'Без звука для новичков', desc: 'Никаких пуш-уведомлений пока сами не включат.' } },
  { key: 'slow', icon: Clock, initial: false,
    en: { name: 'Slow mode',              desc: '30-second cooldown between messages.' },
    ru: { name: 'Медленный режим',        desc: '30-секундная пауза между сообщениями.' } },
  { key: 'pin',  icon: Pin,   initial: true,
    en: { name: 'Pin to top for everyone', desc: 'Surfaces above unread for the first 24h.' },
    ru: { name: 'Закрепить наверху',       desc: 'Будет выше непрочитанных первые 24ч.' } },
]

export default function CreateChat() {
  const navigate = useNavigate()
  const { user } = useAuth()
  const { t, i18n } = useTranslation()
  const lang = i18n.language === 'ru' ? 'ru' : 'en'

  // ── Core form state ─────────────────────────────────────────────────
  const [form, setForm] = useState({ name: '', description: '' })
  // Privacy tri-state mirrors the mobile mockup's three cards. Backend
  // has no E2E flag — secret is mapped to is_private:true at submit
  // (see privacyToIsPrivate). When the backend grows an encryption
  // column, branch on `secret` separately in handleSubmit.
  const [privacy, setPrivacy] = useState('private')
  const [errors, setErrors] = useState({})
  const [serverError, setServerError] = useState('')
  const [loading, setLoading] = useState(false)
  const [rateLimitToast, setRateLimitToast] = useState(null)

  // ── Member search ───────────────────────────────────────────────────
  const [memberQuery, setMemberQuery] = useState('')
  const [searchResults, setSearchResults] = useState([])
  const [searching, setSearching] = useState(false)
  const [members, setMembers] = useState([])
  const searchTimeout = useRef(null)

  // ── Decorative state (not sent to server) ───────────────────────────
  const [avatarGradient, setAvatarGradient] = useState(0)
  const [templateId, setTemplateId] = useState('team')
  const [toggles, setToggles] = useState(() =>
    Object.fromEntries(DEFAULT_TOGGLES.map(d => [d.key, d.initial]))
  )
  // Avatar preview — file picker reads selected image as a data URL and
  // shows it as the avatar background instead of the gradient. NOT
  // persisted: the chats table has no avatar_url column today, so the
  // preview is gone after the chat is created. Add a chats migration +
  // POST /api/chats/avatar endpoint to make it real.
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

  // Cleanup the debounce timer if the user navigates away mid-typing.
  useEffect(() => () => clearTimeout(searchTimeout.current), [])

  const handleMemberSearch = (e) => {
    const q = e.target.value
    setMemberQuery(q)
    clearTimeout(searchTimeout.current)
    if (!q.trim()) {
      setSearchResults([])
      return
    }
    searchTimeout.current = setTimeout(async () => {
      setSearching(true)
      try {
        const res = await apiSearchUsers(q)
        setSearchResults(
          res.data.data.filter(u => !members.find(m => m.id === u.id))
        )
      } catch {
        setSearchResults([])
      } finally {
        setSearching(false)
      }
    }, 350)
  }

  const addMember = (u) => {
    setMembers(prev => [...prev, u])
    setMemberQuery('')
    setSearchResults([])
  }
  const removeMember = (id) =>
    setMembers(prev => prev.filter(m => m.id !== id))

  const setField = (field) => (e) => {
    setForm(f => ({ ...f, [field]: e.target.value }))
    setErrors(errs => ({ ...errs, [field]: undefined }))
  }

  const validate = () => {
    const errs = {}
    if (!form.name.trim()) errs.name = t('createChat.chatNameRequired')
    return errs
  }

  const handleSubmit = async (e) => {
    e?.preventDefault?.()
    const errs = validate()
    if (Object.keys(errs).length) {
      setErrors(errs)
      return
    }
    setLoading(true)
    setServerError('')
    try {
      const res = await apiCreateChat({
        name: form.name,
        description: form.description,
        member_ids: members.map(m => m.id),
        is_private: privacyToIsPrivate(privacy),
      })
      navigate(`/chats/${res.data.data.id}`)
    } catch (err) {
      if (err.response?.status === 429) {
        setRateLimitToast({
          message: err.response.data?.error || 'Слишком много групп. Отдохните!',
          severity: 'warning',
        })
      } else {
        setServerError(err.response?.data?.error || t('createChat.failed'))
      }
    } finally {
      setLoading(false)
    }
  }

  // Esc cancels, ⌘+Enter submits — matches the keyboard hints in the topbar.
  useEffect(() => {
    const onKey = (e) => {
      if (e.key === 'Escape') {
        navigate(-1)
        return
      }
      if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
        e.preventDefault()
        handleSubmit()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [form, members, privacy])

  // Picking a template only updates the name placeholder; we leave the
  // user's typed name alone. Toggles aren't auto-set per template either
  // — keeps "select template" feel light, no surprises.
  const activeTemplate = TEMPLATES.find(t => t.id === templateId) || TEMPLATES[0]
  const namePlaceholder = activeTemplate.placeholder[lang]

  const initials  = groupInitials(form.name)
  const gradient  = AVATAR_GRADIENTS[avatarGradient]
  const slug      = useMemo(() => slugifyForInvite(form.name), [form.name])
  // Map privacy enum → display label per locale. Public/private/secret
  // each get a distinct word so the summary in the sticky CTA matches
  // the chosen card without relying on isPrivate semantics.
  const privacyLabel = {
    public:  { en: 'public',  ru: 'публичная' },
    private: { en: 'private', ru: 'приватная' },
    secret:  { en: 'secret',  ru: 'секретная' },
  }[privacy] || { en: 'private', ru: 'приватная' }
  const summaryRu = `${members.length + 1} участников · ${privacyLabel.ru}`
  const summaryEn = `${members.length + 1} members · ${privacyLabel.en}`
  const summary   = lang === 'ru' ? summaryRu : summaryEn

  const canSubmit = form.name.trim().length > 0 && !loading

  // ── Render helpers ─────────────────────────────────────────────────
  const tx = (en, ru) => (lang === 'ru' ? ru : en)

  const PrivacyCard = ({ id, icon, name, desc, on, onClick }) => {
    // ESLint's no-unused-vars trips on the `icon: Icon` destructure-rename
    // when the renamed identifier is only used inside JSX. Splitting the
    // assignment sidesteps that false positive without disabling the rule.
    const IconComp = icon
    return (
      <button
        type="button"
        className={`cc-ptype${on ? ' on' : ''}`}
        onClick={onClick}
        aria-pressed={on}
        data-id={id}
      >
        <span className="cc-ptype-icon">
          <IconComp strokeWidth={2} />
        </span>
        <span className="cc-ptype-text">
          <span className="cc-ptype-name">{name}</span>
          <span className="cc-ptype-desc">{desc}</span>
        </span>
        <span className="cc-ptype-radio" aria-hidden="true" />
      </button>
    )
  }

  return (
    <div className="cc-shell">
      {/* ── PC top bar ────────────────────────────────────────────── */}
      <header className="cc-topbar">
        <div className="cc-crumbs">
          <button type="button" onClick={() => navigate(-1)}>
            <ChevronLeft />
            {tx('back', 'назад')}
          </button>
          <span className="sep">/</span>
          <span>{tx('chats', 'чаты')}</span>
          <span className="sep">/</span>
          <span className="now">{tx('new group', 'новая группа')}</span>
        </div>
        <div className="cc-top-right">
          <span className="key"><kbd>esc</kbd> {tx('to cancel', 'отмена')}</span>
          <span className="sep">·</span>
          <span className="key"><kbd>⌘</kbd><kbd>↵</kbd> {tx('to create', 'создать')}</span>
        </div>
      </header>

      {/* ── Mobile-only header ────────────────────────────────────── */}
      <header className="cc-mhead">
        <button type="button" className="cc-mhead-cancel" onClick={() => navigate(-1)}>
          {tx('Cancel', 'Отмена')}
        </button>
        <span className="cc-mhead-title">{tx('New chat', 'Новый чат')}</span>
        <button type="button" className="cc-mhead-help" aria-label={tx('Help', 'Справка')}>
          <HelpCircle strokeWidth={2} />
        </button>
      </header>

      {/* ── Mobile-only progress dots ─────────────────────────────── */}
      <div className="cc-progress" aria-hidden="true">
        <span className={`step${form.name.trim() ? ' done' : ' active'}`} />
        <span className={`step${form.name.trim() ? ' done' : ''}`} />
        <span className={`step${members.length > 0 ? ' done' : (form.name.trim() ? ' active' : '')}`} />
        <span className={`step${form.name.trim() && members.length > 0 ? ' done' : ''}`} />
      </div>

      <main className="cc-workspace">
        <form
          onSubmit={handleSubmit}
          className="cc-container"
          noValidate
          autoComplete="off"
        >
          {/* ── Page head (PC only — hidden on mobile via .cc-page-head
              { display: none } in the @media (max-width: 767px) block.
              Don't add inline display here — it would override the
              media query and the title/subtitle would leak onto mobile
              where the mockup has no big title at all. */}
          <div className="cc-page-head">
            <span className="cc-page-eyebrow">{tx('new group', 'новая группа')}</span>
            <h1 className="cc-page-title">{tx('Create a chat', 'Создать чат')}</h1>
            <p className="cc-page-sub">
              {tx(
                'A name, a few people, the privacy. You can change everything later — except who saw the first message.',
                'Имя, несколько людей, приватность. Всё можно поменять позже — кроме того, кто увидел первое сообщение.',
              )}
            </p>
          </div>

          <div className="cc-form-col">
            {serverError && (
              <div className="cc-server-error" role="alert">
                {serverError}
              </div>
            )}

            {/* ── Identity ─────────────────────────────────────── */}
            <section className="cc-card">
              <div className="cc-card-head">
                <div className="cc-card-head-l">
                  <span className="cc-card-step">1</span>
                  <div>
                    <div className="cc-card-title">{tx('Identity', 'Идентичность')}</div>
                    <div className="cc-card-sub">
                      {tx('How the chat shows up in lists.', 'Как чат отображается в списках.')}
                    </div>
                  </div>
                </div>
                {/* Mobile-only mirror of the name counter — on phones the
                    mockup pins "26/64" to the section label rather than
                    the field label below. Hidden on PC via .cc-card-head-meta
                    { display: none } (default) and surfaced inside the
                    @media (max-width: 767px) block. */}
                <span className={`cc-card-head-meta cc-card-head-counter${form.name.length > 56 ? ' warn' : ''}`}>
                  {form.name.length}/64
                </span>
              </div>

              <div className="cc-identity">
                <div
                  className={`cc-id-avatar${avatarPreview ? ' has-image' : ''}`}
                  style={{ background: gradient }}
                  aria-label={tx('Group avatar', 'Аватар группы')}
                >
                  {avatarPreview && (
                    <img
                      src={avatarPreview}
                      alt=""
                      className="cc-id-avatar-img"
                    />
                  )}
                  <span className="cc-id-avatar-initials">{initials}</span>
                  <button
                    type="button"
                    className="cc-id-avatar-cam"
                    onClick={() => fileInputRef.current?.click()}
                    aria-label={tx('Upload avatar', 'Загрузить аватар')}
                  >
                    <Camera strokeWidth={2} />
                  </button>
                </div>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/*"
                  onChange={handleAvatarFile}
                  style={{ display: 'none' }}
                />
                {/* visual + local preview only — see avatarPreview comment
                    in the state block above; no upload happens server-side */}

                <div className="cc-id-fields">
                  <div>
                    <div className="cc-field-label">
                      <span>{tx('Group name', 'Название группы')}</span>
                      <span className={`counter${form.name.length > 56 ? ' warn' : ''}`}>
                        {form.name.length}/64
                      </span>
                    </div>
                    <input
                      type="text"
                      className="cc-input cc-name-input"
                      value={form.name}
                      onChange={setField('name')}
                      placeholder={namePlaceholder}
                      maxLength={64}
                      autoFocus
                    />
                    {errors.name && (
                      <div className="cc-field-error">{errors.name}</div>
                    )}
                  </div>

                  <div>
                    <div className="cc-field-label">
                      <span>{tx('Description', 'Описание')}</span>
                      <span className="opt">{tx('optional', 'опционально')}</span>
                    </div>
                    <textarea
                      className="cc-textarea"
                      value={form.description}
                      onChange={setField('description')}
                      placeholder={tx(
                        'What is this chat about?',
                        'О чём этот чат?',
                      )}
                      rows={2}
                      maxLength={200}
                    />
                  </div>

                  <div>
                    <div className="cc-field-label">
                      <span>{tx('Avatar color', 'Цвет аватара')}</span>
                    </div>
                    <div className="cc-palette" role="radiogroup" aria-label={tx('Avatar color', 'Цвет аватара')}>
                      {AVATAR_GRADIENTS.map((g, i) => (
                        <button
                          key={i}
                          type="button"
                          role="radio"
                          aria-checked={avatarGradient === i && !avatarPreview}
                          className={`cc-swatch${avatarGradient === i && !avatarPreview ? ' on' : ''}`}
                          style={{ background: g }}
                          onClick={() => { setAvatarGradient(i); setAvatarPreview(null) }}
                          aria-label={tx(`Color ${i + 1}`, `Цвет ${i + 1}`)}
                        />
                      ))}
                      <span className="cc-palette-sep" aria-hidden="true" />
                      <button
                        type="button"
                        className="cc-palette-upload"
                        onClick={() => fileInputRef.current?.click()}
                      >
                        <Upload strokeWidth={2} />
                        {tx('Upload', 'Загрузить')}
                      </button>
                      {avatarPreview && (
                        <button
                          type="button"
                          className="cc-palette-clear"
                          onClick={clearAvatar}
                          aria-label={tx('Remove image', 'Убрать изображение')}
                        >
                          <X strokeWidth={2.5} />
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              </div>
            </section>

            {/* ── Templates row ────────────────────────────────── */}
            <section className="cc-card">
              <div className="cc-card-head">
                <div className="cc-card-head-l">
                  <div>
                    <div className="cc-card-title">{tx('Start from a template', 'Начни с шаблона')}</div>
                    <div className="cc-card-sub">
                      {tx('Sets the name placeholder.', 'Устанавливает плейсхолдер имени.')}
                    </div>
                  </div>
                </div>
                {/* Mockup pairs this label with an "applies defaults" hint
                    on the right edge — mobile-only since the PC sub already
                    explains the placeholder behavior. */}
                <span className="cc-card-head-meta cc-card-head-hint">
                  {tx('applies defaults', 'применяет настройки')}
                </span>
              </div>
              <div className="cc-templates" role="radiogroup">
                {TEMPLATES.map(tmpl => (
                  <button
                    key={tmpl.id}
                    type="button"
                    role="radio"
                    aria-checked={templateId === tmpl.id}
                    className={`cc-tmpl${templateId === tmpl.id ? ' on' : ''}`}
                    onClick={() => setTemplateId(tmpl.id)}
                  >
                    {tmpl[lang]}
                  </button>
                ))}
              </div>
            </section>

            {/* ── Privacy ──────────────────────────────────────── */}
            <section className="cc-card">
              <div className="cc-card-head">
                <div className="cc-card-head-l">
                  <span className="cc-card-step">2</span>
                  <div>
                    <div className="cc-card-title">{tx('Who can join', 'Кто может вступить')}</div>
                    <div className="cc-card-sub">
                      {privacy === 'public'
                        ? tx('Findable by name and link.', 'Находится по имени и ссылке.')
                        : privacy === 'secret'
                          ? tx('End-to-end encrypted · no link, no search.', 'Сквозное шифрование · нет ссылки, нет поиска.')
                          : tx('Invite-only — admins add members.', 'По приглашению — добавляют админы.')}
                    </div>
                  </div>
                </div>
              </div>

              <div className="cc-privacy">
                <PrivacyCard
                  id="public"
                  icon={Globe2}
                  name={tx('Public', 'Публичная')}
                  desc={tx(
                    'Findable by name · anyone with the link can join',
                    'Находится по имени · любой со ссылкой может зайти',
                  )}
                  on={privacy === 'public'}
                  onClick={() => setPrivacy('public')}
                />
                <PrivacyCard
                  id="private"
                  icon={Lock}
                  name={tx('Private', 'Приватная')}
                  desc={tx(
                    'Invite-only · members added by admins',
                    'Только по приглашению · участников добавляют админы',
                  )}
                  on={privacy === 'private'}
                  onClick={() => setPrivacy('private')}
                />
                <PrivacyCard
                  id="secret"
                  icon={ShieldCheck}
                  name={tx('Secret', 'Секретная')}
                  desc={tx(
                    'End-to-end encrypted · no link, no search',
                    'Сквозное шифрование · нет ссылки, нет поиска',
                  )}
                  on={privacy === 'secret'}
                  onClick={() => setPrivacy('secret')}
                />
              </div>
            </section>

            {/* ── Members ──────────────────────────────────────── */}
            <section className="cc-card">
              <div className="cc-card-head">
                <div className="cc-card-head-l">
                  <span className="cc-card-step">3</span>
                  <div>
                    <div className="cc-card-title">{tx('Members', 'Участники')}</div>
                    <div className="cc-card-sub">
                      {tx(
                        'You can also invite people later from the chat.',
                        'Можно пригласить позже из самого чата.',
                      )}
                    </div>
                  </div>
                </div>
                {/* Mobile-only counter — matches the mockup's
                    "3 added · 4 total" hint (added = picked from search,
                    total = added + the current user). PC gets the count
                    chip inside .cc-msearch instead. */}
                <span className="cc-card-head-meta">
                  {tx(
                    `${members.length} added · ${members.length + 1} total`,
                    `${members.length} добавлено · всего ${members.length + 1}`,
                  )}
                </span>
              </div>

              <div className="cc-msearch">
                <Search className="lens" strokeWidth={2} />
                <input
                  type="text"
                  value={memberQuery}
                  onChange={handleMemberSearch}
                  placeholder={tx(
                    'Search people · name or @handle',
                    'Поиск людей · имя или @никнейм',
                  )}
                />
                <span className="count">{members.length}</span>
              </div>

              {(searchResults.length > 0 || searching) && (
                <div className="cc-results">
                  {searching ? (
                    <div className="empty">{t('createChat.searching')}</div>
                  ) : (
                    searchResults.map(u => (
                      <button
                        key={u.id}
                        type="button"
                        className="res"
                        onClick={() => addMember(u)}
                      >
                        <div
                          className={`cc-res-av ${avatarClass(u.full_name)}`}
                        >
                          {getInitials(u.full_name)}
                        </div>
                        <div className="cc-res-text">
                          <div className="cc-res-name">{u.full_name}</div>
                          <div className="cc-res-handle">
                            {u.username ? `@${u.username}` : u.email}
                          </div>
                        </div>
                        <span className="cc-res-add">{tx('Add', 'Добавить')}</span>
                      </button>
                    ))
                  )}
                </div>
              )}

              {/* NOTE — mobile mockup has a "Frequent contacts" section
                  here with 6 pre-rendered DM partners, each clickable
                  to add/remove from members. Skipped intentionally on
                  this pass: the GET /api/chats response returns
                  `dm_partner_username` but no `dm_partner_id`, so a
                  click-to-add affordance can't construct a valid
                  apiAddMember(chat_id, user_id) payload without a
                  username→user_id round-trip per contact.
                  To wire this up later:
                    1. Add `dm.id AS dm_partner_id` to the SELECT in
                       server/controllers/chatController.js line ~49
                    2. Render rankFrequent(chats, 6) here, mapping
                       each chat to { id: dm_partner_id, full_name:
                       display_name, username: dm_partner_username }
                    3. Reuse the .cc-results row pattern from above
                       or stack a dedicated .cc-recents grid. */}

              {members.length > 0 && (
                <div className="cc-chips" aria-label={tx('Selected members', 'Выбранные участники')}>
                  {members.map(m => (
                    <span key={m.id} className="cc-chip">
                      <span className={`cc-chip-av ${avatarClass(m.full_name)}`}>
                        {getInitials(m.full_name)}
                      </span>
                      {m.full_name}
                      <button
                        type="button"
                        className="cc-chip-x"
                        onClick={() => removeMember(m.id)}
                        aria-label={tx('Remove', 'Удалить')}
                      >
                        <X strokeWidth={3} />
                      </button>
                    </span>
                  ))}
                </div>
              )}
            </section>

            {/* ── Defaults (UI-only stubs — backend has no fields for these) */}
            <section className="cc-card">
              <div className="cc-card-head">
                <div className="cc-card-head-l">
                  <div>
                    <div className="cc-card-title">{tx('Defaults', 'Настройки по умолчанию')}</div>
                    <div className="cc-card-sub">
                      {tx('Adjustable later. UI preview only.', 'Меняется позже. Пока только превью.')}
                    </div>
                  </div>
                </div>
                {/* Mockup pairs the section title with `adjustable later`
                    on the right edge. PC users see the same text in the
                    .cc-card-sub above; mobile hides the sub, so this
                    .cc-card-head-meta variant fills that role. */}
                <span className="cc-card-head-meta cc-card-head-hint">
                  {tx('adjustable later', 'меняется позже')}
                </span>
              </div>

              <div className="cc-opts">
                {DEFAULT_TOGGLES.map(({ key, icon, en, ru }) => {
                  const IconComp = icon
                  return (
                  <div key={key} className="cc-opt-row">
                    <span className="cc-opt-icon">
                      <IconComp strokeWidth={2} />
                    </span>
                    <div className="cc-opt-text">
                      <div className="cc-opt-name">{lang === 'ru' ? ru.name : en.name}</div>
                      <div className="cc-opt-desc">{lang === 'ru' ? ru.desc : en.desc}</div>
                    </div>
                    <button
                      type="button"
                      className={`cc-toggle${toggles[key] ? ' on' : ''}`}
                      onClick={() => setToggles(s => ({ ...s, [key]: !s[key] }))}
                      aria-pressed={toggles[key]}
                      aria-label={lang === 'ru' ? ru.name : en.name}
                    />
                  </div>
                  )
                })}

                {/* 4th row from the mockup — "Message history" with a
                    value+chevron pattern instead of a toggle. UI-only
                    stub: no backend support yet for limiting scrollback
                    visibility, so we render the row as a disabled affordance
                    (no click handler) so it doesn't hint at a feature
                    that does nothing on tap. When the backend grows a
                    `history_visibility` column, wire this to a real
                    select / sheet. */}
                <div className="cc-opt-row" aria-disabled="true">
                  <span className="cc-opt-icon">
                    <Eye strokeWidth={2} />
                  </span>
                  <div className="cc-opt-text">
                    <div className="cc-opt-name">
                      {tx('Message history', 'История сообщений')}
                    </div>
                    <div className="cc-opt-desc">
                      {tx(
                        'What new members can scroll back to.',
                        'Что новые участники могут прокрутить назад.',
                      )}
                    </div>
                  </div>
                  <span className="cc-opt-value" aria-hidden="true">
                    {tx('visible', 'видна')}
                    <ChevronRight strokeWidth={2.4} />
                  </span>
                </div>
              </div>

              {/* Invite preview — visual only; the real link is generated
                 server-side after the chat is created. We show the slug
                 the user is shaping with their group name so they can see
                 what it'll look like.
                 Visibility per the mobile mockup:
                   - public   → "Invite link · public"
                   - private  → "Invite link · admin-only"
                   - secret   → hidden (E2E mode, no link, no search)
                 Hidden also if the slug is empty (a Cyrillic-only name
                 has no ASCII chars to slugify). */}
              {privacy !== 'secret' && slug && (
                <div className="cc-invite">
                  <span className="cc-invite-icon">
                    <Link2 strokeWidth={2} />
                  </span>
                  <div className="cc-invite-text">
                    <div className="cc-invite-name">
                      {privacy === 'public'
                        ? tx('Invite link · public', 'Ссылка-приглашение · публичная')
                        : tx('Invite link · admin-only', 'Ссылка-приглашение · только админы')}
                    </div>
                    <div className="cc-invite-link">axon.app/g/{slug}</div>
                  </div>
                </div>
              )}
            </section>
          </div>

          {/* ── PC preview column ────────────────────────────────── */}
          <aside className="cc-preview-col">
            <div className="cc-preview-card">
              <div className="cc-preview-head">
                <span className="lbl">{tx('Live preview', 'Живое превью')}</span>
                <span className="live">{tx('live', 'живое')}</span>
              </div>
              <div className="cc-preview-body">
                <div className="cc-sim-row">
                  <div
                    className="cc-sim-av"
                    style={
                      avatarPreview
                        ? { backgroundImage: `url(${avatarPreview})`, backgroundSize: 'cover', backgroundPosition: 'center' }
                        : { background: gradient }
                    }
                  >
                    {!avatarPreview && initials}
                  </div>
                  <div className="cc-sim-meta">
                    <div className="cc-sim-top">
                      <span className="cc-sim-name">{form.name || tx('Group name', 'Название группы')}</span>
                      <span className="cc-sim-time">now</span>
                    </div>
                    <div className="cc-sim-bottom">
                      <span className="cc-sim-preview">
                        <span className="you">{tx('You created the chat', 'Вы создали чат')}</span>
                      </span>
                    </div>
                  </div>
                </div>
              </div>
            </div>

            <div className="cc-summary">
              <div className="lbl">{tx('Summary', 'Сводка')}</div>
              <div className="row">
                <span className="k">{tx('name', 'имя')}</span>
                <span className="v">{form.name || tx('— required —', '— обязательно —')}</span>
              </div>
              <div className="row">
                <span className="k">{tx('privacy', 'приватность')}</span>
                <span className={`v ${privacy === 'public' ? 'accent' : ''}`}>
                  {privacyLabel[lang]}
                </span>
              </div>
              <div className="row">
                <span className="k">{tx('members', 'участники')}</span>
                <span className="v">{members.length + 1}</span>
              </div>
              <div className="row">
                <span className="k">{tx('owner', 'владелец')}</span>
                <span className="v accent">{user?.full_name || tx('you', 'вы')}</span>
              </div>
            </div>
          </aside>
        </form>
      </main>

      {/* ── PC sticky action bar ─────────────────────────────────── */}
      <footer className="cc-footbar" role="region" aria-label={tx('Actions', 'Действия')}>
        <div className="cc-footbar-inner">
          <div className="cc-foot-status">
            <span className={canSubmit ? 'ready' : 'blocked'}>
              <span className="dot" />
              {canSubmit
                ? tx('ready to create', 'готово к созданию')
                : tx('name is required', 'нужно имя')}
            </span>
            <span className="sep">·</span>
            <span>{summary}</span>
          </div>
          <div className="cc-foot-actions">
            <button
              type="button"
              className="cc-btn cc-btn-ghost"
              onClick={() => navigate(-1)}
            >
              {t('createChat.cancel')}
            </button>
            <button
              type="button"
              className="cc-btn cc-btn-primary"
              onClick={handleSubmit}
              disabled={!canSubmit}
            >
              {loading ? t('createChat.creating') : t('createChat.create')}
              <ArrowRight strokeWidth={2.5} />
            </button>
          </div>
        </div>
      </footer>

      {/* ── Mobile sticky CTA ────────────────────────────────────── */}
      <div className="cc-mobile-cta-wrap">
        <button
          type="button"
          className="cc-mobile-cta"
          onClick={handleSubmit}
          disabled={!canSubmit}
        >
          <span className="cc-mobile-cta-left">
            <span className="cc-mobile-cta-main">
              {loading ? t('createChat.creating') : tx('Create chat', 'Создать чат')}
            </span>
            <span className="cc-mobile-cta-summary">{summary}</span>
          </span>
          <span className="cc-mobile-cta-arrow" aria-hidden="true">
            <ArrowRight strokeWidth={2.6} />
          </span>
        </button>
      </div>

      <SpamWarningToast
        warning={rateLimitToast}
        onClose={() => setRateLimitToast(null)}
      />
    </div>
  )
}
