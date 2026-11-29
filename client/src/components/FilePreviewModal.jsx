// FilePreviewModal — in-app preview for message attachments.
//
// Click a DocumentCard → this modal opens and renders content inline
// without forcing a download. Format support:
//
//   image/*              → <img>
//   application/pdf      → <iframe> (browser's native PDF viewer)
//   video/*              → <video controls>
//   audio/*              → <audio controls>
//   text/* + common code → fetched as text, shown in <pre>
//   everything else      → "preview unavailable" fallback + download CTA
//
// Files are behind /api/files/:filename (auth-gated), so we reuse
// useFileBlob to fetch the bytes as an authenticated blob and hand
// the blob URL to whatever element we're rendering. iframe/embed
// can't pass JWT headers on its own — the blob-URL indirection is
// what makes auth-gated preview work at all.

import { useEffect, useRef, useState } from 'react'
import { motion, AnimatePresence } from 'framer-motion'
import { createPortal } from 'react-dom'
import { useFileBlob } from '../hooks/useFileBlob'
import { downloadFile } from '../api/files'
import { formatSize, extOf } from './DocumentCard'

// Extensions we render as plain text even when the MIME is generic
// (application/octet-stream, or missing). Keep the list conservative —
// anything we try to render but can't decode shows as mojibake.
const TEXT_EXTS = new Set([
  'txt', 'md', 'markdown', 'log', 'csv', 'tsv',
  'json', 'xml', 'yaml', 'yml', 'ini', 'toml', 'conf',
  'js', 'jsx', 'ts', 'tsx', 'mjs', 'cjs',
  'py', 'rb', 'go', 'rs', 'java', 'kt', 'swift',
  'c', 'cc', 'cpp', 'h', 'hpp', 'cs',
  'html', 'htm', 'css', 'scss', 'sass', 'less',
  'sh', 'bash', 'zsh', 'fish', 'ps1',
  'sql', 'env', 'gitignore', 'dockerfile',
])

// Cap text preview at 500 KB so a pathological log file doesn't hang
// the renderer. Server still delivers the full blob for download.
const TEXT_PREVIEW_MAX_BYTES = 500 * 1024

function kindFor(mime, name) {
  const m = String(mime || '').toLowerCase()
  const ext = extOf(name, mime).toLowerCase()
  if (m.startsWith('image/')) return 'image'
  if (m.startsWith('video/')) return 'video'
  if (m.startsWith('audio/')) return 'audio'
  if (m === 'application/pdf' || ext === 'pdf') return 'pdf'
  if (m.startsWith('text/') || TEXT_EXTS.has(ext)) return 'text'
  return 'unknown'
}

function IconClose() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M6 18L18 6M6 6l12 12" />
    </svg>
  )
}
function IconDownload() {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M12 3v13M5 14l7 7 7-7" />
      <path d="M3 21h18" />
    </svg>
  )
}
function IconBlock() {
  return (
    <svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="12" cy="12" r="9" />
      <path d="M4.9 4.9l14.2 14.2" />
    </svg>
  )
}

function Spinner() {
  return (
    <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" style={{ animation: 'fpm-spin 0.9s linear infinite' }}>
      <path d="M21 12a9 9 0 1 1-6.2-8.55" />
      <style>{`@keyframes fpm-spin { to { transform: rotate(360deg) } }`}</style>
    </svg>
  )
}

export default function FilePreviewModal({ url, name, mime, size, onClose }) {
  const { blobUrl, loading, error } = useFileBlob(url)
  const kind = kindFor(mime, name)
  const [textBody, setTextBody]     = useState(null)
  const [textTrunc, setTextTrunc]   = useState(false)
  const [textError, setTextError]   = useState(false)
  const modalRef = useRef(null)

  // Text files: once the blob URL is ready, fetch it as text so we
  // can drop it into <pre>. We do this instead of rendering via
  // <iframe> because iframe text rendering is inconsistent across
  // browsers and loses our dark-theme styling.
  useEffect(() => {
    if (kind !== 'text' || !blobUrl) return
    let aborted = false
    fetch(blobUrl)
      .then(r => r.blob())
      .then(b => {
        const sliced = b.size > TEXT_PREVIEW_MAX_BYTES
          ? b.slice(0, TEXT_PREVIEW_MAX_BYTES)
          : b
        if (b.size > TEXT_PREVIEW_MAX_BYTES) setTextTrunc(true)
        return sliced.text()
      })
      .then(t => { if (!aborted) setTextBody(t) })
      .catch(() => { if (!aborted) setTextError(true) })
    return () => { aborted = true }
  }, [blobUrl, kind])

  // ESC to close — standard modal keybinding. Focus guard isn't
  // strict (users can still click through if they tab out) because
  // the preview is read-only, not a trap for focus-critical work.
  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const handleDownload = (e) => {
    e.stopPropagation()
    downloadFile(url, name).catch(() => { /* toast? */ })
  }

  const body = (() => {
    if (loading || !blobUrl) {
      return (
        <div className="flex flex-col items-center justify-center gap-3" style={{ color: 'var(--text-3)' }}>
          <Spinner />
          <span style={{ fontSize: 13 }}>Загрузка…</span>
        </div>
      )
    }
    if (error) {
      return (
        <div className="flex flex-col items-center justify-center gap-3" style={{ color: 'var(--danger, #f87171)' }}>
          <IconBlock />
          <span style={{ fontSize: 13 }}>Не удалось загрузить файл</span>
        </div>
      )
    }

    switch (kind) {
      case 'image':
        return (
          <img
            src={blobUrl}
            alt={name || 'preview'}
            style={{ maxWidth: '100%', maxHeight: '100%', objectFit: 'contain', borderRadius: 8, boxShadow: '0 8px 40px rgba(0,0,0,0.5)' }}
          />
        )
      case 'pdf':
        return (
          <iframe
            src={blobUrl}
            title={name || 'PDF preview'}
            style={{ width: '100%', height: '100%', border: 'none', borderRadius: 8, background: '#fff' }}
          />
        )
      case 'video':
        return (
          <video
            // iOS Safari renders a gray placeholder for `<video>` until
            // the user taps it. `#t=0.1` plus an imperative
            // `currentTime = 0.1` on metadata load forces the decoder
            // to paint the frame at 0.1s, so the preview shows up
            // immediately instead of after the first tap. `playsInline`
            // is required for the seek to actually render in the
            // bubble (otherwise iOS may try to fullscreen the player).
            src={blobUrl ? `${blobUrl}#t=0.1` : undefined}
            controls
            autoPlay={false}
            preload="metadata"
            playsInline
            onLoadedMetadata={(e) => {
              try { e.currentTarget.currentTime = 0.1 } catch { /* element gone */ }
            }}
            style={{ maxWidth: '100%', maxHeight: '100%', borderRadius: 8, background: '#000' }}
          />
        )
      case 'audio':
        return (
          <div className="flex flex-col items-center gap-4" style={{ width: '100%', maxWidth: 480 }}>
            <div
              className="flex items-center justify-center rounded-2xl"
              style={{ width: 120, height: 120, background: 'rgba(91,124,246,0.16)', color: 'var(--accent-hi)' }}
            >
              <svg width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                <path d="M9 18V5l12-2v13" />
                <circle cx="6" cy="18" r="3" />
                <circle cx="18" cy="16" r="3" />
              </svg>
            </div>
            <audio src={blobUrl} controls style={{ width: '100%' }} />
          </div>
        )
      case 'text':
        if (textError) {
          return (
            <div className="flex flex-col items-center justify-center gap-3" style={{ color: 'var(--danger, #f87171)' }}>
              <IconBlock />
              <span style={{ fontSize: 13 }}>Не удалось прочитать текст</span>
            </div>
          )
        }
        if (textBody === null) {
          return (
            <div className="flex flex-col items-center justify-center gap-3" style={{ color: 'var(--text-3)' }}>
              <Spinner />
            </div>
          )
        }
        return (
          <div
            className="w-full h-full overflow-auto rounded-lg"
            style={{
              background: 'rgba(0,0,0,0.35)',
              border: '1px solid rgba(255,255,255,0.08)',
              padding: 16,
            }}
          >
            <pre style={{
              margin: 0,
              fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
              fontSize: 13,
              lineHeight: 1.55,
              color: 'var(--text-1)',
              whiteSpace: 'pre-wrap',
              wordBreak: 'break-word',
            }}>
              {textBody}
            </pre>
            {textTrunc && (
              <div style={{ marginTop: 12, fontSize: 12, color: 'var(--text-3)', textAlign: 'center' }}>
                Показаны первые {Math.round(TEXT_PREVIEW_MAX_BYTES / 1024)} КБ.{' '}
                <button
                  type="button"
                  onClick={handleDownload}
                  style={{ color: 'var(--accent-hi)', textDecoration: 'underline', background: 'none', border: 'none', cursor: 'pointer', padding: 0 }}
                >
                  Скачать целиком
                </button>
              </div>
            )}
          </div>
        )
      default:
        return (
          <div className="flex flex-col items-center justify-center gap-4 text-center" style={{ color: 'var(--text-3)', maxWidth: 320 }}>
            <IconBlock />
            <div>
              <p style={{ color: 'var(--text-1)', fontSize: 15, fontWeight: 600, marginBottom: 4 }}>
                Предпросмотр недоступен
              </p>
              <p style={{ fontSize: 13 }}>
                Для этого типа файла нет встроенного просмотра. Скачайте, чтобы открыть в нужном приложении.
              </p>
            </div>
            <button
              type="button"
              onClick={handleDownload}
              className="flex items-center gap-2 rounded-xl px-4 py-2.5 text-sm font-semibold text-white transition-opacity"
              style={{ background: 'var(--accent)', boxShadow: '0 6px 20px var(--accent-glow)' }}
              onMouseEnter={e => { e.currentTarget.style.opacity = 0.9 }}
              onMouseLeave={e => { e.currentTarget.style.opacity = 1 }}
            >
              <IconDownload />
              Скачать
            </button>
          </div>
        )
    }
  })()

  const sizeStr = formatSize(size)

  return createPortal(
    <AnimatePresence>
      <motion.div
        key="fpm-backdrop"
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        transition={{ duration: 0.18 }}
        onMouseDown={(e) => { if (e.target === e.currentTarget) onClose() }}
        className="fixed inset-0 flex items-center justify-center"
        style={{
          zIndex: 9999,
          background: 'rgba(4,7,14,0.82)',
          backdropFilter: 'blur(14px)',
          WebkitBackdropFilter: 'blur(14px)',
          padding: 16,
        }}
      >
        <motion.div
          ref={modalRef}
          key="fpm-shell"
          initial={{ opacity: 0, scale: 0.96, y: 10 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          exit={{ opacity: 0, scale: 0.96, y: 10 }}
          transition={{ type: 'spring', stiffness: 320, damping: 28 }}
          className="flex flex-col rounded-2xl overflow-hidden"
          style={{
            width: '100%',
            maxWidth: 1100,
            height: '100%',
            maxHeight: 820,
            background: 'var(--surface-1)',
            border: '1px solid var(--border-md)',
            boxShadow: '0 24px 64px rgba(0,0,0,0.6)',
          }}
        >
          {/* Header — filename + size + toolbar */}
          <div
            className="flex items-center gap-3 px-4 py-3 shrink-0"
            style={{ borderBottom: '1px solid var(--border)', background: 'var(--surface-2)' }}
          >
            <div className="flex-1 min-w-0">
              <p className="truncate" title={name} style={{ color: 'var(--text-1)', fontSize: 14, fontWeight: 600, lineHeight: 1.3 }}>
                {name || 'Файл'}
              </p>
              {sizeStr && (
                <p style={{ color: 'var(--text-3)', fontSize: 11, marginTop: 1 }}>{sizeStr}</p>
              )}
            </div>
            <button
              type="button"
              onClick={handleDownload}
              title="Скачать"
              className="flex items-center justify-center w-9 h-9 rounded-lg transition-colors"
              style={{ color: 'var(--text-2)', background: 'transparent' }}
              onMouseEnter={e => { e.currentTarget.style.background = 'var(--surface-3)' }}
              onMouseLeave={e => { e.currentTarget.style.background = 'transparent' }}
            >
              <IconDownload />
            </button>
            <button
              type="button"
              onClick={onClose}
              title="Закрыть (Esc)"
              className="flex items-center justify-center w-9 h-9 rounded-lg transition-colors"
              style={{ color: 'var(--text-2)', background: 'transparent' }}
              onMouseEnter={e => { e.currentTarget.style.background = 'var(--surface-3)' }}
              onMouseLeave={e => { e.currentTarget.style.background = 'transparent' }}
            >
              <IconClose />
            </button>
          </div>

          {/* Preview body */}
          <div
            className="flex-1 min-h-0 flex items-center justify-center p-4"
            style={{ background: 'var(--surface-0, #05080f)' }}
          >
            {body}
          </div>
        </motion.div>
      </motion.div>
    </AnimatePresence>,
    document.body,
  )
}
