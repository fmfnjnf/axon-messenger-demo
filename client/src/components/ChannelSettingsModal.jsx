import { useState, useEffect, useCallback } from 'react'
import { createPortal } from 'react-dom'
import { AnimatePresence, motion } from 'framer-motion'
import {
  apiUpdateChannel,
  apiListSubscribers, apiListModerators, apiAddModerator, apiRemoveModerator,
  apiListBanned, apiBanUser, apiUnbanUser,
  apiGenerateInviteToken, apiRevokeInviteToken,
  apiGetChannelStats,
  apiDeleteChannel,
} from '../api/channels'
import { uploadPhoto } from '../api/files'
import { resolveAvatarUrl } from '../utils/avatar'

const TABS = [
  { id: 'info',    label: 'Информация' },
  { id: 'people',  label: 'Участники'  },
  { id: 'invite',  label: 'Приглашение' },
  { id: 'stats',   label: 'Статистика' },
  { id: 'danger',  label: 'Удалить'    },
]

export default function ChannelSettingsModal({ channel, onClose, onUpdated, onDeleted }) {
  const [tab, setTab] = useState('info')

  return createPortal(
    <AnimatePresence>
      <motion.div
        key="backdrop"
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        transition={{ duration: 0.2 }}
        onClick={onClose}
        style={{
          position: 'fixed', inset: 0, zIndex: 10000,
          background: 'rgba(0,0,0,0.62)',
          backdropFilter: 'blur(8px)',
          WebkitBackdropFilter: 'blur(8px)',
          display: 'flex', alignItems: 'center', justifyContent: 'center',
          padding: 16,
        }}
      >
        <motion.div
          key="modal"
          initial={{ opacity: 0, y: 16, scale: 0.96 }}
          animate={{ opacity: 1, y: 0,  scale: 1 }}
          exit={{    opacity: 0, y: 16, scale: 0.96 }}
          transition={{ type: 'spring', stiffness: 340, damping: 28 }}
          onClick={e => e.stopPropagation()}
          style={{
            width: '100%', maxWidth: 560,
            maxHeight: '86vh',
            display: 'flex', flexDirection: 'column',
            background: 'rgba(14, 19, 34, 0.98)',
            border: '1px solid rgba(255,255,255,0.09)',
            borderRadius: 22,
            boxShadow: '0 32px 80px rgba(0,0,0,0.7)',
            overflow: 'hidden',
          }}
        >
          <Header onClose={onClose} />
          <Tabs current={tab} onChange={setTab} />
          <div style={{ flex: 1, overflowY: 'auto', padding: '16px 20px' }}>
            {tab === 'info'   && <InfoTab   channel={channel} onUpdated={onUpdated} />}
            {tab === 'people' && <PeopleTab channel={channel} onUpdated={onUpdated} />}
            {tab === 'invite' && <InviteTab channel={channel} onUpdated={onUpdated} />}
            {tab === 'stats'  && <StatsTab  channel={channel} />}
            {tab === 'danger' && <DangerTab channel={channel} onDeleted={onDeleted} />}
          </div>
        </motion.div>
      </motion.div>
    </AnimatePresence>,
    document.body,
  )
}

function Header({ onClose }) {
  return (
    <div
      className="flex items-center justify-between px-5 py-4"
      style={{ borderBottom: '1px solid rgba(255,255,255,0.07)' }}
    >
      <h2
        style={{
          color: 'var(--text-1)',
          fontSize: 16, fontWeight: 700, letterSpacing: '-0.01em',
          fontFamily: 'var(--font-display, inherit)',
          margin: 0,
        }}
      >
        Настройки канала
      </h2>
      <button
        type="button"
        onClick={onClose}
        className="rounded-full flex items-center justify-center"
        style={{
          width: 30, height: 30,
          background: 'rgba(255,255,255,0.07)',
          color: 'var(--text-1)',
          border: 'none', cursor: 'pointer',
        }}
        aria-label="Close"
      >
        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round">
          <line x1="18" y1="6"  x2="6"  y2="18"/>
          <line x1="6"  y1="6"  x2="18" y2="18"/>
        </svg>
      </button>
    </div>
  )
}

function Tabs({ current, onChange }) {
  return (
    <div
      className="flex gap-1 px-3 py-2 overflow-x-auto"
      style={{
        borderBottom: '1px solid rgba(255,255,255,0.06)',
        background: 'rgba(255,255,255,0.02)',
      }}
    >
      {TABS.map(t => (
        <button
          key={t.id}
          type="button"
          onClick={() => onChange(t.id)}
          className="shrink-0 rounded-lg transition-colors"
          style={{
            padding: '6px 12px',
            fontSize: 12, fontWeight: 600,
            letterSpacing: '0.01em',
            background: current === t.id ? 'var(--accent-lo)' : 'transparent',
            color: current === t.id ? 'var(--accent)' : 'var(--text-3)',
            border: 'none', cursor: 'pointer',
            whiteSpace: 'nowrap',
          }}
        >
          {t.label}
        </button>
      ))}
    </div>
  )
}

// ─── INFO ───────────────────────────────────────────────────────────────────
function InfoTab({ channel, onUpdated }) {
  const [name,        setName]        = useState(channel.name || '')
  const [description, setDescription] = useState(channel.description || '')
  const [avatarUrl,   setAvatarUrl]   = useState(channel.avatar_url || '')
  const [isPrivate,   setIsPrivate]   = useState(!!channel.is_private)
  const [commentsOn,  setCommentsOn]  = useState(channel.comments_enabled !== false)
  const [saving,      setSaving]      = useState(false)
  const [uploading,   setUploading]   = useState(false)
  const [msg,         setMsg]         = useState(null)

  const handleAvatarChange = async (e) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    setUploading(true)
    try {
      const url = await uploadPhoto(file)
      setAvatarUrl(url)
    } catch (err) {
      setMsg({ type: 'err', text: err?.response?.data?.error || 'Загрузка не удалась' })
    } finally {
      setUploading(false)
    }
  }

  const handleSave = async () => {
    setSaving(true)
    setMsg(null)
    try {
      const res = await apiUpdateChannel(channel.id, {
        name: name.trim(),
        description,
        avatar_url: avatarUrl || null,
        is_private: isPrivate,
        comments_enabled: commentsOn,
      })
      onUpdated?.(res.data.data)
      setMsg({ type: 'ok', text: 'Сохранено' })
    } catch (err) {
      setMsg({ type: 'err', text: err?.response?.data?.error || 'Ошибка сохранения' })
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <Row label="Аватар">
        <div className="flex items-center gap-3">
          <div
            className="w-14 h-14 rounded-full overflow-hidden shrink-0"
            style={{ background: 'var(--accent)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}
          >
            {resolveAvatarUrl(avatarUrl)
              ? <img src={resolveAvatarUrl(avatarUrl)} alt="" className="w-full h-full object-cover" />
              : <span style={{ color: '#fff', fontWeight: 700, fontSize: 16 }}>{(name[0] || '?').toUpperCase()}</span>
            }
          </div>
          <label
            className="rounded-lg cursor-pointer"
            style={{
              padding: '7px 12px',
              background: 'rgba(255,255,255,0.08)',
              color: 'var(--text-1)',
              fontSize: 12, fontWeight: 600,
            }}
          >
            {uploading ? 'Загрузка…' : 'Загрузить фото'}
            <input type="file" accept="image/*" className="hidden" onChange={handleAvatarChange} />
          </label>
        </div>
      </Row>

      <Row label="Название">
        <TextInput value={name} onChange={setName} maxLength={120} />
      </Row>

      <Row label="Описание">
        <textarea
          value={description}
          onChange={e => setDescription(e.target.value)}
          maxLength={2000}
          rows={4}
          className="w-full rounded-lg outline-none"
          style={inputStyle}
        />
      </Row>

      <Toggle
        label="Приватный канал"
        hint="Подписаться можно только по ссылке-приглашению"
        value={isPrivate}
        onChange={setIsPrivate}
      />

      <Toggle
        label="Комментарии к постам"
        hint="Выключите, чтобы никто не мог комментировать"
        value={commentsOn}
        onChange={setCommentsOn}
      />

      {msg && (
        <div style={{
          fontSize: 12, padding: '8px 12px', borderRadius: 8,
          background: msg.type === 'ok' ? 'rgba(34,197,94,0.14)' : 'rgba(248,113,113,0.14)',
          color: msg.type === 'ok' ? '#22c55e' : '#f87171',
        }}>{msg.text}</div>
      )}

      <button
        type="button"
        onClick={handleSave}
        disabled={saving || !name.trim()}
        className="rounded-xl active:scale-95 transition-all disabled:opacity-40"
        style={{
          padding: '10px 16px',
          background: 'var(--accent)',
          color: '#fff',
          fontWeight: 600, fontSize: 13,
          border: 'none', cursor: 'pointer',
          alignSelf: 'flex-start',
        }}
      >
        {saving ? 'Сохранение…' : 'Сохранить'}
      </button>
    </div>
  )
}

// ─── PEOPLE ─────────────────────────────────────────────────────────────────
function PeopleTab({ channel }) {
  const [subs,        setSubs]        = useState([])
  const [mods,        setMods]        = useState([])
  const [bans,        setBans]        = useState([])
  const [loading,     setLoading]     = useState(true)
  const [msg,         setMsg]         = useState(null)

  const reload = useCallback(async () => {
    setLoading(true)
    try {
      const [s, m, b] = await Promise.all([
        apiListSubscribers(channel.id),
        apiListModerators(channel.id),
        apiListBanned(channel.id),
      ])
      setSubs(s.data.data || [])
      setMods(m.data.data || [])
      setBans(b.data.data || [])
    } catch (err) {
      setMsg({ type: 'err', text: err?.response?.data?.error || 'Не удалось загрузить' })
    } finally {
      setLoading(false)
    }
  }, [channel.id])

  useEffect(() => { reload() }, [reload])

  const modSet = new Set(mods.map(m => String(m.id)))

  const handleBan = async (userId) => {
    if (!confirm('Забанить пользователя? Он не сможет подписаться снова.')) return
    try {
      await apiBanUser(channel.id, userId)
      await reload()
    } catch (err) {
      setMsg({ type: 'err', text: err?.response?.data?.error || 'Не удалось' })
    }
  }
  const handleUnban = async (userId) => {
    try {
      await apiUnbanUser(channel.id, userId)
      await reload()
    } catch (err) {
      setMsg({ type: 'err', text: err?.response?.data?.error || 'Не удалось' })
    }
  }
  const handlePromote = async (userId) => {
    try {
      await apiAddModerator(channel.id, userId)
      await reload()
    } catch (err) {
      setMsg({ type: 'err', text: err?.response?.data?.error || 'Не удалось' })
    }
  }
  const handleDemote = async (userId) => {
    try {
      await apiRemoveModerator(channel.id, userId)
      await reload()
    } catch (err) {
      setMsg({ type: 'err', text: err?.response?.data?.error || 'Не удалось' })
    }
  }

  if (loading) return <Spinner />

  return (
    <div className="flex flex-col gap-5">
      {msg && (
        <div style={{
          fontSize: 12, padding: '8px 12px', borderRadius: 8,
          background: 'rgba(248,113,113,0.14)', color: '#f87171',
        }}>{msg.text}</div>
      )}

      <section>
        <SectionTitle>Модераторы ({mods.length})</SectionTitle>
        {mods.length === 0 && <EmptyHint>Ещё нет модераторов</EmptyHint>}
        {mods.map(u => (
          <UserRow key={u.id} user={u}>
            <MiniButton onClick={() => handleDemote(u.id)} danger>Снять</MiniButton>
          </UserRow>
        ))}
      </section>

      <section>
        <SectionTitle>Подписчики ({subs.length})</SectionTitle>
        {subs.length === 0 && <EmptyHint>Ещё нет подписчиков</EmptyHint>}
        {subs.map(u => (
          <UserRow key={u.id} user={u}>
            {String(u.id) === String(channel.created_by) ? (
              <span style={{ fontSize: 10, color: 'var(--accent)', fontWeight: 700, letterSpacing: '0.04em' }}>ВЛАДЕЛЕЦ</span>
            ) : modSet.has(String(u.id)) ? (
              <span style={{ fontSize: 10, color: 'var(--text-3)', fontWeight: 600 }}>модератор</span>
            ) : (
              <div className="flex gap-1.5">
                <MiniButton onClick={() => handlePromote(u.id)}>Модератор</MiniButton>
                <MiniButton onClick={() => handleBan(u.id)} danger>Бан</MiniButton>
              </div>
            )}
          </UserRow>
        ))}
      </section>

      <section>
        <SectionTitle>Забанены ({bans.length})</SectionTitle>
        {bans.length === 0 && <EmptyHint>Никто не забанен</EmptyHint>}
        {bans.map(u => (
          <UserRow key={u.id} user={u}>
            <MiniButton onClick={() => handleUnban(u.id)}>Разбанить</MiniButton>
          </UserRow>
        ))}
      </section>
    </div>
  )
}

// ─── INVITE ─────────────────────────────────────────────────────────────────
function InviteTab({ channel, onUpdated }) {
  const [token,   setToken]   = useState(channel.invite_token || '')
  const [working, setWorking] = useState(false)
  const [copied,  setCopied]  = useState(false)
  const [msg,     setMsg]     = useState(null)

  const shareUrl = token
    ? `${window.location.origin}/chats/channel/invite/${token}`
    : ''

  const handleGenerate = async () => {
    setWorking(true); setMsg(null)
    try {
      const res = await apiGenerateInviteToken(channel.id)
      setToken(res.data.data.token)
      onUpdated?.({ ...channel, invite_token: res.data.data.token })
    } catch (err) {
      setMsg({ type: 'err', text: err?.response?.data?.error || 'Ошибка' })
    } finally {
      setWorking(false)
    }
  }

  const handleRevoke = async () => {
    if (!confirm('Отозвать ссылку? Существующая ссылка перестанет работать.')) return
    setWorking(true); setMsg(null)
    try {
      await apiRevokeInviteToken(channel.id)
      setToken('')
      onUpdated?.({ ...channel, invite_token: null })
    } catch (err) {
      setMsg({ type: 'err', text: err?.response?.data?.error || 'Ошибка' })
    } finally {
      setWorking(false)
    }
  }

  const handleCopy = async () => {
    if (!shareUrl) return
    try {
      await navigator.clipboard.writeText(shareUrl)
      setCopied(true)
      setTimeout(() => setCopied(false), 1500)
    } catch { /* ignore */ }
  }

  return (
    <div className="flex flex-col gap-4">
      <p style={{ fontSize: 12, color: 'var(--text-3)', lineHeight: 1.5 }}>
        Ссылка-приглашение позволяет подписаться на канал без поиска.
        Особенно полезна для приватных каналов.
      </p>

      {token ? (
        <>
          <div
            className="rounded-lg"
            style={{
              background: 'rgba(255,255,255,0.05)',
              border: '1px solid rgba(255,255,255,0.08)',
              padding: '10px 12px',
              fontFamily: 'monospace',
              fontSize: 12,
              color: 'var(--text-1)',
              wordBreak: 'break-all',
            }}
          >
            {shareUrl}
          </div>
          <div className="flex gap-2 flex-wrap">
            <button type="button" onClick={handleCopy} style={primaryButton}>
              {copied ? '✓ Скопировано' : 'Копировать'}
            </button>
            <button type="button" onClick={handleGenerate} disabled={working} style={secondaryButton}>
              Обновить
            </button>
            <button type="button" onClick={handleRevoke} disabled={working} style={dangerButton}>
              Отозвать
            </button>
          </div>
        </>
      ) : (
        <button type="button" onClick={handleGenerate} disabled={working} style={primaryButton}>
          {working ? 'Генерация…' : 'Создать ссылку'}
        </button>
      )}

      {msg && (
        <div style={{
          fontSize: 12, padding: '8px 12px', borderRadius: 8,
          background: 'rgba(248,113,113,0.14)', color: '#f87171',
        }}>{msg.text}</div>
      )}
    </div>
  )
}

// ─── STATS ──────────────────────────────────────────────────────────────────
function StatsTab({ channel }) {
  const [data,    setData]    = useState(null)
  const [error,   setError]   = useState(null)

  useEffect(() => {
    let alive = true
    apiGetChannelStats(channel.id)
      .then(r => { if (alive) setData(r.data.data) })
      .catch(e => { if (alive) setError(e?.response?.data?.error || 'Ошибка') })
    return () => { alive = false }
  }, [channel.id])

  if (error) return <EmptyHint>{error}</EmptyHint>
  if (!data) return <Spinner />

  return (
    <div className="flex flex-col gap-5">
      <div className="grid grid-cols-3 gap-2">
        <StatCard label="Подписчики" value={data.subscribers} />
        <StatCard label="Посты"      value={data.posts} />
        <StatCard label="Реакции"    value={data.total_reactions} />
      </div>

      <section>
        <SectionTitle>Прирост за 30 дней</SectionTitle>
        {data.growth.length === 0
          ? <EmptyHint>Нет новых подписчиков за месяц</EmptyHint>
          : <GrowthChart data={data.growth} />
        }
      </section>

      <section>
        <SectionTitle>Топ постов по реакциям</SectionTitle>
        {data.top_posts.length === 0
          ? <EmptyHint>Ещё нет постов с реакциями</EmptyHint>
          : data.top_posts.map(p => (
              <div
                key={p.id}
                className="flex items-center justify-between gap-3"
                style={{ padding: '8px 0', borderBottom: '1px solid rgba(255,255,255,0.06)' }}
              >
                <div className="min-w-0 flex-1">
                  <div style={{ fontSize: 13, color: 'var(--text-1)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {p.content || (p.video_note_url ? '🎥 Видео' : p.image_url ? '🖼️ Фото' : 'Пост')}
                  </div>
                  <div style={{ fontSize: 11, color: 'var(--text-3)' }}>
                    {new Date(p.created_at).toLocaleDateString()}
                  </div>
                </div>
                <div style={{
                  fontSize: 12, fontWeight: 700, color: 'var(--accent)',
                  fontVariantNumeric: 'tabular-nums', flexShrink: 0,
                }}>
                  {p.reaction_count} ❤
                </div>
              </div>
            ))
        }
      </section>
    </div>
  )
}

function StatCard({ label, value }) {
  return (
    <div
      className="rounded-lg"
      style={{
        background: 'rgba(255,255,255,0.04)',
        border: '1px solid rgba(255,255,255,0.06)',
        padding: '12px',
      }}
    >
      <div style={{ fontSize: 22, fontWeight: 800, color: 'var(--text-1)', lineHeight: 1, fontVariantNumeric: 'tabular-nums' }}>
        {value}
      </div>
      <div style={{ fontSize: 10.5, color: 'var(--text-3)', letterSpacing: '0.04em', marginTop: 4, textTransform: 'uppercase' }}>
        {label}
      </div>
    </div>
  )
}

function GrowthChart({ data }) {
  const max = Math.max(1, ...data.map(d => d.count))
  return (
    <div className="flex items-end gap-1" style={{ height: 60, padding: '0 2px' }}>
      {data.map(d => (
        <div
          key={d.day}
          title={`${new Date(d.day).toLocaleDateString()}: +${d.count}`}
          style={{
            flex: 1,
            height: `${(d.count / max) * 100}%`,
            background: 'var(--accent)',
            borderRadius: 2,
            minHeight: 2,
          }}
        />
      ))}
    </div>
  )
}

// ─── DANGER ─────────────────────────────────────────────────────────────────
function DangerTab({ channel, onDeleted }) {
  const [confirm, setConfirm] = useState('')
  const [working, setWorking] = useState(false)
  const [msg,     setMsg]     = useState(null)

  const handleDelete = async () => {
    if (confirm !== channel.name) {
      setMsg({ type: 'err', text: 'Введите название канала для подтверждения' })
      return
    }
    setWorking(true); setMsg(null)
    try {
      await apiDeleteChannel(channel.id)
      onDeleted?.()
    } catch (err) {
      setMsg({ type: 'err', text: err?.response?.data?.error || 'Ошибка удаления' })
    } finally {
      setWorking(false)
    }
  }

  return (
    <div className="flex flex-col gap-3">
      <p style={{ fontSize: 12, color: 'var(--text-3)', lineHeight: 1.5 }}>
        Канал и все его посты будут удалены для всех подписчиков. Это действие нельзя отменить.
      </p>
      <p style={{ fontSize: 12, color: 'var(--text-2)' }}>
        Для подтверждения введите <b style={{ color: 'var(--text-1)' }}>{channel.name}</b>:
      </p>
      <TextInput value={confirm} onChange={setConfirm} placeholder="Название канала" />

      {msg && (
        <div style={{
          fontSize: 12, padding: '8px 12px', borderRadius: 8,
          background: 'rgba(248,113,113,0.14)', color: '#f87171',
        }}>{msg.text}</div>
      )}

      <button
        type="button"
        onClick={handleDelete}
        disabled={working || confirm !== channel.name}
        style={{
          ...dangerButton,
          opacity: (working || confirm !== channel.name) ? 0.45 : 1,
          cursor: (working || confirm !== channel.name) ? 'not-allowed' : 'pointer',
        }}
      >
        {working ? 'Удаление…' : 'Удалить канал навсегда'}
      </button>
    </div>
  )
}

// ─── Shared UI helpers ──────────────────────────────────────────────────────
function Row({ label, children }) {
  return (
    <div className="flex flex-col gap-1.5">
      <label style={{ fontSize: 11, color: 'var(--text-3)', fontWeight: 600, letterSpacing: '0.04em', textTransform: 'uppercase' }}>
        {label}
      </label>
      {children}
    </div>
  )
}

function TextInput({ value, onChange, placeholder, maxLength }) {
  return (
    <input
      type="text"
      value={value}
      maxLength={maxLength}
      placeholder={placeholder}
      onChange={e => onChange(e.target.value)}
      className="w-full rounded-lg outline-none"
      style={inputStyle}
    />
  )
}

function Toggle({ label, hint, value, onChange }) {
  return (
    <button
      type="button"
      onClick={() => onChange(!value)}
      className="flex items-center justify-between gap-3 rounded-lg text-left"
      style={{
        padding: '10px 12px',
        background: 'rgba(255,255,255,0.04)',
        border: '1px solid rgba(255,255,255,0.06)',
        cursor: 'pointer',
      }}
    >
      <div className="flex flex-col">
        <span style={{ fontSize: 13, color: 'var(--text-1)', fontWeight: 500 }}>{label}</span>
        {hint && <span style={{ fontSize: 11, color: 'var(--text-3)', marginTop: 2 }}>{hint}</span>}
      </div>
      <span
        style={{
          width: 34, height: 20, borderRadius: 999,
          background: value ? 'var(--accent)' : 'rgba(255,255,255,0.14)',
          position: 'relative',
          transition: 'background 0.2s',
          flexShrink: 0,
        }}
      >
        <span
          style={{
            position: 'absolute',
            top: 2, left: value ? 16 : 2,
            width: 16, height: 16, borderRadius: '50%',
            background: '#fff',
            transition: 'left 0.18s ease',
            boxShadow: '0 2px 4px rgba(0,0,0,0.35)',
          }}
        />
      </span>
    </button>
  )
}

function UserRow({ user, children }) {
  return (
    <div
      className="flex items-center gap-3"
      style={{ padding: '8px 0', borderBottom: '1px solid rgba(255,255,255,0.05)' }}
    >
      <div
        className="w-8 h-8 rounded-full overflow-hidden flex items-center justify-center shrink-0"
        style={{ background: 'rgba(91,124,246,0.3)' }}
      >
        {resolveAvatarUrl(user.avatar_url)
          ? <img src={resolveAvatarUrl(user.avatar_url)} alt="" className="w-full h-full object-cover" />
          : <span style={{ color: '#fff', fontWeight: 600, fontSize: 11 }}>{(user.full_name || '?')[0].toUpperCase()}</span>
        }
      </div>
      <div className="flex-1 min-w-0">
        <div style={{ fontSize: 13, fontWeight: 500, color: 'var(--text-1)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
          {user.full_name}
        </div>
        {user.username && (
          <div style={{ fontSize: 11, color: 'var(--text-3)' }}>@{user.username}</div>
        )}
      </div>
      <div className="shrink-0">{children}</div>
    </div>
  )
}

function SectionTitle({ children }) {
  return (
    <div style={{ fontSize: 11, color: 'var(--text-3)', fontWeight: 600, letterSpacing: '0.04em', textTransform: 'uppercase', marginBottom: 6 }}>
      {children}
    </div>
  )
}

function EmptyHint({ children }) {
  return <div style={{ fontSize: 12, color: 'var(--text-3)', padding: '8px 0' }}>{children}</div>
}

function MiniButton({ children, onClick, danger }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="rounded-md"
      style={{
        padding: '4px 10px',
        fontSize: 11, fontWeight: 600,
        background: danger ? 'rgba(248,113,113,0.14)' : 'rgba(255,255,255,0.08)',
        color: danger ? '#f87171' : 'var(--text-1)',
        border: 'none', cursor: 'pointer',
      }}
    >
      {children}
    </button>
  )
}

function Spinner() {
  return (
    <div className="flex items-center justify-center py-6">
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="var(--accent)" strokeWidth="2.5" strokeLinecap="round" className="animate-spin">
        <path d="M12 2v4M12 18v4M4.93 4.93l2.83 2.83M16.24 16.24l2.83 2.83M2 12h4M18 12h4" />
      </svg>
    </div>
  )
}

const inputStyle = {
  background: 'rgba(255,255,255,0.05)',
  border: '1px solid rgba(255,255,255,0.09)',
  color: 'var(--text-1)',
  fontSize: 13,
  padding: '9px 12px',
  fontFamily: 'var(--font-ui, inherit)',
  resize: 'vertical',
}

const primaryButton = {
  padding: '9px 14px',
  background: 'var(--accent)',
  color: '#fff',
  fontWeight: 600, fontSize: 12,
  border: 'none', cursor: 'pointer',
  borderRadius: 8,
}

const secondaryButton = {
  padding: '9px 14px',
  background: 'rgba(255,255,255,0.07)',
  color: 'var(--text-1)',
  fontWeight: 600, fontSize: 12,
  border: 'none', cursor: 'pointer',
  borderRadius: 8,
}

const dangerButton = {
  padding: '9px 14px',
  background: 'rgba(248,113,113,0.18)',
  color: '#f87171',
  fontWeight: 600, fontSize: 12,
  border: 'none', cursor: 'pointer',
  borderRadius: 8,
}
