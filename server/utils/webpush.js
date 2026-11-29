const webpush = require('web-push')
const pool    = require('../db')
const logger  = require('./logger')
const metrics = require('./metrics')

const publicKey = process.env.VAPID_PUBLIC_KEY
const privateKey = process.env.VAPID_PRIVATE_KEY
const pushEnabled = Boolean(publicKey && privateKey)

if (pushEnabled) {
  webpush.setVapidDetails(process.env.VAPID_SUBJECT || 'mailto:admin@example.com', publicKey, privateKey)
} else if (publicKey || privateKey || process.env.NODE_ENV === 'production') {
  throw new Error('Set both VAPID_PUBLIC_KEY and VAPID_PRIVATE_KEY to enable Web Push.')
}

/**
 * Send a push notification to all subscriptions belonging to a user.
 * Silently removes any expired/invalid subscriptions (410 Gone).
 *
 * Emits four counters tracked by utils/metrics so the /api/metrics
 * endpoint can answer "is push delivery healthy?" without depending
 * on any external APM:
 *   • push.sent          — successful gateway delivery
 *   • push.failed        — generic failure (network, malformed, 5xx)
 *   • push.gone          — endpoint expired (410/404) → subscription pruned
 *   • push.users_no_subs — caller targeted a user who never subscribed
 */
async function sendPushToUser(userId, payload) {
  if (!pushEnabled) return
  try {
    const { rows } = await pool.query(
      'SELECT id, endpoint, p256dh, auth FROM push_subscriptions WHERE user_id = $1',
      [userId]
    )
    if (!rows.length) {
      metrics.inc('push.users_no_subs')
      return
    }

    const payloadStr = typeof payload === 'string' ? payload : JSON.stringify(payload)
    const staleIds   = []

    await Promise.allSettled(
      rows.map(async sub => {
        try {
          await webpush.sendNotification(
            { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
            payloadStr,
            {
              // 12 hours: gives Apple/FCM buffer plenty of room to deliver the
              // message when the device is offline or in deep sleep, without
              // keeping stale messages alive for days.
              TTL: 12 * 60 * 60,
              // Hint to the push gateway that this is a human chat message —
              // bypasses battery-saver delays on iOS/Android. Don't use
              // 'very-low' or 'low' here; those are for silent background sync.
              urgency: 'high',
            }
          )
          metrics.inc('push.sent')
        } catch (err) {
          if (err.statusCode === 410 || err.statusCode === 404) {
            staleIds.push(sub.id)
            metrics.inc('push.gone')
          } else {
            metrics.inc('push.failed')
            logger.warn({ status: err.statusCode, msg: err.message, userId, subId: sub.id }, 'push delivery failed')
          }
        }
      })
    )

    if (staleIds.length) {
      await pool.query('DELETE FROM push_subscriptions WHERE id = ANY($1)', [staleIds])
    }
  } catch (err) {
    logger.error({ err: { message: err.message, stack: err.stack }, userId }, 'sendPushToUser top-level error')
  }
}

module.exports = { sendPushToUser }
