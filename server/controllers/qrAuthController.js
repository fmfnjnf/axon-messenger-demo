// QR-code login — desktop + mobile handshake.
//
// Flow:
//   1. Desktop (unauthenticated) → POST /qr/generate → token returned.
//      Desktop renders QR, opens socket to /qr namespace joining room qr_<token>.
//   2. Mobile (authenticated) scans QR, extracts token.
//      → POST /qr/scan { token } → status goes 'pending' → 'scanned'.
//        Response carries desktop device_label / location for the user to
//        verify BEFORE entering their password.
//   3. Mobile → POST /qr/confirm { token, password }.
//      Server re-verifies the mobile user's password, sets status 'approved',
//      generates a one-shot claim_code, emits `qr_approved` to the desktop
//      socket room.
//   4. Desktop receives claim_code → POST /qr/claim { claim_code }.
//      Server creates a sessions row for the desktop (using captured
//      desktop_* context), returns access token, sets refresh cookie,
//      status becomes 'consumed' (terminal).
//
// Every sensitive step is gated: JWT auth on scan/confirm/reject, password
// check on confirm, short TTLs (2 min), one-shot tokens, FOR UPDATE lock
// on the claim path so concurrent claims can't double-spend.

const crypto = require('crypto');
const jwt    = require('jsonwebtoken');
const pool   = require('../db');
const { getRequestContext } = require('../utils/deviceInfo');
const { verifyPassword } = require('../utils/password');

const QR_TTL_MS    = 2 * 60 * 1000;  // desktop waits up to 2 min for a scan
const CLAIM_TTL_MS = 2 * 60 * 1000;  // claim_code valid 2 min after approval

const randomHex = (bytes = 24) => crypto.randomBytes(bytes).toString('hex');

// POST /api/auth/qr/generate  (UNAUTH)
const generate = async (req, res) => {
  try {
    const token   = randomHex(24);
    const ctx     = getRequestContext(req);
    const expires = new Date(Date.now() + QR_TTL_MS);
    await pool.query(
      `INSERT INTO qr_login_requests (
         token, expires_at, desktop_ip, desktop_user_agent,
         desktop_device_label, desktop_location
       ) VALUES ($1, $2, $3, $4, $5, $6)`,
      [token, expires, ctx.ip_address, ctx.user_agent, ctx.device_label, ctx.location]
    );
    return res.json({
      success: true,
      data: { token, expires_at: expires.toISOString(), ttl_ms: QR_TTL_MS },
    });
  } catch (err) {
    console.error('qr.generate:', err);
    return res.status(500).json({ success: false, error: 'Server error' });
  }
};

// POST /api/auth/qr/scan  (AUTH — mobile)
const scan = async (req, res) => {
  const { token } = req.body;
  if (!token || typeof token !== 'string') {
    return res.status(400).json({ success: false, error: 'Missing token' });
  }
  try {
    const { rows } = await pool.query(
      `SELECT id, status, expires_at, approved_user_id,
              desktop_device_label, desktop_location, desktop_ip
       FROM qr_login_requests WHERE token = $1`,
      [token]
    );
    if (!rows.length) return res.status(404).json({ success: false, error: 'Invalid QR code' });
    const row = rows[0];
    if (new Date(row.expires_at) < new Date()) {
      return res.status(410).json({ success: false, error: 'QR code expired' });
    }
    if (!['pending', 'scanned'].includes(row.status)) {
      return res.status(409).json({ success: false, error: 'QR code already used' });
    }
    if (row.approved_user_id && row.approved_user_id !== req.user.id) {
      return res.status(409).json({ success: false, error: 'QR code already claimed by another user' });
    }

    await pool.query(
      `UPDATE qr_login_requests
       SET status = 'scanned', approved_user_id = $1, updated_at = NOW()
       WHERE id = $2`,
      [req.user.id, row.id]
    );

    return res.json({
      success: true,
      data: {
        device_label: row.desktop_device_label,
        location:     row.desktop_location,
        ip_address:   row.desktop_ip,
      },
    });
  } catch (err) {
    console.error('qr.scan:', err);
    return res.status(500).json({ success: false, error: 'Server error' });
  }
};

// POST /api/auth/qr/confirm  (AUTH — mobile, password-gated)
const confirm = async (req, res) => {
  const { token, password } = req.body;
  if (!token || !password) {
    return res.status(400).json({ success: false, error: 'Token and password required' });
  }
  try {
    // Verify mobile user's password before approving anything.
    // verifyPassword handles both legacy v0 hashes and current peppered
    // v1 hashes — no rehash here because there's no throwaway login flow
    // to attach it to; next real login via authController.login upgrades.
    const { rows: userRows } = await pool.query(
      'SELECT password_hash, password_hash_version FROM users WHERE id = $1',
      [req.user.id]
    );
    if (!userRows.length) return res.status(404).json({ success: false, error: 'User not found' });
    const valid = await verifyPassword(password, userRows[0].password_hash, userRows[0].password_hash_version);
    if (!valid) return res.status(401).json({ success: false, error: 'Incorrect password' });

    // Load & gate QR row
    const { rows } = await pool.query(
      `SELECT id, status, expires_at, approved_user_id
       FROM qr_login_requests WHERE token = $1`,
      [token]
    );
    if (!rows.length) return res.status(404).json({ success: false, error: 'Invalid QR code' });
    const row = rows[0];
    if (new Date(row.expires_at) < new Date()) {
      return res.status(410).json({ success: false, error: 'QR code expired' });
    }
    if (['approved', 'consumed', 'rejected'].includes(row.status)) {
      return res.status(409).json({ success: false, error: 'QR code already used' });
    }
    if (row.approved_user_id && row.approved_user_id !== req.user.id) {
      return res.status(409).json({ success: false, error: 'QR code already claimed' });
    }

    const claimCode    = randomHex(32);
    const claimExpires = new Date(Date.now() + CLAIM_TTL_MS);
    await pool.query(
      `UPDATE qr_login_requests
       SET status = 'approved', approved_user_id = $1, claim_code = $2,
           expires_at = $3, updated_at = NOW()
       WHERE id = $4`,
      [req.user.id, claimCode, claimExpires, row.id]
    );

    // Fire the desktop socket — it's listening in the /qr namespace
    // on room qr_<token>. If desktop disconnected, the claim_code still
    // works for 2 min via HTTP (not currently surfaced to UX but future-
    // proof for reconnect scenarios).
    const io = req.app.get('io');
    if (io) {
      io.of('/qr').to(`qr_${token}`).emit('qr_approved', { claim_code: claimCode });
    }

    return res.json({ success: true });
  } catch (err) {
    console.error('qr.confirm:', err);
    return res.status(500).json({ success: false, error: 'Server error' });
  }
};

// POST /api/auth/qr/claim  (UNAUTH — desktop exchanges claim_code for tokens)
const claim = async (req, res) => {
  const { claim_code } = req.body;
  if (!claim_code || typeof claim_code !== 'string') {
    return res.status(400).json({ success: false, error: 'Claim code required' });
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    // FOR UPDATE — two concurrent desktop tabs can't both claim the same code
    const { rows } = await client.query(
      `SELECT id, status, expires_at, approved_user_id,
              desktop_device_label, desktop_ip, desktop_location, desktop_user_agent
       FROM qr_login_requests WHERE claim_code = $1 FOR UPDATE`,
      [claim_code]
    );
    if (!rows.length) {
      await client.query('ROLLBACK');
      return res.status(404).json({ success: false, error: 'Invalid claim code' });
    }
    const row = rows[0];
    if (row.status !== 'approved') {
      await client.query('ROLLBACK');
      return res.status(409).json({ success: false, error: 'Claim already used' });
    }
    if (new Date(row.expires_at) < new Date()) {
      await client.query('ROLLBACK');
      return res.status(410).json({ success: false, error: 'Claim expired' });
    }
    if (!row.approved_user_id) {
      await client.query('ROLLBACK');
      return res.status(500).json({ success: false, error: 'Claim missing approver' });
    }

    // IP binding — the desktop that generated the QR is the same
    // machine that must claim it. If a middlebox captured the
    // claim_code in transit and tries to use it from a different
    // network, the IPs won't match and we bail.
    //
    // trust proxy = 1 is set in server/index.js, so req.ip is the
    // real client IP even behind nginx. desktop_ip was captured via
    // the same getRequestContext helper at /generate, so the format
    // matches byte-for-byte. Skipped when either side is missing
    // (legacy rows created before this check existed).
    if (row.desktop_ip && req.ip && row.desktop_ip !== req.ip) {
      await client.query('ROLLBACK');
      return res.status(403).json({
        success: false,
        error: 'Claim must come from the same network as QR generation',
      });
    }

    // Fetch user — reject if banned
    const { rows: userRows } = await client.query(
      `SELECT id, full_name, email, avatar_url, role, created_at,
              is_banned, ban_reason
       FROM users WHERE id = $1`,
      [row.approved_user_id]
    );
    if (!userRows.length || userRows[0].is_banned) {
      await client.query('ROLLBACK');
      return res.status(403).json({ success: false, error: 'Account unavailable' });
    }
    const { is_banned, ban_reason, ...safeUser } = userRows[0];

    // Create a session row for the desktop — reusing desktop_* fields
    // captured at /generate so the session matches what the user saw
    // on their phone when confirming.
    const { rows: sessRows } = await client.query(
      `INSERT INTO sessions (
         user_id, token, expires_at,
         device_label, ip_address, location, user_agent, last_active
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, NOW())
       RETURNING id`,
      [
        safeUser.id,
        randomHex(16),
        new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
        row.desktop_device_label,
        row.desktop_ip,
        row.desktop_location,
        row.desktop_user_agent,
      ]
    );
    const sid = sessRows[0].id;

    // Burn the claim — status becomes terminal 'consumed'.
    await client.query(
      `UPDATE qr_login_requests
       SET status = 'consumed', claim_code = NULL, updated_at = NOW()
       WHERE id = $1`,
      [row.id]
    );
    await client.query('COMMIT');

    const accessToken = jwt.sign(
      { id: safeUser.id, email: safeUser.email, sid },
      process.env.JWT_SECRET,
      { expiresIn: '15m' }
    );
    const refreshToken = jwt.sign(
      { id: safeUser.id, email: safeUser.email, sid },
      process.env.JWT_REFRESH_SECRET,
      { expiresIn: '7d' }
    );
    res.cookie('refresh_token', refreshToken, {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'Lax',
      maxAge: 7 * 24 * 60 * 60 * 1000,
      path: '/',
    });

    return res.json({ success: true, data: { token: accessToken, user: safeUser } });
  } catch (err) {
    try { await client.query('ROLLBACK'); } catch { /* already rolled back */ }
    console.error('qr.claim:', err);
    return res.status(500).json({ success: false, error: 'Server error' });
  } finally {
    client.release();
  }
};

// POST /api/auth/qr/reject  (AUTH — mobile cancels before confirm)
const reject = async (req, res) => {
  const { token } = req.body;
  if (!token) return res.status(400).json({ success: false, error: 'Missing token' });
  try {
    await pool.query(
      `UPDATE qr_login_requests
       SET status = 'rejected', updated_at = NOW()
       WHERE token = $1 AND status IN ('pending', 'scanned')`,
      [token]
    );
    const io = req.app.get('io');
    if (io) io.of('/qr').to(`qr_${token}`).emit('qr_rejected');
    return res.json({ success: true });
  } catch (err) {
    console.error('qr.reject:', err);
    return res.status(500).json({ success: false, error: 'Server error' });
  }
};

module.exports = { generate, scan, confirm, claim, reject };
