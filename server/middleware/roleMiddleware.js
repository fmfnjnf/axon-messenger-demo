const pool = require('../db');

/**
 * Factory that returns middleware enforcing one of the allowed roles.
 * Always does a fresh DB lookup — never trusts JWT payload for role —
 * so role promotions/demotions take effect on the next request without
 * requiring the user to re-authenticate.
 *
 * Also gates banned accounts here as a secondary defence (primary is login).
 *
 * Usage:
 *   router.delete('/...', authMiddleware, requireModerator, handler);
 *   router.put('/...',    authMiddleware, requireAdmin,    handler);
 */
const requireRole = (...allowedRoles) => async (req, res, next) => {
  try {
    const { rows } = await pool.query(
      'SELECT role, is_banned FROM users WHERE id = $1',
      [req.user.id]
    );

    if (rows.length === 0) {
      return res.status(401).json({ success: false, error: 'User not found' });
    }

    const { role, is_banned } = rows[0];

    if (is_banned) {
      return res.status(403).json({ success: false, error: 'Your account has been banned' });
    }

    if (!allowedRoles.includes(role)) {
      return res.status(403).json({ success: false, error: 'Insufficient permissions' });
    }

    // Make current role available to downstream handlers
    req.user.role = role;
    next();
  } catch (err) {
    console.error('requireRole error:', err);
    return res.status(500).json({ success: false, error: 'Server error' });
  }
};

const requireModerator = requireRole('moderator', 'admin');
const requireAdmin     = requireRole('admin');

module.exports = { requireRole, requireModerator, requireAdmin };
