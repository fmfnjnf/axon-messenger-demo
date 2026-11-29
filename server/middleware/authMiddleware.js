const jwt  = require('jsonwebtoken');
const pool = require('../db');

// In-memory last_active debounce — updating the sessions row on every
// authenticated request would be wasteful; once per 60s is enough for a
// "last active" column that's displayed with minute-resolution anyway.
const LAST_ACTIVE_THROTTLE_MS = 60_000;
const lastActiveBumpAt = new Map(); // sid → ms timestamp of last DB write

// Verifies the JWT, checks the user isn't banned, and — if the token was
// issued after the sessions migration ('sid' claim present) — checks that
// the session hasn't been revoked server-side.
const authMiddleware = async (req, res, next) => {
  const authHeader = req.headers.authorization;

  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return res.status(401).json({ success: false, error: 'No token provided' });
  }

  const token = authHeader.split(' ')[1];

  try {
    const decoded = jwt.verify(token, process.env.JWT_SECRET);

    // Live ban check — cheap single-column lookup
    const { rows } = await pool.query(
      'SELECT is_banned, ban_reason FROM users WHERE id = $1',
      [decoded.id]
    );
    if (!rows.length) {
      return res.status(401).json({ success: false, error: 'User not found' });
    }
    if (rows[0].is_banned) {
      return res.status(403).json({
        success: false,
        error: 'Your account has been banned',
        data: { ban_reason: rows[0].ban_reason || null },
      });
    }

    // Session liveness — only for tokens issued after the sessions migration.
    // Tokens without 'sid' (pre-migration) are accepted until they expire
    // (15 min), at which point the refresh flow issues a sid-bearing pair.
    if (decoded.sid) {
      const { rows: sess } = await pool.query(
        'SELECT revoked_at FROM sessions WHERE id = $1 AND user_id = $2',
        [decoded.sid, decoded.id]
      );
      if (!sess.length || sess[0].revoked_at) {
        return res.status(401).json({ success: false, error: 'Session revoked' });
      }
      // Debounced last_active bump — fire-and-forget, never blocks the request.
      const lastBump = lastActiveBumpAt.get(decoded.sid) || 0;
      const now = Date.now();
      if (now - lastBump > LAST_ACTIVE_THROTTLE_MS) {
        lastActiveBumpAt.set(decoded.sid, now);
        pool.query('UPDATE sessions SET last_active = NOW() WHERE id = $1', [decoded.sid])
          .catch(err => console.error('last_active bump failed:', err.message));
      }
    }

    req.user = decoded;
    next();
  } catch (err) {
    if (err.name === 'JsonWebTokenError' || err.name === 'TokenExpiredError') {
      return res.status(401).json({ success: false, error: 'Invalid or expired token' });
    }
    return res.status(500).json({ success: false, error: 'Server error' });
  }
};

module.exports = authMiddleware;
