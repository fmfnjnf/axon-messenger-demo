import { useState, useEffect, useCallback, useRef } from 'react'
import { motion } from 'framer-motion'
import { useTranslation } from 'react-i18next'
import {
  apiGetChatMembers,
  apiKickMember,
  apiUpdateMemberRole,
  apiToggleChatMute,
  apiLeaveChat,
  apiAddMember,
} from '../api/chats'
import { apiSearchUsers } from '../api/users'
import { resolveAvatarUrl, avatarClass, getInitials } from '../utils/avatar'

function RoleBadge({ role }) {
  const { t } = useTranslation()
  if (role === 'owner') return (
    <span style={{
      fontSize: 10, fontWeight: 700, padding: '2px 7px', borderRadius: 99,
      background: 'var(--accent-lo)', color: 'var(--accent-hi)',
      letterSpacing: '0.05em', textTransform: 'uppercase', whiteSpace: 'nowrap',
    }}>
      {t('members.owner')}
    </span>
  )
  if (role === 'admin') return (
    <span style={{
      fontSize: 10, fontWeight: 700, padding: '2px 7px', borderRadius: 99,
      background: 'rgba(251,191,36,0.12)', color: '#FBBF24',
      letterSpacing: '0.05em', textTransform: 'uppercase', whiteSpace: 'nowrap',
    }}>
      {t('members.admin')}
    </span>
  )
  return null
}

const IconKick = () => (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
    <path d="M17 21v-2a4 4 0 00-4-4H5a4 4 0 00-4 4v2" />
    <circle cx="9" cy="7" r="4" />
    <line x1="17" y1="11" x2="23" y2="11" />
  </svg>
)

const IconMuteOn = () => (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
    <line x1="1" y1="1" x2="23" y2="23" />
    <path d="M9 9v3a3 3 0 005.12 2.12M15 9.34V4a3 3 0 00-5.94-.6" />
    <path d="M17 16.95A7 7 0 015 12v-2m14 0v2a7 7 0 01-.11 1.23" />
    <line x1="12" y1="19" x2="12" y2="23" />
    <line x1="8" y1="23" x2="16" y2="23" />
  </svg>
)

const IconMuteOff = () => (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
    <path d="M12 1a3 3 0 00-3 3v8a3 3 0 006 0V4a3 3 0 00-3-3z" />
    <path d="M19 10v2a7 7 0 01-14 0v-2M12 19v4M8 23h8" />
  </svg>
)

const IconPromote = () => (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
    <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
    <polyline points="9 12 11 14 15 10" />
  </svg>
)

const IconDemote = () => (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
    <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
    <line x1="9" y1="12" x2="15" y2="12" />
  </svg>
)

export default function ChatMembersModal({ chatId, chat, currentUser, onClose, onLeave, onOpenDm }) {
  const { t } = useTranslation()
  const [members,       setMembers]       = useState([])
  const [myRole,        setMyRole]        = useState('member')
  const [loading,       setLoading]       = useState(true)
  const [fetchError,    setFetchError]    = useState(null)
  const [actionLoading, setActionLoading] = useState({})

  // Add member state
  const [addQuery,      setAddQuery]      = useState('')
  const [addResults,    setAddResults]    = useState([])
  const [addSearching,  setAddSearching]  = useState(false)
  const [addedIds,      setAddedIds]      = useState(new Set())
  const searchTimeout = useRef(null)

  const fetchMembers = useCallback(async () => {
    setFetchError(null)
    try {
      const res = await apiGetChatMembers(chatId)
      setMembers(res.data.data.members)
      setMyRole(res.data.data.my_role)
    } catch {
      setFetchError(t('members.error'))
    } finally {
      setLoading(false)
    }
  }, [chatId, t])

  useEffect(() => { fetchMembers() }, [fetchMembers])

  useEffect(() => {
    const onKey = e => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const setBusy  = (uid, action) =>
    setActionLoading(prev => ({ ...prev, [uid]: action }))
  const clearBusy = uid =>
    setActionLoading(prev => { const n = { ...prev }; delete n[uid]; return n })

  const handleKick = async (member) => {
    setBusy(member.id, 'kick')
    try {
      await apiKickMember(chatId, member.id)
      setMembers(prev => prev.filter(m => m.id !== member.id))
    } catch {}
    finally { clearBusy(member.id) }
  }

  const handleToggleMute = async (member) => {
    setBusy(member.id, 'mute')
    try {
      const res = await apiToggleChatMute(chatId, member.id)
      const { is_chat_muted } = res.data.data
      setMembers(prev => prev.map(m => m.id === member.id ? { ...m, is_chat_muted } : m))
    } catch {}
    finally { clearBusy(member.id) }
  }

  const handleToggleRole = async (member) => {
    const newRole = member.role === 'admin' ? 'member' : 'admin'
    setBusy(member.id, 'role')
    try {
      await apiUpdateMemberRole(chatId, member.id, newRole)
      setMembers(prev => prev.map(m => m.id === member.id ? { ...m, role: newRole } : m))
    } catch {}
    finally { clearBusy(member.id) }
  }

  const handleLeave = async () => {
    setBusy('__leave', 'leave')
    try {
      await apiLeaveChat(chatId)
      onLeave()
    } catch { clearBusy('__leave') }
  }

  const canAddMembers = !chat?.is_private || myRole === 'owner'

  const handleAddSearch = (e) => {
    const q = e.target.value
    setAddQuery(q)
    clearTimeout(searchTimeout.current)
    if (!q.trim()) { setAddResults([]); return }
    searchTimeout.current = setTimeout(async () => {
      setAddSearching(true)
      try {
        const res = await apiSearchUsers(q)
        const memberIds = new Set(members.map(m => String(m.id)))
        setAddResults(res.data.data.filter(u => !memberIds.has(String(u.id))))
      } catch { setAddResults([]) }
      finally { setAddSearching(false) }
    }, 350)
  }

  const handleAddMember = async (u) => {
    try {
      await apiAddMember(chatId, u.id)
      setAddedIds(prev => new Set([...prev, u.id]))
      setAddResults(prev => prev.filter(r => r.id !== u.id))
      setAddQuery('')
      fetchMembers()
    } catch {}
  }

  const handleOpenDm = (member) => {
    if (onOpenDm) onOpenDm(member)
  }

  const canKickOrMute = (target) => {
    if (String(target.id) === String(currentUser?.id)) return false
    if (myRole === 'owner') return target.role !== 'owner'
    if (myRole === 'admin') return target.role === 'member'
    return false
  }

  const canChangeRole = (target) => {
    if (String(target.id) === String(currentUser?.id)) return false
    return myRole === 'owner' && target.role !== 'owner'
  }

  const chatName = chat?.display_name || chat?.name || 'Chat'

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center"
      style={{ background: 'rgba(0,0,0,0.65)', backdropFilter: 'blur(4px)' }}
      onClick={e => { if (e.target === e.currentTarget) onClose() }}
    >
      <motion.div
        initial={{ opacity: 0, scale: 0.95, y: 8 }}
        animate={{ opacity: 1, scale: 1,    y: 0 }}
        exit={{    opacity: 0, scale: 0.95, y: 8 }}
        transition={{ duration: 0.18, ease: [0.2, 0, 0, 1] }}
        onClick={e => e.stopPropagation()}
        className="flex flex-col rounded-2xl overflow-hidden"
        style={{
          width: '100%',
          maxWidth: 460,
          maxHeight: '80vh',
          margin: '0 16px',
          background:  'var(--surface-1)',
          border:      '1px solid var(--border-md)',
          boxShadow:   'var(--shadow-lg)',
        }}
      >
        {/* Header */}
        <div
          className="flex items-center gap-3 px-5 shrink-0"
          style={{ height: 56, borderBottom: '1px solid var(--border)' }}
        >
          <div className="flex-1 min-w-0">
            <p
              className="font-semibold truncate"
              style={{ fontFamily: 'var(--font-display)', fontSize: 15, color: 'var(--text-1)', lineHeight: 1.2 }}
            >
              {chatName}
            </p>
            <p style={{ fontSize: 11, color: 'var(--text-3)', marginTop: 1 }}>
              {loading ? '…' : t('members.member', { count: members.length })}
            </p>
          </div>

          <button
            onClick={onClose}
            className="w-7 h-7 rounded-lg flex items-center justify-center shrink-0 transition-colors"
            style={{ color: 'var(--text-3)' }}
            onMouseEnter={e => { e.currentTarget.style.background = 'var(--surface-3)'; e.currentTarget.style.color = 'var(--text-1)' }}
            onMouseLeave={e => { e.currentTarget.style.background = 'transparent';      e.currentTarget.style.color = 'var(--text-3)' }}
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round">
              <path d="M18 6L6 18M6 6l12 12" />
            </svg>
          </button>
        </div>

        {/* Add member search — visible only when allowed */}
        {canAddMembers && (
          <div className="px-4 py-3 shrink-0 relative" style={{ borderBottom: '1px solid var(--border)' }}>
            <div className="relative">
              <svg className="absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="var(--text-3)" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/>
              </svg>
              <input
                type="text"
                value={addQuery}
                onChange={handleAddSearch}
                placeholder={t('members.addMemberSearch')}
                className="w-full rounded-xl text-sm outline-none transition-all duration-150"
                style={{ background: 'var(--surface-2)', border: '1px solid var(--border-md)', color: 'var(--text-1)', padding: '8px 12px 8px 30px', fontFamily: 'var(--font-ui)' }}
                onFocus={e => { e.target.style.borderColor = 'var(--accent)'; e.target.style.boxShadow = '0 0 0 3px var(--accent-lo)' }}
                onBlur={e => { e.target.style.borderColor = 'var(--border-md)'; e.target.style.boxShadow = 'none' }}
              />
            </div>
            {(addSearching || addResults.length > 0) && (
              <div
                className="absolute left-4 right-4 rounded-xl overflow-hidden z-20 flex flex-col"
                style={{ top: 'calc(100% - 4px)', background: 'var(--surface-2)', border: '1px solid var(--border-md)', boxShadow: 'var(--shadow-lg)', maxHeight: 200, overflowY: 'auto' }}
              >
                {addSearching ? (
                  <div className="px-4 py-3 text-xs" style={{ color: 'var(--text-3)' }}>{t('members.loading')}</div>
                ) : addResults.map(u => (
                  <button
                    key={u.id}
                    type="button"
                    onClick={() => handleAddMember(u)}
                    disabled={addedIds.has(u.id)}
                    className="w-full flex items-center gap-3 px-3 py-2 text-left transition-colors disabled:opacity-40"
                    style={{ borderBottom: '1px solid var(--border)' }}
                    onMouseEnter={e => { if (!addedIds.has(u.id)) e.currentTarget.style.background = 'var(--surface-3)' }}
                    onMouseLeave={e => { e.currentTarget.style.background = 'transparent' }}
                  >
                    <div className={`w-7 h-7 rounded-full flex items-center justify-center text-white font-semibold shrink-0 ${avatarClass(u.full_name)}`} style={{ fontSize: 10 }}>
                      {resolveAvatarUrl(u.avatar_url)
                        ? <img src={resolveAvatarUrl(u.avatar_url)} alt="" loading="lazy" decoding="async" className="w-full h-full object-cover rounded-full" />
                        : getInitials(u.full_name)
                      }
                    </div>
                    <div className="flex-1 min-w-0">
                      <p className="text-sm font-medium truncate" style={{ color: 'var(--text-1)' }}>{u.full_name}</p>
                      {u.email && <p className="text-xs truncate" style={{ color: 'var(--text-3)' }}>{u.email}</p>}
                    </div>
                    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="var(--accent-hi)" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                      <line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/>
                    </svg>
                  </button>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Member list */}
        <div className="flex-1 overflow-y-auto" style={{ minHeight: 0 }}>
          {loading ? (
            <div className="flex items-center justify-center py-12">
              <span style={{ color: 'var(--text-3)', fontSize: 13 }}>{t('members.loading')}</span>
            </div>
          ) : fetchError ? (
            <div className="flex flex-col items-center gap-3 py-12">
              <span style={{ color: 'var(--danger)', fontSize: 13 }}>{fetchError}</span>
              <button
                onClick={fetchMembers}
                style={{ fontSize: 12, color: 'var(--accent-hi)' }}
                className="hover:underline"
              >
                {t('members.retry')}
              </button>
            </div>
          ) : (
            <div className="py-2">
              {members.map(member => {
                const isMe        = String(member.id) === String(currentUser?.id)
                const busy        = !!actionLoading[member.id]
                const showActions = canKickOrMute(member) || canChangeRole(member)

                return (
                  <div
                    key={member.id}
                    className="flex items-center gap-3 px-4 py-2.5 transition-colors"
                    style={{ minHeight: 52, cursor: isMe ? 'default' : 'pointer' }}
                    onClick={() => { if (!isMe) handleOpenDm(member) }}
                    onMouseEnter={e => e.currentTarget.style.background = 'var(--surface-2)'}
                    onMouseLeave={e => e.currentTarget.style.background = 'transparent'}
                  >
                    <div
                      className={`w-9 h-9 rounded-full flex items-center justify-center text-white font-semibold shrink-0 overflow-hidden ${avatarClass(member.full_name)}`}
                      style={{ fontSize: 11 }}
                    >
                      {resolveAvatarUrl(member.avatar_url)
                        ? <img src={resolveAvatarUrl(member.avatar_url)} alt="" loading="lazy" decoding="async" className="w-full h-full object-cover" />
                        : getInitials(member.full_name)
                      }
                    </div>

                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <p className="font-medium" style={{ fontSize: 13.5, color: 'var(--text-1)', lineHeight: 1.3 }}>
                          {member.full_name}
                          {isMe && <span style={{ color: 'var(--text-3)', fontWeight: 400, fontSize: 12 }}> {t('members.you')}</span>}
                        </p>
                        {member.is_chat_muted && (
                          <span style={{
                            fontSize: 9, fontWeight: 700, padding: '1px 5px', borderRadius: 99,
                            background: 'rgba(248,113,113,0.12)', color: 'var(--danger)',
                            letterSpacing: '0.05em', textTransform: 'uppercase',
                          }}>
                            {t('members.muted')}
                          </span>
                        )}
                      </div>
                      {member.username && (
                        <p style={{ fontSize: 11, color: 'var(--text-3)', lineHeight: 1.2 }}>
                          @{member.username}
                        </p>
                      )}
                    </div>

                    <RoleBadge role={member.role} />

                    {showActions && (
                      <div className="flex items-center gap-0.5 shrink-0 ml-1" onClick={e => e.stopPropagation()}>

                        <button
                          onClick={() => handleToggleMute(member)}
                          disabled={busy}
                          title={member.is_chat_muted ? t('members.unmuteTitle') : t('members.muteTitle')}
                          className="w-7 h-7 rounded-lg flex items-center justify-center transition-all disabled:opacity-30"
                          style={{ color: member.is_chat_muted ? 'var(--online)' : 'var(--text-3)' }}
                          onMouseEnter={e => {
                            if (busy) return
                            e.currentTarget.style.background = member.is_chat_muted
                              ? 'rgba(34,197,94,0.1)' : 'rgba(251,191,36,0.1)'
                            e.currentTarget.style.color = member.is_chat_muted
                              ? 'var(--online)' : '#FBBF24'
                          }}
                          onMouseLeave={e => {
                            e.currentTarget.style.background = 'transparent'
                            e.currentTarget.style.color = member.is_chat_muted
                              ? 'var(--online)' : 'var(--text-3)'
                          }}
                        >
                          {member.is_chat_muted ? <IconMuteOff /> : <IconMuteOn />}
                        </button>

                        {canChangeRole(member) && (
                          <button
                            onClick={() => handleToggleRole(member)}
                            disabled={busy}
                            title={member.role === 'admin' ? t('members.demoteTitle') : t('members.promoteTitle')}
                            className="w-7 h-7 rounded-lg flex items-center justify-center transition-all disabled:opacity-30"
                            style={{ color: 'var(--text-3)' }}
                            onMouseEnter={e => {
                              if (busy) return
                              e.currentTarget.style.background = member.role === 'admin'
                                ? 'var(--surface-3)' : 'var(--accent-lo)'
                              e.currentTarget.style.color = member.role === 'admin'
                                ? 'var(--text-2)' : 'var(--accent-hi)'
                            }}
                            onMouseLeave={e => {
                              e.currentTarget.style.background = 'transparent'
                              e.currentTarget.style.color = 'var(--text-3)'
                            }}
                          >
                            {member.role === 'admin' ? <IconDemote /> : <IconPromote />}
                          </button>
                        )}

                        <button
                          onClick={() => handleKick(member)}
                          disabled={busy}
                          title={t('members.kickTitle')}
                          className="w-7 h-7 rounded-lg flex items-center justify-center transition-all disabled:opacity-30"
                          style={{ color: 'var(--text-3)' }}
                          onMouseEnter={e => {
                            if (busy) return
                            e.currentTarget.style.background = 'rgba(248,113,113,0.1)'
                            e.currentTarget.style.color = 'var(--danger)'
                          }}
                          onMouseLeave={e => {
                            e.currentTarget.style.background = 'transparent'
                            e.currentTarget.style.color = 'var(--text-3)'
                          }}
                        >
                          <IconKick />
                        </button>
                      </div>
                    )}
                  </div>
                )
              })}
            </div>
          )}
        </div>

        {/* Footer: Leave chat */}
        {!loading && myRole !== 'owner' && (
          <div className="px-4 py-3 shrink-0" style={{ borderTop: '1px solid var(--border)' }}>
            <button
              onClick={handleLeave}
              disabled={!!actionLoading['__leave']}
              className="w-full flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl text-sm font-medium transition-all disabled:opacity-40"
              style={{
                color: 'var(--danger)',
                background: 'rgba(248,113,113,0.08)',
                border: '1px solid rgba(248,113,113,0.18)',
              }}
              onMouseEnter={e => { if (!actionLoading['__leave']) e.currentTarget.style.background = 'rgba(248,113,113,0.15)' }}
              onMouseLeave={e => { e.currentTarget.style.background = 'rgba(248,113,113,0.08)' }}
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M9 21H5a2 2 0 01-2-2V5a2 2 0 012-2h4M16 17l5-5-5-5M21 12H9" />
              </svg>
              {actionLoading['__leave'] ? t('members.leaving') : t('members.leave')}
            </button>
          </div>
        )}

      </motion.div>
    </div>
  )
}
