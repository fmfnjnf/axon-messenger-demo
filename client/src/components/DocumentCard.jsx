// DocumentCard — inline attachment card for non-image/non-media files
// (PDF, Office docs, archives, plain text). Renders as a compact row
// with a colour-coded extension badge, filename, formatted size and a
// download affordance. Matches MAX's glass aesthetic: dark surface +
// accent-tinted border + subtle backdrop blur.
//
// Click split:
//   • Card body       → onPreview() — parent opens FilePreviewModal
//                       so the user can view PDFs/text/media without
//                       leaving the chat.
//   • Download button → stopPropagation + authenticated download via
//                       downloadFile so the card's own click handler
//                       doesn't also fire.
//
// If no onPreview is supplied (legacy callers), the card falls back
// to firing a direct download — same behaviour as before the preview
// modal existed.

import { motion } from 'framer-motion'
import { BASE_URL } from '../api/axios'
import { downloadFile } from '../api/files'

// Human-readable byte count.
// 1024-base is the convention for file sizes users expect from
// desktop OSes (Windows/macOS Finder). 1 decimal place keeps the
// chip concise without hiding meaningful differences.
export function formatSize(bytes) {
  const n = Number(bytes)
  if (!Number.isFinite(n) || n < 0) return ''
  if (n < 1024) return `${n} Б`
  const kb = n / 1024
  if (kb < 1024) return `${kb.toFixed(kb < 10 ? 1 : 0)} КБ`
  const mb = kb / 1024
  if (mb < 1024) return `${mb.toFixed(mb < 10 ? 1 : 0)} МБ`
  const gb = mb / 1024
  return `${gb.toFixed(1)} ГБ`
}

// Extract the extension (e.g. "PDF") from a filename. Falls back to
// best-effort from MIME.
export function extOf(name, mime) {
  const n = String(name || '')
  const idx = n.lastIndexOf('.')
  if (idx !== -1 && idx < n.length - 1) return n.slice(idx + 1).toUpperCase()
  if (mime) {
    const tail = String(mime).split('/')[1]
    if (tail) return tail.split(';')[0].toUpperCase()
  }
  return 'FILE'
}

// A small palette keyed to common document families. Keeps the
// document cards scannable in long chat logs — .pdf reads red, .docx
// blue, archives purple — without being loud enough to clash with the
// MAX accent.
function colorForExt(ext) {
  const e = String(ext).toLowerCase()
  if (['pdf'].includes(e))                      return { fg: '#f87171', bg: 'rgba(248,113,113,0.14)' }
  if (['doc', 'docx', 'rtf', 'odt'].includes(e))return { fg: '#60a5fa', bg: 'rgba(96,165,250,0.14)' }
  if (['xls', 'xlsx', 'csv', 'ods'].includes(e))return { fg: '#34d399', bg: 'rgba(52,211,153,0.14)' }
  if (['ppt', 'pptx', 'odp'].includes(e))       return { fg: '#fb923c', bg: 'rgba(251,146,60,0.14)' }
  if (['zip', 'rar', '7z', 'tar', 'gz'].includes(e)) return { fg: '#c084fc', bg: 'rgba(192,132,252,0.14)' }
  if (['txt', 'md', 'log'].includes(e))         return { fg: '#94a3b8', bg: 'rgba(148,163,184,0.14)' }
  return { fg: 'var(--accent-hi)', bg: 'rgba(91,124,246,0.14)' }
}

function IconDownload() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M12 3v13M5 14l7 7 7-7" />
      <path d="M3 21h18" />
    </svg>
  )
}

export default function DocumentCard({
  // Required: the server-relative /uploads/... URL.
  url,
  // Display metadata — falls back to reasonable defaults if missing
  // (e.g. pre-metadata legacy rows).
  name,
  size,
  mime,
  // Tint the card by side of the conversation so `isMine` documents
  // match the blue message bubble, and received ones match the grey.
  isMine,
  // Parent opens FilePreviewModal. When absent we fall back to the
  // old download-on-click behaviour so the card keeps working in
  // contexts that haven't wired preview yet.
  onPreview,
}) {
  const absolute = url?.startsWith('http') ? url : `${BASE_URL}${url || ''}`
  const ext      = extOf(name, mime)
  const palette  = colorForExt(ext)
  const label    = name || 'Файл'
  const sizeStr  = formatSize(size)

  const handleCardClick = () => {
    if (onPreview) {
      onPreview({ url, name, mime, size })
    } else {
      // Legacy path — open in new tab so the browser either renders
      // (PDF / image) or prompts to save. Matches the pre-preview
      // behaviour exactly.
      window.open(absolute, '_blank', 'noopener,noreferrer')
    }
  }

  const handleDownloadClick = (e) => {
    e.stopPropagation()
    downloadFile(url, name).catch(() => { /* toast handled upstream */ })
  }

  return (
    <motion.div
      role="button"
      tabIndex={0}
      onClick={handleCardClick}
      onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); handleCardClick() } }}
      initial={{ opacity: 0, scale: 0.95 }}
      animate={{ opacity: 1, scale: 1 }}
      transition={{ type: 'spring', stiffness: 380, damping: 26 }}
      className="flex items-center gap-3 rounded-xl px-3 py-2.5 transition-colors select-none cursor-pointer"
      style={{
        background: isMine ? 'rgba(255,255,255,0.06)' : 'rgba(255,255,255,0.03)',
        border: `1px solid ${isMine ? 'rgba(255,255,255,0.10)' : 'rgba(255,255,255,0.07)'}`,
        backdropFilter: 'blur(10px)',
        WebkitBackdropFilter: 'blur(10px)',
        color: 'inherit',
        minWidth: 220,
        maxWidth: 320,
      }}
      onMouseEnter={e => { e.currentTarget.style.background = isMine ? 'rgba(255,255,255,0.10)' : 'rgba(255,255,255,0.06)' }}
      onMouseLeave={e => { e.currentTarget.style.background = isMine ? 'rgba(255,255,255,0.06)' : 'rgba(255,255,255,0.03)' }}
    >
      {/* Extension badge — coloured per family, doubles as a visual
          icon so the card reads at a glance. */}
      <span
        className="flex items-center justify-center rounded-xl shrink-0"
        style={{
          width: 42, height: 42,
          background: palette.bg,
          color: palette.fg,
          fontFamily: 'var(--font-ui)',
          fontWeight: 700,
          fontSize: 11,
          letterSpacing: '0.04em',
        }}
      >
        {ext.slice(0, 4)}
      </span>

      <div className="flex-1 min-w-0">
        <p
          className="truncate"
          style={{ color: 'var(--text-1)', fontSize: 13.5, fontWeight: 600 }}
          title={label}
        >
          {label}
        </p>
        <p style={{ color: 'var(--text-3)', fontSize: 11, marginTop: 1 }}>
          {sizeStr ? `${ext} · ${sizeStr}` : ext}
        </p>
      </div>

      <button
        type="button"
        onClick={handleDownloadClick}
        title="Скачать"
        aria-label="Скачать"
        className="flex items-center justify-center rounded-lg shrink-0 transition-colors"
        style={{
          width: 30, height: 30,
          background: isMine ? 'rgba(255,255,255,0.08)' : 'rgba(91,124,246,0.14)',
          color: isMine ? '#fff' : 'var(--accent-hi)',
          border: 'none',
          cursor: 'pointer',
        }}
        onMouseEnter={e => { e.currentTarget.style.background = isMine ? 'rgba(255,255,255,0.14)' : 'rgba(91,124,246,0.24)' }}
        onMouseLeave={e => { e.currentTarget.style.background = isMine ? 'rgba(255,255,255,0.08)' : 'rgba(91,124,246,0.14)' }}
      >
        <IconDownload />
      </button>
    </motion.div>
  )
}
