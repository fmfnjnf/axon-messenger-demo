// GlobalSearchPanel — the discovery surface that takes over the sidebar
// while the global search input is focused but the query is still empty,
// just like Telegram. It mounts beneath the search bar and animates in
// from the top, replacing the chat list until the user blurs the input
// (handled by the parent: this component is dumb).
//
// Tab content map:
//
//   chats     → Frequent contacts strip + Recent dialogs list
//   channels  → vertical list of channels the user is subscribed to
//   photos    → grid of every image attachment seen across cached chats
//   links     → vertical list of every URL spotted in cached message text
//
// All sizing comes from the typography tokens (--fs-*, --avatar-*) so
// the panel scales between desktop (compact) and mobile (touch-first)
// without per-call-site tweaks.

import { memo, useState, useEffect, useRef } from 'react'
import { motion } from 'framer-motion'
import { useTranslation } from 'react-i18next'
import { resolveAvatarUrl, avatarClass, getInitials } from '../utils/avatar'
import { useFileBlob } from '../hooks/useFileBlob'

// Horizontal-scroll behaviour that survives the app's body-level
// `touch-action: pan-y` (set in index.css to keep PWA edge-swipe-back
// from fighting the chat scroll). The CSS `touch-action` spec takes
// the INTERSECTION of every ancestor's value, so once `body` has
// `pan-y`, no descendant can re-enable horizontal panning via CSS
// alone — `pan-y ∩ pan-x = ∅`. The fix is to handle the gesture
// ourselves: drive scrollLeft from raw touch / wheel events with
// passive: false so we can preventDefault and steal the gesture
// before the browser routes it into vertical scroll.
//
// Also doubles as a desktop quality-of-life win — vertical mouse-wheel
// becomes horizontal scroll inside this strip, which is what the user
// expects from a row of avatars.
function useHorizontalScroll(ref) {
  useEffect(() => {
    const el = ref.current
    if (!el) return

    // Wheel → horizontal. Only steal the gesture when the strip
    // actually has horizontal overflow (no point hijacking wheel on a
    // short list with no Frequent contacts) and when the wheel is
    // primarily vertical (a trackpad two-finger horizontal swipe
    // already scrolls correctly — leave it alone).
    const onWheel = (e) => {
      if (el.scrollWidth <= el.clientWidth) return
      if (Math.abs(e.deltaX) > Math.abs(e.deltaY)) return
      e.preventDefault()
      el.scrollLeft += e.deltaY
    }

    // Touch → horizontal. 4-pixel threshold separates a tap from a
    // drag; without it, tapping an avatar would also nudge the strip
    // by a pixel or two before the click fires, and momentum scroll
    // would fire from a stationary tap because of micro-jitter.
    let touchStartX = 0
    let touchStartScroll = 0
    let touchDragging = false

    const onTouchStart = (e) => {
      if (e.touches.length !== 1) return
      touchStartX = e.touches[0].clientX
      touchStartScroll = el.scrollLeft
      touchDragging = false
    }
    const onTouchMove = (e) => {
      if (e.touches.length !== 1) return
      const dx = e.touches[0].clientX - touchStartX
      if (!touchDragging && Math.abs(dx) > 4) touchDragging = true
      if (touchDragging) {
        // preventDefault overrides body's `pan-y` for this strip — the
        // browser stops trying to scroll the page vertically and lets
        // us own the gesture. Requires passive:false on the listener.
        e.preventDefault()
        el.scrollLeft = touchStartScroll - dx
      }
    }
    const onTouchReset = () => { touchDragging = false }

    // Mouse → horizontal. Click-and-drag-to-scroll, the convention from
    // Trello / Finder column view / Twitter media tray. Mirrors the
    // touch path: same 4-pixel threshold, same scrollLeft math. Two
    // extra concerns specific to mouse:
    //
    //   1. Move + up have to listen on `window`, not `el` — once the
    //      cursor leaves the strip mid-drag, an `el`-bound listener
    //      stops firing and the strip "sticks" mid-scroll.
    //
    //   2. After a real drag, the next `click` event has to be eaten,
    //      otherwise letting go on top of an avatar button would fire
    //      that button's onClick (= the user navigates instead of
    //      finishing their scroll). A capture-phase window listener
    //      runs before any React handler so stopPropagation works.
    let mouseStartX = 0
    let mouseStartScroll = 0
    let mouseActive = false
    let mouseDragging = false

    const onMouseDown = (e) => {
      if (e.button !== 0) return                       // left button only
      mouseStartX = e.clientX
      mouseStartScroll = el.scrollLeft
      mouseActive = true
      mouseDragging = false
    }
    const onMouseMove = (e) => {
      if (!mouseActive) return
      const dx = e.clientX - mouseStartX
      if (!mouseDragging && Math.abs(dx) > 4) {
        mouseDragging = true
        document.body.style.userSelect = 'none'        // no text drag-select
        el.style.cursor = 'grabbing'
      }
      if (mouseDragging) {
        e.preventDefault()
        el.scrollLeft = mouseStartScroll - dx
      }
    }
    const eatNextClick = (e) => {
      e.preventDefault()
      e.stopPropagation()
      window.removeEventListener('click', eatNextClick, true)
    }
    const onMouseUp = () => {
      if (mouseDragging) {
        document.body.style.userSelect = ''
        el.style.cursor = 'grab'
        // Capture-phase so it intercepts the click before React's
        // synthetic dispatch hands it to the avatar button.
        window.addEventListener('click', eatNextClick, true)
      }
      mouseActive = false
      mouseDragging = false
    }

    // Subtle "draggable" affordance — cursor goes grab on hover, no
    // change on touch (no cursor anyway). Resetting in cleanup so the
    // strip doesn't remember a stale `grabbing` after unmount.
    el.style.cursor = 'grab'

    el.addEventListener('wheel',       onWheel,      { passive: false })
    el.addEventListener('touchstart',  onTouchStart, { passive: true })
    el.addEventListener('touchmove',   onTouchMove,  { passive: false })
    el.addEventListener('touchend',    onTouchReset, { passive: true })
    el.addEventListener('touchcancel', onTouchReset, { passive: true })
    el.addEventListener('mousedown',   onMouseDown)
    window.addEventListener('mousemove', onMouseMove)
    window.addEventListener('mouseup',   onMouseUp)
    return () => {
      el.removeEventListener('wheel',       onWheel)
      el.removeEventListener('touchstart',  onTouchStart)
      el.removeEventListener('touchmove',   onTouchMove)
      el.removeEventListener('touchend',    onTouchReset)
      el.removeEventListener('touchcancel', onTouchReset)
      el.removeEventListener('mousedown',   onMouseDown)
      window.removeEventListener('mousemove', onMouseMove)
      window.removeEventListener('mouseup',   onMouseUp)
      window.removeEventListener('click',    eatNextClick, true)
      // Defensive: if a drag was in flight when the row unmounted,
      // user-select would stay disabled on body until next interaction.
      document.body.style.userSelect = ''
      el.style.cursor = ''
    }
  }, [ref])
}

// ── Helpers ──────────────────────────────────────────────────────────
function formatShortDate(value) {
  if (!value) return ''
  try {
    const d = new Date(value)
    const now = new Date()
    const sameDay = d.getFullYear() === now.getFullYear()
      && d.getMonth() === now.getMonth()
      && d.getDate() === now.getDate()
    if (sameDay) {
      return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
    }
    return d.toLocaleDateString([], { day: 'numeric', month: 'short' })
  } catch {
    return ''
  }
}

function hostnameOf(url) {
  try { return new URL(url).hostname.replace(/^www\./, '') } catch { return url }
}

// ── Tabs ─────────────────────────────────────────────────────────────
function FilterTabs({ tabs, activeTab, onTabChange, ariaLabel }) {
  const scrollRef = useRef(null)
  useHorizontalScroll(scrollRef)
  return (
    <div
      ref={scrollRef}
      className="no-scrollbar"
      style={{
        display: 'flex',
        gap: 4,
        overflowX: 'auto',
        overflowY: 'hidden',
        WebkitOverflowScrolling: 'touch',
        padding: '4px 12px 0',
        borderBottom: '1px solid var(--border)',
      }}
      role="tablist"
      aria-label={ariaLabel}
    >
      {tabs.map(tab => {
        const isActive = tab.key === activeTab
        return (
          <button
            key={tab.key}
            role="tab"
            aria-selected={isActive}
            onClick={() => onTabChange?.(tab.key)}
            style={{
              flexShrink: 0,
              padding: '10px 14px 12px',
              background: 'transparent',
              border: 'none',
              borderBottom: `2px solid ${isActive ? 'var(--accent)' : 'transparent'}`,
              color: isActive ? 'var(--accent)' : 'var(--text-2)',
              fontSize: 'var(--fs-service)',
              fontFamily: 'var(--font-ui)',
              fontWeight: isActive ? 600 : 500,
              letterSpacing: '0.01em',
              cursor: 'pointer',
              transition: 'color 0.15s, border-color 0.15s',
              whiteSpace: 'nowrap',
              WebkitTapHighlightColor: 'transparent',
            }}
          >
            {tab.label}
          </button>
        )
      })}
    </div>
  )
}

// ── Frequent contacts (horizontal avatar row) ────────────────────────
const FREQUENT_AVATAR = 56

function FrequentRow({ items, title = 'Frequent contacts', moreLabel = 'Show more', onShowMore, onSelect }) {
  const scrollRef = useRef(null)
  useHorizontalScroll(scrollRef)
  if (!items || items.length === 0) return null
  return (
    <section style={{ paddingTop: 16 }}>
      <SectionHeader title={title} action={moreLabel} onAction={onShowMore} />
      <div
        ref={scrollRef}
        className="no-scrollbar"
        style={{
          display: 'flex',
          gap: 14,
          overflowX: 'auto',
          overflowY: 'hidden',
          WebkitOverflowScrolling: 'touch',
          padding: '8px 16px 4px',
          overscrollBehaviorX: 'contain',
        }}
      >
        {items.map(person => {
          const photo = resolveAvatarUrl(person.avatar_url)
          return (
            <button
              key={person.id}
              type="button"
              onClick={() => onSelect?.(person)}
              style={{
                flexShrink: 0,
                width: FREQUENT_AVATAR + 8,
                background: 'transparent',
                border: 'none',
                padding: 0,
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                gap: 6,
                cursor: 'pointer',
                WebkitTapHighlightColor: 'transparent',
              }}
              aria-label={person.full_name}
            >
              <div
                className={`rounded-full overflow-hidden ${avatarClass(person.full_name)}`}
                style={{
                  width: FREQUENT_AVATAR,
                  height: FREQUENT_AVATAR,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  color: '#fff',
                  fontWeight: 600,
                  fontSize: 18,
                  flexShrink: 0,
                }}
              >
                {photo
                  ? <img
                      src={photo}
                      alt=""
                      width={FREQUENT_AVATAR}
                      height={FREQUENT_AVATAR}
                      loading="lazy"
                      decoding="async"
                      style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                    />
                  : getInitials(person.full_name)
                }
              </div>
              <span
                style={{
                  width: '100%',
                  textAlign: 'center',
                  fontSize: 'var(--fs-list-time)',
                  lineHeight: 1.25,
                  color: 'var(--text-1)',
                  whiteSpace: 'nowrap',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                }}
              >
                {person.full_name?.split(' ')[0] || person.full_name}
              </span>
            </button>
          )
        })}
      </div>
    </section>
  )
}

// ── Recent list (vertical) ───────────────────────────────────────────
function RecentList({ items, title = 'Recent', clearLabel = 'Clear', onClear, onSelect }) {
  if (!items || items.length === 0) return null
  return (
    <section style={{ paddingTop: 12 }}>
      <SectionHeader title={title} action={clearLabel} onAction={onClear} actionDanger />
      <ul style={{ listStyle: 'none', margin: 0, padding: '4px 0 16px' }}>
        {items.map(item => (
          <li key={item.id}>
            <DialogRow item={item} onSelect={onSelect} />
          </li>
        ))}
      </ul>
    </section>
  )
}

// Generic row — used by Recent and Channels lists. Both render the same
// avatar + title + subtitle + unread layout, so deduplicating prevents
// drift if either gets a future style tweak.
function DialogRow({ item, onSelect }) {
  const photo = resolveAvatarUrl(item.avatar_url)
  const subtitleColor = item.online ? 'var(--online)' : 'var(--text-3)'
  const hasUnread = Number(item.unread_count) > 0
  return (
    <button
      type="button"
      onClick={() => onSelect?.(item)}
      className="list-row-hover"
      style={{
        width: '100%',
        display: 'flex',
        alignItems: 'center',
        gap: 12,
        padding: '8px 16px',
        background: 'transparent',
        border: 'none',
        textAlign: 'left',
        cursor: 'pointer',
        WebkitTapHighlightColor: 'transparent',
      }}
    >
      <div
        className={`rounded-full overflow-hidden ${avatarClass(item.title)}`}
        style={{
          width: 'var(--avatar-list)',
          height: 'var(--avatar-list)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          color: '#fff',
          fontWeight: 600,
          fontSize: 14,
          flexShrink: 0,
        }}
      >
        {photo
          ? <img
              src={photo}
              alt=""
              loading="lazy"
              decoding="async"
              style={{ width: '100%', height: '100%', objectFit: 'cover' }}
            />
          : getInitials(item.title)
        }
      </div>
      <div style={{ flex: 1, minWidth: 0 }}>
        <div
          style={{
            color: 'var(--text-1)',
            fontSize: 'var(--fs-list-name)',
            fontWeight: 600,
            lineHeight: 1.25,
            letterSpacing: '-0.01em',
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            whiteSpace: 'nowrap',
          }}
        >
          {item.title}
        </div>
        {item.subtitle && (
          <div
            style={{
              marginTop: 2,
              color: subtitleColor,
              fontSize: 'var(--fs-list-preview)',
              lineHeight: 1.3,
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
            }}
          >
            {item.subtitle}
          </div>
        )}
      </div>
      {hasUnread && (
        <span
          style={{
            background: 'var(--accent)',
            color: '#fff',
            fontSize: 11,
            fontWeight: 600,
            minWidth: 20,
            height: 20,
            padding: '0 6px',
            borderRadius: 999,
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
            flexShrink: 0,
            lineHeight: 1,
          }}
        >
          {Number(item.unread_count) > 99 ? '99+' : Number(item.unread_count)}
        </span>
      )}
    </button>
  )
}

// ── Photo grid ───────────────────────────────────────────────────────
// Each thumb fetches its own blob via the authenticated useFileBlob —
// chat attachments aren't on a public path, so a plain <img src=…>
// would 401. The shimmer placeholder paints during the request so the
// grid doesn't flicker as photos resolve out of order.
function PhotoThumb({ photo, onSelect, fallbackAriaLabel }) {
  const { blobUrl, loading } = useFileBlob(photo.thumbUrl)
  return (
    <button
      type="button"
      onClick={() => onSelect?.(photo)}
      style={{
        position: 'relative',
        aspectRatio: '1 / 1',
        background: 'var(--surface-2)',
        borderRadius: 6,
        overflow: 'hidden',
        border: 'none',
        padding: 0,
        cursor: 'pointer',
        WebkitTapHighlightColor: 'transparent',
      }}
      aria-label={photo.caption || fallbackAriaLabel}
    >
      {loading && <div className="skeleton" style={{ position: 'absolute', inset: 0 }} />}
      {blobUrl && (
        <img
          src={blobUrl}
          alt=""
          loading="lazy"
          decoding="async"
          style={{
            width: '100%',
            height: '100%',
            objectFit: 'cover',
            display: 'block',
          }}
        />
      )}
    </button>
  )
}

function PhotoGrid({ photos, loading, onSelect, emptyMessage, photoAriaLabel }) {
  if (loading && (!photos || photos.length === 0)) {
    return <LoadingState />
  }
  if (!photos || photos.length === 0) {
    return <EmptyState message={emptyMessage} />
  }
  return (
    <div
      style={{
        display: 'grid',
        // 3 columns on mobile feels right for thumbs at this density;
        // gap of 2 px keeps the grid reading as one continuous strip
        // (Telegram uses 1-2 px between photo cells).
        gridTemplateColumns: 'repeat(3, 1fr)',
        gap: 2,
        padding: '8px 8px 16px',
      }}
    >
      {photos.map(p => (
        <PhotoThumb key={p.id} photo={p} onSelect={onSelect} fallbackAriaLabel={photoAriaLabel} />
      ))}
    </div>
  )
}

// ── Links list ───────────────────────────────────────────────────────
function LinkRow({ link, onSelect }) {
  const host = hostnameOf(link.url)
  return (
    <button
      type="button"
      onClick={() => onSelect?.(link)}
      className="list-row-hover"
      style={{
        width: '100%',
        display: 'flex',
        alignItems: 'flex-start',
        gap: 12,
        padding: '10px 16px',
        background: 'transparent',
        border: 'none',
        textAlign: 'left',
        cursor: 'pointer',
        WebkitTapHighlightColor: 'transparent',
      }}
    >
      <div
        style={{
          width: 'var(--avatar-list)',
          height: 'var(--avatar-list)',
          borderRadius: 12,
          background: 'var(--accent-lo)',
          color: 'var(--accent-hi)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          flexShrink: 0,
          marginTop: 2,
        }}
      >
        <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M10 13a5 5 0 007.54.54l3-3a5 5 0 00-7.07-7.07l-1.72 1.71" />
          <path d="M14 11a5 5 0 00-7.54-.54l-3 3a5 5 0 007.07 7.07l1.71-1.71" />
        </svg>
      </div>
      <div style={{ flex: 1, minWidth: 0 }}>
        <div
          style={{
            color: 'var(--text-1)',
            fontSize: 'var(--fs-list-name)',
            fontWeight: 600,
            lineHeight: 1.25,
            letterSpacing: '-0.01em',
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            whiteSpace: 'nowrap',
          }}
        >
          {host}
        </div>
        <div
          style={{
            marginTop: 2,
            color: 'var(--accent-hi)',
            fontSize: 'var(--fs-list-preview)',
            lineHeight: 1.3,
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            whiteSpace: 'nowrap',
          }}
        >
          {link.url}
        </div>
        {link.context && (
          <div
            style={{
              marginTop: 2,
              color: 'var(--text-3)',
              fontSize: 'var(--fs-list-time)',
              lineHeight: 1.3,
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
            }}
          >
            {link.context}
          </div>
        )}
      </div>
      {link.date && (
        <span
          style={{
            color: 'var(--text-3)',
            fontSize: 'var(--fs-list-time)',
            lineHeight: 1.25,
            flexShrink: 0,
            marginTop: 4,
            fontVariantNumeric: 'tabular-nums',
          }}
        >
          {formatShortDate(link.date)}
        </span>
      )}
    </button>
  )
}

function LinksList({ links, loading, onSelect, emptyMessage }) {
  if (loading && (!links || links.length === 0)) {
    return <LoadingState />
  }
  if (!links || links.length === 0) {
    return <EmptyState message={emptyMessage} />
  }
  return (
    <ul style={{ listStyle: 'none', margin: 0, padding: '4px 0 16px' }}>
      {links.map(l => (
        <li key={l.id}>
          <LinkRow link={l} onSelect={onSelect} />
        </li>
      ))}
    </ul>
  )
}

// ── Section header (shared) ──────────────────────────────────────────
function SectionHeader({ title, action, onAction, actionDanger = false }) {
  return (
    <header
      style={{
        display: 'flex',
        alignItems: 'baseline',
        justifyContent: 'space-between',
        padding: '0 16px',
      }}
    >
      <h2
        style={{
          margin: 0,
          color: 'var(--text-1)',
          fontSize: 'var(--fs-list-name)',
          fontWeight: 600,
          letterSpacing: '-0.01em',
        }}
      >
        {title}
      </h2>
      {action && (
        <button
          type="button"
          onClick={onAction}
          style={{
            background: 'none',
            border: 'none',
            padding: '4px 0',
            color: actionDanger ? 'var(--danger)' : 'var(--accent-hi)',
            fontSize: 'var(--fs-service)',
            fontWeight: 500,
            cursor: 'pointer',
            WebkitTapHighlightColor: 'transparent',
          }}
        >
          {action}
        </button>
      )}
    </header>
  )
}

// ── Empty state ──────────────────────────────────────────────────────
function EmptyState({ message = 'Nothing here yet — start typing to search.' }) {
  return (
    <div
      style={{
        flex: 1,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '48px 32px',
        color: 'var(--text-3)',
        fontSize: 'var(--fs-msg)',
        textAlign: 'center',
        lineHeight: 'var(--lh-msg)',
      }}
    >
      {message}
    </div>
  )
}

// Tiny in-place spinner for the photos / links tabs while their fetch
// is in flight. Sized at 22 px so it matches the row height of an
// avatar — sits inside the same vertical band the empty state would
// occupy, so the layout doesn't jump when results land.
function LoadingState() {
  return (
    <div
      style={{
        flex: 1,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '48px 32px',
      }}
      role="status"
      aria-live="polite"
    >
      <span
        style={{
          width: 22,
          height: 22,
          border: '2px solid var(--border-md)',
          borderTopColor: 'var(--accent-hi)',
          borderRadius: '50%',
          display: 'inline-block',
          animation: 'spin 0.85s linear infinite',
        }}
      />
      <style>{`@keyframes spin { to { transform: rotate(360deg); } }`}</style>
    </div>
  )
}

// ── Main panel ───────────────────────────────────────────────────────
function GlobalSearchPanel({
  // Caller can override the tabs entirely (different label set, extra
  // tabs); otherwise we derive the standard 4-tab list from i18n.
  tabs: tabsProp,
  activeTab: controlledTab,
  onTabChange,
  // chats tab
  frequent = [],
  recent = [],
  onShowMoreFrequent,
  onClearRecent,
  onSelectFrequent,
  onSelectRecent,
  // channels tab
  channels = [],
  onSelectChannel,
  // photos tab
  photos = [],
  photosLoading = false,
  onSelectPhoto,
  // links tab
  links = [],
  linksLoading = false,
  onSelectLink,
  emptyMessage,
}) {
  const { t } = useTranslation()
  // Derive the standard tab set from i18n unless the caller passed
  // their own. Memoization isn't worth it — the array is 4 entries
  // and t() is fast.
  const tabs = tabsProp || [
    { key: 'chats',    label: t('discovery.tabs.chats') },
    { key: 'channels', label: t('discovery.tabs.channels') },
    { key: 'photos',   label: t('discovery.tabs.photos') },
    { key: 'links',    label: t('discovery.tabs.links') },
  ]
  const [internalTab, setInternalTab] = useState(tabs[0]?.key)
  const activeTab = controlledTab ?? internalTab
  const handleTabChange = (key) => {
    if (controlledTab === undefined) setInternalTab(key)
    onTabChange?.(key)
  }

  return (
    <motion.div
      initial={{ opacity: 0, y: -8 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: -8 }}
      transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
      style={{
        flex: 1,
        minHeight: 0,
        display: 'flex',
        flexDirection: 'column',
        background: 'var(--surface-1)',
        overscrollBehaviorY: 'contain',
      }}
      role="search"
      aria-label={t('discovery.ariaGlobalSearch')}
    >
      <FilterTabs
        tabs={tabs}
        activeTab={activeTab}
        onTabChange={handleTabChange}
        ariaLabel={t('discovery.ariaFilterTabs')}
      />

      <div
        style={{
          flex: 1,
          minHeight: 0,
          overflowY: 'auto',
          WebkitOverflowScrolling: 'touch',
        }}
      >
        {activeTab === 'chats' && (
          frequent.length === 0 && recent.length === 0
            ? <EmptyState message={emptyMessage || t('discovery.emptyDefault')} />
            : (
              <>
                <FrequentRow
                  items={frequent}
                  title={t('discovery.frequentTitle')}
                  moreLabel={t('discovery.showMore')}
                  onShowMore={onShowMoreFrequent}
                  onSelect={onSelectFrequent}
                />
                <RecentList
                  items={recent}
                  title={t('discovery.recentTitle')}
                  clearLabel={t('discovery.clear')}
                  onClear={onClearRecent}
                  onSelect={onSelectRecent}
                />
              </>
            )
        )}

        {activeTab === 'channels' && (
          channels.length === 0
            ? <EmptyState message={t('discovery.emptyChannels')} />
            : (
              <ul style={{ listStyle: 'none', margin: 0, padding: '8px 0 16px' }}>
                {channels.map(ch => (
                  <li key={ch.id}>
                    <DialogRow item={ch} onSelect={onSelectChannel} />
                  </li>
                ))}
              </ul>
            )
        )}

        {activeTab === 'photos' && (
          <PhotoGrid
            photos={photos}
            loading={photosLoading}
            onSelect={onSelectPhoto}
            emptyMessage={t('discovery.emptyPhotos')}
            photoAriaLabel={t('discovery.ariaPhoto')}
          />
        )}

        {activeTab === 'links' && (
          <LinksList
            links={links}
            loading={linksLoading}
            onSelect={onSelectLink}
            emptyMessage={t('discovery.emptyLinks')}
          />
        )}
      </div>
    </motion.div>
  )
}

export default memo(GlobalSearchPanel)
