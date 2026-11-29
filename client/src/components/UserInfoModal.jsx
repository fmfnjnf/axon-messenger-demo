// UserInfoModal — DM-side counterpart to ChannelInfoModal.
//
// Opens on tap of the chat header inside a 1-to-1 DM. Shows the other
// person's profile, Shared Media tabs pulled from the chat's messages, and
// the chat-level actions: Mute, Block/Unblock, Clear History. Self chats
// ("Saved Messages") and group chats are NOT this modal's concern — the
// parent should only mount it for DMs.
//
// Visual primitives live in mediaModalShared.jsx, so this file only owns
// the user-specific header, the bio, the three actions, and the glue that
// wires apiGetChatMedia into the shared tabs hook.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { apiGetChatMedia, apiClearChatHistory, apiMuteChat } from '../api/chats'
import { apiGetUserProfile, apiBlockUser, apiUnblockUser } from '../api/users'
import { resolveAvatarUrl } from '../utils/avatar'
import {
  avatarClass, getInitials, linkify,
  useMediaTabs,
  IconClose, IconBell, IconBlock, IconTrash,
  TabBar, MediaGrid, FilesList, LinksList,
  SpinnerRow, ActionButton, Lightbox, Toast, ModalShell,
} from './mediaModalShared'

// "был(а) N <unit> назад" for a Date-parseable ISO timestamp. Kept local
// to this file — the channel modal doesn't need presence strings.
function formatLastSeen(iso) {
  if (!iso) return null
  const diff = Date.now() - new Date(iso).getTime()
  const minutes = Math.floor(diff / 60000)
  if (minutes < 1) return 'только что'
  if (minutes < 60) return `был(а) в сети ${minutes} мин назад`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `был(а) в сети ${hours} ч назад`
  const days = Math.floor(hours / 24)
  if (days < 7) return `был(а) в сети ${days} дн назад`
  return `был(а) в сети ${new Date(iso).toLocaleDateString('ru-RU', { day: 'numeric', month: 'short' })}`
}

export default function UserInfoModal({
  chat,
  otherUserId,
  isOnline = false,
  isBlocked = false,
  onClose,
  onMuteChange,
  onBlockedChange,
  onCleared,
}) {
  const [tab, setTab]                   = useState('photo')
  const [lightboxItem, setLightboxItem] = useState(null)
  const [profile, setProfile]           = useState(null)
  const [profileLoading, setProfileLoading] = useState(true)
  const [working, setWorking]           = useState(null) // 'mute' | 'block' | 'clear' | null
  const [toast, setToast]               = useState(null)

  const isMuted = useMemo(
    () => !!(chat?.my_muted_until && new Date(chat.my_muted_until) > new Date()),
    [chat?.my_muted_until],
  )

  // Fetch the other user's profile (bio + last_seen + username).
  useEffect(() => {
    if (!otherUserId) { setProfileLoading(false); return }
    let alive = true
    setProfileLoading(true)
    apiGetUserProfile(otherUserId)
      .then(res => { if (alive) setProfile(res.data?.data ?? null) })
      .catch(err => { console.error('profile fetch error:', err) })
      .finally(() => { if (alive) setProfileLoading(false) })
    return () => { alive = false }
  }, [otherUserId])

  // Fetcher adapter — shared hook stays source-agnostic.
  const fetcher = useCallback(async (type, cursor) => {
    const res = await apiGetChatMedia(chat.id, type, cursor)
    return res.data || {}
  }, [chat?.id])

  const { byTab, loadPage } = useMediaTabs(fetcher)

  useEffect(() => {
    if (!chat?.id) return
    const state = byTab[tab]
    if (!state.loaded) loadPage(tab)
    // byTab intentionally omitted — loadPage guards against duplicate fires.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab, chat?.id, loadPage])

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

  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape' && !lightboxItem) onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose, lightboxItem])

  const flashToast = useCallback((msg) => {
    setToast(msg)
    setTimeout(() => setToast(null), 2200)
  }, [])

  // ── Actions ────────────────────────────────────────────────────────────

  const handleToggleMute = useCallback(async () => {
    if (working) return
    setWorking('mute')
    try {
      const minutes = isMuted ? 0 : 60
      const res = await apiMuteChat(chat.id, minutes)
      const muted_until = res.data?.data?.muted_until ?? null
      onMuteChange?.(muted_until)
      flashToast(isMuted ? 'Уведомления включены' : 'Уведомления отключены на 1 ч')
    } catch (err) {
      console.error('mute error:', err)
      flashToast('Не удалось изменить уведомления')
    } finally { setWorking(null) }
  }, [working, isMuted, chat?.id, onMuteChange, flashToast])

  const handleToggleBlock = useCallback(async () => {
    if (working || !otherUserId) return
    const willBlock = !isBlocked
    if (willBlock) {
      const name = profile?.full_name || chat?.display_name || 'этого пользователя'
      if (!window.confirm(`Заблокировать ${name}? Они не смогут писать вам.`)) return
    }
    setWorking('block')
    try {
      if (willBlock) await apiBlockUser(otherUserId)
      else            await apiUnblockUser(otherUserId)
      onBlockedChange?.(willBlock)
      flashToast(willBlock ? 'Пользователь заблокирован' : 'Пользователь разблокирован')
    } catch (err) {
      console.error('block error:', err)
      flashToast('Не удалось изменить блокировку')
    } finally { setWorking(null) }
  }, [working, otherUserId, isBlocked, profile?.full_name, chat?.display_name, onBlockedChange, flashToast])

  const handleClearHistory = useCallback(async () => {
    if (working) return
    if (!window.confirm('Очистить историю этого чата? Сообщения исчезнут только у вас — собеседник сохранит свою копию.')) return
    setWorking('clear')
    try {
      await apiClearChatHistory(chat.id)
      onCleared?.()
      flashToast('История очищена')
    } catch (err) {
      console.error('clear history error:', err)
      flashToast('Не удалось очистить историю')
    } finally { setWorking(null) }
  }, [working, chat?.id, onCleared, flashToast])

  if (!chat) return null

  // Resolve display fields — profile wins when available (authoritative), chat
  // fields are a fallback so the header isn't empty during the profile fetch.
  const displayName = profile?.full_name || chat.display_name || chat.name || 'Пользователь'
  const username    = profile?.username
  const bio         = profile?.bio
  const avatarSrc   = resolveAvatarUrl(profile?.avatar_url || chat.avatar_url)
  // Cover photo — uses the same /api/files/public/ path resolution as the
  // avatar. Falls back to a gradient stack below when the profile has no
  // uploaded cover. Profile is the source of truth here; the chat-level
  // record doesn't carry a cover field.
  const coverSrc    = resolveAvatarUrl(profile?.cover_url)

  const statusLine = isOnline
    ? 'в сети'
    : formatLastSeen(profile?.last_seen)

  const state = byTab[tab]

  return (
    <AnimatePresence>
      <ModalShell onClose={onClose}>
        {/* Cover hero — full-bleed strip at the top of the modal. The
            ModalShell's `overflow: hidden` clips it cleanly into the
            rounded corners (22px desktop / top-22px mobile). Falls back
            to the same dual-radial gradient as the Settings hero when
            the profile has no uploaded cover, so the shape is always
            present and the modal never reads "empty at the top". */}
        <div
          className="shrink-0"
          style={{
            position: 'relative',
            height: 112,
            backgroundColor: 'var(--surface-3)',
            backgroundImage: coverSrc
              ? `url("${coverSrc}")`
              : `radial-gradient(ellipse 60% 80% at 20% 50%, rgba(91,124,246,0.45) 0%, transparent 60%),
                 radial-gradient(ellipse 50% 70% at 80% 50%, rgba(123,150,248,0.30) 0%, transparent 60%)`,
            backgroundSize: 'cover',
            backgroundPosition: 'center',
          }}
          aria-hidden="true"
        >
          {/* Bottom shade so the avatar's white ring and the header's
              text below read against bright photos. Only applied when an
              actual photo is shown — the gradient fallback is dim
              enough not to need it. */}
          {coverSrc && (
            <div style={{
              position: 'absolute', inset: 0,
              background: 'linear-gradient(180deg, transparent 50%, rgba(8,12,22,0.55) 100%)',
              pointerEvents: 'none',
            }} />
          )}
        </div>

        {/* Header — avatar pulls up by half its height so the silhouette
            breaks the cover's bottom edge (Settings-hero idiom). The
            negative top margin only affects the visual; flex layout
            keeps name + close aligned with the avatar's vertical centre. */}
        <div
          className="flex items-center gap-3 px-5 pt-4 pb-4 shrink-0"
          style={{
            borderBottom: '1px solid rgba(255,255,255,0.06)',
            marginTop: -30,
            position: 'relative',
          }}
        >
          <div className="relative shrink-0">
            <div
              className={`rounded-2xl flex items-center justify-center text-white font-semibold overflow-hidden ${avatarClass(displayName)}`}
              style={{
                width: 60, height: 60,
                fontSize: 22, letterSpacing: '-0.02em',
                fontFamily: 'var(--font-display)',
                /* 3-px solid ring in the modal's panel colour punches the
                   silhouette out of any cover photo behind it; the outer
                   soft shadow keeps depth. */
                boxShadow: '0 0 0 3px rgba(14,19,34,0.97), 0 0 0 4px rgba(255,255,255,0.10), 0 4px 18px rgba(0,0,0,0.4)',
              }}
            >
              {avatarSrc
                ? <img src={avatarSrc} alt="" loading="lazy" decoding="async" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                : getInitials(displayName)
              }
            </div>
            {isOnline && (
              <span
                aria-hidden
                style={{
                  position: 'absolute', bottom: 2, right: 2,
                  width: 14, height: 14, borderRadius: '50%',
                  background: 'var(--online)',
                  border: '2.5px solid rgba(14,19,34,0.97)',
                  boxShadow: '0 0 10px rgba(34,197,94,0.6)',
                }}
              />
            )}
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
              {displayName}
            </p>
            {username && (
              <p style={{ color: 'var(--text-3)', fontSize: 13, lineHeight: 1.3, marginTop: 2 }}>
                @{username}
              </p>
            )}
            {(profileLoading && !statusLine) ? (
              <p style={{ color: 'var(--text-3)', fontSize: 12, marginTop: 4 }}>…</p>
            ) : statusLine ? (
              <p style={{
                color: isOnline ? 'var(--online)' : 'var(--text-3)',
                fontSize: 12, marginTop: 4,
              }}>
                {statusLine}
              </p>
            ) : null}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-full flex items-center justify-center shrink-0 transition-colors"
            style={{
              width: 32, height: 32,
              background: 'rgba(255,255,255,0.07)',
              color: 'var(--text-2)',
              /* Counter most of the header's `marginTop: -30` so the
                 close button sits clear of the cover overlap. The
                 avatar/name keep the negative margin (the avatar
                 silhouette breaking the cover edge is intentional),
                 only the close button drops back into the header. */
              marginTop: 24,
              alignSelf: 'flex-start',
            }}
            onMouseEnter={e => { e.currentTarget.style.background = 'rgba(255,255,255,0.13)' }}
            onMouseLeave={e => { e.currentTarget.style.background = 'rgba(255,255,255,0.07)' }}
            aria-label="Закрыть"
          >
            <IconClose />
          </button>
        </div>

        {/* Bio */}
        {bio && (
          <div className="px-5 py-3 shrink-0">
            <p style={{
              color: 'var(--text-2)', fontSize: 13, lineHeight: 1.55,
              fontFamily: 'var(--font-ui)',
              whiteSpace: 'pre-wrap', wordBreak: 'break-word',
            }}>
              {linkify(bio)}
            </p>
          </div>
        )}

        {/* Actions — pt-3 so the button row breathes under the bio/
            title whether the bio is rendered or not. Previously hugged
            the block above on profiles with no bio. */}
        <div className="flex items-stretch gap-2 px-5 pt-3 pb-3 shrink-0">
          <ActionButton
            label={isMuted ? 'Включить' : 'Уведомления'}
            icon={<IconBell muted={isMuted} />}
            active={!isMuted}
            disabled={working === 'mute'}
            onClick={handleToggleMute}
          />
          <ActionButton
            label={isBlocked ? 'Разблок.' : 'Блокировать'}
            icon={<IconBlock />}
            tone={isBlocked ? undefined : 'danger'}
            active={isBlocked}
            disabled={working === 'block' || !otherUserId}
            onClick={handleToggleBlock}
          />
          <ActionButton
            label="Очистить"
            icon={<IconTrash />}
            tone="danger"
            disabled={working === 'clear'}
            onClick={handleClearHistory}
          />
        </div>

        {/* Tabs */}
        <TabBar current={tab} onChange={setTab} layoutId="user-info-tab" />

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
