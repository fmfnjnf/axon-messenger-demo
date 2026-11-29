import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { adminGetVideoTranscoderStats } from '../../services/adminApi'

// Poll cadence. 2 s is slow enough to not burn CPU on the dashboard and
// fast enough that a bursty 10-kruzhok upload is visibly reflected in
// `running` / `waiting` while it runs.
const POLL_MS = 2000

// Status classification mirrors the server's semaphore semantics:
//   offline    → last fetch failed (server unreachable or error)
//   saturated  → queue is >75% full (new arrivals about to get raw fallback)
//   busy       → at least one encode running
//   idle       → both running and waiting are zero
function classify(stats, hasError) {
  if (hasError) return 'offline'
  if (!stats) return 'idle'
  if (stats.waiting >= Math.ceil(stats.maxQueueDepth * 0.75)) return 'saturated'
  if (stats.running > 0 || stats.waiting > 0) return 'busy'
  return 'idle'
}

const STATUS_DOT_COLOR = {
  idle:      'var(--text-3)',
  busy:      'var(--online)',
  saturated: 'var(--warning)',
  offline:   'var(--danger)',
}

function Bar({ value, max, color }) {
  const pct = max > 0 ? Math.min(100, (value / max) * 100) : 0
  return (
    <div style={{
      position: 'relative',
      flex: 1,
      height: 8,
      borderRadius: 999,
      background: 'var(--surface-3)',
      overflow: 'hidden',
    }}>
      <div style={{
        position: 'absolute', inset: 0,
        width: `${pct}%`,
        background: color,
        borderRadius: 999,
        transition: 'width 0.35s cubic-bezier(0.22, 1, 0.36, 1), background 0.2s',
      }} />
    </div>
  )
}

export default function VideoTranscoderWidget() {
  const { t } = useTranslation()
  const [stats, setStats]   = useState(null)
  const [hasError, setHasError] = useState(false)
  const timerRef = useRef(null)

  useEffect(() => {
    let cancelled = false

    const fetchOnce = () => {
      adminGetVideoTranscoderStats()
        .then(res => {
          if (cancelled) return
          setStats(res.data.data)
          setHasError(false)
        })
        .catch(() => {
          if (cancelled) return
          setHasError(true)
        })
    }

    const start = () => {
      if (timerRef.current) return
      fetchOnce()
      timerRef.current = setInterval(fetchOnce, POLL_MS)
    }
    const stop = () => {
      if (!timerRef.current) return
      clearInterval(timerRef.current)
      timerRef.current = null
    }

    // Pause polling when the tab is hidden — no reason to hit the server
    // while nobody is watching the dashboard. Resume on focus.
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') stop()
      else start()
    }

    start()
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      cancelled = true
      stop()
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [])

  const status   = classify(stats, hasError)
  const running  = stats?.running       ?? 0
  const waiting  = stats?.waiting       ?? 0
  const maxRun   = stats?.maxConcurrent ?? 0
  const maxWait  = stats?.maxQueueDepth ?? 0

  const runningColor = status === 'saturated' ? 'var(--warning)' : 'var(--accent)'
  const waitingColor = waiting === 0 ? 'var(--text-3)' : (status === 'saturated' ? 'var(--danger)' : 'var(--warning)')

  const statusLabel = {
    idle:      t('admin.dashboard.videoTranscoderStatusIdle'),
    busy:      t('admin.dashboard.videoTranscoderStatusBusy'),
    saturated: t('admin.dashboard.videoTranscoderStatusSaturated'),
    offline:   t('admin.dashboard.videoTranscoderStatusOffline'),
  }[status]

  return (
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
          {t('admin.dashboard.videoTranscoderTitle')}
        </h3>
        <span style={{
          display: 'inline-flex', alignItems: 'center', gap: 6,
          fontSize: 11, color: 'var(--text-2)',
          padding: '2px 10px 2px 8px', borderRadius: 999,
          background: 'var(--surface-3)',
          border: '1px solid var(--border)',
        }}>
          <span style={{
            width: 6, height: 6, borderRadius: '50%',
            background: STATUS_DOT_COLOR[status],
            // Pulse while busy so glance = "something is happening"
            animation: status === 'busy' || status === 'saturated'
              ? 'videoTranscoderPulse 1.4s ease-in-out infinite'
              : 'none',
          }} />
          {statusLabel}
        </span>
      </div>

      <div style={{ padding: '18px 20px 16px', display: 'flex', flexDirection: 'column', gap: 14 }}>
        {/* Running row */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
          <div style={{ flex: '0 0 110px', fontSize: 12, color: 'var(--text-2)' }}>
            {t('admin.dashboard.videoTranscoderRunning')}
          </div>
          <Bar value={running} max={maxRun} color={runningColor} />
          <div style={{
            flex: '0 0 72px', textAlign: 'right',
            fontFamily: 'var(--font-display)',
            fontVariantNumeric: 'tabular-nums',
            fontSize: 13, fontWeight: 600, color: 'var(--text-1)',
          }}>
            {running} / {maxRun}
          </div>
        </div>

        {/* Waiting row */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
          <div style={{ flex: '0 0 110px', fontSize: 12, color: 'var(--text-2)' }}>
            {t('admin.dashboard.videoTranscoderWaiting')}
          </div>
          <Bar value={waiting} max={maxWait} color={waitingColor} />
          <div style={{
            flex: '0 0 72px', textAlign: 'right',
            fontFamily: 'var(--font-display)',
            fontVariantNumeric: 'tabular-nums',
            fontSize: 13, fontWeight: 600, color: 'var(--text-1)',
          }}>
            {waiting} / {maxWait}
          </div>
        </div>

        <div style={{
          fontSize: 10, color: 'var(--text-3)',
          letterSpacing: '0.04em',
          textTransform: 'uppercase',
          marginTop: 2,
        }}>
          {t('admin.dashboard.videoTranscoderHint')}
        </div>
      </div>

      <style>{`
        @keyframes videoTranscoderPulse {
          0%, 100% { opacity: 1;   transform: scale(1); }
          50%      { opacity: 0.4; transform: scale(0.7); }
        }
      `}</style>
    </section>
  )
}
