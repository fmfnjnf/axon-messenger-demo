// mediaModalShared — visual primitives + data hook shared by ChannelInfoModal
// and UserInfoModal (DMs).
//
// These two modals render the same "profile + shared media" pattern over
// different data sources. Anything purely presentational — the responsive
// shell, tab bar, media grid, files/links lists, lightbox, action pills —
// lives here so the feature-specific files stay focused on their own
// headers and actions.
//
// The data hook `useMediaTabs(fetcher)` owns the "photo | file | link" tab
// cache, cursor pagination, and the in-flight guard that keeps StrictMode
// and rapid IntersectionObserver fires from double-requesting.

import { useCallback, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { AnimatePresence, motion, useDragControls } from 'framer-motion'
import { BASE_URL } from '../api/axios'
import { downloadFile } from '../api/files'

// ── Helpers ─────────────────────────────────────────────────────────────────

// avatarClass + getInitials are general-purpose now — re-exported here
// so existing consumers (UserInfoModal, ChannelInfoModal, ManageFoldersModal)
// keep their single-import pattern. New callers should import from utils/avatar.
export { avatarClass, getInitials } from '../utils/avatar'

export function formatDate(iso) {
  if (!iso) return ''
  const d = new Date(iso)
  const now = new Date()
  const sameYear = d.getFullYear() === now.getFullYear()
  return d.toLocaleDateString('ru-RU', {
    day: 'numeric', month: 'short', ...(sameYear ? {} : { year: 'numeric' }),
  })
}

export function formatFromHostname(url) {
  try {
    const u = new URL(url)
    return { host: u.hostname.replace(/^www\./, ''), path: u.pathname + u.search }
  } catch { return { host: url, path: '' } }
}

export const URL_REGEX = /(https?:\/\/[^\s<>"']+)/gi

// Linkify plain text by extracting URLs; returns an array of React elements.
// Same regex as the server so both sides agree on what counts as a link.
export function linkify(text) {
  if (!text) return null
  const parts = []
  let last = 0
  let m
  URL_REGEX.lastIndex = 0
  while ((m = URL_REGEX.exec(text)) !== null) {
    if (m.index > last) parts.push({ kind: 't', v: text.slice(last, m.index) })
    const clean = m[0].replace(/[.,!?;:'")\]>]+$/, '')
    parts.push({ kind: 'u', v: clean })
    last = m.index + m[0].length
  }
  if (last < text.length) parts.push({ kind: 't', v: text.slice(last) })
  URL_REGEX.lastIndex = 0
  return parts.map((p, i) => p.kind === 't'
    ? <span key={i}>{p.v}</span>
    : <a
        key={i}
        href={p.v}
        target="_blank"
        rel="noopener noreferrer"
        style={{ color: 'var(--accent-hi)', textDecoration: 'none', borderBottom: '1px solid rgba(123,150,248,0.35)' }}
        onClick={e => e.stopPropagation()}
      >
        {p.v}
      </a>,
  )
}

// Items returned by the backends have a single url field for photos
// (image_url) and a separate one for video notes (video_note_url). Resolve
// to an absolute URL so <img src=…> works across dev / prod hosts.
export function mediaUrl(item) {
  const raw = item.video_note_url || item.image_url
  if (!raw) return null
  return raw.startsWith('http') ? raw : `${BASE_URL}${raw}`
}

export function isVideo(item) {
  // Covers both paths: video notes (circle recordings, `video_note_url`)
  // and plain video uploads (`file_url` + MIME `video/*`). Server's
  // getChatMedia sends file_mime through on the photo tab so the grid
  // can decide between an <img> thumbnail and a <video> poster.
  if (item.video_note_url) return true
  return /^video\//i.test(item.file_mime || '')
}

export function useMediaQuery(query) {
  const [matches, setMatches] = useState(() => {
    if (typeof window === 'undefined') return false
    return window.matchMedia(query).matches
  })
  useEffect(() => {
    const mq = window.matchMedia(query)
    const handler = (e) => setMatches(e.matches)
    mq.addEventListener?.('change', handler) ?? mq.addListener(handler)
    return () => (mq.removeEventListener?.('change', handler) ?? mq.removeListener(handler))
  }, [query])
  return matches
}

// ── Tab data hook ───────────────────────────────────────────────────────────
//
// fetcher: (type, cursor) => Promise<{ data, nextCursor }>
// Returns { byTab, loadPage }. `byTab[t]` has { items, cursor, hasMore,
// loading, loaded }. Call loadPage(t) to fetch the next page for tab t.
//
// byTabRef mirrors React state so async callbacks read the latest cursor
// without stale closures; inFlightRef suppresses the StrictMode / rapid-
// scroll double-fire that React state alone can't guard against because
// the loading=true flip hasn't committed when the second call enters.

export function useMediaTabs(fetcher) {
  const [byTab, setByTab] = useState({
    photo: { items: [], cursor: null, hasMore: true, loading: false, loaded: false },
    file:  { items: [], cursor: null, hasMore: true, loading: false, loaded: false },
    link:  { items: [], cursor: null, hasMore: true, loading: false, loaded: false },
  })
  const byTabRef    = useRef(byTab)
  const inFlightRef = useRef({ photo: false, file: false, link: false })
  useEffect(() => { byTabRef.current = byTab }, [byTab])

  const loadPage = useCallback(async (t) => {
    if (inFlightRef.current[t]) return
    const cur = byTabRef.current[t]
    if (cur.loaded && !cur.hasMore) return

    inFlightRef.current[t] = true
    setByTab(prev => ({ ...prev, [t]: { ...prev[t], loading: true } }))

    try {
      const result = await fetcher(t, cur.cursor)
      const { data = [], nextCursor = null } = result || {}
      setByTab(prev => ({
        ...prev,
        [t]: {
          items:   [...prev[t].items, ...data],
          cursor:  nextCursor,
          hasMore: !!nextCursor,
          loading: false,
          loaded:  true,
        },
      }))
    } catch (err) {
      console.error('useMediaTabs error:', err)
      setByTab(prev => ({
        ...prev,
        [t]: { ...prev[t], loading: false, loaded: true, hasMore: false },
      }))
    } finally {
      inFlightRef.current[t] = false
    }
  }, [fetcher])

  return { byTab, loadPage }
}

// ── Icons ────────────────────────────────────────────────────────────────────
export const IconClose = () => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
    <line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" />
  </svg>
)
export const IconBell = ({ muted }) => (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.85" strokeLinecap="round" strokeLinejoin="round">
    <path d="M18 8a6 6 0 10-12 0c0 7-3 9-3 9h18s-3-2-3-9" />
    <path d="M13.73 21a2 2 0 01-3.46 0" />
    {muted && <line x1="3" y1="3" x2="21" y2="21" />}
  </svg>
)
export const IconExit = () => (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.85" strokeLinecap="round" strokeLinejoin="round">
    <path d="M9 21H5a2 2 0 01-2-2V5a2 2 0 012-2h4" />
    <polyline points="16 17 21 12 16 7" />
    <line x1="21" y1="12" x2="9" y2="12" />
  </svg>
)
export const IconShare = () => (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.85" strokeLinecap="round" strokeLinejoin="round">
    <circle cx="18" cy="5" r="3" /><circle cx="6" cy="12" r="3" /><circle cx="18" cy="19" r="3" />
    <line x1="8.59" y1="13.51" x2="15.42" y2="17.49" />
    <line x1="15.41" y1="6.51" x2="8.59" y2="10.49" />
  </svg>
)
export const IconPlay = () => (
  <svg width="22" height="22" viewBox="0 0 24 24" fill="#fff" stroke="none">
    <polygon points="6 4 20 12 6 20 6 4" />
  </svg>
)
export const IconFile = () => (
  <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
    <path d="M14 2H6a2 2 0 00-2 2v16a2 2 0 002 2h12a2 2 0 002-2V8z" /><polyline points="14 2 14 8 20 8" />
  </svg>
)
export const IconLink = () => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.85" strokeLinecap="round" strokeLinejoin="round">
    <path d="M10 13a5 5 0 007.54.54l3-3a5 5 0 00-7.07-7.07l-1.72 1.71" />
    <path d="M14 11a5 5 0 00-7.54-.54l-3 3a5 5 0 007.07 7.07l1.71-1.71" />
  </svg>
)
export const IconBlock = () => (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.85" strokeLinecap="round" strokeLinejoin="round">
    <circle cx="12" cy="12" r="10" /><line x1="4.93" y1="4.93" x2="19.07" y2="19.07" />
  </svg>
)
export const IconTrash = () => (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.85" strokeLinecap="round" strokeLinejoin="round">
    <polyline points="3 6 5 6 21 6" />
    <path d="M19 6l-1 14a2 2 0 01-2 2H8a2 2 0 01-2-2L5 6" />
    <path d="M10 11v6M14 11v6" />
    <path d="M9 6V4a1 1 0 011-1h4a1 1 0 011 1v2" />
  </svg>
)

// ── Tab bar ─────────────────────────────────────────────────────────────────

const DEFAULT_TABS = [
  { id: 'photo', label: 'Медиа' },
  { id: 'file',  label: 'Файлы' },
  { id: 'link',  label: 'Ссылки' },
]

export function TabBar({ current, onChange, tabs = DEFAULT_TABS, layoutId = 'info-tab-indicator' }) {
  return (
    <div
      className="flex shrink-0"
      style={{
        borderBottom: '1px solid rgba(255,255,255,0.06)',
        padding: '0 4px',
      }}
    >
      {tabs.map(tab => {
        const active = current === tab.id
        return (
          <button
            key={tab.id}
            type="button"
            onClick={() => onChange(tab.id)}
            className="relative flex-1 py-3 text-sm transition-colors"
            style={{
              color: active ? 'var(--text-1)' : 'var(--text-3)',
              fontWeight: active ? 600 : 500,
              fontFamily: 'var(--font-ui)',
              letterSpacing: '-0.01em',
              background: 'transparent',
              WebkitTapHighlightColor: 'transparent',
            }}
          >
            {tab.label}
            {active && (
              <motion.span
                layoutId={layoutId}
                transition={{ type: 'spring', stiffness: 460, damping: 34 }}
                style={{
                  position: 'absolute',
                  left: 12, right: 12, bottom: -1,
                  height: 2,
                  background: 'var(--accent)',
                  borderRadius: 2,
                  boxShadow: '0 0 12px var(--accent-glow)',
                }}
              />
            )}
          </button>
        )
      })}
    </div>
  )
}

// ── Grid / list content ─────────────────────────────────────────────────────

export function MediaGrid({ items, onOpen }) {
  if (!items.length) return <EmptyState icon="🖼" label="Пока нет медиа" />
  return (
    <div
      className="grid gap-1"
      style={{ gridTemplateColumns: 'repeat(3, minmax(0, 1fr))' }}
    >
      {items.map((item, i) => {
        const url = mediaUrl(item)
        if (!url) return null
        const video = isVideo(item)
        return (
          <motion.button
            key={item.id}
            type="button"
            onClick={() => onOpen(item)}
            initial={{ opacity: 0, scale: 0.92 }}
            animate={{ opacity: 1, scale: 1 }}
            transition={{ duration: 0.22, delay: Math.min(i * 0.015, 0.3) }}
            className="relative aspect-square overflow-hidden"
            style={{
              background: 'var(--surface-2)',
              border: '1px solid rgba(255,255,255,0.04)',
              borderRadius: 10,
              WebkitTapHighlightColor: 'transparent',
            }}
          >
            {video
              ? (
                <>
                  <video
                    // iOS Safari shows a gray placeholder for `<video
                    // preload="metadata">` instead of decoding a frame, which
                    // makes the shared-media grid look broken until each
                    // thumbnail is tapped. The `#t=0.1` media-fragment URI
                    // asks the browser to seek to 0.1s on load (covers HTTP
                    // and most blob URLs); the imperative `currentTime = 0.1`
                    // in onLoadedMetadata is a fallback for browsers that
                    // ignore the fragment on a particular URL scheme.
                    src={`${url}#t=0.1`}
                    muted playsInline preload="metadata"
                    onLoadedMetadata={(e) => {
                      try { e.currentTarget.currentTime = 0.1 } catch { /* element gone */ }
                    }}
                    style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                  />
                  <div
                    className="absolute inset-0 flex items-center justify-center pointer-events-none"
                    style={{ background: 'rgba(0,0,0,0.25)' }}
                  >
                    <div
                      className="w-10 h-10 rounded-full flex items-center justify-center"
                      style={{ background: 'rgba(0,0,0,0.55)', backdropFilter: 'blur(6px)' }}
                    >
                      <IconPlay />
                    </div>
                  </div>
                </>
              )
              : (
                <img
                  src={url}
                  alt=""
                  loading="lazy"
                  decoding="async"
                  style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                />
              )}
          </motion.button>
        )
      })}
    </div>
  )
}

export function FilesList({ items }) {
  if (!items.length) {
    return (
      <EmptyState
        icon="📎"
        label="Файлы не загружены"
        hint="Документы, прикреплённые к сообщениям, появятся здесь."
      />
    )
  }
  return (
    <ul className="flex flex-col gap-1.5">
      {items.map(file => (
        <li key={file.id}>
          <button
            type="button"
            // Stream the file through the authenticated download endpoint
            // rather than linking to /uploads directly — prod reverse
            // proxies may lock static /uploads behind auth, and this
            // path also carries the correct Content-Disposition for the
            // original filename (incl. Cyrillic / emoji glyphs).
            onClick={() => file.url && downloadFile(file.url, file.name)}
            disabled={!file.url}
            className="flex items-center gap-3 rounded-xl px-3 py-2.5 w-full text-left transition-colors"
            style={{
              background: 'var(--surface-2)',
              border: '1px solid rgba(255,255,255,0.05)',
              cursor: file.url ? 'pointer' : 'default',
              WebkitTapHighlightColor: 'transparent',
            }}
            onMouseEnter={e => { if (file.url) { e.currentTarget.style.background = 'rgba(91,124,246,0.10)'; e.currentTarget.style.borderColor = 'rgba(91,124,246,0.26)' } }}
            onMouseLeave={e => { e.currentTarget.style.background = 'var(--surface-2)'; e.currentTarget.style.borderColor = 'rgba(255,255,255,0.05)' }}
          >
            <div
              className="flex items-center justify-center rounded-xl shrink-0"
              style={{ width: 42, height: 42, background: 'var(--accent-lo)', color: 'var(--accent-hi)' }}
            >
              <IconFile />
            </div>
            <div className="flex-1 min-w-0">
              <p style={{ color: 'var(--text-1)', fontSize: 13, fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {file.name || 'Документ'}
              </p>
              <p style={{ color: 'var(--text-3)', fontSize: 11 }}>
                {file.size_bytes ? `${(file.size_bytes / 1024 / 1024).toFixed(1)} МБ · ` : ''}
                {formatDate(file.created_at)}
              </p>
            </div>
          </button>
        </li>
      ))}
    </ul>
  )
}

export function LinksList({ items }) {
  if (!items.length) return <EmptyState icon="🔗" label="Ссылок пока нет" />
  return (
    <ul className="flex flex-col gap-1.5">
      {items.map(link => {
        const { host, path } = formatFromHostname(link.url)
        return (
          <li key={link.id}>
            <a
              href={link.url}
              target="_blank"
              rel="noopener noreferrer"
              className="flex items-center gap-3 rounded-xl px-3 py-2.5 transition-colors"
              style={{
                background: 'var(--surface-2)',
                border: '1px solid rgba(255,255,255,0.05)',
                textDecoration: 'none',
              }}
              onMouseEnter={e => { e.currentTarget.style.background = 'rgba(91,124,246,0.10)'; e.currentTarget.style.borderColor = 'rgba(91,124,246,0.26)' }}
              onMouseLeave={e => { e.currentTarget.style.background = 'var(--surface-2)';      e.currentTarget.style.borderColor = 'rgba(255,255,255,0.05)' }}
            >
              <div
                className="flex items-center justify-center rounded-xl shrink-0"
                style={{ width: 42, height: 42, background: 'var(--accent-lo)', color: 'var(--accent-hi)' }}
              >
                <IconLink />
              </div>
              <div className="flex-1 min-w-0">
                <p style={{ color: 'var(--text-1)', fontSize: 13, fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {host}
                </p>
                <p style={{ color: 'var(--text-3)', fontSize: 11, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {path || link.url}
                </p>
              </div>
              <span style={{ color: 'var(--text-3)', fontSize: 11, whiteSpace: 'nowrap' }}>
                {formatDate(link.created_at)}
              </span>
            </a>
          </li>
        )
      })}
    </ul>
  )
}

export function EmptyState({ icon, label, hint }) {
  return (
    <div className="flex flex-col items-center justify-center py-14 gap-2 text-center" style={{ color: 'var(--text-3)' }}>
      <span style={{ fontSize: 36, opacity: 0.6 }}>{icon}</span>
      <p style={{ fontSize: 14, fontWeight: 600, color: 'var(--text-2)' }}>{label}</p>
      {hint && <p style={{ fontSize: 12, maxWidth: 260 }}>{hint}</p>}
    </div>
  )
}

export function SpinnerRow() {
  return (
    <div className="flex items-center justify-center py-6">
      <motion.span
        animate={{ rotate: 360 }}
        transition={{ repeat: Infinity, duration: 0.9, ease: 'linear' }}
        style={{
          width: 22, height: 22, borderRadius: '50%',
          border: '2px solid rgba(255,255,255,0.08)',
          borderTopColor: 'var(--accent)',
        }}
      />
    </div>
  )
}

// ── Quick-action pill ───────────────────────────────────────────────────────

export function ActionButton({ label, icon, active, tone, disabled, onClick }) {
  const colors = tone === 'danger'
    ? { bg: 'rgba(248,113,113,0.10)', bd: 'rgba(248,113,113,0.24)', fg: 'var(--danger)' }
    : active
      ? { bg: 'rgba(91,124,246,0.14)', bd: 'rgba(91,124,246,0.32)', fg: 'var(--accent-hi)' }
      : { bg: 'var(--surface-2)',      bd: 'rgba(255,255,255,0.08)', fg: 'var(--text-2)' }

  return (
    <motion.button
      type="button"
      onClick={onClick}
      disabled={disabled}
      whileTap={{ scale: 0.96 }}
      className="flex-1 flex flex-col items-center justify-center gap-1.5 rounded-xl py-2.5 px-1 transition-colors disabled:opacity-50"
      style={{
        background: colors.bg,
        border: `1px solid ${colors.bd}`,
        color: colors.fg,
        fontFamily: 'var(--font-ui)',
        fontSize: 11,
        fontWeight: 600,
        letterSpacing: '0.01em',
        WebkitTapHighlightColor: 'transparent',
      }}
    >
      {icon}
      <span>{label}</span>
    </motion.button>
  )
}

// ── Fullscreen viewer ───────────────────────────────────────────────────────

export function Lightbox({ item, onClose }) {
  const url = mediaUrl(item)
  const video = isVideo(item)

  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  return createPortal(
    <motion.div
      initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
      transition={{ duration: 0.18 }}
      onClick={onClose}
      style={{
        position: 'fixed', inset: 0, zIndex: 10002,
        background: 'rgba(0,0,0,0.94)',
        backdropFilter: 'blur(10px)',
        WebkitBackdropFilter: 'blur(10px)',
        display: 'flex', alignItems: 'center', justifyContent: 'center',
        padding: 20,
      }}
    >
      <motion.div
        initial={{ opacity: 0, scale: 0.94 }}
        animate={{ opacity: 1, scale: 1 }}
        exit={{    opacity: 0, scale: 0.94 }}
        transition={{ type: 'spring', stiffness: 340, damping: 28 }}
        onClick={e => e.stopPropagation()}
        style={{ maxWidth: '100%', maxHeight: '100%', display: 'flex' }}
      >
        {video
          ? <video src={url} controls autoPlay style={{ maxWidth: '100%', maxHeight: '86vh', borderRadius: 14 }} />
          : <img   src={url} alt=""             style={{ maxWidth: '100%', maxHeight: '86vh', borderRadius: 14, display: 'block' }} />
        }
      </motion.div>

      <button
        type="button"
        onClick={onClose}
        className="absolute rounded-full flex items-center justify-center"
        style={{
          top: 14, right: 14,
          width: 40, height: 40,
          background: 'rgba(255,255,255,0.14)',
          color: '#fff',
          backdropFilter: 'blur(8px)',
          WebkitBackdropFilter: 'blur(8px)',
        }}
        aria-label="Закрыть"
      >
        <IconClose />
      </button>
    </motion.div>,
    document.body,
  )
}

// ── Toast ───────────────────────────────────────────────────────────────────
// Small confirmation bar for mute/share/clear feedback. Position is
// bottom-center, above the iOS home bar.
export function Toast({ message }) {
  return (
    <AnimatePresence>
      {message && (
        <motion.div
          key="toast"
          initial={{ opacity: 0, y: 16 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{    opacity: 0, y: 16 }}
          transition={{ duration: 0.2 }}
          className="fixed left-1/2 rounded-xl px-4 py-2"
          style={{
            bottom: 22,
            transform: 'translateX(-50%)',
            zIndex: 10003,
            background: 'rgba(10,13,22,0.96)',
            color: 'var(--text-1)',
            fontSize: 13,
            border: '1px solid rgba(91,124,246,0.35)',
            boxShadow: '0 12px 40px rgba(0,0,0,0.55)',
            backdropFilter: 'blur(10px)',
            WebkitBackdropFilter: 'blur(10px)',
          }}
        >
          {message}
        </motion.div>
      )}
    </AnimatePresence>
  )
}

// ── Responsive shell (bottom-sheet on mobile, centered on desktop) ──────────
//
// Owns the portal, backdrop tap-to-close, responsive animation, and safe-
// area aware container styling. The consumer composes its own header /
// body into `children` — the shell is viewpoint-agnostic.

const sheetContainer = {
  position: 'fixed', left: 0, right: 0, bottom: 0,
  width: '100%',
  maxHeight: '90vh',
  display: 'flex', flexDirection: 'column',
  background: 'rgba(14,19,34,0.97)',
  borderTopLeftRadius: 22, borderTopRightRadius: 22,
  border: '1px solid rgba(255,255,255,0.08)',
  borderBottom: 'none',
  boxShadow: '0 -20px 60px rgba(0,0,0,0.65)',
  backdropFilter: 'blur(24px)',
  WebkitBackdropFilter: 'blur(24px)',
  overflow: 'hidden',
}
const centeredContainer = {
  width: '100%', maxWidth: 520,
  maxHeight: '86vh',
  display: 'flex', flexDirection: 'column',
  background: 'rgba(14,19,34,0.97)',
  border: '1px solid rgba(255,255,255,0.09)',
  borderRadius: 22,
  boxShadow: '0 32px 80px rgba(0,0,0,0.7)',
  backdropFilter: 'blur(24px)',
  WebkitBackdropFilter: 'blur(24px)',
  overflow: 'hidden',
}

export function ModalShell({ onClose, children }) {
  const isDesktop = useMediaQuery('(min-width: 768px)')
  // Mobile bottom-sheet drag-to-dismiss. The drag is gated to the grab
  // handle via useDragControls + dragListener: false so a vertical
  // gesture inside the modal body (scrolling tabs / lists) doesn't
  // accidentally pull the whole sheet off-screen.
  const dragControls = useDragControls()

  // Drag props are mobile-only. dragConstraints anchored at origin in
  // both directions; elastic top: 0 prevents upward overshoot, bottom: 1
  // gives a 1:1 downward follow that feels like a native sheet.
  // onDragEnd: a 110-px offset OR a strong downward velocity triggers
  // close; otherwise the spring snaps the sheet back to its resting
  // position on its own.
  const sheetDragProps = isDesktop ? {} : {
    drag: 'y',
    dragControls,
    dragListener: false,
    dragConstraints: { top: 0, bottom: 0 },
    dragElastic: { top: 0, bottom: 1 },
    onDragEnd: (_event, info) => {
      if (info.offset.y > 110 || info.velocity.y > 500) onClose()
    },
  }

  return createPortal(
    <motion.div
      key="backdrop"
      initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
      transition={{ duration: 0.2 }}
      onClick={onClose}
      style={{
        position: 'fixed', inset: 0, zIndex: 10000,
        background: 'rgba(5,7,14,0.62)',
        backdropFilter: 'blur(8px)',
        WebkitBackdropFilter: 'blur(8px)',
        display: 'flex',
        alignItems: isDesktop ? 'center' : 'flex-end',
        justifyContent: 'center',
        padding: isDesktop ? 16 : 0,
      }}
    >
      <motion.div
        key="container"
        initial={isDesktop
          ? { opacity: 0, y: 18, scale: 0.96 }
          : { y: '100%' }
        }
        animate={isDesktop
          ? { opacity: 1, y: 0, scale: 1 }
          : { y: 0 }
        }
        exit={isDesktop
          ? { opacity: 0, y: 18, scale: 0.96 }
          : { y: '100%' }
        }
        transition={isDesktop
          ? { type: 'spring', stiffness: 340, damping: 28 }
          : { type: 'spring', stiffness: 360, damping: 34 }
        }
        onClick={e => e.stopPropagation()}
        style={isDesktop ? centeredContainer : sheetContainer}
        {...sheetDragProps}
      >
        {/* Grab handle — mobile only. Acts as the drag affordance: a
            pointer-down on this strip starts the sheet drag via the
            shared controls, so swiping it down dismisses the modal.
            touchAction: 'none' tells the browser this region won't
            scroll, which lets the gesture pass cleanly to the drag
            handler instead of triggering the page's pull-to-refresh. */}
        {!isDesktop && (
          <div
            className="flex justify-center pt-2 pb-2 shrink-0"
            onPointerDown={(e) => dragControls.start(e)}
            style={{
              cursor: 'grab',
              touchAction: 'none',
              WebkitTapHighlightColor: 'transparent',
            }}
            aria-label="Drag to dismiss"
            role="button"
          >
            <div style={{
              width: 44, height: 5, borderRadius: 99,
              background: 'rgba(255,255,255,0.28)',
              transition: 'background 0.15s',
            }} />
          </div>
        )}
        {children}
      </motion.div>
    </motion.div>,
    document.body,
  )
}
