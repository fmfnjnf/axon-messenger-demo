import { useNavigate, useParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { getDateLocale } from '../i18n/index.js'
import { resolveAvatarUrl, avatarClass, getInitials } from '../utils/avatar'
import { useDraft } from '../utils/drafts'

function formatTime(dateStr, lang) {
  if (!dateStr) return ''
  const locale = getDateLocale(lang)
  const date = new Date(dateStr)
  const now = new Date()
  const diff = now - date
  const oneDay = 86400000
  if (diff < oneDay && date.getDate() === now.getDate())
    return date.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' })
  if (diff < 7 * oneDay)
    return date.toLocaleDateString(locale, { weekday: 'short' })
  return date.toLocaleDateString(locale, { month: 'short', day: 'numeric' })
}

function BellOffIcon() {
  return (
    <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M13.73 21a2 2 0 0 1-3.46 0"/>
      <path d="M18.63 13A17.89 17.89 0 0 1 18 8"/>
      <path d="M6.26 6.26A5.86 5.86 0 0 0 6 8c0 7-3 9-3 9h14"/>
      <path d="M18 8a6 6 0 0 0-9.33-5"/>
      <line x1="1" y1="1" x2="23" y2="23"/>
    </svg>
  )
}

export default function ChatItem({ chat, onContextMenu }) {
  const { id } = useParams()
  const navigate = useNavigate()
  const { t, i18n } = useTranslation()
  const isActive = String(id) === String(chat.id)
  const isMutedUntil = chat.my_muted_until && new Date(chat.my_muted_until) > new Date()

  const displayName  = chat.is_self_chat ? t('chat.savedMessages') : (chat.display_name || chat.name)
  const displayPhoto = chat.display_photo !== undefined ? chat.display_photo : chat.photo_url

  // A draft pre-empts "last_message" preview, but only when the user has
  // no unread incoming messages — Telegram treats an unread badge as more
  // important than a half-typed reply.
  const draft    = useDraft(chat.id)
  const hasUnread = Number(chat.unread_count) > 0
  const showDraft = !!draft && !hasUnread

  return (
    <button
      onClick={() => navigate(`/chats/${chat.id}`)}
      className={`list-row-hover w-full flex items-center gap-3 px-3 py-3 rounded-xl text-left relative${isActive ? ' list-row-active' : ''}`}
      style={{
        background: isActive ? 'rgba(91,124,246,0.08)' : 'transparent',
        border: `1px solid ${isActive ? 'rgba(91,124,246,0.18)' : 'transparent'}`,
        transition: 'all 0.2s ease-in-out',
      }}
      // Hover via CSS (.list-row-hover) — see index.css. JS handlers
      // fired on touch and stuck after a swipe-back gesture.
      onContextMenu={onContextMenu ? (e) => { e.preventDefault(); onContextMenu(e) } : undefined}
    >
      {isActive && (
        <div
          className="absolute left-0 top-1/2 -translate-y-1/2 rounded-r"
          style={{ width: 3, height: 28, background: 'var(--accent)', boxShadow: '0 0 8px var(--accent-glow)' }}
        />
      )}

      {/* Avatar — sizing via --avatar-list. */}
      {chat.is_self_chat ? (
        <div
          className="rounded-full flex items-center justify-center shrink-0"
          style={{ background: 'var(--accent)', width: 'var(--avatar-list)', height: 'var(--avatar-list)' }}
        >
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="white" strokeWidth="2">
            <path strokeLinecap="round" strokeLinejoin="round" d="M5 5a2 2 0 012-2h10a2 2 0 012 2v16l-7-3.5L5 21V5z" />
          </svg>
        </div>
      ) : (
        <div
          className={`rounded-full flex items-center justify-center text-white font-semibold shrink-0 overflow-hidden ${avatarClass(displayName)}`}
          style={{ width: 'var(--avatar-list)', height: 'var(--avatar-list)', fontSize: 14 }}
        >
          {resolveAvatarUrl(displayPhoto)
            ? <img src={resolveAvatarUrl(displayPhoto)} alt={displayName} decoding="async" fetchPriority="high" className="w-full h-full object-cover" />
            : getInitials(displayName)
          }
        </div>
      )}

      {/* Text */}
      <div className="flex-1 min-w-0">
        <div className="flex items-center justify-between gap-2">
          <span
            className="font-semibold truncate"
            style={{
              color: 'var(--text-1)',
              fontFamily: 'var(--font-ui)',
              fontSize: 'var(--fs-list-name)',
              lineHeight: 1.25,
              letterSpacing: '-0.01em',
            }}
          >
            {displayName}
          </span>
          <span
            className="shrink-0"
            style={{
              color: 'var(--text-3)',
              fontSize: 'var(--fs-list-time)',
              lineHeight: 1.25,
              fontVariantNumeric: 'tabular-nums',
            }}
          >
            {formatTime(chat.last_message_at, i18n.language)}
          </span>
        </div>
        <div className="flex items-center justify-between gap-2" style={{ marginTop: 2 }}>
          <span
            className="truncate"
            style={{
              color: 'var(--text-3)',
              fontSize: 'var(--fs-list-preview)',
              lineHeight: 1.3,
              opacity: 0.9,
              minWidth: 0,
            }}
          >
            {showDraft ? (
              <>
                <span style={{ color: 'var(--danger)', fontWeight: 600 }}>{t('chatItem.draft')}</span>
                {': '}
                {draft}
              </>
            ) : (
              chat.last_message || (chat.is_self_chat ? t('chatItem.personalNotes') : t('chatItem.noMessages'))
            )}
          </span>
          {Number(chat.unread_count) > 0 && (
            <span
              className="font-semibold rounded-full flex items-center justify-center shrink-0 gap-1"
              style={{
                background: isMutedUntil ? 'var(--surface-3)' : 'var(--accent)',
                color:      isMutedUntil ? 'var(--text-3)'    : 'white',
                fontSize: 11, minWidth: 20, height: 20, padding: '0 6px',
                lineHeight: 1,
              }}
            >
              {isMutedUntil && <BellOffIcon />}
              {Number(chat.unread_count) > 99 ? '99+' : Number(chat.unread_count)}
            </span>
          )}
          {isMutedUntil && Number(chat.unread_count) === 0 && (
            <span style={{ color: 'var(--text-3)', opacity: 0.6 }}><BellOffIcon /></span>
          )}
        </div>
      </div>
    </button>
  )
}
