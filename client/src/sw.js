import { precacheAndRoute } from 'workbox-precaching'
import { registerRoute } from 'workbox-routing'
import { CacheFirst } from 'workbox-strategies'
import { ExpirationPlugin } from 'workbox-expiration'

// Workbox injects the precache manifest at build time
precacheAndRoute(self.__WB_MANIFEST)

// ─── Runtime media caches ────────────────────────────────────────────────────
// User-fetched images and short audio (voice messages) are stored in dedicated
// Cache Storage buckets so the app feels instant on repeat loads and survives
// offline. Limits use maxEntries (Workbox can't enforce a precise byte budget);
// purgeOnQuotaError lets the browser reclaim entries when the origin hits its
// storage quota. Settings → Clear cache wipes both buckets along with the
// precache (it nukes every cache key); the activate-time pruner below
// preserves them across SW updates via the ALLOWED_RUNTIME_CACHES allowlist.
const MEDIA_IMAGE_CACHE = 'media-images-v1'
const MEDIA_AUDIO_CACHE = 'media-audio-v1'
const ALLOWED_RUNTIME_CACHES = new Set([MEDIA_IMAGE_CACHE, MEDIA_AUDIO_CACHE])

registerRoute(
  ({ request }) => request.destination === 'image',
  new CacheFirst({
    cacheName: MEDIA_IMAGE_CACHE,
    plugins: [
      new ExpirationPlugin({
        maxEntries: 500,
        maxAgeSeconds: 30 * 24 * 60 * 60,
        purgeOnQuotaError: true,
      }),
    ],
  }),
)

registerRoute(
  ({ request }) => request.destination === 'audio',
  new CacheFirst({
    cacheName: MEDIA_AUDIO_CACHE,
    plugins: [
      new ExpirationPlugin({
        maxEntries: 150,
        maxAgeSeconds: 30 * 24 * 60 * 60,
        purgeOnQuotaError: true,
      }),
    ],
  }),
)

// ─── Install: activate immediately ───────────────────────────────────────────
self.addEventListener('install', () => self.skipWaiting())

// ─── Activate: claim clients + purge stale caches ────────────────────────────
self.addEventListener('activate', e => {
  e.waitUntil(
    (async () => {
      // Delete every cache entry that doesn't belong to the current Workbox
      // precache OR the explicit runtime allowlist. The allowlist preserves
      // user media (images / voice) across SW updates; bumping a cache name
      // (e.g. media-images-v1 → v2) is the way to force a wipe of that bucket.
      const cacheNames = await caches.keys()
      await Promise.all(
        cacheNames.map(name => {
          if (name.startsWith('workbox-')) return undefined
          if (ALLOWED_RUNTIME_CACHES.has(name)) return undefined
          return caches.delete(name)
        })
      )
      // Take control of every open tab right away (no reload needed).
      await clients.claim()
    })()
  )
})

// ─── Message bridge ───────────────────────────────────────────────────────────
self.addEventListener('message', e => {
  if (e.data?.type === 'KEEPALIVE') {
    e.source?.postMessage({ type: 'KEEPALIVE_ACK' })
  }
})

// ─── Native Web Push ──────────────────────────────────────────────────────────
// Always show the OS notification immediately — no client-visibility checks.
// iOS runs the SW in an isolated context where clients.matchAll() is unreliable.
// Instead, the open app dismisses the notification itself via getNotifications()
// when the socket event arrives for the currently active chat/channel.
self.addEventListener('push', e => {
  let data = {}
  try { data = e.data?.json() ?? {} } catch { data = { body: e.data?.text() ?? '' } }

  const title = data.title || 'AXON'
  const body  = data.body  || 'New message'
  const tag   = data.tag   || 'axon-push'

  const targetUrl = data.chat_id
    ? `/chats/${data.chat_id}`
    : data.channel_id
      ? `/chats/channel/${data.channel_id}`
      : '/'

  e.waitUntil(
    self.registration.showNotification(title, {
      body,
      icon:     '/icons/icon-192.svg',
      badge:    '/icons/icon-192.svg',
      tag,
      renotify: true,
      silent:   false,
      data:     { url: targetUrl },
    })
  )
})

// ─── Notification click → focus the app + in-app navigation ──────────────────
// If the app is already open, we DON'T call existing.navigate(): that does a
// full-page reload and drops the live socket. Instead, focus the tab and
// postMessage the SPA — App.jsx listens and routes with react-router, keeping
// the socket and all in-memory state intact. Only when no tab is open do we
// fall back to clients.openWindow(targetUrl).
self.addEventListener('notificationclick', e => {
  e.notification.close()
  const data = e.notification.data || {}
  const targetUrl = data.url || '/'
  e.waitUntil(
    clients
      .matchAll({ type: 'window', includeUncontrolled: true })
      .then(async list => {
        const existing = list.find(c => c.url.startsWith(self.location.origin))
        if (existing) {
          await existing.focus()
          existing.postMessage({
            type:       'OPEN_NOTIFICATION',
            chat_id:    data.chat_id    ?? null,
            channel_id: data.channel_id ?? null,
            url:        targetUrl,
          })
          return
        }
        return clients.openWindow(targetUrl)
      })
  )
})
