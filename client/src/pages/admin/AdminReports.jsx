import { useEffect, useState, useCallback } from 'react'
import { useTranslation } from 'react-i18next'
import { moderationGetReports } from '../../services/adminApi'
import ReportsTable from '../../components/admin/ReportsTable'

export default function AdminReports() {
  const { t } = useTranslation()

  const STATUS_TABS = [
    { value: '',         label: t('admin.reports.tabAll') },
    { value: 'pending',  label: t('admin.reports.tabPending') },
    { value: 'reviewed', label: t('admin.reports.tabReviewed') },
    { value: 'rejected', label: t('admin.reports.tabRejected') },
  ]

  const [reports, setReports] = useState([])
  const [loading, setLoading] = useState(true)
  const [status,  setStatus]  = useState('pending')
  const [page,    setPage]    = useState(1)
  const [total,   setTotal]   = useState(0)

  const limit = 20

  const fetchReports = useCallback(async (s, p) => {
    setLoading(true)
    try {
      const res = await moderationGetReports({ status: s || undefined, page: p, limit })
      setReports(res.data.data.reports)
      setTotal(res.data.data.pagination.total)
    } catch (err) {
      console.error('fetchReports error:', err)
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => { fetchReports(status, page) }, [status, page, fetchReports])

  const handleStatusChange = (value) => { setStatus(value); setPage(1) }

  const totalPages = Math.ceil(total / limit)

  return (
    <div className="flex flex-col gap-5" style={{ maxWidth: 860 }}>

      {/* Page header */}
      <div className="flex items-end justify-between">
        <div>
          <h1 className="text-base font-semibold tracking-tight" style={{ color: 'var(--text-1)', fontFamily: 'var(--font-display)', letterSpacing: '-0.02em' }}>
            {t('admin.reports.title', { defaultValue: 'Reports' })}
          </h1>
          <p className="text-xs mt-0.5" style={{ color: 'var(--text-3)' }}>
            {loading ? '…' : t('admin.reports.count', { count: total })}
          </p>
        </div>
      </div>

      {/* Segmented tab bar */}
      <div
        className="inline-flex items-center gap-0.5 p-0.5 rounded-xl self-start"
        style={{ background: 'var(--surface-3)', border: '1px solid var(--border)' }}
      >
        {STATUS_TABS.map(tab => {
          const active = status === tab.value
          return (
            <button
              key={tab.value}
              onClick={() => handleStatusChange(tab.value)}
              className="px-3.5 py-1.5 rounded-lg text-xs font-medium transition-all duration-100"
              style={{
                background:   active ? 'var(--surface-1)' : 'transparent',
                color:        active ? 'var(--text-1)'    : 'var(--text-3)',
                border:       active ? '1px solid var(--border-md)' : '1px solid transparent',
                boxShadow:    active ? '0 1px 2px rgba(0,0,0,0.08)' : 'none',
              }}
            >
              {tab.label}
            </button>
          )
        })}
      </div>

      {/* Cards */}
      <ReportsTable
        reports={reports}
        loading={loading}
        onRefresh={() => fetchReports(status, page)}
      />

      {/* Pagination */}
      {totalPages > 1 && (
        <div className="flex items-center justify-center gap-3 pt-1">
          <button
            disabled={page <= 1}
            onClick={() => setPage(p => p - 1)}
            className="px-4 py-1.5 rounded-lg text-xs font-medium transition-opacity disabled:opacity-30"
            style={{ background: 'var(--surface-2)', border: '1px solid var(--border-md)', color: 'var(--text-2)', cursor: page <= 1 ? 'not-allowed' : 'pointer' }}
          >
            {t('admin.reports.prev')}
          </button>
          <span className="text-xs tabular-nums" style={{ color: 'var(--text-3)' }}>
            {t('admin.reports.page', { page, total: totalPages })}
          </span>
          <button
            disabled={page >= totalPages}
            onClick={() => setPage(p => p + 1)}
            className="px-4 py-1.5 rounded-lg text-xs font-medium transition-opacity disabled:opacity-30"
            style={{ background: 'var(--surface-2)', border: '1px solid var(--border-md)', color: 'var(--text-2)', cursor: page >= totalPages ? 'not-allowed' : 'pointer' }}
          >
            {t('admin.reports.next')}
          </button>
        </div>
      )}
    </div>
  )
}
