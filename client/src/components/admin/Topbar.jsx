import { useLocation } from 'react-router-dom'
import { useTranslation } from 'react-i18next'

export default function Topbar() {
  const { t } = useTranslation()
  const { pathname } = useLocation()

  const TITLES = {
    '/admin':         { title: t('admin.topbar.dashboardTitle'), sub: t('admin.topbar.dashboardSub') },
    '/admin/users':   { title: t('admin.topbar.usersTitle'),     sub: t('admin.topbar.usersSub')     },
    '/admin/reports': { title: t('admin.topbar.reportsTitle'),   sub: t('admin.topbar.reportsSub')   },
  }

  const { title, sub } = TITLES[pathname] ?? { title: 'Admin', sub: '' }

  return (
    <header style={{
      height: 60,
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'space-between',
      padding: '0 28px',
      borderBottom: '1px solid var(--border)',
      background: 'var(--bg)',
      flexShrink: 0,
    }}>
      <div>
        <h1 style={{
          fontFamily: 'var(--font-display)',
          fontWeight: 700,
          fontSize: 16,
          color: 'var(--text-1)',
          margin: 0,
          letterSpacing: '-0.02em',
        }}>
          {title}
        </h1>
        {sub && (
          <p style={{ fontSize: 12, color: 'var(--text-3)', margin: 0, marginTop: 1 }}>
            {sub}
          </p>
        )}
      </div>

      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <div style={{
          padding: '4px 10px',
          borderRadius: 20,
          fontSize: 11,
          fontWeight: 600,
          background: 'rgba(34,197,94,0.1)',
          color: 'var(--online)',
          border: '1px solid rgba(34,197,94,0.2)',
          letterSpacing: '0.04em',
          textTransform: 'uppercase',
        }}>
          {t('admin.topbar.live')}
        </div>
      </div>
    </header>
  )
}
