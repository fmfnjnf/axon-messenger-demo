import { useEffect, useState, useCallback, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { adminGetUsers } from '../../services/adminApi'
import UserTable from '../../components/admin/UserTable'

const inputStyle = {
  background: 'var(--surface-2)',
  border: '1px solid var(--border-md)',
  borderRadius: 8,
  padding: '8px 12px',
  color: 'var(--text-1)',
  fontSize: 13,
  outline: 'none',
  fontFamily: 'var(--font-ui)',
}

export default function AdminUsers() {
  const { t } = useTranslation()

  const ROLES = [
    { value: '',          label: t('admin.users.roleAll') },
    { value: 'user',      label: t('admin.users.roleUser') },
    { value: 'moderator', label: t('admin.users.roleModerator') },
    { value: 'admin',     label: t('admin.users.roleAdmin') },
  ]

  const [users, setUsers]       = useState([])
  const [loading, setLoading]   = useState(true)
  const [search, setSearch]     = useState('')
  const [role, setRole]         = useState('')
  const [page, setPage]         = useState(1)
  const [total, setTotal]       = useState(0)

  const limit = 20
  const searchTimer = useRef(null)

  const fetchUsers = useCallback(async (q, r, p) => {
    setLoading(true)
    try {
      const res = await adminGetUsers({ q: q || undefined, role: r || undefined, page: p, limit })
      setUsers(res.data.data.users)
      setTotal(res.data.data.pagination.total)
    } catch (err) {
      console.error('fetchUsers error:', err)
    } finally {
      setLoading(false)
    }
  }, [])

  // Initial + page/role changes fetch immediately
  useEffect(() => {
    fetchUsers(search, role, page)
  }, [role, page]) // eslint-disable-line

  // Debounce search input
  const handleSearch = (value) => {
    setSearch(value)
    setPage(1)
    clearTimeout(searchTimer.current)
    searchTimer.current = setTimeout(() => fetchUsers(value, role, 1), 350)
  }

  const handleRoleFilter = (value) => {
    setRole(value)
    setPage(1)
  }

  const totalPages = Math.ceil(total / limit)

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 20, maxWidth: 1200 }}>

      {/* Toolbar */}
      <div style={{
        display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap',
      }}>
        {/* Search */}
        <div style={{ position: 'relative', flex: '1 1 260px', maxWidth: 340 }}>
          <span style={{
            position: 'absolute', left: 10, top: '50%', transform: 'translateY(-50%)',
            color: 'var(--text-3)', pointerEvents: 'none',
          }}>
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
              <circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/>
            </svg>
          </span>
          <input
            type="text"
            placeholder={t('admin.users.searchPlaceholder')}
            value={search}
            onChange={e => handleSearch(e.target.value)}
            style={{ ...inputStyle, paddingLeft: 32, width: '100%', boxSizing: 'border-box' }}
            onFocus={e => e.target.style.borderColor = 'var(--accent)'}
            onBlur={e => e.target.style.borderColor = 'var(--border-md)'}
          />
        </div>

        {/* Role filter */}
        <select
          value={role}
          onChange={e => handleRoleFilter(e.target.value)}
          style={{ ...inputStyle, cursor: 'pointer', minWidth: 130 }}
        >
          {ROLES.map(r => <option key={r.value} value={r.value}>{r.label}</option>)}
        </select>

        {/* Count */}
        <span style={{ fontSize: 12, color: 'var(--text-3)', marginLeft: 'auto' }}>
          {loading ? '…' : t('admin.users.count', { count: total })}
        </span>
      </div>

      {/* Table card */}
      <div style={{
        background: 'var(--surface-2)',
        border: '1px solid var(--border)',
        borderRadius: 12,
        overflow: 'hidden',
      }}>
        <UserTable
          users={users}
          loading={loading}
          onRefresh={() => fetchUsers(search, role, page)}
        />
      </div>

      {/* Pagination */}
      {totalPages > 1 && (
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8 }}>
          <button
            disabled={page <= 1}
            onClick={() => setPage(p => p - 1)}
            style={{
              background: 'var(--surface-2)', border: '1px solid var(--border-md)',
              borderRadius: 8, padding: '6px 14px', color: 'var(--text-2)',
              fontSize: 12, cursor: page <= 1 ? 'not-allowed' : 'pointer',
              opacity: page <= 1 ? 0.4 : 1,
            }}
          >
            {t('admin.users.prev')}
          </button>

          <span style={{ fontSize: 12, color: 'var(--text-3)' }}>
            {t('admin.users.page', { page, total: totalPages })}
          </span>

          <button
            disabled={page >= totalPages}
            onClick={() => setPage(p => p + 1)}
            style={{
              background: 'var(--surface-2)', border: '1px solid var(--border-md)',
              borderRadius: 8, padding: '6px 14px', color: 'var(--text-2)',
              fontSize: 12, cursor: page >= totalPages ? 'not-allowed' : 'pointer',
              opacity: page >= totalPages ? 0.4 : 1,
            }}
          >
            {t('admin.users.next')}
          </button>
        </div>
      )}
    </div>
  )
}
