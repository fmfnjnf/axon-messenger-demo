// DialogListItem — one row in the unified chat + channel list.
//
// Accepts a single `item` whose `kind` field ('chat' | 'channel') selects
// the render branches. Keeping both kinds in one component (instead of
// two switched upstream) means shared concerns — active highlight,
// hover, long-press hooks, avatar, draft preview — stay in one place
// and the sidebar loop can be a flat map over the merged array.
//
// Channels carry a tiny megaphone glyph next to the name as the visual
// marker; they don't track per-subscriber read state yet, so the unread
// badge is chat-only.

import { memo } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { getDateLocale } from '../i18n/index.js'
import { resolveAvatarUrl, avatarClass, getInitials } from '../utils/avatar'
import { useDraft } from '../utils/drafts'
import { useLongPress } from '../hooks/useLongPress'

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

// Small pin glyph shown next to the timestamp when the chat is pinned
// (pin_order > 0). Telegram-style: just the indicator that "this sits
// here because you put it here", no number. The accent tint matches
// the unread badge colour so the row visually advertises "attention".
function PinIcon() {
  return (
    <svg
      width="11" height="11" viewBox="0 0 24 24"
      fill="currentColor"
      aria-hidden
      style={{ color: 'var(--accent-hi)', flexShrink: 0 }}
    >
      <path d="M16 3l5 5-1.5 1.5-1.8-1.8-4.6 4.6.7 4.3-1.5 1.5-4.3-4.3L3 19l-1-1 5.1-5.1-4.3-4.3L4.3 7l4.3.7 4.6-4.6L11.4 1.3 12.9-.2 16 3z" transform="translate(0 2)" />
    </svg>
  )
}

function MegaphoneBadge() {
  return (
    <span
      className="shrink-0 inline-flex items-center justify-center rounded-md"
      aria-label="Канал"
      title="Канал"
      style={{
        width: 16,
        height: 16,
        background: 'rgba(91,124,246,0.16)',
        color: 'var(--accent-hi)',
      }}
    >
      <svg width="9" height="9" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.3" strokeLinecap="round" strokeLinejoin="round">
        <path d="M11 5.882V19.24a1.76 1.76 0 01-3.417.592l-2.147-6.15M18 13a3 3 0 100-6M5.436 13.683A4.001 4.001 0 017 6h1.832c4.1 0 7.625-1.234 9.168-3v14c-1.543-1.766-5.067-3-9.168-3H7a3.988 3.988 0 01-1.564-.317z" />
      </svg>
    </span>
  )
}

// Shape the preview snippet for either kind. For channels, we translate
// the most recent post's content / image / voice into a minimal label;
// chats already carry a server-computed `last_message` string.
function derivePreview(item, t) {
  if (item.kind === 'channel') {
    if (item.last_post_content) return item.last_post_content
    if (item.last_post_image_url) return '📷 Фото'
    if (item.last_post_voice_url) return '🎙 Голосовое'
    return t('chatItem.noMessages')
  }
  return item.last_message || (item.is_self_chat ? t('chatItem.personalNotes') : t('chatItem.noMessages'))
}

function DialogListItem({ item, onContextMenu, onClick }) {
  const { id: routeChatId, channelId: routeChannelId } = useParams()
  const navigate = useNavigate()
  const { t, i18n } = useTranslation()

  // iOS Safari does not reliably fire `contextmenu` on long-press of a
  // <button>: the native touch-callout wins and our menu never opens,
  // which is what broke "Закрепить чат" on iPhone even though the
  // desktop right-click path kept working. Synthesize a mousedown-shaped
  // payload so the parent's existing handler (reads clientX/clientY)
  // needs no changes. Item is passed as the second arg so the parent
  // can keep a single stable onContextMenu callback (memoization win)
  // instead of binding a per-item closure on every render.
  const longPress = useLongPress((x, y) => {
    onContextMenu?.({ clientX: x, clientY: y, preventDefault: () => {} }, item)
  })

  const isChannel = item.kind === 'channel'
  const isActive  = isChannel
    ? String(routeChannelId) === String(item.id)
    : String(routeChatId)    === String(item.id)

  const isMutedUntil = item.my_muted_until && new Date(item.my_muted_until) > new Date()
  // pin_order now comes from user_pins (migration 032) for BOTH chats
  // and channels, so the badge works uniformly. 0 = unpinned.
  const isPinned = Number(item.pin_order) > 0

  // Unified display fields — channels fill them from their own columns
  // when the merge happens upstream, so both kinds read the same names.
  const displayName = isChannel
    ? (item.name || '—')
    : (item.is_self_chat ? t('chat.savedMessages') : (item.display_name || item.name))

  const displayPhoto = isChannel
    ? item.avatar_url
    : (item.display_photo !== undefined ? item.display_photo : item.photo_url)

  const timestamp = isChannel ? item.last_post_at : item.last_message_at

  const draft     = useDraft(isChannel ? null : item.id)
  const hasUnread = !isChannel && Number(item.unread_count) > 0
  const showDraft = !!draft && !hasUnread

  const navigateTarget = isChannel ? `/chats/channel/${item.id}` : `/chats/${item.id}`
  // Default behaviour navigates to the chat's tail. The search results
  // section overrides this with an `onClick` that sets a pending anchor
  // first, so a click from the global search input lands on the matching
  // message instead of the bottom of the chat.
  const handleClick = onClick ? () => onClick(item) : () => navigate(navigateTarget)

  return (
    <button
      onClick={handleClick}
      className={`list-row-hover w-full flex items-center gap-3 px-3 py-3 rounded-xl text-left relative${isActive ? ' list-row-active' : ''}`}
      style={{
        background: isActive ? 'rgba(91,124,246,0.08)' : 'transparent',
        border: `1px solid ${isActive ? 'rgba(91,124,246,0.18)' : 'transparent'}`,
        // Asymmetric transition: fade IN to active, snap OUT to inactive.
        // CSS reads transition-* from the after-change frame, so leaving
        // the active state with `transition: none` skips the 200ms fade.
        // Why: on mobile, exiting a chat slides the sidebar back into
        // view at the same time the row's isActive flips false. The
        // fade-out then plays as the sidebar emerges, which reads as
        // "the chat I just left is being pressed". Snapping out kills
        // that ghost-press; the fade-in on selection is preserved.
        transition: isActive ? 'background 0.2s ease-in-out, border-color 0.2s ease-in-out' : 'none',
        // Kill the iOS long-press callout so our useLongPress timer wins
        // and the context menu actually opens on iPhone. Without this,
        // Safari shows its system "Copy / Share / Look Up" panel first
        // and swallows the gesture.
        WebkitTouchCallout: 'none',
        WebkitUserSelect:   'none',
        userSelect:         'none',
      }}
      // Hover hint moved to CSS (.list-row-hover:hover gated by
      // @media (hover: hover) and (pointer: fine) in index.css).
      // The previous JS pair fired on touch via synthesized mouse
      // events and stuck after a swipe-back gesture — the row read
      // as "hovered" when the user returned to the chat list.
      onContextMenu={onContextMenu ? (e) => { e.preventDefault(); onContextMenu(e, item) } : undefined}
      {...(onContextMenu ? longPress : {})}
    >
      {isActive && (
        <div
          className="absolute left-0 top-1/2 -translate-y-1/2 rounded-r"
          style={{ width: 3, height: 28, background: 'var(--accent)', boxShadow: '0 0 8px var(--accent-glow)' }}
        />
      )}

      {/* Avatar — sized via --avatar-list so the row scales between the
          desktop (48 px) and mobile (52 px) Telegram densities without
          tweaking each call site. */}
      {item.is_self_chat ? (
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
            // NOT lazy: list-row avatars re-mount whenever React.memo's
            // shallow-compare gate fires (a chat metadata change on
            // any row can flip the parent's reference, etc.). Lazy
            // defers paint past intersection-observer round-trip even
            // when the bytes are already in HTTP cache, producing
            // visible flicker on every remount. eager + the file API's
            // 24h Cache-Control header repaints from memory in the
            // same frame.
            ? <img src={resolveAvatarUrl(displayPhoto)} alt={displayName} decoding="async" fetchPriority="high" className="w-full h-full object-cover" />
            : getInitials(displayName)
          }
        </div>
      )}

      {/* Text column — tight 2-line stack. mb-0.5 between the two rows
          would be 2 px on top of each row's natural line-height; with the
          larger Telegram type scale that read as too airy, so the rows
          are stacked back-to-back and let the line-heights breathe. */}
      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-1.5">
          <span
            className="font-semibold truncate"
            style={{
              color: 'var(--text-1)',
              fontFamily: 'var(--font-ui)',
              fontSize: 'var(--fs-list-name)',
              lineHeight: 1.25,
              letterSpacing: '-0.01em',
              flex: '0 1 auto',
              minWidth: 0,
            }}
          >
            {displayName}
          </span>
          {isChannel && <MegaphoneBadge />}
          <span
            className="shrink-0 ml-auto flex items-center gap-1"
            style={{
              color: 'var(--text-3)',
              fontSize: 'var(--fs-list-time)',
              lineHeight: 1.25,
              fontVariantNumeric: 'tabular-nums',
            }}
          >
            {isPinned && <PinIcon />}
            {formatTime(timestamp, i18n.language)}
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
              derivePreview(item, t)
            )}
          </span>
          {hasUnread && (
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
              {Number(item.unread_count) > 99 ? '99+' : Number(item.unread_count)}
            </span>
          )}
          {isMutedUntil && !hasUnread && (
            <span style={{ color: 'var(--text-3)', opacity: 0.6 }}><BellOffIcon /></span>
          )}
        </div>
      </div>
    </button>
  )
}

// Custom React.memo comparator. The parent re-creates each `dialog` object
// on every render (chats.map(c => ({ ...c, kind: 'chat' })) inside its
// useMemo), so a default shallow compare would always see `prev.item !==
// next.item` and re-render every list row on every parent state change —
// even when the row's visible content is identical. Comparing the actual
// fields used by this component skips the work in the common case (a
// single chat changed; the other 30-80 stayed the same).
//
// Add a field here only if it's read in the JSX above. Fields fetched by
// hooks (useDraft, useTranslation, useParams) reach the component through
// React subscriptions and re-render this row on their own; memo doesn't
// block them.
function dialogItemPropsEqual(prev, next) {
  if (prev.onClick       !== next.onClick)       return false
  if (prev.onContextMenu !== next.onContextMenu) return false
  const a = prev.item, b = next.item
  if (a === b) return true
  return (
    a.id                  === b.id &&
    a.kind                === b.kind &&
    a.is_self_chat        === b.is_self_chat &&
    a.display_name        === b.display_name &&
    a.name                === b.name &&
    a.display_photo       === b.display_photo &&
    a.photo_url           === b.photo_url &&
    a.avatar_url          === b.avatar_url &&
    a.last_message        === b.last_message &&
    a.last_message_at     === b.last_message_at &&
    a.last_post_content   === b.last_post_content &&
    a.last_post_image_url === b.last_post_image_url &&
    a.last_post_voice_url === b.last_post_voice_url &&
    a.last_post_at        === b.last_post_at &&
    a.unread_count        === b.unread_count &&
    a.my_muted_until      === b.my_muted_until &&
    a.pin_order           === b.pin_order
  )
}

export default memo(DialogListItem, dialogItemPropsEqual)
