import { lazy, Suspense, useEffect } from 'react'
import { BrowserRouter, Routes, Route, Navigate, useLocation, useNavigate } from 'react-router-dom'
import Header from './components/Header'
// About + Login stay eager — they're the cold-start landing surfaces and
// inlining them avoids a Suspense flash on first paint. Everything else
// (the heavy Chats/Settings/Admin routes that pull in framer-motion +
// Socket.IO + ~50 components, plus the auxiliary auth flows) lazy-loads
// so the initial bundle drops from ~1.7 MB to roughly the SPA shell.
// Each user pays the chunk download once, and the browser caches the
// result; subsequent navigations within the same session are instant.
import About from './pages/About'
import Login from './pages/Login'
const Register         = lazy(() => import('./pages/Register'))
const Chats            = lazy(() => import('./pages/Chats'))
const EditChat         = lazy(() => import('./pages/EditChat'))
const CreateChat       = lazy(() => import('./pages/CreateChat'))
const CreatePassword   = lazy(() => import('./pages/CreatePassword'))
const ForgotPassword   = lazy(() => import('./pages/ForgotPassword'))
const VerifyCode       = lazy(() => import('./pages/VerifyCode'))
const ResetPassword    = lazy(() => import('./pages/ResetPassword'))
const Settings         = lazy(() => import('./pages/Settings'))
const PostPage         = lazy(() => import('./pages/PostPage'))
const InvitePage       = lazy(() => import('./pages/InvitePage'))
// Public legal / trust-and-safety surfaces. Loaded on demand so they
// don't bloat the auth bundle, accessible without authentication so
// regulators / NGOs / anonymous tipsters can reach them directly.
const Abuse            = lazy(() => import('./pages/Abuse'))
const Terms            = lazy(() => import('./pages/Terms'))
const NotFound         = lazy(() => import('./pages/NotFound'))
import { AuthProvider, useAuth } from './context/AuthContext'
import { SocketProvider } from './context/SocketContext'
import { PwaProvider } from './context/PwaContext'
import { MediaPlayerProvider } from './context/MediaPlayerContext'
import FloatingPlayer from './components/FloatingPlayer'
import MediaHeader from './components/MediaHeader'
import GlobalAudioPlayer from './components/GlobalAudioPlayer'
import { useLanguageDetection } from './hooks/useLanguageDetection'

// Admin — fully gated behind /admin, never visited by regular users.
// Lazy-loading saves the entire Admin* tree from the public bundle.
const AdminLayout      = lazy(() => import('./pages/admin/AdminLayout'))
const AdminDashboard   = lazy(() => import('./pages/admin/AdminDashboard'))
const AdminUsers       = lazy(() => import('./pages/admin/AdminUsers'))
const AdminReports     = lazy(() => import('./pages/admin/AdminReports'))
import { AdminGuard } from './utils/authGuard'

// Suspense fallback for the router — same blank flex-1 placeholder we
// use in ProtectedRoute / GuestRoute so the chunk-load gap is visually
// indistinguishable from the auth-resolution gap (no flicker, no
// duplicate spinners). The browser-level cache makes subsequent route
// transitions instant.
function RouteFallback() {
  return <div className="flex-1" />
}

// Routes whose own top bar uses `backdrop-filter` (sticky blurred nav).
// `page-enter` keeps a `transform: translateY(0)` after its keyframe
// (animation-fill-mode: both) — and any non-`none` transform on the
// wrapper turns it into a containing block + stacking context, which
// prevents the sticky child from sampling the page background through
// its blur. We opt those routes out of the slide-up so the blur reads
// correctly. Other routes keep the animation. The list mirrors marketing
// surfaces that own their own nav with a glass treatment.
const NO_PAGE_ENTER_PATHS = new Set(['/about'])

function PageWrapper({ children }) {
  const { pathname } = useLocation()
  const animate = !NO_PAGE_ENTER_PATHS.has(pathname)
  return (
    <div className={`flex-1 flex flex-col min-h-0 overflow-hidden${animate ? ' page-enter' : ''}`}>
      {children}
    </div>
  )
}

function ProtectedRoute({ children }) {
  const { user, loading } = useAuth()
  if (loading) return <div className="flex-1" />
  if (!user) return <Navigate to="/login" replace />
  return children
}

function GuestRoute({ children }) {
  const { user, loading } = useAuth()
  if (loading) return <div className="flex-1" />
  if (user) return <Navigate to="/chats" replace />
  return children
}

// Renders admin panel (no Header) or main app (with Header) based on path
function AppShell() {
  const { pathname } = useLocation()
  const navigate = useNavigate()
  const { user, loading } = useAuth()
  useLanguageDetection(!!user, loading)

  // Bridge: service worker → SPA navigation on notification click. The SW
  // focuses our window and posts { type:'OPEN_NOTIFICATION', chat_id, ... };
  // we react-router there instead of a full page reload so the socket and
  // cached conversation state survive.
  useEffect(() => {
    if (!('serviceWorker' in navigator)) return
    const handler = (e) => {
      const data = e.data
      if (!data || data.type !== 'OPEN_NOTIFICATION') return
      if (data.chat_id != null)         navigate(`/chats/${data.chat_id}`)
      else if (data.channel_id != null) navigate(`/chats/channel/${data.channel_id}`)
      else if (data.url)                navigate(data.url)
    }
    navigator.serviceWorker.addEventListener('message', handler)
    return () => navigator.serviceWorker.removeEventListener('message', handler)
  }, [navigate])

  if (pathname.startsWith('/admin')) {
    return (
      <Suspense fallback={<RouteFallback />}>
        <Routes>
          <Route path="/admin" element={<AdminGuard><AdminLayout /></AdminGuard>}>
            <Route index element={<AdminDashboard />} />
            <Route path="users" element={<AdminUsers />} />
            <Route path="reports" element={<AdminReports />} />
          </Route>
          <Route path="*" element={<Navigate to="/admin" replace />} />
        </Routes>
      </Suspense>
    )
  }

  return (
    <div className="flex-1 flex flex-col h-viewport min-h-viewport" style={{ backgroundColor: 'var(--surface-1)' }}>
      <Header />
      <MediaHeader />
      <Suspense fallback={<RouteFallback />}>
        <Routes>
          <Route path="/" element={<Navigate to="/about" replace />} />
          <Route path="/about"           element={<GuestRoute><PageWrapper><About /></PageWrapper></GuestRoute>} />
          <Route path="/login"           element={<GuestRoute><PageWrapper><Login /></PageWrapper></GuestRoute>} />
          <Route path="/register"        element={<GuestRoute><PageWrapper><Register /></PageWrapper></GuestRoute>} />
          <Route path="/create-password" element={<PageWrapper><CreatePassword /></PageWrapper>} />
          <Route path="/forgot-password" element={<GuestRoute><PageWrapper><ForgotPassword /></PageWrapper></GuestRoute>} />
          {/* /verify-code and /reset-password are now panes inside the
              unified /forgot-password flow. The standalone routes are
              kept as redirects so old links / in-flight bookmarks land
              on the consolidated wizard instead of 404'ing. */}
          <Route path="/verify-code"     element={<Navigate to="/forgot-password" replace />} />
          <Route path="/reset-password"  element={<Navigate to="/forgot-password" replace />} />
          <Route path="/settings"        element={<ProtectedRoute><PageWrapper><Settings /></PageWrapper></ProtectedRoute>} />
          <Route path="/chats/channel/:channelId/post/:postId" element={<ProtectedRoute><PageWrapper><PostPage /></PageWrapper></ProtectedRoute>} />
          <Route path="/chats/channel/:channelId" element={<ProtectedRoute><PageWrapper><Chats /></PageWrapper></ProtectedRoute>} />
          <Route path="/chats/:id?"      element={<ProtectedRoute><PageWrapper><Chats /></PageWrapper></ProtectedRoute>} />
          <Route path="/chats/:id/edit"  element={<ProtectedRoute><PageWrapper><EditChat /></PageWrapper></ProtectedRoute>} />
          <Route path="/create-chat"     element={<ProtectedRoute><PageWrapper><CreateChat /></PageWrapper></ProtectedRoute>} />
          <Route path="/invite/:username" element={<PageWrapper><InvitePage /></PageWrapper>} />
          {/* Public, no-auth pages — regulators and tipsters can reach
              them without holding an account. */}
          <Route path="/abuse"           element={<PageWrapper><Abuse /></PageWrapper>} />
          <Route path="/terms"           element={<PageWrapper><Terms /></PageWrapper>} />
          {/* Catch-all → NotFound. Replaces the old `Navigate to=/about`
              redirect: a bad URL now lands on a real 404 surface that
              shows the broken path, suggests routes, and lets the user
              choose where to go (instead of silently swallowing the
              navigation). */}
          <Route path="*"                element={<PageWrapper><NotFound /></PageWrapper>} />
        </Routes>
      </Suspense>
    </div>
  )
}

export default function App() {
  return (
    <BrowserRouter>
      <PwaProvider>
        <AuthProvider>
          <SocketProvider>
            <MediaPlayerProvider>
              <AppShell />
              {/* Floating video-note PiP — rendered once at the root so it
                 survives route transitions (e.g. leaving the chat where
                 the video was opened). */}
              <FloatingPlayer />
              {/* Invisible <audio> owner for voice messages — lets the
                 autoplay chain swap voice notes without needing any
                 particular chat bubble to be mounted. */}
              <GlobalAudioPlayer />
            </MediaPlayerProvider>
          </SocketProvider>
        </AuthProvider>
      </PwaProvider>
    </BrowserRouter>
  )
}
