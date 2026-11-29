export default function StatsCard({ label, value, icon, color = 'var(--accent)', delta, loading }) {
  return (
    <div style={{
      background: 'var(--surface-2)',
      border: '1px solid var(--border)',
      borderRadius: 12,
      padding: '20px 22px',
      display: 'flex',
      flexDirection: 'column',
      gap: 14,
      transition: 'border-color 0.2s',
    }}
      onMouseEnter={e => e.currentTarget.style.borderColor = 'var(--border-md)'}
      onMouseLeave={e => e.currentTarget.style.borderColor = 'var(--border)'}
    >
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
        <span style={{ fontSize: 12, fontWeight: 500, color: 'var(--text-2)', textTransform: 'uppercase', letterSpacing: '0.06em' }}>
          {label}
        </span>
        <div style={{
          width: 34, height: 34, borderRadius: 9,
          background: `${color}18`,
          border: `1px solid ${color}30`,
          display: 'flex', alignItems: 'center', justifyContent: 'center',
          color,
        }}>
          {icon}
        </div>
      </div>

      <div>
        {loading ? (
          <div style={{
            height: 32, width: 80, borderRadius: 6,
            background: 'var(--surface-3)',
            animation: 'pulse 1.5s ease-in-out infinite',
          }} />
        ) : (
          <div style={{
            fontFamily: 'var(--font-display)',
            fontSize: 30,
            fontWeight: 700,
            color: 'var(--text-1)',
            lineHeight: 1,
            letterSpacing: '-0.03em',
          }}>
            {value ?? '—'}
          </div>
        )}
        {delta != null && !loading && (
          <div style={{ fontSize: 11, color: 'var(--text-3)', marginTop: 4 }}>
            {delta}
          </div>
        )}
      </div>
    </div>
  )
}
