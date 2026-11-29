const pool = require('../db')

const getVapidKey = (req, res) => {
  const key = process.env.VAPID_PUBLIC_KEY
  if (!key) return res.status(500).json({ success: false, error: 'VAPID not configured' })
  return res.json({ success: true, data: { publicKey: key } })
}

const subscribe = async (req, res) => {
  const { endpoint, keys } = req.body
  if (!endpoint || !keys?.p256dh || !keys?.auth) {
    return res.status(400).json({ success: false, error: 'Invalid subscription object' })
  }
  try {
    await pool.query(
      `INSERT INTO push_subscriptions (user_id, endpoint, p256dh, auth)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (endpoint) DO UPDATE SET p256dh = $3, auth = $4, user_id = $1`,
      [req.user.id, endpoint, keys.p256dh, keys.auth]
    )
    return res.json({ success: true })
  } catch (err) {
    console.error('push subscribe error:', err)
    return res.status(500).json({ success: false, error: 'Server error' })
  }
}

const unsubscribe = async (req, res) => {
  const { endpoint } = req.body
  if (!endpoint) return res.status(400).json({ success: false, error: 'endpoint required' })
  try {
    await pool.query(
      'DELETE FROM push_subscriptions WHERE endpoint = $1 AND user_id = $2',
      [endpoint, req.user.id]
    )
    return res.json({ success: true })
  } catch (err) {
    console.error('push unsubscribe error:', err)
    return res.status(500).json({ success: false, error: 'Server error' })
  }
}

module.exports = { getVapidKey, subscribe, unsubscribe }
