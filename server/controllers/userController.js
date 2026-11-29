const pool = require('../db');
const { hashPassword, verifyPassword } = require('../utils/password');

const getMe = async (req, res) => {
  try {
    const result = await pool.query(
      'SELECT id, full_name, email, avatar_url, cover_url, username, role, created_at FROM users WHERE id = $1',
      [req.user.id]
    );
    if (result.rows.length === 0) {
      return res.status(404).json({ success: false, error: 'User not found' });
    }
    return res.json({ success: true, data: result.rows[0] });
  } catch (err) {
    console.error('getMe error:', err);
    return res.status(500).json({ success: false, error: 'Server error' });
  }
};

// PUT /api/users/me — partial update.
// Each field is optional; COALESCE keeps existing values when the body
// omits the field. Passing an empty string explicitly clears the field
// (avatar / cover removal flow), so the SQL can't fall back to the
// existing value for that case — handled by the COALESCE-with-undefined
// pattern: the controller passes `undefined` for "leave alone" and the
// actual value (including '') for "set to this".
const updateMe = async (req, res) => {
  const { full_name, avatar_url, cover_url } = req.body;
  try {
    const result = await pool.query(
      `UPDATE users
       SET full_name  = COALESCE($1, full_name),
           avatar_url = COALESCE($2, avatar_url),
           cover_url  = COALESCE($3, cover_url)
       WHERE id = $4
       RETURNING id, full_name, email, avatar_url, cover_url, username, created_at`,
      [full_name, avatar_url, cover_url, req.user.id]
    );
    return res.json({ success: true, data: result.rows[0] });
  } catch (err) {
    console.error('updateMe error:', err);
    return res.status(500).json({ success: false, error: 'Server error' });
  }
};

// Smart routing:
//   query starts with @  → partial ILIKE search by username (strip the @)
//   query contains @     → exact match by email (prevents email harvesting)
//   otherwise            → partial ILIKE search by full_name
//
// Response never includes email or password_hash — only public fields.
const searchUsers = async (req, res) => {
  const { q } = req.query;
  if (!q || !q.trim()) return res.json({ success: true, data: [] });

  const raw = q.trim();

  try {
    let result;

    if (raw.startsWith('@')) {
      // Partial username search
      result = await pool.query(
        `SELECT id, full_name, avatar_url, username
         FROM users
         WHERE username ILIKE $1
           AND id != $2
           AND id NOT IN (
             SELECT blocked_id FROM user_blocks WHERE blocker_id = $2
             UNION
             SELECT blocker_id FROM user_blocks WHERE blocked_id = $2
           )
         LIMIT 20`,
        [`%${raw.slice(1)}%`, req.user.id]
      );
    } else if (raw.includes('@')) {
      // Exact email match only — prevents mass email enumeration
      result = await pool.query(
        `SELECT id, full_name, avatar_url, username
         FROM users
         WHERE email = $1
           AND id != $2
           AND id NOT IN (
             SELECT blocked_id FROM user_blocks WHERE blocker_id = $2
             UNION
             SELECT blocker_id FROM user_blocks WHERE blocked_id = $2
           )
         LIMIT 1`,
        [raw.toLowerCase(), req.user.id]
      );
    } else {
      // Partial full_name search
      result = await pool.query(
        `SELECT id, full_name, avatar_url, username
         FROM users
         WHERE full_name ILIKE $1
           AND id != $2
           AND id NOT IN (
             SELECT blocked_id FROM user_blocks WHERE blocker_id = $2
             UNION
             SELECT blocker_id FROM user_blocks WHERE blocked_id = $2
           )
         LIMIT 20`,
        [`%${raw}%`, req.user.id]
      );
    }

    return res.json({ success: true, data: result.rows });
  } catch (err) {
    console.error('searchUsers error:', err);
    return res.status(500).json({ success: false, error: 'Server error' });
  }
};

const USERNAME_RE = /^[a-zA-Z0-9_]{3,32}$/;

// POST /api/users/username  — set or update username
const setUsername = async (req, res) => {
  const { username } = req.body;
  if (!username) {
    return res.status(400).json({ success: false, error: 'Username is required' });
  }
  if (!USERNAME_RE.test(username)) {
    return res.status(400).json({
      success: false,
      error: 'Username must be 3–32 characters (letters, numbers, underscore only)',
    });
  }
  try {
    const result = await pool.query(
      `UPDATE users SET username = $1 WHERE id = $2
       RETURNING id, full_name, email, avatar_url, cover_url, username, created_at`,
      [username.toLowerCase(), req.user.id]
    );
    return res.json({ success: true, data: result.rows[0] });
  } catch (err) {
    if (err.code === '23505') {
      return res.status(409).json({ success: false, error: 'Username already taken' });
    }
    console.error('setUsername error:', err);
    return res.status(500).json({ success: false, error: 'Server error' });
  }
};

// DELETE /api/users/username  — remove username (user becomes unsearchable by @)
const deleteUsername = async (req, res) => {
  try {
    const result = await pool.query(
      `UPDATE users SET username = NULL WHERE id = $1
       RETURNING id, full_name, email, avatar_url, cover_url, username, created_at`,
      [req.user.id]
    );
    return res.json({ success: true, data: result.rows[0] });
  } catch (err) {
    console.error('deleteUsername error:', err);
    return res.status(500).json({ success: false, error: 'Server error' });
  }
};

// ── Blocking ──────────────────────────────────────────────────────────────────

/**
 * POST /api/users/block/:userId
 * Block another user. Idempotent — blocking an already-blocked user is a no-op.
 */
const blockUser = async (req, res) => {
  const targetId = Number(req.params.userId);

  if (targetId === req.user.id) {
    return res.status(400).json({ success: false, error: 'Cannot block yourself' });
  }

  try {
    const target = await pool.query('SELECT id FROM users WHERE id = $1', [targetId]);
    if (!target.rows.length) {
      return res.status(404).json({ success: false, error: 'User not found' });
    }

    await pool.query(
      'INSERT INTO user_blocks (blocker_id, blocked_id) VALUES ($1, $2) ON CONFLICT DO NOTHING',
      [req.user.id, targetId]
    );

    return res.json({ success: true });
  } catch (err) {
    console.error('blockUser error:', err);
    return res.status(500).json({ success: false, error: 'Server error' });
  }
};

/**
 * DELETE /api/users/block/:userId
 * Unblock a previously blocked user.
 */
const unblockUser = async (req, res) => {
  const targetId = Number(req.params.userId);

  try {
    await pool.query(
      'DELETE FROM user_blocks WHERE blocker_id = $1 AND blocked_id = $2',
      [req.user.id, targetId]
    );
    return res.json({ success: true });
  } catch (err) {
    console.error('unblockUser error:', err);
    return res.status(500).json({ success: false, error: 'Server error' });
  }
};

/**
 * GET /api/users/blocked
 * Returns the list of users the current user has blocked.
 */
const getBlockedUsers = async (req, res) => {
  try {
    const { rows } = await pool.query(
      `SELECT u.id, u.full_name, u.email, u.avatar_url, u.username,
              ub.created_at AS blocked_at
       FROM user_blocks ub
       JOIN users u ON u.id = ub.blocked_id
       WHERE ub.blocker_id = $1
       ORDER BY ub.created_at DESC`,
      [req.user.id]
    );
    return res.json({ success: true, data: rows });
  } catch (err) {
    console.error('getBlockedUsers error:', err);
    return res.status(500).json({ success: false, error: 'Server error' });
  }
};

/**
 * GET /api/users/:id/profile
 * Returns public profile data — no email, no password_hash.
 */
const getUserProfile = async (req, res) => {
  const targetId = Number(req.params.id);
  if (!targetId || isNaN(targetId)) {
    return res.status(400).json({ success: false, error: 'Invalid user id' });
  }
  try {
    const { rows } = await pool.query(
      `SELECT id, full_name, username, avatar_url, cover_url, bio, last_seen, created_at
       FROM users WHERE id = $1`,
      [targetId]
    );
    if (!rows.length) {
      return res.status(404).json({ success: false, error: 'User not found' });
    }
    return res.json({ success: true, data: rows[0] });
  } catch (err) {
    console.error('getUserProfile error:', err);
    return res.status(500).json({ success: false, error: 'Server error' });
  }
};

// POST /api/users/change-password
// Requires current password — verifies it, then sets the new one.
const changePassword = async (req, res) => {
  const { current_password, new_password } = req.body;

  if (!current_password || !new_password) {
    return res.status(400).json({ success: false, error: 'All fields are required' });
  }
  if (new_password.length < 8) {
    return res.status(400).json({ success: false, error: 'Password must be at least 8 characters' });
  }

  try {
    const { rows } = await pool.query(
      'SELECT id, password_hash, password_hash_version FROM users WHERE id = $1',
      [req.user.id]
    );
    if (!rows.length) {
      return res.status(404).json({ success: false, error: 'User not found' });
    }

    // verifyAndMaybeUpgrade covers the legacy→v1 rehash, but since we're
    // writing a new hash immediately below anyway, use the simpler
    // verifyPassword — the subsequent UPDATE stamps the current version.
    const valid = await verifyPassword(current_password, rows[0].password_hash, rows[0].password_hash_version);
    if (!valid) {
      return res.status(401).json({ success: false, error: 'Current password is incorrect' });
    }

    const { hash: password_hash, version: password_hash_version } = await hashPassword(new_password);
    await pool.query(
      'UPDATE users SET password_hash = $1, password_hash_version = $2 WHERE id = $3',
      [password_hash, password_hash_version, req.user.id]
    );

    return res.json({ success: true });
  } catch (err) {
    console.error('changePassword error:', err);
    return res.status(500).json({ success: false, error: 'Server error' });
  }
};

module.exports = {
  getMe,
  updateMe,
  searchUsers,
  setUsername,
  deleteUsername,
  blockUser,
  unblockUser,
  getBlockedUsers,
  getUserProfile,
  changePassword,
};
