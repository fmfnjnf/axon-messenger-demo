// FolderTabs — horizontal tab strip over the chat list (Telegram-style
// folders). First tab is always "All"; the rest are user-defined folders.
// Each custom tab carries an aggregated unread count and supports a
// long-press gesture to jump straight into "edit this folder" mode.
//
// Scroll behavior:
//   • overflow-x auto + scroll-snap gives native swipe-scroll on mobile
//     (satisfies the brief's "swipe gestures" requirement).
//   • When the active tab changes programmatically (e.g. via chat-list
//     swipe), we also scroll it into view so the user can see what they
//     just switched to.

import { useCallback, useEffect, useMemo, useRef } from 'react'
import { motion } from 'framer-motion'

const LONG_PRESS_MS    = 480
const LONG_PRESS_RANGE = 12   // px — pointer must stay within this radius

function sumUnread(chats, ids) {
  if (!ids) {
    return chats.reduce((s, c) => s + (Number(c.unread_count) || 0), 0)
  }
  const set = new Set(ids.map(Number))
  return chats
    .filter(c => set.has(Number(c.id)))
    .reduce((s, c) => s + (Number(c.unread_count) || 0), 0)
}

function Badge({ count }) {
  if (!count) return null
  return (
    <span
      style={{
        minWidth: 18,
        height: 18,
        padding: '0 5px',
        marginLeft: 6,
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        borderRadius: 99,
        background: 'var(--accent)',
        color: '#fff',
        fontSize: 10,
        fontWeight: 700,
        lineHeight: 1,
        fontVariantNumeric: 'tabular-nums',
        boxShadow: '0 0 0 2px rgba(91,124,246,0.18)',
      }}
    >
      {count > 99 ? '99+' : count}
    </span>
  )
}

function TabPill({ tab, active, unread, onActivate, onLongPress }) {
  const pressTimer = useRef(null)
  const pressOrigin = useRef(null)
  const firedLongPress = useRef(false)

  const cleanup = () => {
    if (pressTimer.current) {
      clearTimeout(pressTimer.current)
      pressTimer.current = null
    }
  }

  const handleDown = useCallback((e) => {
    if (!onLongPress) return
    firedLongPress.current = false
    pressOrigin.current = { x: e.clientX, y: e.clientY }
    pressTimer.current = setTimeout(() => {
      firedLongPress.current = true
      onLongPress()
      // Soft haptic — iOS respects this when available
      if (typeof navigator !== 'undefined' && navigator.vibrate) {
        try { navigator.vibrate(10) } catch {}
      }
    }, LONG_PRESS_MS)
  }, [onLongPress])

  const handleMove = useCallback((e) => {
    if (!pressTimer.current || !pressOrigin.current) return
    const dx = e.clientX - pressOrigin.current.x
    const dy = e.clientY - pressOrigin.current.y
    if (Math.hypot(dx, dy) > LONG_PRESS_RANGE) cleanup()
  }, [])

  const handleUp = useCallback(() => {
    cleanup()
  }, [])

  const handleClick = useCallback(() => {
    if (firedLongPress.current) {
      firedLongPress.current = false
      return
    }
    onActivate()
  }, [onActivate])

  useEffect(() => () => cleanup(), [])

  const isAll = tab.id === 'all'

  return (
    <motion.button
      type="button"
      onClick={handleClick}
      onPointerDown={handleDown}
      onPointerMove={handleMove}
      onPointerUp={handleUp}
      onPointerCancel={handleUp}
      onPointerLeave={handleUp}
      whileTap={{ scale: 0.96 }}
      className="relative shrink-0 flex items-center rounded-lg transition-colors"
      data-folder-tab={tab.id}
      style={{
        padding: '7px 12px',
        scrollSnapAlign: 'start',
        border: `1px solid ${active ? 'rgba(91,124,246,0.42)' : 'rgba(255,255,255,0.06)'}`,
        background: active ? 'rgba(91,124,246,0.14)' : 'transparent',
        color: active ? 'var(--text-1)' : 'var(--text-2)',
        fontFamily: 'var(--font-ui)',
        fontSize: 12.5,
        fontWeight: active ? 600 : 500,
        letterSpacing: '-0.005em',
        whiteSpace: 'nowrap',
        WebkitTapHighlightColor: 'transparent',
        boxShadow: active ? '0 0 18px rgba(91,124,246,0.18)' : 'none',
      }}
    >
      {tab.icon && !isAll && (
        <span
          aria-hidden
          style={{ fontSize: 13, lineHeight: 1, marginRight: 6, filter: active ? 'none' : 'saturate(0.85)' }}
        >
          {tab.icon}
        </span>
      )}
      <span style={{ position: 'relative' }}>{tab.name}</span>
      <Badge count={unread} />
      {active && (
        <motion.span
          layoutId="folder-underline"
          transition={{ type: 'spring', stiffness: 520, damping: 34 }}
          style={{
            position: 'absolute',
            left: 10,
            right: 10,
            bottom: -5,
            height: 2,
            background: 'var(--accent)',
            borderRadius: 2,
            boxShadow: '0 0 10px var(--accent-glow)',
          }}
        />
      )}
    </motion.button>
  )
}

function PlusButton({ onClick }) {
  return (
    <motion.button
      type="button"
      onClick={onClick}
      whileTap={{ scale: 0.92 }}
      className="shrink-0 flex items-center justify-center rounded-lg transition-colors"
      title="Настроить папки"
      aria-label="Настроить папки"
      style={{
        width: 30,
        height: 30,
        border: '1px dashed rgba(255,255,255,0.14)',
        background: 'transparent',
        color: 'var(--text-2)',
        WebkitTapHighlightColor: 'transparent',
      }}
      onMouseEnter={e => { e.currentTarget.style.background = 'var(--surface-2)'; e.currentTarget.style.color = 'var(--accent-hi)' }}
      onMouseLeave={e => { e.currentTarget.style.background = 'transparent';       e.currentTarget.style.color = 'var(--text-2)' }}
    >
      <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.3" strokeLinecap="round" strokeLinejoin="round">
        <path d="M12 5v14M5 12h14" />
      </svg>
    </motion.button>
  )
}

export default function FolderTabs({
  folders = [],
  active = 'all',
  onChange,
  onManage,
  onEditFolder,
  chats = [],
}) {
  const railRef = useRef(null)

  // "All" is synthetic + always first. Custom folders follow in sort_order.
  const tabs = useMemo(() => {
    const all = { id: 'all', name: 'Все', icon: null, chat_ids: null, channel_ids: null }
    return [all, ...folders]
  }, [folders])

  // Cache unread counts in one pass so scroll/hover doesn't recompute.
  const unreadByTab = useMemo(() => {
    const out = { all: sumUnread(chats, null) }
    for (const f of folders) out[f.id] = sumUnread(chats, f.chat_ids)
    return out
  }, [chats, folders])

  // When the active tab changes, nudge it into view. scrollIntoView with
  // inline:'nearest' doesn't trigger on tap (the native scrollbar already
  // has it in view) but DOES help when the user flicks chat list swipes
  // to cycle folders — the tab rail then follows along.
  useEffect(() => {
    const el = railRef.current?.querySelector(`[data-folder-tab="${active}"]`)
    if (el?.scrollIntoView) {
      el.scrollIntoView({ behavior: 'smooth', inline: 'center', block: 'nearest' })
    }
  }, [active])

  // Don't render the rail at all if there are no custom folders AND no
  // callback to manage them — keeps the sidebar clean until the user
  // decides to opt in. The parent always passes onManage so this only
  // kicks in if a caller forgets.
  if (tabs.length === 1 && !onManage) return null

  return (
    <div
      ref={railRef}
      className="no-scrollbar flex items-center gap-1.5 overflow-x-auto shrink-0"
      style={{
        padding: '8px 10px 10px',
        borderBottom: '1px solid var(--border)',
        scrollSnapType: 'x proximity',
        WebkitOverflowScrolling: 'touch',
        touchAction: 'pan-x',
      }}
    >
      {tabs.map(tab => (
        <TabPill
          key={tab.id}
          tab={tab}
          active={active === tab.id}
          unread={unreadByTab[tab.id] || 0}
          onActivate={() => onChange?.(tab.id)}
          onLongPress={tab.id !== 'all' && onEditFolder ? () => onEditFolder(tab) : null}
        />
      ))}
      {onManage && <PlusButton onClick={onManage} />}
    </div>
  )
}
