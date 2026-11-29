import { useState, useEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { moderationReviewReport, moderationHashAsBad } from '../../services/adminApi'
import { useFileBlob } from '../../hooks/useFileBlob'
import { BASE_URL } from '../../api/axios'
import Modal from './Modal'
import VideoNotePlayer from '../VideoNotePlayer'

// Categories accepted by the /hash-as-bad endpoint. Mirrors the
// known_bad_hashes CHECK constraint — keep in sync if either side
// changes. CSAM stays first because it's the most common reason a
// moderator reaches for this button.
const HASH_CATEGORIES = [
  { value: 'csam',       label: 'CSAM' },
  { value: 'terrorism',  label: 'Терроризм' },
  { value: 'extremism',  label: 'Экстремизм' },
  { value: 'drugs',      label: 'Наркотики' },
  { value: 'violence',   label: 'Насилие' },
  { value: 'other',      label: 'Другое' },
]

// Image-extension probe — same shape as the safety pipeline's filter,
// so the button only shows up when the server actually has something
// to bank. Voice / video / documents have no pHash and the endpoint
// would 400 with "no image_phash".
const IMAGE_RE = /\.(jpe?g|png|webp|gif)$/i
function reportHasImage(r) {
  if (r.target_type === 'message') return !!r.message_file_url && IMAGE_RE.test(r.message_file_url)
  if (r.target_type === 'post')    return !!r.post_image_url    && IMAGE_RE.test(r.post_image_url)
  return false
}

// ── Status config ─────────────────────────────────────────────────────────────

const STATUS = {
  pending:  { accentColor: '#F59E0B', badgeBg: 'rgba(245,158,11,0.1)',  badgeText: '#F59E0B', badgeBorder: 'rgba(245,158,11,0.22)', pulse: true  },
  reviewed: { accentColor: '#34D399', badgeBg: 'rgba(52,211,153,0.1)',  badgeText: '#34D399', badgeBorder: 'rgba(52,211,153,0.22)',  pulse: false },
  rejected: { accentColor: '#F87171', badgeBg: 'rgba(248,113,113,0.1)', badgeText: '#F87171', badgeBorder: 'rgba(248,113,113,0.22)', pulse: false },
}

const TARGET_ICONS = { message: '💬', post: '📄', chat: '👥', channel: '📢', user: '👤' }

// ── Small reusable bits ───────────────────────────────────────────────────────

function Pill({ children, style }) {
  return (
    <span
      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold tracking-wide uppercase"
      style={style}
    >
      {children}
    </span>
  )
}

function StatusBadge({ status }) {
  const { t } = useTranslation()
  const cfg = STATUS[status] ?? STATUS.pending
  const labels = {
    pending:  t('admin.reports.tabPending'),
    reviewed: t('admin.reports.tabReviewed'),
    rejected: t('admin.reports.tabRejected'),
  }
  return (
    <Pill style={{ background: cfg.badgeBg, color: cfg.badgeText, border: `1px solid ${cfg.badgeBorder}` }}>
      <span className="relative flex h-1.5 w-1.5 shrink-0">
        {cfg.pulse && (
          <span
            className="absolute inline-flex h-full w-full rounded-full opacity-60"
            style={{ background: cfg.badgeText, animation: 'ping 1.4s cubic-bezier(0,0,0.2,1) infinite' }}
          />
        )}
        <span className="relative inline-flex h-1.5 w-1.5 rounded-full" style={{ background: cfg.badgeText }} />
      </span>
      {labels[status] ?? status}
    </Pill>
  )
}

// Initials avatar with deterministic color
const AVATAR_COLORS = ['#6366F1','#8B5CF6','#EC4899','#F59E0B','#10B981','#3B82F6','#EF4444','#14B8A6']
function Avatar({ name, size = 28 }) {
  const initials = name
    ? name.split(' ').filter(Boolean).map(w => w[0]).join('').toUpperCase().slice(0, 2)
    : '?'
  const bg = name ? AVATAR_COLORS[name.charCodeAt(0) % AVATAR_COLORS.length] : AVATAR_COLORS[0]
  return (
    <div
      className="rounded-lg flex items-center justify-center text-white font-bold shrink-0 select-none"
      style={{ width: size, height: size, background: bg, fontSize: size * 0.34 }}
    >
      {initials}
    </div>
  )
}

// ── Media sub-components ──────────────────────────────────────────────────────

function MediaUnavailable({ label }) {
  return (
    <span
      className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[11px] italic"
      style={{ color: 'var(--text-3)', background: 'var(--surface-3)', border: '1px solid var(--border)' }}
    >
      <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/>
      </svg>
      {label}
    </span>
  )
}

function AuthImage({ src, onZoom, unavailableLabel }) {
  const { blobUrl, loading, error } = useFileBlob(src)
  if (loading) return (
    <div
      className="rounded-xl animate-pulse"
      style={{ width: 176, height: 124, background: 'var(--surface-3)' }}
    />
  )
  if (error || !blobUrl) return <MediaUnavailable label={unavailableLabel} />
  return (
    <div
      onClick={() => onZoom(blobUrl)}
      className="relative rounded-xl overflow-hidden cursor-zoom-in group"
      style={{ width: 176, height: 124, border: '1px solid var(--border-md)', flexShrink: 0 }}
    >
      <img src={blobUrl} alt="" loading="lazy" decoding="async" className="w-full h-full object-cover block" />
      <div className="absolute inset-0 flex items-center justify-center bg-black/0 group-hover:bg-black/30 transition-colors duration-150">
        <svg
          className="opacity-0 group-hover:opacity-100 transition-opacity duration-150 drop-shadow"
          width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="white" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"
        >
          <circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/>
          <line x1="11" y1="8" x2="11" y2="14"/><line x1="8" y1="11" x2="14" y2="11"/>
        </svg>
      </div>
    </div>
  )
}

function AuthAudio({ src, unavailableLabel }) {
  const { blobUrl, loading, error } = useFileBlob(src)
  if (loading) return (
    <div
      className="rounded-xl animate-pulse"
      style={{ width: 200, height: 40, background: 'var(--surface-3)' }}
    />
  )
  if (error || !blobUrl) return <MediaUnavailable label={unavailableLabel} />
  return (
    <div
      className="inline-flex items-center gap-2.5 px-3 py-2 rounded-xl"
      style={{ background: 'var(--surface-3)', border: '1px solid var(--border-md)' }}
    >
      <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="var(--accent)" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="shrink-0">
        <path d="M12 1a3 3 0 0 0-3 3v8a3 3 0 0 0 6 0V4a3 3 0 0 0-3-3z"/>
        <path d="M19 10v2a7 7 0 0 1-14 0v-2"/>
        <line x1="12" y1="19" x2="12" y2="23"/><line x1="8" y1="23" x2="16" y2="23"/>
      </svg>
      <audio controls src={blobUrl} style={{ height: 28, width: 150, outline: 'none' }} />
    </div>
  )
}

function PostImage({ src, onZoom, unavailableLabel }) {
  const [errored, setErrored] = useState(false)
  const fullSrc = `${BASE_URL}${src}`
  if (errored) return <MediaUnavailable label={unavailableLabel} />
  return (
    <div
      onClick={() => onZoom(fullSrc)}
      className="relative rounded-xl overflow-hidden cursor-zoom-in group"
      style={{ width: 176, height: 124, border: '1px solid var(--border-md)', flexShrink: 0 }}
    >
      <img src={fullSrc} alt="" onError={() => setErrored(true)} loading="lazy" decoding="async" className="w-full h-full object-cover block" />
      <div className="absolute inset-0 bg-black/0 group-hover:bg-black/30 transition-colors duration-150" />
    </div>
  )
}

// ── Lightbox ──────────────────────────────────────────────────────────────────

function ImageLightbox({ src, onClose }) {
  const overlayRef = useRef(null)
  useEffect(() => {
    const onKey = e => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  return (
    <div
      ref={overlayRef}
      onClick={e => { if (e.target === overlayRef.current) onClose() }}
      className="fixed inset-0 z-[2000] flex items-center justify-center p-6"
      style={{ background: 'rgba(0,0,0,0.88)', backdropFilter: 'blur(10px)', animation: 'lbIn .15s ease' }}
    >
      <div className="relative">
        <img
          src={src} alt=""
          className="block rounded-2xl"
          style={{
            maxWidth: '90vw', maxHeight: '85vh', objectFit: 'contain',
            boxShadow: '0 30px 90px rgba(0,0,0,0.7)',
            animation: 'lbUp .2s cubic-bezier(.22,1,.36,1)',
          }}
        />
        <button
          onClick={onClose}
          className="absolute -top-3 -right-3 w-8 h-8 rounded-full flex items-center justify-center"
          style={{ background: 'rgba(255,255,255,0.14)', border: '1px solid rgba(255,255,255,0.22)', backdropFilter: 'blur(4px)', color: 'white' }}
        >
          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
            <line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>
          </svg>
        </button>
      </div>
      <style>{`
        @keyframes lbIn  { from { opacity:0 } to { opacity:1 } }
        @keyframes lbUp  { from { opacity:0; transform:scale(.94) } to { opacity:1; transform:scale(1) } }
        @keyframes ping  { 75%,100% { transform:scale(2); opacity:0 } }
      `}</style>
    </div>
  )
}

// ── Content preview ───────────────────────────────────────────────────────────

function ContentPreview({ r, onZoom }) {
  const { t } = useTranslation()
  const unavailable = t('admin.reportsTable.contentMediaUnavailable')
  const gone        = t('admin.reportsTable.contentUnavailable')

  if (r.target_type === 'post') {
    if (r.post_is_deleted === null) return <MediaUnavailable label={gone} />
    return (
      <div className="flex flex-col gap-2">
        {r.post_image_url && <PostImage src={r.post_image_url} onZoom={onZoom} unavailableLabel={unavailable} />}
        {r.post_content   && <p className="text-xs leading-relaxed line-clamp-3" style={{ color: 'var(--text-2)' }}>{r.post_content}</p>}
        {!r.post_image_url && !r.post_content && <span className="text-xs italic" style={{ color: 'var(--text-3)' }}>—</span>}
      </div>
    )
  }

  if (r.target_type !== 'message') return <span className="text-xs italic" style={{ color: 'var(--text-3)' }}>—</span>
  if (r.message_is_deleted === null) return <MediaUnavailable label={gone} />

  if (r.message_video_note_url) return (
    <VideoNotePlayer videoUrl={r.message_video_note_url} isMine={false} />
  )
  if (r.message_voice_url) return <AuthAudio src={r.message_voice_url} unavailableLabel={unavailable} />
  if (r.message_file_url) return (
    <div className="flex flex-col gap-1.5">
      <AuthImage src={r.message_file_url} onZoom={onZoom} unavailableLabel={unavailable} />
      {r.message_content && <p className="text-[11px] line-clamp-1" style={{ color: 'var(--text-3)' }}>{r.message_content}</p>}
    </div>
  )
  if (r.message_content) return (
    <p className="text-xs leading-relaxed line-clamp-3" style={{ color: 'var(--text-2)' }}>{r.message_content}</p>
  )
  return <span className="text-xs italic" style={{ color: 'var(--text-3)' }}>—</span>
}

// ── Person chip ───────────────────────────────────────────────────────────────

function PersonChip({ name, email, label }) {
  return (
    <div className="flex flex-col gap-0.5 min-w-0">
      <span className="text-[10px] font-medium uppercase tracking-wider" style={{ color: 'var(--text-3)' }}>{label}</span>
      <div className="flex items-center gap-2 min-w-0">
        <Avatar name={name} size={26} />
        <div className="min-w-0">
          <p className="text-xs font-semibold truncate leading-tight" style={{ color: 'var(--text-1)' }}>{name ?? '—'}</p>
          {email && <p className="text-[10px] truncate" style={{ color: 'var(--text-3)' }}>{email}</p>}
        </div>
      </div>
    </div>
  )
}

// ── Deleted badge ─────────────────────────────────────────────────────────────

function DeletedBadge({ label }) {
  return (
    <span
      className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-semibold"
      style={{ color: 'var(--danger)', background: 'rgba(248,113,113,0.1)', border: '1px solid rgba(248,113,113,0.22)' }}
    >
      <svg width="8" height="8" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
        <polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14H6L5 6"/><path d="M10 11v6M14 11v6"/>
      </svg>
      {label}
    </span>
  )
}

// ── Main component ────────────────────────────────────────────────────────────

export default function ReportsTable({ reports, loading, onRefresh }) {
  const { t, i18n } = useTranslation()
  const [actionLoading, setActionLoading] = useState({})
  const [actionModal, setActionModal] = useState({ open: false, reportId: null, action: null, note: '', category: 'csam' })
  const [modalError, setModalError] = useState('')
  const [zoomSrc, setZoomSrc] = useState(null)

  const setLoadingId = (id, val) => setActionLoading(prev => ({ ...prev, [id]: val }))

  const openModal = (reportId, action) => {
    setModalError('')
    setActionModal({ open: true, reportId, action, note: '', category: 'csam' })
  }

  const closeModal = () => setActionModal({ open: false, reportId: null, action: null, note: '', category: 'csam' })

  const handleReview = async () => {
    const { reportId, action, note } = actionModal
    setLoadingId(reportId, true)
    try {
      const status = action === 'reject' ? 'rejected' : 'reviewed'
      await moderationReviewReport(reportId, status, note.trim() || undefined)
      closeModal()
      onRefresh()
    } catch (err) {
      setModalError(err.response?.data?.error ?? t('admin.reportsTable.failedUpdate'))
    } finally {
      setLoadingId(reportId, false)
    }
  }

  // Ban hash + soft-delete the source + auto-resolve the report.
  // Folding all three into one click is the moderator's actual mental
  // model — they're saying "this is bad, never let it through again".
  // The hash-as-bad endpoint already hides the source row; we add the
  // review-resolve so the report stops cluttering the pending queue.
  const handleHashAsBad = async () => {
    const { reportId, note, category } = actionModal
    const report = reports.find(rep => rep.id === reportId)
    if (!report) return
    setLoadingId(reportId, true)
    try {
      const payload = {
        category,
        reason: note.trim() || `Banned via report #${report.id}`,
      }
      if (report.target_type === 'message') payload.messageId = report.target_id
      else if (report.target_type === 'post') payload.postId = report.target_id
      else throw new Error('Hash-as-bad only applies to messages and posts')

      const { data } = await moderationHashAsBad(payload)
      // The endpoint also handles the soft-delete; we just chase it
      // with a review resolution so the queue is left tidy.
      const resolutionNote = data?.data?.newly_banned
        ? `Hash banned (${category})${note.trim() ? ': ' + note.trim() : ''}`
        : `Hash already banned (${category})${note.trim() ? ': ' + note.trim() : ''}`
      await moderationReviewReport(reportId, 'reviewed', resolutionNote)
      closeModal()
      onRefresh()
    } catch (err) {
      setModalError(err.response?.data?.error ?? err.message ?? t('admin.reportsTable.failedUpdate'))
    } finally {
      setLoadingId(reportId, false)
    }
  }

  // ── Loading skeletons ──────────────────────────────────────────────────────

  if (loading) return (
    <div className="flex flex-col gap-3">
      {[...Array(4)].map((_, i) => (
        <div
          key={i}
          className="rounded-2xl animate-pulse"
          style={{ height: 96, background: 'var(--surface-2)', opacity: 1 - i * 0.18, border: '1px solid var(--border)' }}
        />
      ))}
    </div>
  )

  // ── Empty state ────────────────────────────────────────────────────────────

  if (!reports.length) return (
    <div className="flex flex-col items-center justify-center gap-3 py-20">
      <div
        className="w-12 h-12 rounded-2xl flex items-center justify-center"
        style={{ background: 'var(--surface-3)', border: '1px solid var(--border)' }}
      >
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" style={{ color: 'var(--text-3)' }}>
          <path d="M9 12l2 2 4-4"/><path d="M21 12c0 4.97-4.03 9-9 9S3 16.97 3 12 7.03 3 12 3s9 4.03 9 9z"/>
        </svg>
      </div>
      <p className="text-sm" style={{ color: 'var(--text-3)' }}>{t('admin.reportsTable.noReports')}</p>
    </div>
  )

  // ── Cards ──────────────────────────────────────────────────────────────────

  return (
    <>
      <div className="flex flex-col gap-3">
        {reports.map(r => {
          const cfg = STATUS[r.status] ?? STATUS.pending
          const isDeleted = r.message_is_deleted || r.post_is_deleted
          const date = new Date(r.created_at).toLocaleDateString(
            i18n.language === 'ru' ? 'ru-RU' : 'en-GB',
            { day: '2-digit', month: 'short', year: 'numeric' }
          )
          const busy = !!actionLoading[r.id]

          return (
            <div
              key={r.id}
              className="rounded-2xl overflow-hidden"
              style={{
                background: 'var(--surface-2)',
                border: '1px solid var(--border)',
                borderLeft: `3px solid ${cfg.accentColor}`,
              }}
            >
              {/* ── Card header ── */}
              <div
                className="flex items-center gap-2.5 px-4 py-2.5"
                style={{ borderBottom: '1px solid var(--border)' }}
              >
                <StatusBadge status={r.status} />

                {/* Target chip */}
                <span
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg text-[11px]"
                  style={{ background: 'var(--surface-3)', color: 'var(--text-2)', border: '1px solid var(--border)' }}
                >
                  {TARGET_ICONS[r.target_type] ?? '•'} {r.target_type} <span style={{ color: 'var(--text-3)' }}>#{r.target_id}</span>
                </span>

                {isDeleted && <DeletedBadge label={t('admin.reportsTable.contentDeleted')} />}

                {/* Spacer */}
                <div className="flex-1" />

                {/* Date */}
                <span className="text-[11px] tabular-nums" style={{ color: 'var(--text-3)' }}>{date}</span>

                {/* Actions */}
                {r.status === 'pending' ? (
                  <div className="flex items-center gap-1.5">
                    {reportHasImage(r) && (
                      <button
                        disabled={busy}
                        onClick={() => openModal(r.id, 'ban_hash')}
                        title="Добавить хеш изображения в банк нежелательного контента и скрыть источник"
                        className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-medium transition-opacity disabled:opacity-40"
                        style={{ background: 'rgba(124,58,237,0.12)', color: '#A78BFA', border: '1px solid rgba(124,58,237,0.28)' }}
                      >
                        <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                          <rect x="3" y="11" width="18" height="11" rx="2" ry="2"/>
                          <path d="M7 11V7a5 5 0 0 1 10 0v4"/>
                        </svg>
                        Бан хеш
                      </button>
                    )}
                    <button
                      disabled={busy}
                      onClick={() => openModal(r.id, 'resolve')}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-medium transition-opacity disabled:opacity-40"
                      style={{ background: 'rgba(52,211,153,0.1)', color: '#34D399', border: '1px solid rgba(52,211,153,0.22)' }}
                    >
                      <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5"><polyline points="20 6 9 17 4 12"/></svg>
                      {t('admin.reportsTable.resolve')}
                    </button>
                    <button
                      disabled={busy}
                      onClick={() => openModal(r.id, 'reject')}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-medium transition-opacity disabled:opacity-40"
                      style={{ background: 'rgba(248,113,113,0.1)', color: '#F87171', border: '1px solid rgba(248,113,113,0.22)' }}
                    >
                      <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
                      {t('admin.reportsTable.reject')}
                    </button>
                  </div>
                ) : (
                  <div className="text-right">
                    <p className="text-[11px]" style={{ color: 'var(--text-3)' }}>
                      {r.action_taken || t('admin.reportsTable.noActionTaken')}
                    </p>
                    {r.reviewer_name && (
                      <p className="text-[10px]" style={{ color: 'var(--text-3)' }}>
                        {t('admin.reportsTable.by')} {r.reviewer_name}
                      </p>
                    )}
                  </div>
                )}
              </div>

              {/* ── Card body ── */}
              <div className="flex gap-4 px-4 py-3">

                {/* Left: People + Reason */}
                <div className="flex flex-col gap-3 min-w-0" style={{ flex: '1 1 0' }}>

                  {/* Reporter → Accused */}
                  <div className="flex items-start gap-3">
                    <PersonChip
                      name={r.reporter_name}
                      email={r.reporter_email}
                      label={t('admin.reportsTable.colReporter', { defaultValue: 'Reporter' })}
                    />

                    {r.accused_name && (
                      <>
                        {/* Arrow */}
                        <div className="flex items-center pt-5 shrink-0">
                          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ color: 'var(--text-3)' }}>
                            <line x1="5" y1="12" x2="19" y2="12"/><polyline points="12 5 19 12 12 19"/>
                          </svg>
                        </div>
                        <PersonChip
                          name={r.accused_name}
                          email={r.accused_email}
                          label={t('admin.reportsTable.colAccused', { defaultValue: 'Accused' })}
                        />
                      </>
                    )}
                  </div>

                  {/* Reason */}
                  <div
                    className="px-3 py-2 rounded-xl text-xs leading-relaxed"
                    style={{ background: 'var(--surface-3)', border: '1px solid var(--border)', color: 'var(--text-2)' }}
                  >
                    <span className="font-medium" style={{ color: 'var(--text-3)' }}>
                      {t('admin.reportsTable.colReason', { defaultValue: 'Reason' })}:{' '}
                    </span>
                    {r.reason}
                  </div>
                </div>

                {/* Right: Content preview */}
                {(r.target_type === 'message' || r.target_type === 'post') && (
                  <div className="shrink-0 flex items-start">
                    <ContentPreview r={r} onZoom={setZoomSrc} />
                  </div>
                )}
              </div>
            </div>
          )
        })}
      </div>

      {/* ── Review modal — also drives the hash-as-bad action via
            a third `action` value. Adds a category dropdown when
            that path is active; the textarea remains shared (it's
            an optional note for both flows). ── */}
      <Modal
        open={actionModal.open}
        onClose={closeModal}
        title={
          actionModal.action === 'reject'   ? t('admin.reportsTable.rejectTitle')
          : actionModal.action === 'ban_hash' ? 'Забанить хеш и скрыть'
          : t('admin.reportsTable.resolveTitle')
        }
      >
        <p className="text-sm mb-4" style={{ color: 'var(--text-2)' }}>
          {actionModal.action === 'reject'   ? t('admin.reportsTable.rejectDesc')
            : actionModal.action === 'ban_hash' ? 'Перцептуальный хеш изображения попадёт в банк нежелательного контента. Все следующие загрузки с близким хешем будут автоматически блокироваться. Источник будет скрыт, репорт — закрыт.'
            : t('admin.reportsTable.resolveDesc')}
        </p>

        {actionModal.action === 'ban_hash' && (
          <div className="mb-3">
            <label className="block text-[11px] font-medium uppercase tracking-wider mb-1.5" style={{ color: 'var(--text-3)' }}>
              Категория
            </label>
            <select
              value={actionModal.category}
              onChange={e => setActionModal(m => ({ ...m, category: e.target.value }))}
              className="w-full rounded-xl px-3 py-2 text-sm outline-none transition-colors cursor-pointer"
              style={{
                background: 'var(--surface-3)', border: '1px solid var(--border-md)',
                color: 'var(--text-1)', fontFamily: 'var(--font-ui)',
                appearance: 'none',
              }}
              onFocus={e => { e.target.style.borderColor = 'var(--accent)' }}
              onBlur={e  => { e.target.style.borderColor = 'var(--border-md)' }}
            >
              {HASH_CATEGORIES.map(c => (
                <option key={c.value} value={c.value}>{c.label}</option>
              ))}
            </select>
          </div>
        )}

        <textarea
          value={actionModal.note}
          onChange={e => setActionModal(m => ({ ...m, note: e.target.value }))}
          placeholder={
            actionModal.action === 'reject'   ? t('admin.reportsTable.rejectPlaceholder')
            : actionModal.action === 'ban_hash' ? 'Опционально: причина / реквизиты дела…'
            : t('admin.reportsTable.resolvePlaceholder')
          }
          rows={3}
          className="w-full rounded-xl px-3 py-2.5 text-sm resize-y outline-none transition-colors"
          style={{
            background: 'var(--surface-3)', border: '1px solid var(--border-md)',
            color: 'var(--text-1)', fontFamily: 'var(--font-ui)',
          }}
          onFocus={e  => { e.target.style.borderColor = 'var(--accent)' }}
          onBlur={e   => { e.target.style.borderColor = 'var(--border-md)' }}
        />
        {modalError && <p className="text-xs mt-2" style={{ color: 'var(--danger)' }}>{modalError}</p>}
        <div className="flex justify-end gap-2.5 mt-5">
          <button
            onClick={closeModal}
            className="px-4 py-1.5 rounded-lg text-xs font-medium"
            style={{ background: 'var(--surface-3)', color: 'var(--text-2)', border: '1px solid var(--border-md)' }}
          >
            {t('admin.reportsTable.cancel')}
          </button>
          <button
            onClick={actionModal.action === 'ban_hash' ? handleHashAsBad : handleReview}
            disabled={!!actionLoading[actionModal.reportId]}
            className="px-4 py-1.5 rounded-lg text-xs font-semibold transition-opacity disabled:opacity-40"
            style={
              actionModal.action === 'reject'   ? { background: 'rgba(248,113,113,0.15)', color: '#F87171', border: '1px solid rgba(248,113,113,0.3)' }
              : actionModal.action === 'ban_hash' ? { background: 'rgba(124,58,237,0.18)', color: '#A78BFA', border: '1px solid rgba(124,58,237,0.38)' }
              : { background: 'rgba(52,211,153,0.15)', color: '#34D399', border: '1px solid rgba(52,211,153,0.3)' }
            }
          >
            {actionModal.action === 'reject'   ? t('admin.reportsTable.confirmReject')
              : actionModal.action === 'ban_hash' ? 'Забанить'
              : t('admin.reportsTable.confirmResolve')}
          </button>
        </div>
      </Modal>

      {zoomSrc && <ImageLightbox src={zoomSrc} onClose={() => setZoomSrc(null)} />}
    </>
  )
}
