import { useState, useMemo, useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { apiGetActiveDays } from '../api/messages';

function toDateKey(d) {
  const date = typeof d === 'string' ? new Date(d) : d;
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

export default function ActivityCalendar({ chatId, messages, onClose, onScrollToDay }) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language || 'en';

  const today = new Date();
  const todayKey = toDateKey(today);

  const [viewYear, setViewYear] = useState(today.getFullYear());
  const [viewMonth, setViewMonth] = useState(today.getMonth());

  // Weekday labels via Intl so they switch with the user's language.
  // 2024-01-01 was a Monday — step seven days from that anchor to fill
  // the row. Short form to match the compact 36-px cells.
  // lol
  //xdddddddddddd
  const dayLabels = useMemo(() => {
    const fmt = new Intl.DateTimeFormat(lang, { weekday: 'short' });
    const labels = [];
    for (let i = 0; i < 7; i++) {
      const d = new Date(Date.UTC(2024, 0, 1 + i));
      labels.push(fmt.format(d));
    }
    return labels;
  }, [lang]);

  // "Январь 2024" / "January 2024" — toLocaleString gives a locale-aware
  // month+year string. Some locales (Russian) lowercase the month; we
  // upper-case the first letter for visual consistency with headings
  // elsewhere in the app.
  const monthLabel = useMemo(() => {
    const d = new Date(viewYear, viewMonth, 1);
    const s = d.toLocaleString(lang, { month: 'long', year: 'numeric' });
    return s.charAt(0).toUpperCase() + s.slice(1);
  }, [viewYear, viewMonth, lang]);

  // Day → first message id of that day. Sourced from the server so the
  // calendar reflects the WHOLE chat history (not just the slice already
  // paginated into the client) AND has an anchor message id ready, so
  // tapping a day cell can route through jumpToMessage even when the
  // target day is outside the loaded slice.
  const [serverDayMap, setServerDayMap] = useState(null);
  useEffect(() => {
    if (!chatId) return;
    let cancelled = false;
    const tz = (() => {
      try {
        return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
      } catch {
        return 'UTC';
      }
    })();
    apiGetActiveDays(chatId, tz)
      .then((res) => {
        if (cancelled) return;
        const days = res?.data?.data?.days;
        if (Array.isArray(days)) {
          const map = new Map();
          for (const d of days) {
            // Server returns [{day, first_id}]; older clients pre-fix
            // returned plain strings — accept both for forward-compat.
            if (typeof d === 'string') map.set(d, null);
            else if (d && d.day) map.set(d.day, d.first_id ?? null);
          }
          setServerDayMap(map);
        }
      })
      .catch(() => {
        /* keep falling back to local-derived days */
      });
    return () => {
      cancelled = true;
    };
  }, [chatId]);

  const dayMap = useMemo(() => {
    if (serverDayMap) return serverDayMap;
    // Fallback: derive from currently-loaded messages while server fetch
    // is pending or the chat id is unavailable. Picks the smallest id per
    // day so the click target points at the day's first message.
    const map = new Map();
    (messages || []).forEach((msg) => {
      if (String(msg.id).startsWith('temp-') || !msg.created_at) return;
      const key = toDateKey(new Date(msg.created_at));
      const cur = map.get(key);
      if (cur == null || Number(msg.id) < Number(cur)) map.set(key, msg.id);
    });
    return map;
  }, [messages, serverDayMap]);
  const activeDays = dayMap;

  // Build calendar grid (Monday-first)
  const cells = useMemo(() => {
    const firstDow = new Date(viewYear, viewMonth, 1).getDay(); // 0=Sun
    const daysInMonth = new Date(viewYear, viewMonth + 1, 0).getDate();
    const offset = (firstDow + 6) % 7; // Mon=0 … Sun=6
    const grid = [];
    for (let i = 0; i < offset; i++) grid.push(null);
    for (let d = 1; d <= daysInMonth; d++) grid.push(d);
    return grid;
  }, [viewYear, viewMonth]);

  const prevMonth = () => {
    if (viewMonth === 0) {
      setViewMonth(11);
      setViewYear((y) => y - 1);
    } else setViewMonth((m) => m - 1);
  };
  const nextMonth = () => {
    if (viewMonth === 11) {
      setViewMonth(0);
      setViewYear((y) => y + 1);
    } else setViewMonth((m) => m + 1);
  };

  const isFutureMonth =
    viewYear > today.getFullYear() ||
    (viewYear === today.getFullYear() && viewMonth >= today.getMonth());

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center"
      style={{
        background: 'rgba(0,0,0,0.58)',
        backdropFilter: 'blur(8px)',
        WebkitBackdropFilter: 'blur(8px)',
      }}
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        style={{
          background: 'var(--surface-2)',
          border: '1px solid var(--border-md)',
          borderRadius: 20,
          padding: '20px 18px',
          width: 302,
          boxShadow: '0 32px 80px rgba(0,0,0,0.7), 0 0 0 1px rgba(255,255,255,0.04)',
        }}
      >
        {/* ── Title ─────────────────────────────────────────────────── */}
        <div className="flex items-center justify-between mb-5">
          <span
            style={{
              fontFamily: 'var(--font-display)',
              fontWeight: 700,
              fontSize: 13,
              color: 'var(--text-1)',
              letterSpacing: '-0.01em',
            }}
          >
            {t('calendar.title')}
          </span>
          <button
            onClick={onClose}
            className="w-6 h-6 flex items-center justify-center rounded-lg transition-colors"
            style={{ color: 'var(--text-3)', background: 'transparent' }}
            onMouseEnter={(e) => {
              e.currentTarget.style.background = 'var(--surface-3)';
              e.currentTarget.style.color = 'var(--text-2)';
            }}
            onMouseLeave={(e) => {
              e.currentTarget.style.background = 'transparent';
              e.currentTarget.style.color = 'var(--text-3)';
            }}
          >
            <svg
              width="10"
              height="10"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.5"
            >
              <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        </div>

        {/* ── Month nav ─────────────────────────────────────────────── */}
        <div className="flex items-center justify-between mb-3">
          <button
            onClick={prevMonth}
            className="w-7 h-7 flex items-center justify-center rounded-lg transition-colors"
            style={{ color: 'var(--text-3)' }}
            onMouseEnter={(e) => {
              e.currentTarget.style.background = 'var(--surface-3)';
              e.currentTarget.style.color = 'var(--text-1)';
            }}
            onMouseLeave={(e) => {
              e.currentTarget.style.background = 'transparent';
              e.currentTarget.style.color = 'var(--text-3)';
            }}
          >
            <svg
              width="11"
              height="11"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.5"
            >
              <path strokeLinecap="round" strokeLinejoin="round" d="M15 19l-7-7 7-7" />
            </svg>
          </button>

          <span
            style={{
              fontFamily: 'var(--font-display)',
              fontWeight: 600,
              fontSize: 13,
              color: 'var(--text-1)',
            }}
          >
            {monthLabel}
          </span>

          <button
            onClick={nextMonth}
            disabled={isFutureMonth}
            className="w-7 h-7 flex items-center justify-center rounded-lg transition-colors disabled:opacity-30"
            style={{ color: 'var(--text-3)' }}
            onMouseEnter={(e) => {
              if (!isFutureMonth) {
                e.currentTarget.style.background = 'var(--surface-3)';
                e.currentTarget.style.color = 'var(--text-1)';
              }
            }}
            onMouseLeave={(e) => {
              e.currentTarget.style.background = 'transparent';
              e.currentTarget.style.color = 'var(--text-3)';
            }}
          >
            <svg
              width="11"
              height="11"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.5"
            >
              <path strokeLinecap="round" strokeLinejoin="round" d="M9 5l7 7-7 7" />
            </svg>
          </button>
        </div>

        {/* ── Day-of-week labels ─────────────────────────────────────── */}
        <div className="grid grid-cols-7 mb-1.5">
          {dayLabels.map((d, i) => (
            <div
              key={i}
              style={{
                textAlign: 'center',
                fontSize: 10,
                fontWeight: 700,
                color: 'var(--text-3)',
                letterSpacing: '0.06em',
                padding: '2px 0',
                textTransform: 'uppercase',
              }}
            >
              {d}
            </div>
          ))}
        </div>

        {/* ── Calendar grid ─────────────────────────────────────────── */}
        <div className="grid grid-cols-7" style={{ gap: 2 }}>
          {cells.map((day, i) => {
            if (day === null) {
              return <div key={`e-${i}`} style={{ width: 36, height: 36 }} />;
            }

            const dateKey = `${viewYear}-${String(viewMonth + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
            const isActive = activeDays.has(dateKey);
            const isToday = dateKey === todayKey;

            return (
              <button
                key={dateKey}
                onClick={() => {
                  if (!isActive) return;
                  // Prefer the first-of-day message id so jumpToMessage can
                  // route through its anchor-fetch slow path when the day
                  // isn't in the current slice. Fall back to date-key for
                  // legacy callers that still scroll by `[data-date]`.
                  const firstId = activeDays.get(dateKey);
                  onScrollToDay(firstId ?? dateKey, dateKey);
                }}
                disabled={!isActive}
                style={{
                  width: 36,
                  height: 36,
                  borderRadius: 9,
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: 1,
                  position: 'relative',
                  background: isToday
                    ? 'var(--accent-lo)'
                    : isActive
                      ? 'var(--surface-3)'
                      : 'transparent',
                  color: isActive ? 'var(--text-1)' : 'var(--text-3)',
                  border: isToday ? '1px solid var(--accent)' : '1px solid transparent',
                  cursor: isActive ? 'pointer' : 'default',
                  fontSize: 12,
                  fontWeight: isActive ? 600 : 400,
                  transition: 'background 0.12s, transform 0.1s, box-shadow 0.12s',
                }}
                onMouseEnter={(e) => {
                  if (!isActive) return;
                  e.currentTarget.style.background = isToday
                    ? 'rgba(91,124,246,0.28)'
                    : 'var(--surface-4)';
                  e.currentTarget.style.transform = 'scale(1.08)';
                  e.currentTarget.style.boxShadow = '0 2px 8px rgba(91,124,246,0.22)';
                }}
                onMouseLeave={(e) => {
                  e.currentTarget.style.background = isToday
                    ? 'var(--accent-lo)'
                    : isActive
                      ? 'var(--surface-3)'
                      : 'transparent';
                  e.currentTarget.style.transform = 'scale(1)';
                  e.currentTarget.style.boxShadow = 'none';
                }}
              >
                {day}
                {isActive && (
                  <div
                    style={{
                      width: 3,
                      height: 3,
                      borderRadius: '50%',
                      background: isToday ? 'var(--accent-hi)' : 'var(--accent)',
                      flexShrink: 0,
                    }}
                  />
                )}
              </button>
            );
          })}
        </div>

        {/* ── Legend ───────────────────────────────────────────────── */}
        <div
          className="flex items-center gap-4 mt-4 pt-3"
          style={{ borderTop: '1px solid var(--border)' }}
        >
          <div className="flex items-center gap-1.5">
            <div
              style={{
                width: 6,
                height: 6,
                borderRadius: '50%',
                background: 'var(--accent)',
                flexShrink: 0,
              }}
            />
            <span style={{ fontSize: 10, color: 'var(--text-3)' }}>
              {t('calendar.hasMessages')}
            </span>
          </div>
          <div className="flex items-center gap-1.5">
            <div
              style={{
                width: 14,
                height: 14,
                borderRadius: 4,
                background: 'var(--accent-lo)',
                border: '1px solid var(--accent)',
                flexShrink: 0,
              }}
            />
            <span style={{ fontSize: 10, color: 'var(--text-3)' }}>{t('calendar.today')}</span>
          </div>
        </div>
      </div>
    </div>
  );
}
