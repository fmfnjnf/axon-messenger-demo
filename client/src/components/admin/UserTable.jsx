import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useAuth } from '../../context/AuthContext'
import { adminSetRole, adminBanUser, adminUnbanUser } from '../../services/adminApi'
import Modal from './Modal'

// ── Helpers ───────────────────────────────────────────────────────────────────

const ROLE_STYLES = {
  admin:     { bg: 'rgba(91,124,246,0.14)', color: '#7B96F8', border: 'rgba(91,124,246,0.28)' },
  moderator: { bg: 'rgba(251,191,36,0.12)', color: '#FBBF24', border: 'rgba(251,191,36,0.25)' },
  user:      { bg: 'rgba(123,130,168,0.10)', color: '#7B82A8', border: 'rgba(123,130,168,0.2)' },
}

function RoleBadge({ role }) {
  const s = ROLE_STYLES[role] ?? ROLE_STYLES.user
  return (
    <span style={{
      display: 'inline-flex', alignItems: 'center',
      padding: '2px 9px', borderRadius: 20, fontSize: 11, fontWeight: 600,
      background: s.bg, color: s.color, border: `1px solid ${s.border}`,
      textTransform: 'capitalize', letterSpacing: '0.02em',
    }}>
      {role}
    </span>
  )
}

function StatusBadge({ isBanned, isMuted }) {
  const { t } = useTranslation()
  if (isBanned) return (
    <span style={{
      display: 'inline-flex', alignItems: 'center', gap: 5,
      padding: '2px 9px', borderRadius: 20, fontSize: 11, fontWeight: 600,
      background: 'rgba(248,113,113,0.12)', color: 'var(--danger)', border: '1px solid rgba(248,113,113,0.25)',
    }}>
      <span style={{ width:5, height:5, borderRadius:'50%', background:'currentColor', display:'inline-block' }}/>
      {t('admin.userTable.statusBanned')}
    </span>
  )
  if (isMuted) return (
    <span style={{
      display: 'inline-flex', alignItems: 'center', gap: 5,
      padding: '2px 9px', borderRadius: 20, fontSize: 11, fontWeight: 600,
      background: 'rgba(251,191,36,0.12)', color: 'var(--warning)', border: '1px solid rgba(251,191,36,0.25)',
    }}>
      <span style={{ width:5, height:5, borderRadius:'50%', background:'currentColor', display:'inline-block' }}/>
      {t('admin.userTable.statusMuted')}
    </span>
  )
  return (
    <span style={{
      display: 'inline-flex', alignItems: 'center', gap: 5,
      padding: '2px 9px', borderRadius: 20, fontSize: 11, fontWeight: 600,
      background: 'rgba(34,197,94,0.10)', color: 'var(--online)', border: '1px solid rgba(34,197,94,0.22)',
    }}>
      <span style={{ width:5, height:5, borderRadius:'50%', background:'currentColor', display:'inline-block' }}/>
      {t('admin.userTable.statusActive')}
    </span>
  )
}

function Avatar({ user }) {
  const classes = ['avatar-a','avatar-b','avatar-c','avatar-d','avatar-e','avatar-f']
  const cls = classes[(user.id ?? 0) % classes.length]
  if (user.avatar_url) {
    return <img src={user.avatar_url} alt="" width={32} height={32} loading="lazy" decoding="async" style={{ width:32, height:32, borderRadius:'50%', objectFit:'cover' }} />
  }
  return (
    <div className={cls} style={{
      width:32, height:32, borderRadius:'50%',
      display:'flex', alignItems:'center', justifyContent:'center',
      fontSize:12, fontWeight:700, color:'#fff', flexShrink:0,
    }}>
      {user.full_name?.[0]?.toUpperCase() ?? '?'}
    </div>
  )
}

const btnBase = {
  display: 'inline-flex', alignItems: 'center', gap: 5,
  padding: '5px 11px', borderRadius: 7, fontSize: 12, fontWeight: 500,
  border: '1px solid transparent', cursor: 'pointer', transition: 'opacity 0.15s',
}

// ── Main component ────────────────────────────────────────────────────────────

export default function UserTable({ users, loading, onRefresh }) {
  const { t, i18n } = useTranslation()
  const { user: me } = useAuth()
  const isAdmin = me?.role === 'admin'

  const [actionLoading, setActionLoading] = useState({})
  const [banModal, setBanModal] = useState({ open: false, userId: null, userName: '' })
  const [banReason, setBanReason] = useState('')
  const [banError, setBanError] = useState('')

  const setLoading = (id, val) => setActionLoading(prev => ({ ...prev, [id]: val }))

  const handleRoleChange = async (userId, newRole) => {
    setLoading(userId, true)
    try {
      await adminSetRole(userId, newRole)
      onRefresh()
    } catch (err) {
      console.error('Role change failed:', err)
    } finally {
      setLoading(userId, false)
    }
  }

  const openBanModal = (userId, userName) => {
    setBanReason('')
    setBanError('')
    setBanModal({ open: true, userId, userName })
  }

  const handleBan = async () => {
    setBanError('')
    setLoading(banModal.userId, true)
    try {
      await adminBanUser(banModal.userId, banReason.trim() || undefined)
      setBanModal({ open: false, userId: null, userName: '' })
      onRefresh()
    } catch (err) {
      setBanError(err.response?.data?.error ?? t('admin.userTable.failedBan'))
    } finally {
      setLoading(banModal.userId, false)
    }
  }

  const handleUnban = async (userId) => {
    setLoading(userId, true)
    try {
      await adminUnbanUser(userId)
      onRefresh()
    } catch (err) {
      console.error('Unban failed:', err)
    } finally {
      setLoading(userId, false)
    }
  }

  if (loading) {
    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: 10, padding: '8px 0' }}>
        {[...Array(6)].map((_, i) => (
          <div key={i} style={{
            height: 52, borderRadius: 8, background: 'var(--surface-3)',
            opacity: 1 - i * 0.12,
            animation: 'pulse 1.5s ease-in-out infinite',
          }} />
        ))}
      </div>
    )
  }

  if (!users.length) {
    return (
      <div style={{ textAlign: 'center', padding: '48px 20px', color: 'var(--text-3)', fontSize: 13 }}>
        {t('admin.userTable.noUsers')}
      </div>
    )
  }

  return (
    <>
      <div style={{ overflowX: 'auto' }}>
        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
          <thead>
            <tr style={{ borderBottom: '1px solid var(--border)' }}>
              {[t('admin.userTable.colUser'), t('admin.userTable.colEmail'), t('admin.userTable.colRole'), t('admin.userTable.colStatus'), t('admin.userTable.colJoined'), isAdmin ? t('admin.userTable.colActions') : null]
                .filter(Boolean)
                .map(h => (
                  <th key={h} style={{
                    padding: '10px 16px', textAlign: 'left',
                    fontSize: 11, fontWeight: 600, color: 'var(--text-3)',
                    textTransform: 'uppercase', letterSpacing: '0.06em',
                    whiteSpace: 'nowrap',
                  }}>
                    {h}
                  </th>
                ))}
            </tr>
          </thead>
          <tbody>
            {users.map(u => (
              <tr
                key={u.id}
                style={{
                  borderBottom: '1px solid var(--border)',
                  transition: 'background 0.1s',
                  background: u.is_banned ? 'rgba(248,113,113,0.04)' : 'transparent',
                }}
                onMouseEnter={e => { e.currentTarget.style.background = u.is_banned ? 'rgba(248,113,113,0.09)' : 'var(--surface-3)' }}
                onMouseLeave={e => { e.currentTarget.style.background = u.is_banned ? 'rgba(248,113,113,0.04)' : 'transparent' }}
              >
                {/* User */}
                <td style={{ padding: '12px 16px', whiteSpace: 'nowrap' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                    <Avatar user={u} />
                    <div>
                      <div style={{ fontWeight: 500, color: 'var(--text-1)' }}>{u.full_name}</div>
                      {u.username && (
                        <div style={{ fontSize: 11, color: 'var(--text-3)' }}>@{u.username}</div>
                      )}
                    </div>
                  </div>
                </td>

                {/* Email */}
                <td style={{ padding: '12px 16px', color: 'var(--text-2)', maxWidth: 200 }}>
                  <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', display: 'block' }}>
                    {u.email}
                  </span>
                </td>

                {/* Role */}
                <td style={{ padding: '12px 16px', whiteSpace: 'nowrap' }}>
                  {isAdmin && u.id !== me?.id ? (
                    <select
                      value={u.role}
                      disabled={!!actionLoading[u.id]}
                      onChange={e => handleRoleChange(u.id, e.target.value)}
                      style={{
                        background: 'var(--surface-3)',
                        border: '1px solid var(--border-md)',
                        color: 'var(--text-1)',
                        borderRadius: 7, padding: '4px 8px', fontSize: 12,
                        cursor: 'pointer', outline: 'none',
                        opacity: actionLoading[u.id] ? 0.5 : 1,
                      }}
                    >
                      <option value="user">user</option>
                      <option value="moderator">moderator</option>
                      <option value="admin">admin</option>
                    </select>
                  ) : (
                    <RoleBadge role={u.role} />
                  )}
                </td>

                {/* Status */}
                <td style={{ padding: '12px 16px', whiteSpace: 'nowrap' }}>
                  <StatusBadge isBanned={u.is_banned} isMuted={u.is_muted} />
                </td>

                {/* Joined */}
                <td style={{ padding: '12px 16px', color: 'var(--text-3)', whiteSpace: 'nowrap', fontSize: 12 }}>
                  {new Date(u.created_at).toLocaleDateString(i18n.language === 'ru' ? 'ru-RU' : 'en-GB', { day: '2-digit', month: 'short', year: 'numeric' })}
                </td>

                {/* Actions (admin only) */}
                {isAdmin && (
                  <td style={{ padding: '12px 16px', whiteSpace: 'nowrap' }}>
                    {u.id === me?.id ? (
                      <span style={{ fontSize: 11, color: 'var(--text-3)' }}>{t('admin.userTable.you')}</span>
                    ) : u.is_banned ? (
                      <button
                        disabled={!!actionLoading[u.id]}
                        onClick={() => handleUnban(u.id)}
                        style={{
                          ...btnBase,
                          background: 'rgba(34,197,94,0.1)',
                          color: 'var(--online)',
                          borderColor: 'rgba(34,197,94,0.25)',
                          opacity: actionLoading[u.id] ? 0.5 : 1,
                        }}
                      >
                        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5"><polyline points="20 6 9 17 4 12"/></svg>
                        {t('admin.userTable.unban')}
                      </button>
                    ) : (
                      <button
                        disabled={!!actionLoading[u.id]}
                        onClick={() => openBanModal(u.id, u.full_name)}
                        style={{
                          ...btnBase,
                          background: 'rgba(248,113,113,0.1)',
                          color: 'var(--danger)',
                          borderColor: 'rgba(248,113,113,0.25)',
                          opacity: actionLoading[u.id] ? 0.5 : 1,
                        }}
                      >
                        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5"><circle cx="12" cy="12" r="10"/><line x1="4.93" y1="4.93" x2="19.07" y2="19.07"/></svg>
                        {t('admin.userTable.ban')}
                      </button>
                    )}
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Ban modal */}
      <Modal
        open={banModal.open}
        onClose={() => setBanModal({ open: false, userId: null, userName: '' })}
        title={t('admin.userTable.banTitle', { name: banModal.userName })}
      >
        <p style={{ fontSize: 13, color: 'var(--text-2)', margin: '0 0 16px' }}>
          {t('admin.userTable.banDesc')}
        </p>
        <textarea
          value={banReason}
          onChange={e => setBanReason(e.target.value)}
          placeholder={t('admin.userTable.banReason')}
          rows={3}
          style={{
            width: '100%', boxSizing: 'border-box',
            background: 'var(--surface-3)',
            border: '1px solid var(--border-md)',
            borderRadius: 8, padding: '10px 12px',
            color: 'var(--text-1)', fontSize: 13,
            resize: 'vertical', outline: 'none',
            fontFamily: 'var(--font-ui)',
          }}
        />
        {banError && (
          <p style={{ fontSize: 12, color: 'var(--danger)', margin: '8px 0 0' }}>{banError}</p>
        )}
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10, marginTop: 20 }}>
          <button
            onClick={() => setBanModal({ open: false, userId: null, userName: '' })}
            style={{ ...btnBase, background: 'var(--surface-3)', color: 'var(--text-2)', borderColor: 'var(--border-md)' }}
          >
            {t('admin.userTable.cancel')}
          </button>
          <button
            onClick={handleBan}
            disabled={!!actionLoading[banModal.userId]}
            style={{
              ...btnBase,
              background: 'rgba(248,113,113,0.15)',
              color: 'var(--danger)',
              borderColor: 'rgba(248,113,113,0.3)',
              opacity: actionLoading[banModal.userId] ? 0.5 : 1,
            }}
          >
            {t('admin.userTable.confirmBan')}
          </button>
        </div>
      </Modal>

      <style>{`@keyframes pulse { 0%,100%{opacity:.6} 50%{opacity:1} }`}</style>
    </>
  )
}
