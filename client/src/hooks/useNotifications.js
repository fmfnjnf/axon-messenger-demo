import { useEffect, useRef } from 'react'

const APP_TITLE    = 'AXON'
let audioSingleton = null

function getAudio() {
  if (!audioSingleton) {
    audioSingleton = new Audio('/sounds/notify.mp3')
    audioSingleton.volume = 0.5
  }
  return audioSingleton
}

export function requestNotificationPermission() {
  if (!('Notification' in window)) return
  if (Notification.permission === 'default') {
    Notification.requestPermission().catch(() => {})
  }
}

// Close any OS notifications that match the given tag (e.g. the user is
// already looking at that chat, so the banner would be redundant).
function dismissNotification(tag) {
  if (!('serviceWorker' in navigator)) return
  navigator.serviceWorker.ready
    .then(reg => reg.getNotifications({ tag }))
    .then(list => list.forEach(n => n.close()))
    .catch(() => {})
}

/**
 * Plays notification sounds, updates document.title, and shows system
 * notifications (via Web Push / SW) when the tab is in the background.
 *
 * When the app is open and a socket event arrives for the currently active
 * chat/channel, any pending OS notification for that conversation is dismissed
 * automatically — no SW ↔ page round-trip needed.
 */
export function useNotifications({ socket, activeChatId, activeChannelId, globalMute = false }) {
  const unreadRef = useRef(0)

  function notify({ title = APP_TITLE, body = 'New message', tag }) {
    try {
      const audio = getAudio()
      audio.currentTime = 0
      audio.play().catch(() => {})
    } catch { /* autoplay blocked */ }

    unreadRef.current += 1
    document.title = `(${unreadRef.current}) ${APP_TITLE}`
  }

  // ── Socket event handlers ─────────────────────────────────────────────────
  useEffect(() => {
    if (!socket) return

    const chatHandler = ({ chat_id, silent, sender_name, preview }) => {
      if (silent)  return
      if (globalMute) return

      const tag = `chat-${chat_id}`

      if (String(chat_id) === String(activeChatId)) {
        // User is already watching this chat — dismiss any OS notification that
        // arrived before the socket event (possible on slow connections).
        dismissNotification(tag)
        return
      }

      notify({
        title: sender_name ? `AXON — ${sender_name}` : APP_TITLE,
        body:  preview || 'New message',
        tag,
      })
    }

    const channelHandler = ({ channel_id, silent, channel_name, preview }) => {
      if (silent)  return
      if (globalMute) return

      const tag = `channel-${channel_id}`

      if (String(channel_id) === String(activeChannelId)) {
        dismissNotification(tag)
        return
      }

      notify({
        title: channel_name ? `AXON — #${channel_name}` : APP_TITLE,
        body:  preview || 'New message',
        tag,
      })
    }

    socket.on('sidebar_update',      chatHandler)
    socket.on('channel_post_notify', channelHandler)
    return () => {
      socket.off('sidebar_update',      chatHandler)
      socket.off('channel_post_notify', channelHandler)
    }
  }, [socket, activeChatId, activeChannelId, globalMute])

  // ── Dismiss notifications when user opens a chat/channel ─────────────────
  // Covers the case where the app was in background, push showed a banner,
  // then the user taps the notification and the app navigates to that chat.
  useEffect(() => {
    if (activeChatId) {
      dismissNotification(`chat-${activeChatId}`)
      unreadRef.current = 0
      document.title = APP_TITLE
    }
  }, [activeChatId])

  useEffect(() => {
    if (activeChannelId) {
      dismissNotification(`channel-${activeChannelId}`)
      unreadRef.current = 0
      document.title = APP_TITLE
    }
  }, [activeChannelId])
}
