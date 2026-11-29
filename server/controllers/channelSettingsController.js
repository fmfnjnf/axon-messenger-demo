const crypto = require('crypto')
const pool   = require('../db')

// Helper — verifies the caller owns the channel. Returns the channel row
// or sends 403/404 and returns null to the caller.
async function requireOwner(req, res, channelId) {
  const { rows } = await pool.query(
    'SELECT * FROM channels WHERE id = $1',
    [channelId],
  )
  if (!rows.length) {
    res.status(404).json({ success: false, error: 'Channel not found' })
    return null
  }
  if (String(rows[0].created_by) !== String(req.user.id)) {
    res.status(403).json({ success: false, error: 'Only the owner can do this' })
    return null
  }
  return rows[0]
}

// Helper — verifies caller is owner OR moderator.
async function requireOwnerOrModerator(req, res, channelId) {
  const { rows } = await pool.query(
    'SELECT * FROM channels WHERE id = $1',
    [channelId],
  )
  if (!rows.length) {
    res.status(404).json({ success: false, error: 'Channel not found' })
    return null
  }
  const channel = rows[0]
  if (String(channel.created_by) === String(req.user.id)) return channel
  const mod = await pool.query(
    'SELECT 1 FROM channel_moderators WHERE channel_id = $1 AND user_id = $2',
    [channelId, req.user.id],
  )
  if (mod.rows.length) return channel
  res.status(403).json({ success: false, error: 'Not an owner or moderator' })
  return null
}

// ─── Info — PATCH /:id ────────────────────────────────────────────────────────
// Edits name / description / avatar_url / is_private / comments_enabled.
// Only the owner can update. Unknown keys silently ignored.
const updateChannel = async (req, res) => {
  const { id } = req.params
  const channel = await requireOwner(req, res, id)
  if (!channel) return

  const { name, description, avatar_url, is_private, comments_enabled } = req.body

  const patch = {}
  if (typeof name === 'string')      patch.name = name.trim().slice(0, 120)
  if (typeof description === 'string') patch.description = description.trim().slice(0, 2000) || null
  if (typeof avatar_url === 'string') patch.avatar_url = avatar_url.trim() || null
  if (typeof is_private === 'boolean') patch.is_private = is_private
  if (typeof comments_enabled === 'boolean') patch.comments_enabled = comments_enabled

  if (!Object.keys(patch).length) {
    return res.json({ success: true, data: channel })
  }

  const setClauses = Object.keys(patch).map((k, i) => `${k} = $${i + 1}`)
  const values     = [...Object.values(patch), id]
  try {
    const { rows } = await pool.query(
      `UPDATE channels SET ${setClauses.join(', ')} WHERE id = $${values.length} RETURNING *`,
      values,
    )
    return res.json({ success: true, data: rows[0] })
  } catch (err) {
    console.error('updateChannel error:', err)
    return res.status(500).json({ success: false, error: 'Server error' })
  }
}

// ─── Subscribers — GET /:id/subscribers ───────────────────────────────────────
const listSubscribers = async (req, res) => {
  const { id } = req.params
  if (!(await requireOwnerOrModerator(req, res, id))) return
  try {
    const { rows } = await pool.query(
      `SELECT u.id, u.full_name, u.username, u.avatar_url, cs.muted_until
       FROM channel_subscribers cs
       JOIN users u ON u.id = cs.user_id
       WHERE cs.channel_id = $1
       ORDER BY u.full_name ASC`,
      [id],
    )
    return res.json({ success: true, data: rows })
  } catch (err) {
    console.error('listSubscribers error:', err)
    return res.status(500).json({ success: false, error: 'Server error' })
  }
}

// ─── Ban user — POST /:id/ban/:userId ─────────────────────────────────────────
// Owner or moderator bans a user. Removes their subscription and records the
// ban so they can't silently re-subscribe.
const banUser = async (req, res) => {
  const { id, userId } = req.params
  const channel = await requireOwnerOrModerator(req, res, id)
  if (!channel) return
  if (String(channel.created_by) === String(userId)) {
    return res.status(400).json({ success: false, error: 'Cannot ban the owner' })
  }
  const reason = typeof req.body?.reason === 'string' ? req.body.reason.slice(0, 500) : null
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    await client.query(
      `INSERT INTO channel_bans (channel_id, user_id, banned_by, reason)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (channel_id, user_id) DO UPDATE SET reason = EXCLUDED.reason, banned_by = EXCLUDED.banned_by`,
      [id, userId, req.user.id, reason],
    )
    await client.query(
      'DELETE FROM channel_subscribers WHERE channel_id = $1 AND user_id = $2',
      [id, userId],
    )
    // Strip any moderator privileges they might have had.
    await client.query(
      'DELETE FROM channel_moderators WHERE channel_id = $1 AND user_id = $2',
      [id, userId],
    )
    await client.query('COMMIT')
    return res.json({ success: true })
  } catch (err) {
    await client.query('ROLLBACK')
    console.error('banUser error:', err)
    return res.status(500).json({ success: false, error: 'Server error' })
  } finally {
    client.release()
  }
}

// ─── Unban — DELETE /:id/ban/:userId ──────────────────────────────────────────
const unbanUser = async (req, res) => {
  const { id, userId } = req.params
  if (!(await requireOwnerOrModerator(req, res, id))) return
  try {
    await pool.query(
      'DELETE FROM channel_bans WHERE channel_id = $1 AND user_id = $2',
      [id, userId],
    )
    return res.json({ success: true })
  } catch (err) {
    console.error('unbanUser error:', err)
    return res.status(500).json({ success: false, error: 'Server error' })
  }
}

// ─── List banned — GET /:id/bans ──────────────────────────────────────────────
const listBanned = async (req, res) => {
  const { id } = req.params
  if (!(await requireOwnerOrModerator(req, res, id))) return
  try {
    const { rows } = await pool.query(
      `SELECT u.id, u.full_name, u.username, u.avatar_url, b.reason, b.banned_at
       FROM channel_bans b
       JOIN users u ON u.id = b.user_id
       WHERE b.channel_id = $1
       ORDER BY b.banned_at DESC`,
      [id],
    )
    return res.json({ success: true, data: rows })
  } catch (err) {
    console.error('listBanned error:', err)
    return res.status(500).json({ success: false, error: 'Server error' })
  }
}

// ─── Moderators — GET /:id/moderators ─────────────────────────────────────────
const listModerators = async (req, res) => {
  const { id } = req.params
  if (!(await requireOwnerOrModerator(req, res, id))) return
  try {
    const { rows } = await pool.query(
      `SELECT u.id, u.full_name, u.username, u.avatar_url, m.added_at
       FROM channel_moderators m
       JOIN users u ON u.id = m.user_id
       WHERE m.channel_id = $1
       ORDER BY m.added_at DESC`,
      [id],
    )
    return res.json({ success: true, data: rows })
  } catch (err) {
    console.error('listModerators error:', err)
    return res.status(500).json({ success: false, error: 'Server error' })
  }
}

// POST /:id/moderators/:userId
const addModerator = async (req, res) => {
  const { id, userId } = req.params
  const channel = await requireOwner(req, res, id)
  if (!channel) return
  if (String(channel.created_by) === String(userId)) {
    return res.status(400).json({ success: false, error: 'The owner is always an admin' })
  }
  try {
    // Must be a subscriber already.
    const sub = await pool.query(
      'SELECT 1 FROM channel_subscribers WHERE channel_id = $1 AND user_id = $2',
      [id, userId],
    )
    if (!sub.rows.length) {
      return res.status(400).json({ success: false, error: 'User must be subscribed first' })
    }
    await pool.query(
      `INSERT INTO channel_moderators (channel_id, user_id, added_by)
       VALUES ($1, $2, $3)
       ON CONFLICT DO NOTHING`,
      [id, userId, req.user.id],
    )
    return res.json({ success: true })
  } catch (err) {
    console.error('addModerator error:', err)
    return res.status(500).json({ success: false, error: 'Server error' })
  }
}

// DELETE /:id/moderators/:userId
const removeModerator = async (req, res) => {
  const { id, userId } = req.params
  if (!(await requireOwner(req, res, id))) return
  try {
    await pool.query(
      'DELETE FROM channel_moderators WHERE channel_id = $1 AND user_id = $2',
      [id, userId],
    )
    return res.json({ success: true })
  } catch (err) {
    console.error('removeModerator error:', err)
    return res.status(500).json({ success: false, error: 'Server error' })
  }
}

// ─── Invite tokens — POST /:id/invite / DELETE /:id/invite ────────────────────
const generateInviteToken = async (req, res) => {
  const { id } = req.params
  if (!(await requireOwner(req, res, id))) return
  try {
    const token = crypto.randomBytes(18).toString('base64url')
    await pool.query(
      'UPDATE channels SET invite_token = $1 WHERE id = $2',
      [token, id],
    )
    return res.json({ success: true, data: { token } })
  } catch (err) {
    console.error('generateInviteToken error:', err)
    return res.status(500).json({ success: false, error: 'Server error' })
  }
}

const revokeInviteToken = async (req, res) => {
  const { id } = req.params
  if (!(await requireOwner(req, res, id))) return
  try {
    await pool.query('UPDATE channels SET invite_token = NULL WHERE id = $1', [id])
    return res.json({ success: true })
  } catch (err) {
    console.error('revokeInviteToken error:', err)
    return res.status(500).json({ success: false, error: 'Server error' })
  }
}

// POST /invite/:token/join — any authenticated user; subscribes to the
// channel unless they're banned.
const joinByInviteToken = async (req, res) => {
  const { token } = req.params
  try {
    const { rows } = await pool.query(
      'SELECT * FROM channels WHERE invite_token = $1',
      [token],
    )
    if (!rows.length) {
      return res.status(404).json({ success: false, error: 'Invalid or revoked invite' })
    }
    const channel = rows[0]
    const banned = await pool.query(
      'SELECT 1 FROM channel_bans WHERE channel_id = $1 AND user_id = $2',
      [channel.id, req.user.id],
    )
    if (banned.rows.length) {
      return res.status(403).json({ success: false, error: 'You are banned from this channel' })
    }
    await pool.query(
      `INSERT INTO channel_subscribers (channel_id, user_id)
       VALUES ($1, $2) ON CONFLICT DO NOTHING`,
      [channel.id, req.user.id],
    )
    return res.json({ success: true, data: { channelId: channel.id } })
  } catch (err) {
    console.error('joinByInviteToken error:', err)
    return res.status(500).json({ success: false, error: 'Server error' })
  }
}

// ─── Stats — GET /:id/stats ───────────────────────────────────────────────────
const getChannelStats = async (req, res) => {
  const { id } = req.params
  if (!(await requireOwnerOrModerator(req, res, id))) return
  try {
    const [subs, posts, reactions, growth, topPosts] = await Promise.all([
      pool.query('SELECT COUNT(*)::int AS count FROM channel_subscribers WHERE channel_id = $1', [id]),
      pool.query('SELECT COUNT(*)::int AS count FROM channel_posts WHERE channel_id = $1 AND is_deleted = FALSE', [id]),
      pool.query(
        `SELECT COUNT(*)::int AS count
         FROM reactions r
         JOIN channel_posts p ON p.id = r.post_id
         WHERE p.channel_id = $1 AND p.is_deleted = FALSE`,
        [id],
      ),
      pool.query(
        `SELECT DATE_TRUNC('day', created_at) AS day, COUNT(*)::int AS count
         FROM channel_subscribers
         WHERE channel_id = $1
           AND created_at > NOW() - INTERVAL '30 days'
         GROUP BY day
         ORDER BY day ASC`,
        [id],
      ),
      pool.query(
        `SELECT p.id, p.content, p.image_url, p.video_note_url, p.created_at,
                COALESCE(r.cnt, 0)::int AS reaction_count
         FROM channel_posts p
         LEFT JOIN (
           SELECT post_id, COUNT(*) AS cnt FROM reactions GROUP BY post_id
         ) r ON r.post_id = p.id
         WHERE p.channel_id = $1 AND p.is_deleted = FALSE
         ORDER BY reaction_count DESC, p.created_at DESC
         LIMIT 5`,
        [id],
      ),
    ])
    return res.json({
      success: true,
      data: {
        subscribers:     subs.rows[0].count,
        posts:           posts.rows[0].count,
        total_reactions: reactions.rows[0].count,
        growth:          growth.rows.map(r => ({ day: r.day, count: r.count })),
        top_posts:       topPosts.rows,
      },
    })
  } catch (err) {
    console.error('getChannelStats error:', err)
    return res.status(500).json({ success: false, error: 'Server error' })
  }
}

module.exports = {
  updateChannel,
  listSubscribers,
  banUser, unbanUser, listBanned,
  listModerators, addModerator, removeModerator,
  generateInviteToken, revokeInviteToken, joinByInviteToken,
  getChannelStats,
  // Exported so other controllers (post / voice / video-note) can gate writes
  // on the unified owner-or-moderator rule.
  requireOwner, requireOwnerOrModerator,
}
