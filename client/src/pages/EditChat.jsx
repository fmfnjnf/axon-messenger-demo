import { useState, useEffect, useRef } from 'react'
import { useNavigate, useParams, Navigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import FormInput from '../components/FormInput'
import { apiGetChat, apiUpdateChat } from '../api/chats'
import { uploadPhoto } from '../api/files'
import { BASE_URL } from '../api/axios'
import { useAuth } from '../context/AuthContext'

// Converts a DB-stored path (e.g. "/uploads/photo_123.jpg") into an absolute
// URL so <img src> resolves against the backend, not the Vite dev server.
// Legacy /uploads/photo_* paths are rewritten to /api/files/public/ so they
// go through the API server (which Nginx proxies) instead of the frontend
// static dir (which doesn't hold uploaded files).
const normalizeImageUrl = (url) => {
  if (!url) return null
  if (url.startsWith('http') || url.startsWith('blob:')) return url
  let rewritten = url
  if (/^\/uploads\/photo_/.test(rewritten)) {
    const filename = rewritten.split('/').pop()
    rewritten = `/api/files/public/${filename}`
  }
  return `${BASE_URL}${rewritten.startsWith('/') ? rewritten : `/${rewritten}`}`
}

export default function EditChat() {
  const { id } = useParams()
  const navigate = useNavigate()
  const { t } = useTranslation()
  const { user } = useAuth()

  const [form, setForm] = useState({ name: '', description: '', photo_url: '' })
  const [isPrivate, setIsPrivate] = useState(false)
  const [isOwner, setIsOwner] = useState(false)
  const [errors, setErrors] = useState({})
  const [serverError, setServerError] = useState('')
  const [loading, setLoading] = useState(false)
  const [fetching, setFetching] = useState(true)
  const [isDm, setIsDm] = useState(false)
  const [photoPreview, setPhotoPreview] = useState(null)
  const [pendingFile, setPendingFile] = useState(null)
  const fileInputRef = useRef(null)

  useEffect(() => {
    apiGetChat(id)
      .then(res => {
        const c = res.data.data
        if (c.is_dm) { setIsDm(true); return }
        setForm({ name: c.name || '', description: c.description || '', photo_url: c.photo_url || '' })
        setIsPrivate(!!c.is_private)
        setIsOwner(user && String(c.created_by) === String(user.id))
        if (c.photo_url) setPhotoPreview(normalizeImageUrl(c.photo_url))
      })
      .catch(() => setServerError(t('editChat.loadFailed')))
      .finally(() => setFetching(false))
  }, [id, user])

  if (isDm) return <Navigate to={`/chats/${id}`} replace />

  const handleFileChange = (e) => {
    const file = e.target.files[0]
    if (!file) return
    // Store the File object; use a blob URL only for the local preview.
    // The actual upload happens in handleSubmit so we only write to the DB
    // once the user confirms the save.
    setPendingFile(file)
    setPhotoPreview(URL.createObjectURL(file))
  }

  const validate = () => {
    const errs = {}
    if (!form.name.trim()) errs.name = t('editChat.chatNameRequired')
    return errs
  }

  const handleSubmit = async (e) => {
    e.preventDefault()
    const errs = validate()
    if (Object.keys(errs).length) { setErrors(errs); return }
    setLoading(true); setServerError('')
    try {
      let photoUrl = form.photo_url || null

      if (pendingFile) {
        // Upload the selected file and get the server-side path.
        // normalizeImageUrl is not needed here — we store the raw relative
        // path in the DB and normalize at read time.
        photoUrl = await uploadPhoto(pendingFile)
      }

      await apiUpdateChat(id, { name: form.name, description: form.description, photo_url: photoUrl, ...(isOwner ? { is_private: isPrivate } : {}) })
      navigate(`/chats/${id}`)
    } catch (err) {
      setServerError(err.response?.data?.error || t('editChat.updateFailed'))
    } finally {
      setLoading(false)
    }
  }

  const set = (field) => (e) => {
    setForm(f => ({ ...f, [field]: e.target.value }))
    setErrors(errs => ({ ...errs, [field]: undefined }))
  }

  if (fetching) {
    return (
      <main className="flex-1 flex items-center justify-center" style={{ background: 'var(--bg)' }}>
        <span style={{ color: 'var(--text-3)', fontSize: 13 }}>{t('sidebar.loading')}</span>
      </main>
    )
  }

  return (
    <main
      className="flex-1 flex items-center justify-center px-4 py-12"
      style={{ background: 'var(--bg)' }}
    >
      <div className="w-full max-w-md">
        {/* Back */}
        <button
          onClick={() => navigate(`/chats/${id}`)}
          className="flex items-center gap-2 mb-6 transition-colors"
          style={{ color: 'var(--text-3)', fontSize: 13 }}
          onMouseEnter={e => e.currentTarget.style.color = 'var(--text-2)'}
          onMouseLeave={e => e.currentTarget.style.color = 'var(--text-3)'}
        >
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
            <path strokeLinecap="round" strokeLinejoin="round" d="M15 19l-7-7 7-7"/>
          </svg>
          {t('editChat.backToChat')}
        </button>

        <div
          className="rounded-2xl p-8"
          style={{ background: 'var(--surface-1)', border: '1px solid var(--border-md)' }}
        >
          <h1
            className="mb-6"
            style={{ fontFamily: 'var(--font-display)', fontWeight: 700, fontSize: 18, color: 'var(--text-1)', letterSpacing: '-0.01em' }}
          >
            {t('editChat.title')}
          </h1>

          {serverError && (
            <div
              className="mb-5 px-3.5 py-2.5 rounded-xl text-sm flex items-center gap-2"
              style={{ background: 'rgba(248,113,113,0.08)', border: '1px solid rgba(248,113,113,0.2)', color: 'var(--danger)' }}
            >
              {serverError}
            </div>
          )}

          <form onSubmit={handleSubmit} className="flex flex-col gap-5" noValidate>
            {/* Photo */}
            <div className="flex flex-col gap-2">
              <label className="text-xs font-semibold uppercase tracking-widest" style={{ color: 'var(--text-3)', letterSpacing: '0.1em' }}>
                {t('editChat.photo')}
              </label>
              <div className="flex items-center gap-4">
                <div
                  className="w-16 h-16 rounded-xl flex items-center justify-center overflow-hidden shrink-0"
                  style={{ background: 'var(--surface-3)', border: '1px solid var(--border-md)' }}
                >
                  {photoPreview
                    ? <img src={photoPreview} alt="Preview" loading="lazy" decoding="async" className="w-full h-full object-cover" />
                    : <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="var(--text-3)" strokeWidth="1.5"><path strokeLinecap="round" strokeLinejoin="round" d="M4 16l4.586-4.586a2 2 0 012.828 0L16 16m-2-2l1.586-1.586a2 2 0 012.828 0L20 14m-6-6h.01M6 20h12a2 2 0 002-2V6a2 2 0 00-2-2H6a2 2 0 00-2 2v12a2 2 0 002 2z"/></svg>
                  }
                </div>
                <div className="flex flex-col gap-1">
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="text-sm font-medium transition-colors"
                    style={{ color: 'var(--accent-hi)' }}
                  >
                    {photoPreview ? t('editChat.changePhoto') : t('editChat.uploadPhoto')}
                  </button>
                  {photoPreview && (
                    <button
                      type="button"
                      onClick={() => { setPhotoPreview(null); setPendingFile(null); setForm(f => ({ ...f, photo_url: '' })) }}
                      className="text-xs transition-colors text-left"
                      style={{ color: 'var(--text-3)' }}
                    >
                      {t('editChat.removePhoto')}
                    </button>
                  )}
                  <input ref={fileInputRef} type="file" accept="image/*" onChange={handleFileChange} className="hidden" />
                </div>
              </div>
            </div>

            <FormInput
              label={t('editChat.chatName')}
              id="name"
              value={form.name}
              onChange={set('name')}
              placeholder={t('editChat.chatNamePlaceholder')}
              error={errors.name}
            />

            <div className="flex flex-col gap-1.5">
              <label className="text-xs font-semibold uppercase tracking-widest" style={{ color: 'var(--text-3)', letterSpacing: '0.1em' }}>
                {t('editChat.description')}
              </label>
              <textarea
                value={form.description}
                onChange={set('description')}
                placeholder={t('editChat.descriptionPlaceholder')}
                rows={3}
                className="w-full rounded-xl text-sm outline-none resize-none transition-all duration-150"
                style={{
                  background: 'var(--surface-2)',
                  border: '1px solid var(--border-md)',
                  color: 'var(--text-1)',
                  padding: '10px 14px',
                  fontFamily: 'var(--font-ui)',
                }}
                onFocus={e => { e.target.style.borderColor = 'var(--accent)'; e.target.style.boxShadow = '0 0 0 3px var(--accent-lo)' }}
                onBlur={e => { e.target.style.borderColor = 'var(--border-md)'; e.target.style.boxShadow = 'none' }}
              />
            </div>

            {/* Privacy toggle — owner only */}
            {isOwner && (
              <div className="flex flex-col gap-2">
                <label className="text-xs font-semibold uppercase tracking-widest" style={{ color: 'var(--text-3)', letterSpacing: '0.1em' }}>
                  {t('editChat.privacy')}
                </label>
                <div className="flex rounded-xl overflow-hidden" style={{ border: '1px solid var(--border-md)' }}>
                  <button
                    type="button"
                    onClick={() => setIsPrivate(false)}
                    className="flex-1 flex items-center justify-center gap-2 py-2.5 text-sm font-medium transition-all"
                    style={{ background: !isPrivate ? 'var(--accent)' : 'transparent', color: !isPrivate ? 'white' : 'var(--text-2)', fontFamily: 'var(--font-ui)' }}
                  >
                    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                      <circle cx="12" cy="12" r="10"/><line x1="2" y1="12" x2="22" y2="12"/><path d="M12 2a15.3 15.3 0 014 10 15.3 15.3 0 01-4 10 15.3 15.3 0 01-4-10 15.3 15.3 0 014-10z"/>
                    </svg>
                    {t('editChat.public')}
                  </button>
                  <button
                    type="button"
                    onClick={() => setIsPrivate(true)}
                    className="flex-1 flex items-center justify-center gap-2 py-2.5 text-sm font-medium transition-all"
                    style={{ background: isPrivate ? 'var(--accent)' : 'transparent', color: isPrivate ? 'white' : 'var(--text-2)', fontFamily: 'var(--font-ui)', borderLeft: '1px solid var(--border-md)' }}
                  >
                    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                      <rect x="3" y="11" width="18" height="11" rx="2" ry="2"/><path d="M7 11V7a5 5 0 0110 0v4"/>
                    </svg>
                    {t('editChat.private')}
                  </button>
                </div>
                <p className="text-xs" style={{ color: 'var(--text-3)' }}>
                  {isPrivate ? t('editChat.privateHint') : t('editChat.publicHint')}
                </p>
              </div>
            )}

            <div className="flex gap-3 pt-1">
              <button
                type="button"
                onClick={() => navigate(`/chats/${id}`)}
                className="flex-1 py-2.5 rounded-xl text-sm font-semibold transition-all"
                style={{ border: '1px solid var(--border-md)', color: 'var(--text-2)', fontFamily: 'var(--font-ui)' }}
              >
                {t('editChat.cancel')}
              </button>
              <button
                type="submit"
                disabled={loading}
                className="flex-1 py-2.5 rounded-xl text-white text-sm font-semibold transition-all hover:opacity-90 active:scale-95 disabled:opacity-50"
                style={{ background: 'var(--accent)', fontFamily: 'var(--font-ui)' }}
              >
                {loading ? t('editChat.saving') : t('editChat.save')}
              </button>
            </div>
          </form>
        </div>
      </div>
    </main>
  )
}
