// ManageFoldersModal — CRUD surface for Telegram-style chat folders.
//
// Two internal views, swapped via AnimatePresence:
//   • list    — every folder, each row exposes edit + delete; a
//               "Create folder" CTA sits at the top
//   • editor  — name input, emoji picker, and two checkable sections
//               (chats, channels) for membership. Save replaces the
//               folder's member list atomically on the backend.
//
// Reuses ModalShell from mediaModalShared so responsive shell / backdrop
// / portal behaviour matches the rest of the app (bottom-sheet on
// mobile, centred card on desktop).

import { useEffect, useMemo, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { ModalShell, Toast, IconClose, IconTrash, avatarClass, getInitials } from './mediaModalShared'
import { apiCreateFolder, apiUpdateFolder, apiDeleteFolder } from '../api/folders'
import { resolveAvatarUrl } from '../utils/avatar'

const EMOJI_CHOICES = [
  '📁','💼','👥','🎯','⭐','🔔','📌','🎮',
  '🎨','💬','📚','🎵','🏠','✈️','🍕','❤️',
  '🔥','🚀',
]

// ── Icons ──────────────────────────────────────────────────────────────
const IconBack = () => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
    <path d="M15 18l-6-6 6-6" />
  </svg>
)
const IconEdit = () => (
  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.85" strokeLinecap="round" strokeLinejoin="round">
    <path d="M12 20h9" />
    <path d="M16.5 3.5a2.121 2.121 0 013 3L7 19l-4 1 1-4L16.5 3.5z" />
  </svg>
)
const IconCheck = () => (
  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
    <path d="M5 13l4 4L19 7" />
  </svg>
)
const IconPlus = () => (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
    <path d="M12 5v14M5 12h14" />
  </svg>
)
const IconFolder = () => (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
    <path d="M22 19a2 2 0 01-2 2H4a2 2 0 01-2-2V5a2 2 0 012-2h5l2 3h9a2 2 0 012 2v11z" />
  </svg>
)

// ── Small building blocks ──────────────────────────────────────────────

function SectionLabel({ children }) {
  return (
    <div
      className="px-3 pt-4 pb-2"
      style={{
        fontSize: 10,
        fontWeight: 700,
        color: 'var(--text-3)',
        letterSpacing: '0.09em',
        textTransform: 'uppercase',
        fontFamily: 'var(--font-ui)',
      }}
    >
      {children}
    </div>
  )
}

function CheckItem({ selected, avatar, title, subtitle, onToggle }) {
  return (
    <button
      type="button"
      onClick={onToggle}
      className="w-full flex items-center gap-3 rounded-xl px-2.5 py-2 text-left transition-colors"
      style={{
        background: selected ? 'rgba(91,124,246,0.10)' : 'transparent',
        border: `1px solid ${selected ? 'rgba(91,124,246,0.28)' : 'transparent'}`,
        WebkitTapHighlightColor: 'transparent',
      }}
    >
      {avatar}
      <div className="flex-1 min-w-0">
        <p
          className="truncate"
          style={{ color: 'var(--text-1)', fontSize: 13.5, fontWeight: 500 }}
        >
          {title}
        </p>
        {subtitle && (
          <p className="truncate" style={{ color: 'var(--text-3)', fontSize: 11, marginTop: 1 }}>
            {subtitle}
          </p>
        )}
      </div>
      <span
        className="shrink-0 flex items-center justify-center rounded-md"
        style={{
          width: 22,
          height: 22,
          background: selected ? 'var(--accent)' : 'transparent',
          border: `1.5px solid ${selected ? 'var(--accent)' : 'var(--border-md)'}`,
          color: '#fff',
          transition: 'background 140ms ease, border-color 140ms ease',
        }}
      >
        {selected && <IconCheck />}
      </span>
    </button>
  )
}

function RoundAvatar({ name, url, size = 34 }) {
  const klass = avatarClass(name)
  return (
    <div
      className={`flex items-center justify-center text-white font-semibold shrink-0 overflow-hidden rounded-full ${klass}`}
      style={{ width: size, height: size, fontSize: size * 0.36 }}
    >
      {resolveAvatarUrl(url)
        ? <img src={resolveAvatarUrl(url)} alt="" loading="lazy" decoding="async" className="w-full h-full object-cover" />
        : getInitials(name)
      }
    </div>
  )
}

// ── List view ──────────────────────────────────────────────────────────

function FolderListView({ folders, onCreate, onEdit, onDelete, deletingId }) {
  return (
    <motion.div
      key="list"
      initial={{ opacity: 0, x: -12 }}
      animate={{ opacity: 1, x: 0 }}
      exit={{    opacity: 0, x: -12 }}
      transition={{ duration: 0.2 }}
      className="flex flex-col flex-1 min-h-0"
    >
      <div className="px-4 pb-2 pt-1 shrink-0">
        <p style={{ color: 'var(--text-3)', fontSize: 12, lineHeight: 1.5 }}>
          Группируйте чаты и каналы по темам — рабочие, личные, любимые. Папки появятся как вкладки над списком.
        </p>
      </div>

      <div className="px-3 pb-2 shrink-0">
        <motion.button
          type="button"
          onClick={onCreate}
          whileTap={{ scale: 0.985 }}
          className="w-full flex items-center gap-2.5 rounded-xl py-2.5 px-3"
          style={{
            background: 'rgba(91,124,246,0.12)',
            border: '1px solid rgba(91,124,246,0.35)',
            color: 'var(--accent-hi)',
            fontFamily: 'var(--font-ui)',
            fontSize: 13,
            fontWeight: 600,
            WebkitTapHighlightColor: 'transparent',
          }}
        >
          <span
            className="flex items-center justify-center rounded-lg"
            style={{ width: 24, height: 24, background: 'rgba(91,124,246,0.22)' }}
          >
            <IconPlus />
          </span>
          Создать папку
        </motion.button>
      </div>

      <div className="flex-1 overflow-y-auto px-3 pb-4">
        {folders.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-14 gap-2 text-center">
            <span style={{ color: 'var(--text-3)' }}><IconFolder /></span>
            <p style={{ fontSize: 13, color: 'var(--text-2)', fontWeight: 600 }}>Папок ещё нет</p>
            <p style={{ fontSize: 11, color: 'var(--text-3)', maxWidth: 260 }}>
              Создайте первую — она появится как вкладка над списком чатов.
            </p>
          </div>
        ) : (
          <ul className="flex flex-col gap-1.5">
            {folders.map(folder => {
              const chatCount = (folder.chat_ids || []).length
              const chCount   = (folder.channel_ids || []).length
              const summary   = [
                chatCount && `${chatCount} ${pluralize(chatCount, ['чат','чата','чатов'])}`,
                chCount   && `${chCount} ${pluralize(chCount,   ['канал','канала','каналов'])}`,
              ].filter(Boolean).join(' · ') || 'Пусто'
              const deleting = deletingId === folder.id
              return (
                <li
                  key={folder.id}
                  className="flex items-center gap-3 rounded-xl px-2.5 py-2.5"
                  style={{
                    background: 'var(--surface-2)',
                    border: '1px solid rgba(255,255,255,0.05)',
                    opacity: deleting ? 0.5 : 1,
                    transition: 'opacity 150ms ease',
                  }}
                >
                  <span
                    className="flex items-center justify-center rounded-xl shrink-0"
                    style={{
                      width: 38, height: 38,
                      background: folder.color || 'var(--accent-lo)',
                      color: 'var(--accent-hi)',
                      fontSize: 18,
                    }}
                  >
                    {folder.icon || <IconFolder />}
                  </span>
                  <div className="flex-1 min-w-0">
                    <p className="truncate" style={{ color: 'var(--text-1)', fontSize: 13.5, fontWeight: 600 }}>
                      {folder.name}
                    </p>
                    <p className="truncate" style={{ color: 'var(--text-3)', fontSize: 11, marginTop: 1 }}>
                      {summary}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => onEdit(folder)}
                    className="w-8 h-8 rounded-lg flex items-center justify-center transition-colors"
                    style={{ color: 'var(--text-2)', background: 'transparent' }}
                    onMouseEnter={e => { e.currentTarget.style.background = 'var(--surface-3)'; e.currentTarget.style.color = 'var(--accent-hi)' }}
                    onMouseLeave={e => { e.currentTarget.style.background = 'transparent';      e.currentTarget.style.color = 'var(--text-2)' }}
                    aria-label={`Редактировать ${folder.name}`}
                  >
                    <IconEdit />
                  </button>
                  <button
                    type="button"
                    onClick={() => onDelete(folder)}
                    className="w-8 h-8 rounded-lg flex items-center justify-center transition-colors"
                    style={{ color: 'var(--text-2)', background: 'transparent' }}
                    onMouseEnter={e => { e.currentTarget.style.background = 'rgba(248,113,113,0.10)'; e.currentTarget.style.color = 'var(--danger)' }}
                    onMouseLeave={e => { e.currentTarget.style.background = 'transparent';           e.currentTarget.style.color = 'var(--text-2)' }}
                    aria-label={`Удалить ${folder.name}`}
                  >
                    <IconTrash />
                  </button>
                </li>
              )
            })}
          </ul>
        )}
      </div>
    </motion.div>
  )
}

// Trivial Russian pluralisation: receives the count and the three forms
// (for 1 / 2-4 / 5+). Good enough for small counts shown here.
function pluralize(n, forms) {
  const mod10  = n % 10
  const mod100 = n % 100
  if (mod10 === 1 && mod100 !== 11) return forms[0]
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 10 || mod100 >= 20)) return forms[1]
  return forms[2]
}

// ── Editor view ────────────────────────────────────────────────────────

function FolderEditorView({ folder, chats, channels, onBack, onSaved }) {
  const isNew = !folder
  const [name, setName]           = useState(folder?.name || '')
  const [icon, setIcon]           = useState(folder?.icon || '')
  const [selectedChatIds,    setSelectedChatIds]    = useState(() => new Set((folder?.chat_ids    || []).map(Number)))
  const [selectedChannelIds, setSelectedChannelIds] = useState(() => new Set((folder?.channel_ids || []).map(Number)))
  const [saving, setSaving]     = useState(false)
  const [error, setError]       = useState('')
  const nameRef = useRef(null)

  // Focus the name input on open — but only on desktop, so mobile doesn't
  // get a surprise keyboard covering half the sheet.
  useEffect(() => {
    if (typeof window === 'undefined') return
    if (window.matchMedia('(min-width: 768px)').matches) {
      nameRef.current?.focus()
    }
  }, [])

  const toggleChat = (id) => {
    setSelectedChatIds(prev => {
      const next = new Set(prev)
      if (next.has(Number(id))) next.delete(Number(id))
      else next.add(Number(id))
      return next
    })
  }
  const toggleChannel = (id) => {
    setSelectedChannelIds(prev => {
      const next = new Set(prev)
      if (next.has(Number(id))) next.delete(Number(id))
      else next.add(Number(id))
      return next
    })
  }

  const canSave = name.trim().length > 0 && !saving

  const handleSave = async () => {
    if (!canSave) return
    setSaving(true)
    setError('')
    const payload = {
      name: name.trim(),
      icon: icon || null,
      chat_ids:    [...selectedChatIds],
      channel_ids: [...selectedChannelIds],
    }
    try {
      const res = isNew
        ? await apiCreateFolder(payload)
        : await apiUpdateFolder(folder.id, payload)
      onSaved(res.data?.data)
    } catch (err) {
      console.error('save folder error:', err)
      setError(err.response?.data?.error || 'Не удалось сохранить')
      setSaving(false)
    }
  }

  return (
    <motion.div
      key="editor"
      initial={{ opacity: 0, x: 18 }}
      animate={{ opacity: 1, x: 0 }}
      exit={{    opacity: 0, x: 18 }}
      transition={{ duration: 0.2 }}
      className="flex flex-col flex-1 min-h-0"
    >
      {/* ── Name + icon ── */}
      <div className="px-4 pb-1 pt-1 shrink-0">
        <div
          className="flex items-center gap-2.5 rounded-xl px-2 py-2"
          style={{ background: 'var(--surface-2)', border: '1px solid var(--border)' }}
        >
          <span
            className="flex items-center justify-center rounded-lg shrink-0"
            style={{
              width: 36, height: 36,
              background: 'rgba(91,124,246,0.14)',
              fontSize: 18,
              color: 'var(--accent-hi)',
            }}
          >
            {icon || <IconFolder />}
          </span>
          <input
            ref={nameRef}
            type="text"
            value={name}
            onChange={e => setName(e.target.value.slice(0, 64))}
            placeholder="Название папки"
            maxLength={64}
            className="flex-1 bg-transparent outline-none"
            style={{
              color: 'var(--text-1)',
              fontSize: 14,
              fontFamily: 'var(--font-ui)',
              fontWeight: 500,
            }}
          />
        </div>
      </div>

      {/* ── Emoji picker ── */}
      <SectionLabel>Иконка</SectionLabel>
      <div className="px-3 shrink-0">
        <div
          className="grid gap-1"
          style={{ gridTemplateColumns: 'repeat(9, minmax(0, 1fr))' }}
        >
          {EMOJI_CHOICES.map(em => {
            const active = icon === em
            return (
              <button
                key={em}
                type="button"
                onClick={() => setIcon(active ? '' : em)}
                className="aspect-square rounded-lg flex items-center justify-center transition-colors"
                style={{
                  background: active ? 'rgba(91,124,246,0.18)' : 'var(--surface-2)',
                  border: `1px solid ${active ? 'rgba(91,124,246,0.38)' : 'rgba(255,255,255,0.04)'}`,
                  fontSize: 17,
                  WebkitTapHighlightColor: 'transparent',
                }}
                aria-label={`Иконка ${em}`}
              >
                {em}
              </button>
            )
          })}
        </div>
      </div>

      {/* ── Body: scrollable chats + channels ── */}
      <div className="flex-1 overflow-y-auto">
        <SectionLabel>
          Чаты {selectedChatIds.size > 0 && <span style={{ color: 'var(--accent-hi)', marginLeft: 6 }}>· {selectedChatIds.size}</span>}
        </SectionLabel>
        <div className="px-3 flex flex-col gap-1">
          {chats.length === 0 ? (
            <p className="px-3 py-2" style={{ color: 'var(--text-3)', fontSize: 12 }}>
              У вас пока нет чатов.
            </p>
          ) : (
            chats.map(c => {
              const title = c.is_self_chat ? 'Saved Messages' : (c.display_name || c.name || '—')
              const sub = c.is_self_chat
                ? 'Сохранённые сообщения'
                : c.is_dm
                  ? (c.dm_partner_username ? `@${c.dm_partner_username}` : 'Личная переписка')
                  : `${c.member_count || 0} участн.`
              return (
                <CheckItem
                  key={`chat-${c.id}`}
                  selected={selectedChatIds.has(Number(c.id))}
                  onToggle={() => toggleChat(c.id)}
                  avatar={<RoundAvatar name={title} url={c.display_photo} />}
                  title={title}
                  subtitle={sub}
                />
              )
            })
          )}
        </div>

        <SectionLabel>
          Каналы {selectedChannelIds.size > 0 && <span style={{ color: 'var(--accent-hi)', marginLeft: 6 }}>· {selectedChannelIds.size}</span>}
        </SectionLabel>
        <div className="px-3 flex flex-col gap-1 pb-3">
          {channels.length === 0 ? (
            <p className="px-3 py-2" style={{ color: 'var(--text-3)', fontSize: 12 }}>
              Нет подписок на каналы.
            </p>
          ) : (
            channels.map(ch => (
              <CheckItem
                key={`channel-${ch.id}`}
                selected={selectedChannelIds.has(Number(ch.id))}
                onToggle={() => toggleChannel(ch.id)}
                avatar={<RoundAvatar name={ch.name} url={ch.avatar_url} />}
                title={ch.name || '—'}
                subtitle={ch.username ? `@${ch.username}` : null}
              />
            ))
          )}
        </div>
      </div>

      {/* ── Footer: save / cancel ── */}
      <div
        className="px-3 pt-2 pb-3 flex items-center gap-2 shrink-0"
        style={{ borderTop: '1px solid var(--border)', background: 'var(--surface-1)' }}
      >
        <button
          type="button"
          onClick={onBack}
          disabled={saving}
          className="flex-1 rounded-xl py-2.5 transition-colors disabled:opacity-50"
          style={{
            background: 'var(--surface-2)',
            border: '1px solid var(--border-md)',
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
          onClick={handleSave}
          disabled={!canSave}
          whileTap={{ scale: canSave ? 0.97 : 1 }}
          className="flex-1 rounded-xl py-2.5 transition-all disabled:opacity-50"
          style={{
            background: canSave ? 'var(--accent)' : 'var(--surface-3)',
            border: '1px solid transparent',
            color: '#fff',
            fontSize: 13,
            fontWeight: 700,
            fontFamily: 'var(--font-ui)',
            boxShadow: canSave ? '0 8px 20px rgba(91,124,246,0.35)' : 'none',
          }}
        >
          {saving ? 'Сохраняем…' : (isNew ? 'Создать' : 'Сохранить')}
        </motion.button>
      </div>

      {error && (
        <p className="px-4 pb-2" style={{ color: 'var(--danger)', fontSize: 12 }}>
          {error}
        </p>
      )}
    </motion.div>
  )
}

// ── Modal root ─────────────────────────────────────────────────────────

export default function ManageFoldersModal({
  open,
  folders = [],
  chats = [],
  channels = [],
  initialFolder = null,
  onClose,
  onChanged,
}) {
  const [view, setView]         = useState(initialFolder ? 'edit' : 'list')
  const [editing, setEditing]   = useState(initialFolder)
  const [toastMsg, setToastMsg] = useState('')
  const [deletingId, setDeletingId] = useState(null)

  // Reset when modal (re-)opens so a previous editor session doesn't
  // linger on the next open.
  useEffect(() => {
    if (open) {
      setView(initialFolder ? 'edit' : 'list')
      setEditing(initialFolder)
      setToastMsg('')
      setDeletingId(null)
    }
  }, [open, initialFolder])

  const showToast = (msg) => {
    setToastMsg(msg)
    setTimeout(() => setToastMsg(''), 2200)
  }

  const handleCreate = () => { setEditing(null); setView('edit') }
  const handleEdit   = (folder) => { setEditing(folder); setView('edit') }
  const handleBack   = () => { setView('list'); setEditing(null) }

  const handleSaved = (savedFolder) => {
    showToast(editing ? 'Папка обновлена' : 'Папка создана')
    onChanged?.(savedFolder)
    handleBack()
  }

  const handleDelete = async (folder) => {
    // Intentionally no confirmation prompt — destructive but trivially
    // reversible via a new folder. Matches the rest of the app's
    // minimal-friction feel. A toast would cushion this further; we
    // leave that for a future iteration.
    if (!folder?.id) return
    setDeletingId(folder.id)
    try {
      await apiDeleteFolder(folder.id)
      onChanged?.(null, folder.id)
      showToast('Папка удалена')
    } catch (err) {
      console.error('delete folder error:', err)
      showToast('Не удалось удалить')
    } finally {
      setDeletingId(null)
    }
  }

  const header = useMemo(() => (
    <div
      className="flex items-center gap-2 px-3 shrink-0"
      style={{ height: 52, borderBottom: '1px solid var(--border)' }}
    >
      {view === 'edit' ? (
        <button
          type="button"
          onClick={handleBack}
          className="w-8 h-8 rounded-lg flex items-center justify-center transition-colors"
          style={{ color: 'var(--text-2)', background: 'transparent' }}
          onMouseEnter={e => { e.currentTarget.style.background = 'var(--surface-2)'; e.currentTarget.style.color = 'var(--text-1)' }}
          onMouseLeave={e => { e.currentTarget.style.background = 'transparent';     e.currentTarget.style.color = 'var(--text-2)' }}
          aria-label="Назад"
        >
          <IconBack />
        </button>
      ) : <div style={{ width: 32 }} />}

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
        {view === 'edit' ? (editing ? 'Редактировать папку' : 'Новая папка') : 'Папки'}
      </p>

      <button
        type="button"
        onClick={onClose}
        className="w-8 h-8 rounded-lg flex items-center justify-center transition-colors"
        style={{ color: 'var(--text-2)', background: 'transparent' }}
        onMouseEnter={e => { e.currentTarget.style.background = 'var(--surface-2)'; e.currentTarget.style.color = 'var(--text-1)' }}
        onMouseLeave={e => { e.currentTarget.style.background = 'transparent';     e.currentTarget.style.color = 'var(--text-2)' }}
        aria-label="Закрыть"
      >
        <IconClose />
      </button>
    </div>
  ), [view, editing, onClose])

  if (!open) return null

  return (
    <>
      <ModalShell onClose={onClose}>
        {header}
        <AnimatePresence mode="wait" initial={false}>
          {view === 'list'
            ? (
              <FolderListView
                folders={folders}
                deletingId={deletingId}
                onCreate={handleCreate}
                onEdit={handleEdit}
                onDelete={handleDelete}
              />
            )
            : (
              <FolderEditorView
                folder={editing}
                chats={chats}
                channels={channels}
                onBack={handleBack}
                onSaved={handleSaved}
              />
            )
          }
        </AnimatePresence>
      </ModalShell>
      <Toast message={toastMsg} />
    </>
  )
}
