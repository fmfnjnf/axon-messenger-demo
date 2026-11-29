// ChannelInfoModal — extended channel profile with Shared Media tabs.
//
// Visual primitives (grid, lightbox, tabs, action pills, shell) live in
// mediaModalShared.jsx so UserInfoModal can render the same pattern over
// DM data without duplicating them.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { apiGetChannelMedia, apiMuteChannel, apiUnsubscribe } from '../api/channels'
import { resolveAvatarUrl } from '../utils/avatar'
import {
  avatarClass, getInitials, linkify,
  useMediaTabs,
  IconClose, IconBell, IconExit, IconShare,
  TabBar, MediaGrid, FilesList, LinksList,
  SpinnerRow, ActionButton, Lightbox, Toast, ModalShell,
} from './mediaModalShared'

export default function ChannelInfoModal({
  channel,
  isOwner = false,
  onClose,
  onLeft,
  onMuteChange,
}) {
  const [tab, setTab]                 = useState('photo')
  const [lightboxItem, setLightboxItem] = useState(null)
  const [working, setWorking]         = useState(null) // 'mute' | 'leave' | 'share' | null
  const [toast, setToast]             = useState(null)

  const isMuted = useMemo(
    () => !!(channel?.my_muted_until && new Date(channel.my_muted_until) > new Date()),
    [channel?.my_muted_until],
  )

  // Fetcher adapter — keeps the shared hook source-agnostic.
  const fetcher = useCallback(async (type, cursor) => {
    const res = await apiGetChannelMedia(channel.id, type, cursor)
    return res.data || {}
  }, [channel?.id])

  const { byTab, loadPage } = useMediaTabs(fetcher)

  // First-page fetch on tab switch.
  useEffect(() => {
    if (!channel?.id) return
    const state = byTab[tab]
    if (!state.loaded) loadPage(tab)
    // byTab is read synchronously here; loadPage's guards keep duplicate
    // fires cheap so we intentionally omit byTab from deps to avoid
    // re-running on every mutation.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab, channel?.id, loadPage])

  // Sentinel for IntersectionObserver pagination.
  const sentinelRef   = useRef(null)
  const scrollBodyRef = useRef(null)
  useEffect(() => {
    const node = sentinelRef.current
    if (!node) return
    const io = new IntersectionObserver(entries => {
      if (entries.some(e => e.isIntersecting)) loadPage(tab)
    }, { root: scrollBodyRef.current ?? null, rootMargin: '200px 0px' })
    io.observe(node)
    return () => io.disconnect()
  }, [tab, loadPage])

  // Escape to close, but only when the lightbox isn't the top-most layer.
  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape' && !lightboxItem) onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose, lightboxItem])

  const flashToast = useCallback((msg) => {
    setToast(msg)
    setTimeout(() => setToast(null), 2200)
  }, [])

  const handleToggleMute = useCallback(async () => {
    if (working) return
    setWorking('mute')
    try {
      const minutes = isMuted ? 0 : 60
      const res = await apiMuteChannel(channel.id, minutes)
      const muted_until = res.data?.data?.muted_until ?? null
      onMuteChange?.(muted_until)
      flashToast(isMuted ? 'Уведомления включены' : 'Уведомления отключены на 1 ч')
    } catch (err) {
      console.error('mute error:', err)
      flashToast('Не удалось изменить уведомления')
    } finally { setWorking(null) }
  }, [working, isMuted, channel?.id, onMuteChange, flashToast])

  const handleLeave = useCallback(async () => {
    if (working) return
    if (!window.confirm(`Покинуть «${channel.name}»?`)) return
    setWorking('leave')
    try {
      await apiUnsubscribe(channel.id)
      onLeft?.()
    } catch (err) {
      console.error('leave error:', err)
      flashToast('Не удалось покинуть канал')
    } finally { setWorking(null) }
  }, [working, channel?.id, channel?.name, onLeft, flashToast])

  const handleShare = useCallback(async () => {
    if (working) return
    setWorking('share')
    const url = `${window.location.origin}/channel/${channel.username || channel.id}`
    const title = channel.name
    try {
      if (navigator.share) {
        await navigator.share({ title, url }).catch(() => {})
      } else if (navigator.clipboard) {
        await navigator.clipboard.writeText(url)
        flashToast('Ссылка скопирована')
      } else {
        window.prompt('Ссылка на канал:', url)
      }
    } catch (err) {
      console.error('share error:', err)
    } finally { setWorking(null) }
  }, [working, channel?.name, channel?.username, channel?.id, flashToast])

  if (!channel) return null

  const state    = byTab[tab]
  const subCount = channel.subscriber_count ?? 0
  const subLabel = (() => {
    const n  = Math.abs(subCount) % 100
    const n1 = n % 10
    if (n > 10 && n < 20) return 'подписчиков'
    if (n1 > 1 && n1 < 5) return 'подписчика'
    if (n1 === 1)         return 'подписчик'
    return 'подписчиков'
  })()
  const avatarSrc = resolveAvatarUrl(channel.avatar_url)

  return (
    <AnimatePresence>
      <ModalShell onClose={onClose}>
        {/* Header */}
        <div
          className="flex items-center gap-3 px-5 pt-4 pb-4 shrink-0"
          style={{ borderBottom: '1px solid rgba(255,255,255,0.06)' }}
        >
          <div
            className={`rounded-2xl flex items-center justify-center text-white font-semibold shrink-0 overflow-hidden ${avatarClass(channel.name)}`}
            style={{
              width: 60, height: 60,
              fontSize: 22, letterSpacing: '-0.02em',
              fontFamily: 'var(--font-display)',
              boxShadow: '0 0 0 2px rgba(255,255,255,0.08), 0 4px 18px rgba(0,0,0,0.4)',
            }}
          >
            {avatarSrc
              ? <img src={avatarSrc} alt="" loading="lazy" decoding="async" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
              : getInitials(channel.name)
            }
          </div>
          <div className="flex-1 min-w-0">
            <p
              className="truncate"
              style={{
                color: 'var(--text-1)',
                fontSize: 18, fontWeight: 700,
                fontFamily: 'var(--font-display)',
                letterSpacing: '-0.02em',
                lineHeight: 1.15,
              }}
            >
              {channel.name}
            </p>
            {channel.username && (
              <p style={{ color: 'var(--text-3)', fontSize: 13, lineHeight: 1.3, marginTop: 2 }}>
                @{channel.username}
              </p>
            )}
            <p style={{ color: 'var(--accent-hi)', fontSize: 12, marginTop: 4, fontVariantNumeric: 'tabular-nums' }}>
              {subCount.toLocaleString('ru-RU')} {subLabel}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-full flex items-center justify-center shrink-0 transition-colors"
            style={{
              width: 32, height: 32,
              background: 'rgba(255,255,255,0.07)',
              color: 'var(--text-2)',
            }}
            onMouseEnter={e => { e.currentTarget.style.background = 'rgba(255,255,255,0.13)' }}
            onMouseLeave={e => { e.currentTarget.style.background = 'rgba(255,255,255,0.07)' }}
            aria-label="Закрыть"
          >
            <IconClose />
          </button>
        </div>

        {/* Bio */}
        {channel.description && (
          <div className="px-5 py-3 shrink-0">
            <p style={{
              color: 'var(--text-2)', fontSize: 13, lineHeight: 1.55,
              fontFamily: 'var(--font-ui)',
              whiteSpace: 'pre-wrap', wordBreak: 'break-word',
            }}>
              {linkify(channel.description)}
            </p>
          </div>
        )}

        {/* Quick actions — pt-3 so the button row breathes under the
            title/bio whether the bio block is rendered or not. The row
            used to hug the section above on channels with no description. */}
        <div className="flex items-stretch gap-2 px-5 pt-3 pb-3 shrink-0">
          <ActionButton
            label={isMuted ? 'Включить' : 'Уведомления'}
            icon={<IconBell muted={isMuted} />}
            active={!isMuted}
            disabled={working === 'mute'}
            onClick={handleToggleMute}
          />
          {!isOwner && (
            <ActionButton
              label="Покинуть"
              icon={<IconExit />}
              tone="danger"
              disabled={working === 'leave'}
              onClick={handleLeave}
            />
          )}
          <ActionButton
            label="Поделиться"
            icon={<IconShare />}
            disabled={working === 'share'}
            onClick={handleShare}
          />
        </div>

        {/* Tabs */}
        <TabBar current={tab} onChange={setTab} layoutId="channel-info-tab" />

        {/* Scrollable content */}
        <div
          ref={scrollBodyRef}
          className="flex-1 overflow-y-auto"
          style={{
            padding: '12px 16px',
            paddingBottom: 16,
            WebkitOverflowScrolling: 'touch',
          }}
        >
          <AnimatePresence mode="wait" initial={false}>
            <motion.div
              key={tab}
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{    opacity: 0, y: -6 }}
              transition={{ duration: 0.18 }}
            >
              {!state.loaded && state.loading && <SpinnerRow />}
              {state.loaded && tab === 'photo' && <MediaGrid items={state.items} onOpen={setLightboxItem} />}
              {state.loaded && tab === 'file'  && <FilesList items={state.items} />}
              {state.loaded && tab === 'link'  && <LinksList items={state.items} />}
            </motion.div>
          </AnimatePresence>

          <div ref={sentinelRef} style={{ height: 1 }} />
          {state.loading && state.loaded && <SpinnerRow />}
        </div>

        <Toast message={toast} />
      </ModalShell>

      {lightboxItem && (
        <Lightbox item={lightboxItem} onClose={() => setLightboxItem(null)} />
      )}
    </AnimatePresence>
  )
}
