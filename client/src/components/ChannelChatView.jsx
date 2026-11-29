import { useState, useEffect, useRef, useCallback } from 'react'
import { useTranslation } from 'react-i18next'
import { useAuth } from '../context/AuthContext'
import {
  apiGetChannelChatMessages,
  apiSendChannelChatMessage,
  apiGetChannelChatMembers,
  apiSearchChannelChatMessages,
  apiSendChannelChatVoice,
  apiSendChannelChatVideoNote,
  apiEditChannelChatMessage,
} from '../api/channelChat'
import VoicePlayer from './VoicePlayer'
import UnifiedComposer from './UnifiedComposer'
import { computeWaveformFromBlob } from '../utils/waveform'
import { getDraft, setDraft, clearDraft } from '../utils/drafts'
import { SENT_BUBBLE_STYLE, RECV_BUBBLE_STYLE } from '../utils/bubbleStyles'
import {
  apiPinChannelChatMessage, apiUnpinChannelChatMessage, apiGetPinnedChannelChatMessages,
  apiSetChannelChatMemberRole, apiKickFromChannelChat, apiRemoveFromChannel,
  apiMuteInChannelChat, apiModeratorDeleteMessage,
} from '../api/pins'
import { BASE_URL } from '../api/axios'
import { getDateLocale } from '../i18n/index.js'
import { avatarClass, getInitials } from '../utils/avatar'
import VideoNotePlayer from './VideoNotePlayer'

function formatTime(dateStr, lang) {
  if (!dateStr) return ''
  return new Date(dateStr).toLocaleTimeString(getDateLocale(lang), { hour: '2-digit', minute: '2-digit' })
}

function formatDateLabel(dateStr, lang, t) {
  if (!dateStr) return ''
  const locale = getDateLocale(lang)
  const date   = new Date(dateStr)
  const now    = new Date()
  const diff   = now - date
  const day    = 86400000
  if (diff < day && date.getDate() === now.getDate()) return t('channel.today')
  if (diff < 2 * day) return t('channel.yesterday')
  // Match the chat / channel-feed separator format — capitalize first
  // char so "27 апреля" reads as a sentence start.
  const formatted = date.toLocaleDateString(locale, { month: 'long', day: 'numeric' })
  return formatted.charAt(0).toUpperCase() + formatted.slice(1)
}

function HighlightedText({ text, query }) {
  if (!query || !text) return text
  const lower = text.toLowerCase()
  const lowerQ = query.toLowerCase()
  const parts = []
  let start = 0, idx
  while ((idx = lower.indexOf(lowerQ, start)) !== -1) {
    if (idx > start) parts.push(<span key={`t${start}`}>{text.slice(start, idx)}</span>)
    parts.push(<mark key={`m${idx}`} style={{ background: 'var(--accent-lo)', color: 'var(--accent)', borderRadius: 2, padding: '0 1px' }}>{text.slice(idx, idx + query.length)}</mark>)
    start = idx + query.length
  }
  if (start < text.length) parts.push(<span key={`t${start}`}>{text.slice(start)}</span>)
  return parts.length ? parts : text
}

function Avatar({ name, avatarUrl, size = 32 }) {
  return (
    <div
      className={`rounded-lg flex items-center justify-center text-white font-semibold shrink-0 overflow-hidden ${avatarClass(name)}`}
      style={{ width: size, height: size, fontSize: size * 0.35 }}
    >
      {avatarUrl
        ? <img src={`${BASE_URL}${avatarUrl}`} alt="" loading="lazy" decoding="async" className="w-full h-full object-cover" onError={e => { e.target.style.display = 'none' }} />
        : getInitials(name)
      }
    </div>
  )
}

function PostForwardCard({ msg, t, lang, channelId, channelName }) {
  const isVideo = msg.type === 'video_forward'
  const isVoice = !!msg.post_voice_url
  const fwdContextPath = `/chats/channel/${channelId}`
  const fwdChatId      = `chch-${channelId}`
  const fwdChatTitle   = channelName || ''
  // Voice forwards get the widest envelope — the VoicePlayer row (play pill
  // + waveform + time + speed) reads best around 320–340px. Video forwards
  // need room for the 260px active circle. Text/image stays compact.
  const maxWidth = isVoice ? 350 : isVideo ? 308 : 280
  return (
    <div
      className="rounded-xl overflow-hidden"
      style={{
        background: 'var(--surface-3)',
        border: '1px solid var(--border-md)',
        maxWidth,
      }}
    >
      <div
        className="flex items-center gap-2 px-3 py-2"
        style={{ borderBottom: '1px solid var(--border)', background: 'var(--surface-2)' }}
      >
        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="var(--accent)" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M11 5.882V19.24a1.76 1.76 0 01-3.417.592l-2.147-6.15M18 13a3 3 0 100-6M5.436 13.683A4.001 4.001 0 017 6h1.832c4.1 0 7.625-1.234 9.168-3v14c-1.543-1.766-5.067-3-9.168-3H7a3.988 3.988 0 01-1.564-.317z" />
        </svg>
        <span style={{ fontSize: 11, color: 'var(--accent)', fontWeight: 600 }}>
          {isVideo ? t('channelChat.forwardedVideo') : t('channelChat.forwardedPost')}
        </span>
      </div>
      {isVideo ? (
        <div className="px-3 py-2.5 flex flex-col gap-1">
          <VideoNotePlayer
            videoUrl={msg.post_video_url}
            serverPosterUrl={msg.post_video_poster_url}
            isMine={false}
            chatId={fwdChatId}
            contextPath={fwdContextPath}
            chatTitle={fwdChatTitle}
            messageId={`fwd-post-${msg.post_id}`}
            fixedSize={260}
          />
          {msg.post_created_at && (
            <span style={{ fontSize: 10, color: 'var(--text-3)', paddingLeft: 2 }}>{formatTime(msg.post_created_at, lang)}</span>
          )}
        </div>
      ) : msg.post_voice_url ? (
        <div className="px-3 py-2.5 flex flex-col gap-1">
          <VoicePlayer
            voiceUrl={msg.post_voice_url}
            duration={msg.post_voice_duration}
            waveform={msg.post_waveform_data}
            isMine={false}
            messageId={`fwd-post-${msg.post_id}`}
            chatId={fwdChatId}
            contextPath={fwdContextPath}
            chatTitle={fwdChatTitle}
          />
          {msg.post_created_at && (
            <span style={{ fontSize: 10, color: 'var(--text-3)', paddingLeft: 2 }}>{formatTime(msg.post_created_at, lang)}</span>
          )}
        </div>
      ) : (
        <>
          {msg.post_image_url && (
            <img
              src={`${BASE_URL}${msg.post_image_url}`}
              alt=""
              className="w-full block"
              style={{ maxHeight: 160, objectFit: 'cover' }}
            />
          )}
          {msg.post_content && (
            <div className="px-3 py-2">
              <p style={{ fontSize: 13, color: 'var(--text-1)', lineHeight: 1.5, wordBreak: 'break-word' }}>
                {msg.post_content.length > 200 ? msg.post_content.slice(0, 200) + '…' : msg.post_content}
              </p>
            </div>
          )}
          {!msg.post_content && !msg.post_image_url && (
            <div className="px-3 py-2">
              <p style={{ fontSize: 12, color: 'var(--text-3)', fontStyle: 'italic' }}>{t('channelChat.postUnavailable')}</p>
            </div>
          )}
        </>
      )}
    </div>
  )
}

export default function ChannelChatView({ channelId, socket, isSubscribed, isOwner, isModerator = false, commentsEnabled = true, onBack, channelName, memberCount }) {
  const { user }       = useAuth()
  const { t, i18n }   = useTranslation()
  const lang           = i18n.language

  const [messages,    setMessages]    = useState([])
  const [loading,     setLoading]     = useState(true)
  const [hasMore,     setHasMore]     = useState(false)
  const [loadingMore, setLoadingMore] = useState(false)
  const [sending,     setSending]     = useState(false)
  const [showMembers, setShowMembers] = useState(false)
  const [members,     setMembers]     = useState([])
  const [membersLoading, setMembersLoading] = useState(false)
  const [pinnedMessages, setPinnedMessages] = useState([])
  const [pinnedIndex,    setPinnedIndex]    = useState(0)
  const [highlightMsgId, setHighlightMsgId] = useState(null)
  const [ctxMenu, setCtxMenu] = useState(null) // { x, y, msg }
  // Author-edit mode — when set, UnifiedComposer renders its edit
  // affordance (green checkmark instead of send) and the input prefill
  // is the existing message content. Cleared on confirm / cancel / chat
  // switch so a stale in-flight edit doesn't leak across channels.
  const [editingMsg, setEditingMsg] = useState(null) // { id, content } | null
  const [muteMenu, setMuteMenu] = useState(null) // { userId }
  const [showSearch,     setShowSearch]     = useState(false)
  const [searchQuery,    setSearchQuery]    = useState('')
  const [searchResults,  setSearchResults]  = useState([])
  const [searchLoading,  setSearchLoading]  = useState(false)
  const searchDebounceRef = useRef(null)

  const bottomRef   = useRef(null)
  const listRef     = useRef(null)
  const composerRef = useRef(null)
  const LIMIT = 50

  const loadMessages = useCallback(async (before = null) => {
    try {
      const params = { limit: LIMIT }
      if (before) params.before = before
      const res = await apiGetChannelChatMessages(channelId, params)
      return res.data.data || []
    } catch {
      return []
    }
  }, [channelId])

  useEffect(() => {
    setLoading(true)
    setMessages([])
    setPinnedMessages([])
    loadMessages().then(rows => {
      setMessages(rows)
      setHasMore(rows.length === LIMIT)
      setLoading(false)
    })
    apiGetPinnedChannelChatMessages(channelId).then(r => setPinnedMessages(r.data.data || [])).catch(() => {})
  }, [channelId, loadMessages])

  // Auto-scroll to bottom on initial load
  useEffect(() => {
    if (!loading) {
      bottomRef.current?.scrollIntoView({ behavior: 'instant' })
    }
  }, [loading])

  // Restore per-channel draft on mount / channel switch. Key is namespaced
  // so channel drafts don't collide with numeric DM chat ids.
  const draftKey = `ch-${channelId}`
  useEffect(() => {
    composerRef.current?.setValue(getDraft(draftKey))
    // Only on channel switch — we don't want keystrokes to retrigger.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [channelId])

  // Scroll-to + flash-highlight a pinned message
  useEffect(() => {
    if (!highlightMsgId) return
    const el = document.querySelector(`[data-message-id="${highlightMsgId}"]`)
    if (!el) return
    el.scrollIntoView({ behavior: 'smooth', block: 'center' })
    el.classList.add('msg-highlight')
    const tid = setTimeout(() => { el.classList.remove('msg-highlight'); setHighlightMsgId(null) }, 2000)
    return () => clearTimeout(tid)
  }, [highlightMsgId, messages])

  // Socket
  useEffect(() => {
    if (!socket) return
    socket.emit('join_channel_chat', { channelId })

    const handleMsg = ({ message }) => {
      setMessages(prev => {
        if (prev.find(m => m.id === message.id)) return prev
        return [...prev, message]
      })
      setTimeout(() => bottomRef.current?.scrollIntoView({ behavior: 'smooth' }), 50)
    }
    const handleMsgDeleted = ({ messageId }) => {
      setMessages(prev => prev.filter(m => String(m.id) !== String(messageId)))
      setPinnedMessages(prev => prev.filter(p => String(p.message_id) !== String(messageId)))
    }
    const handleMsgPinned = ({ messageId }) => {
      apiGetPinnedChannelChatMessages(channelId).then(r => { setPinnedMessages(r.data.data || []); setPinnedIndex(0) }).catch(() => {})
    }
    const handleMsgUnpinned = ({ messageId }) => {
      setPinnedMessages(prev => prev.filter(p => String(p.message_id) !== String(messageId)))
      setPinnedIndex(0)
    }
    const handleAllUnpinned = () => {
      setPinnedMessages([])
      setPinnedIndex(0)
    }
    const handleKicked = ({ userId: kickedId }) => {
      if (String(kickedId) === String(user?.id)) {
        setMessages([])
      }
    }
    const handleRoleUpdated = ({ userId: uid, role }) => {
      setMembers(prev => prev.map(m => String(m.id) === String(uid) ? { ...m, role } : m))
    }
    // Author-edit echo from the server. Other viewers in the same chat
    // receive the new content + is_edited flag; we patch our local
    // message array in place.
    const handleMsgUpdated = ({ messageId, content, is_edited, edited_at }) => {
      setMessages(prev => prev.map(m =>
        String(m.id) === String(messageId)
          ? { ...m, content, is_edited, edited_at }
          : m
      ))
      setPinnedMessages(prev => prev.map(p =>
        String(p.message_id) === String(messageId)
          ? { ...p, content }
          : p
      ))
    }
    socket.on('channel_chat_message', handleMsg)
    socket.on('channel_chat_message_deleted', handleMsgDeleted)
    socket.on('channel_chat_message_updated', handleMsgUpdated)
    socket.on('channel_chat_message_pinned', handleMsgPinned)
    socket.on('channel_chat_message_unpinned', handleMsgUnpinned)
    socket.on('channel_chat_messages_all_unpinned', handleAllUnpinned)
    socket.on('channel_chat_member_kicked', handleKicked)
    socket.on('channel_chat_role_updated', handleRoleUpdated)

    return () => {
      socket.emit('leave_channel_chat', { channelId })
      socket.off('channel_chat_message', handleMsg)
      socket.off('channel_chat_message_deleted', handleMsgDeleted)
      socket.off('channel_chat_message_updated', handleMsgUpdated)
      socket.off('channel_chat_message_pinned', handleMsgPinned)
      socket.off('channel_chat_message_unpinned', handleMsgUnpinned)
      socket.off('channel_chat_messages_all_unpinned', handleAllUnpinned)
      socket.off('channel_chat_member_kicked', handleKicked)
      socket.off('channel_chat_role_updated', handleRoleUpdated)
    }
  }, [channelId, socket])

  const handleLoadMore = async () => {
    if (!messages.length || loadingMore) return
    const oldestId = messages[0].id
    setLoadingMore(true)
    const prevHeight = listRef.current?.scrollHeight || 0
    const rows = await loadMessages(oldestId)
    setMessages(prev => [...rows, ...prev])
    setHasMore(rows.length === LIMIT)
    setLoadingMore(false)
    // Preserve scroll position
    requestAnimationFrame(() => {
      if (listRef.current) {
        listRef.current.scrollTop = listRef.current.scrollHeight - prevHeight
      }
    })
  }

  // UnifiedComposer hands us the trimmed text; it has already cleared its own
  // MessageInput. On failure we restore via composerRef so the user can retry
  // without re-typing.
  const handleSend = async (text) => {
    const content = (text || '').trim()
    if (!content || sending) return
    clearDraft(draftKey)
    setSending(true)
    try {
      await apiSendChannelChatMessage(channelId, content)
    } catch {
      composerRef.current?.setValue(content)
    } finally {
      setSending(false)
    }
    composerRef.current?.focus()
  }

  // ── Author-edit flow ────────────────────────────────────────────────
  // Trigger from the context menu for own text messages. Prefills the
  // composer and flips it into edit mode (green check button). Confirm
  // PATCH-es the backend; cancel just clears the edit state.
  const handleStartEdit = (msg) => {
    if (!msg || msg.type !== 'text') return
    if (String(msg.user_id) !== String(user?.id)) return
    setEditingMsg({ id: msg.id, content: msg.content || '' })
    // Remember the draft so switching out of edit mode restores it,
    // then swap the input to the message's current content.
    composerRef.current?.setValue(msg.content || '')
    composerRef.current?.focus()
  }

  const handleCancelEdit = () => {
    setEditingMsg(null)
    // Restore any pre-edit draft. getDraft returns '' when absent, which
    // correctly clears the composer.
    composerRef.current?.setValue(getDraft(draftKey) || '')
  }

  const handleConfirmEdit = async (text) => {
    if (!editingMsg) return
    const content = (text || '').trim()
    if (!content) return
    // Optimistic — patch local state, roll back on failure.
    const snapshot = editingMsg
    setEditingMsg(null)
    setMessages(prev => prev.map(m =>
      String(m.id) === String(snapshot.id)
        ? { ...m, content, is_edited: true, edited_at: new Date().toISOString() }
        : m
    ))
    try {
      await apiEditChannelChatMessage(channelId, snapshot.id, content)
    } catch (err) {
      console.error('channel-chat edit error:', err)
      // Roll back to the pre-edit content from our captured snapshot.
      setMessages(prev => prev.map(m =>
        String(m.id) === String(snapshot.id)
          ? { ...m, content: snapshot.content, is_edited: m.is_edited, edited_at: m.edited_at }
          : m
      ))
      // Put the user back into edit mode so they can retry without
      // re-typing their change.
      setEditingMsg(snapshot)
      composerRef.current?.setValue(content)
    }
  }

  // Clear edit state when the channel changes so a half-started edit
  // from a previous channel doesn't leak into the new view.
  useEffect(() => { setEditingMsg(null) }, [channelId])

  const handleVoiceSend = async (blob, duration, waveform) => {
    if (!blob) return
    const fd = new FormData()
    fd.append('voice', blob, `voice_${Date.now()}.webm`)
    fd.append('duration', String(duration))
    if (Array.isArray(waveform) && waveform.length) fd.append('waveform', JSON.stringify(waveform))
    try { await apiSendChannelChatVoice(channelId, fd) } catch (err) { console.error('channel chat voice send:', err) }
  }

  const handleVideoSend = async (blob) => {
    if (!blob) return
    const mime = (blob.type || '').split(';')[0].trim().toLowerCase()
    const ext = mime === 'video/mp4' || mime === 'video/quicktime' ? 'mp4' : 'webm'
    const fd = new FormData()
    fd.append('video_note', blob, `vidnote_${Date.now()}.${ext}`)
    try { await apiSendChannelChatVideoNote(channelId, fd) } catch (err) { console.error('channel chat video note send:', err) }
  }

  const handleShowMembers = async () => {
    if (showMembers) { setShowMembers(false); return }
    setShowMembers(true)
    setMembersLoading(true)
    try {
      const res = await apiGetChannelChatMembers(channelId)
      setMembers(res.data.data || [])
    } catch {}
    setMembersLoading(false)
  }

  const handleSetRole = async (userId, role) => {
    try {
      await apiSetChannelChatMemberRole(channelId, userId, role)
      setMembers(prev => prev.map(m => String(m.id) === String(userId) ? { ...m, role } : m))
    } catch {}
  }

  const handleKickMember = async (userId) => {
    try {
      await apiKickFromChannelChat(channelId, userId)
      setMembers(prev => prev.filter(m => String(m.id) !== String(userId)))
    } catch {}
  }

  const handleRemoveFromChannel = async (userId) => {
    try {
      await apiRemoveFromChannel(channelId, userId)
      setMembers(prev => prev.filter(m => String(m.id) !== String(userId)))
    } catch {}
  }

  const handleMuteInChat = async (userId, minutes) => {
    try {
      await apiMuteInChannelChat(channelId, userId, minutes)
      setMuteMenu(null)
    } catch {}
  }

  const handlePinMsg = async (msgId) => {
    try {
      await apiPinChannelChatMessage(channelId, msgId)
      const r = await apiGetPinnedChannelChatMessages(channelId)
      setPinnedMessages(r.data.data || [])
    } catch {}
  }

  const handleUnpinMsg = async (msgId) => {
    try {
      await apiUnpinChannelChatMessage(channelId, msgId)
      setPinnedMessages(prev => prev.filter(p => String(p.message_id) !== String(msgId)))
      setPinnedIndex(0)
    } catch {}
  }

  const handleDeleteMsg = async (msgId) => {
    try {
      await apiModeratorDeleteMessage(channelId, msgId)
      setMessages(prev => prev.filter(m => String(m.id) !== String(msgId)))
    } catch {}
  }

  const openCtxMenu = (e, msg) => {
    e.preventDefault()
    setCtxMenu({ x: e.clientX, y: e.clientY, msg })
  }

  const openSearch = () => {
    setShowSearch(true)
    setSearchQuery('')
    setSearchResults([])
  }

  const closeSearch = () => {
    setShowSearch(false)
    setSearchQuery('')
    setSearchResults([])
    clearTimeout(searchDebounceRef.current)
  }

  const handleSearchChange = (val) => {
    setSearchQuery(val)
    clearTimeout(searchDebounceRef.current)
    if (!val.trim()) { setSearchResults([]); setSearchLoading(false); return }
    setSearchLoading(true)
    searchDebounceRef.current = setTimeout(async () => {
      try {
        const res = await apiSearchChannelChatMessages(channelId, val.trim())
        setSearchResults(res.data.data || [])
      } catch {}
      setSearchLoading(false)
    }, 300)
  }

  const handleSearchResultClick = (msg) => {
    closeSearch()
    const inMemory = messages.find(m => String(m.id) === String(msg.id))
    if (inMemory) setHighlightMsgId(msg.id)
  }

  // Owner / moderator may always write to the discussion. Subscribers may
  // write only when the channel hasn't disabled comments.
  const isStaff = isOwner || isModerator
  const canChat = isStaff || (isSubscribed && commentsEnabled)
  const disabledMessage = !isSubscribed
    ? t('channelChat.subscribeToChat')
    : !commentsEnabled
      ? t('channel.commentsDisabled')
      : ''

  return (
    <div className="flex-1 flex flex-col overflow-hidden" style={{ background: 'var(--bg)', minWidth: 0 }}>

      {/* Chat header */}
      <div
        data-chat-top-overlay
        className="flex items-center gap-3 px-4 shrink-0 glass"
        style={{ height: 52, borderBottom: '1px solid var(--border)', zIndex: 10 }}
      >
        <button
          onClick={onBack}
          className="w-8 h-8 rounded-xl flex items-center justify-center shrink-0"
          style={{ color: 'var(--text-2)', background: 'transparent' }}
          onMouseEnter={e => e.currentTarget.style.background = 'var(--surface-2)'}
          onMouseLeave={e => e.currentTarget.style.background = 'transparent'}
          title={t('channelChat.backToPosts')}
        >
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M15 18l-6-6 6-6" />
          </svg>
        </button>

        <div className="flex-1 min-w-0">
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
            {t('channelChat.title')}
          </p>
          <p
            style={{
              fontSize: 'var(--fs-header-status)',
              color: 'var(--text-3)',
              lineHeight: 1.25,
              marginTop: 1,
            }}
          >
            {channelName} · {t('channelChat.member', { count: memberCount || 0 })}
          </p>
        </div>

        <button
          onClick={() => showSearch ? closeSearch() : openSearch()}
          className="w-8 h-8 rounded-xl flex items-center justify-center shrink-0"
          style={{ color: showSearch ? 'var(--accent)' : 'var(--text-3)', background: showSearch ? 'var(--accent-lo)' : 'transparent' }}
          onMouseEnter={e => { e.currentTarget.style.background = 'var(--surface-2)'; e.currentTarget.style.color = 'var(--text-2)' }}
          onMouseLeave={e => { e.currentTarget.style.background = showSearch ? 'var(--accent-lo)' : 'transparent'; e.currentTarget.style.color = showSearch ? 'var(--accent)' : 'var(--text-3)' }}
          title={t('channelChat.searchClose')}
        >
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
            <circle cx="11" cy="11" r="8"/><path d="M21 21l-4.35-4.35"/>
          </svg>
        </button>

        <button
          onClick={handleShowMembers}
          className="w-8 h-8 rounded-xl flex items-center justify-center shrink-0"
          style={{ color: showMembers ? 'var(--accent)' : 'var(--text-3)', background: showMembers ? 'var(--accent-lo)' : 'transparent' }}
          onMouseEnter={e => { e.currentTarget.style.background = 'var(--surface-2)'; e.currentTarget.style.color = 'var(--text-2)' }}
          onMouseLeave={e => { e.currentTarget.style.background = showMembers ? 'var(--accent-lo)' : 'transparent'; e.currentTarget.style.color = showMembers ? 'var(--accent)' : 'var(--text-3)' }}
          title={t('channelChat.membersTitle')}
        >
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
            <path d="M17 21v-2a4 4 0 00-4-4H5a4 4 0 00-4 4v2"/>
            <circle cx="9" cy="7" r="4"/>
            <path d="M23 21v-2a4 4 0 00-3-3.87M16 3.13a4 4 0 010 7.75"/>
          </svg>
        </button>
      </div>

      {/* Search bar */}
      {showSearch && (
        <div className="shrink-0 px-3 py-2" style={{ borderBottom: '1px solid var(--border)', background: 'var(--surface-1)' }}>
          <div className="flex items-center gap-2 rounded-xl px-3" style={{ background: 'var(--surface-2)', border: '1px solid var(--border-md)' }}>
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="var(--text-3)" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ flexShrink: 0 }}>
              <circle cx="11" cy="11" r="8"/><path d="M21 21l-4.35-4.35"/>
            </svg>
            <input
              autoFocus
              type="text"
              value={searchQuery}
              onChange={e => handleSearchChange(e.target.value)}
              onKeyDown={e => e.key === 'Escape' && closeSearch()}
              placeholder={t('channelChat.searchPlaceholder')}
              style={{ flex: 1, background: 'transparent', border: 'none', outline: 'none', fontSize: 13, color: 'var(--text-1)', padding: '8px 0', fontFamily: 'var(--font-ui)' }}
            />
            {searchQuery && (
              <button type="button" onClick={() => handleSearchChange('')}
                style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'var(--text-3)', fontSize: 16, lineHeight: 1, padding: '0 2px' }}>
                ×
              </button>
            )}
          </div>
        </div>
      )}

      {/* Members panel */}
      {showMembers && (
        <div
          className="shrink-0 px-4 py-3 flex flex-col gap-2"
          style={{ borderBottom: '1px solid var(--border)', background: 'var(--surface-1)', maxHeight: 200, overflowY: 'auto' }}
        >
          <p style={{ fontSize: 11, fontWeight: 600, color: 'var(--text-3)', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
            {t('channelChat.membersTitle')}
          </p>
          {membersLoading ? (
            <p style={{ fontSize: 12, color: 'var(--text-3)' }}>{t('channelChat.loading')}</p>
          ) : (
            <div className="flex flex-col gap-2">
              {members.map(m => (
                <div key={m.id} className="flex items-center gap-2">
                  <Avatar name={m.full_name} avatarUrl={m.avatar_url} size={22} />
                  <span style={{ fontSize: 12, color: 'var(--text-2)', flex: 1 }}>
                    {m.full_name}
                    {String(m.id) === String(user?.id) && <span style={{ color: 'var(--text-3)' }}> ({t('members.you')})</span>}
                    {m.role === 'owner' && <span style={{ color: 'var(--accent)', marginLeft: 4, fontSize: 10 }}>{t('members.owner')}</span>}
                    {m.role === 'moderator' && <span style={{ color: '#f59e0b', marginLeft: 4, fontSize: 10 }}>{t('channelChat.moderator')}</span>}
                  </span>
                  {isOwner && String(m.id) !== String(user?.id) && m.role !== 'owner' && (
                    <div className="flex gap-1">
                      <button type="button" onClick={() => handleSetRole(m.id, m.role === 'moderator' ? 'member' : 'moderator')}
                        style={{ fontSize: 10, padding: '2px 6px', borderRadius: 6, border: '1px solid var(--border-md)', background: 'transparent', color: m.role === 'moderator' ? '#f59e0b' : 'var(--text-3)', cursor: 'pointer' }}>
                        {m.role === 'moderator' ? t('channelChat.removeMod') : t('channelChat.makeMod')}
                      </button>
                      <button type="button" onClick={() => setMuteMenu(muteMenu?.userId === m.id ? null : { userId: m.id })}
                        style={{ fontSize: 10, padding: '2px 6px', borderRadius: 6, border: '1px solid var(--border-md)', background: 'transparent', color: 'var(--text-3)', cursor: 'pointer' }}>
                        {t('channelChat.mute')}
                      </button>
                      <button type="button" onClick={() => handleKickMember(m.id)}
                        style={{ fontSize: 10, padding: '2px 6px', borderRadius: 6, border: '1px solid rgba(248,113,113,0.3)', background: 'transparent', color: 'var(--danger)', cursor: 'pointer' }}>
                        {t('members.kickTitle')}
                      </button>
                      <button type="button" onClick={() => handleRemoveFromChannel(m.id)}
                        style={{ fontSize: 10, padding: '2px 6px', borderRadius: 6, border: '1px solid rgba(248,113,113,0.3)', background: 'transparent', color: 'var(--danger)', cursor: 'pointer' }}>
                        {t('channelChat.ban')}
                      </button>
                    </div>
                  )}
                  {muteMenu?.userId === m.id && (
                    <div className="flex gap-1 flex-wrap mt-1">
                      {[30, 60, 480, 1440, -1].map(min => (
                        <button key={min} type="button" onClick={() => handleMuteInChat(m.id, min)}
                          style={{ fontSize: 10, padding: '2px 5px', borderRadius: 5, border: '1px solid var(--border-md)', background: 'transparent', color: 'var(--text-2)', cursor: 'pointer' }}>
                          {min === -1 ? '∞' : min >= 60 ? `${min/60}h` : `${min}m`}
                        </button>
                      ))}
                      <button type="button" onClick={() => handleMuteInChat(m.id, 0)}
                        style={{ fontSize: 10, padding: '2px 5px', borderRadius: 5, border: '1px solid var(--border-md)', background: 'transparent', color: 'var(--accent)', cursor: 'pointer' }}>
                        {t('channelChat.unmute')}
                      </button>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Pinned message banner */}
      {pinnedMessages.length > 0 && (() => {
        const currentPin = pinnedMessages[pinnedIndex] || pinnedMessages[0]
        const handleBannerClick = () => {
          setHighlightMsgId(currentPin.message_id)
          setPinnedIndex(prev => (prev + 1) % pinnedMessages.length)
        }
        return (
          <div data-chat-top-overlay className="shrink-0" style={{ borderBottom: '1px solid var(--border)', background: 'var(--surface-1)' }}>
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
                  <p style={{ fontSize: 10, fontWeight: 600, color: 'var(--accent)', lineHeight: 1.2 }}>{t('message.pinned')}{pinnedMessages.length > 1 ? ` ${pinnedIndex + 1}/${pinnedMessages.length}` : ''}</p>
                  <p className="truncate" style={{ fontSize: 12, color: 'var(--text-2)', lineHeight: 1.3 }}>{currentPin.content || '…'}</p>
                </div>
              </button>
              {(isOwner || members.find(m => String(m.id) === String(user?.id) && m.role === 'moderator')) && (
                <>
                  <button type="button" onClick={() => handleUnpinMsg(currentPin.message_id)} title={t('message.unpin')}
                    style={{ background: 'none', border: 'none', cursor: 'pointer', padding: '2px 4px', color: 'var(--text-3)', fontSize: 16, lineHeight: 1, flexShrink: 0 }}>
                    ×
                  </button>
                </>
              )}
            </div>
          </div>
        )
      })()}

      {/* Context menu */}
      {ctxMenu && (
        <>
          <div style={{ position: 'fixed', inset: 0, zIndex: 9998 }} onClick={() => setCtxMenu(null)} />
          <div style={{
            position: 'fixed', left: Math.min(ctxMenu.x, window.innerWidth - 180), top: ctxMenu.y,
            zIndex: 9999, width: 180, background: 'rgba(20,26,38,0.97)', backdropFilter: 'blur(16px)',
            border: '1px solid rgba(255,255,255,0.10)', borderRadius: 12, boxShadow: '0 8px 28px rgba(0,0,0,0.55)',
            overflow: 'hidden', padding: '4px 0',
          }}>
            {(() => {
              // Who is the viewer relative to this message + the channel?
              const isMyMsg = String(ctxMenu.msg.user_id) === String(user?.id)
              const iAmMod  = isOwner || !!members.find(m => String(m.id) === String(user?.id) && m.role === 'moderator')
              const isText  = ctxMenu.msg.type === 'text'
              const isPinned = !!pinnedMessages.find(p => String(p.message_id) === String(ctxMenu.msg.id))
              const rowStyle = { display: 'flex', alignItems: 'center', gap: 10, width: '100%', padding: '9px 14px', background: 'transparent', border: 'none', cursor: 'pointer', color: 'var(--text-1)', fontSize: 13 }
              const rowBorder = { borderTop: '1px solid rgba(255,255,255,0.06)' }
              // Whether the whole author-action group should render above
              // the moderator row; determines whether we draw a divider.
              const showAuthorGroup = isMyMsg
              const showModGroup    = iAmMod && isText
              return (
                <>
                  {/* ── Author actions — own text message ── */}
                  {showAuthorGroup && isText && (
                    <button type="button" onClick={() => { handleStartEdit(ctxMenu.msg); setCtxMenu(null) }}
                      style={rowStyle}>
                      ✎ {t('message.edit', { defaultValue: 'Редактировать' })}
                    </button>
                  )}
                  {showAuthorGroup && (
                    <button type="button" onClick={() => { handleDeleteMsg(ctxMenu.msg.id); setCtxMenu(null) }}
                      style={{ ...rowStyle, color: 'var(--danger)', ...(isText ? rowBorder : {}) }}>
                      🗑 {t('message.delete', { defaultValue: 'Удалить' })}
                    </button>
                  )}

                  {/* ── Moderator actions — only for text messages, only
                       when viewer is owner/moderator AND it's not their
                       own (author row above already covered that case). ── */}
                  {showModGroup && (
                    <>
                      {!isPinned ? (
                        <button type="button" onClick={() => { handlePinMsg(ctxMenu.msg.id); setCtxMenu(null) }}
                          style={{ ...rowStyle, ...(showAuthorGroup ? rowBorder : {}) }}>
                          📌 {t('message.pin')}
                        </button>
                      ) : (
                        <button type="button" onClick={() => { handleUnpinMsg(ctxMenu.msg.id); setCtxMenu(null) }}
                          style={{ ...rowStyle, ...(showAuthorGroup ? rowBorder : {}) }}>
                          📌 {t('message.unpin')}
                        </button>
                      )}
                      {/* Moderator delete — only surfaced for others' messages;
                          author-delete is handled by the row above. */}
                      {!isMyMsg && (
                        <button type="button" onClick={() => { handleDeleteMsg(ctxMenu.msg.id); setCtxMenu(null) }}
                          style={{ ...rowStyle, color: 'var(--danger)', ...rowBorder }}>
                          🗑 {t('message.delete_all')}
                        </button>
                      )}
                    </>
                  )}
                </>
              )
            })()}
          </div>
        </>
      )}

      {/* Search results */}
      {showSearch && (
        <div className="flex-1 overflow-y-auto px-4 py-3 flex flex-col gap-2" style={{ minHeight: 0, background: 'var(--bg)' }}>
          {searchLoading ? (
            <div className="flex-1 flex items-center justify-center pt-8">
              <span style={{ fontSize: 13, color: 'var(--text-3)' }}>{t('channelChat.loading')}</span>
            </div>
          ) : !searchQuery.trim() ? (
            <div className="flex-1 flex items-center justify-center pt-8">
              <span style={{ fontSize: 13, color: 'var(--text-3)' }}>{t('channelChat.searchPlaceholder')}</span>
            </div>
          ) : searchResults.length === 0 ? (
            <div className="flex-1 flex items-center justify-center pt-8">
              <span style={{ fontSize: 13, color: 'var(--text-3)' }}>{t('channelChat.searchNoResults')}</span>
            </div>
          ) : (
            searchResults.map(msg => (
              <button key={msg.id} type="button" onClick={() => handleSearchResultClick(msg)}
                className="flex items-start gap-2 rounded-xl px-3 py-2.5 text-left w-full transition-colors"
                style={{ background: 'var(--surface-2)', border: '1px solid var(--border)', cursor: 'pointer' }}
                onMouseEnter={e => e.currentTarget.style.background = 'var(--surface-3)'}
                onMouseLeave={e => e.currentTarget.style.background = 'var(--surface-2)'}
              >
                <Avatar name={msg.full_name} avatarUrl={msg.avatar_url} size={28} />
                <div className="flex-1 min-w-0">
                  <div className="flex items-baseline gap-2">
                    <span style={{ fontSize: 12, fontWeight: 600, color: 'var(--accent)' }}>{msg.full_name}</span>
                    <span style={{ fontSize: 10, color: 'var(--text-3)' }}>{formatTime(msg.created_at, lang)}</span>
                  </div>
                  <p style={{ fontSize: 13, color: 'var(--text-1)', lineHeight: 1.45, wordBreak: 'break-word', marginTop: 1 }}>
                    <HighlightedText text={msg.content} query={searchQuery} />
                  </p>
                </div>
              </button>
            ))
          )}
        </div>
      )}

      {/* Messages list */}
      <div ref={listRef} className="flex-1 overflow-y-auto px-4 py-3 flex flex-col gap-1" style={{ minHeight: 0, overscrollBehaviorY: 'contain', display: showSearch ? 'none' : undefined }}>
        {loading ? (
          <div className="flex-1 flex items-center justify-center">
            <span style={{ fontSize: 13, color: 'var(--text-3)' }}>{t('channelChat.loading')}</span>
          </div>
        ) : messages.length === 0 ? (
          <div className="flex-1 flex items-center justify-center">
            <span style={{ fontSize: 13, color: 'var(--text-3)' }}>{t('channelChat.noMessages')}</span>
          </div>
        ) : (
          <>
            {hasMore && (
              <div className="flex justify-center py-2">
                <button
                  onClick={handleLoadMore}
                  disabled={loadingMore}
                  style={{ fontSize: 12, color: 'var(--accent)', background: 'none', border: 'none', cursor: 'pointer', opacity: loadingMore ? 0.5 : 1 }}
                >
                  {loadingMore ? t('channelChat.loading') : t('channelChat.loadMore')}
                </button>
              </div>
            )}
            {messages.map((msg, i) => {
              const isForward = msg.type === 'post_forward' || msg.type === 'video_forward'
              const isPostReply = msg.type === 'text' && !!msg.post_id
              const isVideoComment = isPostReply && !!msg.post_video_url
              const isMine = String(msg.user_id) === String(user?.id)
              const showDate = i === 0 || formatDateLabel(msg.created_at, lang, t) !== formatDateLabel(messages[i - 1].created_at, lang, t)
              const showAvatar = !isMine && !isForward && (i === 0 || messages[i - 1].user_id !== msg.user_id || (messages[i - 1].type !== 'text' && messages[i - 1].type !== 'video_comment'))

              return (
                <div key={msg.id} data-message-id={msg.id}>
                  {showDate && (
                    // Same pill style as Chats.DateSeparator and the
                    // channel feed — keeps every date strip in the
                    // app visually identical.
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
                        {formatDateLabel(msg.created_at, lang, t)}
                      </span>
                    </div>
                  )}

                  {/* System forward — centered card */}
                  {isForward ? (
                    <div className="flex justify-center my-2">
                      <PostForwardCard msg={msg} t={t} lang={lang} channelId={channelId} channelName={channelName} />
                    </div>
                  ) : isMine ? (
                    /* Own message — right-aligned */
                    <div className="flex justify-end mb-0.5" onContextMenu={e => openCtxMenu(e, msg)}>
                      <div className="flex flex-col items-end" style={{ maxWidth: '70%' }}>
                        {isPostReply && (
                          <div className="flex items-center gap-1 mb-1 px-1" style={{ fontSize: 10, color: 'var(--text-3)' }}>
                            {isVideoComment ? (
                              <svg width="9" height="9" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                                <path d="M23 7l-7 5 7 5V7z"/><rect x="1" y="5" width="15" height="14" rx="2" ry="2"/>
                              </svg>
                            ) : (
                              <svg width="9" height="9" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                                <path d="M21 15a2 2 0 01-2 2H7l-4 4V5a2 2 0 012-2h14a2 2 0 012 2z"/>
                              </svg>
                            )}
                            <span>{isVideoComment ? t('channelChat.replyToVideo', '↩ reply to video') : t('channelChat.replyToPost', '↩ reply to post')}</span>
                            {msg.post_created_at && (
                              <span style={{ opacity: 0.7 }}>· {formatTime(msg.post_created_at, lang)}</span>
                            )}
                          </div>
                        )}
                        {msg.type === 'voice' ? (
                          <div className="rounded-2xl rounded-br-md overflow-hidden" style={SENT_BUBBLE_STYLE}>
                            <VoicePlayer voiceUrl={msg.voice_url} duration={msg.voice_duration} waveform={msg.waveform_data} isMine={true} senderName={msg.full_name} messageId={msg.id} chatId={`chch-${channelId}`} contextPath={`/chats/channel/${channelId}`} chatTitle={channelName} />
                          </div>
                        ) : msg.type === 'video_note' ? (
                          <VideoNotePlayer videoUrl={msg.video_note_url} serverPosterUrl={msg.video_note_poster_url} isMine={true} senderName={msg.full_name} messageId={msg.id} chatId={`chch-${channelId}`} contextPath={`/chats/channel/${channelId}`} chatTitle={channelName} fixedSize={260} />
                        ) : (
                          <div
                            className="rounded-2xl rounded-tr-sm px-3 py-2"
                            style={{ background: 'var(--accent)', color: '#fff', fontSize: 13, lineHeight: 1.5, wordBreak: 'break-word' }}
                          >
                            {msg.content}
                          </div>
                        )}
                        <span style={{ fontSize: 10, color: 'var(--text-3)', marginTop: 2 }}>{formatTime(msg.created_at, lang)}</span>
                      </div>
                    </div>
                  ) : (
                    /* Other's message — left-aligned */
                    <div className="flex items-end gap-2 mb-0.5" onContextMenu={e => openCtxMenu(e, msg)}>
                      {showAvatar
                        ? <Avatar name={msg.full_name} avatarUrl={msg.avatar_url} size={28} />
                        : <div style={{ width: 28, flexShrink: 0 }} />
                      }
                      <div className="flex flex-col" style={{ maxWidth: '70%' }}>
                        {showAvatar && (
                          <span style={{ fontSize: 11, fontWeight: 600, color: 'var(--accent)', marginBottom: 2, paddingLeft: 2 }}>
                            {msg.full_name}
                          </span>
                        )}
                        {isPostReply && (
                          <div className="flex items-center gap-1 mb-1 px-1" style={{ fontSize: 10, color: 'var(--text-3)' }}>
                            {isVideoComment ? (
                              <svg width="9" height="9" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                                <path d="M23 7l-7 5 7 5V7z"/><rect x="1" y="5" width="15" height="14" rx="2" ry="2"/>
                              </svg>
                            ) : (
                              <svg width="9" height="9" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                                <path d="M21 15a2 2 0 01-2 2H7l-4 4V5a2 2 0 012-2h14a2 2 0 012 2z"/>
                              </svg>
                            )}
                            <span>{isVideoComment ? t('channelChat.replyToVideo', '↩ reply to video') : t('channelChat.replyToPost', '↩ reply to post')}</span>
                            {msg.post_created_at && (
                              <span style={{ opacity: 0.7 }}>· {formatTime(msg.post_created_at, lang)}</span>
                            )}
                          </div>
                        )}
                        {msg.type === 'voice' ? (
                          <div className="rounded-2xl rounded-bl-md overflow-hidden" style={RECV_BUBBLE_STYLE}>
                            <VoicePlayer voiceUrl={msg.voice_url} duration={msg.voice_duration} waveform={msg.waveform_data} isMine={false} senderName={msg.full_name} messageId={msg.id} chatId={`chch-${channelId}`} contextPath={`/chats/channel/${channelId}`} chatTitle={channelName} />
                          </div>
                        ) : msg.type === 'video_note' ? (
                          <VideoNotePlayer videoUrl={msg.video_note_url} serverPosterUrl={msg.video_note_poster_url} isMine={false} senderName={msg.full_name} messageId={msg.id} chatId={`chch-${channelId}`} contextPath={`/chats/channel/${channelId}`} chatTitle={channelName} fixedSize={260} />
                        ) : (
                          <div
                            className="rounded-2xl rounded-tl-sm px-3 py-2"
                            style={{ background: 'var(--surface-2)', border: '1px solid var(--border)', fontSize: 13, lineHeight: 1.5, color: 'var(--text-1)', wordBreak: 'break-word' }}
                          >
                            {msg.content}
                          </div>
                        )}
                        <span style={{ fontSize: 10, color: 'var(--text-3)', marginTop: 2, paddingLeft: 2 }}>{formatTime(msg.created_at, lang)}</span>
                      </div>
                    </div>
                  )}
                </div>
              )
            })}
          </>
        )}
        <div ref={bottomRef} />
      </div>

      {/* Input — UnifiedComposer with HoldToRecord (lock + waveform). When the
          channel has disabled comments OR the user is not subscribed, the
          composer renders the disabled bar (or hides entirely when nothing
          to say). */}
      <UnifiedComposer
        ref={composerRef}
        mode="channel-chat"
        onInputFocus={() => {
          // Keep newest message visible as the mobile keyboard opens and
          // shrinks the visual viewport. rAF so the focus-driven layout
          // settles before we read scrollHeight.
          requestAnimationFrame(() => {
            bottomRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' })
          })
        }}
        canPost={canChat}
        disabledMessage={disabledMessage}
        onSendText={handleSend}
        onSendVoice={handleVoiceSend}
        onSendVideoNote={handleVideoSend}
        editingMessage={editingMsg}
        onConfirmEdit={handleConfirmEdit}
        onCancelEdit={handleCancelEdit}
        renderEditPreview={editingMsg ? () => (
          <div
            className="flex items-center gap-2 px-2.5 py-1.5 rounded-lg"
            style={{ background: 'var(--surface-2)', borderLeft: '3px solid var(--online)' }}
          >
            <div className="flex-1 min-w-0">
              <div style={{ fontSize: 11, color: 'var(--online)', fontWeight: 600 }}>
                {t('message.editingTitle', { defaultValue: 'Редактирование' })}
              </div>
              <div className="truncate" style={{ fontSize: 12, color: 'var(--text-2)' }}>
                {editingMsg.content}
              </div>
            </div>
            <button
              type="button"
              onClick={handleCancelEdit}
              className="w-5 h-5 rounded-full flex items-center justify-center shrink-0"
              style={{ color: 'var(--text-3)', background: 'var(--surface-3)' }}
              aria-label="Cancel edit"
            >
              <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3">
                <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
              </svg>
            </button>
          </div>
        ) : undefined}
        onValueChange={(v) => {
          // Don't stomp drafts while editing — the input is showing the
          // message under edit, not a new draft.
          if (editingMsg) return
          if (v && v.trim()) setDraft(draftKey, v)
          else               clearDraft(draftKey)
        }}
        formClassName="shrink-0 h-auto flex flex-col gap-2 px-4 py-3"
        formStyle={{ borderTop: '1px solid var(--border)', background: 'var(--surface-2)', paddingBottom: 12 }}
      />
    </div>
  )
}
