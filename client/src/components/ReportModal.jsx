import { useState, useEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { apiCreateReport } from '../api/reports'

// Category list. `priority` flags the high-severity buckets that
// trigger fast-path treatment server-side (lower auto-hide threshold,
// dedicated review queue). They render with a darker red treatment so
// the user understands they aren't a "kind of spam" — they're a
// different escalation lane.
const REASONS = [
  { key: 'csam',          icon: '🛑', priority: true  },
  { key: 'terrorism',     icon: '☠️', priority: true  },
  { key: 'drugs',         icon: '💉', priority: true  },
  { key: 'extremism',     icon: '⚡', priority: true  },
  { key: 'doxxing',       icon: '🔓', priority: true  },
  { key: 'violence',      icon: '🔪', priority: false },
  { key: 'harassment',    icon: '😤', priority: false },
  { key: 'spam',          icon: '🚫', priority: false },
  { key: 'inappropriate', icon: '⚠️', priority: false },
  { key: 'misinformation',icon: '❌', priority: false },
  { key: 'other',         icon: '💬', priority: false },
]

export default function ReportModal({ targetType, targetId, onClose }) {
  const { t } = useTranslation()
  const [selected, setSelected] = useState(null)
  const [note, setNote]         = useState('')
  const [status, setStatus]     = useState('idle') // idle | loading | success | error
  const [errorMsg, setErrorMsg] = useState('')
  const overlayRef = useRef(null)

  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const handleSubmit = async () => {
    if (!selected || status === 'loading') return
    const reason = note.trim()
      ? `${t(`report.reason.${selected}`)}: ${note.trim()}`
      : t(`report.reason.${selected}`)
    setStatus('loading')
    setErrorMsg('')
    try {
      await apiCreateReport(targetType, targetId, reason, selected)
      setStatus('success')
    } catch (err) {
      const msg = err?.response?.data?.error
      setErrorMsg(msg || t('report.error'))
      setStatus('error')
    }
  }

  return (
    <div
      ref={overlayRef}
      onClick={(e) => { if (e.target === overlayRef.current) onClose() }}
      style={{
        position: 'fixed', inset: 0, zIndex: 1000,
        background: 'rgba(0,0,0,0.65)',
        backdropFilter: 'blur(6px)',
        display: 'flex', alignItems: 'center', justifyContent: 'center',
        padding: 20,
        animation: 'reportFadeIn 0.15s ease',
      }}
    >
      <div style={{
        width: 400, maxWidth: '100%',
        background: 'var(--surface-2)',
        border: '1px solid var(--border-md)',
        borderRadius: 16,
        boxShadow: 'var(--shadow-lg)',
        animation: 'reportSlideUp 0.2s cubic-bezier(0.22,1,0.36,1)',
        overflow: 'hidden',
      }}>

        {/* Header */}
        <div style={{
          padding: '18px 20px',
          borderBottom: '1px solid var(--border)',
          display: 'flex', alignItems: 'center', gap: 10,
        }}>
          <div style={{
            width: 32, height: 32, borderRadius: 8,
            background: 'rgba(248,113,113,0.12)',
            border: '1px solid rgba(248,113,113,0.22)',
            display: 'flex', alignItems: 'center', justifyContent: 'center',
            flexShrink: 0,
          }}>
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="var(--danger)" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M4 15s1-1 4-1 5 2 8 2 4-1 4-1V3s-1 1-4 1-5-2-8-2-4 1-4 1z"/>
              <line x1="4" y1="22" x2="4" y2="15"/>
            </svg>
          </div>
          <div style={{ flex: 1 }}>
            <h3 style={{ margin: 0, fontSize: 14, fontWeight: 600, color: 'var(--text-1)', fontFamily: 'var(--font-display)', letterSpacing: '-0.02em' }}>
              {t('report.title')}
            </h3>
            <p style={{ margin: 0, fontSize: 11, color: 'var(--text-3)', marginTop: 1 }}>
              {t('report.subtitle')}
            </p>
          </div>
          <button
            onClick={onClose}
            style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'var(--text-3)', padding: 4, borderRadius: 6, display: 'flex' }}
          >
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>
            </svg>
          </button>
        </div>

        {/* Body */}
        <div style={{ padding: '18px 20px', display: 'flex', flexDirection: 'column', gap: 14 }}>

          {status === 'success' ? (
            <div style={{ textAlign: 'center', padding: '20px 0', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 12 }}>
              <div style={{
                width: 44, height: 44, borderRadius: '50%',
                background: 'rgba(34,197,94,0.12)',
                border: '1px solid rgba(34,197,94,0.25)',
                display: 'flex', alignItems: 'center', justifyContent: 'center',
              }}>
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="var(--online)" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                  <polyline points="20 6 9 17 4 12"/>
                </svg>
              </div>
              <div>
                <p style={{ margin: 0, fontSize: 14, fontWeight: 600, color: 'var(--text-1)' }}>{t('report.successTitle')}</p>
                <p style={{ margin: '4px 0 0', fontSize: 12, color: 'var(--text-3)' }}>{t('report.successDesc')}</p>
              </div>
              <button
                onClick={onClose}
                style={{
                  marginTop: 4,
                  padding: '7px 22px', borderRadius: 9, fontSize: 13, fontWeight: 500,
                  background: 'var(--surface-3)', border: '1px solid var(--border-md)',
                  color: 'var(--text-2)', cursor: 'pointer',
                }}
              >
                {t('report.done')}
              </button>
            </div>
          ) : (
            <>
              <p style={{ margin: 0, fontSize: 12, color: 'var(--text-3)', fontWeight: 500, textTransform: 'uppercase', letterSpacing: '0.05em' }}>
                {t('report.reasonLabel')}
              </p>

              {/* Reason chips. Priority categories render with the
                  fully saturated danger treatment even when not
                  selected so the user reads them as "serious" and not
                  "just another spam variant". The selected state
                  inverts the intensity — selected non-priority gets
                  red highlights, selected priority stays at full
                  opacity to avoid double-shouting. */}
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6 }}>
                {REASONS.map(({ key, icon, priority }) => {
                  const isSelected = selected === key
                  const bg     = isSelected
                    ? (priority ? 'rgba(248,113,113,0.22)' : 'rgba(248,113,113,0.10)')
                    : (priority ? 'rgba(248,113,113,0.06)' : 'var(--surface-3)')
                  const border = isSelected
                    ? (priority ? 'rgba(248,113,113,0.55)' : 'rgba(248,113,113,0.35)')
                    : (priority ? 'rgba(248,113,113,0.30)' : 'var(--border)')
                  const color  = priority || isSelected ? 'var(--danger)' : 'var(--text-2)'
                  return (
                    <button
                      key={key}
                      onClick={() => setSelected(key)}
                      style={{
                        display: 'flex', alignItems: 'center', gap: 7,
                        padding: '8px 12px', borderRadius: 9, cursor: 'pointer',
                        fontSize: 12, fontWeight: isSelected || priority ? 600 : 400,
                        textAlign: 'left',
                        background: bg,
                        border: `1px solid ${border}`,
                        color,
                        transition: 'all 0.13s',
                      }}
                    >
                      <span style={{ fontSize: 13, lineHeight: 1 }}>{icon}</span>
                      {t(`report.reason.${key}`)}
                    </button>
                  )
                })}
              </div>

              {/* Additional note */}
              <textarea
                value={note}
                onChange={e => setNote(e.target.value)}
                placeholder={t('report.notePlaceholder')}
                rows={2}
                style={{
                  width: '100%', boxSizing: 'border-box',
                  background: 'var(--surface-3)',
                  border: '1px solid var(--border-md)',
                  borderRadius: 8, padding: '9px 12px',
                  color: 'var(--text-1)', fontSize: 12,
                  resize: 'vertical', outline: 'none',
                  fontFamily: 'var(--font-ui)',
                  transition: 'border-color 0.15s',
                }}
                onFocus={e => { e.target.style.borderColor = 'var(--accent)' }}
                onBlur={e => { e.target.style.borderColor = 'var(--border-md)' }}
              />

              {status === 'error' && (
                <p style={{ margin: 0, fontSize: 12, color: 'var(--danger)' }}>
                  {errorMsg}
                </p>
              )}

              {/* Actions */}
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 2 }}>
                <button
                  onClick={onClose}
                  style={{
                    padding: '7px 16px', borderRadius: 9, fontSize: 13, fontWeight: 500,
                    background: 'var(--surface-3)', border: '1px solid var(--border-md)',
                    color: 'var(--text-2)', cursor: 'pointer',
                  }}
                >
                  {t('report.cancel')}
                </button>
                <button
                  onClick={handleSubmit}
                  disabled={!selected || status === 'loading'}
                  style={{
                    padding: '7px 18px', borderRadius: 9, fontSize: 13, fontWeight: 600,
                    background: selected ? 'rgba(248,113,113,0.15)' : 'var(--surface-3)',
                    border: `1px solid ${selected ? 'rgba(248,113,113,0.35)' : 'var(--border)'}`,
                    color: selected ? 'var(--danger)' : 'var(--text-3)',
                    cursor: selected && status !== 'loading' ? 'pointer' : 'not-allowed',
                    opacity: status === 'loading' ? 0.6 : 1,
                    transition: 'all 0.13s',
                  }}
                >
                  {status === 'loading' ? '…' : t('report.submit')}
                </button>
              </div>
            </>
          )}
        </div>
      </div>

      <style>{`
        @keyframes reportFadeIn  { from { opacity:0 } to { opacity:1 } }
        @keyframes reportSlideUp { from { opacity:0; transform:translateY(14px) } to { opacity:1; transform:translateY(0) } }
      `}</style>
    </div>
  )
}
