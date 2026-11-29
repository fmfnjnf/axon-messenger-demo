import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { registerSW } from 'virtual:pwa-register'
import './index.css'
// highlight.js theme for fenced code blocks in chat messages. github-dark
// sits best on MAX's dark surfaces.
import 'highlight.js/styles/github-dark.css'
import './i18n/index.js'
import App from './App.jsx'

// Register the service worker. autoUpdate means new SW versions activate
// in the background without prompting the user.
registerSW({ immediate: true })

// ── System nav-bar inset detector ──────────────────────────────────────────
// Samsung (and other Android phones) running classic 3-button navigation
// don't always populate `env(safe-area-inset-bottom)` even with
// `viewport-fit=cover`, so the composer paints under the system bar and
// the input is hard to reach. We measure `innerHeight - visualViewport.
// height` while the soft keyboard is closed — that gap IS the navbar
// height — and expose it as `--system-nav-inset` so the composer's
// padding can fall back to it when the env() value is 0.
//
// > 100 px means the keyboard is open (or some other transient overlay
// like the URL bar autohide); we ignore those and keep the last stable
// reading. This way the nav-bar inset doesn't disappear the moment the
// keyboard pops up.
function updateSystemNavInset() {
  const vv = window.visualViewport
  if (!vv) return
  const inset = Math.round(window.innerHeight - vv.height - vv.offsetTop)
  if (inset >= 0 && inset < 100) {
    document.documentElement.style.setProperty('--system-nav-inset', inset + 'px')
  }
}
if (typeof window !== 'undefined' && window.visualViewport) {
  updateSystemNavInset()
  window.visualViewport.addEventListener('resize', updateSystemNavInset)
  window.addEventListener('orientationchange', () => {
    // viewport metrics need a tick after the rotation animation settles.
    setTimeout(updateSystemNavInset, 250)
  })
}

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
