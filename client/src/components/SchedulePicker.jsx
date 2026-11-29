// SchedulePicker — glassmorphic "Send later" datetime picker.
//
// Triggered from the composer's long-press menu. Shows four natural-
// language presets (the common cases) plus a native date/time pair for
// precise control. Hands the chosen ISO timestamp back via onConfirm.
//
// ModalShell brings the responsive shell, backdrop, and portal; this
// file owns the content, presets math, and the confirm flow.

import { useMemo, useState } from 'react'
import { motion } from 'framer-motion'
import { ModalShell, IconClose } from './mediaModalShared'

// ── Preset math ────────────────────────────────────────────────────────
// All presets snap to the nearest minute and are defined relative to
// `now` at open time. "Вечером" skips to tomorrow if it already passed.

function fmtWeekday(d) {
  return d.toLocaleDateString('ru-RU', { weekday: 'long' })
}

function buildPresets(now) {
  const roundMinute = (d) => { const x = new Date(d); x.setSeconds(0, 0); return x }

  const plusOneHour = roundMinute(new Date(now.getTime() + 60 * 60 * 1000))

  const tonight = new Date(now); tonight.setHours(20, 0, 0, 0)
  if (tonight.getTime() <= now.getTime() + 30 * 60 * 1000) {
    tonight.setDate(tonight.getDate() + 1)
  }

  const tomorrowMorning = new Date(now)
  tomorrowMorning.setDate(tomorrowMorning.getDate() + 1)
  tomorrowMorning.setHours(9, 0, 0, 0)

  // Next Monday at 09:00. If today is Monday after 09:00, advance a week.
  const nextMonday = new Date(now)
  const daysUntilMon = (1 + 7 - nextMonday.getDay()) % 7
  nextMonday.setDate(
    nextMonday.getDate() + (daysUntilMon === 0 && nextMonday.getHours() >= 9 ? 7 : daysUntilMon)
  )
  nextMonday.setHours(9, 0, 0, 0)

  return [
    { id: 'hour',    label: 'Через час',         hint: plusOneHour.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' }), at: plusOneHour },
    { id: 'tonight', label: 'Вечером',           hint: tonight.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' }), at: tonight },
    { id: 'tmrw',    label: 'Завтра утром',      hint: '09:00',                                                                     at: tomorrowMorning },
    { id: 'mon',     label: `В ${fmtWeekday(nextMonday)}`, hint: '09:00',                                                           at: nextMonday },
  ]
}

// HTML datetime-local expects YYYY-MM-DDTHH:MM in LOCAL time. Build it
// by hand instead of .toISOString() (which returns UTC) so the input
// reflects what the user typed.
function toLocalInputValue(date) {
  const pad = (n) => String(n).padStart(2, '0')
  return (
    `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}` +
    `T${pad(date.getHours())}:${pad(date.getMinutes())}`
  )
}

// Earliest pickable time — 1 minute from now so users don't accidentally
// schedule something in the past that the server's MIN_LEAD_SECONDS
// would reject anyway.
function minInputValue() {
  const d = new Date(Date.now() + 60 * 1000)
  return toLocalInputValue(d)
}

// ── Icons ──────────────────────────────────────────────────────────────

const IconClock = () => (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
    <circle cx="12" cy="12" r="9" />
    <polyline points="12 7 12 12 15.5 14" />
  </svg>
)

const IconBolt = () => (
  <svg width="11" height="11" viewBox="0 0 24 24" fill="currentColor">
    <path d="M13 2L4.5 14h6L9 22l10-13h-6z" />
  </svg>
)

// ── Component ──────────────────────────────────────────────────────────

export default function SchedulePicker({ open, onClose, onConfirm, initialPreview }) {
  const [openedAt]  = useState(() => new Date())
  const presets     = useMemo(() => buildPresets(openedAt), [openedAt])
  const [selected,   setSelected]   = useState(presets[0].id)
  const [customISO,  setCustomISO]  = useState(() => toLocalInputValue(presets[0].at))
  const [mode,       setMode]       = useState('preset') // 'preset' | 'custom'
  const [submitting, setSubmitting] = useState(false)
  const [error,      setError]      = useState('')

  if (!open) return null

  const selectedDate = (() => {
    if (mode === 'custom') {
      const d = new Date(customISO)
      return Number.isNaN(d.getTime()) ? null : d
    }
    return presets.find(p => p.id === selected)?.at || null
  })()

  const canSubmit = selectedDate && selectedDate.getTime() > Date.now() + 30 * 1000 && !submitting

  const handleConfirm = async () => {
    if (!canSubmit) {
      setError('Время должно быть хотя бы через 30 секунд')
      return
    }
    setSubmitting(true)
    setError('')
    try {
      await onConfirm(selectedDate)
    } catch (err) {
      setError(err?.response?.data?.error || 'Не удалось запланировать')
      setSubmitting(false)
    }
  }

  return (
    <ModalShell onClose={onClose}>
      {/* Header */}
      <div
        className="flex items-center gap-3 px-4 shrink-0"
        style={{ height: 56, borderBottom: '1px solid rgba(255,255,255,0.06)' }}
      >
        <span
          className="flex items-center justify-center rounded-xl shrink-0"
          style={{
            width: 34, height: 34,
            background: 'rgba(91,124,246,0.14)',
            color: 'var(--accent-hi)',
            boxShadow: 'inset 0 0 0 1px rgba(91,124,246,0.22)',
          }}
        >
          <IconClock />
        </span>
        <div className="flex-1 min-w-0">
          <p
            className="truncate"
            style={{
              color: 'var(--text-1)',
              fontSize: 15,
              fontWeight: 600,
              fontFamily: 'var(--font-display)',
              letterSpacing: '-0.005em',
            }}
          >
            Отправить позже
          </p>
          <p style={{ color: 'var(--text-3)', fontSize: 11, marginTop: 1 }}>
            Сообщение уйдёт автоматически в назначенное время.
          </p>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="w-8 h-8 rounded-lg flex items-center justify-center transition-colors"
          style={{ color: 'var(--text-2)' }}
          onMouseEnter={e => { e.currentTarget.style.background = 'rgba(255,255,255,0.05)'; e.currentTarget.style.color = 'var(--text-1)' }}
          onMouseLeave={e => { e.currentTarget.style.background = 'transparent';            e.currentTarget.style.color = 'var(--text-2)' }}
          aria-label="Закрыть"
        >
          <IconClose />
        </button>
      </div>

      {/* Optional message preview — lets the user verify they're scheduling the right text. */}
      {initialPreview && (
        <div className="px-4 pt-3 shrink-0">
          <div
            className="rounded-xl px-3 py-2"
            style={{
              background: 'rgba(91,124,246,0.08)',
              border: '1px solid rgba(91,124,246,0.22)',
              color: 'var(--text-2)',
              fontSize: 12,
              lineHeight: 1.5,
              maxHeight: 68,
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'pre-wrap',
            }}
          >
            {initialPreview.length > 220 ? `${initialPreview.slice(0, 220)}…` : initialPreview}
          </div>
        </div>
      )}

      {/* Preset / custom switch */}
      <div className="px-4 pt-3 pb-2 shrink-0">
        <div
          className="flex rounded-xl p-0.5"
          style={{ background: 'rgba(255,255,255,0.04)', border: '1px solid rgba(255,255,255,0.06)' }}
        >
          {[{ id: 'preset', label: 'Быстро' }, { id: 'custom', label: 'Точно' }].map(opt => {
            const active = mode === opt.id
            return (
              <button
                key={opt.id}
                type="button"
                onClick={() => setMode(opt.id)}
                className="relative flex-1 py-2 text-sm transition-colors"
                style={{
                  color: active ? 'var(--text-1)' : 'var(--text-3)',
                  fontWeight: active ? 600 : 500,
                  fontFamily: 'var(--font-ui)',
                  background: 'transparent',
                  WebkitTapHighlightColor: 'transparent',
                }}
              >
                {opt.label}
                {active && (
                  <motion.span
                    layoutId="sched-mode-indicator"
                    transition={{ type: 'spring', stiffness: 460, damping: 32 }}
                    style={{
                      position: 'absolute', inset: 0,
                      borderRadius: 10,
                      background: 'rgba(91,124,246,0.14)',
                      border: '1px solid rgba(91,124,246,0.32)',
                      zIndex: -1,
                    }}
                  />
                )}
              </button>
            )
          })}
        </div>
      </div>

      {/* Body — presets OR custom */}
      <div className="flex-1 overflow-y-auto px-4 pb-3">
        {mode === 'preset' ? (
          <div className="flex flex-col gap-1.5">
            {presets.map(p => {
              const active = selected === p.id
              return (
                <motion.button
                  key={p.id}
                  type="button"
                  onClick={() => setSelected(p.id)}
                  whileTap={{ scale: 0.985 }}
                  className="w-full flex items-center gap-3 rounded-xl px-3 py-3 text-left transition-colors"
                  style={{
                    background: active ? 'rgba(91,124,246,0.12)' : 'rgba(255,255,255,0.03)',
                    border: `1px solid ${active ? 'rgba(91,124,246,0.36)' : 'rgba(255,255,255,0.05)'}`,
                    boxShadow: active ? '0 0 22px rgba(91,124,246,0.12)' : 'none',
                    WebkitTapHighlightColor: 'transparent',
                  }}
                >
                  <span
                    className="flex items-center justify-center rounded-lg shrink-0"
                    style={{
                      width: 32, height: 32,
                      background: active ? 'rgba(91,124,246,0.24)' : 'rgba(255,255,255,0.04)',
                      color: active ? 'var(--accent-hi)' : 'var(--text-3)',
                    }}
                  >
                    <IconBolt />
                  </span>
                  <div className="flex-1 min-w-0">
                    <p style={{ color: 'var(--text-1)', fontSize: 13, fontWeight: 600 }}>
                      {p.label}
                    </p>
                    <p style={{ color: 'var(--text-3)', fontSize: 11, marginTop: 1 }}>
                      {p.at.toLocaleDateString('ru-RU', { day: 'numeric', month: 'short' })} · {p.hint}
                    </p>
                  </div>
                  <span
                    className="shrink-0 flex items-center justify-center rounded-md"
                    style={{
                      width: 18, height: 18,
                      background: active ? 'var(--accent)' : 'transparent',
                      border: `1.5px solid ${active ? 'var(--accent)' : 'rgba(255,255,255,0.14)'}`,
                      color: '#fff',
                      transition: 'background 140ms ease',
                    }}
                  >
                    {active && (
                      <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
                        <polyline points="5 13 9 17 19 7" />
                      </svg>
                    )}
                  </span>
                </motion.button>
              )
            })}
          </div>
        ) : (
          <div className="flex flex-col gap-3 pt-1">
            <label className="flex flex-col gap-1.5">
              <span style={{ fontSize: 10, fontWeight: 700, color: 'var(--text-3)', letterSpacing: '0.09em', textTransform: 'uppercase' }}>
                Дата и время
              </span>
              <input
                type="datetime-local"
                value={customISO}
                min={minInputValue()}
                onChange={e => setCustomISO(e.target.value)}
                className="rounded-xl outline-none"
                style={{
                  background: 'rgba(255,255,255,0.03)',
                  border: '1px solid rgba(91,124,246,0.24)',
                  color: 'var(--text-1)',
                  fontSize: 14,
                  padding: '12px 14px',
                  fontFamily: 'var(--font-ui)',
                  colorScheme: 'dark',
                }}
              />
            </label>
            {selectedDate && (
              <p
                className="rounded-xl px-3 py-2.5"
                style={{
                  background: 'rgba(91,124,246,0.08)',
                  border: '1px solid rgba(91,124,246,0.22)',
                  color: 'var(--text-2)',
                  fontSize: 12,
                }}
              >
                Уйдёт {selectedDate.toLocaleString('ru-RU', {
                  weekday: 'long', day: 'numeric', month: 'long',
                  hour: '2-digit', minute: '2-digit',
                })}
              </p>
            )}
          </div>
        )}
      </div>

      {/* Footer — actions + error */}
      {error && (
        <p className="px-4 pb-1 shrink-0" style={{ color: 'var(--danger)', fontSize: 12 }}>
          {error}
        </p>
      )}
      <div
        className="px-3 pt-2 flex items-center gap-2 shrink-0"
        style={{
          borderTop: '1px solid rgba(255,255,255,0.06)',
          paddingBottom: 12,
          background: 'rgba(5,7,14,0.3)',
        }}
      >
        <button
          type="button"
          onClick={onClose}
          disabled={submitting}
          className="flex-1 rounded-xl py-2.5 transition-colors disabled:opacity-50"
          style={{
            background: 'rgba(255,255,255,0.03)',
            border: '1px solid rgba(255,255,255,0.08)',
            color: 'var(--text-2)',
            fontSize: 13,
            fontWeight: 600,
            fontFamily: 'var(--font-ui)',
          }}
        >
          Отмена
        </button>
        <motion.button
          type="button"
          onClick={handleConfirm}
          disabled={!canSubmit}
          whileTap={{ scale: canSubmit ? 0.97 : 1 }}
          className="flex-1 rounded-xl py-2.5 disabled:opacity-50"
          style={{
            background: canSubmit ? 'var(--accent)' : 'var(--surface-3)',
            border: '1px solid transparent',
            color: '#fff',
            fontSize: 13,
            fontWeight: 700,
            fontFamily: 'var(--font-ui)',
            boxShadow: canSubmit ? '0 8px 22px rgba(91,124,246,0.38)' : 'none',
          }}
        >
          {submitting ? 'Планируем…' : 'Запланировать'}
        </motion.button>
      </div>
    </ModalShell>
  )
}
