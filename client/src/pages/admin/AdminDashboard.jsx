import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { adminGetStats, moderationGetReports } from '../../services/adminApi'
import StatsCard from '../../components/admin/StatsCard'
import VideoTranscoderWidget from '../../components/admin/VideoTranscoderWidget'

// ── Icons ─────────────────────────────────────────────────────────────────────

const IconUsers = () => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
    <path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/>
    <path d="M23 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/>
  </svg>
)
const IconBanned = () => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
    <circle cx="12" cy="12" r="10"/><line x1="4.93" y1="4.93" x2="19.07" y2="19.07"/>
  </svg>
)
const IconFlag = () => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
    <path d="M4 15s1-1 4-1 5 2 8 2 4-1 4-1V3s-1 1-4 1-5-2-8-2-4 1-4 1z"/><line x1="4" y1="22" x2="4" y2="15"/>
  </svg>
)
const IconClock = () => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
    <circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/>
  </svg>
)
const IconMods = () => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
    <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/>
  </svg>
)

const TARGET_ICONS = { message:'💬', post:'📄', chat:'👥', channel:'📢', user:'👤' }

const STATUS_COLORS = {
  pending:  { bg:'rgba(251,191,36,0.12)',  color:'#FBBF24', border:'rgba(251,191,36,0.25)' },
  reviewed: { bg:'rgba(34,197,94,0.10)',   color:'#22C55E', border:'rgba(34,197,94,0.22)' },
  rejected: { bg:'rgba(248,113,113,0.12)', color:'#F87171', border:'rgba(248,113,113,0.25)' },
}

// ── Component ─────────────────────────────────────────────────────────────────

export default function AdminDashboard() {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const [stats, setStats] = useState(null)
  const [recentReports, setRecentReports] = useState([])
  const [statsLoading, setStatsLoading] = useState(true)
  const [reportsLoading, setReportsLoading] = useState(true)

  useEffect(() => {
    adminGetStats()
      .then(res => setStats(res.data.data))
      .catch(console.error)
      .finally(() => setStatsLoading(false))

    moderationGetReports({ status: 'pending', page: 1, limit: 8 })
      .then(res => setRecentReports(res.data.data.reports))
      .catch(console.error)
      .finally(() => setReportsLoading(false))
  }, [])

  const s = stats

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 28, maxWidth: 1200 }}>

      {/* Stats grid */}
      <section>
        <h2 style={{
          fontFamily: 'var(--font-display)', fontSize: 13, fontWeight: 600,
          color: 'var(--text-3)', textTransform: 'uppercase', letterSpacing: '0.08em',
          margin: '0 0 14px',
        }}>
          {t('admin.dashboard.overviewTitle')}
        </h2>
        <div style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fill, minmax(190px, 1fr))',
          gap: 14,
        }}>
          <StatsCard label={t('admin.dashboard.statUsers')}          value={s?.users.total}      icon={<IconUsers />}  color="var(--accent)"  loading={statsLoading} />
          <StatsCard label={t('admin.dashboard.statModerators')}     value={s?.users.moderators} icon={<IconMods />}   color="#FBBF24"        loading={statsLoading} />
          <StatsCard label={t('admin.dashboard.statBanned')}         value={s?.users.banned}     icon={<IconBanned />} color="var(--danger)"  loading={statsLoading} />
          <StatsCard label={t('admin.dashboard.statTotalReports')}   value={s?.reports.total}    icon={<IconFlag />}   color="#A78BFA"        loading={statsLoading} />
          <StatsCard label={t('admin.dashboard.statPendingReports')} value={s?.reports.pending}  icon={<IconClock />}  color="var(--warning)" loading={statsLoading}
            delta={s?.reports.pending > 0 ? t('admin.dashboard.requireAttention', { count: s.reports.pending }) : t('admin.dashboard.allClear')} />
        </div>
      </section>

      {/* Two-column row */}
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 20 }}>

        {/* Recent pending reports */}
        <section style={{
          background: 'var(--surface-2)',
          border: '1px solid var(--border)',
          borderRadius: 12,
          overflow: 'hidden',
        }}>
          <div style={{
            display: 'flex', alignItems: 'center', justifyContent: 'space-between',
            padding: '16px 20px',
            borderBottom: '1px solid var(--border)',
          }}>
            <h3 style={{
              margin: 0, fontFamily: 'var(--font-display)', fontSize: 14, fontWeight: 600,
              color: 'var(--text-1)', letterSpacing: '-0.02em',
            }}>
              {t('admin.dashboard.pendingReportsTitle')}
            </h3>
            <button
              onClick={() => navigate('/admin/reports')}
              style={{
                background: 'none', border: 'none', cursor: 'pointer',
                fontSize: 12, color: 'var(--accent-hi)', padding: 0,
              }}
            >
              {t('admin.dashboard.viewAll')}
            </button>
          </div>

          <div style={{ padding: '8px 0' }}>
            {reportsLoading ? (
              <div style={{ padding: '16px 20px', color: 'var(--text-3)', fontSize: 13 }}>{t('admin.dashboard.loading')}</div>
            ) : recentReports.length === 0 ? (
              <div style={{ padding: '24px 20px', textAlign: 'center', color: 'var(--text-3)', fontSize: 13 }}>
                {t('admin.dashboard.noPendingReports')}
              </div>
            ) : recentReports.map(r => {
              const sc = STATUS_COLORS[r.status] ?? STATUS_COLORS.pending
              return (
                <div
                  key={r.id}
                  style={{
                    display: 'flex', alignItems: 'center', justifyContent: 'space-between',
                    padding: '10px 20px', gap: 12,
                    borderBottom: '1px solid var(--border)',
                    transition: 'background 0.1s',
                    cursor: 'pointer',
                  }}
                  onClick={() => navigate('/admin/reports')}
                  onMouseEnter={e => e.currentTarget.style.background = 'var(--surface-3)'}
                  onMouseLeave={e => e.currentTarget.style.background = 'transparent'}
                >
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontSize: 12, fontWeight: 500, color: 'var(--text-1)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                      {TARGET_ICONS[r.target_type] ?? '•'} {r.target_type} #{r.target_id}
                      <span style={{ color: 'var(--text-3)', marginLeft: 6 }}>{t('admin.dashboard.by')} {r.reporter_name}</span>
                    </div>
                    <div style={{ fontSize: 11, color: 'var(--text-2)', marginTop: 2, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {r.reason}
                    </div>
                  </div>
                  <span style={{
                    flexShrink: 0, padding: '2px 8px', borderRadius: 20,
                    fontSize: 10, fontWeight: 600, textTransform: 'capitalize',
                    background: sc.bg, color: sc.color, border: `1px solid ${sc.border}`,
                  }}>
                    {r.status}
                  </span>
                </div>
              )
            })}
          </div>
        </section>

        {/* Message stats */}
        <section style={{
          background: 'var(--surface-2)',
          border: '1px solid var(--border)',
          borderRadius: 12,
          overflow: 'hidden',
        }}>
          <div style={{
            padding: '16px 20px',
            borderBottom: '1px solid var(--border)',
          }}>
            <h3 style={{
              margin: 0, fontFamily: 'var(--font-display)', fontSize: 14, fontWeight: 600,
              color: 'var(--text-1)', letterSpacing: '-0.02em',
            }}>
              {t('admin.dashboard.contentStatsTitle')}
            </h3>
          </div>
          <div style={{ padding: '20px' }}>
            {[
              { label: t('admin.dashboard.statTotalMessages'),   value: s?.messages.total,       color: 'var(--accent)'   },
              { label: t('admin.dashboard.statDeletedMessages'), value: s?.messages.deleted,     color: 'var(--danger)'   },
              { label: t('admin.dashboard.statReportsReviewed'), value: s?.reports.reviewed,     color: 'var(--online)'   },
              { label: t('admin.dashboard.statReportsRejected'), value: s?.reports.rejected,     color: 'var(--text-3)'   },
              { label: t('admin.dashboard.statCurrentlyMuted'),  value: s?.mutes.active_mutes,   color: 'var(--warning)'  },
            ].map(({ label, value, color }) => (
              <div key={label} style={{
                display: 'flex', justifyContent: 'space-between', alignItems: 'center',
                padding: '11px 0',
                borderBottom: '1px solid var(--border)',
              }}>
                <span style={{ fontSize: 13, color: 'var(--text-2)' }}>{label}</span>
                {statsLoading ? (
                  <div style={{ width: 40, height: 16, borderRadius: 4, background: 'var(--surface-3)' }} />
                ) : (
                  <span style={{ fontFamily: 'var(--font-display)', fontSize: 16, fontWeight: 700, color }}>
                    {value ?? '—'}
                  </span>
                )}
              </div>
            ))}
          </div>
        </section>
      </div>

      {/* Video-note transcoder live widget — polls the server every 2s.
         Full width because the two progress bars need room to breathe;
         tall sibling sections would look cramped here anyway. */}
      <VideoTranscoderWidget />
    </div>
  )
}
