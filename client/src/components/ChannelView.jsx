import { useState, useEffect, useLayoutEffect, useRef, useCallback } from 'react'
import { createPortal } from 'react-dom'
import { AnimatePresence, motion } from 'framer-motion'
import { useTranslation } from 'react-i18next'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { useAuth } from '../context/AuthContext'
import {
  apiGetChannel, apiGetPosts, apiCreatePost, apiDeletePost, apiEditPost,
  apiSubscribe, apiUnsubscribe, apiDeleteChannel, apiMuteChannel,
  apiSendChannelVoice,
} from '../api/channels'
import { apiGetComments, apiAddComment, apiDeleteComment } from '../api/comments'
import { apiPinPost, apiUnpinPost, apiGetPinnedPosts } from '../api/pins'
import { apiGetChannelChatInfo } from '../api/channelChat'
import ChannelChatView from './ChannelChatView'
import { apiCreatePoll, apiVotePoll } from '../api/polls'
import { apiSendChannelVideoNote } from '../api/messages'
import VideoNotePlayer from './VideoNotePlayer'
import VoicePlayer from './VoicePlayer'
import { ChannelViewSkeleton } from './Skeleton'
import UnifiedComposer from './UnifiedComposer'
import CreatePollModal from './CreatePollModal'
import ChannelSettingsModal from './ChannelSettingsModal'
import ChannelInfoModal from './ChannelInfoModal'
import { apiAddReaction } from '../api/reactions'
import { resolveAvatarUrl } from '../utils/avatar'
import { markInAppBack } from '../utils/inAppBackNav'
import ReactionBar, { optimisticReact, mergeSocketReactions } from './ReactionBar'
import RichText from './RichText'
import ForwardModal from './ForwardModal'
import ReportModal from './ReportModal'
import { getDateLocale } from '../i18n/index.js'
import { BASE_URL } from '../api/axios'
import { useLongPress } from '../hooks/useLongPress'
import { getDraft, setDraft, clearDraft } from '../utils/drafts'
import { RECV_BUBBLE_STYLE } from '../utils/bubbleStyles'
import { avatarClass, getInitials } from '../utils/avatar'

// Module-level cache of last-known scroll position per channel feed.
// Survives ChannelView unmount/remount so navigating into a single
// post (which routes to PostPage and unmounts the channel) and then
// back doesn't slam the feed back to the bottom — the user returns
// to whatever post they were reading. Keyed by channelId; written
// from handlePostsScroll on every scroll, read once during the
// initial-paint useLayoutEffect.
const channelScrollPositions = new Map();

// Module-level cache of the channel object + posts list per channelId.
// Same purpose as channelScrollPositions — surviving the unmount that
// happens when the user opens a post (PostPage is a separate route
// → ChannelView unmounts entirely). Without this cache, the back-
// navigation lands on a blank "loading…" screen for a full network
// round-trip; with it, the previous render is shown instantly and
// only quietly refreshes in the background.
const channelDataCache = new Map(); // channelId → { channel, posts, pinnedPosts }

function formatTime(dateStr, lang) {
  if (!dateStr) return ''
  return new Date(dateStr).toLocaleTimeString(getDateLocale(lang), { hour: '2-digit', minute: '2-digit' })
}

function formatDateLabel(dateStr, lang, t) {
  if (!dateStr) return ''
  const locale = getDateLocale(lang)
  const date = new Date(dateStr)
  const now  = new Date()
  const diff = now - date
  const day  = 86400000
  if (diff < day && date.getDate() === now.getDate()) return t('channel.today')
  if (diff < 2 * day) return t('channel.yesterday')
  // Day + month, capitalized first char to match the chat date
  // separator's "27 апреля" / "April 27" rendering. The two surfaces
  // now read identically.
  const formatted = date.toLocaleDateString(locale, { month: 'long', day: 'numeric' })
  return formatted.charAt(0).toUpperCase() + formatted.slice(1)
}

function PostTouchWrapper({ onMenu, className, style, children, isHidden }) {
  const lp = useLongPress(onMenu)
  // While the post-context menu is showing the lifted clone of THIS
  // post, we hide the original so only the clone reads on screen.
  // Direction-specific timing matches MessageBubble: snappy fade-out
  // on open, delayed fade-in on close so the clone has time to land
  // before the original re-appears in its slot.
  const mergedStyle = {
    ...style,
    opacity: isHidden ? 0 : 1,
    pointerEvents: isHidden ? 'none' : (style?.pointerEvents ?? 'auto'),
    transition: isHidden
      ? 'opacity 0.16s ease'
      : 'opacity 0.18s ease 0.08s',
  }
  // data-post-bubble lets desktop hover-action buttons (the "…" affordance)
  // walk up the DOM via closest() to grab this wrapper's rect when they
  // open the menu — the buttons themselves are smaller than the post
  // bubble, so getBoundingClientRect on the button would lift the wrong
  // shape.
  // .msg-row carries the touch-callout / tap-highlight / user-select
  // suppression — see index.css. Without it, long-pressing a channel
  // post on iOS triggered the system selection callout AND painted the
  // tap-highlight overlay across the full-width post (reading as "the
  // whole screen turned blue"), both fighting our own context menu.
  return <div data-post-bubble {...lp} className={`msg-row ${className || ''}`.trim()} style={mergedStyle}>{children}</div>
}

const postForwardIcon = <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><polyline points="15 17 20 12 15 7"/><path d="M4 18v-2a4 4 0 014-4h12"/></svg>
const postReportIcon  = <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M4 15s1-1 4-1 5 2 8 2 4-1 4-1V3s-1 1-4 1-5-2-8-2-4 1-4 1z"/><line x1="4" y1="22" x2="4" y2="15"/></svg>
const postPinIcon     = <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><line x1="12" y1="17" x2="12" y2="22"/><path d="M5 17h14v-1.76a2 2 0 00-1.11-1.79l-1.78-.9A2 2 0 0115 10.76V6h1a2 2 0 000-4H8a2 2 0 000 4h1v4.76a2 2 0 01-1.11 1.79l-1.78.9A2 2 0 005 15.24V17z"/></svg>
const postEditIcon    = <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M11 4H4a2 2 0 00-2 2v14a2 2 0 002 2h14a2 2 0 002-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 013 3L12 15l-4 1 1-4 9.5-9.5z"/></svg>
const postTrashIcon   = <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14H6L5 6"/><path d="M10 11v6"/><path d="M14 11v6"/><path d="M9 6V4h6v2"/></svg>

// PostContextMenu — same lifted-clone architecture as MessageBubble's
// MessageContextMenu, adapted for channel posts (no reactions strip,
// just the actions menu below). See MessageContextMenu's header
// comment for the full design rationale.
function PostContextMenu({ x, y, rect, bubbleEl, post, isOwner, isPinned, onForward, onReport, onPin, onUnpin, onEdit, onDelete, onClose }) {
  const { t } = useTranslation()
  const cloneRef = useRef(null)
  // See MessageContextMenu for the rationale — scroll-to-dismiss kills
  // the clone visual instantly because its anchor coords are stale once
  // the chat has scrolled.
  const [scrollDismissed, setScrollDismissed] = useState(false)

  useEffect(() => {
    const initialPositions = new WeakMap()
    const onScroll = (e) => {
      const target = e.target
      // Ignore scrolls inside the cloned post — tall posts have their
      // own internal scroll for reading more, and triggering dismiss
      // there would close the menu mid-read.
      if (cloneRef.current && target instanceof Node && cloneRef.current.contains(target)) return
      const el = target instanceof Document ? target.scrollingElement : target
      if (!el || !(el instanceof Element)) return
      if (!initialPositions.has(el)) initialPositions.set(el, el.scrollTop)
      if (Math.abs(el.scrollTop - initialPositions.get(el)) > 5) {
        setScrollDismissed(true)
        onClose()
      }
    }
    window.addEventListener('scroll', onScroll, { capture: true, passive: true })
    return () => {
      window.removeEventListener('scroll', onScroll, { capture: true })
    }
  }, [onClose])

  useLayoutEffect(() => {
    if (!bubbleEl || !cloneRef.current) return
    const clone = bubbleEl.cloneNode(true)
    clone.style.pointerEvents = 'none'
    clone.style.opacity = '1'
    clone.style.transition = 'none'
    if (rect) {
      clone.style.width    = `${rect.width}px`
      clone.style.maxWidth = `${rect.width}px`
    }
    cloneRef.current.appendChild(clone)
    return () => {
      try { clone.parentNode?.removeChild(clone) } catch { /* unmount race */ }
    }
  }, [bubbleEl, rect])

  const items = []
  items.push({ key: 'forward', label: t('message.forward'),       icon: postForwardIcon, danger: false, action: onForward })
  if (!isOwner && onReport) items.push({ key: 'report', label: t('report.title'), icon: postReportIcon, danger: true,  action: onReport })
  if (isOwner) {
    items.push({ key: 'pin',    label: t(isPinned ? 'message.unpin' : 'message.pin'), icon: postPinIcon,  danger: false, action: isPinned ? onUnpin : onPin })
    if (onEdit) items.push({ key: 'edit',   label: t('message.edit'),    icon: postEditIcon,  danger: false, action: onEdit })
    items.push({ key: 'delete', label: t('chat.delete'),  icon: postTrashIcon, danger: true,  action: onDelete })
  }

  // Layout constants for placement math.
  const SAFE = 12
  const MENU_W = 220
  const MENU_H = items.length * 44 + 12

  const anchor = rect || { top: y, left: x, width: 200, height: 60 }
  const vw = typeof window !== 'undefined' ? window.innerWidth  : 360
  const vh = typeof window !== 'undefined' ? window.innerHeight : 640

  // topSafe / bottomSafe — the available band on screen for the lifted
  // clone, bounded above by the lowest top overlay (pinned-post banner,
  // top header) and below by the highest bottom overlay (composer).
  const topSafe = (() => {
    if (typeof document === 'undefined') return SAFE
    const overlays = document.querySelectorAll('[data-chat-top-overlay]')
    let bottom = SAFE
    overlays.forEach(el => {
      const r = el.getBoundingClientRect()
      if (r.bottom > 0 && r.top < vh / 2) bottom = Math.max(bottom, r.bottom + 8)
    })
    return bottom
  })()
  const bottomSafe = (() => {
    if (typeof document === 'undefined') return vh - SAFE
    const overlays = document.querySelectorAll('[data-chat-bottom-overlay]')
    let top = vh - SAFE
    overlays.forEach(el => {
      const r = el.getBoundingClientRect()
      if (r.top < vh && r.bottom > vh / 2) top = Math.min(top, r.top - 8)
    })
    return top
  })()

  const menuSpaceBelow = items.length > 0 ? MENU_H + 8 : 0
  const cloneMaxH = bottomSafe - topSafe - menuSpaceBelow
  const cloneNeedsScroll = anchor.height > cloneMaxH
  const cloneRenderedH = cloneNeedsScroll ? cloneMaxH : anchor.height

  // No reactions strip on posts → minAllowedTop = topSafe.
  const minAllowedTop = topSafe
  const maxAllowedTop = bottomSafe - menuSpaceBelow - anchor.height
  let liftedTop
  if (cloneNeedsScroll) {
    liftedTop = minAllowedTop
  } else if (anchor.top < topSafe) {
    // Post's top is hidden behind a top overlay or off-screen — push
    // the clone down to the visible band.
    liftedTop = minAllowedTop
  } else if (anchor.top > maxAllowedTop) {
    // Post sits too low for the menu to fit below — lift up.
    liftedTop = Math.max(minAllowedTop, maxAllowedTop)
  } else {
    liftedTop = anchor.top
  }
  const liftDelta = liftedTop - anchor.top

  const menuTop = liftedTop + cloneRenderedH + 8
  // Posts are received-style (left-aligned) regardless of who posted —
  // the channel author is everyone. Aligning the menu to the post's
  // left edge feels right.
  const menuLeft = Math.max(SAFE, Math.min(vw - MENU_W - SAFE, anchor.left))

  return createPortal(
    <>
      {/* Backdrop — full-viewport blur. Open is snappy, close drags out
          so the blur outlasts the clone's spring descent and the chat's
          top overlays stay obscured until the clone has unmounted. */}
      <motion.div
        key="post-ctx-bg"
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{
          opacity: 0,
          transition: { duration: 0.34, ease: [0.2, 0.8, 0.2, 1] },
        }}
        transition={{ duration: 0.18, ease: [0.2, 0.8, 0.2, 1] }}
        onClick={onClose}
        style={{
          position: 'fixed', inset: 0, zIndex: 9998,
          background: 'rgba(8, 12, 22, 0.42)',
          backdropFilter: 'blur(8px) saturate(1.05)',
          WebkitBackdropFilter: 'blur(8px) saturate(1.05)',
        }}
      />

      {/* Lifted clone of the post. Wrapped in a clipping div that
          starts at topSafe so the clone is masked above any sticky
          chat overlay — it never sweeps across the pinned-post banner
          or the top header on close. */}
      {rect && bubbleEl && (
        <div
          key="post-ctx-clone-clip"
          style={{
            position: 'fixed',
            top:    topSafe,
            left:   0,
            right:  0,
            // Clip-wrapper ends at bottomSafe so the lifted clone can't
            // paint over the composer on its way up from a low post.
            bottom: vh - bottomSafe,
            // Killed instantly on scroll — the clone's anchor.top is
            // viewport-fixed and would lag behind the scrolling chat.
            display: scrollDismissed ? 'none' : 'block',
            zIndex: 9999,
            pointerEvents: 'none',
            overflow: 'hidden',
          }}
        >
          <motion.div
            key="post-ctx-clone"
            ref={cloneRef}
            initial={{ y: 0,         scale: 1,    opacity: 0.92, filter: 'drop-shadow(0px 0px 0px rgba(0,0,0,0))' }}
            animate={{ y: liftDelta, scale: 1.04, opacity: 1,    filter: 'drop-shadow(0px 14px 36px rgba(0,0,0,0.5))' }}
            exit   ={{ y: 0,         scale: 1,                   filter: 'drop-shadow(0px 0px 0px rgba(0,0,0,0))' }}
            transition={{ type: 'spring', stiffness: 360, damping: 26 }}
            onClick={cloneNeedsScroll ? onClose : undefined}
            className={cloneNeedsScroll ? 'no-scrollbar' : undefined}
            style={{
              position: 'absolute',
              top:    rect.top - topSafe,
              left:   rect.left,
              width:  rect.width,
              height: cloneNeedsScroll ? cloneMaxH : undefined,
              overflowY: cloneNeedsScroll ? 'auto' : 'visible',
              overscrollBehavior: cloneNeedsScroll ? 'contain' : undefined,
              touchAction: cloneNeedsScroll ? 'pan-y' : 'none',
              WebkitOverflowScrolling: cloneNeedsScroll ? 'touch' : undefined,
              pointerEvents: cloneNeedsScroll ? 'auto' : 'none',
              transformOrigin: 'left center',
            }}
          />
        </div>
      )}

      {/* Actions menu — Forward / Report / Pin / Edit / Delete. */}
      <motion.div
        key="post-ctx-menu"
        initial={{ opacity: 0, scale: 0.95, y: -6 }}
        animate={{ opacity: 1, scale: 1,    y: 0  }}
        exit   ={{ opacity: 0, scale: 0.95, y: -6 }}
        transition={{ type: 'spring', stiffness: 460, damping: 30, delay: 0.10 }}
        style={{
          position: 'fixed',
          left: menuLeft,
          top:  menuTop,
          width: MENU_W,
          zIndex: 10000,
          background: 'rgba(10,13,22,0.97)',
          backdropFilter: 'blur(24px) saturate(1.2)',
          WebkitBackdropFilter: 'blur(24px) saturate(1.2)',
          border: '1px solid rgba(255,255,255,0.09)',
          borderRadius: 18,
          boxShadow: '0 24px 64px rgba(0,0,0,0.75), 0 8px 24px rgba(0,0,0,0.4), inset 0 1px 0 rgba(255,255,255,0.08)',
          overflow: 'hidden',
          padding: '6px 0',
          transformOrigin: 'left top',
        }}
      >
        {items.map((item, idx) => (
          <motion.button
            key={item.key}
            type="button"
            onClick={() => { item.action(); onClose() }}
            initial={{ opacity: 0, x: -4 }}
            animate={{ opacity: 1, x: 0 }}
            transition={{ delay: 0.10 + idx * 0.025, duration: 0.18 }}
            style={{
              display: 'flex', alignItems: 'center', gap: 12,
              width: '100%', padding: '11px 16px',
              background: 'transparent', border: 'none', cursor: 'pointer',
              color: item.danger ? 'var(--danger)' : 'var(--text-1)',
              fontSize: 14, fontWeight: 500, letterSpacing: '-0.01em',
              borderTop: idx > 0 ? '1px solid rgba(255,255,255,0.05)' : 'none',
            }}
            whileHover={{ background: item.danger ? 'rgba(248,113,113,0.08)' : 'rgba(255,255,255,0.06)' }}
            onTouchStart={e => { e.currentTarget.style.background = 'rgba(255,255,255,0.09)' }}
            onTouchEnd  ={e => { e.currentTarget.style.background = 'transparent' }}
          >
            <span style={{ opacity: item.danger ? 1 : 0.6, display: 'flex' }}>{item.icon}</span>
            {item.label}
          </motion.button>
        ))}
      </motion.div>
    </>,
    document.body
  )
}

export default function ChannelView({ channelId, socket, onSubscriptionChange, isMuted = false, chats = [] }) {
  const { user }  = useAuth()
  const { t, i18n } = useTranslation()
  const navigate  = useNavigate()
  const [channel, setChannel] = useState(null)
  const [posts,   setPosts]   = useState([])
  const [loading, setLoading] = useState(true)
  // True when the current mount restored data from channelDataCache
  // (i.e. the user just returned from PostPage). Used to suppress
  // the per-post fade-in animation on remount — playing all 15
  // intro animations in sequence after a back-navigation read as
  // "the channel is reloading itself" to the user. With this flag
  // posts paint at their final state instantly. Reset to false on
  // any new channelId open so a genuine first-load still gets the
  // staggered reveal.
  const [skipPostAnim, setSkipPostAnim] = useState(false)
  const [sending,      setSending]      = useState(false)
  const [imageFile,    setImageFile]    = useState(null)
  const [imagePreview, setImagePreview] = useState(null)
  const [lightboxUrl,  setLightboxUrl]  = useState(null)
  const [hoveredPost,  setHoveredPost]  = useState(null)
  const [forwardPost,  setForwardPost]  = useState(null)
  const [reportPost,   setReportPost]   = useState(null)
  const [showChannelMenu,     setShowChannelMenu]     = useState(false)
  const [showChannelMuteMenu, setShowChannelMuteMenu] = useState(false)
  const [confirmDelete,       setConfirmDelete]       = useState(false)
  const [deleting,            setDeleting]            = useState(false)
  const [showPollModal,       setShowPollModal]       = useState(false)
  const [showSettings,        setShowSettings]        = useState(false)
  const [showInfoModal,       setShowInfoModal]       = useState(false)
  const [editingPost,         setEditingPost]         = useState(null)
  const [editInput,           setEditInput]           = useState('')
  const [commentsState,       setCommentsState]       = useState({})
  const [commentInputs,       setCommentInputs]       = useState({})
  const [videoCommentPost,    setVideoCommentPost]    = useState(null)
  const [pinnedPosts,    setPinnedPosts]    = useState([])
  const [pinnedIndex,    setPinnedIndex]    = useState(0)
  const [highlightPostId, setHighlightPostId] = useState(null)
  const [ctxMenuPost, setCtxMenuPost] = useState(null)
  const menuOpenedAtRef = useRef(0)
  const openPostMenu = useCallback((post, x, y, bubbleEl) => {
    menuOpenedAtRef.current = Date.now()
    // Snapshot the post bubble's viewport rect at fire time so the
    // lifted clone in the menu lands exactly on the original — same
    // pattern as MessageBubble's openMenu. Pass the DOM ref through
    // so the menu can cloneNode it without re-running React for the
    // post (preserves images, polls, voice players inside).
    const r = bubbleEl?.getBoundingClientRect?.()
    const rect = r
      ? { top: r.top, left: r.left, width: r.width, height: r.height }
      : null
    setCtxMenuPost({ post, x, y, rect, bubbleEl: bubbleEl || null })
    // Gated by userActivation — long-press fires from a setTimeout, past
    // Chrome's sticky-activation window. Without the gate, vibrate is
    // blocked and emits an Intervention warning that try/catch can't
    // suppress. iOS Safari has no vibrate API; the optional chain
    // short-circuits harmlessly.
    if (navigator.userActivation?.isActive) {
      try { navigator.vibrate?.(45) } catch { /* unsupported */ }
    }
  }, [])
  const closePostMenu = useCallback(() => { if (Date.now() - menuOpenedAtRef.current < 400) return; setCtxMenuPost(null) }, [])
  // `?chat=1` in the URL opens the channel-chat sub-view immediately on
  // mount. Used by the global-search Links tab when the user taps a
  // URL that originated in a channel chat — drops them straight into
  // the room instead of leaving them on the broadcast feed.
  const [searchParams, setSearchParams] = useSearchParams()
  const [showChat,            setShowChat]            = useState(() => searchParams.get('chat') === '1')
  // Strip the marker from the URL after we've consumed it, so a back-
  // navigate to this channel later doesn't re-open the chat against
  // the user's intent. replace:true keeps the history entry tidy.
  useEffect(() => {
    if (searchParams.get('chat') === '1') {
      const next = new URLSearchParams(searchParams)
      next.delete('chat')
      setSearchParams(next, { replace: true })
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  const [chatInfo,            setChatInfo]            = useState({ id: null, member_count: 0 })
  const postsEndRef       = useRef(null)
  // Scrollable feed wrapper — we need the element itself (not just the
  // sentinel) so we can (a) read scroll position to know whether the
  // user is "at bottom", and (b) hook a ResizeObserver that re-snaps to
  // bottom when images finish decoding.
  const postsContainerRef = useRef(null)
  // True until the first auto-snap after open succeeds. Gates the
  // image-decode re-snap loop so it only fires during initial load, not
  // every time posts state mutates (e.g. a reaction update).
  const justOpenedRef     = useRef(false)
  // Tracks whether the viewport is already pinned to the bottom. Auto-
  // scroll on new-post arrival only fires when this is true so readers
  // scrolling older posts don't get yanked down.
  const isAtBottomRef     = useRef(true)
  // Length of the previous posts array so we can distinguish "new post
  // appended" from "existing post updated" (e.g. reaction added).
  const prevPostsLenRef   = useRef(0)
  const fileInputRef = useRef(null)
  // Ref into UnifiedComposer so handlers can clear/restore the text on send/error.
  const composerRef = useRef(null)
  // Draft key — namespaced so channel post drafts don't collide with DM chats.
  const postDraftKey = `post-${channelId}`

  useEffect(() => {
    // Cache hit (e.g. user just came back from PostPage) — restore
    // the previous render instantly so they don't see a grey
    // "loading…" frame between the slide-out and the channel
    // re-painting. Network fetch still runs in the background to
    // pick up any changes that landed while the post page was open.
    const cached = channelDataCache.get(String(channelId))
    if (cached) {
      setChannel(cached.channel)
      setPosts(cached.posts)
      setPinnedPosts(cached.pinnedPosts || [])
      setLoading(false)
      setSkipPostAnim(true)
      // Don't reset justOpenedRef when restoring from cache — the
      // scroll-restore branch in the layout-effect needs to keep
      // its first-paint behaviour so it can read the saved
      // scrollTop and land on the right post.
    } else {
      setLoading(true)
      setChannel(null)
      setPosts([])
      setPinnedPosts([])
      setSkipPostAnim(false)
    }
    setShowChat(false)
    setCommentsState({})
    setCommentInputs({})
    setPinnedIndex(0)
    // Reset scroll-state tracking for the newly opened channel so the
    // first post paint triggers a fresh jump-to-bottom sequence (or,
    // when there's a saved scrollTop, a restore — see layout effect).
    justOpenedRef.current   = true
    isAtBottomRef.current   = true
    prevPostsLenRef.current = 0
    Promise.all([apiGetChannel(channelId), apiGetPosts(channelId)])
      .then(([chRes, postsRes]) => {
        setChannel(chRes.data.data)
        setPosts(postsRes.data.data)
      })
      .catch(() => {})
      .finally(() => setLoading(false))
    apiGetPinnedPosts(channelId).then(r => setPinnedPosts(r.data.data || [])).catch(() => {})
    // Restore any saved post draft into the composer.
    composerRef.current?.setValue(getDraft(`post-${channelId}`))
  }, [channelId])

  // Keep channelDataCache in sync with current state so the next
  // remount has fresh data to restore from. Mirrors the per-chat
  // message cache pattern used in Chats.jsx.
  useEffect(() => {
    if (channelId == null || !channel) return
    channelDataCache.set(String(channelId), {
      channel,
      posts,
      pinnedPosts,
    })
  }, [channelId, channel, posts, pinnedPosts])

  useEffect(() => {
    if (!highlightPostId) return
    const el = document.querySelector(`[data-post-id="${highlightPostId}"]`)
    if (!el) return
    el.scrollIntoView({ behavior: 'smooth', block: 'center' })
    el.classList.add('msg-highlight')
    const tid = setTimeout(() => { el.classList.remove('msg-highlight'); setHighlightPostId(null) }, 2000)
    return () => clearTimeout(tid)
  }, [highlightPostId, posts])

  useEffect(() => {
    if (!channelId) return
    apiGetChannelChatInfo(channelId)
      .then(res => setChatInfo(res.data.data || { id: null, member_count: 0 }))
      .catch(() => {})
  }, [channelId])

  useEffect(() => {
    if (!socket) return
    socket.emit('join_channel', { channelId })

    const handleNewPost = ({ post }) => {
      if (String(post.channel_id) !== String(channelId)) return
      setPosts(prev => {
        if (prev.find(p => String(p.id) === String(post.id))) return prev
        return [...prev, post]
      })
    }
    socket.on('new_post', handleNewPost)

    const handlePostDeleted = ({ postId }) => {
      setPosts(prev => prev.filter(p => String(p.id) !== String(postId)))
    }
    socket.on('post_deleted', handlePostDeleted)

    const handlePostUpdated = ({ postId, content, is_edited }) => {
      setPosts(prev => prev.map(p =>
        String(p.id) === String(postId) ? { ...p, content, is_edited } : p
      ))
    }
    socket.on('post_updated', handlePostUpdated)

    const handleReactionUpdated = ({ postId, reactions }) => {
      if (!postId) return
      setPosts(prev => prev.map(p => {
        if (String(p.id) !== String(postId)) return p
        return { ...p, reactions: mergeSocketReactions(p.reactions, reactions) }
      }))
    }
    socket.on('reaction_updated', handleReactionUpdated)

    const handleChannelDeleted = ({ channelId: deletedId }) => {
      if (String(deletedId) === String(channelId)) {
        onSubscriptionChange?.()
        navigate('/chats', { replace: true })
      }
    }
    socket.on('channel_deleted', handleChannelDeleted)

    const handlePollUpdate = ({ poll_id, poll }) => {
      if (!poll_id || !poll) return
      setPosts(prev => prev.map(p => p.poll_id === poll_id ? { ...p, poll } : p))
    }
    socket.on('poll_update', handlePollUpdate)

    const handleNewComment = ({ comment }) => {
      const pid = String(comment.post_id)
      setCommentsState(prev => {
        const existing = prev[pid]
        if (!existing?.loaded) return prev
        if (existing.items.find(c => c.id === comment.id)) return prev
        return { ...prev, [pid]: { ...existing, items: [...existing.items, comment] } }
      })
      setPosts(prev => prev.map(p =>
        String(p.id) === pid ? { ...p, comment_count: (p.comment_count || 0) + 1 } : p
      ))
    }
    socket.on('new_comment', handleNewComment)

    const handlePostPinned = ({ postId }) => {
      apiGetPinnedPosts(channelId).then(r => { setPinnedPosts(r.data.data || []); setPinnedIndex(0) }).catch(() => {})
    }
    const handlePostUnpinned = ({ postId }) => {
      setPinnedPosts(prev => prev.filter(p => String(p.post_id) !== String(postId)))
      setPinnedIndex(0)
    }
    const handleAllPostsUnpinned = () => {
      setPinnedPosts([])
      setPinnedIndex(0)
    }

    const handleCommentDeleted = ({ commentId, postId }) => {
      const pid = String(postId)
      setCommentsState(prev => {
        const existing = prev[pid]
        if (!existing) return prev
        return { ...prev, [pid]: { ...existing, items: existing.items.filter(c => c.id !== commentId) } }
      })
      setPosts(prev => prev.map(p =>
        String(p.id) === pid ? { ...p, comment_count: Math.max(0, (p.comment_count || 0) - 1) } : p
      ))
    }
    socket.on('comment_deleted', handleCommentDeleted)
    socket.on('post_pinned', handlePostPinned)
    socket.on('post_unpinned', handlePostUnpinned)
    socket.on('posts_all_unpinned', handleAllPostsUnpinned)

    return () => {
      socket.emit('leave_channel', { channelId })
      socket.off('new_post', handleNewPost)
      socket.off('post_deleted', handlePostDeleted)
      socket.off('post_updated', handlePostUpdated)
      socket.off('reaction_updated', handleReactionUpdated)
      socket.off('channel_deleted', handleChannelDeleted)
      socket.off('poll_update', handlePollUpdate)
      socket.off('new_comment', handleNewComment)
      socket.off('comment_deleted', handleCommentDeleted)
      socket.off('post_pinned', handlePostPinned)
      socket.off('post_unpinned', handlePostUnpinned)
      socket.off('posts_all_unpinned', handleAllPostsUnpinned)
    }
  }, [channelId, socket])

  const handleDeleteChannel = async () => {
    if (deleting) return
    setDeleting(true)
    try {
      await apiDeleteChannel(channelId)
      onSubscriptionChange?.()
      navigate('/chats', { replace: true })
    } catch {}
    finally { setDeleting(false) }
  }

  const handleMuteChannel = async (minutes) => {
    setShowChannelMenu(false)
    setShowChannelMuteMenu(false)
    try {
      const res = await apiMuteChannel(channelId, minutes)
      setChannel(prev => prev ? { ...prev, my_muted_until: res.data.data.muted_until } : prev)
      onSubscriptionChange?.()
    } catch {}
  }

  // Floating "scroll to bottom" button visibility — same UX shape as
  // the one in chat. Driven by handlePostsScroll, hidden once the
  // user is back near the latest post.
  const [showScrollBtn, setShowScrollBtn] = useState(false)
  const BUTTON_SHOW_PX = 300

  // ── Scroll-position tracker ─────────────────────────────────────────
  // Keeps isAtBottomRef honest as the user scrolls. 150px tolerance
  // matches the threshold used in Chats.jsx's chat view for consistency.
  // Also persists scrollTop per channel into channelScrollPositions
  // so a remount (e.g. coming back from PostPage) can restore the
  // exact reading position instead of snapping to bottom.
  const handlePostsScroll = useCallback(() => {
    const el = postsContainerRef.current
    if (!el) return
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight
    isAtBottomRef.current = distanceFromBottom < 150
    setShowScrollBtn(distanceFromBottom >= BUTTON_SHOW_PX)
    if (channelId != null) {
      channelScrollPositions.set(String(channelId), el.scrollTop)
    }
  }, [channelId])

  const snapToBottomInstant = useCallback(() => {
    const el = postsContainerRef.current
    if (!el) return
    el.scrollTop = el.scrollHeight
    isAtBottomRef.current = true
  }, [])

  // ── Initial snap + new-post follow ──────────────────────────────────
  // useLayoutEffect runs AFTER DOM commit but BEFORE paint, so the user
  // never sees the intermediate "scrolled to top" state. Instant scroll
  // (direct scrollTop write, not scrollIntoView smooth) lands exactly
  // at the bottom regardless of subsequent reflow.
  //
  // The bug this replaces: smooth scrollIntoView on every posts mutation
  // started scrolling before images had decoded. Decoding grew the
  // content AFTER the scroll started, so smooth-scroll landed where the
  // bottom WAS, not where it IS now — leaving the last 1–2 posts hidden
  // below the fold.
  useLayoutEffect(() => {
    if (!posts.length) return
    const prevLen = prevPostsLenRef.current
    prevPostsLenRef.current = posts.length

    if (justOpenedRef.current) {
      // First paint after data loads. If we have a saved scroll
      // position for this channel (because the user was just inside
      // a post page and came back), restore it so they land on the
      // post they were reading instead of getting yanked to the
      // bottom of the feed. Otherwise — fresh open of the channel —
      // snap to bottom as before.
      justOpenedRef.current = false
      const savedTop = channelId != null
        ? channelScrollPositions.get(String(channelId))
        : null
      if (savedTop != null) {
        requestAnimationFrame(() => {
          const el = postsContainerRef.current
          if (!el) return
          el.scrollTop = savedTop
          // Recompute isAtBottomRef so the new-post auto-follow
          // doesn't accidentally yank an "off-bottom" user back
          // down on the next post arrival.
          const dist = el.scrollHeight - el.scrollTop - el.clientHeight
          isAtBottomRef.current = dist < 150
          setShowScrollBtn(dist >= BUTTON_SHOW_PX)
        })
      } else {
        requestAnimationFrame(snapToBottomInstant)
      }
      return
    }

    // Subsequent state change — only auto-scroll if a NEW post was
    // appended AND the user was already at the bottom. Reaction
    // updates / edit bumps must not pull the user off a scroll
    // position they deliberately took.
    if (posts.length > prevLen && isAtBottomRef.current) {
      postsEndRef.current?.scrollIntoView({ behavior: 'smooth' })
    }
  }, [posts, snapToBottomInstant, channelId])

  // ── Re-snap while media decodes ─────────────────────────────────────
  // ResizeObserver on the scroll container's descendants fires whenever
  // a child's size changes — the single reliable signal that covers
  // image decode, video metadata load, lazy-loaded reply previews, and
  // anything else that grows the content after the initial paint.
  //
  // We only re-snap when `isAtBottomRef` says the user hasn't scrolled
  // away, so active reading is never interrupted.
  useEffect(() => {
    const el = postsContainerRef.current
    if (!el || !posts.length) return
    const obs = new ResizeObserver(() => {
      if (isAtBottomRef.current) snapToBottomInstant()
    })
    // Observing every direct child catches per-post growth (image
    // decoded inside that post) without pinning us to the container
    // itself (which wouldn't change size when children grow below the
    // fold). Re-runs when posts length changes so newly-mounted posts
    // are observed too.
    for (const child of el.children) obs.observe(child)
    return () => obs.disconnect()
  }, [posts.length, snapToBottomInstant])

  const handleSubscribe = async () => {
    try {
      const res = await apiSubscribe(channelId)
      setChannel(prev => ({ ...prev, is_subscribed: true, subscriber_count: res.data.data.subscriber_count }))
      onSubscriptionChange?.()
    } catch {}
  }

  const handleUnsubscribe = async () => {
    try {
      const res = await apiUnsubscribe(channelId)
      setChannel(prev => ({ ...prev, is_subscribed: false, subscriber_count: res.data.data.subscriber_count }))
      onSubscriptionChange?.()
    } catch {}
  }

  const handleVideoNoteSend = async (blob) => {
    const formData = new FormData()
    const mimeBase = (blob.type || '').split(';')[0].trim().toLowerCase()
    const ext = mimeBase === 'video/mp4' || mimeBase === 'video/quicktime' ? 'mp4' : 'webm'
    formData.append('video_note', blob, `vidnote_${Date.now()}.${ext}`)
    try {
      const res  = await apiSendChannelVideoNote(channelId, formData)
      const post = res.data.data
      setPosts(prev => prev.find(p => String(p.id) === String(post.id)) ? prev : [...prev, post])
    } catch (err) { console.error('channel video note error:', err) }
  }

  // Voice POST — owner/moderator publishes a voice envelope as a channel post.
  // Mirrors handleVideoNoteSend so the unified composer wires both with the
  // same shape and the post feed renders them via VoicePlayer.
  const handleVoicePost = async (blob, durationSec, waveform) => {
    if (!blob) return
    const formData = new FormData()
    formData.append('voice', blob, `voice_${Date.now()}.webm`)
    formData.append('duration', String(durationSec || 0))
    if (Array.isArray(waveform) && waveform.length) {
      formData.append('waveform', JSON.stringify(waveform))
    }
    try {
      const res  = await apiSendChannelVoice(channelId, formData)
      const post = res.data.data
      setPosts(prev => prev.find(p => String(p.id) === String(post.id)) ? prev : [...prev, post])
    } catch (err) { console.error('channel voice post error:', err) }
  }

  const handleCreatePoll = async (pollData) => {
    await apiCreatePoll({ channel_id: channelId, ...pollData })
  }

  const handleVotePoll = async (postId, pollId, optionId) => {
    if (!pollId || !optionId) return
    try {
      const res = await apiVotePoll(pollId, optionId)
      const updatedPoll = res.data?.data
      if (updatedPoll) setPosts(prev => prev.map(p => String(p.id) === String(postId) ? { ...p, poll: updatedPoll } : p))
    } catch {}
  }

  const handleImageChange = (e) => {
    const file = e.target.files[0]
    if (!file) return
    setImageFile(file)
    setImagePreview(URL.createObjectURL(file))
    e.target.value = ''
  }

  const clearImage = () => {
    setImageFile(null)
    if (imagePreview) URL.revokeObjectURL(imagePreview)
    setImagePreview(null)
  }

  // Called by UnifiedComposer with the trimmed text already extracted from
  // its internal MessageInput. UnifiedComposer has already cleared the field
  // synchronously — this handler just runs the network call and restores on
  // error. Image lives in our local imageFile state.
  const handlePost = async (text) => {
    const content = (text || '').trim()
    if ((!content && !imageFile) || sending) return
    clearDraft(postDraftKey)
    setSending(true)
    const formData = new FormData()
    if (content) formData.append('content', content)
    if (imageFile) formData.append('image', imageFile)
    const stashedImageFile = imageFile
    clearImage()
    try {
      const res = await apiCreatePost(channelId, formData)
      const post = res.data.data
      setPosts(prev => {
        if (prev.find(p => String(p.id) === String(post.id))) return prev
        return [...prev, post]
      })
    } catch {
      // Restore on failure so the user can retry without re-typing.
      composerRef.current?.setValue(content)
      if (stashedImageFile) {
        setImageFile(stashedImageFile)
        setImagePreview(URL.createObjectURL(stashedImageFile))
      }
    } finally { setSending(false) }
  }

  const handleDeletePost = async (postId) => {
    try {
      await apiDeletePost(channelId, postId)
      setPosts(prev => prev.filter(p => String(p.id) !== String(postId)))
    } catch {}
  }

  const handlePinPost = async (postId) => {
    try {
      await apiPinPost(channelId, postId)
      const r = await apiGetPinnedPosts(channelId)
      setPinnedPosts(r.data.data || [])
      setPinnedIndex(0)
    } catch {}
  }

  const handleUnpinPost = async (postId) => {
    try {
      await apiUnpinPost(channelId, postId)
      setPinnedPosts(prev => prev.filter(p => String(p.post_id) !== String(postId)))
      setPinnedIndex(0)
    } catch {}
  }

  const handleEditPostSubmit = async (e) => {
    e?.preventDefault()
    if (!editInput.trim() || !editingPost) return
    try {
      await apiEditPost(channelId, editingPost.id, editInput.trim())
      setPosts(prev => prev.map(p =>
        String(p.id) === String(editingPost.id) ? { ...p, content: editInput.trim(), is_edited: true } : p
      ))
    } catch {}
    setEditingPost(null)
    setEditInput('')
  }

  const handlePostReact = async (postId, type) => {
    setPosts(prev => prev.map(p =>
      String(p.id) === String(postId)
        ? { ...p, reactions: optimisticReact(p.reactions || [], type) }
        : p
    ))
    try {
      const res = await apiAddReaction({ postId, type })
      setPosts(prev => prev.map(p =>
        String(p.id) === String(postId)
          ? { ...p, reactions: res.data.data }
          : p
      ))
    } catch {}
  }

  const loadCommentsForPost = async (postId) => {
    const pid = String(postId)
    setCommentsState(prev => ({ ...prev, [pid]: { ...prev[pid], loading: true, open: prev[pid]?.open ?? false } }))
    try {
      const res = await apiGetComments(postId)
      setCommentsState(prev => ({ ...prev, [pid]: { open: prev[pid]?.open ?? false, items: res.data.data || [], loading: false, loaded: true } }))
    } catch {
      setCommentsState(prev => ({ ...prev, [pid]: { ...prev[pid], loading: false } }))
    }
  }

  useEffect(() => {
    if (!videoCommentPost) return
    const pid = String(videoCommentPost.id)
    if (!commentsState[pid]?.loaded && !commentsState[pid]?.loading) {
      loadCommentsForPost(videoCommentPost.id)
    }
  }, [videoCommentPost?.id])

  const toggleComments = async (postId) => {
    const pid = String(postId)
    const current = commentsState[pid]
    if (current?.open) {
      setCommentsState(prev => ({ ...prev, [pid]: { ...prev[pid], open: false } }))
      return
    }
    setCommentsState(prev => ({ ...prev, [pid]: { ...prev[pid], open: true, loading: !prev[pid]?.loaded } }))
    if (!current?.loaded) {
      try {
        const res = await apiGetComments(postId)
        setCommentsState(prev => ({ ...prev, [pid]: { open: true, items: res.data.data || [], loading: false, loaded: true } }))
      } catch {
        setCommentsState(prev => ({ ...prev, [pid]: { ...prev[pid], loading: false } }))
      }
    }
  }

  const handleSubmitComment = async (postId) => {
    const pid = String(postId)
    const content = (commentInputs[pid] || '').trim()
    if (!content) return
    setCommentInputs(prev => ({ ...prev, [pid]: '' }))
    try {
      const res = await apiAddComment(postId, content)
      const comment = res.data.data
      setCommentsState(prev => {
        const existing = prev[pid] || { open: true, items: [], loading: false, loaded: true }
        if (existing.items.find(c => c.id === comment.id)) return prev
        return { ...prev, [pid]: { ...existing, items: [...existing.items, comment] } }
      })
      setPosts(prev => prev.map(p =>
        String(p.id) === pid ? { ...p, comment_count: (p.comment_count || 0) + 1 } : p
      ))
    } catch {
      setCommentInputs(prev => ({ ...prev, [pid]: content }))
    }
  }

  const handleDeleteComment = async (postId, commentId) => {
    const pid = String(postId)
    try {
      await apiDeleteComment(commentId)
      setCommentsState(prev => {
        const existing = prev[pid]
        if (!existing) return prev
        return { ...prev, [pid]: { ...existing, items: existing.items.filter(c => c.id !== commentId) } }
      })
      setPosts(prev => prev.map(p =>
        String(p.id) === pid ? { ...p, comment_count: Math.max(0, (p.comment_count || 0) - 1) } : p
      ))
    } catch {}
  }

  const isOwner = user && channel && String(channel.created_by) === String(user.id)
  // is_moderator comes back from getChannel — server checks channel_moderators
  // table. Owner OR moderator may publish to the channel feed.
  const isModerator = !!channel?.is_moderator
  const canPost     = !!(isOwner || isModerator)
  const lang = i18n.language

  if (loading) {
    return <ChannelViewSkeleton />
  }

  if (!channel) {
    return (
      <main className="flex-1 flex items-center justify-center" style={{ background: 'var(--bg)' }}>
        <span style={{ color: 'var(--text-3)', fontSize: 13 }}>{t('channel.notFound')}</span>
      </main>
    )
  }

  if (showChat) {
    return (
      <main className="flex-1 flex flex-col overflow-hidden" style={{ background: 'var(--bg)', minWidth: 0 }}>
        <ChannelChatView
          channelId={channelId}
          socket={socket}
          isSubscribed={!!channel.is_subscribed}
          isOwner={isOwner}
          isModerator={isModerator}
          commentsEnabled={channel.comments_enabled !== false}
          onBack={() => setShowChat(false)}
          channelName={channel.name}
          memberCount={chatInfo.member_count}
        />
      </main>
    )
  }

  return (
    <main
      className="flex-1 flex flex-col overflow-hidden"
      style={{
        background: `
          radial-gradient(ellipse 70% 55% at 0% 5%, rgba(91,124,246,0.07) 0%, transparent 55%),
          radial-gradient(ellipse 50% 40% at 100% 95%, rgba(91,124,246,0.05) 0%, transparent 50%),
          var(--bg)
        `,
        minWidth: 0,
      }}
    >

      {/* ── Top bar ───────────────────────────────────────────────────────── */}
      <div
        data-chat-top-overlay
        className="flex items-center justify-between px-3 sm:px-5 shrink-0 glass"
        style={{
          height: 56,
          borderBottom: '1px solid rgba(255,255,255,0.06)',
          zIndex: 10,
        }}
      >
        {/* Mobile-only back — desktop navigates via the sidebar. sm:hidden
            removes it from the flex layout entirely on desktop, so existing
            justify-between spacing is unchanged there. Pops history rather
            than pushing /chats — pushing turned the PWA edge-swipe into a
            time machine that walked back into every channel/chat the user
            had just exited. Falls back to replace when there is no history
            to pop (cold start on a deep link / notification tap). */}
        <button
          type="button"
          onClick={() => {
            if (window.history.state?.idx > 0) {
              // Tag the upcoming popstate as in-app so the listener in
              // Chats.jsx keeps the slide-out animation. Without it the
              // pane would snap on tap (snap is reserved for the OS-
              // native edge-swipe, where the system already animated).
              markInAppBack()
              navigate(-1)
            } else {
              navigate('/chats', { replace: true })
            }
          }}
          className="sm:hidden flex items-center justify-center rounded-xl active:scale-90 transition-transform shrink-0 -ml-1 mr-1"
          style={{ width: 40, height: 40, color: 'var(--accent-hi)' }}
          aria-label="Go back"
        >
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
            <path strokeLinecap="round" strokeLinejoin="round" d="M15 19l-7-7 7-7" />
          </svg>
        </button>
        <button
          type="button"
          onClick={() => setShowInfoModal(true)}
          className="flex items-center gap-3 flex-1 min-w-0 text-left rounded-lg transition-colors"
          style={{
            background: 'transparent',
            border: 'none',
            padding: '2px 6px',
            margin: '-2px -6px',
            cursor: 'pointer',
            WebkitTapHighlightColor: 'transparent',
          }}
          onMouseEnter={e => { e.currentTarget.style.background = 'rgba(255,255,255,0.04)' }}
          onMouseLeave={e => { e.currentTarget.style.background = 'transparent' }}
          aria-label="Информация о канале"
        >
          <div
            className={`rounded-lg flex items-center justify-center text-white font-semibold shrink-0 overflow-hidden ${avatarClass(channel.name)}`}
            style={{
              width: 'var(--avatar-header)',
              height: 'var(--avatar-header)',
              fontSize: 12,
              boxShadow: '0 0 0 2px rgba(255,255,255,0.1), 0 2px 10px rgba(0,0,0,0.4)',
            }}
          >
            {resolveAvatarUrl(channel.avatar_url)
              // NOT lazy: header avatar is critical visible content
              // on every channel mount. Lazy defers paint until the
              // intersection observer fires — even when the file
              // is cached — so the avatar would blink empty for
              // one frame on every back-from-PostPage remount.
              // eager + the file API's 24h Cache-Control header
              // means the browser repaints from memory instantly.
              ? <img src={resolveAvatarUrl(channel.avatar_url)} alt="" decoding="async" fetchPriority="high" className="w-full h-full object-cover" />
              : getInitials(channel.name)
            }
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <p
                className="font-semibold truncate"
                style={{
                  color: 'var(--text-1)',
                  fontSize: 'var(--fs-header-name)',
                  fontFamily: 'var(--font-display)',
                  lineHeight: 1.2,
                  letterSpacing: '-0.01em',
                }}
              >
                {channel.name}
              </p>
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="var(--accent)" strokeWidth="2" className="shrink-0">
                <path strokeLinecap="round" strokeLinejoin="round" d="M11 5.882V19.24a1.76 1.76 0 01-3.417.592l-2.147-6.15M18 13a3 3 0 100-6M5.436 13.683A4.001 4.001 0 017 6h1.832c4.1 0 7.625-1.234 9.168-3v14c-1.543-1.766-5.067-3-9.168-3H7a3.988 3.988 0 01-1.564-.317z" />
              </svg>
            </div>
            <p
              style={{
                fontSize: 'var(--fs-header-status)',
                color: 'var(--text-3)',
                lineHeight: 1.25,
                marginTop: 1,
              }}
            >
              {t('channel.subscriber', { count: channel.subscriber_count })}
            </p>
          </div>
        </button>

        {!isOwner && !channel.is_subscribed && (
          <motion.button
            onClick={handleSubscribe}
            className="text-xs font-semibold px-3 py-1.5 rounded-lg text-white shrink-0"
            style={{ background: 'var(--accent)', boxShadow: '0 2px 12px var(--accent-glow)' }}
            whileHover={{ opacity: 0.88, scale: 1.02 }}
            whileTap={{ scale: 0.97 }}
          >
            {t('channel.subscribe')}
          </motion.button>
        )}

        {/* Chat button */}
        <button
          onClick={() => setShowChat(true)}
          className="flex items-center gap-1 px-2.5 py-1.5 rounded-xl shrink-0 transition-colors"
          style={{ background: 'rgba(255,255,255,0.05)', border: '1px solid rgba(255,255,255,0.09)', color: 'var(--text-2)', fontSize: 12 }}
          onMouseEnter={e => { e.currentTarget.style.background = 'rgba(91,124,246,0.12)'; e.currentTarget.style.color = 'var(--accent)'; e.currentTarget.style.borderColor = 'rgba(91,124,246,0.3)' }}
          onMouseLeave={e => { e.currentTarget.style.background = 'rgba(255,255,255,0.05)'; e.currentTarget.style.color = 'var(--text-2)'; e.currentTarget.style.borderColor = 'rgba(255,255,255,0.09)' }}
          title={t('channelChat.title')}
        >
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M21 15a2 2 0 01-2 2H7l-4 4V5a2 2 0 012-2h14a2 2 0 012 2z"/>
          </svg>
        </button>

        {/* Three-dot menu */}
        {(isOwner || channel.is_subscribed) && (
          <div className="relative shrink-0">
            <button
              onClick={() => { setShowChannelMenu(v => !v); setShowChannelMuteMenu(false) }}
              className="flex items-center justify-center rounded-xl transition-colors"
              style={{ width: 36, height: 36, color: 'var(--text-2)' }}
              onMouseEnter={e => { e.currentTarget.style.background = 'rgba(255,255,255,0.07)' }}
              onMouseLeave={e => { e.currentTarget.style.background = 'transparent' }}
            >
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none">
                <circle cx="12" cy="5"  r="1.5" fill="currentColor"/>
                <circle cx="12" cy="12" r="1.5" fill="currentColor"/>
                <circle cx="12" cy="19" r="1.5" fill="currentColor"/>
              </svg>
            </button>

            {showChannelMenu && (
              <>
                <div className="fixed inset-0 z-40" onClick={() => { setShowChannelMenu(false); setShowChannelMuteMenu(false) }} />
                <motion.div
                  initial={{ opacity: 0, scale: 0.94, y: -6 }}
                  animate={{ opacity: 1, scale: 1, y: 0 }}
                  exit={{ opacity: 0, scale: 0.94, y: -6 }}
                  transition={{ type: 'spring', stiffness: 440, damping: 30 }}
                  className="absolute right-0 top-full mt-1 rounded-2xl overflow-hidden z-50 flex flex-col"
                  style={{ minWidth: 190, background: 'rgba(10,13,22,0.97)', border: '1px solid rgba(255,255,255,0.09)', boxShadow: '0 20px 60px rgba(0,0,0,0.7), inset 0 1px 0 rgba(255,255,255,0.07)', backdropFilter: 'blur(20px)', WebkitBackdropFilter: 'blur(20px)' }}
                >
                  {isOwner && (
                    <button
                      onClick={() => { setShowChannelMenu(false); setShowPollModal(true) }}
                      className="flex items-center gap-3 px-4 text-left text-sm w-full"
                      style={{ color: 'var(--text-1)', height: 46, background: 'transparent', transition: 'background 0.12s' }}
                      onMouseEnter={e => e.currentTarget.style.background = 'rgba(255,255,255,0.06)'}
                      onMouseLeave={e => e.currentTarget.style.background = 'transparent'}
                    >
                      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
                        <line x1="18" y1="20" x2="18" y2="10"/>
                        <line x1="12" y1="20" x2="12" y2="4"/>
                        <line x1="6"  y1="20" x2="6"  y2="14"/>
                      </svg>
                      {t('poll.createPollTooltip')}
                    </button>
                  )}
                  {isOwner && (
                    <button
                      onClick={() => { setShowChannelMenu(false); setShowSettings(true) }}
                      className="flex items-center gap-3 px-4 text-left text-sm w-full"
                      style={{ color: 'var(--text-1)', height: 46, background: 'transparent', transition: 'background 0.12s' }}
                      onMouseEnter={e => e.currentTarget.style.background = 'rgba(255,255,255,0.06)'}
                      onMouseLeave={e => e.currentTarget.style.background = 'transparent'}
                    >
                      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
                        <circle cx="12" cy="12" r="3"/>
                        <path d="M19.4 15a1.65 1.65 0 00.33 1.82l.06.06a2 2 0 01-2.83 2.83l-.06-.06a1.65 1.65 0 00-1.82-.33 1.65 1.65 0 00-1 1.51V21a2 2 0 11-4 0v-.09a1.65 1.65 0 00-1-1.51 1.65 1.65 0 00-1.82.33l-.06.06a2 2 0 01-2.83-2.83l.06-.06a1.65 1.65 0 00.33-1.82 1.65 1.65 0 00-1.51-1H3a2 2 0 110-4h.09a1.65 1.65 0 001.51-1 1.65 1.65 0 00-.33-1.82l-.06-.06a2 2 0 012.83-2.83l.06.06a1.65 1.65 0 001.82.33h0a1.65 1.65 0 001-1.51V3a2 2 0 114 0v.09a1.65 1.65 0 001 1.51h0a1.65 1.65 0 001.82-.33l.06-.06a2 2 0 012.83 2.83l-.06.06a1.65 1.65 0 00-.33 1.82v0a1.65 1.65 0 001.51 1H21a2 2 0 110 4h-.09a1.65 1.65 0 00-1.51 1z"/>
                      </svg>
                      Настройки канала
                    </button>
                  )}
                  {isOwner && (
                    <button
                      onClick={() => { setShowChannelMenu(false); setConfirmDelete(true) }}
                      className="flex items-center gap-3 px-4 text-left text-sm w-full"
                      style={{ color: '#ef4444', height: 46, background: 'transparent', transition: 'background 0.12s' }}
                      onMouseEnter={e => e.currentTarget.style.background = 'rgba(248,113,113,0.08)'}
                      onMouseLeave={e => e.currentTarget.style.background = 'transparent'}
                    >
                      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
                        <path d="M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6"/>
                      </svg>
                      Delete channel
                    </button>
                  )}

                  {!isOwner && !showChannelMuteMenu && (
                    <button
                      onClick={() => setShowChannelMuteMenu(true)}
                      className="flex items-center gap-3 px-4 text-left text-sm w-full"
                      style={{ color: 'var(--text-1)', height: 46, background: 'transparent', transition: 'background 0.12s' }}
                      onMouseEnter={e => e.currentTarget.style.background = 'rgba(255,255,255,0.06)'}
                      onMouseLeave={e => e.currentTarget.style.background = 'transparent'}
                    >
                      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
                        <path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"/>
                        <path d="M13.73 21a2 2 0 0 1-3.46 0"/>
                      </svg>
                      {channel.my_muted_until && new Date(channel.my_muted_until) > new Date() ? 'Unmute' : 'Mute'}
                    </button>
                  )}

                  {!isOwner && showChannelMuteMenu && (
                    <>
                      <button
                        onClick={() => setShowChannelMuteMenu(false)}
                        className="flex items-center gap-2 px-4 text-xs w-full"
                        style={{ color: 'var(--text-3)', height: 36, background: 'transparent' }}
                      >
                        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M15 18l-6-6 6-6"/></svg>
                        Mute notifications for…
                      </button>
                      {[
                        { label: '30 minutes', minutes: 30 },
                        { label: '1 hour',     minutes: 60 },
                        { label: '8 hours',    minutes: 480 },
                        { label: '24 hours',   minutes: 1440 },
                        { label: 'Always',     minutes: -1 },
                        ...(channel.my_muted_until && new Date(channel.my_muted_until) > new Date()
                          ? [{ label: 'Unmute', minutes: 0 }] : []),
                      ].map(({ label, minutes }) => (
                        <button
                          key={minutes}
                          onClick={() => handleMuteChannel(minutes)}
                          className="flex items-center gap-3 px-4 text-left text-sm w-full"
                          style={{ color: minutes === 0 ? 'var(--online)' : 'var(--text-1)', height: 42, background: 'transparent', transition: 'background 0.12s' }}
                          onMouseEnter={e => e.currentTarget.style.background = 'rgba(255,255,255,0.06)'}
                          onMouseLeave={e => e.currentTarget.style.background = 'transparent'}
                        >
                          {label}
                        </button>
                      ))}
                    </>
                  )}

                  {!isOwner && (
                    <button
                      onClick={() => { setShowChannelMenu(false); handleUnsubscribe() }}
                      className="flex items-center gap-3 px-4 text-left text-sm w-full"
                      style={{ color: '#ef4444', height: 46, background: 'transparent', borderTop: '1px solid rgba(255,255,255,0.06)', transition: 'background 0.12s' }}
                      onMouseEnter={e => e.currentTarget.style.background = 'rgba(248,113,113,0.08)'}
                      onMouseLeave={e => e.currentTarget.style.background = 'transparent'}
                    >
                      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
                        <path d="M17 16l4-4m0 0l-4-4m4 4H7m6 4v1a3 3 0 01-3 3H6a3 3 0 01-3-3V7a3 3 0 013-3h4a3 3 0 013 3v1"/>
                      </svg>
                      {t('channel.unsubscribe')}
                    </button>
                  )}
                </motion.div>
              </>
            )}
          </div>
        )}

        {/* Delete confirmation dialog */}
        {confirmDelete && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4" style={{ background: 'rgba(0,0,0,0.65)', backdropFilter: 'blur(8px)', WebkitBackdropFilter: 'blur(8px)' }}>
            <motion.div
              initial={{ opacity: 0, scale: 0.92, y: 12 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              className="rounded-2xl p-6 w-full max-w-sm flex flex-col gap-4"
              style={{ background: 'rgba(10,13,22,0.98)', border: '1px solid rgba(255,255,255,0.09)', boxShadow: '0 32px 80px rgba(0,0,0,0.85), inset 0 1px 0 rgba(255,255,255,0.07)' }}
              onClick={e => e.stopPropagation()}
            >
              <p className="font-semibold text-base" style={{ color: 'var(--text-1)', fontFamily: 'var(--font-display)', letterSpacing: '-0.02em' }}>Delete channel?</p>
              <p className="text-sm" style={{ color: 'var(--text-2)', lineHeight: 1.6 }}>
                «{channel.name}» and all its posts will be permanently deleted for everyone.
              </p>
              <div className="flex gap-3 justify-end">
                <button
                  onClick={() => setConfirmDelete(false)}
                  className="px-4 py-2 rounded-xl text-sm transition-all"
                  style={{ color: 'var(--text-2)', background: 'rgba(255,255,255,0.06)', border: '1px solid rgba(255,255,255,0.09)' }}
                  onMouseEnter={e => e.currentTarget.style.background = 'rgba(255,255,255,0.1)'}
                  onMouseLeave={e => e.currentTarget.style.background = 'rgba(255,255,255,0.06)'}
                >
                  Cancel
                </button>
                <button
                  onClick={handleDeleteChannel}
                  disabled={deleting}
                  className="px-4 py-2 rounded-xl text-sm font-semibold text-white disabled:opacity-50"
                  style={{ background: '#ef4444', boxShadow: '0 4px 16px rgba(239,68,68,0.35)' }}
                >
                  {deleting ? 'Deleting…' : 'Delete'}
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </div>

      {/* ── Channel description banner ─────────────────────────────────── */}
      {channel.description && (
        <div
          className="px-5 py-2.5 shrink-0"
          style={{ background: 'rgba(255,255,255,0.02)', borderBottom: '1px solid rgba(255,255,255,0.05)' }}
        >
          <p style={{ fontSize: 'var(--fs-msg)', color: 'var(--text-2)', lineHeight: 'var(--lh-msg)' }}>{channel.description}</p>
        </div>
      )}

      {/* ── Pinned posts banner ────────────────────────────────────────── */}
      {pinnedPosts.length > 0 && (() => {
        const currentPin = pinnedPosts[pinnedIndex] || pinnedPosts[0]
        const handleBannerClick = () => {
          setHighlightPostId(currentPin.post_id)
          setPinnedIndex(prev => (prev + 1) % pinnedPosts.length)
        }
        return (
          <div data-chat-top-overlay className="shrink-0" style={{ borderBottom: '1px solid rgba(255,255,255,0.06)', background: 'rgba(91,124,246,0.04)', borderLeft: '2px solid var(--accent)' }}>
            <div className="flex items-center gap-2 px-4 py-2">
              <button type="button" className="flex items-center gap-2 flex-1 min-w-0 cursor-pointer" style={{ background: 'none', border: 'none', padding: 0, textAlign: 'left' }} onClick={handleBannerClick}>
                {pinnedPosts.length > 1 && (() => {
                  const total = pinnedPosts.length
                  const VISIBLE = Math.min(2, total)
                  const STRIPE_H = 12
                  const GAP = 2
                  const containerH = VISIBLE * STRIPE_H + (VISIBLE - 1) * GAP
                  const maxOffset = Math.max(0, total - VISIBLE)
                  const scrollOffset = Math.min(Math.max(0, pinnedIndex - (VISIBLE - 1)), maxOffset)
                  return (
                    <div className="shrink-0" style={{ width: 2, height: containerH, overflow: 'hidden' }}>
                      <div className="flex flex-col" style={{ gap: GAP, transform: `translateY(-${scrollOffset * (STRIPE_H + GAP)}px)`, transition: 'transform 0.25s cubic-bezier(0.4, 0, 0.2, 1)', willChange: 'transform' }}>
                        {pinnedPosts.map((_, i) => (
                          <div key={i} style={{ width: 2, height: STRIPE_H, borderRadius: 1, background: i === pinnedIndex ? 'var(--accent)' : 'rgba(255,255,255,0.1)', transition: 'background 0.2s' }} />
                        ))}
                      </div>
                    </div>
                  )
                })()}
                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="var(--accent)" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" style={{ flexShrink: 0 }}>
                  <line x1="12" y1="17" x2="12" y2="22"/><path d="M5 17h14v-1.76a2 2 0 00-1.11-1.79l-1.78-.9A2 2 0 0115 10.76V6h1a2 2 0 000-4H8a2 2 0 000 4h1v4.76a2 2 0 01-1.11 1.79l-1.78.9A2 2 0 005 15.24V17z"/>
                </svg>
                <div className="flex-1 min-w-0">
                  <p style={{ fontSize: 'var(--fs-bubble-time)', fontWeight: 700, color: 'var(--accent)', lineHeight: 1.2, letterSpacing: '0.04em', textTransform: 'uppercase' }}>{t('message.pinned')}{pinnedPosts.length > 1 ? ` ${pinnedIndex + 1}/${pinnedPosts.length}` : ''}</p>
                  <p className="truncate" style={{ fontSize: 'var(--fs-list-preview)', color: 'var(--text-2)', lineHeight: 1.3 }}>{currentPin.content || '…'}</p>
                </div>
              </button>
              {isOwner && (
                <>
                  <button type="button" onClick={() => handleUnpinPost(currentPin.post_id)} title={t('message.unpin')}
                    style={{ background: 'none', border: 'none', cursor: 'pointer', padding: '2px 6px', color: 'var(--text-3)', fontSize: 16, lineHeight: 1, flexShrink: 0, transition: 'color 0.15s' }}
                    onMouseEnter={e => e.currentTarget.style.color = 'var(--danger)'}
                    onMouseLeave={e => e.currentTarget.style.color = 'var(--text-3)'}
                  >
                    ×
                  </button>
                </>
              )}
            </div>
          </div>
        )
      })()}

      {/* ── Posts feed ────────────────────────────────────────────────────── */}
      {/* Wrapper is `position: relative` so the floating "scroll to
          bottom" button below can anchor to its bottom-right corner.
          The scroll container itself stays inside, keeping its own
          flex-1 + overflow-y-auto behaviour. */}
      <div className="relative flex-1 flex flex-col" style={{ minHeight: 0 }}>
      <div
        ref={postsContainerRef}
        onScroll={handlePostsScroll}
        className="flex-1 overflow-y-auto px-5 py-5 flex flex-col gap-2"
        style={{ minHeight: 0, overscrollBehaviorY: 'contain' }}
      >
        {posts.length === 0 ? (
          <div className="flex-1 flex items-center justify-center">
            <p style={{ color: 'var(--text-3)', fontSize: 'var(--fs-header-status)', letterSpacing: '0.01em' }}>
              {isOwner ? t('channel.noPostsOwner') : t('channel.noPosts')}
            </p>
          </div>
        ) : (
          posts.map((post, i) => {
            const showDate = i === 0 || formatDateLabel(post.created_at, lang, t) !== formatDateLabel(posts[i - 1].created_at, lang, t)
            return (
              <motion.div
                key={post.id}
                data-post-id={post.id}
                // skipPostAnim is true when this mount restored from
                // channelDataCache (user just came back from a post
                // page). Playing the staggered fade-in for all 15
                // visible posts after a back-nav reads as "the
                // channel is reloading" — pre-set to the final state
                // instead. Fresh channel opens still get the reveal.
                initial={skipPostAnim ? false : { opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ type: 'spring', stiffness: 380, damping: 28, delay: skipPostAnim ? 0 : (i < 15 ? i * 0.022 : 0) }}
              >
                {showDate && (
                  // Rounded pill on a tinted backdrop — same visual as
                  // the chat's DateSeparator. Replaces the older
                  // uppercase tracked-letters between two hairlines so
                  // both surfaces read identically.
                  <div className="flex justify-center pointer-events-none" style={{ margin: '8px 0' }}>
                    <span style={{
                      background:           'rgba(8,12,22,0.78)',
                      backdropFilter:       'blur(8px)',
                      WebkitBackdropFilter: 'blur(8px)',
                      border:               '1px solid rgba(255,255,255,0.09)',
                      color:                'var(--text-2)',
                      fontSize:             'var(--fs-section)',
                      fontWeight:           600,
                      padding:              '4px 12px',
                      borderRadius:         99,
                      letterSpacing:        '0.02em',
                      lineHeight:           1.3,
                      userSelect:           'none',
                      whiteSpace:           'nowrap',
                    }}>
                      {formatDateLabel(post.created_at, lang, t)}
                    </span>
                  </div>
                )}
                <div
                  className="flex items-start gap-2"
                  onMouseEnter={() => setHoveredPost(post.id)}
                  onMouseLeave={() => setHoveredPost(null)}
                >
                  {post.voice_url ? (
                    <PostTouchWrapper
                      onMenu={(x, y, el) => openPostMenu(post, x, y, el)}
                      isHidden={ctxMenuPost?.post?.id === post.id}
                      className="relative flex flex-col items-start gap-1"
                      style={{ maxWidth: 360 }}
                    >
                      <div
                        className="rounded-2xl overflow-hidden"
                        // Match the text/image post card style — same
                        // background, border, shadow and blur — so
                        // every channel post reads as one consistent
                        // surface. Was using RECV_BUBBLE_STYLE (chat
                        // bubble tint) which sat at a different
                        // background tint and broke the visual.
                        style={{
                          minWidth: 240,
                          width: '100%',
                          background: 'rgba(20,26,38,0.75)',
                          border: '1px solid rgba(255,255,255,0.08)',
                          backdropFilter: 'blur(10px)',
                          WebkitBackdropFilter: 'blur(10px)',
                          boxShadow: '0 2px 24px rgba(0,0,0,0.2), inset 0 1px 0 rgba(255,255,255,0.05)',
                          transition: 'box-shadow 0.2s',
                        }}
                      >
                        <VoicePlayer
                          voiceUrl={post.voice_url}
                          duration={post.voice_duration}
                          waveform={post.waveform_data}
                          isMine={false}
                          senderName={post.author_name}
                          messageId={`post-${post.id}`}
                          chatId={`channel-${channelId}`}
                          contextPath={`/chats/channel/${channelId}`}
                          chatTitle={channel?.name || ''}
                        />
                        {/* Post time, right-aligned beneath the download
                            icon column of VoicePlayer. Sits between the
                            player row and the comments hairline so it
                            reads as the post's metadata (when it was
                            published) without crowding either piece. */}
                        <div style={{ display: 'flex', justifyContent: 'flex-end', padding: '0 14px 6px' }}>
                          <span style={{
                            fontSize: 'var(--fs-bubble-time)',
                            color: 'var(--text-3)',
                            letterSpacing: '0.02em',
                            fontVariantNumeric: 'tabular-nums',
                          }}>
                            {formatTime(post.created_at, lang)}
                          </span>
                        </div>
                        {/* Full-width comments footer — same shape as
                            the regular post one (left-aligned label,
                            hairline above, generous tap target). The
                            user reported the previous inline
                            comment-count was hard to hit; full-width
                            kills the miss. */}
                        <motion.button
                          type="button"
                          onClick={() => navigate(`/chats/channel/${channelId}/post/${post.id}`)}
                          whileTap={{
                            scale: 0.99,
                            backgroundColor: 'rgba(91,124,246,0.14)',
                          }}
                          transition={{ type: 'spring', stiffness: 460, damping: 26 }}
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'flex-start',
                            gap: 6,
                            width: '100%',
                            padding: '12px 16px',
                            fontSize: 'var(--fs-list-preview)',
                            fontWeight: 500,
                            color: 'var(--text-2)',
                            background: 'transparent',
                            border: 'none',
                            borderTop: '1px solid rgba(255,255,255,0.08)',
                            cursor: 'pointer',
                            transition: 'background 0.15s, color 0.15s',
                            WebkitTapHighlightColor: 'transparent',
                          }}
                          onMouseEnter={e => {
                            e.currentTarget.style.background = 'rgba(91,124,246,0.06)'
                            e.currentTarget.style.color = 'var(--accent-hi)'
                          }}
                          onMouseLeave={e => {
                            e.currentTarget.style.background = 'transparent'
                            e.currentTarget.style.color = 'var(--text-2)'
                          }}
                        >
                          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                            <path d="M21 15a2 2 0 01-2 2H7l-4 4V5a2 2 0 012-2h14a2 2 0 012 2z"/>
                          </svg>
                          {(post.comment_count || 0) > 0
                            ? t('comments.count', { count: post.comment_count || 0 })
                            : t('comments.noComments')}
                        </motion.button>
                      </div>
                      <ReactionBar reactions={post.reactions || []} onReact={(type) => handlePostReact(post.id, type)} align="left" />
                      {hoveredPost === post.id && (
                        <button type="button" className="post-hover-actions"
                          onClick={e => { e.stopPropagation(); openPostMenu(post, e.clientX, e.clientY, e.currentTarget.closest('[data-post-bubble]')) }}
                          style={{ position: 'absolute', top: 4, right: 4, width: 24, height: 24, borderRadius: 7, background: 'rgba(10,13,22,0.7)', backdropFilter: 'blur(8px)', border: 'none', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#fff' }}
                        >
                          <svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor"><circle cx="5" cy="12" r="2"/><circle cx="12" cy="12" r="2"/><circle cx="19" cy="12" r="2"/></svg>
                        </button>
                      )}
                    </PostTouchWrapper>
                  ) : post.video_note_url ? (
                    <PostTouchWrapper
                      onMenu={(x, y, el) => openPostMenu(post, x, y, el)}
                      isHidden={ctxMenuPost?.post?.id === post.id}
                      className="relative flex flex-col items-start gap-1"
                    >
                      <VideoNotePlayer
                        videoUrl={post.video_note_url}
                        serverPosterUrl={post.video_note_poster_url}
                        isMine={false}
                        senderName={post.author_name}
                        messageId={`post-${post.id}`}
                        chatId={`channel-${channelId}`}
                        contextPath={`/chats/channel/${channelId}`}
                        chatTitle={channel?.name || ''}
                      />
                      <div className="flex items-center gap-3 px-1">
                        <p style={{ fontSize: 'var(--fs-bubble-time)', color: 'var(--text-3)', letterSpacing: '0.02em', fontVariantNumeric: 'tabular-nums' }}>{formatTime(post.created_at, lang)}</p>
                        <button
                          onClick={() => setVideoCommentPost(post)}
                          style={{ display: 'flex', alignItems: 'center', gap: 3, fontSize: 11, color: 'var(--text-3)', background: 'none', border: 'none', cursor: 'pointer', padding: 0, transition: 'color 0.15s' }}
                          onMouseEnter={e => e.currentTarget.style.color = 'var(--accent)'}
                          onMouseLeave={e => e.currentTarget.style.color = 'var(--text-3)'}
                        >
                          <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                            <path d="M21 15a2 2 0 01-2 2H7l-4 4V5a2 2 0 012-2h14a2 2 0 012 2z"/>
                          </svg>
                          {post.comment_count || 0}
                        </button>
                      </div>
                      <ReactionBar reactions={post.reactions || []} onReact={(type) => handlePostReact(post.id, type)} align="left" />
                      {hoveredPost === post.id && (
                        <button type="button" className="post-hover-actions"
                          onClick={e => { e.stopPropagation(); openPostMenu(post, e.clientX, e.clientY, e.currentTarget.closest('[data-post-bubble]')) }}
                          style={{ position: 'absolute', top: 4, right: 4, width: 24, height: 24, borderRadius: 7, background: 'rgba(10,13,22,0.7)', backdropFilter: 'blur(8px)', border: 'none', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#fff' }}
                        >
                          <svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor"><circle cx="5" cy="12" r="2"/><circle cx="12" cy="12" r="2"/><circle cx="19" cy="12" r="2"/></svg>
                        </button>
                      )}
                    </PostTouchWrapper>
                  ) : (
                  <motion.div
                    className="relative"
                    style={{ maxWidth: '75%' }}
                    whileHover={{ y: -1 }}
                    transition={{ duration: 0.2 }}
                  >
                    <PostTouchWrapper
                      onMenu={(x, y, el) => openPostMenu(post, x, y, el)}
                      isHidden={ctxMenuPost?.post?.id === post.id}
                      className="rounded-2xl overflow-hidden"
                      style={{
                        background: 'rgba(20,26,38,0.75)',
                        border: '1px solid rgba(255,255,255,0.08)',
                        backdropFilter: 'blur(10px)',
                        WebkitBackdropFilter: 'blur(10px)',
                        boxShadow: '0 2px 24px rgba(0,0,0,0.2), inset 0 1px 0 rgba(255,255,255,0.05)',
                        transition: 'box-shadow 0.2s',
                      }}
                      onMouseEnter={e => { e.currentTarget.style.boxShadow = '0 4px 32px rgba(0,0,0,0.3), 0 0 0 1px rgba(255,255,255,0.1), inset 0 1px 0 rgba(255,255,255,0.07)' }}
                      onMouseLeave={e => { e.currentTarget.style.boxShadow = '0 2px 24px rgba(0,0,0,0.2), inset 0 1px 0 rgba(255,255,255,0.05)' }}
                    >
                      {post.poll && (
                        <ChannelPollView
                          poll={post.poll}
                          onVote={(pollId, optId) => handleVotePoll(post.id, pollId, optId)}
                        />
                      )}
                      {post.image_url && (
                        <img
                          src={`${BASE_URL}${post.image_url}`}
                          alt=""
                          className="w-full block cursor-pointer"
                          style={{ maxHeight: 320, objectFit: 'cover' }}
                          onClick={() => setLightboxUrl(`${BASE_URL}${post.image_url}`)}
                          onLoad={() => { if (isAtBottomRef.current) snapToBottomInstant() }}
                        />
                      )}
                      {(post.content || post.image_url) && (
                        <div className="px-4 py-3">
                          {post.content && (
                            <div
                              style={{
                                color: 'var(--text-1)',
                                whiteSpace: 'pre-wrap',
                                wordBreak: 'break-word',
                                fontSize: 'var(--fs-msg)',
                                lineHeight: 'var(--lh-msg)',
                              }}
                            >
                              <RichText content={post.content} />
                            </div>
                          )}
                          <p className="text-right mt-1 flex items-center justify-end gap-1.5" style={{ fontSize: 'var(--fs-bubble-time)', color: 'var(--text-3)', letterSpacing: '0.02em', fontVariantNumeric: 'tabular-nums' }}>
                            {post.is_edited && <span style={{ fontStyle: 'italic' }}>({t('channel.edited')})</span>}
                            {formatTime(post.created_at, lang)}
                          </p>
                          <ReactionBar
                            reactions={post.reactions || []}
                            onReact={(type) => handlePostReact(post.id, type)}
                            align="left"
                          />
                        </div>
                      )}
                      {/* Comments — full-width footer affordance, edge-
                          to-edge inside the card with a hairline above
                          for separation from the post body. The wide
                          tap zone fixes the user's "hard to press"
                          complaint on mobile (was a tight 11-px-tall
                          inline link). */}
                      {(post.content || post.image_url) && (
                        <motion.button
                          type="button"
                          onClick={() => navigate(`/chats/channel/${channelId}/post/${post.id}`)}
                          // Press feedback: 1 % scale-down + a brief
                          // accent-tinted background flash. Subtle on
                          // purpose — the button sits at the bottom of
                          // a card, an aggressive squish would feel
                          // bouncy. Spring matches the rest of the
                          // app's tap interactions (stiffness 460,
                          // damping 26) so it stops cleanly without
                          // overshoot.
                          whileTap={{
                            scale: 0.99,
                            backgroundColor: 'rgba(91,124,246,0.14)',
                          }}
                          transition={{ type: 'spring', stiffness: 460, damping: 26 }}
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'flex-start',
                            gap: 6,
                            width: '100%',
                            padding: '12px 16px',
                            fontSize: 'var(--fs-list-preview)',
                            fontWeight: 500,
                            color: 'var(--text-2)',
                            background: 'transparent',
                            borderTop: '1px solid rgba(255,255,255,0.08)',
                            border: 'none',
                            borderTopWidth: 1,
                            borderTopStyle: 'solid',
                            borderTopColor: 'rgba(255,255,255,0.08)',
                            cursor: 'pointer',
                            transition: 'background 0.15s, color 0.15s',
                            WebkitTapHighlightColor: 'transparent',
                          }}
                          onMouseEnter={e => {
                            e.currentTarget.style.background = 'rgba(91,124,246,0.06)'
                            e.currentTarget.style.color = 'var(--accent-hi)'
                          }}
                          onMouseLeave={e => {
                            e.currentTarget.style.background = 'transparent'
                            e.currentTarget.style.color = 'var(--text-2)'
                          }}
                        >
                          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                            <path d="M21 15a2 2 0 01-2 2H7l-4 4V5a2 2 0 012-2h14a2 2 0 012 2z"/>
                          </svg>
                          {(post.comment_count || 0) > 0
                            ? t('comments.count', { count: post.comment_count || 0 })
                            : t('comments.noComments')}
                        </motion.button>
                      )}
                    </PostTouchWrapper>
                    {hoveredPost === post.id && (
                      <button type="button" className="post-hover-actions"
                        onClick={e => { e.stopPropagation(); openPostMenu(post, e.clientX, e.clientY, e.currentTarget.closest('[data-post-bubble]')) }}
                        style={{ position: 'absolute', top: 6, right: 6, width: 26, height: 26, borderRadius: 8, background: 'rgba(10,13,22,0.7)', backdropFilter: 'blur(8px)', border: '1px solid rgba(255,255,255,0.1)', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#fff' }}
                      >
                        <svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor"><circle cx="5" cy="12" r="2"/><circle cx="12" cy="12" r="2"/><circle cx="19" cy="12" r="2"/></svg>
                      </button>
                    )}
                  </motion.div>
                  )}
                </div>
              </motion.div>
            )
          })
        )}
        <div ref={postsEndRef} />
      </div>

      {/* Floating jump-to-latest button. Mirrors the chat scroll-to-
          bottom affordance: appears once the user is 300+ px above
          the latest post, hidden when they're back near the bottom.
          Tap → instant snap to the newest post + clears the saved
          scroll position so the next remount won't try to restore
          the now-stale offset. Same glass plate style + spring
          enter/exit as Chats.jsx so the two surfaces feel like one
          system. */}
      <AnimatePresence>
        {showScrollBtn && (
          <motion.button
            key="scroll-btn"
            type="button"
            onClick={() => {
              snapToBottomInstant()
              setShowScrollBtn(false)
              if (channelId != null) {
                channelScrollPositions.delete(String(channelId))
              }
            }}
            initial={{ opacity: 0, y: 12, scale: 0.88 }}
            animate={{ opacity: 1, y: 0,  scale: 1 }}
            exit={{    opacity: 0, y: 12, scale: 0.88 }}
            transition={{ type: 'spring', stiffness: 400, damping: 28 }}
            whileTap={{ scale: 0.9 }}
            className="absolute bottom-4 right-4 z-20 flex items-center justify-center rounded-full"
            style={{
              width: 44, height: 44,
              background: 'rgba(20,26,38,0.72)',
              backdropFilter: 'blur(14px) saturate(1.3)',
              WebkitBackdropFilter: 'blur(14px) saturate(1.3)',
              border: '1px solid rgba(255,255,255,0.08)',
              boxShadow: '0 8px 24px rgba(0,0,0,0.38), inset 0 1px 0 rgba(255,255,255,0.06)',
              cursor: 'pointer',
            }}
            aria-label="Scroll to bottom"
          >
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="rgba(238,240,255,0.92)" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
              <polyline points="6 9 12 15 18 9" />
            </svg>
          </motion.button>
        )}
      </AnimatePresence>
      </div>

      {/* ── Input bar — UnifiedComposer (text + image + voice + video circle) ─
          Owner / moderator → full composer with HoldToRecord (lock + waveform).
          Non-subscriber       → Subscribe button via renderDisabled.
          Subscriber-only      → null (channel posts are owner/moderator-gated).
      */}
      {canPost ? (
        <UnifiedComposer
          ref={composerRef}
          mode="channel"
          disabled={isMuted}
          disabledPlaceholder={t('channel.writeMuted')}
          imagePreview={imagePreview}
          onImageSelect={(file) => {
            setImageFile(file)
            if (imagePreview) URL.revokeObjectURL(imagePreview)
            setImagePreview(URL.createObjectURL(file))
          }}
          onImageClear={clearImage}
          onSendText={handlePost}
          onSendVoice={handleVoicePost}
          onSendVideoNote={handleVideoNoteSend}
          onValueChange={(v) => {
            if (v && v.trim()) setDraft(postDraftKey, v)
            else               clearDraft(postDraftKey)
          }}
          formStyle={{
            borderTop: '1px solid var(--border)',
            background: 'var(--surface-2)',
            opacity: isMuted ? 0.6 : 1,
            transition: 'opacity 0.2s',
            paddingBottom: 12,
          }}
        />
      ) : !channel.is_subscribed ? (
        <div
          className="shrink-0 px-4 py-3 flex items-center justify-center"
          style={{ borderTop: '1px solid var(--border)', background: 'var(--surface-2)', paddingBottom: 12 }}
        >
          <motion.button
            onClick={handleSubscribe}
            className="flex-1 max-w-sm py-2.5 rounded-xl text-sm font-semibold text-white"
            style={{ background: 'var(--accent)', boxShadow: '0 4px 20px rgba(91,124,246,0.4)', fontFamily: 'var(--font-display)', letterSpacing: '-0.01em' }}
            whileHover={{ scale: 1.01, boxShadow: '0 6px 28px rgba(91,124,246,0.55)' }}
            whileTap={{ scale: 0.98 }}
          >
            {t('channel.subscribeToChannel')}
          </motion.button>
        </div>
      ) : null}

      {/* ── Post context menu ──────────────────────────────────────────────── */}
      <AnimatePresence>
        {ctxMenuPost && (
          <PostContextMenu
            x={ctxMenuPost.x}
            y={ctxMenuPost.y}
            rect={ctxMenuPost.rect}
            bubbleEl={ctxMenuPost.bubbleEl}
            post={ctxMenuPost.post}
            isOwner={isOwner}
            isPinned={!!pinnedPosts.find(p => String(p.post_id) === String(ctxMenuPost.post.id))}
            onForward={() => { setForwardPost(ctxMenuPost.post); setCtxMenuPost(null) }}
            onReport={!isOwner ? () => { setReportPost(ctxMenuPost.post); setCtxMenuPost(null) } : null}
            onPin={() => { handlePinPost(ctxMenuPost.post.id); setCtxMenuPost(null) }}
            onUnpin={() => { handleUnpinPost(ctxMenuPost.post.id); setCtxMenuPost(null) }}
            onEdit={ctxMenuPost.post.content && !ctxMenuPost.post.poll_id && !ctxMenuPost.post.video_note_url && !ctxMenuPost.post.voice_url
              ? () => { setEditingPost(ctxMenuPost.post); setEditInput(ctxMenuPost.post.content); setCtxMenuPost(null) }
              : null}
            onDelete={() => { handleDeletePost(ctxMenuPost.post.id); setCtxMenuPost(null) }}
            onClose={closePostMenu}
          />
        )}
      </AnimatePresence>

      {/* ── Lightbox ──────────────────────────────────────────────────────── */}
      {lightboxUrl && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          className="fixed inset-0 z-50 flex items-center justify-center"
          style={{ background: 'rgba(0,0,0,0.9)', backdropFilter: 'blur(12px)', WebkitBackdropFilter: 'blur(12px)' }}
          onClick={() => setLightboxUrl(null)}
        >
          <motion.img
            initial={{ scale: 0.92 }}
            animate={{ scale: 1 }}
            src={lightboxUrl}
            alt=""
            className="rounded-2xl"
            style={{ maxWidth: '90vw', maxHeight: '90vh', objectFit: 'contain', boxShadow: '0 32px 80px rgba(0,0,0,0.8)' }}
            onClick={e => e.stopPropagation()}
          />
          <button
            onClick={() => setLightboxUrl(null)}
            className="absolute top-4 right-4 w-9 h-9 rounded-full flex items-center justify-center text-white transition-all"
            style={{ background: 'rgba(255,255,255,0.1)', border: '1px solid rgba(255,255,255,0.15)', backdropFilter: 'blur(8px)', fontSize: 18 }}
            onMouseEnter={e => e.currentTarget.style.background = 'rgba(255,255,255,0.18)'}
            onMouseLeave={e => e.currentTarget.style.background = 'rgba(255,255,255,0.1)'}
          >
            ×
          </button>
        </motion.div>
      )}

      {/* ── Modals ────────────────────────────────────────────────────────── */}
      {forwardPost && (
        <ForwardModal
          postId={forwardPost.id}
          sourceChannelId={channelId}
          chats={chats}
          onClose={() => setForwardPost(null)}
        />
      )}

      {reportPost && (
        <ReportModal
          targetType="post"
          targetId={reportPost.id}
          onClose={() => setReportPost(null)}
        />
      )}

      {showPollModal && (
        <CreatePollModal
          onClose={() => setShowPollModal(false)}
          onSubmit={handleCreatePoll}
        />
      )}

      {showSettings && channel && (
        <ChannelSettingsModal
          channel={channel}
          onClose={() => setShowSettings(false)}
          onUpdated={(updated) => setChannel(prev => ({ ...prev, ...updated }))}
          onDeleted={() => { setShowSettings(false); navigate('/chats', { replace: true }) }}
        />
      )}

      {showInfoModal && channel && (
        <ChannelInfoModal
          channel={channel}
          isOwner={isOwner}
          onClose={() => setShowInfoModal(false)}
          onLeft={() => { setShowInfoModal(false); navigate('/chats', { replace: true }) }}
          onMuteChange={(muted_until) =>
            setChannel(prev => prev ? { ...prev, my_muted_until: muted_until } : prev)
          }
        />
      )}

      {/* ── Video post comments modal ──────────────────────────────────── */}
      {videoCommentPost && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4"
          style={{ background: 'rgba(0,0,0,0.75)', backdropFilter: 'blur(8px)', WebkitBackdropFilter: 'blur(8px)' }}
          onClick={() => setVideoCommentPost(null)}
        >
          <motion.div
            initial={{ y: 40, opacity: 0 }}
            animate={{ y: 0, opacity: 1 }}
            transition={{ type: 'spring', stiffness: 380, damping: 30 }}
            className="w-full sm:max-w-md rounded-t-2xl sm:rounded-2xl flex flex-col overflow-hidden"
            style={{ background: 'rgba(10,13,22,0.98)', border: '1px solid rgba(255,255,255,0.09)', maxHeight: '90vh', backdropFilter: 'blur(20px)', WebkitBackdropFilter: 'blur(20px)', boxShadow: '0 32px 80px rgba(0,0,0,0.8)' }}
            onClick={e => e.stopPropagation()}
          >
            <div className="flex items-center justify-between px-4 py-3 shrink-0" style={{ borderBottom: '1px solid rgba(255,255,255,0.07)' }}>
              <span style={{ fontSize: 'var(--fs-header-name)', fontWeight: 700, color: 'var(--text-1)', fontFamily: 'var(--font-display)', letterSpacing: '-0.01em' }}>{t('comments.videoTitle')}</span>
              <button onClick={() => setVideoCommentPost(null)} style={{ color: 'var(--text-3)', background: 'none', border: 'none', cursor: 'pointer', fontSize: 18, transition: 'color 0.15s' }}
                onMouseEnter={e => e.currentTarget.style.color = 'var(--text-1)'}
                onMouseLeave={e => e.currentTarget.style.color = 'var(--text-3)'}
              >×</button>
            </div>
            <div className="flex justify-center py-3 shrink-0" style={{ background: 'rgba(0,0,0,0.3)' }}>
              <VideoNotePlayer
                videoUrl={videoCommentPost.video_note_url}
                serverPosterUrl={videoCommentPost.video_note_poster_url}
                isMine={false}
                senderName={videoCommentPost.author_name}
                messageId={`post-${videoCommentPost.id}`}
                chatId={`channel-${channelId}`}
                contextPath={`/chats/channel/${channelId}`}
                chatTitle={channel?.name || ''}
              />
            </div>
            <div className="flex-1 overflow-y-auto px-4 py-3" style={{ minHeight: 0 }}>
              {commentsState[String(videoCommentPost.id)]?.loading ? (
                <p style={{ fontSize: 12, color: 'var(--text-3)' }}>{t('comments.loading')}</p>
              ) : (commentsState[String(videoCommentPost.id)]?.items || []).length === 0 ? (
                <p style={{ fontSize: 12, color: 'var(--text-3)' }}>{t('comments.noCommentsYet')}</p>
              ) : (
                (commentsState[String(videoCommentPost.id)]?.items || []).map(c => (
                  <div key={c.id} className="flex items-start gap-2 mb-3">
                    <div className={`w-6 h-6 rounded-md flex items-center justify-center text-white font-semibold shrink-0 overflow-hidden ${avatarClass(c.full_name)}`} style={{ fontSize: 9, boxShadow: '0 0 0 1.5px rgba(255,255,255,0.08)' }}>
                      {resolveAvatarUrl(c.avatar_url)
                        ? <img src={resolveAvatarUrl(c.avatar_url)} alt="" loading="lazy" decoding="async" className="w-full h-full object-cover" />
                        : getInitials(c.full_name)
                      }
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="flex items-baseline gap-1.5 flex-wrap">
                        <span style={{ fontSize: 'var(--fs-service)', fontWeight: 600, color: 'var(--accent)' }}>{c.full_name}</span>
                        <span style={{ fontSize: 'var(--fs-bubble-time)', color: 'var(--text-3)', fontVariantNumeric: 'tabular-nums' }}>{formatTime(c.created_at, lang)}</span>
                        {String(c.user_id) === String(user?.id) && (
                          <button onClick={() => handleDeleteComment(videoCommentPost.id, c.id)} style={{ fontSize: 'var(--fs-list-preview)', color: 'var(--text-3)', background: 'none', border: 'none', cursor: 'pointer', marginLeft: 'auto', transition: 'color 0.15s' }}
                            onMouseEnter={e => e.currentTarget.style.color = 'var(--danger)'}
                            onMouseLeave={e => e.currentTarget.style.color = 'var(--text-3)'}
                          >×</button>
                        )}
                      </div>
                      <p style={{ fontSize: 'var(--fs-msg)', color: 'var(--text-1)', lineHeight: 'var(--lh-msg)', wordBreak: 'break-word', marginTop: 2 }}>{c.content}</p>
                    </div>
                  </div>
                ))
              )}
            </div>
            <div className="flex items-center gap-2 px-4 py-3 shrink-0" style={{ borderTop: '1px solid rgba(255,255,255,0.07)' }}>
              <input
                type="text"
                value={commentInputs[String(videoCommentPost.id)] || ''}
                onChange={e => setCommentInputs(prev => ({ ...prev, [String(videoCommentPost.id)]: e.target.value }))}
                placeholder={t('comments.addPlaceholder')}
                style={{ flex: 1, fontSize: 13, background: 'rgba(255,255,255,0.05)', border: '1px solid rgba(255,255,255,0.1)', borderRadius: 20, padding: '9px 14px', color: 'var(--text-1)', outline: 'none', fontFamily: 'var(--font-ui)', transition: 'border-color 0.15s, box-shadow 0.15s' }}
                onKeyDown={e => e.key === 'Enter' && !e.shiftKey && handleSubmitComment(videoCommentPost.id)}
                onFocus={e => { e.target.style.borderColor = 'rgba(91,124,246,0.5)'; e.target.style.boxShadow = '0 0 0 3px rgba(91,124,246,0.1)' }}
                onBlur={e  => { e.target.style.borderColor = 'rgba(255,255,255,0.1)'; e.target.style.boxShadow = 'none' }}
              />
              <motion.button
                onClick={() => handleSubmitComment(videoCommentPost.id)}
                disabled={!(commentInputs[String(videoCommentPost.id)] || '').trim()}
                style={{ width: 36, height: 36, borderRadius: 12, background: 'var(--accent)', border: 'none', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0, boxShadow: '0 2px 14px rgba(91,124,246,0.4)', opacity: (commentInputs[String(videoCommentPost.id)] || '').trim() ? 1 : 0.35 }}
                whileHover={{ scale: 1.05 }}
                whileTap={{ scale: 0.95 }}
              >
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M12 19l9 2-9-18-9 18 9-2zm0 0v-8" />
                </svg>
              </motion.button>
            </div>
          </motion.div>
        </motion.div>
      )}

      {/* ── Edit post modal ────────────────────────────────────────────────── */}
      {editingPost && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
          style={{ background: 'rgba(0,0,0,0.65)', backdropFilter: 'blur(8px)', WebkitBackdropFilter: 'blur(8px)' }}
          onClick={() => { setEditingPost(null); setEditInput('') }}
        >
          <motion.div
            initial={{ scale: 0.92, y: 12 }}
            animate={{ scale: 1, y: 0 }}
            transition={{ type: 'spring', stiffness: 380, damping: 28 }}
            className="rounded-2xl p-5 w-full max-w-md flex flex-col gap-3"
            style={{ background: 'rgba(10,13,22,0.98)', border: '1px solid rgba(255,255,255,0.09)', boxShadow: '0 32px 80px rgba(0,0,0,0.8), inset 0 1px 0 rgba(255,255,255,0.07)', backdropFilter: 'blur(20px)', WebkitBackdropFilter: 'blur(20px)' }}
            onClick={e => e.stopPropagation()}
          >
            <p className="font-semibold text-sm" style={{ color: 'var(--text-1)', fontFamily: 'var(--font-display)', letterSpacing: '-0.02em' }}>{t('channel.editPost')}</p>
            <textarea
              autoFocus
              value={editInput}
              onChange={e => setEditInput(e.target.value)}
              rows={4}
              className="w-full rounded-xl text-sm outline-none resize-none"
              style={{ background: 'rgba(255,255,255,0.05)', border: '1px solid rgba(255,255,255,0.1)', color: 'var(--text-1)', padding: '10px 14px', fontFamily: 'var(--font-ui)', lineHeight: 1.6, transition: 'border-color 0.15s, box-shadow 0.15s' }}
              onFocus={e => { e.target.style.borderColor = 'rgba(91,124,246,0.5)'; e.target.style.boxShadow = '0 0 0 3px rgba(91,124,246,0.1)' }}
              onBlur={e  => { e.target.style.borderColor = 'rgba(255,255,255,0.1)'; e.target.style.boxShadow = 'none' }}
              onKeyDown={e => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) handleEditPostSubmit() }}
            />
            <div className="flex gap-2 justify-end">
              <button
                onClick={() => { setEditingPost(null); setEditInput('') }}
                className="px-4 py-2 rounded-xl text-sm transition-all"
                style={{ color: 'var(--text-2)', background: 'rgba(255,255,255,0.06)', border: '1px solid rgba(255,255,255,0.09)' }}
                onMouseEnter={e => e.currentTarget.style.background = 'rgba(255,255,255,0.1)'}
                onMouseLeave={e => e.currentTarget.style.background = 'rgba(255,255,255,0.06)'}
              >
                {t('message.deleteAllConfirmCancel')}
              </button>
              <motion.button
                onClick={handleEditPostSubmit}
                disabled={!editInput.trim()}
                className="px-4 py-2 rounded-xl text-sm font-semibold text-white disabled:opacity-40"
                style={{ background: 'var(--accent)', boxShadow: '0 2px 14px rgba(91,124,246,0.4)' }}
                whileHover={{ scale: 1.02 }}
                whileTap={{ scale: 0.98 }}
              >
                {t('message.edit')}
              </motion.button>
            </div>
          </motion.div>
        </motion.div>
      )}
    </main>
  )
}

function ChannelPollView({ poll, onVote }) {
  const [votersFor, setVotersFor] = useState(null)
  if (!poll) return null
  const total = poll.options.reduce((s, o) => s + (o.vote_count || 0), 0)
  return (
    <div className="px-4 py-3" style={{ minWidth: 220 }}>
      <div style={{ fontSize: 13, fontWeight: 700, color: 'var(--text-1)', marginBottom: 10, lineHeight: 1.35, letterSpacing: '-0.02em', fontFamily: 'var(--font-display)' }}>
        {poll.question}
      </div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 7 }}>
        {(poll.options || []).map(opt => {
          const pct = total > 0 ? Math.round((opt.vote_count / total) * 100) : 0
          return (
            <div key={opt.id}>
              <button
                type="button"
                onClick={() => onVote?.(poll.id, opt.id)}
                className="w-full text-left rounded-lg overflow-hidden transition-opacity active:opacity-70"
                style={{ position: 'relative', background: 'rgba(255,255,255,0.06)', border: opt.voted ? '1.5px solid var(--accent)' : '1.5px solid rgba(255,255,255,0.08)', boxShadow: opt.voted ? '0 0 10px rgba(91,124,246,0.18)' : 'none', transition: 'border-color 0.2s, box-shadow 0.2s' }}
              >
                <div style={{ position: 'absolute', inset: 0, width: `${pct}%`, background: opt.voted ? 'var(--accent-lo)' : 'rgba(255,255,255,0.04)', transition: 'width 0.6s cubic-bezier(0.34,1.56,0.64,1)', borderRadius: 7 }} />
                <div className="relative flex items-center justify-between px-3 py-2" style={{ gap: 8 }}>
                  <span style={{ fontSize: 12.5, color: 'var(--text-1)' }}>{opt.text}</span>
                  <div className="flex items-center gap-1.5 shrink-0">
                    {opt.voted && (
                      <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="var(--accent)" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round"><polyline points="20 6 9 17 4 12" /></svg>
                    )}
                    <span style={{ fontSize: 11, color: opt.voted ? 'var(--accent)' : 'var(--text-3)', fontWeight: opt.voted ? 600 : 400, fontVariantNumeric: 'tabular-nums' }}>{pct}%</span>
                  </div>
                </div>
              </button>
              {!poll.is_anonymous && opt.voters?.length > 0 && (
                <button type="button" onClick={() => setVotersFor(votersFor === opt.id ? null : opt.id)}
                  style={{ fontSize: 10.5, color: 'var(--text-3)', background: 'none', border: 'none', cursor: 'pointer', padding: '2px 4px', transition: 'color 0.15s' }}
                  onMouseEnter={e => e.currentTarget.style.color = 'var(--text-2)'}
                  onMouseLeave={e => e.currentTarget.style.color = 'var(--text-3)'}
                >
                  {opt.vote_count} vote{opt.vote_count !== 1 ? 's' : ''} ▾
                </button>
              )}
              {votersFor === opt.id && (
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4, padding: '2px 4px 4px' }}>
                  {opt.voters.map(v => (
                    <span key={v.id} style={{ fontSize: 10.5, color: 'var(--text-2)', background: 'rgba(255,255,255,0.07)', borderRadius: 6, padding: '1px 6px' }}>{v.full_name}</span>
                  ))}
                </div>
              )}
            </div>
          )
        })}
      </div>
      <div style={{ fontSize: 10.5, color: 'var(--text-3)', marginTop: 8, letterSpacing: '0.03em' }}>
        {total} vote{total !== 1 ? 's' : ''}{poll.is_anonymous ? ' · Anonymous' : ''}{poll.multiple_choice ? ' · Multiple choice' : ''}
      </div>
    </div>
  )
}
