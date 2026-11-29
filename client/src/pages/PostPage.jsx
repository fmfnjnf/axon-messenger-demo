import { useState, useEffect, useRef } from 'react'
import { motion } from 'framer-motion'
import { useParams, useNavigate } from 'react-router-dom'
import { useAuth } from '../context/AuthContext'
import { useSocket } from '../context/SocketContext'
import { useTranslation } from 'react-i18next'
import { apiGetPost } from '../api/channels'
import { apiGetComments, apiAddComment, apiDeleteComment } from '../api/comments'
import VideoNotePlayer from '../components/VideoNotePlayer'
import VoicePlayer from '../components/VoicePlayer'
import { RECV_BUBBLE_STYLE } from '../utils/bubbleStyles'
import RichText from '../components/RichText'
import { BASE_URL } from '../api/axios'
import { resolveAvatarUrl, avatarClass, getInitials } from '../utils/avatar'
import { getDateLocale } from '../i18n/index.js'

function formatTime(dateStr, lang) {
  if (!dateStr) return ''
  return new Date(dateStr).toLocaleTimeString(getDateLocale(lang), { hour: '2-digit', minute: '2-digit' })
}

function formatDateTime(dateStr, lang) {
  if (!dateStr) return ''
  const locale = getDateLocale(lang)
  return new Date(dateStr).toLocaleDateString(locale, { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' })
}

export default function PostPage() {
  const { channelId, postId } = useParams()
  const navigate = useNavigate()
  const { user } = useAuth()
  const { socket } = useSocket()
  const { t, i18n } = useTranslation()
  const lang = i18n.language

  const [post, setPost] = useState(null)
  const [comments, setComments] = useState([])
  const [loading, setLoading] = useState(true)
  const [input, setInput] = useState('')
  const [sending, setSending] = useState(false)
  // Set true while the page is sliding right on its way out — keeps
  // the back button from re-firing during the 420 ms animation, and
  // gates the actual `navigate(-1)` until the slide visibly finishes
  // so the channel page underneath isn't revealed mid-flight.
  const [exiting, setExiting] = useState(false)
  const commentsEndRef = useRef(null)
  const inputRef = useRef(null)

  // Mirror Settings' iOS-style spatial slide: this pane lives at
  // translateX(100%) initial → 0 in, and (when the user taps back)
  // 0 → 100% out. The cubic-bezier (0.32, 0.72, 0, 1) is the same
  // "swift in, gentle settle" curve used by .pane-content in
  // index.css, so the feel matches across surfaces.
  const handleBack = () => {
    if (exiting) return
    setExiting(true)
    // Match the framer-motion transition duration below — too short
    // and the user sees the channel page snap in before the slide
    // finishes, too long and it feels sluggish.
    setTimeout(() => {
      if (window.history.state?.idx > 0) {
        navigate(-1)
      } else {
        navigate(`/chats/channel/${channelId}`, { replace: true })
      }
    }, 360)
  }

  useEffect(() => {
    setLoading(true)
    Promise.all([apiGetPost(channelId, postId), apiGetComments(postId)])
      .then(([postRes, commRes]) => {
        setPost(postRes.data.data)
        setComments(commRes.data.data || [])
      })
      .catch(() => {})
      .finally(() => setLoading(false))
  }, [channelId, postId])

  useEffect(() => {
    if (!socket) return
    socket.emit('join_channel', { channelId })

    const handleNewComment = ({ comment }) => {
      if (String(comment.post_id) !== String(postId)) return
      setComments(prev => {
        if (prev.find(c => c.id === comment.id)) return prev
        return [...prev, comment]
      })
    }
    socket.on('new_comment', handleNewComment)

    const handleCommentDeleted = ({ commentId, postId: pid }) => {
      if (String(pid) !== String(postId)) return
      setComments(prev => prev.filter(c => c.id !== commentId))
    }
    socket.on('comment_deleted', handleCommentDeleted)

    return () => {
      socket.emit('leave_channel', { channelId })
      socket.off('new_comment', handleNewComment)
      socket.off('comment_deleted', handleCommentDeleted)
    }
  }, [channelId, postId, socket])

  useEffect(() => {
    if (!loading) commentsEndRef.current?.scrollIntoView({ behavior: 'instant' })
  }, [loading])

  const handleSubmit = async (e) => {
    e?.preventDefault()
    const content = input.trim()
    if (!content || sending) return
    setInput('')
    setSending(true)
    try {
      const res = await apiAddComment(postId, content)
      const comment = res.data.data
      setComments(prev => prev.find(c => c.id === comment.id) ? prev : [...prev, comment])
      setTimeout(() => commentsEndRef.current?.scrollIntoView({ behavior: 'smooth' }), 50)
    } catch {
      setInput(content)
    } finally {
      setSending(false)
      inputRef.current?.focus()
    }
  }

  const handleDeleteComment = async (commentId) => {
    try {
      await apiDeleteComment(commentId)
      setComments(prev => prev.filter(c => c.id !== commentId))
    } catch {}
  }

  return (
    <motion.main
      className="flex-1 flex flex-col overflow-hidden"
      style={{
        background: 'var(--bg)',
        minWidth: 0,
        // Hint the browser to promote this layer to the GPU so the
        // exit-slide is composited rather than rasterized every
        // frame. Without it, mobile Safari was redrawing the post
        // body + comment list on each frame of the slide and the
        // animation stuttered.
        willChange: 'transform',
      }}
      // Entry animation removed deliberately — on mobile it ran in
      // parallel with the API fetch + heavy first-paint of the
      // comments list, and the layout work mid-slide produced
      // visible jank. Mounting at rest (x=0) means the user sees
      // the loading state immediately, no animation to fight with
      // it. Exit-only slide preserves the iOS-style spatial cue
      // they actually asked for: tap back → page slides right →
      // navigate(-1) returns them to the channel.
      initial={false}
      animate={{ x: exiting ? '100%' : 0 }}
      transition={{ duration: 0.36, ease: [0.32, 0.72, 0, 1] }}
    >

      {/* Header */}
      <div
        className="flex items-center gap-3 px-4 shrink-0 glass"
        style={{ height: 52, borderBottom: '1px solid var(--border)', zIndex: 10 }}
      >
        <button
          onClick={handleBack}
          className="w-8 h-8 rounded-xl flex items-center justify-center shrink-0"
          style={{ color: 'var(--text-2)', background: 'transparent' }}
          onMouseEnter={e => e.currentTarget.style.background = 'var(--surface-2)'}
          onMouseLeave={e => e.currentTarget.style.background = 'transparent'}
        >
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M15 18l-6-6 6-6" />
          </svg>
        </button>
        <p className="font-semibold" style={{ color: 'var(--text-1)', fontSize: 14, fontFamily: 'var(--font-display)' }}>
          {t('comments.pageTitle', 'Comments')}
        </p>
      </div>

      {/* Scrollable content */}
      <div className="flex-1 overflow-y-auto px-4 py-4 flex flex-col gap-4" style={{ minHeight: 0 }}>

        {loading ? (
          <div className="flex-1 flex items-center justify-center">
            <span style={{ fontSize: 13, color: 'var(--text-3)' }}>{t('channel.loading')}</span>
          </div>
        ) : !post ? (
          <div className="flex-1 flex items-center justify-center">
            <span style={{ fontSize: 13, color: 'var(--text-3)' }}>{t('channel.notFound')}</span>
          </div>
        ) : (
          <>
            {/* Post card */}
            <div
              className="rounded-2xl overflow-hidden"
              style={{ background: 'var(--surface-2)', border: '1px solid var(--border)' }}
            >
              {post.video_note_url ? (
                <div className="flex flex-col items-start gap-1 px-4 py-3">
                  <VideoNotePlayer
                    videoUrl={post.video_note_url}
                    isMine={false}
                    senderName={post.author_name}
                    messageId={`post-${post.id}`}
                    chatId={`channel-${channelId}`}
                    contextPath={`/chats/channel/${channelId}/post/${postId}`}
                    chatTitle={post?.channel_name || ''}
                  />
                  <p style={{ fontSize: 10, color: 'var(--text-3)', marginTop: 4 }}>
                    {formatDateTime(post.created_at, lang)}
                  </p>
                </div>
              ) : post.voice_url ? (
                <div className="flex flex-col items-start gap-1 p-3">
                  <div
                    className="rounded-2xl rounded-bl-md overflow-hidden"
                    style={{ ...RECV_BUBBLE_STYLE, minWidth: 240 }}
                  >
                    <VoicePlayer
                      voiceUrl={post.voice_url}
                      duration={post.voice_duration}
                      waveform={post.waveform_data}
                      isMine={false}
                      senderName={post.author_name}
                      messageId={`post-${post.id}`}
                      chatId={`channel-${channelId}`}
                      contextPath={`/chats/channel/${channelId}/post/${postId}`}
                    />
                  </div>
                  <p style={{ fontSize: 10, color: 'var(--text-3)', marginTop: 4 }}>
                    {formatDateTime(post.created_at, lang)}
                  </p>
                </div>
              ) : (
                <div className="px-4 py-3">
                  {post.image_url && (
                    <img
                      src={`${BASE_URL}${post.image_url}`}
                      alt=""
                      className="w-full rounded-xl block mb-2"
                      style={{ maxHeight: 320, objectFit: 'cover' }}
                    />
                  )}
                  {post.content && (
                    <div className="text-sm" style={{ color: 'var(--text-1)', whiteSpace: 'pre-wrap', wordBreak: 'break-word', lineHeight: 1.55 }}>
                      <RichText content={post.content} />
                    </div>
                  )}
                  <p style={{ fontSize: 10, color: 'var(--text-3)', marginTop: 6, textAlign: 'right' }}>
                    {post.is_edited && <span style={{ fontStyle: 'italic', marginRight: 4 }}>({t('channel.edited')})</span>}
                    {formatDateTime(post.created_at, lang)}
                  </p>
                </div>
              )}
            </div>

            {/* Comments section */}
            <div style={{ borderTop: '1px solid var(--border)', paddingTop: 12 }}>
              <p style={{ fontSize: 11, fontWeight: 600, color: 'var(--text-3)', textTransform: 'uppercase', letterSpacing: '0.05em', marginBottom: 10 }}>
                {t('comments.count', { count: comments.length })}
              </p>

              {comments.length === 0 ? (
                <p style={{ fontSize: 13, color: 'var(--text-3)' }}>{t('comments.noCommentsYet')}</p>
              ) : (
                <div className="flex flex-col gap-3">
                  {comments.map(c => (
                    <div key={c.id} className="flex items-start gap-2.5">
                      <div
                        className={`w-7 h-7 rounded-lg flex items-center justify-center text-white font-semibold shrink-0 overflow-hidden ${avatarClass(c.full_name)}`}
                        style={{ fontSize: 10 }}
                      >
                        {resolveAvatarUrl(c.avatar_url)
                          ? <img src={resolveAvatarUrl(c.avatar_url)} alt="" loading="lazy" decoding="async" className="w-full h-full object-cover" />
                          : getInitials(c.full_name)
                        }
                      </div>
                      <div className="flex-1 min-w-0">
                        <div className="flex items-baseline gap-1.5 flex-wrap">
                          <span style={{ fontSize: 12, fontWeight: 600, color: 'var(--text-2)' }}>{c.full_name}</span>
                          <span style={{ fontSize: 10, color: 'var(--text-3)' }}>{formatTime(c.created_at, lang)}</span>
                          {String(c.user_id) === String(user?.id) && (
                            <button
                              onClick={() => handleDeleteComment(c.id)}
                              style={{ fontSize: 11, color: 'var(--danger)', background: 'none', border: 'none', cursor: 'pointer', marginLeft: 'auto' }}
                            >
                              ×
                            </button>
                          )}
                        </div>
                        <p style={{ fontSize: 13, color: 'var(--text-1)', lineHeight: 1.45, wordBreak: 'break-word', marginTop: 2 }}>
                          {c.content}
                        </p>
                      </div>
                    </div>
                  ))}
                </div>
              )}
              <div ref={commentsEndRef} />
            </div>
          </>
        )}
      </div>

      {/* Comment input */}
      <form
        onSubmit={handleSubmit}
        className="shrink-0 flex items-center gap-2 px-4 py-3"
        style={{ borderTop: '1px solid var(--border)', background: 'var(--surface-1)' }}
      >
        <input
          ref={inputRef}
          type="text"
          value={input}
          onChange={e => setInput(e.target.value)}
          placeholder={t('comments.addPlaceholder')}
          className="flex-1 rounded-xl text-sm outline-none"
          style={{ background: 'var(--surface-2)', border: '1px solid var(--border-md)', color: 'var(--text-1)', padding: '9px 14px', fontFamily: 'var(--font-ui)' }}
          onFocus={e => { e.target.style.borderColor = 'var(--accent)'; e.target.style.boxShadow = '0 0 0 3px var(--accent-lo)' }}
          onBlur={e  => { e.target.style.borderColor = 'var(--border-md)'; e.target.style.boxShadow = 'none' }}
          onKeyDown={e => e.key === 'Enter' && !e.shiftKey && handleSubmit()}
        />
        <button
          type="submit"
          disabled={!input.trim() || sending}
          className="w-9 h-9 rounded-xl flex items-center justify-center text-white shrink-0 transition-all disabled:opacity-30"
          style={{ background: 'var(--accent)' }}
        >
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
            <path d="M12 19l9 2-9-18-9 18 9-2zm0 0v-8" />
          </svg>
        </button>
      </form>
    </motion.main>
  )
}
