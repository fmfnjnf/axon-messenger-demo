// ForwardModal — "Forward to…" sheet.
//
// Premium redesign: glass surface, Framer-driven entry, staggered list
// reveal, bottom-sheet feel on mobile (safe-area aware). Portal'd so
// it escapes any ancestor stacking context and the backdrop always
// covers the chat view underneath.
//
// Avatars now route through `resolveAvatarUrl` — the raw photo_url /
// display_photo paths stored on chat rows are relative (`/uploads/…`)
// and broke as <img src> without the BASE_URL prefix + legacy
// `/uploads/photo_*` rewrite. See utils/avatar.js for the reasoning.

import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { motion, AnimatePresence } from 'framer-motion'
import { useTranslation } from 'react-i18next'
import { apiForwardMessage } from '../api/messages'
import { resolveAvatarUrl, avatarClass, getInitials } from '../utils/avatar'

function Avatar({ chat, name }) {
  const raw = chat.display_photo !== undefined ? chat.display_photo : chat.photo_url
  const src = resolveAvatarUrl(raw)
  return (
    <div
      className={`w-10 h-10 rounded-full flex items-center justify-center text-white text-xs font-semibold shrink-0 overflow-hidden ${avatarClass(name)}`}
      style={{ boxShadow: '0 2px 6px rgba(0,0,0,0.24)' }}
    >
      {src
        ? <img src={src} alt="" loading="lazy" decoding="async" className="w-full h-full object-cover" />
        : <span style={{ letterSpacing: '0.02em' }}>{getInitials(name)}</span>}
    </div>
  )
}

function IconSearch() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <circle cx="11" cy="11" r="7" />
      <path d="M21 21l-4.3-4.3" />
    </svg>
  )
}
function IconClose() {
  return (
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M6 18L18 6M6 6l12 12" />
    </svg>
  )
}
function IconCheck() {
  return (
    <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <polyline points="5 13 9 17 19 7" />
    </svg>
  )
}
function IconSpinner() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"
      style={{ animation: 'fm-spin 0.9s linear infinite' }}>
      <path d="M21 12a9 9 0 1 1-6.2-8.55" />
      <style>{`@keyframes fm-spin { to { transform: rotate(360deg) } }`}</style>
    </svg>
  )
}

export default function ForwardModal({ messageId, postId, sourceChannelId, chats, onClose }) {
  const { t } = useTranslation()

  const [selected,   setSelected]   = useState(new Set())
  const [forwarding, setForwarding] = useState(false)
  const [sentIds,    setSentIds]    = useState(new Set())
  const [error,      setError]      = useState(null)
  const [search,     setSearch]     = useState('')

  const q = search.trim().toLowerCase()
  const filtered = chats.filter(c =>
    (c.display_name || c.name || '').toLowerCase().includes(q)
  )

  // Esc closes; expected on desktop and a nice touch on iPad keyboards.
  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const toggleChat = (chatId) => {
    if (forwarding || sentIds.size > 0) return
    setSelected(prev => {
      const next = new Set(prev)
      if (next.has(chatId)) next.delete(chatId); else next.add(chatId)
      return next
    })
  }

  const handleConfirm = async () => {
    if (selected.size === 0 || forwarding) return
    setForwarding(true)
    setError(null)

    const basePayload = messageId != null
      ? { message_ids: [messageId] }
      : { post_ids: [postId], source_channel_id: sourceChannelId }

    const results = await Promise.allSettled(
      [...selected].map(chatId =>
        apiForwardMessage({ ...basePayload, target_chat_id: chatId })
          .then(() => ({ chatId, ok: true }))
          .catch(() => ({ chatId, ok: false }))
      )
    )

    const succeeded = new Set(
      results.map(r => r.value).filter(v => v?.ok).map(v => v.chatId)
    )
    const failCount = selected.size - succeeded.size

    setSentIds(succeeded)
    setForwarding(false)

    if (failCount === 0) {
      setTimeout(onClose, 700)
    } else if (succeeded.size === 0) {
      setError(t('message.forwardFailed'))
    } else {
      setError(t('message.forwardPartialFail', { sent: succeeded.size, total: selected.size }))
    }
  }

  const allDone  = sentIds.size > 0 && sentIds.size === selected.size && !error
  const btnLabel = selected.size > 1
    ? t('message.forwardBtnCount', { count: selected.size })
    : t('message.forwardBtn')

  return createPortal(
    <AnimatePresence>
      <motion.div
        key="fwd-backdrop"
        className="fixed inset-0 flex items-end sm:items-center justify-center"
        style={{
          zIndex: 10000,
          background: 'rgba(4,6,12,0.62)',
          backdropFilter: 'blur(14px)',
          WebkitBackdropFilter: 'blur(14px)',
          padding: '12px',
        }}
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        transition={{ duration: 0.18 }}
        onClick={onClose}
      >
        <motion.div
          key="fwd-shell"
          onClick={e => e.stopPropagation()}
          initial={{ opacity: 0, y: 32, scale: 0.96 }}
          animate={{ opacity: 1, y: 0,  scale: 1 }}
          exit={{    opacity: 0, y: 24, scale: 0.97 }}
          transition={{ type: 'spring', stiffness: 340, damping: 30 }}
          className="flex flex-col overflow-hidden"
          style={{
            width: '100%',
            maxWidth: 380,
            height: 'min(520px, calc(100dvh - 24px))',
            borderRadius: 20,
            background: 'linear-gradient(180deg, rgba(22,28,44,0.95) 0%, rgba(14,18,30,0.97) 100%)',
            border: '1px solid rgba(255,255,255,0.09)',
            boxShadow: '0 30px 80px rgba(0,0,0,0.65), inset 0 1px 0 rgba(255,255,255,0.06)',
            marginBottom: 0,
          }}
        >
          {/* Drag-handle dash — pure visual affordance that this is a
              sheet. Hidden on desktop where the modal feels like a card. */}
          <div className="sm:hidden flex justify-center pt-2 pb-1 shrink-0">
            <div style={{ width: 40, height: 4, borderRadius: 2, background: 'rgba(255,255,255,0.14)' }} />
          </div>

          {/* Header */}
          <div
            className="flex items-center justify-between px-5 pt-3 pb-3 shrink-0"
          >
            <div className="flex flex-col">
              <span style={{ fontWeight: 700, fontSize: 15, color: 'var(--text-1)', fontFamily: 'var(--font-display)', letterSpacing: '-0.01em' }}>
                {t('message.forwardTitle')}
              </span>
              {selected.size > 0 && (
                <motion.span
                  key={selected.size}
                  initial={{ opacity: 0, y: -4 }}
                  animate={{ opacity: 1, y: 0 }}
                  style={{ fontSize: 11, color: 'var(--accent-hi)', fontWeight: 600, marginTop: 2 }}
                >
                  {selected.size === 1 ? 'Выбран 1 чат' : `Выбрано ${selected.size} чата(ов)`}
                </motion.span>
              )}
            </div>
            <button
              type="button"
              onClick={onClose}
              className="w-8 h-8 rounded-xl flex items-center justify-center transition-colors"
              style={{
                color: 'var(--text-3)',
                background: 'rgba(255,255,255,0.04)',
                border: '1px solid rgba(255,255,255,0.06)',
              }}
              onMouseEnter={e => { e.currentTarget.style.background = 'rgba(255,255,255,0.10)'; e.currentTarget.style.color = 'var(--text-1)' }}
              onMouseLeave={e => { e.currentTarget.style.background = 'rgba(255,255,255,0.04)'; e.currentTarget.style.color = 'var(--text-3)' }}
              aria-label="Закрыть"
            >
              <IconClose />
            </button>
          </div>

          {/* Search */}
          <div className="px-5 pb-3 shrink-0">
            <div className="relative">
              <span className="absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" style={{ color: 'var(--text-3)' }}>
                <IconSearch />
              </span>
              <input
                type="text"
                value={search}
                onChange={e => setSearch(e.target.value)}
                placeholder={t('message.forwardSearch')}
                className="w-full rounded-xl outline-none text-sm transition-colors"
                style={{
                  background: 'rgba(255,255,255,0.04)',
                  border: '1px solid rgba(255,255,255,0.08)',
                  color: 'var(--text-1)',
                  padding: '10px 12px 10px 34px',
                  fontFamily: 'var(--font-ui)',
                }}
                onFocus={e => { e.currentTarget.style.borderColor = 'var(--accent)'; e.currentTarget.style.boxShadow = '0 0 0 3px var(--accent-lo)' }}
                onBlur={e => { e.currentTarget.style.borderColor = 'rgba(255,255,255,0.08)'; e.currentTarget.style.boxShadow = 'none' }}
              />
            </div>
          </div>

          {/* Error / partial-fail banner */}
          <AnimatePresence>
            {error && (
              <motion.div
                key="fwd-err"
                initial={{ opacity: 0, height: 0 }}
                animate={{ opacity: 1, height: 'auto' }}
                exit={{    opacity: 0, height: 0 }}
                className="shrink-0 overflow-hidden"
              >
                <div
                  className="mx-5 mb-2 px-3 py-2 rounded-lg"
                  style={{
                    background: 'rgba(239,68,68,0.12)',
                    border: '1px solid rgba(239,68,68,0.28)',
                    color: '#fca5a5',
                    fontSize: 12,
                  }}
                >
                  {error}
                </div>
              </motion.div>
            )}
          </AnimatePresence>

          {/* Chat list */}
          <div
            className="flex-1 overflow-y-auto no-scrollbar px-2 pb-2"
            style={{ WebkitOverflowScrolling: 'touch' }}
          >
            {filtered.length === 0 ? (
              <p className="text-center py-10" style={{ color: 'var(--text-3)', fontSize: 13 }}>
                {t('message.forwardNoChats')}
              </p>
            ) : (
              filtered.map((chat, idx) => {
                const name       = chat.display_name || chat.name || 'Chat'
                const isSelected = selected.has(chat.id)
                const isSent     = sentIds.has(chat.id)
                const isFailed   = sentIds.size > 0 && isSelected && !isSent
                const disabled   = forwarding || allDone

                return (
                  <motion.button
                    key={chat.id}
                    type="button"
                    onClick={() => toggleChat(chat.id)}
                    disabled={disabled}
                    initial={{ opacity: 0, x: -6 }}
                    animate={{ opacity: 1, x: 0 }}
                    transition={{ delay: Math.min(idx, 10) * 0.015, duration: 0.18 }}
                    whileTap={!disabled ? { scale: 0.98 } : undefined}
                    className="w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-left transition-colors disabled:cursor-default"
                    style={{
                      background: isSelected && !isSent ? 'rgba(91,124,246,0.14)' : 'transparent',
                      border: '1px solid ' + (isSelected && !isSent ? 'rgba(91,124,246,0.28)' : 'transparent'),
                      marginBottom: 2,
                    }}
                    onMouseEnter={e => { if (!disabled && !isSelected) e.currentTarget.style.background = 'rgba(255,255,255,0.04)' }}
                    onMouseLeave={e => { if (!isSelected) e.currentTarget.style.background = 'transparent' }}
                  >
                    <Avatar chat={chat} name={name} />
                    <span className="flex-1 text-sm font-medium truncate" style={{ color: 'var(--text-1)' }}>
                      {name}
                    </span>

                    {/* Status indicator */}
                    {isSent ? (
                      <motion.div
                        initial={{ scale: 0.5, opacity: 0 }}
                        animate={{ scale: 1, opacity: 1 }}
                        transition={{ type: 'spring', stiffness: 500, damping: 22 }}
                        className="w-5 h-5 rounded-full shrink-0 flex items-center justify-center"
                        style={{ background: 'var(--online, #34d399)' }}
                      >
                        <IconCheck />
                      </motion.div>
                    ) : isFailed ? (
                      <div className="w-5 h-5 rounded-full shrink-0 flex items-center justify-center" style={{ background: 'rgba(239,68,68,0.2)', border: '1px solid rgba(239,68,68,0.5)', color: '#f87171' }}>
                        <IconClose />
                      </div>
                    ) : isSelected ? (
                      <motion.div
                        initial={{ scale: 0.5, opacity: 0 }}
                        animate={{ scale: 1, opacity: 1 }}
                        transition={{ type: 'spring', stiffness: 520, damping: 22 }}
                        className="w-5 h-5 rounded-full shrink-0 flex items-center justify-center"
                        style={{ background: 'var(--accent)', boxShadow: '0 0 0 3px rgba(91,124,246,0.22)' }}
                      >
                        <IconCheck />
                      </motion.div>
                    ) : (
                      <div
                        className="w-5 h-5 rounded-full shrink-0"
                        style={{ border: '1.5px solid rgba(255,255,255,0.18)' }}
                      />
                    )}
                  </motion.button>
                )
              })
            )}
          </div>

          {/* Confirm button */}
          <div
            className="px-4 pt-3 pb-4 shrink-0"
            style={{
              borderTop: '1px solid rgba(255,255,255,0.06)',
              background: 'linear-gradient(180deg, rgba(255,255,255,0) 0%, rgba(255,255,255,0.015) 100%)',
            }}
          >
            <motion.button
              type="button"
              onClick={handleConfirm}
              disabled={selected.size === 0 || forwarding || allDone}
              whileTap={selected.size > 0 && !forwarding ? { scale: 0.98 } : undefined}
              className="w-full py-2.5 rounded-xl text-sm font-semibold text-white transition-opacity disabled:opacity-30 disabled:cursor-default"
              style={{
                background: allDone
                  ? 'var(--online, #34d399)'
                  : 'linear-gradient(180deg, var(--accent) 0%, rgba(91,124,246,0.9) 100%)',
                boxShadow: selected.size > 0 && !forwarding && !allDone
                  ? '0 8px 22px rgba(91,124,246,0.35), inset 0 1px 0 rgba(255,255,255,0.2)'
                  : 'none',
                letterSpacing: '0.01em',
              }}
              onMouseEnter={e => { if (selected.size > 0 && !forwarding) e.currentTarget.style.filter = 'brightness(1.08)' }}
              onMouseLeave={e => { e.currentTarget.style.filter = 'none' }}
            >
              {forwarding ? (
                <span className="flex items-center justify-center gap-2">
                  <IconSpinner />
                  {btnLabel}
                </span>
              ) : allDone ? (
                <span className="flex items-center justify-center gap-2">
                  <IconCheck /> {btnLabel}
                </span>
              ) : btnLabel}
            </motion.button>
          </div>
        </motion.div>
      </motion.div>
    </AnimatePresence>,
    document.body,
  )
}
