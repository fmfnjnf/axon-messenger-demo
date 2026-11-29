// ScheduledMessagesModal — shows every pending scheduled message for
// the current chat so the user can review or cancel them before they
// auto-send. Opened by the clock icon that appears in the composer
// when the chat has at least one queued message.
//
// Cancellation is optimistic — the row disappears immediately and we
// reconcile on the server response / socket echo. Failures re-insert
// the row and surface an inline error.

import { useEffect, useMemo, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { ModalShell, IconClose, IconTrash } from './mediaModalShared'
import { apiListScheduled, apiCancelScheduled } from '../api/scheduledMessages'

function formatWhen(iso) {
  const d = new Date(iso)
  const now = new Date()
  const sameDay  = d.toDateString() === now.toDateString()
  const tomorrow = new Date(now); tomorrow.setDate(now.getDate() + 1)
  const isTomorrow = d.toDateString() === tomorrow.toDateString()
  const hh = d.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' })
  if (sameDay)    return `Сегодня в ${hh}`
  if (isTomorrow) return `Завтра в ${hh}`
  const sameYear = d.getFullYear() === now.getFullYear()
  return d.toLocaleDateString('ru-RU', {
    day: 'numeric', month: 'long', ...(sameYear ? {} : { year: 'numeric' }),
  }) + ` в ${hh}`
}

function countdownLabel(iso) {
  const diffMs = new Date(iso).getTime() - Date.now()
  if (diffMs <= 0) return 'уже отправляется…'
  const mins = Math.floor(diffMs / 60000)
  if (mins < 60)       return `через ${mins} мин`
  const hours = Math.floor(mins / 60)
  if (hours < 24)      return `через ${hours} ч`
  const days = Math.floor(hours / 24)
  return `через ${days} дн`
}

function RowIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.85" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="12" cy="12" r="9" />
      <polyline points="12 7 12 12 15.5 14" />
    </svg>
  )
}

export default function ScheduledMessagesModal({ open, chatId, onClose, onChanged }) {
  const [items, setItems]     = useState([])
  const [loading, setLoading] = useState(false)
  const [error, setError]     = useState('')
  const [busyId, setBusyId]   = useState(null)

  useEffect(() => {
    if (!open || !chatId) return
    let alive = true
    setLoading(true)
    setError('')
    apiListScheduled(chatId)
      .then(res => { if (alive) setItems(res.data?.data || []) })
      .catch(err => { if (alive) setError(err?.response?.data?.error || 'Не удалось загрузить') })
      .finally(() => { if (alive) setLoading(false) })
    return () => { alive = false }
  }, [open, chatId])

  const handleCancel = async (item) => {
    if (busyId) return
    setBusyId(item.id)
    const prev = items
    setItems(items.filter(x => x.id !== item.id))      // optimistic
    try {
      await apiCancelScheduled(item.id)
      onChanged?.()
    } catch (err) {
      setItems(prev)                                    // rollback
      setError(err?.response?.data?.error || 'Не удалось отменить')
    } finally {
      setBusyId(null)
    }
  }

  const body = useMemo(() => {
    if (loading && !items.length) {
      return (
        <div className="flex items-center justify-center py-14" style={{ color: 'var(--text-3)' }}>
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
    if (!items.length) {
      return (
        <div className="flex flex-col items-center justify-center py-12 gap-2 text-center">
          <span style={{ fontSize: 30, opacity: 0.55 }}>⏰</span>
          <p style={{ fontSize: 13, color: 'var(--text-2)', fontWeight: 600 }}>Нет отложенных сообщений</p>
          <p style={{ fontSize: 11, color: 'var(--text-3)', maxWidth: 260 }}>
            Долгое нажатие на кнопку отправки откроет меню с пунктом «Отправить позже».
          </p>
        </div>
      )
    }
    return (
      <ul className="flex flex-col gap-1.5 pb-2">
        <AnimatePresence initial={false}>
          {items.map(item => (
            <motion.li
              key={item.id}
              layout
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, x: -18, transition: { duration: 0.18 } }}
              transition={{ type: 'spring', stiffness: 420, damping: 32 }}
              className="rounded-xl px-3 py-2.5"
              style={{
                background: 'rgba(91,124,246,0.06)',
                border: '1px solid rgba(91,124,246,0.18)',
              }}
            >
              <div className="flex items-center gap-2 mb-1.5">
                <span
                  className="flex items-center justify-center rounded-md shrink-0"
                  style={{
                    width: 22, height: 22,
                    background: 'rgba(91,124,246,0.18)',
                    color: 'var(--accent-hi)',
                  }}
                >
                  <RowIcon />
                </span>
                <span style={{ color: 'var(--text-1)', fontSize: 12.5, fontWeight: 600 }}>
                  {formatWhen(item.scheduled_for)}
                </span>
                <span style={{ color: 'var(--text-3)', fontSize: 11, marginLeft: 'auto' }}>
                  {countdownLabel(item.scheduled_for)}
                </span>
              </div>

              <p
                className="pl-7"
                style={{
                  color: 'var(--text-2)',
                  fontSize: 13,
                  lineHeight: 1.45,
                  whiteSpace: 'pre-wrap',
                  wordBreak: 'break-word',
                }}
              >
                {item.content || (item.file_url ? '📎 Вложение' : '—')}
              </p>

              {item.reply_to_message_id && (
                <p className="pl-7 mt-1.5" style={{ color: 'var(--text-3)', fontSize: 11 }}>
                  ↩ Ответ на: {item.reply_sender_name ? `${item.reply_sender_name}: ` : ''}
                  {item.reply_content ? item.reply_content.slice(0, 60) : '—'}
                </p>
              )}

              <div className="flex justify-end mt-2">
                <button
                  type="button"
                  onClick={() => handleCancel(item)}
                  disabled={busyId === item.id}
                  className="flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 transition-colors disabled:opacity-50"
                  style={{
                    background: 'rgba(248,113,113,0.10)',
                    border: '1px solid rgba(248,113,113,0.28)',
                    color: 'var(--danger)',
                    fontSize: 11.5,
                    fontWeight: 600,
                    fontFamily: 'var(--font-ui)',
                  }}
                  onMouseEnter={e => { if (busyId !== item.id) e.currentTarget.style.background = 'rgba(248,113,113,0.18)' }}
                  onMouseLeave={e => { e.currentTarget.style.background = 'rgba(248,113,113,0.10)' }}
                >
                  <IconTrash />
                  {busyId === item.id ? 'Удаляем…' : 'Удалить'}
                </button>
              </div>
            </motion.li>
          ))}
        </AnimatePresence>
      </ul>
    )
  }, [items, loading, busyId])

  if (!open) return null

  return (
    <ModalShell onClose={onClose}>
      <div
        className="flex items-center gap-2 px-3 shrink-0"
        style={{ height: 52, borderBottom: '1px solid var(--border)' }}
      >
        <div style={{ width: 32 }} />
        <p
          className="flex-1 text-center"
          style={{
            color: 'var(--text-1)',
            fontSize: 14,
            fontWeight: 700,
            fontFamily: 'var(--font-display)',
            letterSpacing: '-0.005em',
          }}
        >
          Отложенные сообщения
        </p>
        <button
          type="button"
          onClick={onClose}
          className="w-8 h-8 rounded-lg flex items-center justify-center transition-colors"
          style={{ color: 'var(--text-2)' }}
          onMouseEnter={e => { e.currentTarget.style.background = 'var(--surface-2)'; e.currentTarget.style.color = 'var(--text-1)' }}
          onMouseLeave={e => { e.currentTarget.style.background = 'transparent';     e.currentTarget.style.color = 'var(--text-2)' }}
          aria-label="Закрыть"
        >
          <IconClose />
        </button>
      </div>

      <div className="flex-1 overflow-y-auto px-3 pt-3">
        {error && (
          <p className="px-1 pb-2" style={{ color: 'var(--danger)', fontSize: 12 }}>
            {error}
          </p>
        )}
        {body}
      </div>
    </ModalShell>
  )
}
