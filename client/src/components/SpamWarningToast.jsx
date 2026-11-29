import { useEffect, useState } from 'react'

const WARN_AUTO_DISMISS_MS = 4000

/**
 * Animated toast for spam_warning and user_muted events.
 *
 * Props:
 *   warning  – { message, severity, duration_minutes? } | null
 *   onClose  – called after the close animation finishes
 */
export default function SpamWarningToast({ warning, onClose }) {
  const [visible, setVisible] = useState(false)

  useEffect(() => {
    if (!warning) {
      setVisible(false)
      return
    }

    setVisible(true)

    // Warnings auto-dismiss; mutes and errors stay until closed manually.
    // Errors are sticky so the user has time to read the diagnostic text
    // (HTTP status, blob size, MIME) and screenshot it for debugging.
    if (warning.severity !== 'mute' && warning.severity !== 'error') {
      const t = setTimeout(() => {
        setVisible(false)
        setTimeout(onClose, 300)
      }, WARN_AUTO_DISMISS_MS)
      return () => clearTimeout(t)
    }
  }, [warning]) // eslint-disable-line react-hooks/exhaustive-deps

  if (!warning) return null

  const isMute  = warning.severity === 'mute'
  const isError = warning.severity === 'error'
  const accent  = (isMute || isError) ? '#ef4444' : '#f59e0b'

  const handleClose = () => {
    setVisible(false)
    setTimeout(onClose, 300)
  }

  return (
    <div
      style={{
        position:   'fixed',
        bottom:     80,
        left:       '50%',
        transform:  `translateX(-50%) translateY(${visible ? 0 : 14}px)`,
        opacity:    visible ? 1 : 0,
        transition: 'opacity 0.25s ease, transform 0.25s ease',
        zIndex:     50,
        pointerEvents: visible ? 'auto' : 'none',
        maxWidth:   400,
        width:      'calc(100% - 32px)',
      }}
    >
      <div
        className="flex items-start gap-3 rounded-2xl px-4 py-3"
        style={{
          background:  (isMute || isError) ? 'rgba(26,10,10,0.97)' : 'rgba(26,18,0,0.97)',
          border:      `1px solid ${accent}55`,
          boxShadow:   `0 8px 32px ${(isMute || isError) ? 'rgba(239,68,68,0.3)' : 'rgba(245,158,11,0.25)'}`,
          backdropFilter: 'blur(12px)',
        }}
      >
        {/* Icon */}
        <div className="shrink-0 mt-0.5">
          {isMute ? (
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke={accent} strokeWidth="2">
              <path strokeLinecap="round" strokeLinejoin="round"
                d="M18.364 18.364A9 9 0 005.636 5.636m12.728 12.728A9 9 0 015.636 5.636m12.728 12.728L5.636 5.636" />
            </svg>
          ) : isError ? (
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke={accent} strokeWidth="2">
              <circle cx="12" cy="12" r="9" />
              <path strokeLinecap="round" strokeLinejoin="round" d="M12 8v4m0 4h.01" />
            </svg>
          ) : (
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke={accent} strokeWidth="2">
              <path strokeLinecap="round" strokeLinejoin="round"
                d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
            </svg>
          )}
        </div>

        {/* Text */}
        <div className="flex-1 min-w-0">
          <p className="text-sm font-semibold" style={{ color: accent, lineHeight: 1.3 }}>
            {isMute ? 'You have been muted' : isError ? 'Не удалось отправить' : 'Slow down!'}
          </p>
          <p className="text-xs mt-0.5" style={{ color: 'rgba(255,255,255,0.6)', lineHeight: 1.4, whiteSpace: 'pre-line' }}>
            {warning.message}
          </p>
          {isMute && warning.duration_minutes && (
            <p className="text-xs mt-1" style={{ color: 'rgba(255,255,255,0.35)' }}>
              Muted for {warning.duration_minutes} minute{warning.duration_minutes !== 1 ? 's' : ''}
            </p>
          )}
        </div>

        {/* Close button — only on dismissible toasts (mutes auto-clear
            based on server-set expiry) */}
        {!isMute && (
          <button
            onClick={handleClose}
            className="shrink-0 w-5 h-5 rounded-full flex items-center justify-center"
            style={{ color: 'rgba(255,255,255,0.35)' }}
          >
            <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3">
              <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        )}
      </div>
    </div>
  )
}
