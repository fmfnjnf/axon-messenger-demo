import { useState } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { useAuth } from '../context/AuthContext'
import BrandMark from '../components/BrandMark'
import './NotFound.css'

// Random hex token used for the trace_id readout in the footer. Generated
// once per mount so each visit feels like a fresh request rather than a
// canned screenshot. Format mirrors a real tracing system's correlation
// ID — short hex segments separated by colons.
function genTraceId() {
  const seg = (n) => Math.floor(Math.random() * 16 ** n)
    .toString(16)
    .padStart(n, '0')
  return `${seg(4)}:${seg(2)}:${seg(4)}`
}

export default function NotFound() {
  const { user } = useAuth()
  const { pathname, search } = useLocation()
  const navigate = useNavigate()
  const { i18n } = useTranslation()
  const ru = i18n.language === 'ru'

  const [copied, setCopied] = useState(false)
  // Lazy initializers — computed once at mount, stable across renders.
  // Math.random() during render fails the React purity lint rule, so we
  // freeze both the trace_id and the rtt the moment the page mounts.
  const [traceId] = useState(genTraceId)
  const [rttMs]   = useState(() => Math.floor(8 + Math.random() * 18))

  const fullPath = pathname + (search || '')
  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(window.location.href)
      setCopied(true)
      setTimeout(() => setCopied(false), 1400)
    } catch { /* clipboard blocked — silently no-op */ }
  }

  // Auth-aware actions: signed-in users land back in chats; visitors go
  // to the marketing page. Same idiom for the suggestion tiles below.
  const homeHref  = user ? '/chats'   : '/about'
  const homeLabel = user
    ? (ru ? 'К чатам'      : 'Back to chats')
    : (ru ? 'На главную'   : 'Back home')

  const suggestions = user
    ? [
        { to: '/chats',    label: ru ? 'Открыть входящие'  : 'Open inbox' },
        { to: '/settings', label: ru ? 'Настройки'         : 'Settings' },
        { to: '/chats',    label: ru ? 'Найти контакт'     : 'Find a person' },
        { to: '/abuse',    label: ru ? 'Помощь и жалобы'   : 'Help & feedback' },
      ]
    : [
        { to: '/login',    label: ru ? 'Войти'             : 'Sign in' },
        { to: '/register', label: ru ? 'Создать аккаунт'   : 'Create account' },
        { to: '/about',    label: ru ? 'О проекте AXON'    : 'About AXON' },
        { to: '/abuse',    label: ru ? 'Помощь'            : 'Help' },
      ]

  // Suggestion icons. Inline SVGs match the design HTML verbatim — Lucide
  // exists but each marker glyph in the design has bespoke geometry that
  // a stock icon set wouldn't reproduce 1:1 (e.g. the broadcast cone and
  // the bubble-with-tail). Keeping them inline avoids paying ~3 KB per
  // route swap to import a dynamic icon for each suggestion variant.
  const suggestIcons = [
    /* inbox */ (
      <svg key="0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M21 12a8 8 0 01-12.4 6.7L4 20l1.3-4.6A8 8 0 1121 12z" />
      </svg>
    ),
    /* user */ (
      <svg key="1" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <circle cx="12" cy="8" r="4" />
        <path d="M4 21a8 8 0 0116 0" />
      </svg>
    ),
    /* broadcast */ (
      <svg key="2" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M11 5.882V19.24a1.76 1.76 0 01-3.417.592l-2.147-6.15M18 13a3 3 0 100-6M5.436 13.683A4.001 4.001 0 017 6h1.832c4.1 0 7.625-1.234 9.168-3v14c-1.543-1.766-5.067-3-9.168-3H7a3.988 3.988 0 01-1.564-.317z" />
      </svg>
    ),
    /* help */ (
      <svg key="3" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <circle cx="12" cy="12" r="10" />
        <path d="M9.1 9a3 3 0 015.8 1c0 2-3 3-3 3M12 17h.01" />
      </svg>
    ),
  ]

  return (
    <main className="notfound-shell flex-1">
      {/* Top bar — own brand mark, status pill */}
      <header className="nf-top">
        <Link to={homeHref} className="nf-brand">
          <span className="nf-brand-mark"><BrandMark size={16} /></span>
          <span className="nf-brand-name">AXON</span>
        </Link>
        <span className="nf-top-status">
          <span className="pip" />
          NODE 04 · UNREACHABLE
        </span>
      </header>

      <section className="nf-wrap">
        {/* ── Copy column ──────────────────────────────────────────── */}
        <div className="nf-copy">
          <span className="nf-eyebrow">
            <span className="pip" />
            HTTP 404 · {ru ? 'ПАКЕТ ПОТЕРЯН' : 'LOST PACKET'}
          </span>

          <div className="nf-code-stack" aria-label="404">
            <span className="nf-digit">4</span>
            <span className="nf-digit middle nf-glitch">0</span>
            <span className="nf-digit">4</span>
          </div>

          <h1 className="nf-title">
            {ru
              ? <>Этот маршрут не существует в <em>сети</em>.</>
              : <>This route doesn't exist on the <em>graph</em>.</>}
          </h1>
          <p className="nf-lede">
            {ru
              ? 'Мы пытались доставить ваш пакет, но конечный узел не отвечает — либо он удалён, либо адрес введён неверно, либо его никогда не существовало.'
              : "We tried to deliver your message but the destination node isn't routing — either it was deleted, you mistyped the address, or it never existed in the first place."}
          </p>

          <div className="nf-path-row">
            <span className="lbl">GET</span>
            <span className="url">
              <span className="host">axon.app</span>
              <span className="strike">{fullPath}</span>
            </span>
            <button
              type="button"
              onClick={handleCopy}
              className={`copy${copied ? ' copied' : ''}`}
              title={ru ? 'Скопировать адрес' : 'Copy path'}
              aria-label={ru ? 'Скопировать адрес' : 'Copy path'}
            >
              {copied ? (
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
                  <polyline points="20 6 9 17 4 12" />
                </svg>
              ) : (
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <rect x="9" y="9" width="13" height="13" rx="2" />
                  <path d="M5 15H4a2 2 0 01-2-2V4a2 2 0 012-2h9a2 2 0 012 2v1" />
                </svg>
              )}
            </button>
          </div>

          <div className="nf-actions">
            <Link to={homeHref} className="nf-btn primary">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
                <path d="M3 12l9-9 9 9M5 10v10h14V10" />
              </svg>
              {homeLabel}
            </Link>
            <button type="button" onClick={() => navigate(-1)} className="nf-btn">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M19 12H5M12 19l-7-7 7-7" />
              </svg>
              {ru ? 'Назад' : 'Go back'}
            </button>
            {user && (
              <Link to="/chats" className="nf-btn">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <circle cx="11" cy="11" r="7" />
                  <path d="M21 21l-4.3-4.3" />
                </svg>
                {ru ? 'Поиск' : 'Search'}
              </Link>
            )}
          </div>

          <div className="nf-suggest-label">
            — {ru ? 'Попробуйте один из вариантов' : 'Try one of these'}
          </div>
          <div className="nf-suggest">
            {suggestions.map((s, i) => (
              <Link key={s.label} to={s.to}>
                {suggestIcons[i]}
                <span className="lbl">{s.label}</span>
                <span className="arrow">→</span>
              </Link>
            ))}
          </div>
        </div>

        {/* ── Visual: neural graph with one dead node ──────────────── */}
        <div className="nf-visual" aria-hidden="true">
          <span className="nf-ring" />
          <span className="nf-ring r2" />
          <span className="nf-ring r3" />

          <svg viewBox="0 0 400 400" preserveAspectRatio="xMidYMid meet">
            <defs>
              <radialGradient id="nfNodeGlow" cx="50%" cy="50%" r="50%">
                <stop offset="0%"   stopColor="#7a92ff" stopOpacity="0.45" />
                <stop offset="100%" stopColor="#7a92ff" stopOpacity="0" />
              </radialGradient>
              <radialGradient id="nfDeadGlow" cx="50%" cy="50%" r="50%">
                <stop offset="0%"   stopColor="#f87171" stopOpacity="0.45" />
                <stop offset="100%" stopColor="#f87171" stopOpacity="0" />
              </radialGradient>
            </defs>

            {/* Live edges — solid blue, full opacity */}
            <g stroke="rgba(122,146,255,0.30)" strokeWidth="1" fill="none">
              <line x1="200" y1="200" x2="80"  y2="100" />
              <line x1="200" y1="200" x2="320" y2="100" />
              <line x1="200" y1="200" x2="60"  y2="220" />
              <line x1="200" y1="200" x2="340" y2="240" />
              <line x1="200" y1="200" x2="120" y2="320" />
              <line x1="80"  y1="100" x2="320" y2="100" />
              <line x1="80"  y1="100" x2="60"  y2="220" />
              <line x1="320" y1="100" x2="340" y2="240" />
              <line x1="60"  y1="220" x2="120" y2="320" />
              <line x1="340" y1="240" x2="120" y2="320" />
            </g>

            {/* Broken edges — dashed red, leading to the dead node */}
            <g stroke="#f87171" strokeWidth="1.4" strokeDasharray="3 4" fill="none" opacity="0.85">
              <line x1="200" y1="200" x2="285" y2="320" />
              <line x1="120" y1="320" x2="285" y2="320" />
              <line x1="340" y1="240" x2="285" y2="320" />
            </g>

            {/* Node halos */}
            <circle cx="200" cy="200" r="38" fill="url(#nfNodeGlow)" />
            <circle cx="80"  cy="100" r="22" fill="url(#nfNodeGlow)" />
            <circle cx="320" cy="100" r="22" fill="url(#nfNodeGlow)" />
            <circle cx="60"  cy="220" r="22" fill="url(#nfNodeGlow)" />
            <circle cx="340" cy="240" r="22" fill="url(#nfNodeGlow)" />
            <circle cx="120" cy="320" r="22" fill="url(#nfNodeGlow)" />
            <circle cx="285" cy="320" r="32" fill="url(#nfDeadGlow)" />

            {/* Live nodes */}
            <circle cx="200" cy="200" r="14" fill="#5b7cf6" stroke="#7a92ff" strokeWidth="2" />
            <circle cx="80"  cy="100" r="8"  fill="#1c2334" stroke="#7a92ff" strokeWidth="1.6" />
            <circle cx="320" cy="100" r="8"  fill="#1c2334" stroke="#7a92ff" strokeWidth="1.6" />
            <circle cx="60"  cy="220" r="8"  fill="#1c2334" stroke="#7a92ff" strokeWidth="1.6" />
            <circle cx="340" cy="240" r="8"  fill="#1c2334" stroke="#7a92ff" strokeWidth="1.6" />
            <circle cx="120" cy="320" r="8"  fill="#1c2334" stroke="#7a92ff" strokeWidth="1.6" />

            {/* Broken node — dashed red ring + X mark */}
            <circle cx="285" cy="320" r="11" fill="#1c2334" stroke="#f87171" strokeWidth="1.8" strokeDasharray="2 2" />
            <line x1="280" y1="315" x2="290" y2="325" stroke="#f87171" strokeWidth="1.8" strokeLinecap="round" />
            <line x1="290" y1="315" x2="280" y2="325" stroke="#f87171" strokeWidth="1.8" strokeLinecap="round" />

            {/* Animated packet that travels from center → dead node and
                drops on arrival. Color shifts mid-flight from green
                (healthy) to red (dropped) at 70-85% to telegraph the
                failure mode. */}
            <circle r="3.2" fill="#22c55e">
              <animateMotion dur="2.6s" repeatCount="indefinite" path="M 200 200 L 285 320" />
              <animate attributeName="opacity"
                values="0;1;1;0" keyTimes="0;0.1;0.85;1"
                dur="2.6s" repeatCount="indefinite" />
              <animate attributeName="fill"
                values="#22c55e;#22c55e;#f87171;#f87171" keyTimes="0;0.7;0.85;1"
                dur="2.6s" repeatCount="indefinite" />
            </circle>
          </svg>

          <span className="nf-node-label" style={{ left: '8%',  top: '19%'    }}>
            <span className="dot" />node-01 · ok
          </span>
          <span className="nf-node-label" style={{ right: '8%', top: '19%'    }}>
            <span className="dot" />node-02 · ok
          </span>
          <span className="nf-node-label" style={{ left: '0%',  top: '53%'    }}>
            <span className="dot" />node-03 · ok
          </span>
          <span className="nf-node-label dead" style={{ right: '14%', bottom: '16%' }}>
            <span className="dot" />node-04 · 404
          </span>

          <div className="nf-center-readout">
            <div className="num">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor"
                strokeWidth="3.4" strokeLinecap="round" strokeLinejoin="round">
                <line x1="7" y1="7"  x2="17" y2="17" />
                <line x1="17" y1="7" x2="7"  y2="17" />
              </svg>
            </div>
            <div className="lbl">{ru ? 'недоступен' : 'unroutable'}</div>
          </div>
        </div>
      </section>

      {/* ── Footer trace ──────────────────────────────────────────────── */}
      {/* Each item carries its own visual space between label and value
          via the `&nbsp;` text node — a regular space gets collapsed by
          JSX whitespace-pruning at the boundary `</b>{value}`, leaving
          "trace_id" and the value visually fused. */}
      <footer className="nf-trace">
        <span className="item"><b>trace_id</b>&nbsp;{traceId}</span>
        <span className="item"><b>region</b>&nbsp;eu-central-1</span>
        <span className="item"><b>origin</b>&nbsp;<span className="ok">200</span></span>
        <span className="item"><b>edge</b>&nbsp;<span className="ok">200</span></span>
        <span className="item"><b>destination</b>&nbsp;<span className="err">404</span></span>
        <span className="item"><b>rtt</b>&nbsp;{rttMs} ms</span>
        <span className="item copyright">© AXON {new Date().getFullYear()}</span>
      </footer>
    </main>
  )
}
