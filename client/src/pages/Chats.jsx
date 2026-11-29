import { useState, useEffect, useLayoutEffect, useRef, useCallback, useMemo } from 'react'
import { AnimatePresence, motion, Reorder } from 'framer-motion'
import MobileAppBar, { MobileProfileButton } from '../components/MobileAppBar'
import { CenterSpinner } from '../components/Skeleton'
import { useParams, useNavigate, Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { io } from 'socket.io-client'
import DialogListItem from '../components/DialogListItem'
import GlobalSearchPanel from '../components/GlobalSearchPanel'
import ChannelView from '../components/ChannelView'
import CreateChannelModal from '../components/CreateChannelModal'
import CreatePollModal from '../components/CreatePollModal'
import { apiCreatePoll, apiVotePoll } from '../api/polls'
import ChatMembersModal from '../components/ChatMembersModal'
import MessageBubble from '../components/MessageBubble'
import UnifiedComposer from '../components/UnifiedComposer'
import VideoMessageRecorder from '../components/VideoMessageRecorder'
import SchedulePicker from '../components/SchedulePicker'
import ScheduledMessagesModal from '../components/ScheduledMessagesModal'
import { apiListScheduled, apiScheduleMessage } from '../api/scheduledMessages'
import ForwardModal from '../components/ForwardModal'
import ReportModal from '../components/ReportModal'
import { apiGetChats, apiLeaveChat, apiDeleteChat, apiStartDm, apiGetBlockStatus, apiMuteChat } from '../api/chats'
import { apiGetMessages, apiSendMessage, apiSendVoiceMessage, apiSendVideoNote, apiDeleteMessageForMe, apiDeleteMessageForAll, apiSearchMessages, apiSearchChatMessages, apiEditMessage } from '../api/messages'
import { apiPinMessage, apiUnpinMessage, apiGetPinnedMessages, apiPinItem, apiUnpinItem, apiReorderPins } from '../api/pins'
import { apiAddReaction } from '../api/reactions'
import { optimisticReact, mergeSocketReactions } from '../components/ReactionBar'
import { apiGetMyChannels, apiSearchChannels } from '../api/channels'
import { apiGetFolders } from '../api/folders'
import FolderTabs from '../components/FolderTabs'
import ManageFoldersModal from '../components/ManageFoldersModal'
import { apiSearchUsers, apiBlockUser, apiUnblockUser } from '../api/users'
import { apiGetMediaPhotos, apiGetMediaLinks } from '../api/media'
import { useAuth } from '../context/AuthContext'
import { useSocket } from '../context/SocketContext'
import { useMediaPlayer } from '../context/MediaPlayerContext'
import api from '../api/axios'
import { useMuteStatus } from '../hooks/useMuteStatus'
import { getDraft, setDraft, clearDraft } from '../utils/drafts'
import { bumpFrequent, rankFrequent } from '../utils/frequentScores'
import { markInAppBack, consumeInAppBack } from '../utils/inAppBackNav'
import { useNotifications } from '../hooks/useNotifications'
import { usePushSubscription } from '../hooks/usePushSubscription'
import { useResizableSidebar } from '../hooks/useResizableSidebar'
import SpamWarningToast from '../components/SpamWarningToast'
// Voice / video recording is handled inline by UnifiedComposer's HoldToRecord;
// the standalone VoiceRecorder + VideoNoteRecorder full-screen alternates were
// vestigial (their show* state was only ever set to false) and have been
// removed along with the inline composer block.
import ActivityCalendar from '../components/ActivityCalendar'
import UserProfileDrawer from '../components/UserProfileDrawer'
import UserInfoModal from '../components/UserInfoModal'
import { getDateLocale } from '../i18n/index.js'
import { resolveAvatarUrl, avatarClass, getInitials } from '../utils/avatar'
import { toDateKey, formatDateSeparatorLabel } from '../utils/dateFormat'
import { sortChats } from '../utils/chatSort'
import { getSnippet } from '../utils/searchSnippet'
import HighlightMatch from '../components/HighlightMatch'

function DateSeparator({ label }) {
  return (
    <div
      className="sticky flex justify-center pointer-events-none"
      style={{ top: 8, zIndex: 10, margin: '8px 0' }}
    >
      <span style={{
        background:             'rgba(8,12,22,0.78)',
        backdropFilter:         'blur(8px)',
        WebkitBackdropFilter:   'blur(8px)',
        border:                 '1px solid rgba(255,255,255,0.09)',
        color:                  'var(--text-2)',
        fontSize:               'var(--fs-section)',
        fontWeight:             600,
        padding:                '4px 12px',
        borderRadius:           99,
        letterSpacing:          '0.02em',
        lineHeight:             1.3,
        userSelect:             'none',
      }}>
        {label}
      </span>
    </div>
  )
}

// ── User search result row ────────────────────────────────────────────────────
function UserResultItem({ user, onOpen, disabled }) {
  return (
    <button
      onClick={() => onOpen(user)}
      disabled={disabled}
      className="w-full flex items-center gap-3 px-3 py-2 rounded-xl text-left transition-all duration-150 disabled:opacity-50"
      onMouseEnter={e => { if (!disabled) e.currentTarget.style.background = 'var(--surface-2)' }}
      onMouseLeave={e => { e.currentTarget.style.background = 'transparent' }}
    >
      <div className={`w-9 h-9 rounded-full flex items-center justify-center text-white text-xs font-semibold shrink-0 overflow-hidden ${avatarClass(user.full_name)}`}>
        {resolveAvatarUrl(user.avatar_url)
          ? <img src={resolveAvatarUrl(user.avatar_url)} alt={user.full_name} loading="lazy" decoding="async" className="w-full h-full object-cover" />
          : getInitials(user.full_name)
        }
      </div>
      <div className="flex-1 min-w-0">
        <p className="text-sm font-medium truncate" style={{ color: 'var(--text-1)' }}>
          {user.full_name}
        </p>
        <p className="truncate" style={{ fontSize: 11, color: 'var(--text-3)' }}>
          {user.username ? `@${user.username}` : user.email}
        </p>
      </div>
      <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="var(--text-3)" strokeWidth="2" className="shrink-0">
        <path strokeLinecap="round" strokeLinejoin="round" d="M9 5l7 7-7 7" />
      </svg>
    </button>
  )
}

// ── Per-chat message cache ───────────────────────────────────────────────
// Module-level so it survives <Chats> unmount/remount (e.g. the user
// navigating to /settings and back). Entries are LRU-capped at
// CACHE_MAX_SIZE to bound memory on long sessions with many chats.
//
// Shape per chatId (string-keyed):
//   { messages: Message[], lastFetchedAt: number }
//
// Reads are "cache-first, network-in-background" — see the load effect
// in <Chats>. Writes happen on two paths:
//   1. Whenever `messages` state changes (keeps cache in sync with the
//      socket-driven optimistic + server-authoritative updates).
//   2. When the background fetch resolves (marks `lastFetchedAt`).
const CHAT_CACHE_MAX_SIZE = 50
const chatMessageCache = new Map()

function readChatCache(chatId) {
  if (chatId == null) return null
  const key = String(chatId)
  const entry = chatMessageCache.get(key)
  if (entry) {
    // Re-insert at Map's tail so the LRU eviction below picks the
    // least-recently-used bucket to drop.
    chatMessageCache.delete(key)
    chatMessageCache.set(key, entry)
  }
  return entry ?? null
}

function writeChatCache(chatId, patch) {
  if (chatId == null) return
  const key = String(chatId)
  const prev = chatMessageCache.get(key) || {}
  chatMessageCache.delete(key)
  chatMessageCache.set(key, { ...prev, ...patch })
  while (chatMessageCache.size > CHAT_CACHE_MAX_SIZE) {
    const oldest = chatMessageCache.keys().next().value
    chatMessageCache.delete(oldest)
  }
}

// Merge strategy for the background-fetch result. Server messages are
// authoritative, BUT optimistic `temp-<rand>` rows the user just sent
// may not yet be persisted server-side (the POST is still in flight).
// Preserving those rows here prevents the fresh list from clobbering a
// message the sender is still seeing on screen.
function mergeMessagesWithPending(prev, fresh) {
  const pending = prev.filter(m => String(m.id).startsWith('temp-'))
  if (pending.length === 0) return fresh
  const freshIds = new Set(fresh.map(m => String(m.id)))
  const live = pending.filter(p => !freshIds.has(String(p.id)))
  return live.length ? [...fresh, ...live] : fresh
}

// Keeps `value` mounted for `delayMs` after it transitions to a falsy value.
// Used to hold chat/channel content rendered inside the sliding mobile pane
// for the duration of the CSS slide-out (~300ms) so the content doesn't
// disappear *instantly* on exit while the pane is still animating — which
// reads as two separate motions ("jerky double exit") instead of one smooth
// slide.
//
// IMPORTANT: truthy values are returned synchronously via `value ?? sticky`,
// NOT via `setSticky(value)` inside the effect. The effect runs after render,
// so routing `setSticky` through it caused a one-render lag on chat ENTRY:
// the pane slid in with `stickyId = undefined` for one frame, `<main>`
// mounted on the second frame with scrollTop=0, and the user briefly
// landed at the top of the chat before scrollToBottom fired. Using
// `value ?? sticky` makes enter instantaneous; the effect only manages
// the falsy-decay timer.
function useStickyValue(value, delayMs) {
  const [sticky, setSticky] = useState(value)
  useEffect(() => {
    // Truthy values are already reflected via the `value ?? sticky`
    // return below — nothing to schedule. Clear any pending decay
    // timer by returning early (effect cleanup handles old timer).
    if (value) return
    const t = setTimeout(() => setSticky(value), delayMs)
    return () => clearTimeout(t)
  }, [value, delayMs])
  return value ?? sticky
}

export default function Chats() {
  const { id, channelId } = useParams()
  const navigate = useNavigate()
  const { user } = useAuth()

  // Resizable left panel — width persists in localStorage across reloads.
  // Active only on ≥768px (mobile sidebar is full-width via media query).
  // Imperative drag: hook writes --sidebar-w directly to sidebarRef during
  // resize so the chat-row <motion.div layout> components don't re-render
  // and queue framer-motion layout animations on every mousemove.
  const {
    sidebarRef,
    initialWidth: initialSidebarWidth,
    isResizing: isSidebarResizing,
    startResize: startSidebarResize,
  } = useResizableSidebar()

  // ── PWA back-gesture deduplication ────────────────────────────────────
  // The mobile slide layout (chat-layout-pane / -sidebar, see index.css)
  // owns its own 300ms slide-out and a 320ms sticky-content retain so the
  // chat's last frame stays visible while the pane animates off. That's
  // exactly right when the user taps the in-app back button — they get
  // one smooth slide. But on a system PWA edge-swipe (iOS Safari, Chrome
  // for Android), the OS already runs its own gesture-driven page
  // transition. Once it commits and popstate fires, our React layer
  // re-renders and plays the CSS slide on top — the user sees the chat
  // peel off twice ("дабл свайп").
  //
  // Fix: distinguish the two popstate sources via a one-shot flag set by
  // the in-app back buttons (markInAppBack). When popstate fires WITHOUT
  // the flag, we tick `systemBackTick` for two paint frames; while it's
  // truthy, the chat-layout-track gets `no-slide` (CSS `transition: none`)
  // so the pane snaps to its closed state instead of replaying the slide.
  // The mobile detail header's sticky retain is also short-circuited (see
  // stickyHasDetailView further down) so the chat title doesn't linger
  // over the snapped-in chat list. Pane content stickies are NOT bypassed
  // — see the comment on stickyId for why.
  const [systemBackTick, setSystemBackTick] = useState(false)
  useEffect(() => {
    const onPop = () => {
      if (consumeInAppBack()) return
      setSystemBackTick(true)
      // Two rAFs: ensure no-slide is applied for the paint that commits
      // the URL change, then released so the next in-app navigation
      // animates normally again.
      requestAnimationFrame(() => {
        requestAnimationFrame(() => setSystemBackTick(false))
      })
    }
    window.addEventListener('popstate', onPop)
    return () => window.removeEventListener('popstate', onPop)
  }, [])
  // Presence lives in SocketContext — it's the only thing that receives the
  // initial `online_users` snapshot. Re-subscribing here created a second
  // Set that only ever saw deltas, which is why users who were already
  // online before you connected looked offline until they reconnected —
  // and why "typing" briefly showed their presence and then fell back to
  // "offline" once `stop_typing` fired.
  const { reconnectAt, onlineUsers } = useSocket()
  const { setPlaylist } = useMediaPlayer()
  const { t, i18n } = useTranslation()

  // ── Chat state ────────────────────────────────────────────────────────
  const [chats, setChats]                   = useState([])
  const [chatsLoading, setChatsLoading]     = useState(true)
  const [search, setSearch]                 = useState('')
  // Telegram-style discovery panel — visible while the sidebar search input
  // is focused but the query is still empty. Hydrated from localStorage so
  // the recent list survives reloads. Stored as a serialized array of
  // {kind: 'chat'|'channel', id} pointers; the rendering layer joins them
  // back to the live chats[] / channels[] arrays so titles and unread
  // counts stay current. Capped at 8 entries — Telegram shows ~8 too.
  const [searchFocused, setSearchFocused]   = useState(false)
  const [recentSearchKeys, setRecentSearchKeys] = useState(() => {
    if (typeof localStorage === 'undefined') return []
    try {
      const raw = localStorage.getItem('axon.recentSearches')
      const arr = raw ? JSON.parse(raw) : []
      return Array.isArray(arr) ? arr.slice(0, 8) : []
    } catch { return [] }
  })
  // Defined here (next to the state they own) rather than next to the
  // memos that consume them — handleSearchedDialogClick / handleOpenDm
  // sit above the memos but below this point, and capturing pushRecent-
  // Search via useCallback deps blew up with a TDZ error when these
  // helpers lived further down. Keeping the recent-search trio
  // (state + push + clear) co-located also makes the persistence
  // contract obvious.
  const pushRecentSearch = useCallback((kind, id) => {
    setRecentSearchKeys(prev => {
      const filtered = prev.filter(k => !(k.kind === kind && String(k.id) === String(id)))
      const next = [{ kind, id }, ...filtered].slice(0, 8)
      try { localStorage.setItem('axon.recentSearches', JSON.stringify(next)) } catch { /* quota */ }
      return next
    })
  }, [])
  const clearRecentSearches = useCallback(() => {
    setRecentSearchKeys([])
    try { localStorage.removeItem('axon.recentSearches') } catch { /* ignore */ }
  }, [])

  // Discovery-panel media: fetched lazily from /api/media/{photos,links}
  // the first time the user opens that tab in a session, then cached
  // until they unfocus the search input. Two reasons for the laziness:
  //
  //   1. Server load — most users open search to find a chat, not to
  //      browse media. Skipping the fetch on the Chats tab keeps the
  //      common path zero-call.
  //
  //   2. Bandwidth — Photos returns 60 rows with metadata; Links can
  //      return up to 3× that after URL expansion. Don't pay for it
  //      unless the user actually wants it.
  //
  // The activeSearchTab state stays at the page level (not inside the
  // panel) so the load effect can trigger from up here without piping
  // a callback through.
  const [activeSearchTab, setActiveSearchTab] = useState('chats')
  const [serverPhotos, setServerPhotos]       = useState([])
  const [serverLinks,  setServerLinks]        = useState([])
  const [photosLoading, setPhotosLoading]     = useState(false)
  const [linksLoading,  setLinksLoading]      = useState(false)
  const photosLoadedRef = useRef(false)
  const linksLoadedRef  = useRef(false)
  // Ref on the sidebar search input so the × button can imperatively
  // blur it on click. Without this, the click handler can flip the
  // searchFocused flag but the DOM element keeps focus (state and DOM
  // are independent), and the user sees a "still active" caret in the
  // input even after the panel closes.
  const searchInputRef = useRef(null)

  // Reset cache flags when the panel closes so the next open re-fetches
  // (catches new uploads that arrived while the panel was hidden, and
  // photos/links the user deleted in chat in the meantime). Also
  // clears the rendered arrays so the next open shows the loading
  // spinner rather than yesterday's cached list. If the user just
  // toggles tabs inside an open panel, the data stays.
  useEffect(() => {
    if (!searchFocused) {
      photosLoadedRef.current = false
      linksLoadedRef.current  = false
      setServerPhotos([])
      setServerLinks([])
    }
  }, [searchFocused])

  useEffect(() => {
    if (!searchFocused) return
    if (activeSearchTab === 'photos' && !photosLoadedRef.current && !photosLoading) {
      photosLoadedRef.current = true
      setPhotosLoading(true)
      apiGetMediaPhotos({ limit: 60 })
        .then(res => { setServerPhotos(res.data?.data || []) })
        .catch(err => { console.error('photos fetch failed', err); photosLoadedRef.current = false })
        .finally(() => setPhotosLoading(false))
    }
    if (activeSearchTab === 'links' && !linksLoadedRef.current && !linksLoading) {
      linksLoadedRef.current = true
      setLinksLoading(true)
      apiGetMediaLinks({ limit: 60 })
        .then(res => { setServerLinks(res.data?.data || []) })
        .catch(err => { console.error('links fetch failed', err); linksLoadedRef.current = false })
        .finally(() => setLinksLoading(false))
    }
  }, [searchFocused, activeSearchTab, photosLoading, linksLoading])

  // Reshape server payloads into the {id, thumbUrl, ...} contract the
  // GlobalSearchPanel expects. Keeps the panel agnostic of API shape —
  // a future server change just updates the mapping here. The server
  // returns photos from two sources (chat messages + channel posts);
  // we propagate the discriminator so onSelectPhoto can route to the
  // right detail view.
  const panelPhotos = useMemo(() => serverPhotos.map(p => ({
    id:        `photo-${p.source}-${p.row_id}`,
    source:    p.source,                     // 'chat' | 'channel_post'
    chatId:    p.scope_id,                   // populated for chat photos
    channelId: p.channel_id,                 // populated for channel-post photos
    messageId: p.row_id,
    thumbUrl:  p.file_url,
    caption:   p.content || '',
    chatTitle: p.chat_is_dm ? p.sender_name : (p.chat_name || ''),
    date:      p.created_at,
  })), [serverPhotos])

  const panelLinks = useMemo(() => serverLinks.map(l => ({
    id:        `link-${l.id}`,
    // Two scopes: regular chat links route via `chat_id`, channel-chat
    // links route via `channel_id` + ?chat=1. The panel doesn't care
    // about the difference — it just hands the row back to onSelectLink.
    source:    l.source,
    chatId:    l.chat_id,
    channelId: l.channel_id,
    messageId: l.message_id,
    url:       l.url,
    context:   l.chat_name || (l.sender_name ? `${l.sender_name}` : ''),
    date:      l.created_at,
  })), [serverLinks])
  const [messages, setMessages]             = useState([])
  const [messagesLoading, setMessagesLoading] = useState(false)
  // Cursor-based pagination state for "load older messages" on scroll.
  // hasMore is the source of truth for whether the IntersectionObserver
  // should trigger another fetch; isLoadingMore debounces back-to-back
  // sentinel intersections while a request is in flight.
  const [hasMore, setHasMore]             = useState(true)
  const [isLoadingMore, setIsLoadingMore] = useState(false)
  // Symmetric "load newer" pagination state. Off by default: a fresh
  // chat-open lands at the live tail and there are no newer messages
  // to fetch. Anchor / search jumps flip it on (the anchored window
  // doesn't reach the tail) and turn it back off once the tail is
  // restitched in via successive after_id pages.
  const [hasMoreNewer, setHasMoreNewer]     = useState(false)
  const [isLoadingNewer, setIsLoadingNewer] = useState(false)
  const [activeChat, setActiveChat]         = useState(null)
  // Empty-state + recording-state are managed inside UnifiedComposer; the
  // chat surface only needs to know about the typing user list, optimistic
  // sends, and image preview the user is composing.
  const [sending, setSending]               = useState(false)
  const [typingUsers, setTypingUsers]       = useState(new Set())
  const [deleteModal, setDeleteModal]       = useState(null)
  const [deletingChat, setDeletingChat]     = useState(false)
  const [modalTargetChatId, setModalTargetChatId] = useState(null)
  const [ctxMenu, setCtxMenu]               = useState(null)
  // Long-press grace window — same pattern as the message context
  // menu in MessageBubble. The menu pops up under the user's finger
  // and the touchend that ends the long-press would otherwise fire
  // a click on whichever item it lands on (Pin / Delete). Gate
  // item handlers on this ref: false until 320 ms after the menu
  // appears, then true. A deliberate fresh tap goes through.
  const ctxMenuArmedRef = useRef(false)
  useEffect(() => {
    if (!ctxMenu) { ctxMenuArmedRef.current = false; return }
    ctxMenuArmedRef.current = false
    const id = setTimeout(() => { ctxMenuArmedRef.current = true }, 320)
    return () => clearTimeout(id)
  }, [ctxMenu])
  const [deletedToast, setDeletedToast]     = useState(false)
  const [chatImageFile, setChatImageFile]   = useState(null)
  const [chatImagePreview, setChatImagePreview] = useState(null)
  // Upload progress (0..100 or null) + attachment metadata for non-image
  // previews. attachmentMeta is only populated when the selected file
  // isn't an image — the composer uses it to render a file chip instead
  // of a thumbnail.
  const [uploadProgress, setUploadProgress] = useState(null)
  const [attachmentMeta, setAttachmentMeta] = useState(null)
  const [showMembersModal, setShowMembersModal]           = useState(false)
  const [reportMsg, setReportMsg]                         = useState(null)
  const [showMobileMenu, setShowMobileMenu]               = useState(false)
  const [showMuteMenu, setShowMuteMenu]                   = useState(false)
  const [showMutePicker, setShowMutePicker]               = useState(false)
  const [showFabMenu, setShowFabMenu]                     = useState(false)
  const [showActivityCalendar, setShowActivityCalendar]   = useState(false)
  const [showCreatePollModal, setShowCreatePollModal]     = useState(false)

  // ── User search state ─────────────────────────────────────────────────
  const [userSearchResults, setUserSearchResults]   = useState([])
  const [userSearchLoading, setUserSearchLoading]   = useState(false)
  const [startingDm, setStartingDm]                 = useState(false)

  // ── Message search state ───────────────────────────────────────────────
  const [msgSearchResults, setMsgSearchResults]       = useState([])
  const [msgSearchLoading, setMsgSearchLoading]       = useState(false)
  const [highlightMessageId, setHighlightMessageId]   = useState(null)
  const [inChatSearch,   setInChatSearch]   = useState(false)
  const [inChatQuery,    setInChatQuery]    = useState('')
  const [inChatResults,  setInChatResults]  = useState([])
  const [inChatLoading,  setInChatLoading]  = useState(false)

  // ── Channel state ─────────────────────────────────────────────────────
  // Subscribed channels now live inside the unified `dialogs` memo below
  // and render through DialogListItem alongside chats. channelSearch*
  // fields are retained because the main sidebar search fans out across
  // users + messages + discoverable channels — the last bucket reuses
  // these results to populate the "Каналы" section in the search panel.
  const [channels, setChannels]                         = useState([])
  const [channelsLoading, setChannelsLoading]           = useState(true)
  const [showCreateChannel, setShowCreateChannel]       = useState(false)
  const [showNewDialogMenu, setShowNewDialogMenu]       = useState(false)
  const [channelSearchResults, setChannelSearchResults] = useState([])
  const [channelSearchLoading, setChannelSearchLoading] = useState(false)

  // ── Scheduled messages ────────────────────────────────────────────────
  // scheduledCount drives the clock affix over the composer. We fetch
  // fresh on every chat change and patch locally on socket events so
  // the badge stays in sync without constant re-polling.
  const [scheduledCount, setScheduledCount]             = useState(0)
  const [showSchedulePicker, setShowSchedulePicker]     = useState(false)
  const [showScheduledList,  setShowScheduledList]      = useState(false)
  const [schedulePrefill,    setSchedulePrefill]        = useState('')

  // ── Folders state (Telegram-style tabs above the chat list) ───────────
  // activeFolder is either the sentinel 'all' or a folder.id (number as
  // returned by the API). 'all' bypasses folder filtering entirely so
  // first-time users see their unfiltered chat list until they opt in.
  const [folders, setFolders]                       = useState([])
  const [activeFolder, setActiveFolder]             = useState('all')
  const [showFolderModal, setShowFolderModal]       = useState(false)
  const [folderModalInitial, setFolderModalInitial] = useState(null)

  // ── Pinned messages ───────────────────────────────────────────────────
  const [pinnedMessages, setPinnedMessages] = useState([])
  const [pinnedIndex,    setPinnedIndex]    = useState(0)
  // O(1) lookup for per-message `isPinned` inside the render loop.
  const pinnedIds = useMemo(
    () => new Set(pinnedMessages.map(p => String(p.message_id))),
    [pinnedMessages]
  )

  // ── Reply / Forward / Edit state ─────────────────────────────────────
  const [replyTo, setReplyTo]         = useState(null)   // message object being replied to
  const [forwardMsg, setForwardMsg]   = useState(null)   // message object queued for forwarding
  const [editingMsg, setEditingMsg]   = useState(null)   // { id, content } being edited

  // ── Socket instance exposed as state so hooks can subscribe ─────────
  const [socketInstance, setSocketInstance] = useState(null)

  // ── Block status (DM only) ────────────────────────────────────────────
  const [blockStatus, setBlockStatus]   = useState({ iBlockedThem: false, theyBlockedMe: false, otherUserId: null })
  const [blockLoading, setBlockLoading] = useState(false)

  // ── User profile drawer ───────────────────────────────────────────────
  const [profileUserId, setProfileUserId] = useState(null)
  const [showUserInfoModal, setShowUserInfoModal] = useState(false)

  // ── Spam / mute status ────────────────────────────────────────────────
  const { isMuted, warning, clearWarning } = useMuteStatus(socketInstance)
  // Local upload-error surface — voice/video-note failures optimistically
  // remove the temp bubble, which previously looked like the message just
  // vanished. This feeds the same SpamWarningToast with a shaped object.
  const [uploadError, setUploadError] = useState(null)
  useNotifications({ socket: socketInstance, activeChatId: id, activeChannelId: channelId })
  usePushSubscription(typeof Notification !== 'undefined' && Notification.permission === 'granted')

  // Legacy ref — kept as a no-op to avoid churning the many places that
  // still spread it into JSX. column-reverse makes the explicit bottom
  // spacer redundant because scrollTop=0 already docks the newest bubble
  // against the composer edge.
  const messagesEndRef       = useRef(null)
  // IntersectionObserver sentinel at the DOM tail (= visual top in
  // column-reverse). When it scrolls into view, we fetch older messages.
  const loadMoreSentinelRef  = useRef(null)
  // Mirror sentinel placed BEFORE the message map (= DOM head = visual
  // bottom in column-reverse). Drives the load-newer pagination after
  // an anchored / search-jump view, where the live tail is not yet in
  // memory and the user would otherwise hit a wall scrolling down.
  const loadNewerSentinelRef = useRef(null)
  // Snapshot taken right before fetchMoreNewer commits its setMessages,
  // consumed by the layout-effect below to compensate for the
  // column-reverse + DOM-head insertion shift in the SAME paint frame.
  // Without sync compensation the new messages flash into view first
  // and the correction lands a frame later — looks like a jerk on
  // mobile where every frame counts.
  const pendingNewerScrollAdjustRef = useRef(null)
  const messagesContainerRef = useRef(null)
  const socketRef            = useRef(null)
  const typingTimeoutRef = useRef(null)
  const fileInputRef     = useRef(null)
  const inputRef         = useRef(null)
  const currentChatIdRef = useRef(id)
  const pendingSendsRef  = useRef(0)
  const prevMsgCountRef  = useRef(0)
  // ID of the newest (last-in-array) message we've already observed. The
  // new-message detector counts arrivals by walking back from the tail
  // until it finds this id, so prepended history pages (which land at
  // the FRONT of the array, not the tail) never inflate the unread
  // badge and never trigger an auto-follow scroll.
  const prevLastMsgIdRef = useRef(null)
  const isDmChatRef      = useRef(false)
  const isAtBottomRef    = useRef(true)
  const justNavigatedRef = useRef(false)
  // Monotonic token for pinned-banner jumps. Bumped on each click and on
  // chat change; the in-flight fetch checks the token before committing
  // its response so a superseded fetch can't clobber fresh state.
  const pinJumpTokenRef  = useRef(0)
  // Set true when jumpToMessage swaps the visible slice (REPLACE or
  // MERGE around a pin / search target). The new-message-arrivals effect
  // reads this on its next pass, rebases its prev-tail baseline against
  // the post-swap state, and skips arrival counting for that pass —
  // otherwise the "tail disappeared" looks like ~N messages are now
  // unread, and the floating ↓ button shows a phantom badge ("27 new
  // messages") even though the user just navigated to old history.
  const jumpRebaseRef = useRef(false)
  // Kept in sync with `messages` so stable callbacks can read the latest snapshot.
  const latestMessagesRef = useRef([])
  useEffect(() => { latestMessagesRef.current = messages }, [messages])

  const [showScrollBtn, setShowScrollBtn] = useState(false)
  const [unreadCount,   setUnreadCount]   = useState(0)
  // True when `messages` is an anchored window from a pin/search jump
  // rather than the conversation's tail. The server's anchor query
  // (messageController.js:132-153) returns 26 older + 24 newer around
  // the anchor — that window typically does not reach the latest
  // messages, and the client's only pagination cursor is `before_id`
  // (older), so without this flag the user has no way to scroll back
  // to the newest messages: bottom of the loaded window looks like
  // bottom-of-chat. While true, the floating ↓ button stays visible
  // and reloads the tail when clicked. Reset on chat change and on
  // a successful tail reload.
  const [isInAnchoredView, setIsInAnchoredView] = useState(false)
  // Toggles the fullscreen <VideoMessageRecorder> overlay. When true, the
  // recorder owns the camera + MediaRecorder lifecycle until it fires
  // onSend (delivers a blob) or onClose (cancel / error). HoldToRecord's
  // video mode hands off here via `onOpenFullscreenVideo`.
  const [videoRecorderOpen, setVideoRecorderOpen] = useState(false)
  // True when the recorder was opened from the mobile press-and-hold
  // gesture; passes holdMode=true into VideoMessageRecorder so its UI
  // hides pre-recording controls, treats the blue button as a non-
  // interactive cue, and listens to the imperative ref for swipe/lock/
  // release deltas streamed from HoldToRecord. False on desktop tap.
  const [videoRecorderHoldMode, setVideoRecorderHoldMode] = useState(false)
  // Imperative handle into VideoMessageRecorder, exposed via forwardRef.
  // HoldToRecord (mobile) reads .current?.{ setSwipe, lock, release } to
  // drive the recorder directly with the user's finger. Single ref reused
  // for every open — the recorder unmounts on isOpen=false and re-attaches
  // on the next mount, so stale references are not an issue.
  const recorderControlsRef = useRef(null)
  // Holds the message ID we want to jump to AFTER the chat-load fetch
  // commits its messages and the motion.divs have rendered. Set inside
  // the chat-load effect's `.then` (anchored branch) and consumed by
  // the post-render jump effect below — separating "fetch+render" from
  // "scroll" guarantees the scroll never tries to find a DOM node that
  // hasn't been committed yet, and lets us disarm the auto-follow
  // observers before they get a chance to snap scrollTop=0.
  const [pendingChatLoadJump, setPendingChatLoadJump] = useState(null)

  useEffect(() => { currentChatIdRef.current = id }, [id])

  // ── Media autoplay chain ──────────────────────────────────────────────
  // Tell MediaPlayerContext which voice / video messages are in the
  // current chat, in order. When the user taps any of them and reaches
  // the end, signalEnded() walks this list to find the next one.
  //
  // `messages` reference flips on every read-receipt / reaction / status
  // tick — none of which affect playlist composition. We derive entries
  // in a single pass and gate the result on shallow content equality so
  // downstream `setPlaylist` only fires when id/url/kind/sender/duration
  // actually change.
  const playlistEntriesRef = useRef([])
  const playlistEntries = useMemo(() => {
    const next = []
    if (messages) {
      for (const m of messages) {
        if (m.is_deleted) continue
        const sid = String(m.id)
        if (sid.startsWith('temp-')) continue
        if (!m.voice_url && !m.video_note_url) continue
        next.push({
          id:         sid,
          kind:       m.video_note_url ? 'video' : 'voice',
          url:        m.video_note_url || m.voice_url,
          senderName: String(m.sender_id) === String(user?.id)
            ? 'Вы'
            : (m.sender_name || 'Неизвестный'),
          duration:   m.voice_duration ?? null,
        })
      }
    }
    const prev = playlistEntriesRef.current
    if (prev.length === next.length) {
      let same = true
      for (let i = 0; i < prev.length; i++) {
        const a = prev[i], b = next[i]
        if (a.id !== b.id || a.url !== b.url || a.kind !== b.kind ||
            a.senderName !== b.senderName || a.duration !== b.duration) {
          same = false
          break
        }
      }
      if (same) return prev
    }
    playlistEntriesRef.current = next
    return next
  }, [messages, user?.id])

  useEffect(() => {
    if (!id) return
    setPlaylist(id, playlistEntries)
  }, [id, playlistEntries, setPlaylist])

  // ── Socket ────────────────────────────────────────────────────────────
  useEffect(() => {
    const token = localStorage.getItem('token')
    if (!token) return
    const socket = io(import.meta.env.VITE_API_URL, {
      auth: { token },
      transports: ['websocket'],
      path: '/socket.io',
    })
    socketRef.current = socket
    setSocketInstance(socket)

    // ── Auth recovery ─────────────────────────────────────────────────────
    // Mirrors the same handler in SocketContext. Both sockets use the same
    // 15-minute access token, so both need to recover independently on expiry.
    socket.on('connect_error', async (err) => {
      if (err.message !== 'Authentication error') return
      const freshToken = localStorage.getItem('token')
      if (freshToken && freshToken !== socket.auth.token) {
        socket.auth.token = freshToken
        socket.connect()
        return
      }
      try {
        const { data } = await api.post('/api/auth/refresh')
        const newToken = data.data.token
        localStorage.setItem('token', newToken)
        socket.auth.token = newToken
        socket.connect()
      } catch (refreshErr) {
        // Only kick to /login when the server explicitly invalidated
        // the session. Network errors / timeouts during refresh are
        // transient (VPN switch, cell→wifi handoff); leave socket.io
        // to its reconnection loop instead of forcing a logout that
        // the user has to redo every time their network blinks.
        const status = refreshErr.response?.status
        if (status === 401 || status === 403) {
          localStorage.removeItem('token')
          window.location.href = '/login'
        }
      }
    })

    socket.on('new_message', ({ message }) => {
      // Only append to the message list when this is the currently open chat
      if (String(message.chat_id) !== String(currentChatIdRef.current)) return
      // Dedup: own message already optimistically added via REST response
      if (String(message.sender_id) === String(user?.id) && pendingSendsRef.current > 0) return
      setMessages(prev => {
        if (prev.find(m => String(m.id) === String(message.id))) return prev
        return [...prev, message]
      })
      // Auto-mark as read while the chat is open
      if (String(message.sender_id) !== String(user?.id)) {
        socket.emit('message_read', { chatId: message.chat_id })
      }
    })
    // Presence (user_online / user_offline / online_users) is handled by
    // SocketContext now — subscribing here would create a second Set that
    // never sees the initial snapshot.
    socket.on('typing',       ({ userId }) => setTypingUsers(prev => new Set([...prev, String(userId)])))
    socket.on('stop_typing',  ({ userId }) => setTypingUsers(prev => { const n = new Set(prev); n.delete(String(userId)); return n }))
    socket.on('chat_deleted', ({ chatId }) => {
      setChats(prev => prev.filter(c => String(c.id) !== String(chatId)))
      if (String(currentChatIdRef.current) === String(chatId)) navigate('/chats', { replace: true })
    })

    // Server's content-safety pipeline blocked one of our messages
    // (auto-hidden, moderator review pending). The message itself
    // disappears via the regular `message_deleted` event; this
    // companion event explains WHY to the sender so the bubble
    // doesn't just vanish silently. Surface it through the existing
    // upload-error toast channel.
    socket.on('safety_blocked', ({ reasons }) => {
      const sources = Array.isArray(reasons) ? reasons.map(r => r.source).filter(Boolean) : []
      const reasonText = sources.length
        ? `Причина: ${sources.join(', ')}.`
        : ''
      setUploadError({
        message: `Сообщение скрыто системой безопасности на проверку. ${reasonText} Если это ошибка — обратитесь в поддержку.`.trim(),
        severity: 'warning',
      })
    })
    socket.on('privacy_changed', ({ chatId, is_private }) => {
      setChats(prev => prev.map(c => String(c.id) === String(chatId) ? { ...c, is_private } : c))
      setActiveChat(prev => prev && String(prev.id) === String(chatId) ? { ...prev, is_private } : prev)
    })
    socket.on('user_left', ({ chatId, userId: leftUserId }) => {
      setChats(prev => prev.map(c =>
        String(c.id) === String(chatId)
          ? { ...c, member_count: Math.max(0, (c.member_count || 1) - 1), members: (c.members || []).filter(m => String(m.id) !== String(leftUserId)) }
          : c
      ))
      setActiveChat(prev => prev && String(prev.id) === String(chatId)
        ? { ...prev, member_count: Math.max(0, (prev.member_count || 1) - 1), members: (prev.members || []).filter(m => String(m.id) !== String(leftUserId)) }
        : prev
      )
    })
    socket.on('message_updated', ({ messageId, content, is_edited }) => {
      setMessages(prev => prev.map(m =>
        String(m.id) === String(messageId) ? { ...m, content, is_edited } : m
      ))
    })
    socket.on('reaction_updated', ({ messageId, reactions }) => {
      if (!messageId) return
      setMessages(prev => prev.map(m => {
        if (String(m.id) !== String(messageId)) return m
        return { ...m, reactions: mergeSocketReactions(m.reactions, reactions) }
      }))
    })
    socket.on('message_deleted', ({ messageId, chatId, newLastMessage }) => {
      setMessages(prev => prev.filter(m => String(m.id) !== String(messageId)))
      if (chatId) {
        setChats(prev => prev.map(c =>
          String(c.id) === String(chatId)
            ? { ...c, last_message: newLastMessage?.content ?? (newLastMessage?.video_note_url ? '🎥 Видео' : newLastMessage?.poll_id ? '📊 Опрос' : newLastMessage?.voice_url ? '🎙 Голосовое' : null), last_message_at: newLastMessage?.created_at ?? null }
            : c
        ))
      }
      // Invalidate the discovery-panel media caches. Without this, a
      // photo deleted-for-everyone in the chat keeps showing in the
      // search Photos tab until the panel is closed and re-opened —
      // the next fetch correctly omits it (the SQL filters
      // is_deleted=FALSE), but the React state still holds the row
      // until something replaces it. Filtering in-place by ID keeps
      // the panel in sync without forcing a re-fetch round trip.
      // Only chat-source rows match this event — channel-post
      // deletions emit through a different socket channel and are
      // handled inside ChannelView.
      setServerPhotos(prev => prev.filter(p => !(p.source === 'chat' && String(p.row_id) === String(messageId))))
      setServerLinks(prev => prev.filter(l => !(l.source === 'chat' && String(l.message_id) === String(messageId))))
    })
    socket.on('member_kicked', ({ chatId: kickedChatId, userId: kickedUserId }) => {
      if (String(kickedUserId) === String(user?.id)) {
        setChats(prev => prev.filter(c => String(c.id) !== String(kickedChatId)))
        if (String(currentChatIdRef.current) === String(kickedChatId)) navigate('/chats', { replace: true })
      }
    })
    socket.on('chat_mute_updated', ({ chatId: mutedChatId, is_muted }) => {
      setChats(prev => prev.map(c =>
        String(c.id) === String(mutedChatId) ? { ...c, my_is_chat_muted: is_muted } : c
      ))
    })
    socket.on('chat_mute_until_updated', ({ chatId: mutedChatId, muted_until }) => {
      setChats(prev => prev.map(c =>
        String(c.id) === String(mutedChatId) ? { ...c, my_muted_until: muted_until } : c
      ))
    })
    // Scheduled-messages pipeline — the dispatcher promotes a row into
    // the live messages table, emits new_message (handled above), AND
    // sends this personal confirmation. We drop the clock-icon count
    // by one if the send landed in the currently-open chat; for chats
    // the user isn't currently viewing, the next open will re-fetch.
    socket.on('scheduled_message_sent', ({ chat_id }) => {
      if (String(chat_id) === String(currentChatIdRef.current)) {
        setScheduledCount(c => Math.max(0, c - 1))
      }
    })
    socket.on('scheduled_message_cancelled', () => {
      // Covers the multi-device case — another session cancelled a
      // row. Refetch is cheap and guarantees the count stays honest.
      const activeId = currentChatIdRef.current
      if (activeId) {
        apiListScheduled(activeId)
          .then(res => setScheduledCount((res.data?.data || []).length))
          .catch(() => {})
      }
    })
    socket.on('scheduled_message_failed', () => {
      const activeId = currentChatIdRef.current
      if (activeId) {
        apiListScheduled(activeId)
          .then(res => setScheduledCount((res.data?.data || []).length))
          .catch(() => {})
      }
    })
    socket.on('channel_deleted', ({ channelId: deletedId }) => {
      setChannels(prev => prev.filter(ch => String(ch.id) !== String(deletedId)))
      if (String(currentChatIdRef.current) === String(deletedId)) navigate('/chats', { replace: true })
    })
    socket.on('channel_mute_until_updated', ({ channelId: mutedChId, muted_until }) => {
      setChannels(prev => prev.map(ch =>
        String(ch.id) === String(mutedChId) ? { ...ch, my_muted_until: muted_until } : ch
      ))
    })
    socket.on('messages_marked_as_read', ({ chatId }) => {
      if (String(chatId) === String(currentChatIdRef.current)) {
        setMessages(prev => prev.map(m =>
          m.is_read ? m : { ...m, is_read: true, read_at: new Date().toISOString() }
        ))
      }
      setChats(prev => prev.map(c =>
        String(c.id) === String(chatId) ? { ...c, unread_count: 0 } : c
      ))
    })

    // Sidebar update: emitted by the server to every member's personal room
    // so non-active chats get live preview + unread count bumps.
    socket.on('sidebar_update', ({ chat_id, last_message, last_message_at, sender_id }) => {
      const isActive = String(chat_id) === String(currentChatIdRef.current)
      const isOwn    = String(sender_id) === String(user?.id)
      setChats(prev => {
        const idx = prev.findIndex(c => String(c.id) === String(chat_id))
        if (idx === -1) return prev
        const updated = {
          ...prev[idx],
          last_message,
          last_message_at,
          // Increment badge only for background chats with other-sender messages
          unread_count: (!isActive && !isOwn)
            ? (prev[idx].unread_count || 0) + 1
            : prev[idx].unread_count,
        }
        // Re-sort: keeps is_self_chat pinned at top, orders rest by activity
        return sortChats(prev.map((c, i) => i === idx ? updated : c))
      })
    })

    socket.on('poll_update', ({ poll_id, poll }) => {
      if (!poll_id || !poll) return
      setMessages(prev => prev.map(m =>
        m.poll_id === poll_id ? { ...m, poll } : m
      ))
    })
    socket.on('message_pinned', ({ chatId, messageId }) => {
      if (String(chatId) !== String(currentChatIdRef.current)) return
      apiGetPinnedMessages(chatId).then(res => { setPinnedMessages(res.data.data || []); setPinnedIndex(0) }).catch(() => {})
    })
    socket.on('message_unpinned', ({ chatId, messageId }) => {
      if (String(chatId) !== String(currentChatIdRef.current)) return
      setPinnedMessages(prev => prev.filter(p => String(p.message_id) !== String(messageId)))
      setPinnedIndex(0)
    })
    socket.on('messages_all_unpinned', ({ chatId }) => {
      if (String(chatId) !== String(currentChatIdRef.current)) return
      setPinnedMessages([])
      setPinnedIndex(0)
    })

    return () => { socket.disconnect(); socketRef.current = null; setSocketInstance(null) }
  }, [user])

  // ── Message gap recovery after socket reconnect ───────────────────────
  // When the socket drops and comes back, events emitted during the outage
  // are gone forever. On every reconnect we refetch the first page of the
  // active chat and merge in any messages we missed, identified by ID.
  const lastHandledReconnectRef = useRef(null)
  const pendingAnchorIdRef      = useRef(null)
  useEffect(() => {
    if (!reconnectAt || !id) return
    if (reconnectAt === lastHandledReconnectRef.current) return
    lastHandledReconnectRef.current = reconnectAt

    apiGetMessages(id)
      .then(res => {
        const fresh = res.data.data.messages
        setMessages(prev => {
          const seen = new Set(prev.map(m => String(m.id)))
          const missed = fresh.filter(m => !seen.has(String(m.id)))
          if (!missed.length) return prev
          // Two-pointer merge of two already-sorted lists (server
          // returns `fresh` in chronological ASC; local `prev` is
          // maintained in the same order). Pre-compute timestamps as
          // numbers once so the comparator doesn't re-allocate a Date
          // per step — the old `new Date(x) - new Date(y)` inside
          // Array.sort O((n+m) log (n+m)) allocations was blocking the
          // UI for 50-100 ms on reconnect in a 200-message chat.
          const tOf    = (m) => new Date(m.created_at).getTime()
          const prevT  = prev.map(tOf)
          const missT  = missed.map(tOf)
          const out    = new Array(prev.length + missed.length)
          let i = 0, j = 0, k = 0
          while (i < prev.length && j < missed.length) {
            if (prevT[i] <= missT[j]) { out[k++] = prev[i++] }
            else                      { out[k++] = missed[j++] }
          }
          while (i < prev.length)   out[k++] = prev[i++]
          while (j < missed.length) out[k++] = missed[j++]
          return out
        })
      })
      .catch(() => {})
  }, [reconnectAt, id])

  // ── Load pinned messages for the active chat ─────────────────────────
  useEffect(() => {
    setPinnedIndex(0)
    if (!id) { setPinnedMessages([]); return }
    apiGetPinnedMessages(id).then(res => setPinnedMessages(res.data.data || [])).catch(() => setPinnedMessages([]))
  }, [id])

  const handlePinMessage = useCallback(async (messageId) => {
    if (!id) return
    try {
      await apiPinMessage(id, messageId)
      const res = await apiGetPinnedMessages(id)
      setPinnedMessages(res.data.data || [])
    } catch {}
  }, [id])

  const handleUnpinMessage = useCallback(async (messageId) => {
    if (!id) return
    try {
      await apiUnpinMessage(id, messageId)
      setPinnedMessages(prev => prev.filter(p => String(p.message_id) !== String(messageId)))
      setPinnedIndex(0)
    } catch {}
  }, [id])

  // ── Load chats ────────────────────────────────────────────────────────
  useEffect(() => {
    apiGetChats().then(res => setChats(res.data.data)).catch(() => {}).finally(() => setChatsLoading(false))
  }, [])

  // ── Load channels ─────────────────────────────────────────────────────
  const reloadChannels = () => {
    apiGetMyChannels().then(res => setChannels(res.data.data)).catch(() => {})
  }
  useEffect(() => {
    apiGetMyChannels().then(res => setChannels(res.data.data)).catch(() => {}).finally(() => setChannelsLoading(false))
  }, [])

  // ── Load folders ──────────────────────────────────────────────────────
  // Fetched once on mount; ManageFoldersModal pushes fresh state back
  // through onChanged so we don't need a second polling loop.
  const reloadFolders = useCallback(() => {
    apiGetFolders()
      .then(res => setFolders(res.data.data || []))
      .catch(() => {})
  }, [])
  useEffect(() => { reloadFolders() }, [reloadFolders])

  // ── Load scheduled count on chat change ──────────────────────────────
  // Reset immediately to 0 when leaving a chat so the clock affix from
  // the previous conversation doesn't linger until the fetch returns.
  useEffect(() => {
    if (!id) { setScheduledCount(0); return }
    apiListScheduled(id)
      .then(res => setScheduledCount((res.data?.data || []).length))
      .catch(() => setScheduledCount(0))
  }, [id])

  // ── Channel discovery via main search (debounced 300ms) ───────────────
  // Fires on the single sidebar search input so typing "news" surfaces
  // matching users + subscribed dialogs + messages + *discoverable*
  // channels in one pane. We only display non-subscribed hits in the
  // search panel — subscribed channels already live in the main list.
  useEffect(() => {
    if (!search.trim()) { setChannelSearchResults([]); return }
    setChannelSearchLoading(true)
    const tid = setTimeout(() => {
      apiSearchChannels(search)
        .then(res => setChannelSearchResults(res.data.data || []))
        .catch(() => setChannelSearchResults([]))
        .finally(() => setChannelSearchLoading(false))
    }, 300)
    return () => clearTimeout(tid)
  }, [search])

  // ── User search (debounced 350ms) ─────────────────────────────────────
  useEffect(() => {
    if (!search.trim()) { setUserSearchResults([]); return }
    setUserSearchLoading(true)
    const tid = setTimeout(() => {
      apiSearchUsers(search)
        .then(res => setUserSearchResults(res.data.data))
        .catch(() => setUserSearchResults([]))
        .finally(() => setUserSearchLoading(false))
    }, 350)
    return () => clearTimeout(tid)
  }, [search])

  // ── Message full-text search (400 ms debounce) ────────────────────────
  useEffect(() => {
    if (search.trim().length < 2) { setMsgSearchResults([]); return }
    setMsgSearchLoading(true)
    const tid = setTimeout(() => {
      apiSearchMessages(search, id)
        .then(res => setMsgSearchResults(res.data.data))
        .catch(() => setMsgSearchResults([]))
        .finally(() => setMsgSearchLoading(false))
    }, 400)
    return () => clearTimeout(tid)
  }, [search, id])

  // ── Scroll to + flash-highlight a search/pin/jump result ────────────
  // The click handler only sets highlightMessageId (and, for jumps that
  // need new data, batches setMessages with it). All scroll math lives
  // here — keeping it one-way means we never call scrollIntoView before
  // the DOM that owns the target element exists.
  //
  // Three races we have to defeat:
  //   1. **DOM not yet committed.** React 18 batches setMessages +
  //      setHighlightMessageId from one .then() into a single render,
  //      so by the time this effect runs the new <motion.div> nodes
  //      are mounted. Guarded by messagesContainerRef.current and the
  //      element lookup below.
  //   2. **Layout not yet painted.** Double-rAF: rAF #1 schedules past
  //      the current task, rAF #2 runs after one paint. By then the
  //      browser has performed layout and Framer Motion has applied
  //      its `initial: { y: 10 }` — measurements stabilize.
  //   3. **Transform-poisoned rects.** Each bubble is a <motion.div>
  //      with initial={{ y: 10 }} animating to y:0 over 180ms.
  //      getBoundingClientRect (and scrollIntoView, which uses it
  //      internally) reflects the live transform — during the entry
  //      animation the rect is offset from the final layout position,
  //      so the smooth scroll lands at a phantom location and the
  //      bubble visibly settles elsewhere afterward. We bypass that by
  //      walking `offsetTop` up to the scroll container — offsetTop
  //      is layout-only and ignores CSS transforms, so we get the
  //      real resting position even mid-animation.
  //
  // The container is flex-col-reverse, which doesn't change offsetTop
  // semantics (offsetTop reflects layout, regardless of flex
  // direction). The standard "center in viewport" formula works.
  const lastScrolledHighlightRef = useRef(null)
  useEffect(() => {
    if (!highlightMessageId || messagesLoading) return
    const container = messagesContainerRef.current
    if (!container) return
    // Don't re-scroll on subsequent re-renders during the 2s flash
    // window (e.g. socket push lands a new message → messages changes
    // → effect re-runs). One scroll per highlight id.
    if (lastScrolledHighlightRef.current === highlightMessageId) return

    const selector = `[data-message-id="${CSS.escape(String(highlightMessageId))}"]`

    let cancelled = false
    let attempts = 0
    // Retry loop. setMessages + setHighlightMessageId are batched into one
    // commit, but the freshly-mounted <motion.div> tree may not be query-
    // able on the very first frame after commit when AnimatePresence is
    // tearing down the previous slice (the old DOM nodes hang around for
    // ~180ms while their `exit` animation plays). 12 frames covers the
    // worst-case settle period without falsely bailing on slower devices.
    const tryScroll = () => {
      if (cancelled) return
      const el = container.querySelector(selector)
      if (!el) {
        if (attempts++ < 12) requestAnimationFrame(tryScroll)
        return
      }
      // scrollIntoView handles flex-direction: column-reverse natively;
      // the previous manual `target = offsetTop - center` math was
      // inverted for reversed flex lines (browsers anchor the scroll
      // origin at the OPPOSITE edge — same gotcha noted in
      // handleScrollToDay's comment), which is why far-back pin / search
      // jumps used to land at the slice boundary instead of on the
      // target message. Native scrollIntoView is the only formula that
      // is correct across `column` and `column-reverse` consistently.
      el.scrollIntoView({ behavior: 'smooth', block: 'center' })
      el.classList.add('msg-highlight')
      lastScrolledHighlightRef.current = highlightMessageId
      // Layout-stabilisation snap. framer-motion's enter/exit animations
      // can shift offsetTop while the smooth scroll is in flight — the
      // smooth scroll started toward the element's pre-animation rect,
      // and by the time it lands the rect has moved. Without this snap
      // the user sees "first click landed near but not on the pin", and
      // a second click — by which point animations are settled — runs
      // through the fast path and finally lands precisely. 380ms covers
      // framer's 180ms exit + 200ms enter durations with margin.
      setTimeout(() => {
        if (cancelled) return
        const stillEl = container.querySelector(selector)
        if (stillEl) stillEl.scrollIntoView({ behavior: 'auto', block: 'center' })
      }, 380)
    }

    requestAnimationFrame(() => requestAnimationFrame(tryScroll))

    const tid = setTimeout(() => {
      container.querySelector(selector)?.classList.remove('msg-highlight')
      setHighlightMessageId(null)
      lastScrolledHighlightRef.current = null
    }, 2000)

    return () => {
      cancelled = true
      clearTimeout(tid)
    }
  }, [highlightMessageId, messages, messagesLoading])

  // ── In-chat search: debounce + reset on chat change ──────────────────
  useEffect(() => {
    setInChatSearch(false); setInChatQuery(''); setInChatResults([])
  }, [id])

  useEffect(() => {
    if (!inChatSearch || !id || inChatQuery.trim().length < 1) { setInChatResults([]); return }
    const t = setTimeout(async () => {
      setInChatLoading(true)
      try { const r = await apiSearchChatMessages(id, inChatQuery.trim()); setInChatResults(r.data.data || []) } catch {}
      finally { setInChatLoading(false) }
    }, 300)
    return () => clearTimeout(t)
  }, [inChatQuery, inChatSearch, id])

  // ── Load messages when chat changes ───────────────────────────────────
  useEffect(() => {
    // No chat selected — leave previous state in place so the sliding mobile
    // pane can keep rendering the last chat's content for its 300ms slide-out.
    // The next entry into any chat wipes state unconditionally (below), so
    // stale data can never leak into a newly-opened chat.
    if (!id) return
    isAtBottomRef.current = true
    justNavigatedRef.current = true
    // Invalidate any in-flight pinned-banner jump from the previous chat
    // so a late response can't land into the newly-opened conversation.
    pinJumpTokenRef.current++
    // Reset the anchored-view flag at chat-entry time. If this entry is
    // tail-loading (no pendingAnchorIdRef), it stays false — normal chat.
    // If it's a deeplink / cross-chat search jump (anchorId is set), the
    // background-sync .then below will flip it back to true once the
    // anchored slice lands, so the floating ↓ button can offer a path
    // back to the canonical tail.
    setIsInAnchoredView(false)
    // Reset newer-pagination too — a fresh chat-entry lands at the
    // tail by default, so there is nothing newer to fetch. The anchor
    // branch in the response handler below will flip it back on if
    // this entry is actually a search/deeplink jump.
    setHasMoreNewer(false)
    // A new chat invalidates any pending jump from the previous chat:
    // the post-render jump effect would otherwise try to scroll to an
    // ID that lives in a different conversation entirely.
    setPendingChatLoadJump(null)
    // Restore the draft for the newly-opened chat (or empty the field).
    // We avoid inputRef.current?.clear() here because clear() routes through
    // onValueChange('') and would wipe the draft we just tried to restore.
    setEditingMsg(null)
    inputRef.current?.setValue(getDraft(id) || '')

    // ── Cache-first render ────────────────────────────────────────────
    // If we've visited this chat before, paint the cached messages on the
    // very next frame — no spinner, no empty flash. The background fetch
    // below still runs so the user eventually sees any messages received
    // while they were elsewhere; by then the socket is usually faster
    // than the REST roundtrip anyway.
    const cached = readChatCache(id)
    if (cached?.messages?.length) {
      // `.slice()` forces a new array reference so React never bails out
      // on setMessages being "ref-equal" to current state. That bail
      // was the cause of the "re-entry lands at chat top" bug — user
      // left chat A (we keep `messages` state intact for the mobile
      // slide-out retain window), returned to A, `cached.messages`
      // pointed at the same array React was already holding, setMessages
      // short-circuited, the layout-effect's `messages` dep didn't
      // change, and the scroll-to-bottom never fired. O(n ≤ 50) copy
      // is negligible next to the UX cost of that bug.
      setMessages(cached.messages.slice())
      setMessagesLoading(false)
      setUnreadCount(0)
      setShowScrollBtn(false)
      // Snap the new-message-arrival detector's baseline to the cached
      // count. Otherwise the effect compares (cached.length) - (previous
      // chat's length) on the next tick and either auto-scrolls or fills
      // an "unread" badge for messages that have been on the server for
      // days — the user just scrolled past a chat boundary.
      prevMsgCountRef.current = cached.messages.length
      // hasMore from the cache reflects what the last background fetch
      // learned. Defaults to true if missing (older cache writers) so
      // the observer still probes once for older history on entry.
      setHasMore(cached.hasMore !== false)
    } else {
      setMessagesLoading(true)
      setMessages([])
      setUnreadCount(0)
      setShowScrollBtn(false)
      prevMsgCountRef.current = 0
      setHasMore(true)
    }
    setIsLoadingMore(false)

    const chat = chats.find(c => String(c.id) === id)
    if (chat) setActiveChat(chat)
    const isDm = !!chat?.is_dm
    isDmChatRef.current = isDm
    // Zero the badge immediately in local state — don't wait for the socket
    // round-trip.  Works for both DMs and group chats.
    setChats(prev => prev.map(c =>
      String(c.id) === String(id) ? { ...c, unread_count: 0 } : c
    ))
    const anchorId = pendingAnchorIdRef.current
    pendingAnchorIdRef.current = null

    // ── Background sync ──────────────────────────────────────────────
    // Always hits the server on entry so we heal any drift between the
    // cache and the live conversation (messages sent while the user was
    // in a different chat, socket reconnect gaps, moderation deletes).
    // Optimistic temp-* rows in local state are preserved through the
    // merge — the user never sees their just-sent message flicker out.
    //
    // When `anchorId` is present (cross-chat global-search jump), the
    // server returns ~50 messages centred on the anchor instead of the
    // chat's tail. Two side effects we have to explicitly handle:
    //
    //   1. The loaded slice does NOT reach the latest message, and the
    //      client only has a `before_id` cursor (older). Without the
    //      anchored-view flag the floating ↓ button stays hidden, so
    //      the user has no way to return to the canonical tail —
    //      that's exactly the "can't scroll down, only the slice with
    //      'привет' is visible" report from cross-chat global search.
    //
    //   2. Caching the anchored slice as the chat's saved state would
    //      make the NEXT entry to this chat (cache-first paint) start
    //      centred on the old jump target, which is wrong — re-entry
    //      should always feel like opening the tail. So we skip the
    //      cache write when anchorId is set; the ↓ button's tail
    //      reload (or the next chat-load without an anchor) will
    //      populate the cache with the canonical tail.
    let cancelled = false
    apiGetMessages(id, 1, 30, anchorId).then(res => {
      const respHasMoreOlder = res.data.data.hasMoreOlder
      const respHasMoreNewer = res.data.data.hasMoreNewer
      if (cancelled) return
      const fresh = res.data.data.messages
      const freshHasMore = res.data.data.hasMore !== false
      // Anchored entry: disarm the auto-follow ref BEFORE setMessages
      // commits. The `messages` change triggers per-child ResizeObserver
      // (line 1290), MutationObserver (line 1314), and the new-arrivals
      // effect (line 1233) — all of which call scrollToBottom(false)
      // synchronously when isAtBottomRef.current is true. Letting that
      // race the smooth scroll-to-anchor is exactly what produced the
      // "lands at chat tail, have to scroll up" symptom even though
      // setHighlightMessageId(anchorId) was being called.
      if (anchorId) isAtBottomRef.current = false
      setMessages(prev => mergeMessagesWithPending(prev, fresh))
      // Prefer the directional flags from the new server contract; fall
      // back to the legacy `hasMore` if a stale server is still in the
      // mix during a rolling deploy. For non-anchor entries we know we
      // landed at the tail, so newer-pagination is irrelevant — clamp it
      // to false regardless of what the response said.
      setHasMore(respHasMoreOlder !== undefined ? !!respHasMoreOlder : freshHasMore)
      setHasMoreNewer(anchorId ? (respHasMoreNewer !== undefined ? !!respHasMoreNewer : false) : false)
      if (anchorId) {
        setIsInAnchoredView(true)
        // Defer the actual scroll to the post-render jump effect below.
        // It watches for `pendingChatLoadJump` to appear in `messages`,
        // then double-rAFs `jumpToMessage` so the scroll fires only
        // after motion.divs are in the DOM AND laid out. setHighlight-
        // MessageId is intentionally NOT called here anymore — going
        // through jumpToMessage routes us through the same scroll-
        // correctness path that fixed the in-chat jumps.
        setPendingChatLoadJump(anchorId)
      } else {
        writeChatCache(id, { messages: fresh, hasMore: freshHasMore, lastFetchedAt: Date.now() })
      }
    }).catch(() => {}).finally(() => {
      if (!cancelled) setMessagesLoading(false)
    })

    if (socketRef.current) {
      socketRef.current.emit('join_chat', { chatId: id })
      socketRef.current.emit('message_read', { chatId: id })
    }

    return () => {
      cancelled = true
      if (socketRef.current) socketRef.current.emit('leave_chat', { chatId: id })
    }
    // `chats.length` was previously in this dep list to set activeChat after
    // the initial sidebar load resolved — but that made the effect re-run
    // every time a chat was created/deleted/kicked, wiping `messages` of the
    // CURRENTLY-OPEN chat mid-conversation (the "blue background after chat
    // briefly visible" bug). The separate effect below handles the activeChat
    // sync without triggering a full message reload.
  }, [id])

  // Mirror `messages` state into the cache on every change so optimistic
  // sends, socket deletes, reactions, edits — anything that mutates the
  // in-memory list — are reflected the next time the user revisits this
  // chat. Cheap (one Map.set per change, array reference copy, no clone).
  // `hasMore` is mirrored too so the IntersectionObserver doesn't try
  // to re-fetch pages we already know aren't there.
  useEffect(() => {
    if (!id || messages.length === 0) return
    writeChatCache(id, { messages, hasMore })
  }, [messages, id, hasMore])

  useEffect(() => {
    if (id && chats.length) {
      const chat = chats.find(c => String(c.id) === id)
      if (chat) setActiveChat(chat)
    }
  }, [chats, id])

  // ── Fetch block status when entering a DM ────────────────────────────
  useEffect(() => {
    const isDm = !!chats.find(c => String(c.id) === id)?.is_dm
    if (!id || !isDm) {
      setBlockStatus({ iBlockedThem: false, theyBlockedMe: false, otherUserId: null })
      return
    }
    apiGetBlockStatus(id)
      .then(res => {
        const d = res.data.data
        setBlockStatus({ iBlockedThem: d.i_blocked_them, theyBlockedMe: d.they_blocked_me, otherUserId: d.other_user_id })
      })
      .catch(() => {})
  }, [id, chats])

  // The messages list uses `flex-direction: column-reverse`, which inverts
  // the scroll axis: scrollTop === 0 IS the visual bottom (newest message
  // flush with the composer), scrollTop === scrollHeight - clientHeight
  // is the visual top (oldest message loaded). Consequently "scroll to
  // bottom" means "snap scrollTop back to 0".
  //
  //   smooth=true  — new-message auto-follow when the user is already
  //                  at the bottom. Gentle glide.
  //   smooth=false — layout-correction observers (image decode, bubble
  //                  growth). Direct `scrollTop = 0` bypasses the CSS
  //                  `scroll-behavior` cascade so no ancestor or
  //                  DevTools emulation override can turn this into
  //                  an animated scroll.
  const scrollToBottom = useCallback((smooth = true) => {
    const el = messagesContainerRef.current
    if (!el) return
    if (smooth) {
      el.scrollTo({ top: 0, behavior: 'smooth' })
    } else {
      el.scrollTop = 0
    }
  }, [])

  // Two distinct thresholds, measured from the visual bottom (scrollTop=0
  // in column-reverse):
  //
  //   AUTO_FOLLOW_PX — tight band. If the user is within this many pixels
  //     of the newest message, new_message events auto-scroll the list
  //     back to bottom. Set tight on purpose: as soon as the user
  //     scrolls up even a bit we assume they're reading history and
  //     stop yanking them back.
  //
  //   BUTTON_SHOW_PX — relaxed. The floating scroll-to-bottom button
  //     only appears once the user is clearly away from the newest
  //     message. This creates an intentional "quiet zone" between
  //     AUTO_FOLLOW and BUTTON_SHOW where neither auto-follow nor
  //     button is active, so small nudges on the list (edge-swipes,
  //     momentum-scroll overshoot) don't flash the button in and out.
  const AUTO_FOLLOW_PX = 150
  const BUTTON_SHOW_PX = 300

  const handleContainerScroll = useCallback(() => {
    const el = messagesContainerRef.current
    if (!el) return
    // Chromium 90+, Firefox 68+ and current Safari give `scrollTop` a
    // NEGATIVE range on a flex-direction: column-reverse scroller:
    // scrollTop=0 is the visual bottom (default rest position) and
    // scrolling upward returns -1, -2, ... -scrollHeightMax. So to
    // measure "distance from the newest message" we take `Math.abs`.
    // Without this, plain `scrollTop >= 300` never triggers because
    // scrollTop only goes negative — the scroll-to-bottom button
    // never appears regardless of how far up the user scrolls.
    const dist = Math.abs(el.scrollTop)
    // While there are still newer messages to fetch (anchored / search-
    // jump view that hasn't restitched to the live tail), the visual
    // bottom of the loaded slice is NOT the conversation tail. Treating
    // it as such turns `isAtBottomRef` true and lets the next Resize /
    // Mutation observer snap scrollTop=0 — manifests as "I scrolled
    // down a bit and got teleported to the end of the loaded window".
    // Hold atBottom at false until after_id pagination finishes and
    // `hasMoreNewer` flips off.
    const atBottom = !hasMoreNewer && dist < AUTO_FOLLOW_PX
    isAtBottomRef.current = atBottom
    setShowScrollBtn(hasMoreNewer || dist >= BUTTON_SHOW_PX)
    // Reset the accumulated "you missed N" counter only when the user
    // genuinely gets back to the newest message. Without this guard the
    // badge would flicker to 0 during intermediate scroll positions.
    if (atBottom) setUnreadCount(0)
  }, [hasMoreNewer])

  // Called by MessageBubble once an image / video finishes decoding.
  // In column-reverse, new visual-bottom growth is anchored by the
  // browser at scrollTop=0 automatically; this handler is a safety
  // net that re-pins the user if an intermediate layout shift moved
  // them off the bottom.
  const handleMediaLoad = useCallback(() => {
    if (!isAtBottomRef.current) return
    scrollToBottom(false)
  }, [scrollToBottom])

  // No entry scroll-to-bottom anymore: `flex-direction: column-reverse`
  // on the scroll container makes scrollTop=0 (the browser's natural
  // mount position) the visual BOTTOM of the chat. Every chat opens
  // already flush with the newest message, no programmatic scroll, no
  // paint flash, no Flash-of-Unscrolled-Content two-phase opacity
  // gate, no layout-effect timer fan-out.

  // ── Cursor-based "load older" pagination ─────────────────────────────
  // Called when the top-of-list sentinel enters the viewport. Sends the
  // id of the oldest message currently in state as the `beforeId`
  // cursor and prepends whatever comes back.
  //
  // Why this stays smooth without manual scroll-preservation:
  //   • Messages are rendered inside a `flex-direction: column-reverse`
  //     container, so older items are appended to the DOM *tail* which
  //     is visually the TOP.
  //   • `overflowAnchor: 'auto'` on the scroll container makes the
  //     browser pick the first in-viewport element as a scroll anchor
  //     and hold its position steady when content is inserted above.
  // Combined, the user keeps reading the exact same messages while
  // more history slides in above the scroll viewport — no manual
  // `scrollTop + deltaHeight` math required.
  const fetchMoreMessages = useCallback(async () => {
    if (!id || !hasMore || isLoadingMore) return
    // `messages` is kept in ascending-chronological order in state, so
    // the oldest is at index 0. That's the cursor for the next page.
    const oldestId = messages[0]?.id
    if (!oldestId || String(oldestId).startsWith('temp-')) return
    setIsLoadingMore(true)
    try {
      const res = await apiGetMessages(id, 1, 30, null, oldestId)
      const older = res.data.data.messages || []
      // Prefer the directional flag from the new server contract; fall
      // back to the legacy `hasMore` for backward compat. The legacy
      // field is `hasMoreOlder || hasMoreNewer`, which can read TRUE
      // here even when there are no more older messages (because the
      // chat has newer ones beyond an anchored window) — that would
      // cause an unnecessary follow-up fetch.
      const respHasMoreOlder = res.data.data.hasMoreOlder
      const moreAfter = respHasMoreOlder !== undefined
        ? !!respHasMoreOlder
        : (res.data.data.hasMore !== false)
      if (older.length > 0) {
        setMessages(prev => {
          const next = [...older, ...prev]
          writeChatCache(id, { messages: next, hasMore: moreAfter })
          return next
        })
      }
      setHasMore(moreAfter)
    } catch (_) {
      /* swallow — retry happens next time the sentinel intersects */
    } finally {
      setIsLoadingMore(false)
    }
  }, [id, hasMore, isLoadingMore, messages])

  // ── Load NEWER messages — symmetric counterpart to fetchMoreMessages.
  // Active only after a search / anchor jump, where `messages` is a
  // window centred on the target and the live tail is not in memory.
  // The bottom sentinel triggers this on scroll-down; each successful
  // page extends the tail forward, and the final page (no more newer)
  // restores `isInAnchoredView=false` so the floating ↓ button can
  // disarm. The cursor is the id of the newest in-memory message.
  const fetchMoreNewer = useCallback(async () => {
    if (!id || !hasMoreNewer || isLoadingNewer) return
    const newestId = messages[messages.length - 1]?.id
    if (!newestId || String(newestId).startsWith('temp-')) return
    setIsLoadingNewer(true)
    try {
      const res = await apiGetMessages(id, 1, 30, null, null, newestId)
      const newer = res.data.data.messages || []
      const respHasMoreNewer = res.data.data.hasMoreNewer
      const moreAfter = respHasMoreNewer !== undefined
        ? !!respHasMoreNewer
        : (res.data.data.hasMore !== false)
      if (newer.length > 0) {
        // Snapshot scroll geometry IMMEDIATELY before scheduling the
        // setMessages so the layout-effect below can apply scroll
        // correction synchronously between commit and paint. Sampling
        // here (just before the dispatch) keeps the values fresh; if
        // the user happened to scroll during the network wait, the
        // delta is still measured against the most recent rest state
        // before the DOM mutates.
        const el = messagesContainerRef.current
        if (el) {
          pendingNewerScrollAdjustRef.current = {
            heightBefore: el.scrollHeight,
            scrollTopBefore: el.scrollTop,
          }
        }
        // The new-arrivals effect (line ~1665) measures unread by the
        // tail-id delta. Each after_id page extends the tail by 30,
        // which the effect would otherwise read as 30 freshly arrived
        // messages and bump the floating ↓ badge by +30 on every page.
        // Pagination is navigation, not an arrival — flip the rebase
        // flag so the next pass treats the post-pagination tail as
        // the new baseline and skips counting.
        jumpRebaseRef.current = true
        setMessages(prev => {
          // Dedupe in case a socket arrival raced the after_id fetch.
          const seen = new Set(prev.map(m => String(m.id)))
          const merged = prev.slice()
          for (const m of newer) {
            if (!seen.has(String(m.id))) merged.push(m)
          }
          return merged
        })
      }
      setHasMoreNewer(moreAfter)
      // Tail rejoined — leave anchored view so the ↓ button hides and
      // live arrivals start auto-following the bottom again.
      if (!moreAfter) setIsInAnchoredView(false)
    } catch (_) {
      /* swallow — retry happens next time the sentinel intersects */
    } finally {
      setIsLoadingNewer(false)
    }
  }, [id, hasMoreNewer, isLoadingNewer, messages])

  // Sync scroll-position correction for after_id pagination. Runs
  // synchronously between the DOM commit (when the new bubbles are
  // already in the tree, scrollHeight is the new value) and the
  // browser's next paint — so the user never sees the intermediate
  // "content shifted but not yet corrected" frame. Crucial on mobile
  // where the inertial-scroll compositor would otherwise composite
  // the unshifted layer for one frame and produce a visible jerk.
  // The ref is consumed once per pagination round; `messages` as the
  // dep guarantees we run on every batch addition without firing on
  // unrelated state updates.
  useLayoutEffect(() => {
    const adj = pendingNewerScrollAdjustRef.current
    if (!adj) return
    pendingNewerScrollAdjustRef.current = null
    const el = messagesContainerRef.current
    if (!el) return
    const delta = el.scrollHeight - adj.heightBefore
    if (delta > 0) el.scrollTop = adj.scrollTopBefore - delta
  }, [messages])

  // Watch the sentinel at the DOM tail (= visual top) with a generous
  // `rootMargin` so we pre-fetch ~a screen before the user actually
  // reaches the top — keeps the list feeling infinite instead of
  // pausing every time the oldest bubble comes into view.
  useEffect(() => {
    const sentinel = loadMoreSentinelRef.current
    const root = messagesContainerRef.current
    if (!sentinel || !root || !hasMore) return
    const io = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) fetchMoreMessages()
      },
      { root, rootMargin: '400px 0px 0px 0px', threshold: 0 }
    )
    io.observe(sentinel)
    return () => io.disconnect()
  }, [fetchMoreMessages, hasMore, messages.length])

  // Mirror observer for the LOAD-NEWER sentinel — only attaches while
  // hasMoreNewer is on (i.e. we're in an anchored / search-jump view
  // and the tail is not yet stitched in). rootMargin extends the
  // BOTTOM of the root rather than the top, so we pre-fetch as the
  // user nears the visual bottom — same UX as the older direction.
  useEffect(() => {
    const sentinel = loadNewerSentinelRef.current
    const root = messagesContainerRef.current
    if (!sentinel || !root || !hasMoreNewer) return
    const io = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) fetchMoreNewer()
      },
      { root, rootMargin: '0px 0px 400px 0px', threshold: 0 }
    )
    io.observe(sentinel)
    return () => io.disconnect()
  }, [fetchMoreNewer, hasMoreNewer, messages.length])

  // New message arrives — scroll to bottom if already there; otherwise
  // accumulate a badge count so the user knows what they're missing.
  //
  // Detection is strictly ID-based, NOT length-based. This is the fix
  // for the "badge inflates on load-more" bug: cursor-pagination
  // prepends older history to the FRONT of the array, which makes
  // `messages.length` grow by 30 even though no actual new message
  // arrived at the bottom. Comparing the tail id against the previous
  // tail id catches only genuine arrivals.
  //
  // We also gate on `!isLoadingMore` as a belt-and-braces — if a
  // network race surfaces the older page and a live new_message
  // simultaneously, the gate lets the isLoadingMore=false render
  // recover the real count on the next pass.
  //
  // Double-RAF on the scroll call keeps isAtBottomRef accurate: two
  // frames give the DOM time to commit the new bubble so scrollHeight
  // is measured correctly.
  useEffect(() => {
    if (messages.length === 0) {
      prevLastMsgIdRef.current = null
      prevMsgCountRef.current = 0
      return
    }
    const lastId   = messages[messages.length - 1].id
    const prevLast = prevLastMsgIdRef.current

    // jumpToMessage just swapped the slice — treat the post-swap state
    // as the new baseline rather than counting the previous tail's
    // disappearance as N unread arrivals. Without this branch the
    // floating ↓ button shows a stale "X new" badge after every jump
    // to old history.
    if (jumpRebaseRef.current) {
      jumpRebaseRef.current = false
      prevLastMsgIdRef.current = lastId
      prevMsgCountRef.current  = messages.length
      return
    }

    let newArrivals = 0
    if (prevLast !== null && !isLoadingMore) {
      // Count messages after the previous tail. If the previous tail
      // isn't in the list anymore (cross-chat cache swap, moderation
      // delete, etc.) findIndex returns -1 and we treat it as "no new
      // arrivals" rather than "everything is new" — delete shouldn't
      // inflate the unread badge either.
      const prevLastIdx = messages.findIndex(m => String(m.id) === String(prevLast))
      if (prevLastIdx >= 0) newArrivals = messages.length - 1 - prevLastIdx
    }

    if (newArrivals > 0) {
      if (isAtBottomRef.current) {
        requestAnimationFrame(() => requestAnimationFrame(() => scrollToBottom(true)))
      } else {
        setUnreadCount(prev => prev + newArrivals)
      }
    }

    prevLastMsgIdRef.current = lastId
    prevMsgCountRef.current  = messages.length
  }, [messages, scrollToBottom, isLoadingMore])

  // ResizeObserver — re-anchors to bottom when the container itself resizes
  // (mobile virtual keyboard open/close, window resize, orientation change).
  useEffect(() => {
    const el = messagesContainerRef.current
    if (!el) return
    const ro = new ResizeObserver(() => {
      if (isAtBottomRef.current) requestAnimationFrame(() => scrollToBottom(false))
    })
    ro.observe(el)
    return () => ro.disconnect()
  }, [scrollToBottom])

  // Per-child ResizeObserver — catches intra-bubble growth that neither
  // the container RO (fires only on the viewport) nor the MutationObserver
  // (listens for childList, not attribute/style changes) picks up:
  //
  //   • VideoNotePlayer's tap-to-play spring animates width/height from
  //     180 → 260 via framer-motion's style attribute. The last video
  //     note ends up pushed below the fold because scrollTop stayed
  //     where the pre-animation bottom was.
  //   • Poll vote result bars expanding.
  //   • Reply-preview / reaction row appearing / inline edit mode.
  //
  // RAF-debounced so framer-motion's per-frame size updates (~60 fires
  // during the 300ms spring) coalesce into one scrollTop write per frame.
  useEffect(() => {
    const el = messagesContainerRef.current
    if (!el) return
    let rafId = null
    const ro = new ResizeObserver(() => {
      if (!isAtBottomRef.current) return
      cancelAnimationFrame(rafId)
      rafId = requestAnimationFrame(() => scrollToBottom(false))
    })
    // Observe every direct child bubble. Re-runs whenever the message
    // count changes so newly-mounted rows join the observation set.
    for (const child of el.children) ro.observe(child)
    return () => {
      ro.disconnect()
      cancelAnimationFrame(rafId)
    }
  }, [messages.length, scrollToBottom])

  // MutationObserver — catches DOM structural changes that ResizeObserver and
  // onLoad miss: blob-URL swaps (placeholder → image element), VoicePlayer
  // content appearing, reaction chips being added, etc.
  // RAF debounce coalesces rapid-fire mutations (e.g. 20 messages loading at
  // once) into a single scroll call. Always instant: this corrects layout
  // shifts, not message arrivals — smooth is handled by the effect above.
  useEffect(() => {
    const el = messagesContainerRef.current
    if (!el) return
    let rafId = null
    const mo = new MutationObserver(() => {
      if (!isAtBottomRef.current) return
      cancelAnimationFrame(rafId)
      rafId = requestAnimationFrame(() => scrollToBottom(false))
    })
    mo.observe(el, { childList: true, subtree: true })
    return () => {
      mo.disconnect()
      cancelAnimationFrame(rafId)
    }
  }, [scrollToBottom])

  // ── Image attachment ──────────────────────────────────────────────────
  const handleChatImageChange = (e) => {
    const file = e.target.files[0]
    if (!file) return
    setChatImageFile(file)
    setChatImagePreview(URL.createObjectURL(file))
    e.target.value = ''
  }
  const clearChatImage = () => {
    setChatImageFile(null)
    if (chatImagePreview) URL.revokeObjectURL(chatImagePreview)
    setChatImagePreview(null)
  }

  // ── Send message ──────────────────────────────────────────────────────
  // UnifiedComposer hands us the trimmed text directly; the editing path is
  // routed through onConfirmEdit so this function only handles new sends.
  const handleSend = async (text) => {
    const content = (text || '').trim()
    if ((!content && !chatImageFile) || !id || sending) return
    inputRef.current?.clear(); setSending(true)

    const pendingReplyTo = replyTo
    setReplyTo(null)

    let messageData
    let tempFileUrl = null
    let tempFileMeta = null
    let tempFileWidth  = null
    let tempFileHeight = null
    if (chatImageFile) {
      messageData = new FormData()
      if (content) messageData.append('content', content)
      messageData.append('chat_id', id)
      messageData.append('image', chatImageFile)
      if (pendingReplyTo) messageData.append('reply_to_message_id', pendingReplyTo.id)
      // Only images get a preview URL in the optimistic temp message;
      // documents/audio/video fall through without one and the bubble
      // renders a DocumentCard / <video> / <audio> keyed off file_mime.
      if ((chatImageFile.type || '').startsWith('image/')) {
        // Mint a FRESH blob URL for the temp bubble — don't share
        // chatImagePreview, because clearChatImage() below revokes
        // that one. The bubble's <img> mounts after the revoke and
        // hits ERR_FILE_NOT_FOUND (visible once aspect-ratio reservation
        // lets `loading="lazy"` correctly defer the fetch). Same
        // ownership-transfer pattern as handleVideoNoteSend — the URL
        // is orphaned once the real file_url swaps in, auto-released
        // on page unload, negligible leak per send.
        tempFileUrl = URL.createObjectURL(chatImageFile)
        // Probe natural dimensions locally so the optimistic bubble's
        // aspect-ratio slot matches the final server-reported ratio
        // exactly — otherwise the bubble geometry pops the moment
        // realMsg.file_width/file_height arrive. Decodes are fast for
        // local Files (~10 ms) and best-effort: if the probe throws we
        // leave dims null and ChatImage falls back to its 4:3 default.
        try {
          const probe = new Image()
          probe.src = tempFileUrl
          await new Promise((resolve, reject) => {
            probe.onload  = () => resolve()
            probe.onerror = () => reject(new Error('probe-failed'))
          })
          tempFileWidth  = probe.naturalWidth  || null
          tempFileHeight = probe.naturalHeight || null
        } catch { /* fall through with null dims */ }
      }
      tempFileMeta = {
        file_name: chatImageFile.name,
        file_size: chatImageFile.size,
        file_mime: chatImageFile.type,
      }
      clearChatImage()
    } else {
      messageData = { chat_id: parseInt(id), content, ...(pendingReplyTo ? { reply_to_message_id: pendingReplyTo.id } : {}) }
    }

    const clientId = `client-${Date.now()}-${Math.random().toString(36).slice(2)}`
    const tempMsg = {
      id: `temp-${clientId}`, client_id: clientId, chat_id: id,
      sender_id: user.id, sender_name: user.full_name, sender_avatar: user.avatar_url,
      content: content || null, file_url: tempFileUrl,
      file_name:   tempFileMeta?.file_name || null,
      file_size:   tempFileMeta?.file_size || null,
      file_mime:   tempFileMeta?.file_mime || null,
      file_width:  tempFileWidth,
      file_height: tempFileHeight,
      created_at: new Date().toISOString(),
      reply_to: pendingReplyTo || undefined,
    }
    setMessages(prev => [...prev, tempMsg])
    // Outgoing send → bump the contact's frequent-score. Lives here
    // (immediately after the temp-message state push) so the next
    // render of the discovery panel reads the updated localStorage —
    // we don't need a separate version counter.
    bumpFrequent(id)
    pendingSendsRef.current++
    const hasUpload = messageData instanceof FormData
    if (hasUpload) setUploadProgress(0)
    try {
      const res = await apiSendMessage(messageData, hasUpload ? {
        onUploadProgress: (evt) => {
          if (!evt.total) return
          setUploadProgress(Math.round((evt.loaded / evt.total) * 100))
        },
      } : {})
      const realMsg = res.data.data
      setMessages(prev => {
        if (prev.find(m => String(m.id) === String(realMsg.id) && !m.client_id)) return prev.filter(m => m.client_id !== clientId)
        return prev.map(m => m.client_id === clientId ? { ...realMsg, client_id: clientId } : m)
      })
    } catch (err) {
      // Optimistic bubble removed + text restored to the composer so the
      // user can retry. Surfacing the error via the same toast channel
      // we use for video-note failures keeps the failure mode visible —
      // the previous silent catch left users staring at a vanished
      // bubble with no feedback, leading to phantom duplicate sends.
      setMessages(prev => prev.filter(m => m.client_id !== clientId))
      inputRef.current?.setValue(content)
      const status    = err?.response?.status
      const serverMsg = err?.response?.data?.error || err?.response?.data?.message
      const message = status
        ? `Не удалось отправить: ${status}${serverMsg ? ` — ${serverMsg}` : ''}`
        : (err?.code === 'ECONNABORTED'
            ? 'Не удалось отправить: превышено время ожидания. Проверьте соединение.'
            : 'Не удалось отправить сообщение. Проверьте соединение и попробуйте ещё раз.')
      setUploadError({ message, severity: 'error' })
    }
    finally {
      setSending(false); pendingSendsRef.current--
      // Wipe the progress bar after a short settle so the user sees
      // it reach 100% before it disappears.
      if (hasUpload) setTimeout(() => setUploadProgress(null), 300)
    }
    if (socketRef.current) socketRef.current.emit('stop_typing', { chatId: id })
  }

  // ── Send video note ───────────────────────────────────────────────────
  const handleVideoNoteSend = async (blob) => {
    if (!id) return
    const formData = new FormData()
    // Derive extension from the actual blob MIME so iOS (mp4) and Chromium
    // (webm) each get a file whose name matches its contents. Filename mis-
    // match is what breaks playback on iPhone after upload.
    const mimeBase = (blob.type || '').split(';')[0].trim().toLowerCase()
    const ext = mimeBase === 'video/mp4' || mimeBase === 'video/quicktime' ? 'mp4' : 'webm'
    formData.append('video_note', blob, `vidnote_${Date.now()}.${ext}`)
    formData.append('chat_id', id)
    const clientId = `client-${Date.now()}-${Math.random().toString(36).slice(2)}`
    const blobUrl  = URL.createObjectURL(blob)
    const tempMsg  = { id: `temp-${clientId}`, client_id: clientId, chat_id: id, sender_id: user.id, sender_name: user.full_name, sender_avatar: user.avatar_url, video_note_url: blobUrl, created_at: new Date().toISOString(), reactions: [] }
    setMessages(prev => [...prev, tempMsg])
    bumpFrequent(id)
    pendingSendsRef.current++
    try {
      const res  = await apiSendVideoNote(formData)
      const real = res.data.data
      setMessages(prev => prev.map(m => m.client_id === clientId ? { ...real, client_id: clientId } : m))
      // NOTE: we intentionally do NOT revokeObjectURL(blobUrl) here. The
      // optimistic temp message's blob URL may still be wired into the
      // <video> element of the FloatingPlayer / thumbnail that was
      // triggered by a tap *before* the server-side upload completed.
      // Revoking eagerly produces ERR_FILE_NOT_FOUND in the element that
      // is still reading from it. Blob URLs are auto-released on page
      // unload, and we only keep a handful per session, so the leak is
      // negligible compared to the stability win.
    } catch (err) {
      setMessages(prev => prev.filter(m => m.client_id !== clientId))
      // Verbose on-screen diagnostics so failures on iPhone can be debugged
      // without devtools. Surfaces HTTP status, axios error code, server
      // response body, and the blob's size+MIME so "too large" / "wrong
      // type" / "Safari aborted" cases are all distinguishable at a glance.
      const sizeMb    = (blob.size / 1048576).toFixed(2)
      const mime      = blob.type || '(no type)'
      const status    = err?.response?.status
      const serverMsg = err?.response?.data?.error || err?.response?.data?.message
      const code      = err?.code || ''
      const netMsg    = err?.message || ''

      let reason
      if (status) {
        reason = `HTTP ${status}${serverMsg ? ` — ${serverMsg}` : ''}`
      } else if (code === 'ECONNABORTED' || /timeout/i.test(netMsg)) {
        reason = `Таймаут (${netMsg || code})`
      } else if (netMsg === 'Network Error') {
        reason = 'Network Error — запрос не дошёл до сервера (Safari прервал?)'
      } else {
        reason = `${code || 'ERR'} — ${netMsg || 'неизвестная ошибка'}`
      }

      const message = `Видео не отправлено: ${reason}\n` +
                      `Размер: ${sizeMb} МБ, тип: ${mime}`
      console.warn('[video-note send]', { status, code, message: netMsg, serverMsg, sizeMb, mime, response: err?.response?.data })
      setUploadError({ message, severity: 'error' })
    } finally { pendingSendsRef.current-- }
  }

  // ── Send voice message ────────────────────────────────────────────────
  const handleVoiceSend = async (blob, duration, waveform) => {
    if (!id) return

    const formData = new FormData()
    formData.append('voice',    blob, `voice_${Date.now()}.webm`)
    formData.append('chat_id', id)
    formData.append('duration', String(duration))
    if (Array.isArray(waveform) && waveform.length > 0) {
      formData.append('waveform', JSON.stringify(waveform))
    }

    const clientId = `client-${Date.now()}-${Math.random().toString(36).slice(2)}`
    const blobUrl = URL.createObjectURL(blob)
    const tempMsg = {
      id:             `temp-${clientId}`,
      client_id:      clientId,
      chat_id:        id,
      sender_id:      user.id,
      sender_name:    user.full_name,
      sender_avatar:  user.avatar_url,
      voice_url:      blobUrl,
      voice_duration: duration,
      waveform_data:  Array.isArray(waveform) ? waveform : null,
      created_at:     new Date().toISOString(),
      reactions:      [],
    }
    setMessages(prev => [...prev, tempMsg])
    bumpFrequent(id)
    pendingSendsRef.current++

    try {
      const res  = await apiSendVoiceMessage(formData)
      const real = res.data.data
      setMessages(prev => prev.map(m => m.client_id === clientId ? { ...real, client_id: clientId } : m))
      // See handleVideoNoteSend — we skip URL.revokeObjectURL on purpose.
      // If the user tapped "play" on the optimistic bubble before upload
      // finished, its <audio> element is still pointing at this blob URL
      // and an early revoke crashes playback with ERR_FILE_NOT_FOUND.
    } catch (err) {
      // Same pattern as the text/video-note handlers: roll back the
      // optimistic bubble and surface a toast so the user knows the
      // upload failed. Voice messages can be 30 s+ — silently dropping
      // them used to feel like the recording itself disappeared.
      setMessages(prev => prev.filter(m => m.client_id !== clientId))
      const status    = err?.response?.status
      const serverMsg = err?.response?.data?.error || err?.response?.data?.message
      const message = status
        ? `Голосовое не отправлено: ${status}${serverMsg ? ` — ${serverMsg}` : ''}`
        : (err?.code === 'ECONNABORTED'
            ? 'Голосовое не отправлено: превышено время ожидания.'
            : 'Голосовое не отправлено. Проверьте соединение и попробуйте ещё раз.')
      setUploadError({ message, severity: 'error' })
    } finally {
      pendingSendsRef.current--
    }
  }

  const handleCreatePoll = async (pollData) => {
    if (!id) return
    await apiCreatePoll({ chat_id: id, ...pollData })
    // socket new_message event handles adding the message for all members including sender
  }

  const handleTypingStart = useCallback(() => {
    if (socketRef.current && id) socketRef.current.emit('typing', { chatId: id })
  }, [id])
  const handleTypingStop = useCallback(() => {
    if (socketRef.current && id) socketRef.current.emit('stop_typing', { chatId: id })
  }, [id])

  // ── Poll vote ─────────────────────────────────────────────────────────
  const handleVotePoll = useCallback(async (messageId, pollId, optionId) => {
    if (!pollId || !optionId) return
    try {
      const res = await apiVotePoll(pollId, optionId)
      const updatedPoll = res.data?.data
      if (updatedPoll) {
        setMessages(prev => prev.map(m =>
          String(m.id) === String(messageId) ? { ...m, poll: updatedPoll } : m
        ))
      }
    } catch {}
  }, [])

  // ── Delete message ────────────────────────────────────────────────────
  const removeMessageOptimistic = useCallback((messageId) => {
    const prev = latestMessagesRef.current
    const updatedMessages = prev.filter(m => String(m.id) !== String(messageId))
    const newLast = updatedMessages.length ? updatedMessages[updatedMessages.length - 1] : null
    setMessages(updatedMessages)
    setChats(prevChats => prevChats.map(c =>
      String(c.id) === String(id)
        ? { ...c, last_message: newLast?.content ?? (newLast?.video_note_url ? '🎥 Видео' : newLast?.poll_id ? '📊 Опрос' : newLast?.voice_url ? '🎙 Голосовое' : null), last_message_at: newLast?.created_at ?? null }
        : c
    ))
    return updatedMessages
  }, [id])

  const handleDeleteMessageForMe = useCallback(async (messageId) => {
    removeMessageOptimistic(messageId)
    try {
      await apiDeleteMessageForMe(messageId)
    } catch {
      apiGetMessages(id).then(res => setMessages(res.data.data.messages)).catch(() => {})
    }
  }, [id, removeMessageOptimistic])

  const handleDeleteMessageForAll = useCallback(async (messageId) => {
    removeMessageOptimistic(messageId)
    try {
      await apiDeleteMessageForAll(messageId)
    } catch {
      apiGetMessages(id).then(res => setMessages(res.data.data.messages)).catch(() => {})
    }
  }, [id, removeMessageOptimistic])

  // ── Edit message ──────────────────────────────────────────────────────
  const handleEditMessage = useCallback((msg) => {
    setEditingMsg({ id: msg.id, content: msg.content })
    inputRef.current?.setValue(msg.content || '')
    setReplyTo(null)
    setTimeout(() => inputRef.current?.focus(), 0)
  }, [])
  const handleCancelEdit = useCallback(() => {
    setEditingMsg(null)
    inputRef.current?.clear()
  }, [])
  // Receives the trimmed text directly from UnifiedComposer's edit submit;
  // we still read editingMsg from outer state for the diff guard.
  const handleSaveEdit = async (text) => {
    const content = (text || '').trim()
    if (!content || !editingMsg) return
    const { id: messageId, content: originalContent } = editingMsg
    setEditingMsg(null)
    inputRef.current?.clear()
    if (content === originalContent) return
    setMessages(prev => prev.map(m => String(m.id) === String(messageId) ? { ...m, content, is_edited: true } : m))
    try {
      await apiEditMessage(messageId, content)
    } catch {
      setMessages(prev => prev.map(m => String(m.id) === String(messageId) ? { ...m, content: originalContent, is_edited: false } : m))
    }
  }

  // ── Reactions ─────────────────────────────────────────────────────────
  const handleMessageReact = useCallback(async (messageId, type) => {
    setMessages(prev => prev.map(m =>
      String(m.id) === String(messageId)
        ? { ...m, reactions: optimisticReact(m.reactions || [], type) }
        : m
    ))
    try {
      const res = await apiAddReaction({ messageId, type })
      setMessages(prev => prev.map(m =>
        String(m.id) === String(messageId) ? { ...m, reactions: res.data.data } : m
      ))
    } catch {}
  }, [])

  // ── Leave / Delete chat ───────────────────────────────────────────────
  const isOwner       = activeChat && user && String(activeChat.created_by) === String(user.id)
  const isDmChat      = !!activeChat?.is_dm
  const canDeleteChat = isDmChat || isOwner  // DM participants or group owners → full delete
  const isChatMuted  = !!activeChat?.my_is_chat_muted
  const isNotifMuted = !!(activeChat?.my_muted_until && new Date(activeChat.my_muted_until) > new Date())
  const isInputMuted    = isMuted || isChatMuted
  const isInputBlocked  = blockStatus.iBlockedThem

  const handleBlockUser = async () => {
    if (!blockStatus.otherUserId || blockLoading) return
    setBlockLoading(true)
    try {
      await apiBlockUser(blockStatus.otherUserId)
      setBlockStatus(prev => ({ ...prev, iBlockedThem: true }))
    } catch {}
    finally { setBlockLoading(false) }
  }

  const handleUnblockUser = async () => {
    if (!blockStatus.otherUserId || blockLoading) return
    setBlockLoading(true)
    try {
      await apiUnblockUser(blockStatus.otherUserId)
      setBlockStatus(prev => ({ ...prev, iBlockedThem: false }))
    } catch {}
    finally { setBlockLoading(false) }
  }

  const handleLeaveChat = async () => {
    if (deletingChat) return
    const chatId = modalTargetChatId || id
    setDeletingChat(true)
    try {
      await apiLeaveChat(chatId)
      setChats(prev => prev.filter(c => String(c.id) !== String(chatId)))
      setDeleteModal(null)
      setModalTargetChatId(null)
      if (String(chatId) === String(id)) navigate('/chats', { replace: true })
    } catch {}
    finally { setDeletingChat(false) }
  }

  // ── Pin management ────────────────────────────────────────────────────
  // handleTogglePin flips pin_order locally first (0 ↔ next-max) so the
  // row snaps to the right section instantly; the API call follows and
  // a full refetch reconciles in case the server stamped a different
  // order. We refetch on error too so a failed optimism doesn't leave
  // a stuck-pinned-looking row.
  //
  // The pin model is unified across chats AND channels (user_pins,
  // migration 032), so the dialog's `kind` selects which endpoint to
  // call and which local list to mutate. Saved Messages is always
  // visually pinned via is_self_chat — toggling there is a no-op.
  const handleTogglePin = useCallback(async (dialog) => {
    if (!dialog || dialog.is_self_chat) return
    const kind = dialog.kind === 'channel' ? 'channel' : 'chat'
    const id   = dialog.id
    const wasPinned = Number(dialog.pin_order) > 0
    // Provisional pin value just for local sort stability before the
    // server tells us the real order. We compute the max across BOTH
    // chats and channels so a newly pinned item always lands above
    // every existing pin regardless of kind.
    const currentMax = Math.max(
      0,
      ...chats.map(c => Number(c.pin_order) || 0),
      ...channels.map(c => Number(c.pin_order) || 0),
    )
    const provisionalPin = wasPinned ? 0 : currentMax + 1

    const stampLocal = (list) => list.map(item =>
      String(item.id) === String(id) ? { ...item, pin_order: provisionalPin } : item
    )
    if (kind === 'chat')    setChats(prev => sortChats(stampLocal(prev)))
    else                    setChannels(prev => stampLocal(prev))

    try {
      if (wasPinned) await apiUnpinItem(kind, id)
      else           await apiPinItem(kind, id)
      // Hard refetch — keeps pin_order authoritative even if multiple
      // devices toggled concurrently. Channels fetch is cheap enough
      // to always pair; the pinned section reads from both.
      const [chatsRes, channelsRes] = await Promise.all([
        apiGetChats(),
        apiGetMyChannels(),
      ])
      setChats(chatsRes.data.data || [])
      setChannels(channelsRes.data.data || [])
    } catch (err) {
      console.error('togglePin error:', err)
      // Roll back by refetching.
      Promise.all([apiGetChats(), apiGetMyChannels()])
        .then(([c, ch]) => { setChats(c.data.data || []); setChannels(ch.data.data || []) })
        .catch(() => {})
    }
  }, [chats, channels])

  // Called from framer-motion's Reorder.Group onReorder with the new
  // array of composite "kind-id" string values (the group holds a
  // mixed list of pinned chats and channels). We split those back into
  // { kind, id } objects for the server, and apply the same stamp
  // locally so the UI settles before the refetch.
  const handleReorderPinned = useCallback(async (newValueOrder) => {
    if (!Array.isArray(newValueOrder) || !newValueOrder.length) return
    const items = newValueOrder
      .map(v => {
        const [kind, rawId] = String(v).split('-')
        const id = parseInt(rawId, 10)
        return (kind === 'chat' || kind === 'channel') && Number.isFinite(id) ? { kind, id } : null
      })
      .filter(Boolean)
    if (!items.length) return

    const total = items.length
    // Build two kind-scoped index maps so we can stamp each list
    // independently without a cross-kind lookup.
    const chatIdx    = new Map()
    const channelIdx = new Map()
    items.forEach((it, i) => {
      const pin = total - i
      if (it.kind === 'chat') chatIdx.set(String(it.id), pin)
      else                    channelIdx.set(String(it.id), pin)
    })
    setChats(prev => sortChats(prev.map(c => {
      const next = chatIdx.get(String(c.id))
      return next !== undefined ? { ...c, pin_order: next } : c
    })))
    setChannels(prev => prev.map(ch => {
      const next = channelIdx.get(String(ch.id))
      return next !== undefined ? { ...ch, pin_order: next } : ch
    }))

    try {
      await apiReorderPins(items)
    } catch (err) {
      console.error('reorderPins error:', err)
      Promise.all([apiGetChats(), apiGetMyChannels()])
        .then(([c, ch]) => { setChats(c.data.data || []); setChannels(ch.data.data || []) })
        .catch(() => {})
    }
  }, [])

  const handleDeleteChat = async () => {
    if (deletingChat) return
    const chatId = modalTargetChatId || id
    setDeletingChat(true)
    // Clear local state immediately so the messages effect doesn't fire a
    // 403-bound fetch while the deletion is in flight.
    if (String(chatId) === String(id)) {
      setActiveChat(null)
      setMessages([])
      navigate('/chats', { replace: true })
    }
    try {
      await apiDeleteChat(chatId)
      setChats(prev => prev.filter(c => String(c.id) !== String(chatId)))
      setDeleteModal(null)
      setModalTargetChatId(null)
      setDeletedToast(true)
      setTimeout(() => setDeletedToast(false), 3000)
    } catch {}
    finally { setDeletingChat(false) }
  }

  // ── Sidebar-search → chat-with-anchor helper ─────────────────────────
  // The sidebar input's placeholder reads "Поиск чатов и людей" but the
  // backend search is wider than that — it also runs apiSearchMessages
  // and the dropdown surfaces matching messages in a separate section.
  // Most users still click the People or Chats row of the dropdown
  // expecting to land ON the message that contained their query, not at
  // the chat's tail with the match scrolled offscreen.
  //
  // This helper extracts the most recent matching message in a given
  // chat from the cached `msgSearchResults` so the click handlers below
  // can stash it as an anchor before navigating. Pure read; safe to
  // call after `setSearch('')` because it consults state, not the input.
  const getLatestMessageMatchInChat = useCallback((chatId) => {
    if (!chatId || !Array.isArray(msgSearchResults) || msgSearchResults.length === 0) return null
    let latest = null
    for (const r of msgSearchResults) {
      if (String(r.chat_id) !== String(chatId)) continue
      if (!latest || new Date(r.created_at) > new Date(latest.created_at)) latest = r
    }
    return latest
  }, [msgSearchResults])

  // Look up the latest matching message in a specific chat, with a
  // server-side fallback. The global `apiSearchMessages` endpoint caps
  // results at 30 across ALL chats (searchController.js:55), and it
  // ranks active-chat hits first then by ts_rank — so for a user with
  // many chats containing the query, the chat they click can easily
  // sit beyond rank 30 and never appear in `msgSearchResults`. When
  // that happens we run an in-chat full-text search (no global cap)
  // to find the latest hit. The synchronous fast path keeps clicks
  // instant when the global results already cover the chat.
  const findLatestMatchForChat = useCallback(async (chatId, query) => {
    const local = getLatestMessageMatchInChat(chatId)
    if (local) return local
    const q = (query || '').trim()
    if (q.length < 2) return null
    try {
      const r = await apiSearchChatMessages(chatId, q)
      const results = r.data.data || []
      if (!results.length) return null
      let latest = results[0]
      for (let i = 1; i < results.length; i++) {
        if (new Date(results[i].created_at) > new Date(latest.created_at)) latest = results[i]
      }
      return latest
    } catch {
      return null
    }
  }, [getLatestMessageMatchInChat])

  // Click handler for `<DialogListItem>` rows shown inside the search
  // results dropdown. Matches the user's mental model: "I searched for
  // X, I'm clicking this chat because X is in there — show me X."
  // Synchronous when the global search already surfaced a match for
  // this chat; falls back to a brief per-chat lookup otherwise (only
  // adds latency when the global LIMIT 30 cap dropped this chat). If
  // the chat has no match at all (name-only hit, or query too short),
  // we navigate to the tail like normal.
  const handleSearchedDialogClick = useCallback(async (item) => {
    if (item.kind === 'chat') {
      const queryAtClick = search
      const match = await findLatestMatchForChat(item.id, queryAtClick)
      if (match) pendingAnchorIdRef.current = match.id
    }
    pushRecentSearch(item.kind, item.id)
    setSearch('')
    setSearchFocused(false)
    navigate(item.kind === 'channel' ? `/chats/channel/${item.id}` : `/chats/${item.id}`)
  }, [findLatestMatchForChat, navigate, search, pushRecentSearch])

  // ── Open DM from user search ──────────────────────────────────────────
  const handleOpenDm = async (targetUser) => {
    if (startingDm) return
    setStartingDm(true)
    // Capture the query before clearing — same reasoning as the chat
    // handler above (the per-chat fallback search needs it).
    const queryAtClick = search
    setSearch('')
    setShowMembersModal(false)
    try {
      const res = await apiStartDm(targetUser.id)
      const chatId = res.data.data.id
      // Await the chats refresh so the new DM is in state before the route effect runs
      const chatsRes = await apiGetChats()
      setChats(chatsRes.data.data)
      // If the user searched a query AND there's a matching message in
      // the resulting DM, jump to it instead of dumping the user at
      // the tail. Uses the same fast/slow path as handleSearchedDialogClick:
      // try cached msgSearchResults first, fall back to a per-chat
      // search when global capping hid this chat.
      const match = await findLatestMatchForChat(chatId, queryAtClick)
      if (match) pendingAnchorIdRef.current = match.id
      pushRecentSearch('chat', chatId)
      setSearchFocused(false)
      navigate(`/chats/${chatId}`)
    } catch (err) {
      console.error('Failed to open DM', err)
    } finally {
      setStartingDm(false)
    }
  }

  // ── Jump to in-chat search result ────────────────────────────────────
  // Same family as pin / reply jumps — go through jumpToMessage so an
  // unloaded result still resolves (the previous direct setHighlight
  // call silently no-op'd when the match was older than the loaded
  // window: highlight effect's querySelector would return null and bail).
  const handleInChatResultClick = (result) => {
    setInChatSearch(false); setInChatQuery(''); setInChatResults([])
    jumpToMessage(result.id)
  }

  // ── Right-click context menu on chat items ───────────────────────────
  // useCallback with empty deps: setCtxMenu (useState dispatch) has stable
  // identity, so this handler never needs to be re-created. Keeping its
  // reference stable is what makes DialogListItem's React.memo actually
  // skip re-renders when a single chat changes — without it, the parent
  // would hand a fresh function to every row on every state update and
  // every memoized row would diff its props as "changed" and re-render.
  const handleChatContextMenu = useCallback((e, chat) => {
    if (chat.is_self_chat) return
    setCtxMenu({ x: e.clientX, y: e.clientY, chat })
  }, [])

  // ── Navigate to a message search result ──────────────────────────────
  // ── Universal in-chat "jump to message" ──────────────────────────────
  // Single entry point for every "scroll the chat to a specific message"
  // intent: pin-banner click, in-chat search result, reply-preview click,
  // future deeplinks within an open chat. Replaces three nearly-identical
  // copies of fetch+swap that all had the same bugs:
  //
  //   1. The slow path REPLACED `messages` unconditionally, evicting the
  //      conversation tail. After clicking a far-back pin the user got a
  //      ~50-message slice with no way to scroll back down to the live
  //      tail — the only escape was the floating ↓ button, which most
  //      users didn't realise existed.
  //
  //   2. Highlighting was set in the same setState batch as `setMessages`,
  //      but the OLD slice was still mid-`exit` animation when the
  //      highlight effect's first rAF fired, so on the very first click
  //      the scroll math frequently snapped to the wrong end of the new
  //      slice (also compounded by the broken column-reverse offsetTop
  //      formula, now fixed at line ~875). A second click happened to
  //      hit the fast path, which made the bug feel like "you have to
  //      click pinned messages twice".
  //
  // The new flow:
  //   • Fast path — target already in `latestMessagesRef`: just trigger
  //     the highlight effect. No fetch, no list churn.
  //   • Slow path — fetch a 50-msg window around the target, then DECIDE
  //     whether to merge or replace based on whether the fetched window
  //     overlaps the current `messages` (any shared id). Overlap means
  //     we can splice the windows together without producing a confusing
  //     time-gap, so we keep the user's tail. No overlap means the pin /
  //     search target is far back; we accept the anchored view (with the
  //     ↓ button) but at least the SCROLL lands correctly on the first
  //     try thanks to the fixed highlight effect.
  //
  // `pinJumpTokenRef` invalidates in-flight fetches when the user
  // switches chat or fires a second jump before the first resolved.
  const jumpToMessage = useCallback((messageId) => {
    if (messageId == null || !id) return
    const target = String(messageId)

    // Fast path — target is in the loaded slice.
    if (latestMessagesRef.current.some(m => String(m.id) === target)) {
      // Disarm the auto-follow observers (1172/1196/1220) for the duration
      // of this scroll. Search-result clicks close the in-chat search panel
      // (or collapse the global search list), which resizes the messages
      // container — the ResizeObserver would otherwise see "still at
      // bottom" and snap scrollTop=0 mid smooth scroll, losing the jump.
      // The container's onScroll handler will flip this back to true once
      // we land at bottom legitimately.
      isAtBottomRef.current = false
      // Force the highlight effect to re-run even if the user just clicked
      // the same id (lastScrolledHighlightRef would otherwise short-circuit).
      lastScrolledHighlightRef.current = null
      setHighlightMessageId(messageId)
      return
    }

    // Slow path — fetch 50-msg window around the target and decide
    // merge-vs-replace once the response lands.
    isAtBottomRef.current = false
    const token = ++pinJumpTokenRef.current
    apiGetMessages(id, 1, 50, messageId)
      .then(res => {
        if (token !== pinJumpTokenRef.current) return
        const fetched = res.data.data.messages || []
        if (!fetched.length) return
        const freshHasMore = res.data.data.hasMore !== false
        // Directional flags from the new server contract; fall back to
        // the legacy `hasMore` for backward compatibility.
        const respHasMoreOlder = res.data.data.hasMoreOlder
        const respHasMoreNewer = res.data.data.hasMoreNewer
        const freshHasMoreOlder = respHasMoreOlder !== undefined ? !!respHasMoreOlder : freshHasMore
        const freshHasMoreNewer = respHasMoreNewer !== undefined ? !!respHasMoreNewer : false
        const prev = latestMessagesRef.current
        const fetchedIds = new Set(fetched.map(m => String(m.id)))
        // Overlap test: any shared id between fetched window and current
        // messages. If yes, we can merge into one continuous list. If no,
        // there's a chronological gap and merging would render misleading
        // adjacency, so we accept the anchored view.
        const overlaps = prev.length === 0 || prev.some(m => fetchedIds.has(String(m.id)))

        // `needsExitAnimDefer` is the trigger for the 220ms highlight delay
        // below. It is intentionally NOT just `willSwap`: only REPLACE-mode
        // swaps drop existing motion.divs into <AnimatePresence>'s exit
        // queue, and only those exiting nodes — kept in document flow with
        // default mode — poison the pin's offsetTop / bounding rect by
        // their full height. MERGE-mode swaps just append new entries on
        // top of the existing tail; old keys stay mounted, no exit animation
        // runs, and the only residual poisoning is motion's `initial:y:10`
        // (≤10px), small enough that the smooth scroll lands acceptably
        // close on the first attempt — well worth keeping search-result
        // jumps snappy instead of stalling 220ms before the scroll begins.
        let needsExitAnimDefer = false
        if (overlaps) {
          const seen = new Set(prev.map(m => String(m.id)))
          const merged = prev.slice()
          let added = 0
          for (const m of fetched) {
            if (!seen.has(String(m.id))) { merged.push(m); seen.add(String(m.id)); added++ }
          }
          if (added > 0) merged.sort((a, b) => new Date(a.created_at) - new Date(b.created_at))
          // Disarm the new-arrivals counter — the merged-in pin window
          // is older than what the user has been reading, not a fresh
          // arrival, so it shouldn't bump the ↓ button's badge.
          if (added > 0) jumpRebaseRef.current = true
          setMessages(added > 0 ? merged : prev)
          // hasMore reflects "more older history beyond the loaded window".
          // The anchor query's hasMore is "any messages beyond the 50-msg
          // window total", which doesn't cleanly map onto "older than the
          // merged list's oldest" — so we keep the prev belief unless
          // both signals agree there's nothing more to fetch. Conservative
          // choice: prefer over-fetching once over silently truncating
          // load-more pagination.
          setHasMore(prevHasMore => prevHasMore || freshHasMoreOlder)
          // MERGE keeps the prev tail, so we still own the live tail and
          // newer-pagination is irrelevant. If we already had it on
          // (e.g. nested jumps), turn it off — the user is back at the
          // canonical timeline.
          setHasMoreNewer(false)
          setIsInAnchoredView(false)
        } else {
          // REPLACE: prev tail leaves the array, AnimatePresence fires
          // exit animations on every dropped key. Defer the highlight
          // until those settle (see comment on the setTimeout below).
          needsExitAnimDefer = true
          // Same rebase reasoning as the MERGE branch — without this,
          // the prev tail going missing from `messages` reads as a
          // batch of "new" arrivals to the unread-count effect.
          jumpRebaseRef.current = true
          setMessages(fetched)
          setHasMore(freshHasMoreOlder)
          // Anchored view: there are typically newer messages beyond
          // the 50-msg window. Enabling hasMoreNewer arms the bottom
          // sentinel so the user can scroll back down and successive
          // after_id pages restitch the view to the live tail.
          setHasMoreNewer(freshHasMoreNewer)
          setIsInAnchoredView(true)
        }
        lastScrolledHighlightRef.current = null
        // Why defer the highlight when we just REPLACED:
        //
        // <AnimatePresence> with default mode keeps exiting motion.divs
        // in document flow until their `exit` animation completes
        // (~180ms), and the new entries animate from `initial: y: 10`
        // to `y: 0` over the same window. Both effects poison the data
        // that scrollIntoView reads — getBoundingClientRect reflects
        // the live transform, AND the still-exiting tail inflates the
        // pin's offsetTop by the height of that tail. The result on
        // desktop (Chrome/Edge in particular) is that the first click's
        // smooth scroll lands by ~tail-height pixels off the actual pin
        // location; the user sees the chat "jerk" but stay near the
        // bottom, and only the *next* click — by which time the swap
        // animations have fully settled — runs through the fast path
        // and scrolls precisely. Mobile gets away with this because
        // the browser compresses simultaneous scroll + transform
        // animations onto the compositor and the perceived target is
        // already correct.
        //
        // 220ms covers framer's 180ms + ease-out tail with margin.
        if (needsExitAnimDefer) {
          setTimeout(() => {
            if (token !== pinJumpTokenRef.current) return
            setHighlightMessageId(messageId)
          }, 220)
        } else {
          setHighlightMessageId(messageId)
        }
      })
      .catch(() => {})
  }, [id])

  // ── Post-render jump for chat-load anchored entries ──────────────────
  // The chat-load effect's anchored branch sets `pendingChatLoadJump`
  // instead of calling setHighlightMessageId directly. This effect
  // watches `messages` AND that pending target — once the target is in
  // the rendered list, it double-rAFs jumpToMessage so the scroll fires
  // only after:
  //
  //   • React has committed the new messages array (the deps trigger
  //     re-run on each commit, so by the time we read `messages` here
  //     it reflects the latest state).
  //   • motion.divs for those messages have been mounted into the DOM
  //     (the layout-effect-vs-effect ordering: useEffect runs after
  //     paint, so the DOM is committed by then).
  //   • The browser has performed at least one layout pass (first rAF),
  //     and one paint cycle (second rAF) — by which point any
  //     AnimatePresence transitions have started/settled and offsetTop
  //     / boundingClientRect on the target are stable.
  //
  // This is the timing sequence the previous direct-setHighlight call
  // couldn't guarantee: setHighlightMessageId fired in the same .then
  // batch as setMessages, so the highlight effect had to race against
  // the auto-follow observers (which ran on the same commit and snapped
  // scrollTop=0). Disarming isAtBottomRef in the chat-load .then plus
  // routing through jumpToMessage here closes that race.
  //
  // Declared here (after `jumpToMessage`) rather than next to the
  // chat-load effect to keep the `const jumpToMessage = useCallback`
  // declaration above its first use — referencing a `const` before its
  // initialiser hits the temporal dead zone and throws ReferenceError.
  useEffect(() => {
    const target = pendingChatLoadJump
    if (target == null) return
    if (!messages.some(m => String(m.id) === String(target))) return
    let cancelled = false
    const r1 = requestAnimationFrame(() => {
      if (cancelled) return
      requestAnimationFrame(() => {
        if (cancelled) return
        jumpToMessage(target)
        setPendingChatLoadJump(null)
      })
    })
    return () => { cancelled = true; cancelAnimationFrame(r1) }
  }, [messages, pendingChatLoadJump, jumpToMessage])

  const handleMsgResultClick = (result) => {
    setSearch('')
    setMsgSearchResults([])
    if (String(result.chat_id) === String(id)) {
      jumpToMessage(result.id)
    } else {
      pendingAnchorIdRef.current = result.id
      navigate(`/chats/${result.chat_id}`)
    }
  }

  // ── Derived ───────────────────────────────────────────────────────────
  // Search and folder are composable filters. Search always wins over
  // folder in the sidebar's search UI (line ~1234 branch handles that by
  // looking at search.trim() directly); here we compose both so that the
  // folder filter keeps applying during search in case we later scope
  // search into folders.
  const activeFolderObj = useMemo(
    () => (activeFolder === 'all' ? null : folders.find(f => f.id === activeFolder) || null),
    [activeFolder, folders]
  )
  const activeFolderChatIdSet = useMemo(
    () => (activeFolderObj ? new Set((activeFolderObj.chat_ids || []).map(Number)) : null),
    [activeFolderObj]
  )
  const activeFolderChannelIdSet = useMemo(
    () => (activeFolderObj ? new Set((activeFolderObj.channel_ids || []).map(Number)) : null),
    [activeFolderObj]
  )

  // Merge subscribed chats and subscribed channels into a single stream.
  // Each row carries a `kind` discriminator so DialogListItem can branch
  // its render without the parent knowing the specifics. Sort keeps
  // Saved Messages pinned to the top, then orders by most recent
  // activity across both sources (chats: last_message_at, channels:
  // last_post_at, fallback: created_at).
  const dialogs = useMemo(() => {
    const chatDialogs    = chats.map(c => ({ ...c, kind: 'chat' }))
    const channelDialogs = channels.map(ch => ({ ...ch, kind: 'channel' }))
    const timeOf = (d) => {
      const t = d.kind === 'channel'
        ? (d.last_post_at    || d.created_at)
        : (d.last_message_at || d.created_at)
      return t ? new Date(t).getTime() : 0
    }
    return [...chatDialogs, ...channelDialogs].sort((a, b) => {
      // Saved Messages is always top — it's a user's private notepad.
      if (a.is_self_chat && !b.is_self_chat) return -1
      if (b.is_self_chat && !a.is_self_chat) return 1
      // Pinned items sit above unpinned. Both chats and channels now
      // carry pin_order from user_pins (migration 032), so they share
      // a single ordering space in the sidebar.
      const aPin = Number(a.pin_order) || 0
      const bPin = Number(b.pin_order) || 0
      if (aPin !== bPin) return bPin - aPin
      return timeOf(b) - timeOf(a)
    })
  }, [chats, channels])

  // Frequent contacts strip (top of the discovery panel). Ranked by a
  // hybrid score: decayed outgoing-message count (the strongest "I
  // actually talk to this person" signal) plus a recency bonus (so
  // someone you JUST started messaging shows up before your scores
  // accumulate enough to outweigh established contacts). See
  // utils/frequentScores.js for the decay model.
  //
  // The `messages` dep makes this recompute every time the active
  // chat's message list mutates — which includes every send (handle-
  // Send / handleVoiceSend / handleVideoNoteSend all push a temp
  // message into state, then call bumpFrequent). That's how a fresh
  // bump propagates into the panel without a separate version
  // counter.
  const frequentContacts = useMemo(() => {
    return rankFrequent(chats, 8).map(c => ({
      id:         c.id,
      chat_id:    c.id,
      full_name:  c.display_name || c.name,
      avatar_url: c.display_photo !== undefined ? c.display_photo : c.photo_url,
    }))
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chats, messages])

  // Channels-tab content: every channel the user is subscribed to,
  // shaped into the `DialogRow` contract (title / subtitle / unread).
  // `channels` already contains only joined channels (apiGetMyChannels
  // returns the user's subscriptions), so no extra filtering is needed.
  const subscribedChannels = useMemo(() => {
    return channels.map(ch => ({
      id: `channel-${ch.id}`,
      rawId: ch.id,
      kind: 'channel',
      title: ch.name || '—',
      subtitle: t('channel.subscriber', { count: Number(ch.subscriber_count) || 0 }),
      avatar_url: ch.avatar_url,
      unread_count: 0,
      path: `/chats/channel/${ch.id}`,
    }))
  }, [channels, t])

  // Hydrate recentSearchKeys back into renderable rows by joining against
  // the live dialog stream. Stale keys (chat the user left, channel that
  // got deleted) drop out silently — the row just disappears from the
  // list, no error needed.
  const recentDialogs = useMemo(() => {
    if (recentSearchKeys.length === 0) return []
    const byKey = new Map()
    for (const d of dialogs) byKey.set(`${d.kind}:${d.id}`, d)
    return recentSearchKeys.flatMap(k => {
      const d = byKey.get(`${k.kind}:${k.id}`)
      if (!d) return []
      const isChannel = d.kind === 'channel'
      const subscriberCount = Number(d.subscriber_count) || 0
      return [{
        id: `${d.kind}-${d.id}`,
        title: isChannel
          ? (d.name || '—')
          : (d.is_self_chat ? t('chat.savedMessages') : (d.display_name || d.name)),
        subtitle: isChannel
          ? t('channel.subscriber', { count: subscriberCount })
          : (d.is_dm ? null : t('chat.member', { count: Number(d.member_count) || 0 })),
        avatar_url: isChannel
          ? d.avatar_url
          : (d.display_photo !== undefined ? d.display_photo : d.photo_url),
        unread_count: isChannel ? 0 : Number(d.unread_count) || 0,
        // Carry the routing target with the row so onSelectRecent can
        // navigate without re-deriving it.
        path: isChannel ? `/chats/channel/${d.id}` : `/chats/${d.id}`,
        kind: d.kind,
        rawId: d.id,
      }]
    })
  }, [recentSearchKeys, dialogs, t])

  // Search + folder filters applied together to the unified stream.
  // The sidebar's search branch reads this directly; the normal branch
  // reads it too but with empty search. Keeping them combined means no
  // branch has to re-implement the folder rule.
  const filteredDialogs = useMemo(() => {
    const q = search.trim().toLowerCase()
    const byName = q
      ? dialogs.filter(d => {
          const name = (d.kind === 'channel'
            ? (d.name || '')
            : (d.display_name || d.name || '')
          ).toLowerCase()
          return name.includes(q)
        })
      : dialogs
    if (!activeFolderObj) return byName
    return byName.filter(d =>
      d.kind === 'channel'
        ? (activeFolderChannelIdSet?.has(Number(d.id)) || false)
        : (activeFolderChatIdSet?.has(Number(d.id))    || false)
    )
  }, [dialogs, search, activeFolderObj, activeFolderChatIdSet, activeFolderChannelIdSet])

  // Channels the user is NOT already subscribed to — these show under a
  // separate "Каналы" section in the search panel so the Dialogs section
  // doesn't carry duplicates.
  const discoverChannels = useMemo(() => {
    return (channelSearchResults || []).filter(ch => !ch.is_subscribed)
  }, [channelSearchResults])

  // When the user deletes the currently-active folder, fall back to All
  // so the list doesn't silently disappear.
  useEffect(() => {
    if (activeFolder !== 'all' && !folders.find(f => f.id === activeFolder)) {
      setActiveFolder('all')
    }
  }, [activeFolder, folders])

  // ── Scheduled-messages handlers ──────────────────────────────────────
  // Long-press on the composer's send button raises onRequestSchedule
  // with the current text; we stash it and open the picker. Confirm
  // bounces back the chosen Date → API call → optimistic count bump.
  const handleRequestSchedule = useCallback((text) => {
    if (!id) return
    if (!text || !text.trim()) return
    setSchedulePrefill(text)
    setShowSchedulePicker(true)
  }, [id])

  const handleConfirmSchedule = useCallback(async (when) => {
    if (!id) return
    const text = (schedulePrefill || '').trim()
    if (!text) throw new Error('Нет текста для планирования')
    const payload = {
      chat_id: id,
      content: text,
      scheduled_for: when.toISOString(),
      ...(replyTo?.id ? { reply_to_message_id: replyTo.id } : {}),
    }
    await apiScheduleMessage(payload)
    // Clean up composer state exactly like a successful send would.
    inputRef.current?.clear?.()
    clearDraft(id)
    setReplyTo(null)
    setScheduledCount(c => c + 1)
    setShowSchedulePicker(false)
    setSchedulePrefill('')
  }, [id, schedulePrefill, replyTo])

  const handleCloseSchedulePicker = useCallback(() => {
    setShowSchedulePicker(false)
    setSchedulePrefill('')
  }, [])

  const handleOpenScheduledList = useCallback(() => {
    setShowScheduledList(true)
  }, [])

  const handleScheduledListChanged = useCallback(() => {
    // User cancelled from inside the list modal — refetch count so
    // the clock affix number stays honest.
    if (!id) return
    apiListScheduled(id)
      .then(res => setScheduledCount((res.data?.data || []).length))
      .catch(() => {})
  }, [id])

  // ── Folder modal handlers ────────────────────────────────────────────
  const openFolderManager = useCallback(() => {
    setFolderModalInitial(null)
    setShowFolderModal(true)
  }, [])
  const openFolderEditor = useCallback((folder) => {
    setFolderModalInitial(folder)
    setShowFolderModal(true)
  }, [])
  const closeFolderModal = useCallback(() => {
    setShowFolderModal(false)
    setFolderModalInitial(null)
  }, [])
  // ManageFoldersModal calls this after every successful save/delete; we
  // refetch rather than trust the pushed payload so sort_order and
  // cascaded effects stay authoritative from the server.
  const handleFolderChanged = useCallback(() => {
    reloadFolders()
  }, [reloadFolders])

  const activeChannel = channelId ? channels.find(c => String(c.id) === String(channelId)) : null

  const chatOtherMembers = activeChat?.members?.filter(m => String(m.id) !== String(user?.id)) || []
  const isOnline         = isDmChat
    ? onlineUsers.has(String(blockStatus.otherUserId))
    : chatOtherMembers.some(m => onlineUsers.has(String(m.id)))
  const othersTyping     = [...typingUsers].filter(uid => String(uid) !== String(user?.id))
  const memberCount      = activeChat?.member_count ?? activeChat?.members?.length ?? 0
  const isGroupChat      = memberCount > 2
  const isSelfChat       = !!activeChat?.is_self_chat

  const lang = i18n.language
  const dateLocale = getDateLocale(lang)

  // ── Date-grouped message items ────────────────────────────────────────
  const groupedItems = useMemo(() => {
    if (!messages.length) return []
    const items = []
    let lastDateKey = null
    for (const msg of messages) {
      const isTemp = String(msg.id).startsWith('temp-')
      if (!isTemp && msg.created_at) {
        const dk = toDateKey(new Date(msg.created_at))
        if (dk !== lastDateKey) {
          lastDateKey = dk
          items.push({ type: 'date', key: `date-${dk}`, dateKey: dk, label: formatDateSeparatorLabel(msg.created_at, dateLocale, t) })
        }
      }
      items.push({ type: 'message', key: msg.client_id || String(msg.id), msg })
    }
    return items
  }, [messages, dateLocale, t])

  // ── Scroll messages container to the first message of a given day ─────
  //
  // The messages container uses `flex-direction: column-reverse` so newly
  // inserted bubbles stick to the visual bottom without manual scroll
  // tracking. Under that layout the manual `scrollTop + elTop - containerTop`
  // math is inverted — browsers compute scrollTop from the "scroll origin"
  // which for reversed flex lines sits at the OPPOSITE edge, so the
  // naive formula clamped to 0 and the scroll never moved.
  //
  // `Element.scrollIntoView` takes the container's scroll origin /
  // writing-mode into account natively, so `block: 'start'` correctly
  // brings the date separator's top-edge to the visible top of the
  // scroller regardless of `flex-direction: column-reverse`.
  //
  // `setShowActivityCalendar` is flushed BEFORE the rAF so the modal's
  // `position: fixed` layer unmounts first — guarantees the scroll
  // animation isn't painted under a dismissing backdrop.
  // Accepts either the first message id of the day (preferred — calendar
  // now provides it from the server) or a YYYY-MM-DD string (legacy /
  // pre-server-fetch fallback). Numeric / numeric-string is treated as a
  // message id and routed through jumpToMessage so days outside the
  // currently-loaded slice still scroll there via its slow-path anchor
  // fetch. A YYYY-MM-DD string falls back to scrolling to the matching
  // [data-date] section header that the message list already renders.
  const handleScrollToDay = useCallback((firstIdOrDate, _dateKey) => {
    setShowActivityCalendar(false)
    const looksLikeMessageId = firstIdOrDate != null
      && typeof firstIdOrDate !== 'string'
      ? true
      : /^\d+$/.test(String(firstIdOrDate || ''))
    if (looksLikeMessageId) {
      jumpToMessage(firstIdOrDate)
      return
    }
    const dateKey = String(firstIdOrDate)
    requestAnimationFrame(() => {
      const container = messagesContainerRef.current
      if (!container) return
      const el = container.querySelector(`[data-date="${dateKey}"]`)
      if (!el) return
      el.scrollIntoView({ behavior: 'smooth', block: 'start' })
    })
  }, [jumpToMessage])

  /* ── Sidebar ─────────────────────────────────────────────────────────── */
  const Sidebar = (
    <aside
      ref={sidebarRef}
      className="chat-layout-sidebar flex flex-col shrink-0"
      style={{
        background: 'var(--surface-1)',
        borderRight: '1px solid var(--border-md)',
        boxShadow: '2px 0 12px rgba(0,0,0,0.35)',
        // --sidebar-w drives the desktop width rule in index.css. The
        // value is the persisted width on first paint; the hook then
        // mutates it imperatively during drag (no re-renders fire). The
        // mobile media query keeps width: 100% via !important and ignores
        // this variable. position: relative anchors the resizer; the
        // mobile rule overrides with position: absolute !important so the
        // slide overlay layout is unaffected.
        '--sidebar-w': `${initialSidebarWidth}px`,
        position: 'relative',
      }}
    >
      {/* Header — height 56 matches Telegram's sidebar top bar and the
          chat detail-view header above, so the sidebar/thread top edges
          line up exactly when both panels are visible. */}
      <div
        className="flex items-center justify-between px-4 shrink-0"
        style={{ height: 56, borderBottom: '1px solid var(--border)' }}
      >
        <span
          style={{
            fontFamily: 'var(--font-display)',
            fontWeight: 600,
            fontSize: 'var(--fs-header-name)',
            letterSpacing: '-0.01em',
            color: 'var(--text-1)',
          }}
        >
          {t('sidebar.title')}
        </span>
        {/* Compose menu — the unified list removed the separate "New
            Channel" affordance, so the header "+" now branches into the
            two canonical creation flows. */}
        <div className="relative hidden sm:block">
          <button
            type="button"
            onClick={() => setShowNewDialogMenu(v => !v)}
            className="w-7 h-7 rounded-lg flex items-center justify-center transition-colors"
            style={{
              background: showNewDialogMenu ? 'rgba(91,124,246,0.22)' : 'var(--accent-lo)',
              color: 'var(--accent-hi)',
            }}
            title={t('sidebar.newChatTitle')}
            aria-label="Создать"
            aria-expanded={showNewDialogMenu}
          >
            <svg
              width="13" height="13" viewBox="0 0 24 24"
              fill="none" stroke="currentColor" strokeWidth="2.5"
              style={{
                transform: showNewDialogMenu ? 'rotate(45deg)' : 'rotate(0)',
                transition: 'transform 180ms ease',
              }}
            >
              <path strokeLinecap="round" strokeLinejoin="round" d="M12 4v16m8-8H4" />
            </svg>
          </button>
          {showNewDialogMenu && (
            <>
              <div
                className="fixed inset-0"
                style={{ zIndex: 40 }}
                onClick={() => setShowNewDialogMenu(false)}
              />
              <div
                className="absolute right-0 rounded-xl overflow-hidden"
                style={{
                  top: 'calc(100% + 6px)',
                  zIndex: 50,
                  width: 190,
                  background: 'rgba(14,19,34,0.98)',
                  border: '1px solid var(--border-md)',
                  boxShadow: '0 14px 40px rgba(0,0,0,0.55)',
                  backdropFilter: 'blur(18px)',
                  WebkitBackdropFilter: 'blur(18px)',
                }}
              >
                <button
                  type="button"
                  onClick={() => { setShowNewDialogMenu(false); navigate('/create-chat') }}
                  className="w-full flex items-center gap-2.5 px-3 py-2.5 text-left transition-colors"
                  style={{ color: 'var(--text-1)', background: 'transparent', fontSize: 13, fontFamily: 'var(--font-ui)', fontWeight: 500 }}
                  onMouseEnter={e => e.currentTarget.style.background = 'var(--surface-2)'}
                  onMouseLeave={e => e.currentTarget.style.background = 'transparent'}
                >
                  <span
                    className="flex items-center justify-center rounded-lg shrink-0"
                    style={{ width: 26, height: 26, background: 'rgba(91,124,246,0.14)', color: 'var(--accent-hi)' }}
                  >
                    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
                      <path d="M21 15a2 2 0 01-2 2H7l-4 4V5a2 2 0 012-2h14a2 2 0 012 2z"/>
                    </svg>
                  </span>
                  Новый чат
                </button>
                <button
                  type="button"
                  onClick={() => { setShowNewDialogMenu(false); setShowCreateChannel(true) }}
                  className="w-full flex items-center gap-2.5 px-3 py-2.5 text-left transition-colors"
                  style={{ color: 'var(--text-1)', background: 'transparent', fontSize: 13, fontFamily: 'var(--font-ui)', fontWeight: 500, borderTop: '1px solid var(--border)' }}
                  onMouseEnter={e => e.currentTarget.style.background = 'var(--surface-2)'}
                  onMouseLeave={e => e.currentTarget.style.background = 'transparent'}
                >
                  <span
                    className="flex items-center justify-center rounded-lg shrink-0"
                    style={{ width: 26, height: 26, background: 'rgba(91,124,246,0.14)', color: 'var(--accent-hi)' }}
                  >
                    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
                      <path d="M11 5.882V19.24a1.76 1.76 0 01-3.417.592l-2.147-6.15M18 13a3 3 0 100-6M5.436 13.683A4.001 4.001 0 017 6h1.832c4.1 0 7.625-1.234 9.168-3v14c-1.543-1.766-5.067-3-9.168-3H7a3.988 3.988 0 01-1.564-.317z" />
                    </svg>
                  </span>
                  Новый канал
                </button>
              </div>
            </>
          )}
        </div>
      </div>

      {/* Scrollable body */}
      <div className="flex-1 overflow-y-auto flex flex-col" style={{ minHeight: 0 }}>

        {/* Unified search input */}
        <div className="px-3 py-2.5 shrink-0">
          <div className="relative">
            <svg className="absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="var(--text-3)" strokeWidth="2">
              <path strokeLinecap="round" strokeLinejoin="round" d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
            </svg>
            <input
              ref={searchInputRef}
              type="text"
              value={search}
              onChange={e => setSearch(e.target.value)}
              onFocus={() => setSearchFocused(true)}
              onKeyDown={(e) => {
                // Escape exits the discovery / results state in a single
                // tap: clear the query first so a partially typed search
                // doesn't linger, then drop focus so the chat list comes
                // back. Telegram, iOS Spotlight and macOS use the same
                // pattern — feels native enough that users hit Esc
                // without thinking.
                if (e.key === 'Escape') {
                  setSearch('')
                  setSearchFocused(false)
                  e.currentTarget.blur()
                }
              }}
              placeholder={t('sidebar.searchPlaceholder')}
              className="w-full rounded-lg outline-none"
              style={{ background: 'var(--surface-2)', border: '1px solid var(--border)', color: 'var(--text-1)', padding: '12px 28px 12px 30px', fontFamily: 'var(--font-ui)', fontSize: 'var(--fs-input)', minHeight: 44 }}
            />
            {(search || searchFocused) && (
              <button
                // The × button is a single-role "exit search" affordance:
                // one tap clears any text, drops focus, and closes the
                // discovery panel. Earlier this used onMouseDown.prevent-
                // Default to keep the input focused so the user could
                // start typing again — but the user reported the input
                // staying in its "active" state (caret visible, focus
                // ring) after the click looked like a half-broken
                // dismiss. Letting blur fire naturally + explicitly
                // calling .blur() makes the action read as a clean
                // cancel.
                onClick={() => {
                  setSearch('')
                  setSearchFocused(false)
                  searchInputRef.current?.blur()
                }}
                aria-label={t('sidebar.clearSearch', { defaultValue: 'Clear search' })}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 w-4 h-4 rounded-full flex items-center justify-center"
                style={{ background: 'var(--surface-4)', color: 'var(--text-3)' }}
              >
                <svg width="8" height="8" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3">
                  <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
                </svg>
              </button>
            )}
          </div>
        </div>

        {/* Folder tabs — Telegram-style strip above the chat list. Hidden
            while the user is typing in the search field so search
            results are never clipped by an unrelated filter, and also
            while the discovery panel is up (the panel has its own
            Chats / Channels / Photos / Links filter row). */}
        {!search.trim() && !searchFocused && (
          <FolderTabs
            folders={folders}
            active={activeFolder}
            onChange={setActiveFolder}
            onManage={openFolderManager}
            onEditFolder={openFolderEditor}
            chats={chats}
          />
        )}

        {/* Chat list / search results.
            Safe-area-inset-bottom lives HERE on the inner list (not on the
            scroll wrapper above) so the scroll track can run edge-to-edge
            down to the physical screen bottom (under the iOS Home
            Indicator), while the last chat row still sits above the
            indicator. Telegram Web uses the same pattern.
            flex-1 + explicit surface-1 background keep the sidebar colour
            flood right through the safe-area pad so short lists don't
            reveal a two-tone seam at the Home Indicator. */}
        <div
          className="px-2 flex flex-col gap-0.5 flex-1"
          style={{
            paddingBottom: '0.25rem',
            background: 'var(--surface-1)',
          }}
        >
          {chatsLoading ? (
            <CenterSpinner />
          ) : (!search.trim() && searchFocused) ? (
            // Discovery panel — only when the input is focused AND the
            // query is empty. As soon as the user types, the existing
            // search-results branch below takes over.
            <GlobalSearchPanel
              frequent={frequentContacts}
              recent={recentDialogs}
              onClearRecent={clearRecentSearches}
              onShowMoreFrequent={() => {
                // "Show more" exits the discovery panel back to the
                // standard chat list — the full contact directory IS
                // the chat list, so there's no separate "expanded
                // contacts" surface to navigate to.
                setSearchFocused(false)
                setSearch('')
              }}
              onSelectFrequent={(person) => {
                pushRecentSearch('chat', person.chat_id)
                setSearchFocused(false)
                setSearch('')
                navigate(`/chats/${person.chat_id}`)
              }}
              onSelectRecent={(item) => {
                pushRecentSearch(item.kind, item.rawId)
                setSearchFocused(false)
                setSearch('')
                navigate(item.path)
              }}
              channels={subscribedChannels}
              onSelectChannel={(item) => {
                pushRecentSearch('channel', item.rawId)
                setSearchFocused(false)
                setSearch('')
                navigate(item.path)
              }}
              activeTab={activeSearchTab}
              onTabChange={setActiveSearchTab}
              photos={panelPhotos}
              photosLoading={photosLoading}
              onSelectPhoto={(photo) => {
                setSearchFocused(false)
                setSearch('')
                if (photo.source === 'channel_post' && photo.channelId) {
                  // Channel-broadcast photo: open the dedicated post
                  // page, which renders the full image + comments.
                  navigate(`/chats/channel/${photo.channelId}/post/${photo.messageId}`)
                } else if (photo.chatId) {
                  // Chat photo: anchor on the source message so the
                  // chat opens already scrolled to that bubble.
                  pendingAnchorIdRef.current = photo.messageId
                  navigate(`/chats/${photo.chatId}`)
                }
              }}
              links={panelLinks}
              linksLoading={linksLoading}
              onSelectLink={(link) => {
                setSearchFocused(false)
                setSearch('')
                if (link.source === 'channel_chat' && link.channelId) {
                  // Channel-chat link: route to the channel page with
                  // ?chat=1 so ChannelView's mount-time reader opens
                  // the chat sub-view automatically. Anchor jump on
                  // a specific channel-chat message isn't wired —
                  // dropping the user into the chat is enough; they
                  // can scroll to the URL there.
                  navigate(`/chats/channel/${link.channelId}?chat=1`)
                } else if (link.chatId) {
                  // Regular chat: anchor on the source message so
                  // the chat opens already scrolled to that bubble.
                  pendingAnchorIdRef.current = link.messageId
                  navigate(`/chats/${link.chatId}`)
                }
              }}
            />
          ) : search.trim() ? (
            <>
              {/* People section */}
              {(userSearchLoading || userSearchResults.length > 0) && (
                <div className="mb-1">
                  <div className="px-3 pt-1.5 pb-1">
                    <span style={{ fontSize: 10, fontWeight: 700, color: 'var(--text-3)', letterSpacing: '0.08em', textTransform: 'uppercase' }}>
                      {t('sidebar.people')}
                    </span>
                  </div>
                  {userSearchLoading ? (
                    <div className="px-3 py-2" style={{ color: 'var(--text-3)', fontSize: 12 }}>{t('sidebar.searching')}</div>
                  ) : (
                    userSearchResults.map(u => (
                      <UserResultItem key={u.id} user={u} onOpen={handleOpenDm} disabled={startingDm} />
                    ))
                  )}
                </div>
              )}

              {/* Dialogs section — unified chats + channels the user already belongs to */}
              {filteredDialogs.length > 0 && (
                <div>
                  {userSearchResults.length > 0 && (
                    <div className="px-3 pt-1.5 pb-1">
                      <span style={{ fontSize: 10, fontWeight: 700, color: 'var(--text-3)', letterSpacing: '0.08em', textTransform: 'uppercase' }}>
                        {t('sidebar.chats')}
                      </span>
                    </div>
                  )}
                  <AnimatePresence initial={false}>
                    {filteredDialogs.map(dialog => (
                      <motion.div key={`${dialog.kind}-${dialog.id}`} layout transition={{ duration: 0.18, ease: 'easeOut' }}>
                        <DialogListItem
                          item={dialog}
                          onContextMenu={!(dialog.kind === 'chat' && dialog.is_self_chat)
                            ? handleChatContextMenu
                            : undefined}
                          // Override default tail-navigation while the
                          // sidebar search is active: route through the
                          // searched-click handler so a click lands on the
                          // matching message (when the message search has
                          // surfaced one for this chat) instead of the
                          // chat's tail. The fallback inside the handler
                          // preserves vanilla tail-navigation when there's
                          // no message match — name-only matches still go
                          // to the bottom as before.
                          onClick={handleSearchedDialogClick}
                        />
                      </motion.div>
                    ))}
                  </AnimatePresence>
                </div>
              )}

              {/* Discoverable channels section — globally-searched channels
                  the user is NOT already subscribed to. Clicking opens the
                  channel preview where the join flow lives. */}
              {(channelSearchLoading || discoverChannels.length > 0) && (
                <div className="mb-1">
                  <div className="px-3 pt-1.5 pb-1">
                    <span style={{ fontSize: 10, fontWeight: 700, color: 'var(--text-3)', letterSpacing: '0.08em', textTransform: 'uppercase' }}>
                      Каналы
                    </span>
                  </div>
                  {channelSearchLoading && discoverChannels.length === 0 ? (
                    <div className="px-3 py-2" style={{ color: 'var(--text-3)', fontSize: 12 }}>{t('sidebar.searching')}</div>
                  ) : (
                    discoverChannels.map(ch => (
                      <button
                        key={`dc-${ch.id}`}
                        onClick={() => { pushRecentSearch('channel', ch.id); setSearch(''); setSearchFocused(false); navigate(`/chats/channel/${ch.id}`) }}
                        className="w-full flex items-center gap-3 px-3 py-2 rounded-xl text-left transition-colors"
                        onMouseEnter={e => e.currentTarget.style.background = 'var(--surface-2)'}
                        onMouseLeave={e => e.currentTarget.style.background = 'transparent'}
                      >
                        <div className={`w-9 h-9 rounded-full flex items-center justify-center text-white text-xs font-semibold shrink-0 overflow-hidden ${avatarClass(ch.name)}`}>
                          {resolveAvatarUrl(ch.avatar_url)
                            ? <img src={resolveAvatarUrl(ch.avatar_url)} alt="" loading="lazy" decoding="async" className="w-full h-full object-cover" />
                            : getInitials(ch.name)
                          }
                        </div>
                        <div className="flex-1 min-w-0">
                          <p className="text-sm font-medium truncate" style={{ color: 'var(--text-1)' }}>{ch.name}</p>
                          <p className="truncate" style={{ fontSize: 11, color: 'var(--text-3)' }}>
                            @{ch.username} · {ch.subscriber_count} подписчиков
                          </p>
                        </div>
                        <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="var(--accent-hi)" strokeWidth="2" className="shrink-0">
                          <path strokeLinecap="round" strokeLinejoin="round" d="M9 5l7 7-7 7" />
                        </svg>
                      </button>
                    ))
                  )}
                </div>
              )}

              {/* Messages section */}
              {(msgSearchLoading || msgSearchResults.length > 0) && (
                <div className="mb-1">
                  <div className="px-3 pt-1.5 pb-1">
                    <span style={{ fontSize: 10, fontWeight: 700, color: 'var(--text-3)', letterSpacing: '0.08em', textTransform: 'uppercase' }}>
                      {t('sidebar.messages')}
                    </span>
                  </div>
                  {msgSearchLoading ? (
                    <div className="px-3 py-2" style={{ color: 'var(--text-3)', fontSize: 12 }}>{t('sidebar.searching')}</div>
                  ) : (
                    msgSearchResults.map(result => (
                      <button
                        key={result.id}
                        onClick={() => handleMsgResultClick(result)}
                        className="w-full flex flex-col gap-0.5 px-3 py-2 rounded-xl text-left transition-all duration-150"
                        onMouseEnter={e => { e.currentTarget.style.background = 'var(--surface-2)' }}
                        onMouseLeave={e => { e.currentTarget.style.background = 'transparent' }}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-medium truncate" style={{ color: 'var(--accent-hi)' }}>
                            {result.chat_name}
                          </span>
                          <span className="text-xs shrink-0" style={{ color: 'var(--text-3)', fontSize: 10 }}>
                            {new Date(result.created_at).toLocaleDateString(dateLocale, { month: 'short', day: 'numeric' })}
                          </span>
                        </div>
                        <p className="text-xs truncate" style={{ color: 'var(--text-2)', lineHeight: 1.4 }}>
                          <span style={{ color: 'var(--text-3)' }}>{result.sender_name}: </span>
                          <HighlightMatch text={getSnippet(result.content, search)} query={search} />
                        </p>
                      </button>
                    ))
                  )}
                </div>
              )}

              {/* Empty */}
              {!userSearchLoading && !msgSearchLoading && !channelSearchLoading && userSearchResults.length === 0 && filteredDialogs.length === 0 && msgSearchResults.length === 0 && discoverChannels.length === 0 && (
                <div className="flex flex-col items-center justify-center gap-2 py-8 text-center px-4">
                  <div className="w-9 h-9 rounded-xl flex items-center justify-center" style={{ background: 'var(--surface-2)' }}>
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="var(--text-3)" strokeWidth="1.5">
                      <path strokeLinecap="round" strokeLinejoin="round" d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
                    </svg>
                  </div>
                  <div>
                    <p style={{ color: 'var(--text-2)', fontSize: 13, fontWeight: 500 }}>{t('sidebar.noResults')}</p>
                    <p style={{ color: 'var(--text-3)', fontSize: 11, marginTop: 2 }}>
                      {t('sidebar.tryUsername')}
                    </p>
                  </div>
                </div>
              )}
            </>
          ) : (
            /* Normal mode: unified dialog list. Loading waits for BOTH
               sources because a channel-only first paint would hide
               chats and vice-versa. */
            (chatsLoading || channelsLoading) ? (
              <CenterSpinner />
            ) : filteredDialogs.length === 0 ? (
              <div className="flex flex-col items-center justify-center gap-3 py-8 text-center px-4">
                <div className="w-10 h-10 rounded-xl flex items-center justify-center" style={{ background: 'var(--surface-2)' }}>
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="var(--text-3)" strokeWidth="1.5">
                    <path strokeLinecap="round" strokeLinejoin="round" d="M8 12h.01M12 12h.01M16 12h.01M21 12c0 4.418-4.03 8-9 8a9.863 9.863 0 01-4.255-.949L3 20l1.395-3.72C3.512 15.042 3 13.574 3 12c0-4.418 4.03-8 9-8s9 3.582 9 8z" />
                  </svg>
                </div>
                <div>
                  <p style={{ color: 'var(--text-2)', fontSize: 13, fontWeight: 500 }}>
                    {activeFolderObj ? 'В этой папке пусто' : t('sidebar.noChatsYet')}
                  </p>
                  {activeFolderObj
                    ? (
                      <button
                        type="button"
                        onClick={() => openFolderEditor(activeFolderObj)}
                        style={{ color: 'var(--accent-hi)', fontSize: 12 }}
                        className="hover:underline"
                      >
                        Настроить папку
                      </button>
                    )
                    : (
                      <Link to="/create-chat" style={{ color: 'var(--accent-hi)', fontSize: 12 }} className="hover:underline">
                        {t('sidebar.startOne')}
                      </Link>
                    )
                  }
                </div>
              </div>
            ) : (() => {
              // Split pinned items off the top of the list. Pins now span
              // both chats AND channels (user_pins, migration 032). Saved
              // Messages is always first via is_self_chat — we exclude it
              // from the Reorder group so drag can't move it. Reorder.Item
              // values are composite `"${kind}-${id}"` strings so the drag
              // list can mix kinds without id collisions.
              const isPinnable  = (d) => !(d.kind === 'chat' && d.is_self_chat)
              const isPinned    = (d) => Number(d.pin_order) > 0
              const pinnedDialogs = filteredDialogs.filter(d => isPinnable(d) && isPinned(d))
              const unpinnedDialogs = filteredDialogs.filter(d => !(isPinnable(d) && isPinned(d)))
              const pinnedValues = pinnedDialogs.map(d => `${d.kind}-${d.id}`)

              return (
                <>
                  {/* Pinned section — drag-and-drop reorderable. Reorder.Group's
                      onReorder fires with the new array of composite values.
                      We split those back into {kind,id} pairs for the server. */}
                  {pinnedDialogs.length > 0 && (
                    <Reorder.Group
                      axis="y"
                      values={pinnedValues}
                      onReorder={handleReorderPinned}
                      className="flex flex-col gap-0.5"
                      as="div"
                    >
                      {pinnedDialogs.map(dialog => (
                        <Reorder.Item
                          key={`${dialog.kind}-${dialog.id}`}
                          value={`${dialog.kind}-${dialog.id}`}
                          as="div"
                          // Scale+shadow lift when the user grabs a row.
                          // dragElastic 0 keeps the drag strictly along
                          // the Y axis so cards don't fly sideways.
                          whileDrag={{
                            scale: 1.02,
                            zIndex: 5,
                            boxShadow: '0 16px 34px rgba(0,0,0,0.45), 0 0 0 1px rgba(91,124,246,0.35)',
                          }}
                          dragElastic={0.05}
                          style={{ position: 'relative', cursor: 'grab', touchAction: 'pan-y' }}
                        >
                          <DialogListItem
                            item={dialog}
                            onContextMenu={handleChatContextMenu}
                          />
                        </Reorder.Item>
                      ))}
                    </Reorder.Group>
                  )}

                  {/* Unpinned section — remains in AnimatePresence so incoming
                      messages + folder filters animate like before. Context
                      menu is live for both chats and channels now (the pin
                      toggle lives inside it). */}
                  <AnimatePresence initial={false}>
                    {unpinnedDialogs.map(dialog => (
                      <motion.div key={`${dialog.kind}-${dialog.id}`} layout transition={{ duration: 0.18, ease: 'easeOut' }}>
                        <DialogListItem
                          item={dialog}
                          onContextMenu={!(dialog.kind === 'chat' && dialog.is_self_chat)
                            ? handleChatContextMenu
                            : undefined}
                        />
                      </motion.div>
                    ))}
                  </AnimatePresence>
                </>
              )
            })()
          )}
        </div>
      </div>

      {/* Resizer — drag-handle for the desktop sidebar width. The base
          .chat-layout-resizer rule in index.css owns its display
          (none on mobile, block at md+) — the previous Tailwind
          `hidden md:block` was unreliable here because Tailwind v4
          missed the `md:block` extraction (it's the only md: variant
          in the project, and the class sits inside a template-literal
          expression). */}
      <div
        className={`chat-layout-resizer${isSidebarResizing ? ' is-active' : ''}`}
        onMouseDown={startSidebarResize}
        aria-hidden="true"
      />
    </aside>
  )

  /* ── Shared derived ─────────────────────────────────────────────────── */
  const hasDetailView  = !!(id || channelId)
  // Sticky mirrors of id / channelId / hasDetailView — they retain the last
  // truthy value for 320ms after the URL loses its param. Used ONLY for
  // rendering the sliding mobile pane content + mobile detail header, so
  // the chat's last frame stays visible for the full duration of the CSS
  // 300ms slide-out. The raw values still drive the `is-chat-open` class
  // toggle so the slide itself starts immediately when the user taps back.
  // `systemBackTick` flips when a system PWA edge-swipe pops history; while
  // it's truthy, the CSS slide is killed (no-slide on the track) so we
  // don't replay the OS-native gesture animation a second time.
  //
  // We ONLY bypass stickyHasDetailView, NOT stickyId / stickyChannelId.
  // stickyHasDetailView gates the visible mobile detail header above the
  // slide track — if that retained for 320ms, the user would see the chat
  // header floating over the chat list after the snap. The pane content
  // (gated by stickyId / stickyChannelId) sits inside the pane, which is
  // already snapped to translateX(100%) (off-screen) by no-slide, so
  // keeping it mounted for 320ms is invisible. Earlier we bypassed the
  // pane-content stickies too; the synchronous unmount of the heavy
  // message tree in the same paint as the snap caused a one-frame white
  // flash on mobile. Letting the unmount happen lazily (after the timer)
  // moves the work out of the critical paint cycle.
  const stickyId              = useStickyValue(id, 320)
  const stickyChannelId       = useStickyValue(channelId, 320)
  const stickyHasDetailView_v = useStickyValue(hasDetailView, 320)
  const stickyHasDetailView   = systemBackTick ? hasDetailView : stickyHasDetailView_v
  const chatDisplayName = channelId
    ? (activeChannel?.name || '')
    : activeChat
      ? (isSelfChat ? t('chat.savedMessages') : (activeChat.display_name || activeChat.name))
      : ''

  /* ── Unified return ──────────────────────────────────────────────────── */
  return (
    <>
      {/* Fullscreen video-note recorder. Mounted at the chat root so its
          fixed-positioned overlay paints above every other layer (chat list,
          detail header, mobile pane). Triggered by HoldToRecord through
          UnifiedComposer's onOpenFullscreenVideo. The recorder owns the
          camera + MediaRecorder lifecycle from open → onSend or onClose. */}
      <VideoMessageRecorder
        ref={recorderControlsRef}
        isOpen={videoRecorderOpen}
        holdMode={videoRecorderHoldMode}
        onClose={() => {
          setVideoRecorderOpen(false)
          // Reset holdMode so the next open (which may be a desktop
          // resize → tap-to-record click) starts in tap-mode unless
          // explicitly flipped on by the next openFullscreenVideo.
          setVideoRecorderHoldMode(false)
        }}
        onSend={(blob /*, durationSec */) => {
          // handleVideoNoteSend already does the optimistic temp-message,
          // FormData upload with derived MIME extension, and error
          // surfacing — reuse it as-is.
          handleVideoNoteSend(blob)
          setVideoRecorderOpen(false)
          setVideoRecorderHoldMode(false)
        }}
        maxDuration={60}
      />
      {/* ── Mobile list-view header — shared MobileAppBar ──
          Driven by stickyHasDetailView so the list-view header doesn't
          instantly pop in at t=0 of the exit slide while the pane is still
          covering it — both the detail header and the pane content stay
          rendered for the 320ms retain window, then swap in one step. */}
      {!stickyHasDetailView && (
        <MobileAppBar>
          <MobileProfileButton />
        </MobileAppBar>
      )}

      {/* ── Mobile detail-view header (back + chat name + menu) ──
          Skipped for channels: ChannelView renders its own single-row mobile
          header (back + info + chat + menu) so we don't stack two bars. */}
      {stickyHasDetailView && !stickyChannelId && (
      <div
        data-chat-top-overlay
        className="sm:hidden flex items-center gap-1 px-2 shrink-0"
        style={{
          // --safe-top-detail is zeroed out by index.css when MediaHeader is
          // visible above (it already clears the Dynamic Island there); falls
          height: 56,
          background: 'var(--surface-1)',
          borderBottom: '1px solid var(--border)',
          zIndex: 20,
        }}
      >
        <>
            {/* Back — pops the history entry instead of pushing a fresh
                /chats. Pushing turned the in-app back button into a stack
                builder: each chat→list→chat→list cycle left a dead /chats/X
                entry behind, so a PWA edge-swipe (which is just browser
                back) walked back into every chat the user had just exited.
                Using navigate(-1) keeps the stack flat. Falls back to a
                replacing /chats nav when there is no history to pop —
                e.g. cold-start landing directly on /chats/X via a
                notification tap or deep link. */}
            <button
              onClick={() => {
                if (window.history.state?.idx > 0) {
                  // Tag this as in-app so the popstate listener above
                  // keeps the slide animation. Without the tag, our own
                  // tap would be misread as a system swipe and snap.
                  markInAppBack()
                  navigate(-1)
                } else {
                  navigate('/chats', { replace: true })
                }
              }}
              className="flex items-center justify-center rounded-xl active:scale-90 transition-transform shrink-0"
              style={{ width: 44, height: 44, color: 'var(--accent-hi)' }}
            >
              <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
                <path strokeLinecap="round" strokeLinejoin="round" d="M15 19l-7-7 7-7" />
              </svg>
            </button>

            {/* Avatar + name — tappable in DM chats to open UserInfoModal */}
            {(activeChat || activeChannel) && (
              <div
                className="flex items-center gap-2.5 flex-1 min-w-0"
                onClick={() => isDmChat && blockStatus.otherUserId && setShowUserInfoModal(true)}
                style={{ cursor: isDmChat ? 'pointer' : 'default', WebkitTapHighlightColor: 'transparent' }}
              >
                {isSelfChat ? (
                  <div className="w-9 h-9 rounded-full flex items-center justify-center shrink-0" style={{ background: 'var(--accent)' }}>
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="white" strokeWidth="2">
                      <path strokeLinecap="round" strokeLinejoin="round" d="M5 5a2 2 0 012-2h10a2 2 0 012 2v16l-7-3.5L5 21V5z" />
                    </svg>
                  </div>
                ) : (
                  <div
                    className={`w-9 h-9 rounded-full flex items-center justify-center text-white font-semibold shrink-0 overflow-hidden ${avatarClass(chatDisplayName)}`}
                    style={{ fontSize: 12 }}
                  >
                    {(() => {
                      const rawPhoto = activeChat
                        ? (activeChat.display_photo !== undefined ? activeChat.display_photo : activeChat.photo_url)
                        : activeChannel?.avatar_url
                      const photo = (activeChat?.is_dm && blockStatus.theyBlockedMe) ? null : resolveAvatarUrl(rawPhoto)
                      // NOT lazy: the chat header mounts the instant
                      // `activeChat` hydrates from the cached chats[]
                      // array. `lazy` defers the paint by a frame after
                      // mount even on a cache hit, which reads as an
                      // avatar "pop-in" when navigating into a chat.
                      // `fetchPriority="high"` tells the browser to
                      // serve this from the disk/memory cache ahead of
                      // any in-flight bubble images.
                      return photo
                        ? <img
                            src={photo}
                            alt=""
                            decoding="async"
                            fetchPriority="high"
                            width={36}
                            height={36}
                            className="w-full h-full object-cover"
                          />
                        : getInitials(chatDisplayName)
                    })()}
                  </div>
                )}
                <div className="min-w-0 flex-1">
                  <p
                    className="font-semibold truncate flex items-center gap-1.5"
                    style={{
                      color: 'var(--text-1)',
                      fontSize: 'var(--fs-header-name)',
                      fontFamily: 'var(--font-display)',
                      lineHeight: 1.2,
                      letterSpacing: '-0.01em',
                    }}
                  >
                    {chatDisplayName}
                    {activeChat && !activeChat.is_dm && !isSelfChat && activeChat.is_private && (
                      <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" style={{ flexShrink: 0, opacity: 0.55 }}>
                        <rect x="3" y="11" width="18" height="11" rx="2" ry="2"/><path d="M7 11V7a5 5 0 0110 0v4"/>
                      </svg>
                    )}
                  </p>
                  {activeChat && !isSelfChat && (
                    <p
                      className="truncate"
                      style={{
                        fontSize: 'var(--fs-header-status)',
                        lineHeight: 1.25,
                        marginTop: 1,
                        color: othersTyping.length > 0 ? 'var(--accent-hi)' : isGroupChat ? 'var(--text-3)' : isOnline ? 'var(--online)' : 'var(--text-3)',
                      }}
                    >
                      {othersTyping.length > 0
                        ? t('chat.typing')
                        : isGroupChat
                          ? t('chat.member', { count: memberCount })
                          : blockStatus.theyBlockedMe
                            ? t('chat.lastSeenLongAgo')
                            : isOnline ? t('chat.online') : t('chat.offline')}
                    </p>
                  )}
                </div>
              </div>
            )}
            {!(activeChat || activeChannel) && <div className="flex-1" />}

            {/* Search and Calendar buttons — moved into the three-dots
                menu below on mobile to declutter the header. The
                three-dots button is now the single trailing affordance
                so the chat name + status get more horizontal room
                before truncating. */}


            {/* Three-dots menu — chats only, not self-chat */}
            {id && !isSelfChat && (
              <div className="relative shrink-0">
                <button
                  onClick={() => setShowMobileMenu(v => !v)}
                  className="flex items-center justify-center rounded-xl active:scale-90 transition-transform"
                  style={{ width: 44, height: 44, color: 'var(--text-2)' }}
                >
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="none">
                    <circle cx="12" cy="5"  r="1.5" fill="currentColor" />
                    <circle cx="12" cy="12" r="1.5" fill="currentColor" />
                    <circle cx="12" cy="19" r="1.5" fill="currentColor" />
                  </svg>
                </button>
                {showMobileMenu && (
                  <>
                    <div className="fixed inset-0 z-40" onClick={() => { setShowMobileMenu(false); setShowMuteMenu(false) }} />
                    <div
                      className="absolute right-0 top-full mt-1 rounded-xl overflow-hidden z-50 flex flex-col"
                      style={{ minWidth: 172, background: 'var(--surface-2)', border: '1px solid var(--border-md)', boxShadow: 'var(--shadow-lg)' }}
                    >
                      {/* Search-in-chat — moved here from the header
                          standalone button. First in the menu so it's
                          the most reachable item. */}
                      {id && (
                        <button
                          onClick={() => { setShowMobileMenu(false); setInChatSearch(v => !v) }}
                          className="flex items-center gap-3 px-4 text-left text-sm w-full transition-colors"
                          style={{ color: 'var(--text-1)', height: 46, background: 'transparent' }}
                          onTouchStart={e => e.currentTarget.style.background = 'var(--surface-3)'}
                          onTouchEnd={e => e.currentTarget.style.background = 'transparent'}
                          onMouseEnter={e => e.currentTarget.style.background = 'var(--surface-3)'}
                          onMouseLeave={e => e.currentTarget.style.background = 'transparent'}
                        >
                          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                            <circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/>
                          </svg>
                          {t('chat.searchInChat')}
                        </button>
                      )}
                      {/* Activity calendar — same move. Hidden in
                          self-chat (the original button was too) and
                          DMs would still have access via the existing
                          gated-by-id check. */}
                      {id && !isSelfChat && (
                        <button
                          onClick={() => { setShowMobileMenu(false); setShowActivityCalendar(v => !v) }}
                          className="flex items-center gap-3 px-4 text-left text-sm w-full transition-colors"
                          style={{ color: 'var(--text-1)', height: 46, background: 'transparent' }}
                          onTouchStart={e => e.currentTarget.style.background = 'var(--surface-3)'}
                          onTouchEnd={e => e.currentTarget.style.background = 'transparent'}
                          onMouseEnter={e => e.currentTarget.style.background = 'var(--surface-3)'}
                          onMouseLeave={e => e.currentTarget.style.background = 'transparent'}
                        >
                          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75">
                            <rect x="3" y="4" width="18" height="18" rx="2" ry="2" strokeLinecap="round" strokeLinejoin="round" />
                            <line x1="16" y1="2" x2="16" y2="6" strokeLinecap="round" />
                            <line x1="8"  y1="2" x2="8"  y2="6" strokeLinecap="round" />
                            <line x1="3"  y1="10" x2="21" y2="10" strokeLinecap="round" />
                          </svg>
                          {t('chat.activityCalendar')}
                        </button>
                      )}
                      {!activeChat?.is_dm && (
                        <button
                          onClick={() => { setShowMobileMenu(false); setShowMembersModal(true) }}
                          className="flex items-center gap-3 px-4 text-left text-sm w-full transition-colors"
                          style={{ color: 'var(--text-1)', height: 46, background: 'transparent' }}
                          onTouchStart={e => e.currentTarget.style.background = 'var(--surface-3)'}
                          onTouchEnd={e => e.currentTarget.style.background = 'transparent'}
                          onMouseEnter={e => e.currentTarget.style.background = 'var(--surface-3)'}
                          onMouseLeave={e => e.currentTarget.style.background = 'transparent'}
                        >
                          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75">
                            <path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/>
                            <path d="M23 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/>
                          </svg>
                          {t('chat.viewMembers')}
                        </button>
                      )}
                      {!activeChat?.is_dm && (!activeChat?.is_private || isOwner) && (
                        <button
                          onClick={() => { setShowMobileMenu(false); setShowMembersModal(true) }}
                          className="flex items-center gap-3 px-4 text-left text-sm w-full transition-colors"
                          style={{ color: 'var(--text-1)', height: 46, background: 'transparent' }}
                          onTouchStart={e => e.currentTarget.style.background = 'var(--surface-3)'}
                          onTouchEnd={e => e.currentTarget.style.background = 'transparent'}
                          onMouseEnter={e => e.currentTarget.style.background = 'var(--surface-3)'}
                          onMouseLeave={e => e.currentTarget.style.background = 'transparent'}
                        >
                          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
                            <path d="M16 21v-2a4 4 0 00-4-4H6a4 4 0 00-4 4v2"/><circle cx="9" cy="7" r="4"/><line x1="19" y1="8" x2="19" y2="14"/><line x1="22" y1="11" x2="16" y2="11"/>
                          </svg>
                          {t('members.addMember')}
                        </button>
                      )}
                      {!activeChat?.is_dm && !isSelfChat && (
                        <button
                          onClick={() => { setShowMobileMenu(false); setShowCreatePollModal(true) }}
                          disabled={isInputMuted}
                          className="flex items-center gap-3 px-4 text-left text-sm w-full transition-colors disabled:opacity-40"
                          style={{ color: 'var(--text-1)', height: 46, background: 'transparent' }}
                          onTouchStart={e => { if (!isInputMuted) e.currentTarget.style.background = 'var(--surface-3)' }}
                          onTouchEnd={e => e.currentTarget.style.background = 'transparent'}
                          onMouseEnter={e => { if (!isInputMuted) e.currentTarget.style.background = 'var(--surface-3)' }}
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
                      {activeChat?.is_dm && (
                        <button
                          onClick={() => { setShowMobileMenu(false); blockStatus.iBlockedThem ? handleUnblockUser() : handleBlockUser() }}
                          disabled={blockLoading}
                          className="flex items-center gap-3 px-4 text-left text-sm w-full transition-colors disabled:opacity-40"
                          style={{ color: blockStatus.iBlockedThem ? 'var(--online)' : 'var(--danger, #F87171)', height: 46, background: 'transparent' }}
                          onTouchStart={e => e.currentTarget.style.background = 'var(--surface-3)'}
                          onTouchEnd={e => e.currentTarget.style.background = 'transparent'}
                          onMouseEnter={e => e.currentTarget.style.background = 'var(--surface-3)'}
                          onMouseLeave={e => e.currentTarget.style.background = 'transparent'}
                        >
                          {blockStatus.iBlockedThem ? (
                            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
                              <rect x="3" y="11" width="18" height="11" rx="2" ry="2"/><path d="M7 11V7a5 5 0 0 1 9.9-1"/>
                            </svg>
                          ) : (
                            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
                              <rect x="3" y="11" width="18" height="11" rx="2" ry="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/>
                            </svg>
                          )}
                          {blockStatus.iBlockedThem ? t('chat.unblockUser') : t('chat.blockUser')}
                        </button>
                      )}
                      {!activeChat?.is_dm && !isSelfChat && (
                        <Link
                          to={`/chats/${id}/edit`}
                          onClick={() => setShowMobileMenu(false)}
                          className="flex items-center gap-3 px-4 text-sm w-full transition-colors"
                          style={{ color: 'var(--text-1)', height: 46, background: 'transparent' }}
                          onTouchStart={e => e.currentTarget.style.background = 'var(--surface-3)'}
                          onTouchEnd={e => e.currentTarget.style.background = 'transparent'}
                          onMouseEnter={e => e.currentTarget.style.background = 'var(--surface-3)'}
                          onMouseLeave={e => e.currentTarget.style.background = 'transparent'}
                        >
                          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75">
                            <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/>
                            <path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/>
                          </svg>
                          {t('chat.editChat')}
                        </Link>
                      )}
                      {/* ── Mute / duration picker ── */}
                      {!isSelfChat && !showMuteMenu && (
                        <button
                          onClick={() => setShowMuteMenu(true)}
                          className="flex items-center gap-3 px-4 text-left text-sm w-full transition-colors"
                          style={{ color: 'var(--text-1)', height: 46, background: 'transparent' }}
                          onTouchStart={e => e.currentTarget.style.background = 'var(--surface-3)'}
                          onTouchEnd={e => e.currentTarget.style.background = 'transparent'}
                          onMouseEnter={e => e.currentTarget.style.background = 'var(--surface-3)'}
                          onMouseLeave={e => e.currentTarget.style.background = 'transparent'}
                        >
                          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
                            <path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"/>
                            <path d="M13.73 21a2 2 0 0 1-3.46 0"/>
                            {activeChat?.my_muted_until && new Date(activeChat.my_muted_until) > new Date() && (
                              <line x1="1" y1="1" x2="23" y2="23"/>
                            )}
                          </svg>
                          {activeChat?.my_muted_until && new Date(activeChat.my_muted_until) > new Date()
                            ? t('chat.unmute') : t('chat.mute')}
                        </button>
                      )}
                      {!isSelfChat && showMuteMenu && (
                        <>
                          <button
                            onClick={() => setShowMuteMenu(false)}
                            className="flex items-center gap-2 px-4 text-xs w-full"
                            style={{ color: 'var(--text-3)', height: 36, background: 'transparent' }}
                          >
                            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M15 18l-6-6 6-6"/></svg>
                            {t('chat.muteFor')}
                          </button>
                          {[
                            { label: t('chat.muteFor30m'), minutes: 30 },
                            { label: t('chat.muteFor1h'),  minutes: 60 },
                            { label: t('chat.muteFor8h'),  minutes: 480 },
                            { label: t('chat.muteFor24h'), minutes: 1440 },
                            { label: t('chat.muteForever'),minutes: -1 },
                            ...(activeChat?.my_muted_until && new Date(activeChat.my_muted_until) > new Date()
                              ? [{ label: t('chat.unmute'), minutes: 0 }] : []),
                          ].map(({ label, minutes }) => (
                            <button
                              key={minutes}
                              onClick={async () => {
                                setShowMobileMenu(false)
                                setShowMuteMenu(false)
                                try {
                                  const res = await apiMuteChat(id, minutes)
                                  const muted_until = res.data.data.muted_until
                                  setChats(prev => prev.map(c =>
                                    String(c.id) === String(id) ? { ...c, my_muted_until: muted_until } : c
                                  ))
                                } catch {}
                              }}
                              className="flex items-center gap-3 px-4 text-left text-sm w-full transition-colors"
                              style={{ color: minutes === 0 ? 'var(--online)' : 'var(--text-1)', height: 42, background: 'transparent' }}
                              onTouchStart={e => e.currentTarget.style.background = 'var(--surface-3)'}
                              onTouchEnd={e => e.currentTarget.style.background = 'transparent'}
                              onMouseEnter={e => e.currentTarget.style.background = 'var(--surface-3)'}
                              onMouseLeave={e => e.currentTarget.style.background = 'transparent'}
                            >
                              {label}
                            </button>
                          ))}
                        </>
                      )}
                      <button
                        onClick={() => { setShowMobileMenu(false); setShowMuteMenu(false); setModalTargetChatId(id); setDeleteModal(canDeleteChat ? 'delete' : 'leave') }}
                        className="flex items-center gap-3 px-4 text-left text-sm w-full transition-colors"
                        style={{ color: canDeleteChat ? '#ef4444' : '#f97316', height: 46, background: 'transparent' }}
                        onTouchStart={e => e.currentTarget.style.background = 'var(--surface-3)'}
                        onTouchEnd={e => e.currentTarget.style.background = 'transparent'}
                        onMouseEnter={e => e.currentTarget.style.background = 'var(--surface-3)'}
                        onMouseLeave={e => e.currentTarget.style.background = 'transparent'}
                      >
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
                          {canDeleteChat
                            ? <><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14H6L5 6"/><path d="M10 11v6"/><path d="M14 11v6"/><path d="M9 6V4h6v2"/></>
                            : <path d="M17 16l4-4m0 0l-4-4m4 4H7m6 4v1a3 3 0 01-3 3H6a3 3 0 01-3-3V7a3 3 0 013-3h4a3 3 0 013 3v1"/>}
                        </svg>
                        {isDmChat ? t('chat.deleteForEveryone', { defaultValue: 'Delete for Everyone' }) : (canDeleteChat ? t('chat.deleteGroup', { defaultValue: 'Delete Group' }) : t('chat.leaveGroup', { defaultValue: 'Leave Group' }))}
                      </button>
                    </div>
                  </>
                )}
              </div>
            )}
          </>
      </div>
      )}

      {/* ── Slide layout ── */}
      <div
        className={`chat-layout-track flex-1${hasDetailView ? ' is-chat-open' : ''}${systemBackTick ? ' no-slide' : ''}`}
        style={{ minHeight: 0 }}
      >
        {/* Sidebar (CSS class controls width + slide) */}
        {Sidebar}

        {/* Main pane —
            Conditional uses the sticky mirrors so the last-rendered chat /
            channel stays mounted for 320ms after the URL drops its param.
            Combined with the CSS 300ms slide-out, content rides with the
            pane as it animates instead of disappearing the instant React
            sees the new URL (the "jerky double exit" bug). `activeChat`
            and `messages` state are intentionally NOT wiped on
            id→undefined in the load-messages effect, so the retained
            mount has real data to render during the slide. */}
        <div className="chat-layout-pane">
          {stickyChannelId ? (
            <ChannelView
              channelId={stickyChannelId}
              socket={socketRef.current}
              onSubscriptionChange={reloadChannels}
              isMuted={isMuted}
              chats={chats}
            />
          ) : stickyId ? (
            <main className="flex-1 flex flex-col overflow-hidden" style={{ minWidth: 0 }}>

              {/* ── Desktop top bar (hidden on mobile — contextual header above replaces it) ── */}
              <div
                className="hidden sm:flex items-center justify-between px-5 shrink-0 glass"
                // position: relative so the inline z-index actually applies — without
                // it, the static-flow header was painted BEFORE later siblings (the
                // pinned banner, in-chat search bar) in DOM order, leaving the bell's
                // dropdown menu hidden behind whichever banner was visible. With
                // position + z-index 20, the header (and its descendant absolute
                // menus) paint above sibling banners that have no positioning.
                // Height bumped 52→56 to match Telegram's chat header — the
                // larger --fs-header-name needs the extra room without crowding
                // the status line.
                style={{ height: 56, borderBottom: '1px solid var(--border)', position: 'relative', zIndex: 20 }}
              >
                {activeChat ? (
                  <div className="flex items-center gap-3 flex-1 min-w-0">
                    {isSelfChat ? (
                      <div
                        className="rounded-full flex items-center justify-center shrink-0"
                        style={{ background: 'var(--accent)', width: 'var(--avatar-header)', height: 'var(--avatar-header)' }}
                      >
                        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="white" strokeWidth="2">
                          <path strokeLinecap="round" strokeLinejoin="round" d="M5 5a2 2 0 012-2h10a2 2 0 012 2v16l-7-3.5L5 21V5z" />
                        </svg>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => isDmChat && blockStatus.otherUserId && setShowUserInfoModal(true)}
                        className={`rounded-full flex items-center justify-center text-white font-semibold shrink-0 overflow-hidden ${avatarClass(activeChat.display_name || activeChat.name)}`}
                        style={{ width: 'var(--avatar-header)', height: 'var(--avatar-header)', fontSize: 12, border: 'none', padding: 0, cursor: isDmChat ? 'pointer' : 'default', transition: 'opacity 0.15s' }}
                        onMouseEnter={e => { if (isDmChat) e.currentTarget.style.opacity = '0.82' }}
                        onMouseLeave={e => { e.currentTarget.style.opacity = '1' }}
                      >
                        {(() => {
                          const rawPhoto = activeChat.display_photo !== undefined ? activeChat.display_photo : activeChat.photo_url
                          const photo = blockStatus.theyBlockedMe ? null : resolveAvatarUrl(rawPhoto)
                          return photo
                            ? <img src={photo} alt="" loading="lazy" decoding="async" className="w-full h-full object-cover" />
                            : getInitials(activeChat.display_name || activeChat.name)
                        })()}
                      </button>
                    )}
                    <div className="min-w-0">
                      {isSelfChat ? (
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
                          {t('chat.savedMessages')}
                        </p>
                      ) : activeChat.is_dm ? (
                        <button
                          onClick={() => blockStatus.otherUserId && setShowUserInfoModal(true)}
                          className="font-semibold truncate text-left w-full flex items-center gap-1.5 transition-colors"
                          style={{
                            color: 'var(--text-1)',
                            fontSize: 'var(--fs-header-name)',
                            fontFamily: 'var(--font-display)',
                            lineHeight: 1.2,
                            letterSpacing: '-0.01em',
                            background: 'none', border: 'none', padding: 0, cursor: 'pointer',
                          }}
                          onMouseEnter={e => { e.currentTarget.style.color = 'var(--accent-hi)' }}
                          onMouseLeave={e => { e.currentTarget.style.color = 'var(--text-1)' }}
                          title="Информация о пользователе"
                        >
                          {activeChat.display_name || activeChat.name}
                        </button>
                      ) : (
                        <button
                          onClick={() => setShowMembersModal(true)}
                          className="font-semibold truncate text-left w-full flex items-center gap-1.5 transition-colors"
                          style={{
                            color: 'var(--text-1)',
                            fontSize: 'var(--fs-header-name)',
                            fontFamily: 'var(--font-display)',
                            lineHeight: 1.2,
                            letterSpacing: '-0.01em',
                            background: 'none', border: 'none', padding: 0, cursor: 'pointer',
                          }}
                          onMouseEnter={e => { e.currentTarget.style.color = 'var(--accent-hi)' }}
                          onMouseLeave={e => { e.currentTarget.style.color = 'var(--text-1)' }}
                          title={t('chat.viewMembers')}
                        >
                          {activeChat.display_name || activeChat.name}
                          {activeChat.is_private && (
                            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" style={{ flexShrink: 0, opacity: 0.6 }}>
                              <rect x="3" y="11" width="18" height="11" rx="2" ry="2"/><path d="M7 11V7a5 5 0 0110 0v4"/>
                            </svg>
                          )}
                        </button>
                      )}
                      {!isSelfChat && (
                        <p
                          className="flex items-center gap-1"
                          style={{
                            fontSize: 'var(--fs-header-status)',
                            lineHeight: 1.25,
                            marginTop: 1,
                            color: othersTyping.length > 0 ? 'var(--accent-hi)' : isGroupChat ? 'var(--text-3)' : (blockStatus.theyBlockedMe || isOnline) ? (blockStatus.theyBlockedMe ? 'var(--text-3)' : 'var(--online)') : 'var(--text-3)',
                          }}
                        >
                          {isGroupChat && othersTyping.length === 0 && (
                            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                              <path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" /><circle cx="9" cy="7" r="4" />
                              <path d="M23 21v-2a4 4 0 0 0-3-3.87" /><path d="M16 3.13a4 4 0 0 1 0 7.75" />
                            </svg>
                          )}
                          {othersTyping.length > 0
                            ? t('chat.typing')
                            : isGroupChat
                              ? t('chat.member', { count: memberCount })
                              : blockStatus.theyBlockedMe
                                ? t('chat.lastSeenLongAgo')
                                : isOnline ? t('chat.online') : t('chat.offline')}
                        </p>
                      )}
                    </div>
                  </div>
                ) : <div className="flex-1" />}
                {!isSelfChat && (
                  <div className="flex items-center gap-1 shrink-0">
                    {/* Block / Unblock — DMs only */}
                    {activeChat?.is_dm && (
                      <button
                        onClick={blockStatus.iBlockedThem ? handleUnblockUser : handleBlockUser}
                        disabled={blockLoading}
                        className="w-8 h-8 rounded-lg flex items-center justify-center transition-colors disabled:opacity-40"
                        style={{ color: blockStatus.iBlockedThem ? 'var(--danger, #F87171)' : 'var(--text-3)' }}
                        onMouseEnter={e => { e.currentTarget.style.background = 'var(--surface-2)'; e.currentTarget.style.color = blockStatus.iBlockedThem ? 'var(--online)' : 'var(--danger, #F87171)' }}
                        onMouseLeave={e => { e.currentTarget.style.background = 'transparent'; e.currentTarget.style.color = blockStatus.iBlockedThem ? 'var(--danger, #F87171)' : 'var(--text-3)' }}
                        title={blockStatus.iBlockedThem ? t('chat.unblockUser') : t('chat.blockUser')}
                      >
                        {blockStatus.iBlockedThem ? (
                          /* unlock icon */
                          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
                            <rect x="3" y="11" width="18" height="11" rx="2" ry="2"/>
                            <path d="M7 11V7a5 5 0 0 1 9.9-1"/>
                          </svg>
                        ) : (
                          /* lock icon */
                          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
                            <rect x="3" y="11" width="18" height="11" rx="2" ry="2"/>
                            <path d="M7 11V7a5 5 0 0 1 10 0v4"/>
                          </svg>
                        )}
                      </button>
                    )}
                    {/* In-chat search */}
                    <button
                      onClick={() => setInChatSearch(v => !v)}
                      className="w-8 h-8 rounded-lg flex items-center justify-center transition-colors"
                      style={{ color: inChatSearch ? 'var(--accent-hi)' : 'var(--text-3)', background: inChatSearch ? 'var(--accent-lo)' : 'transparent' }}
                      onMouseEnter={e => { if (!inChatSearch) { e.currentTarget.style.background = 'var(--surface-2)'; e.currentTarget.style.color = 'var(--text-1)' } }}
                      onMouseLeave={e => { if (!inChatSearch) { e.currentTarget.style.background = 'transparent'; e.currentTarget.style.color = 'var(--text-3)' } }}
                      title="Search in chat"
                    >
                      <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
                        <circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/>
                      </svg>
                    </button>
                    {/* Calendar / Activity */}
                    <button
                      onClick={() => setShowActivityCalendar(v => !v)}
                      className="w-8 h-8 rounded-lg flex items-center justify-center transition-colors"
                      style={{ color: showActivityCalendar ? 'var(--accent-hi)' : 'var(--text-3)', background: showActivityCalendar ? 'var(--accent-lo)' : 'transparent' }}
                      onMouseEnter={e => { if (!showActivityCalendar) { e.currentTarget.style.background = 'var(--surface-2)'; e.currentTarget.style.color = 'var(--text-1)' } }}
                      onMouseLeave={e => { if (!showActivityCalendar) { e.currentTarget.style.background = 'transparent'; e.currentTarget.style.color = 'var(--text-3)' } }}
                      title="Activity calendar"
                    >
                      <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75">
                        <rect x="3" y="4" width="18" height="18" rx="2" ry="2" strokeLinecap="round" strokeLinejoin="round" />
                        <line x1="16" y1="2" x2="16" y2="6" strokeLinecap="round" />
                        <line x1="8"  y1="2" x2="8"  y2="6" strokeLinecap="round" />
                        <line x1="3"  y1="10" x2="21" y2="10" strokeLinecap="round" />
                      </svg>
                    </button>
                    {/* Bell / mute — desktop only */}
                    <div className="relative">
                      <button
                        onClick={() => setShowMutePicker(v => !v)}
                        className="w-8 h-8 rounded-lg flex items-center justify-center transition-colors"
                        style={{ color: isNotifMuted ? 'var(--accent-hi)' : 'var(--text-3)', background: isNotifMuted ? 'var(--accent-lo)' : 'transparent' }}
                        onMouseEnter={e => { e.currentTarget.style.background = 'var(--surface-2)'; e.currentTarget.style.color = 'var(--text-1)' }}
                        onMouseLeave={e => { e.currentTarget.style.background = isNotifMuted ? 'var(--accent-lo)' : 'transparent'; e.currentTarget.style.color = isNotifMuted ? 'var(--accent-hi)' : 'var(--text-3)' }}
                        title={isNotifMuted ? t('chat.unmuteNotifications') : t('chat.muteNotifications')}
                      >
                        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
                          <path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"/>
                          <path d="M13.73 21a2 2 0 0 1-3.46 0"/>
                          {isNotifMuted && <line x1="1" y1="1" x2="23" y2="23"/>}
                        </svg>
                      </button>
                      {showMutePicker && (
                        <>
                          <div className="fixed inset-0 z-40" onClick={() => setShowMutePicker(false)} />
                          <div
                            className="absolute right-0 top-full mt-1 rounded-xl overflow-hidden z-50 flex flex-col"
                            style={{ minWidth: 176, background: 'var(--surface-2)', border: '1px solid var(--border-md)', boxShadow: 'var(--shadow-lg)' }}
                          >
                            <div className="px-4 flex items-center" style={{ height: 36, fontSize: 11, color: 'var(--text-3)', fontWeight: 600, letterSpacing: '0.06em', textTransform: 'uppercase', fontFamily: 'var(--font-ui)' }}>
                              {t('chat.muteFor')}
                            </div>
                            {[
                              { label: t('chat.muteFor30m'), minutes: 30   },
                              { label: t('chat.muteFor1h'),  minutes: 60   },
                              { label: t('chat.muteFor8h'),  minutes: 480  },
                              { label: t('chat.muteFor24h'), minutes: 1440 },
                              { label: t('chat.muteForever'),minutes: -1   },
                              ...(isNotifMuted ? [{ label: t('chat.unmute'), minutes: 0 }] : []),
                            ].map(({ label, minutes }) => (
                              <button
                                key={minutes}
                                onClick={async () => {
                                  setShowMutePicker(false)
                                  try {
                                    const res = await apiMuteChat(id, minutes)
                                    const muted_until = res.data.data.muted_until
                                    setChats(prev => prev.map(c =>
                                      String(c.id) === String(id) ? { ...c, my_muted_until: muted_until } : c
                                    ))
                                  } catch {}
                                }}
                                className="flex items-center gap-3 px-4 text-left text-sm w-full transition-colors"
                                style={{ color: minutes === 0 ? 'var(--online)' : 'var(--text-1)', height: 42, background: 'transparent', fontFamily: 'var(--font-ui)' }}
                                onMouseEnter={e => e.currentTarget.style.background = 'var(--surface-3)'}
                                onMouseLeave={e => e.currentTarget.style.background = 'transparent'}
                              >
                                {label}
                              </button>
                            ))}
                          </div>
                        </>
                      )}
                    </div>
                    {/* Create Poll — group chats only */}
                    {!activeChat?.is_dm && !isSelfChat && (
                      <button
                        onClick={() => setShowCreatePollModal(true)}
                        disabled={isInputMuted}
                        className="w-8 h-8 rounded-lg flex items-center justify-center transition-colors disabled:opacity-40"
                        style={{ color: 'var(--text-3)' }}
                        onMouseEnter={e => { if (!isInputMuted) { e.currentTarget.style.background = 'var(--surface-2)'; e.currentTarget.style.color = 'var(--accent)' } }}
                        onMouseLeave={e => { e.currentTarget.style.background = 'transparent'; e.currentTarget.style.color = 'var(--text-3)' }}
                        title={t('poll.createPollTooltip')}
                      >
                        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
                          <line x1="18" y1="20" x2="18" y2="10"/>
                          <line x1="12" y1="20" x2="12" y2="4"/>
                          <line x1="6"  y1="20" x2="6"  y2="14"/>
                        </svg>
                      </button>
                    )}
                    {/* Add Member — group chats, respects privacy */}
                    {!activeChat?.is_dm && !isSelfChat && (!activeChat?.is_private || isOwner) && (
                      <button
                        onClick={() => setShowMembersModal(true)}
                        className="w-8 h-8 rounded-lg flex items-center justify-center transition-colors"
                        style={{ color: 'var(--text-3)' }}
                        onMouseEnter={e => { e.currentTarget.style.background = 'var(--surface-2)'; e.currentTarget.style.color = 'var(--text-1)' }}
                        onMouseLeave={e => { e.currentTarget.style.background = 'transparent'; e.currentTarget.style.color = 'var(--text-3)' }}
                        title={t('members.addMember')}
                      >
                        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
                          <path d="M16 21v-2a4 4 0 00-4-4H6a4 4 0 00-4 4v2"/><circle cx="9" cy="7" r="4"/><line x1="19" y1="8" x2="19" y2="14"/><line x1="22" y1="11" x2="16" y2="11"/>
                        </svg>
                      </button>
                    )}
                    {!activeChat?.is_dm && !isSelfChat && (
                      <Link
                        to={`/chats/${id}/edit`}
                        className="w-8 h-8 rounded-lg flex items-center justify-center transition-colors"
                        style={{ color: 'var(--text-3)' }}
                        onMouseEnter={e => { e.currentTarget.style.background = 'var(--surface-2)'; e.currentTarget.style.color = 'var(--text-1)' }}
                        onMouseLeave={e => { e.currentTarget.style.background = 'transparent'; e.currentTarget.style.color = 'var(--text-3)' }}
                        title={t('chat.editChat')}
                      >
                        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75">
                          <path strokeLinecap="round" strokeLinejoin="round" d="M10.325 4.317c.426-1.756 2.924-1.756 3.35 0a1.724 1.724 0 002.573 1.066c1.543-.94 3.31.826 2.37 2.37a1.724 1.724 0 001.065 2.572c1.756.426 1.756 2.924 0 3.35a1.724 1.724 0 00-1.066 2.573c.94 1.543-.826 3.31-2.37 2.37a1.724 1.724 0 00-2.572 1.065c-.426 1.756-2.924 1.756-3.35 0a1.724 1.724 0 00-2.573-1.066c-1.543.94-3.31-.826-2.37-2.37a1.724 1.724 0 00-1.065-2.572c-1.756-.426-1.756-2.924 0-3.35a1.724 1.724 0 001.066-2.573c-.94-1.543.826-3.31 2.37-2.37.996.608 2.296.07 2.572-1.065z" />
                          <path strokeLinecap="round" strokeLinejoin="round" d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
                        </svg>
                      </Link>
                    )}
                    <button
                      onClick={() => { setModalTargetChatId(id); setDeleteModal(canDeleteChat ? 'delete' : 'leave') }}
                      className="w-8 h-8 rounded-lg flex items-center justify-center transition-colors"
                      style={{ color: 'var(--text-3)' }}
                      onMouseEnter={e => { e.currentTarget.style.background = 'var(--surface-2)'; e.currentTarget.style.color = canDeleteChat ? '#ef4444' : '#f97316' }}
                      onMouseLeave={e => { e.currentTarget.style.background = 'transparent'; e.currentTarget.style.color = 'var(--text-3)' }}
                      title={isDmChat ? t('chat.deleteForEveryone', { defaultValue: 'Delete for Everyone' }) : (canDeleteChat ? t('chat.deleteGroup', { defaultValue: 'Delete Group' }) : t('chat.leaveGroup', { defaultValue: 'Leave Group' }))}
                    >
                      <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
                        <polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14H6L5 6"/><path d="M10 11v6"/><path d="M14 11v6"/><path d="M9 6V4h6v2"/>
                      </svg>
                    </button>
                  </div>
                )}
              </div>

              {/* ── In-chat search bar + results ── */}
              {inChatSearch && (
                <div className="shrink-0 flex flex-col" style={{ borderBottom: '1px solid var(--border)', background: 'var(--surface-1)', zIndex: 15 }}>
                  <div className="flex items-center gap-2 px-3 py-2">
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="var(--text-3)" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="shrink-0">
                      <circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/>
                    </svg>
                    <input
                      autoFocus
                      value={inChatQuery}
                      onChange={e => setInChatQuery(e.target.value)}
                      onKeyDown={e => e.key === 'Escape' && (setInChatSearch(false), setInChatQuery(''), setInChatResults([]))}
                      placeholder="Search in chat…"
                      className="flex-1 bg-transparent outline-none text-sm"
                      style={{ color: 'var(--text-1)', fontFamily: 'var(--font-ui)' }}
                    />
                    {inChatLoading && (
                      <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="var(--text-3)" strokeWidth="2" className="animate-spin shrink-0">
                        <path d="M21 12a9 9 0 00-9-9" strokeLinecap="round"/>
                      </svg>
                    )}
                    {inChatQuery && !inChatLoading && (
                      <span style={{ fontSize: 11, color: 'var(--text-3)', whiteSpace: 'nowrap' }}>
                        {inChatResults.length} results
                      </span>
                    )}
                    <button onClick={() => { setInChatSearch(false); setInChatQuery(''); setInChatResults([]) }}
                      className="shrink-0 w-5 h-5 flex items-center justify-center rounded"
                      style={{ color: 'var(--text-3)' }}
                      onMouseEnter={e => e.currentTarget.style.color = 'var(--text-1)'}
                      onMouseLeave={e => e.currentTarget.style.color = 'var(--text-3)'}
                    >
                      <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round"><path d="M6 18L18 6M6 6l12 12"/></svg>
                    </button>
                  </div>
                  {inChatQuery.trim() && !inChatLoading && inChatResults.length === 0 && (
                    <div className="px-4 py-2 text-center" style={{ fontSize: 12, color: 'var(--text-3)' }}>No results found</div>
                  )}
                  {inChatResults.length > 0 && (
                    <div className="overflow-y-auto" style={{ maxHeight: 260 }}>
                      {inChatResults.map(r => (
                        <button key={r.id} onClick={() => handleInChatResultClick(r)}
                          className="w-full flex flex-col px-4 py-2 text-left transition-colors"
                          style={{ background: 'transparent', border: 'none', borderTop: '1px solid var(--border)', cursor: 'pointer' }}
                          onMouseEnter={e => e.currentTarget.style.background = 'var(--surface-2)'}
                          onMouseLeave={e => e.currentTarget.style.background = 'transparent'}
                        >
                          <div className="flex items-center justify-between mb-0.5">
                            <span style={{ fontSize: 11, fontWeight: 600, color: 'var(--accent-hi)' }}>{r.sender_name}</span>
                            <span style={{ fontSize: 10, color: 'var(--text-3)' }}>{new Date(r.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
                          </div>
                          <span style={{ fontSize: 12, color: 'var(--text-2)', lineHeight: 1.4 }}>
                            {(() => {
                              const q = inChatQuery.trim().toLowerCase(), c = r.content || ''
                              const idx = c.toLowerCase().indexOf(q)
                              if (idx === -1) return c.slice(0, 80)
                              const s = Math.max(0, idx - 25), e = Math.min(c.length, idx + q.length + 45)
                              return <>{s > 0 && '…'}{c.slice(s, idx)}<mark style={{ background: 'var(--accent-lo)', color: 'var(--accent-hi)', borderRadius: 2, padding: '0 1px' }}>{c.slice(idx, idx + q.length)}</mark>{c.slice(idx + q.length, e)}{e < c.length && '…'}</>
                            })()}
                          </span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {/* Pinned message banner */}
              {pinnedMessages.length > 0 && (() => {
                const currentPin = pinnedMessages[pinnedIndex] || pinnedMessages[0]
                const handleBannerClick = () => {
                  const pinId = currentPin.message_id
                  setPinnedIndex(prev => (prev + 1) % pinnedMessages.length)
                  // Both branches (loaded vs. unloaded pin) and the merge-
                  // vs-replace decision live in jumpToMessage now — see
                  // the comment block above its definition for the full
                  // rationale. Importantly, we deliberately do NOT
                  // writeChatCache for the slow path: the cache is the
                  // re-entry paint source and must hold the canonical tail,
                  // not a centered-on-pin slice.
                  jumpToMessage(pinId)
                }
                return (
                  <div data-chat-top-overlay className="shrink-0" style={{ borderBottom: '1px solid var(--border)', background: 'var(--surface-1)', zIndex: 12 }}>
                    <div className="flex items-center gap-2 px-4 py-2">
                      <button type="button" className="flex items-center gap-2 flex-1 min-w-0 cursor-pointer" style={{ background: 'none', border: 'none', padding: 0, textAlign: 'left' }} onClick={handleBannerClick}>
                        {pinnedMessages.length > 1 && (() => {
                          const total = pinnedMessages.length
                          const VISIBLE = Math.min(2, total)
                          const STRIPE_H = 12
                          const GAP = 2
                          const containerH = VISIBLE * STRIPE_H + (VISIBLE - 1) * GAP
                          const maxOffset = Math.max(0, total - VISIBLE)
                          const scrollOffset = Math.min(Math.max(0, pinnedIndex - (VISIBLE - 1)), maxOffset)
                          return (
                            <div className="shrink-0" style={{ width: 2, height: containerH, overflow: 'hidden' }}>
                              <div className="flex flex-col" style={{ gap: GAP, transform: `translateY(-${scrollOffset * (STRIPE_H + GAP)}px)`, transition: 'transform 0.25s cubic-bezier(0.4, 0, 0.2, 1)', willChange: 'transform' }}>
                                {pinnedMessages.map((_, i) => (
                                  <div key={i} style={{ width: 2, height: STRIPE_H, borderRadius: 1, background: i === pinnedIndex ? 'var(--accent)' : 'var(--border-md)', transition: 'background 0.2s' }} />
                                ))}
                              </div>
                            </div>
                          )
                        })()}
                        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="var(--accent)" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" style={{ flexShrink: 0 }}>
                          <line x1="12" y1="17" x2="12" y2="22"/><path d="M5 17h14v-1.76a2 2 0 00-1.11-1.79l-1.78-.9A2 2 0 0115 10.76V6h1a2 2 0 000-4H8a2 2 0 000 4h1v4.76a2 2 0 01-1.11 1.79l-1.78.9A2 2 0 005 15.24V17z"/>
                        </svg>
                        <div className="flex-1 min-w-0">
                          <p style={{ fontSize: 'var(--fs-bubble-time)', fontWeight: 700, color: 'var(--accent)', lineHeight: 1.2, letterSpacing: '0.04em', textTransform: 'uppercase' }}>{t('message.pinned')}{pinnedMessages.length > 1 ? ` ${pinnedIndex + 1}/${pinnedMessages.length}` : ''}</p>
                          <p className="truncate" style={{ fontSize: 'var(--fs-list-preview)', color: 'var(--text-2)', lineHeight: 1.3 }}>
                            {currentPin.content || (currentPin.voice_url ? '🎙 Voice' : currentPin.file_url ? '📎 File' : '…')}
                          </p>
                        </div>
                      </button>
                      {!isSelfChat && (
                        <button type="button" onClick={() => handleUnpinMessage(currentPin.message_id)} title={t('message.unpin')}
                          style={{ background: 'none', border: 'none', cursor: 'pointer', padding: '2px 4px', color: 'var(--text-3)', fontSize: 16, lineHeight: 1, flexShrink: 0 }}>
                          ×
                        </button>
                      )}
                    </div>
                  </div>
                )
              })()}

              {/* Messages + scroll-to-bottom button */}
              <div className="relative flex-1 min-h-0">

                {/* Floating scroll button — appears when user scrolls up,
                    OR when the view is an anchored window (pin/search jump)
                    that doesn't reach the tail. In the second case the
                    button reloads the canonical tail instead of just
                    scrolling to the bottom of the loaded slice. */}
                <AnimatePresence>
                  {(showScrollBtn || isInAnchoredView) && (
                    <motion.button
                      key="scroll-btn"
                      initial={{ opacity: 0, y: 12, scale: 0.88 }}
                      animate={{ opacity: 1, y: 0,  scale: 1 }}
                      exit={{    opacity: 0, y: 12, scale: 0.88 }}
                      transition={{ type: 'spring', stiffness: 400, damping: 28 }}
                      onClick={() => {
                        if (isInAnchoredView) {
                          // Anchored window doesn't reach the latest. Refetch
                          // the tail (no anchor) and atomically swap. Same
                          // no-flash pattern as handleBannerClick: don't
                          // touch messagesLoading or blank `messages`.
                          const token = ++pinJumpTokenRef.current
                          apiGetMessages(id, 1, 30)
                            .then(res => {
                              if (token !== pinJumpTokenRef.current) return
                              const fresh = res.data.data.messages
                              const freshHasMore = res.data.data.hasMore !== false
                              // Tail-reload after exiting an anchored view —
                              // the diff between the anchored slice and the
                              // canonical tail isn't "new arrivals", suppress
                              // the badge bump.
                              jumpRebaseRef.current = true
                              setMessages(fresh)
                              setHasMore(freshHasMore)
                              writeChatCache(id, { messages: fresh, hasMore: freshHasMore, lastFetchedAt: Date.now() })
                              setIsInAnchoredView(false)
                              isAtBottomRef.current = true
                              // Wait one paint cycle so the new DOM exists
                              // before scrollToBottom measures it. In
                              // column-reverse this is just scrollTop=0,
                              // but the layout-effect that anchors to bottom
                              // (1156) runs on the messages dep change too —
                              // we still call scrollToBottom for the case
                              // where atBottomRef was already false.
                              requestAnimationFrame(() => requestAnimationFrame(() => scrollToBottom(false)))
                            })
                            .catch(() => {})
                        } else {
                          scrollToBottom(true)
                        }
                        setShowScrollBtn(false)
                        setUnreadCount(0)
                      }}
                      className="absolute bottom-4 right-4 z-20 flex items-center justify-center rounded-full"
                      style={{
                        width: 44, height: 44,
                        // Semi-transparent glass plate — lets the chat
                        // wallpaper / last message tint through so the
                        // button reads as "floating affordance" rather
                        // than "solid chip covering content". Matches
                        // Telegram's scroll-to-bottom styling.
                        background: 'rgba(20,26,38,0.72)',
                        backdropFilter: 'blur(14px) saturate(1.3)',
                        WebkitBackdropFilter: 'blur(14px) saturate(1.3)',
                        border: '1px solid rgba(255,255,255,0.08)',
                        boxShadow: '0 8px 24px rgba(0,0,0,0.38), inset 0 1px 0 rgba(255,255,255,0.06)',
                        cursor: 'pointer',
                      }}
                      whileTap={{ scale: 0.9 }}
                      aria-label="Scroll to bottom"
                    >
                      {/* Down chevron — slightly bolder stroke than the
                          ambient UI so the button reads clearly against
                          the translucent plate. */}
                      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="rgba(238,240,255,0.92)" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
                        <polyline points="6 9 12 15 18 9" />
                      </svg>

                      {/* Unread badge */}
                      {unreadCount > 0 && (
                        <motion.span
                          initial={{ scale: 0 }}
                          animate={{ scale: 1 }}
                          className="absolute -top-1.5 -right-1.5 flex items-center justify-center rounded-full text-white"
                          style={{
                            minWidth: 18, height: 18,
                            fontSize: 10, fontWeight: 700,
                            padding: '0 4px',
                            background: 'var(--accent)',
                            lineHeight: 1,
                            fontFamily: 'var(--font-ui)',
                            boxShadow: '0 0 0 2px var(--bg)',
                          }}
                        >
                          {unreadCount > 99 ? '99+' : unreadCount}
                        </motion.span>
                      )}
                    </motion.button>
                  )}
                </AnimatePresence>

                {/*
                  `flex-direction: column-reverse` — the whole point of
                  this refactor. The visual bottom of the chat is now
                  the flex-start, which is the browser's default mount
                  position (scrollTop=0). This single CSS change
                  eliminates:
                    • the entry scroll-to-bottom layout-effect,
                    • the Flash-of-Unscrolled-Content opacity gate,
                    • the timer-retry fan-out that caught image-decode
                      growth after the initial scroll.
                  Trade-off: DOM order of the messages list is inverted
                  vs. chronological, so we render groupedItems.reverse().
                  Date separators (stored BEFORE the messages they label
                  in chronological order) reverse correctly — after the
                  flex flip, the separator still sits above its group
                  visually.
                */}
                <div
                  ref={messagesContainerRef}
                  onScroll={handleContainerScroll}
                  className="debug-scroll h-full overflow-y-auto px-5 py-5 flex flex-col-reverse gap-1.5"
                  style={{
                    // Disable native scroll-anchoring. The browser would
                    // otherwise pick a "stable" descendant and adjust
                    // scrollTop to keep it in place when the messages
                    // list rebuilds (pin jump, search jump, anchored
                    // re-fetch). With the explicit auto-follow observers
                    // (1172/1196/1220) handling bottom-anchoring, native
                    // anchoring just fights our smooth scroll-to-pin and
                    // produces a visible jerk on the first click.
                    overflowAnchor: 'none',
                    overscrollBehaviorY: 'contain',
                    // ── GPU compositing hints ──────────────────────────
                    // `translateZ(0)` is the classic "promote to its own
                    // compositor layer" trick — the browser offloads
                    // paint + scroll of this subtree to the GPU, freeing
                    // the main thread from blitting every frame of a long
                    // list of bubbles with blur, drop-shadow and blend
                    // effects. `backface-visibility: hidden` reinforces
                    // the layer promotion on WebKit (Safari, iOS PWA)
                    // where bare transforms can still be software-
                    // rasterised depending on the composite-reasons
                    // heuristics.
                    // `will-change: transform` tells the browser to
                    // pre-allocate layer storage rather than creating
                    // it the first time a scroll event fires — avoids
                    // the one-frame stutter at the start of each drag.
                    // Side effects kept in check: all three hints are
                    // applied to the scroll container only, not every
                    // bubble, so layer count stays O(1).
                    transform: 'translateZ(0)',
                    backfaceVisibility: 'hidden',
                    WebkitBackfaceVisibility: 'hidden',
                    willChange: 'transform',
                  }}
                >
                {messagesLoading ? (
                  <CenterSpinner />
                ) : messages.length === 0 ? (
                  <div className="flex-1 flex flex-col items-center justify-center gap-3">
                    {isSelfChat && (
                      <div className="w-14 h-14 rounded-2xl flex items-center justify-center" style={{ background: 'var(--accent-lo)', border: '1px solid var(--accent-glow)' }}>
                        <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="var(--accent-hi)" strokeWidth="1.5">
                          <path strokeLinecap="round" strokeLinejoin="round" d="M5 5a2 2 0 012-2h10a2 2 0 012 2v16l-7-3.5L5 21V5z" />
                        </svg>
                      </div>
                    )}
                    <div className="text-center">
                      <p style={{ color: 'var(--text-2)', fontSize: 14, fontWeight: 500 }}>
                        {isSelfChat ? t('chat.personalSpace') : t('chat.noMessages')}
                      </p>
                      {isSelfChat && (
                        <p style={{ color: 'var(--text-3)', fontSize: 12, marginTop: 4 }}>
                          {t('chat.personalSpaceHint')}
                        </p>
                      )}
                    </div>
                  </div>
                ) : (
                    // `key={id}` force-remounts AnimatePresence on every
                    // chat switch. That's how the `initial={false}` prop
                    // applies to ALL bubbles on entry — the prop only
                    // suppresses child initial animations on the
                    // AnimatePresence's own first mount, and without the
                    // key framer treats cache-hit-swapped bubbles as
                    // late additions, playing their motion.div
                    // `initial={{opacity:0, y:10}}` → `animate` on every
                    // navigation. With the key bumped per chat, entries
                    // are instant; mid-chat socket arrivals still animate
                    // in normally because those land on the same key.
                    <AnimatePresence key={id} initial={false}>
                      {/* Load-newer sentinel — BEFORE the mapped messages,
                          so it lands at the DOM head of the column-reverse
                          container, which is the VISUAL BOTTOM (= newest
                          edge) of the chat. The IntersectionObserver fires
                          when the user scrolls down far enough that this
                          stub enters the viewport's bottom edge (extended
                          by 400px rootMargin), and successive after_id
                          fetches restitch the live tail back into view. */}
                      {hasMoreNewer && (
                        <div
                          key="load-newer-sentinel"
                          ref={loadNewerSentinelRef}
                          className="flex items-center justify-center"
                          style={{ height: 36, opacity: isLoadingNewer ? 1 : 0, transition: 'opacity 0.15s' }}
                        >
                          <div
                            className="animate-spin rounded-full"
                            style={{ width: 18, height: 18, border: '2px solid var(--border-md)', borderTopColor: 'var(--accent)' }}
                            aria-label="Loading newer messages"
                          />
                        </div>
                      )}
                      {groupedItems.slice().reverse().map(item => {
                        if (item.type === 'date') {
                          return (
                            <div key={item.key} data-date={item.dateKey}>
                              <DateSeparator label={item.label} />
                            </div>
                          )
                        }
                        const msg    = item.msg
                        const isTemp = String(msg.id).startsWith('temp-')
                        return (
                          <motion.div
                            key={item.key}
                            data-message-id={msg.id}
                            initial={{ opacity: 0, y: 10 }}
                            animate={{ opacity: isTemp ? 0.55 : 1, y: 0 }}
                            exit={{ opacity: 0, scale: 0.95 }}
                            transition={{ duration: 0.18, ease: 'easeOut' }}
                          >
                            <MessageBubble
                              message={msg}
                              onReact={handleMessageReact}
                              onDeleteMe={handleDeleteMessageForMe}
                              onDeleteAll={handleDeleteMessageForAll}
                              onReply={!isSelfChat ? setReplyTo : undefined}
                              onForward={setForwardMsg}
                              onReport={!isSelfChat ? setReportMsg : undefined}
                              onEdit={handleEditMessage}
                              onPin={!isSelfChat ? handlePinMessage : undefined}
                              onUnpin={!isSelfChat ? handleUnpinMessage : undefined}
                              isPinned={pinnedIds.has(String(msg.id))}
                              onScrollTo={jumpToMessage}
                              onMediaLoad={handleMediaLoad}
                              onVotePoll={!isSelfChat ? handleVotePoll : undefined}
                              showStatus={!!activeChat?.is_dm}
                              onProfileClick={!isSelfChat ? setProfileUserId : undefined}
                              chatTitle={isSelfChat ? t('chat.savedMessages') : (activeChat?.display_name || activeChat?.name || '')}
                            />
                          </motion.div>
                        )
                      })}
                      {/* Load-older sentinel — must come AFTER the mapped
                          messages so it lands at the DOM tail of the
                          column-reverse container, which is the VISUAL
                          TOP of the chat. The IntersectionObserver then
                          fires when the user scrolls up far enough that
                          this stub enters (or nears) the viewport. The
                          spinner inside fades in only while a request is
                          in flight so the empty-state flash between
                          pages stays silent. */}
                      {hasMore && (
                        <div
                          key="load-more-sentinel"
                          ref={loadMoreSentinelRef}
                          className="flex items-center justify-center"
                          style={{ height: 36, opacity: isLoadingMore ? 1 : 0, transition: 'opacity 0.15s' }}
                        >
                          <div
                            className="animate-spin rounded-full"
                            style={{ width: 18, height: 18, border: '2px solid var(--border-md)', borderTopColor: 'var(--accent)' }}
                            aria-label="Loading older messages"
                          />
                        </div>
                      )}
                    </AnimatePresence>
                )}
              </div>
              </div>{/* end messages wrapper */}

              {/* Spam / mute / upload-error toast. Spam warnings take
                  priority over upload errors — they're server-pushed
                  and usually coincide with a blocked send. */}
              <SpamWarningToast
                warning={warning || uploadError}
                onClose={() => { if (warning) clearWarning(); setUploadError(null) }}
              />

              {/* Blocked banner — shown to the blocker instead of the input */}
              {isInputBlocked ? (
                <div
                  className="shrink-0 flex items-center justify-between gap-3 px-4 py-3"
                  style={{ borderTop: '1px solid var(--border)', background: 'var(--surface-1)', paddingBottom: 12 }}
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="w-8 h-8 rounded-xl flex items-center justify-center shrink-0" style={{ background: 'rgba(248,113,113,0.1)', border: '1px solid rgba(248,113,113,0.2)' }}>
                      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="var(--danger, #F87171)" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
                        <rect x="3" y="11" width="18" height="11" rx="2" ry="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/>
                      </svg>
                    </div>
                    <p style={{ fontSize: 13, color: 'var(--text-2)', lineHeight: 1.4 }}>
                      {t('chat.youBlockedThis', { name: activeChat?.display_name || activeChat?.name || '' })}
                    </p>
                  </div>
                  <button
                    onClick={handleUnblockUser}
                    disabled={blockLoading}
                    className="shrink-0 px-4 py-2 rounded-xl text-sm font-semibold transition-all hover:opacity-85 active:scale-95 disabled:opacity-40"
                    style={{ background: 'var(--accent)', color: '#fff', fontFamily: 'var(--font-ui)', whiteSpace: 'nowrap' }}
                  >
                    {blockLoading ? t('chat.pleaseWait') : t('chat.unblockUser')}
                  </button>
                </div>
              ) : (
              <UnifiedComposer
                ref={inputRef}
                mode="chat"
                onInputFocus={() => {
                  // Mobile keyboard opening would otherwise leave the last
                  // message partially obscured. Re-pinning to the bottom on
                  // focus keeps the latest message visible as the visual
                  // viewport shrinks. Column-reverse scroller → scrollTop=0
                  // is the visual bottom.
                  requestAnimationFrame(() => scrollToBottom(true))
                }}
                disabled={isInputMuted}
                disabledPlaceholder={
                  isChatMuted ? t('chat.writeMuted')
                  : isMuted   ? t('chat.writeSpamMuted')
                  : undefined
                }
                placeholder={
                  isSelfChat ? t('chat.writeNote') : t('chat.writeMessage')
                }
                imagePreview={chatImagePreview}
                attachmentMeta={attachmentMeta}
                uploadProgress={uploadProgress}
                onImageSelect={(file) => {
                  setChatImageFile(file)
                  if (chatImagePreview) URL.revokeObjectURL(chatImagePreview)
                  // Preview URL works for any file (createObjectURL is
                  // MIME-agnostic) but the composer only renders the
                  // thumbnail when the file is an image. For non-images
                  // we still pass a URL so `imagePreview` stays truthy
                  // (the composer uses its truthiness as "has an
                  // attachment"); the chip renderer reads attachmentMeta.
                  setChatImagePreview(URL.createObjectURL(file))
                  const isImage = (file.type || '').startsWith('image/')
                  setAttachmentMeta(isImage ? null : { name: file.name, size: file.size, mime: file.type })
                }}
                onImageClear={() => { clearChatImage(); setAttachmentMeta(null) }}
                onSendText={handleSend}
                onSendVoice={handleVoiceSend}
                onSendVideoNote={handleVideoNoteSend}
                recorderControlsRef={recorderControlsRef}
                recorderOpen={videoRecorderOpen}
                onOpenFullscreenVideo={() => {
                  // Mobile (≤767px) opens with holdMode=true so the
                  // recorder cooperates with HoldToRecord's hold-and-
                  // release gesture (swipe up = lock, swipe left =
                  // cancel, finger lift = send). Desktop tap-to-record
                  // path keeps holdMode=false (existing UI).
                  const isMobile = typeof window !== 'undefined'
                    && typeof window.matchMedia === 'function'
                    && window.matchMedia('(max-width: 767px)').matches
                  setVideoRecorderHoldMode(isMobile)
                  setVideoRecorderOpen(true)
                }}
                onRequestSchedule={handleRequestSchedule}
                scheduledCount={scheduledCount}
                onOpenScheduled={handleOpenScheduledList}
                editingMessage={editingMsg}
                onConfirmEdit={handleSaveEdit}
                onCancelEdit={handleCancelEdit}
                renderEditPreview={() => (
                  <div
                    className="flex items-center gap-2 px-2.5 py-1.5 rounded-lg"
                    style={{ background: 'var(--surface-2)', borderLeft: '3px solid var(--online)' }}
                  >
                    <div className="flex-1 min-w-0">
                      <div style={{ fontSize: 'var(--fs-bubble-time)', color: 'var(--online)', fontWeight: 600, lineHeight: 1.25 }}>{t('message.editingTitle')}</div>
                      <div className="truncate" style={{ fontSize: 'var(--fs-list-preview)', color: 'var(--text-2)', lineHeight: 1.3 }}>{editingMsg.content}</div>
                    </div>
                    <button type="button" onClick={handleCancelEdit} className="w-5 h-5 rounded-full flex items-center justify-center shrink-0" style={{ color: 'var(--text-3)', background: 'var(--surface-3)' }}>
                      <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3"><path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" /></svg>
                    </button>
                  </div>
                )}
                onTypingStart={handleTypingStart}
                onTypingStop={handleTypingStop}
                onValueChange={(text) => {
                  // Don't touch drafts while editing — the input is showing
                  // the message being edited, not a new draft.
                  if (editingMsg || !id) return
                  if (text.trim()) setDraft(id, text)
                  else             clearDraft(id)
                }}
                replyTo={replyTo}
                renderReplyPreview={() => (
                  <div
                    className="flex items-center gap-2 px-2.5 py-1.5 rounded-lg"
                    style={{ background: 'var(--surface-2)', borderLeft: '3px solid var(--accent-hi)' }}
                  >
                    <div className="flex-1 min-w-0">
                      <div style={{ fontSize: 'var(--fs-bubble-time)', color: 'var(--accent-hi)', fontWeight: 600, lineHeight: 1.25 }}>{replyTo.sender_name}</div>
                      <div className="truncate" style={{ fontSize: 'var(--fs-list-preview)', color: 'var(--text-2)', lineHeight: 1.3 }}>
                        {replyTo.voice_url ? '🎙 Voice message' : replyTo.file_url ? '📎 Attachment' : replyTo.content}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => setReplyTo(null)}
                      className="w-5 h-5 rounded-full flex items-center justify-center shrink-0"
                      style={{ color: 'var(--text-3)', background: 'var(--surface-3)' }}
                    >
                      <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3">
                        <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
                      </svg>
                    </button>
                  </div>
                )}
                formStyle={{
                  borderTop: '1px solid var(--border)',
                  background: 'var(--surface-2)',
                  opacity: isInputMuted ? 0.6 : 1,
                  transition: 'opacity 0.2s',
                  paddingBottom: 12,
                }}
              />
              )}
            </main>
          ) : (
            /* Empty state — desktop only, mobile stays on sidebar */
            <main className="hidden sm:flex flex-1 flex-col items-center justify-center gap-5" style={{ background: 'var(--bg)' }}>
              {/* Icon */}
              <div
                className="flex items-center justify-center rounded-3xl"
                style={{ width: 80, height: 80, background: 'rgba(91,124,246,0.06)', border: '1px solid rgba(91,124,246,0.12)' }}
              >
                <svg width="38" height="38" viewBox="0 0 24 24" fill="none" stroke="var(--accent)" strokeWidth="1.25" opacity="0.45">
                  <path strokeLinecap="round" strokeLinejoin="round" d="M8 12h.01M12 12h.01M16 12h.01M21 12c0 4.418-4.03 8-9 8a9.863 9.863 0 01-4.255-.949L3 20l1.395-3.72C3.512 15.042 3 13.574 3 12c0-4.418 4.03-8 9-8s9 3.582 9 8z" />
                </svg>
              </div>
              {/* Copy */}
              <div className="text-center flex flex-col gap-1.5">
                <p style={{ color: 'var(--text-2)', fontSize: 15, fontWeight: 600, fontFamily: 'var(--font-display)', letterSpacing: '-0.01em' }}>
                  {t('sidebar.selectChat')}
                </p>
                <p style={{ color: 'var(--text-3)', fontSize: 12.5 }}>
                  Pick a conversation from the left, or start a new one.
                </p>
              </div>
              {/* CTA */}
              <Link
                to="/create-chat"
                className="flex items-center gap-2 px-4 py-2 rounded-xl text-sm font-medium transition-all hover:opacity-85 active:scale-95"
                style={{ background: 'var(--accent-lo)', color: 'var(--accent-hi)', border: '1px solid rgba(91,124,246,0.22)' }}
              >
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
                  <path strokeLinecap="round" strokeLinejoin="round" d="M12 4v16m8-8H4" />
                </svg>
                New chat
              </Link>
            </main>
          )}
        </div>
      </div>

      {/* ── FAB (mobile list view only) ── */}
      {!hasDetailView && (
        <div className="sm:hidden" style={{ position: 'fixed', bottom: 24, right: 16, zIndex: 30, display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 12 }}>
          {/* Speed dial options */}
          {showFabMenu && (
            <>
              {/* Backdrop */}
              <div className="fixed inset-0 z-[-1]" style={{ background: 'rgba(0,0,0,0.25)' }} onClick={() => setShowFabMenu(false)} />
              {/* New Channel */}
              <div className="flex items-center gap-2.5" style={{ animation: 'fabItemIn 0.18s cubic-bezier(0.34,1.56,0.64,1) both', animationDelay: '0.04s' }}>
                <span className="text-sm font-medium px-3 py-1.5 rounded-xl select-none" style={{ background: 'var(--surface-2)', color: 'var(--text-1)', boxShadow: 'var(--shadow)', border: '1px solid var(--border-md)' }}>
                  {t('sidebar.createChannel')}
                </span>
                <button
                  onClick={() => { setShowFabMenu(false); setShowCreateChannel(true) }}
                  className="flex items-center justify-center rounded-full active:scale-90 transition-transform"
                  style={{ width: 46, height: 46, background: 'var(--surface-3)', color: 'var(--accent-hi)', boxShadow: 'var(--shadow)', border: '1px solid var(--border-md)', flexShrink: 0 }}
                >
                  <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                    <path strokeLinecap="round" strokeLinejoin="round" d="M7 20l4-16m2 16l4-16M6 9h14M4 15h14" />
                  </svg>
                </button>
              </div>
              {/* New Chat */}
              <div className="flex items-center gap-2.5" style={{ animation: 'fabItemIn 0.18s cubic-bezier(0.34,1.56,0.64,1) both' }}>
                <span className="text-sm font-medium px-3 py-1.5 rounded-xl select-none" style={{ background: 'var(--surface-2)', color: 'var(--text-1)', boxShadow: 'var(--shadow)', border: '1px solid var(--border-md)' }}>
                  {t('sidebar.newChatTitle')}
                </span>
                <button
                  onClick={() => { setShowFabMenu(false); navigate('/create-chat') }}
                  className="flex items-center justify-center rounded-full active:scale-90 transition-transform"
                  style={{ width: 46, height: 46, background: 'var(--surface-3)', color: 'var(--accent-hi)', boxShadow: 'var(--shadow)', border: '1px solid var(--border-md)', flexShrink: 0 }}
                >
                  <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                    <path strokeLinecap="round" strokeLinejoin="round" d="M8 12h.01M12 12h.01M16 12h.01M21 12c0 4.418-4.03 8-9 8a9.863 9.863 0 01-4.255-.949L3 20l1.395-3.72C3.512 15.042 3 13.574 3 12c0-4.418 4.03-8 9-8s9 3.582 9 8z" />
                  </svg>
                </button>
              </div>
            </>
          )}
          {/* Main FAB */}
          <button
            onClick={() => setShowFabMenu(v => !v)}
            className="flex items-center justify-center rounded-full active:scale-90"
            style={{ width: 56, height: 56, background: 'var(--accent)', color: '#fff', boxShadow: '0 4px 20px rgba(91,124,246,0.5)', transition: 'transform 0.22s cubic-bezier(0.34,1.56,0.64,1)' }}
          >
            <svg
              width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5"
              style={{ transition: 'transform 0.22s ease', transform: showFabMenu ? 'rotate(45deg)' : 'rotate(0deg)' }}
            >
              <path strokeLinecap="round" strokeLinejoin="round" d="M12 4v16m8-8H4" />
            </svg>
          </button>
        </div>
      )}

      {/* ── Modals ── */}
      {showCreatePollModal && (
        <CreatePollModal
          onClose={() => setShowCreatePollModal(false)}
          onSubmit={handleCreatePoll}
        />
      )}

      {showCreateChannel && (
        <CreateChannelModal
          onClose={() => setShowCreateChannel(false)}
          onCreate={ch => { setChannels(prev => [ch, ...prev]); navigate(`/chats/channel/${ch.id}`) }}
        />
      )}

      {showMembersModal && activeChat && !activeChat.is_dm && !isSelfChat && (
        <ChatMembersModal
          chatId={id}
          chat={activeChat}
          currentUser={user}
          onClose={() => setShowMembersModal(false)}
          onOpenDm={handleOpenDm}
          onLeave={() => {
            setChats(prev => prev.filter(c => String(c.id) !== String(id)))
            setShowMembersModal(false)
            navigate('/chats', { replace: true })
          }}
        />
      )}

      {showActivityCalendar && id && (
        <ActivityCalendar
          chatId={id}
          messages={messages}
          onClose={() => setShowActivityCalendar(false)}
          onScrollToDay={handleScrollToDay}
        />
      )}

      {forwardMsg && (
        <ForwardModal
          messageId={forwardMsg.id}
          chats={chats}
          onClose={() => setForwardMsg(null)}
        />
      )}

      {reportMsg && (
        <ReportModal
          targetType="message"
          targetId={reportMsg.id}
          onClose={() => setReportMsg(null)}
        />
      )}

      {profileUserId && (
        <UserProfileDrawer
          key={profileUserId}
          userId={profileUserId}
          isOnline={onlineUsers.has(String(profileUserId))}
          isDmChat={isDmChat}
          onClose={() => setProfileUserId(null)}
          onOpenDm={handleOpenDm}
        />
      )}

      {showUserInfoModal && activeChat?.is_dm && blockStatus.otherUserId && (
        <UserInfoModal
          chat={activeChat}
          otherUserId={blockStatus.otherUserId}
          isOnline={onlineUsers.has(String(blockStatus.otherUserId))}
          isBlocked={blockStatus.iBlockedThem}
          onClose={() => setShowUserInfoModal(false)}
          onMuteChange={(muted_until) => {
            setActiveChat(prev => prev ? { ...prev, my_muted_until: muted_until } : prev)
            setChats(prev => prev.map(c => String(c.id) === String(activeChat.id) ? { ...c, my_muted_until: muted_until } : c))
          }}
          onBlockedChange={(nextBlocked) => {
            setBlockStatus(s => ({ ...s, iBlockedThem: nextBlocked }))
          }}
          onCleared={() => {
            // Local hide only — the server soft-hid rows via message_hidden_for,
            // future messages will still stream in.
            setMessages([])
          }}
        />
      )}

      {deleteModal && (() => {
        const mChat = chats.find(c => String(c.id) === String(modalTargetChatId)) || activeChat
        const mName = mChat?.display_name || mChat?.name || ''
        const mIsDm = !!mChat?.is_dm
        const mCanDelete = mIsDm || (mChat && user && String(mChat.created_by) === String(user?.id))
        const btnColor = deleteModal === 'delete' ? '#ef4444' : '#f97316'
        const title = deleteModal === 'delete'
          ? (mIsDm ? t('chat.deleteForEveryone', { defaultValue: 'Delete for Everyone' }) : t('chat.deleteGroup', { defaultValue: 'Delete Group' }))
          : t('chat.leaveGroup', { defaultValue: 'Leave Group' })
        const desc = deleteModal === 'delete'
          ? (mIsDm
              ? t('chat.deleteDescDm', { name: mName, defaultValue: `This will permanently delete the conversation with ${mName} for both participants.` })
              : t('chat.deleteDescGroup', { name: mName, defaultValue: `This will permanently delete "${mName}" and all its messages for every member.` }))
          : t('chat.leaveDesc', { name: mName, defaultValue: `You will leave "${mName}". The history stays intact for other members.` })
        const btnLabel = deletingChat ? t('chat.pleaseWait') : (deleteModal === 'delete' ? t('chat.delete') : t('chat.leave'))
        return (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center"
            style={{ background: 'rgba(0,0,0,0.5)' }}
            onClick={() => !deletingChat && setDeleteModal(null)}
          >
            <div
              className="rounded-2xl p-6 flex flex-col gap-4"
              style={{ background: 'var(--surface-1)', border: '1px solid var(--border-md)', width: 320, boxShadow: 'var(--shadow-lg)' }}
              onClick={e => e.stopPropagation()}
            >
              <div className="flex flex-col gap-1">
                <p className="font-semibold" style={{ color: 'var(--text-1)', fontSize: 15, fontFamily: 'var(--font-display)' }}>
                  {title}
                </p>
                <p style={{ color: 'var(--text-3)', fontSize: 13 }}>{desc}</p>
              </div>
              <div className="flex gap-2 justify-end">
                <button
                  onClick={() => setDeleteModal(null)}
                  disabled={deletingChat}
                  className="px-4 py-2 rounded-xl text-sm font-medium transition-colors disabled:opacity-40"
                  style={{ background: 'var(--surface-2)', color: 'var(--text-2)', border: '1px solid var(--border)' }}
                >
                  {t('chat.cancel')}
                </button>
                <button
                  onClick={deleteModal === 'delete' ? handleDeleteChat : handleLeaveChat}
                  disabled={deletingChat}
                  className="px-4 py-2 rounded-xl text-sm font-medium text-white transition-opacity disabled:opacity-40"
                  style={{ background: btnColor }}
                >
                  {btnLabel}
                </button>
              </div>
            </div>
          </div>
        )
      })()}

      {/* ── Right-click context menu ── */}
      {ctxMenu && (
        <div
          className="fixed"
          style={{ inset: 0, zIndex: 9999 }}
          onMouseDown={() => setCtxMenu(null)}
        >
          <div
            className="absolute rounded-xl overflow-hidden"
            style={{
              top: ctxMenu.y, left: ctxMenu.x,
              background: 'var(--surface-2)',
              border: '1px solid var(--border-md)',
              boxShadow: 'var(--shadow-lg)',
              minWidth: 180,
            }}
            onMouseDown={e => e.stopPropagation()}
          >
            {(() => {
              const chat = ctxMenu.chat
              const isChannel = chat.kind === 'channel'
              const canDelete = !isChannel && (chat.is_dm || String(chat.created_by) === String(user?.id))
              const isPinned = Number(chat.pin_order) > 0
              // Pin row is the ONE affordance shared by chats + channels —
              // Saved Messages still hides it because it's implicitly
              // pinned by is_self_chat. Delete/leave is chat-only; for
              // channels we render just the pin toggle (unsubscribe has
              // its own UI elsewhere and isn't a right-click action).
              const showPin    = !chat.is_self_chat
              const showDelete = !isChannel
              return (
                <>
                  {showPin && (
                    <button
                      onClick={() => {
                        if (!ctxMenuArmedRef.current) return
                        setCtxMenu(null); handleTogglePin(chat)
                      }}
                      className="w-full flex items-center gap-2.5 px-4 py-3 text-sm font-medium text-left transition-colors"
                      style={{
                        color: isPinned ? 'var(--accent-hi)' : 'var(--text-1)',
                        background: 'transparent',
                        borderBottom: showDelete ? '1px solid var(--border)' : 'none',
                      }}
                      onMouseEnter={e => { e.currentTarget.style.background = 'rgba(91,124,246,0.08)' }}
                      onMouseLeave={e => { e.currentTarget.style.background = 'transparent' }}
                    >
                      <svg width="14" height="14" viewBox="0 0 24 24" fill={isPinned ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                        <path d="M16 3l5 5-1.5 1.5-1.8-1.8-4.6 4.6.7 4.3-1.5 1.5-4.3-4.3L3 19l-1-1 5.1-5.1-4.3-4.3L4.3 7l4.3.7 4.6-4.6L11.4 1.3 12.9-.2 16 3z" transform="translate(0 2)"/>
                      </svg>
                      {isPinned
                        ? t('chat.unpin', { defaultValue: 'Открепить' })
                        : t('chat.pin',   { defaultValue: 'Закрепить' })}
                    </button>
                  )}

                  {showDelete && (
                  <button
                    onClick={() => {
                      if (!ctxMenuArmedRef.current) return
                      setCtxMenu(null)
                      setModalTargetChatId(String(chat.id))
                      setDeleteModal(canDelete ? 'delete' : 'leave')
                    }}
                    className="w-full flex items-center gap-2.5 px-4 py-3 text-sm font-medium text-left transition-colors"
                    style={{ color: canDelete ? '#ef4444' : '#f97316', background: 'transparent' }}
                    onMouseEnter={e => { e.currentTarget.style.background = canDelete ? 'rgba(239,68,68,0.08)' : 'rgba(249,115,22,0.08)' }}
                    onMouseLeave={e => { e.currentTarget.style.background = 'transparent' }}
                  >
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                      {canDelete
                        ? <><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14H6L5 6"/><path d="M10 11v6"/><path d="M14 11v6"/><path d="M9 6V4h6v2"/></>
                        : <path d="M17 16l4-4m0 0l-4-4m4 4H7m6 4v1a3 3 0 01-3 3H6a3 3 0 01-3-3V7a3 3 0 013-3h4a3 3 0 013 3v1"/>}
                    </svg>
                    {chat.is_dm
                      ? t('chat.deleteForEveryone', { defaultValue: 'Delete for Everyone' })
                      : canDelete
                        ? t('chat.deleteGroup', { defaultValue: 'Delete Group' })
                        : t('chat.leaveGroup', { defaultValue: 'Leave Group' })}
                  </button>
                  )}
                </>
              )
            })()}
          </div>
        </div>
      )}

      {/* ── Scheduled messages pipeline ── */}
      <SchedulePicker
        open={showSchedulePicker}
        onClose={handleCloseSchedulePicker}
        onConfirm={handleConfirmSchedule}
        initialPreview={schedulePrefill}
      />
      <ScheduledMessagesModal
        open={showScheduledList}
        chatId={id}
        onClose={() => setShowScheduledList(false)}
        onChanged={handleScheduledListChanged}
      />

      {/* ── Manage folders modal ── */}
      <ManageFoldersModal
        open={showFolderModal}
        folders={folders}
        chats={chats}
        channels={channels}
        initialFolder={folderModalInitial}
        onClose={closeFolderModal}
        onChanged={handleFolderChanged}
      />

      {/* ── Delete success toast ── */}
      <div
        style={{
          position: 'fixed', bottom: 80, left: '50%',
          transform: `translateX(-50%) translateY(${deletedToast ? 0 : 14}px)`,
          opacity: deletedToast ? 1 : 0,
          transition: 'opacity 0.25s ease, transform 0.25s ease',
          zIndex: 200, pointerEvents: 'none',
        }}
      >
        <div
          className="flex items-center gap-2 px-4 py-2.5 rounded-2xl"
          style={{
            background: 'rgba(15,20,15,0.97)',
            border: '1px solid rgba(34,197,94,0.3)',
            boxShadow: '0 8px 32px rgba(34,197,94,0.15)',
            backdropFilter: 'blur(12px)',
            color: '#22c55e', fontSize: 13, fontWeight: 600,
            whiteSpace: 'nowrap',
          }}
        >
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
            <polyline points="20 6 9 17 4 12"/>
          </svg>
          {t('chat.deletedToast', { defaultValue: 'Chat deleted' })}
        </div>
      </div>
    </>
  )
}
