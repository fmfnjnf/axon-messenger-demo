const pool = require('../db');
const { getQueueStats: getVideoNoteQueueStats } = require('../utils/videoNoteTranscoder');
const { writeModLog } = require('../utils/modlog');

// ── User management ───────────────────────────────────────────────────────────

/**
 * GET /api/admin/users
 * Lists all users with their roles and ban status.
 * Supports ?q= (search by name/email), ?role=, ?page=, ?limit=
 */
const listUsers = async (req, res) => {
  const { q, role, page = 1, limit = 50 } = req.query;
  const offset = (Number(page) - 1) * Number(limit);

  const conditions = [];
  const params = [];

  if (q?.trim()) {
    params.push(`%${q.trim()}%`);
    conditions.push(`(u.full_name ILIKE $${params.length} OR u.email ILIKE $${params.length})`);
  }
  if (role && ['user', 'moderator', 'admin'].includes(role)) {
    params.push(role);
    conditions.push(`u.role = $${params.length}`);
  }

  const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
  params.push(Number(limit), offset);

  try {
    const { rows } = await pool.query(
      `SELECT
         u.id, u.full_name, u.email, u.username, u.avatar_url,
         u.role, u.is_banned, u.banned_at, u.ban_reason, u.created_at,
         EXISTS (
           SELECT 1 FROM user_mutes WHERE user_id = u.id AND muted_until > NOW()
         ) AS is_muted
       FROM users u
       ${where}
       ORDER BY u.created_at DESC
       LIMIT $${params.length - 1} OFFSET $${params.length}`,
      params
    );

    const countParams = params.slice(0, params.length - 2);
    const countResult = await pool.query(
      `SELECT COUNT(*)::int FROM users u ${where}`,
      countParams
    );

    return res.json({
      success: true,
      data: {
        users: rows,
        pagination: {
          page: Number(page),
          limit: Number(limit),
          total: countResult.rows[0].count,
        },
      },
    });
  } catch (err) {
    console.error('listUsers error:', err);
    return res.status(500).json({ success: false, error: 'Server error' });
  }
};

/**
 * PUT /api/admin/users/:id/role
 * Assigns a role to a user. Only admins can do this.
 * An admin cannot demote themselves (prevents lockout).
 * Body: { role: 'user'|'moderator'|'admin' }
 */
const setUserRole = async (req, res) => {
  const targetId = Number(req.params.id);
  const { role } = req.body;

  if (!['user', 'moderator', 'admin'].includes(role)) {
    return res.status(400).json({ success: false, error: 'role must be user, moderator, or admin' });
  }
  if (targetId === req.user.id && role !== 'admin') {
    return res.status(400).json({ success: false, error: 'Cannot demote yourself' });
  }

  try {
    // Capture the prior role for the audit row — without it the log
    // entry can't tell "user → moderator" from "admin → moderator".
    const before = await pool.query('SELECT role FROM users WHERE id = $1', [targetId]);
    const previousRole = before.rows[0]?.role || null;

    const { rows } = await pool.query(
      `UPDATE users SET role = $1 WHERE id = $2
       RETURNING id, full_name, email, role`,
      [role, targetId]
    );

    if (!rows.length) {
      return res.status(404).json({ success: false, error: 'User not found' });
    }

    await writeModLog({
      actor_id: req.user.id,
      action: 'set_user_role',
      target_type: 'user',
      target_id: targetId,
      metadata: { from: previousRole, to: role },
    });

    return res.json({ success: true, data: rows[0] });
  } catch (err) {
    console.error('setUserRole error:', err);
    return res.status(500).json({ success: false, error: 'Server error' });
  }
};

/**
 * POST /api/admin/users/:id/ban
 * Bans a user. Admins only. Admins cannot ban other admins.
 * Body: { reason?: string }
 */
const banUser = async (req, res) => {
  const targetId = Number(req.params.id);
  const { reason } = req.body;

  if (targetId === req.user.id) {
    return res.status(400).json({ success: false, error: 'Cannot ban yourself' });
  }

  try {
    const target = await pool.query('SELECT role FROM users WHERE id = $1', [targetId]);
    if (!target.rows.length) {
      return res.status(404).json({ success: false, error: 'User not found' });
    }
    if (target.rows[0].role === 'admin') {
      return res.status(403).json({ success: false, error: 'Cannot ban another admin' });
    }

    const { rows } = await pool.query(
      `UPDATE users
       SET is_banned  = TRUE,
           banned_at  = NOW(),
           banned_by  = $1,
           ban_reason = $2
       WHERE id = $3
       RETURNING id, full_name, email, is_banned, ban_reason`,
      [req.user.id, reason?.trim() || null, targetId]
    );

    await writeModLog({
      actor_id: req.user.id,
      action: 'ban_user',
      target_type: 'user',
      target_id: targetId,
      reason: reason?.trim() || null,
    });

    // Kick the user in real-time — fires even if they have multiple tabs open
    const io = req.app.get('io');
    if (io) {
      io.to(`user_${targetId}`).emit('force_logout', {
        reason: rows[0].ban_reason || null,
      });
    }

    return res.json({ success: true, data: rows[0] });
  } catch (err) {
    console.error('banUser error:', err);
    return res.status(500).json({ success: false, error: 'Server error' });
  }
};

/**
 * DELETE /api/admin/users/:id/ban
 * Lifts a ban. Admins only.
 */
const unbanUser = async (req, res) => {
  const targetId = Number(req.params.id);

  try {
    const { rows } = await pool.query(
      `UPDATE users
       SET is_banned  = FALSE,
           banned_at  = NULL,
           banned_by  = NULL,
           ban_reason = NULL
       WHERE id = $1
       RETURNING id, full_name, email, is_banned`,
      [targetId]
    );

    if (!rows.length) {
      return res.status(404).json({ success: false, error: 'User not found' });
    }

    await writeModLog({
      actor_id: req.user.id,
      action: 'unban_user',
      target_type: 'user',
      target_id: targetId,
    });

    return res.json({ success: true, data: rows[0] });
  } catch (err) {
    console.error('unbanUser error:', err);
    return res.status(500).json({ success: false, error: 'Server error' });
  }
};

/**
 * GET /api/admin/stats
 * Summary counts for the admin dashboard.
 */
const getStats = async (req, res) => {
  try {
    const [users, messages, reports, mutes] = await Promise.all([
      pool.query(`
        SELECT
          COUNT(*)::int                                      AS total,
          COUNT(*) FILTER (WHERE role = 'moderator')::int   AS moderators,
          COUNT(*) FILTER (WHERE role = 'admin')::int       AS admins,
          COUNT(*) FILTER (WHERE is_banned = TRUE)::int     AS banned
        FROM users
      `),
      pool.query(`
        SELECT
          COUNT(*)::int                                       AS total,
          COUNT(*) FILTER (WHERE is_deleted = TRUE)::int     AS deleted
        FROM messages
      `),
      pool.query(`
        SELECT
          COUNT(*)::int                                         AS total,
          COUNT(*) FILTER (WHERE status = 'pending')::int      AS pending,
          COUNT(*) FILTER (WHERE status = 'reviewed')::int     AS reviewed,
          COUNT(*) FILTER (WHERE status = 'rejected')::int     AS rejected
        FROM reports
      `),
      pool.query(`
        SELECT COUNT(DISTINCT user_id)::int AS active_mutes
        FROM user_mutes
        WHERE muted_until > NOW()
      `),
    ]);

    return res.json({
      success: true,
      data: {
        users:    users.rows[0],
        messages: messages.rows[0],
        reports:  reports.rows[0],
        mutes:    mutes.rows[0],
      },
    });
  } catch (err) {
    console.error('getStats error:', err);
    return res.status(500).json({ success: false, error: 'Server error' });
  }
};

/**
 * GET /api/admin/video-transcoder/stats
 * Live snapshot of the in-process video-note transcoder queue.
 * Cheap (reads two integers from the transcoder module) — safe to poll
 * from the admin dashboard every ~2s without DB pressure.
 */
const getVideoTranscoderStats = (req, res) => {
  try {
    return res.json({ success: true, data: getVideoNoteQueueStats() });
  } catch (err) {
    console.error('getVideoTranscoderStats error:', err);
    return res.status(500).json({ success: false, error: 'Server error' });
  }
};

module.exports = { listUsers, setUserRole, banUser, unbanUser, getStats, getVideoTranscoderStats };
