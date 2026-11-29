const pool = require('../db');

/**
 * Prevents muted users from sending messages.
 * A mute is active when muted_until > NOW().
 * Multiple mute records may exist; we check if any is currently active.
 */
const checkMuted = async (req, res, next) => {
  try {
    const { rows } = await pool.query(
      `SELECT muted_until FROM user_mutes
       WHERE user_id = $1 AND muted_until > NOW()
       ORDER BY muted_until DESC
       LIMIT 1`,
      [req.user.id]
    );

    if (rows.length > 0) {
      const until = new Date(rows[0].muted_until).toISOString();
      return res.status(403).json({
        success: false,
        error: 'You are muted and cannot send messages',
        data: { muted_until: until },
      });
    }

    next();
  } catch (err) {
    console.error('checkMuted error:', err);
    return res.status(500).json({ success: false, error: 'Server error' });
  }
};

module.exports = { checkMuted };
