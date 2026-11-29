const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const pool = require('../db');
const transporter = require('../config/mailer');
const { getRequestContext } = require('../utils/deviceInfo');
const { hashPassword, verifyAndMaybeUpgrade } = require('../utils/password');
const {
  generateVerificationCode,
  evaluateCodeAttempt,
} = require('../utils/verificationCodes');

// Email-verification window for the /register → /verify-registration
// handoff. Matches the password-reset window so users build one mental
// model for "AXON codes live 10 minutes".
const REGISTRATION_CODE_TTL_MS = 10 * 60 * 1000;
const MAX_REGISTRATION_CODE_ATTEMPTS = 5;

// Tiny HTML wrapper for the verification email. Inline styles only —
// Gmail strips <style> blocks, and a remote stylesheet would be cached
// nowhere. Mirrors the look of the password-reset email so the two
// flows feel like the same product.
function renderVerificationEmail(code) {
  return `
    <div style="font-family:sans-serif;max-width:400px;margin:0 auto">
      <h2 style="margin-bottom:8px">Confirm your email</h2>
      <p style="color:#555">Use the code below to finish creating your AXON account.
         It expires in <strong>10 minutes</strong>.</p>
      <div style="font-size:36px;font-weight:700;letter-spacing:8px;text-align:center;
                  padding:24px;background:#f4f4f5;border-radius:8px;margin:20px 0">
        ${code}
      </div>
      <p style="color:#999;font-size:13px">If you did not request this, ignore this email.</p>
      <p style="color:#bbb;font-size:11px;text-align:center;margin-top:24px">© 2026 AXON</p>
    </div>
  `;
}

// ── Token helpers ─────────────────────────────────────────────────────────────
// Every token embeds `sid` (session id) so the server can invalidate a
// specific login from Settings → Devices without revoking every token.

const generateAccessToken = (user, sid) => {
  return jwt.sign(
    { id: user.id, email: user.email, sid },
    process.env.JWT_SECRET,
    { expiresIn: '15m' }
  );
};

const generateRefreshToken = (user, sid) => {
  return jwt.sign(
    { id: user.id, email: user.email, sid },
    process.env.JWT_REFRESH_SECRET,
    { expiresIn: '7d' }
  );
};

// Maximum number of concurrent active sessions per user. A real user
// has 2-3 devices in active rotation; anything beyond is almost always
// the failure mode where each refresh round-trip lands on a fresh
// /login (cross-site refresh-cookie blocked, mobile data context
// switching, etc) and never invalidates the previous session — every
// 15 min you accumulate one row, the Settings → Devices list grows
// unbounded, and pruning becomes the user's chore. Capping in
// createSession turns it into the server's chore.
const MAX_ACTIVE_SESSIONS_PER_USER = 20;

// Creates a sessions row for this login, returns its id (→ JWT 'sid').
// Pulls browser/OS/IP/location from the request via getRequestContext.
// Also prunes the user's session list to the most recent
// MAX_ACTIVE_SESSIONS_PER_USER, marking the rest revoked. The prune
// runs AFTER the insert so the new session is always among those
// kept regardless of last_active timing.
async function createSession(userId, req) {
  const ctx = getRequestContext(req);
  const { rows } = await pool.query(
    `INSERT INTO sessions (
       user_id, token, expires_at,
       device_label, browser, os, ip_address, location, user_agent, last_active
     )
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, NOW())
     RETURNING id`,
    [
      userId,
      crypto.randomBytes(16).toString('hex'), // audit-only; liveness key is the PK id
      new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
      ctx.device_label, ctx.browser, ctx.os, ctx.ip_address, ctx.location, ctx.user_agent,
    ]
  );
  const newSid = rows[0].id;

  // Prune older active sessions beyond the cap. Fire-and-forget — the
  // login response should not wait for this; the pruned rows just
  // won't appear in /api/auth/sessions on the next refresh of the
  // Devices screen. Kept inside the same query.
  pool.query(
    `UPDATE sessions
     SET revoked_at = NOW()
     WHERE user_id = $1
       AND revoked_at IS NULL
       AND id NOT IN (
         SELECT id FROM sessions
         WHERE user_id = $1 AND revoked_at IS NULL
         ORDER BY last_active DESC NULLS LAST, created_at DESC
         LIMIT $2
       )`,
    [userId, MAX_ACTIVE_SESSIONS_PER_USER]
  ).catch(err => console.error('session prune failed:', err.message));

  return newSid;
}

// Sets the refresh token as an HttpOnly cookie (7 days).
//
// SameSite policy:
//   • Production → 'None' + Secure. The PWA frontend and the API live on
//     different origins (app.* vs api.*); under Lax the browser refuses
//     to send the cookie on cross-site fetch like /api/auth/refresh,
//     which silently breaks the silent-refresh interceptor and the
//     access token expiring after 15 min logs the user out. This is
//     especially harsh on Android Chrome standalone-PWA where Lax is
//     enforced strictly.
//   • Dev → 'Lax'. localhost can't use Secure cookies (no HTTPS in dev),
//     and SameSite=None requires Secure, so we fall back to Lax which
//     still works because localhost:5173 ↔ localhost:3000 are same-site
//     (same registrable domain, only ports differ).
const setRefreshCookie = (res, token) => {
  const isProd = process.env.NODE_ENV === 'production';
  res.cookie('refresh_token', token, {
    httpOnly: true,
    secure: isProd,
    sameSite: isProd ? 'None' : 'Lax',
    maxAge: 7 * 24 * 60 * 60 * 1000, // 7 days in ms
    path: '/',
  });
};

// ── Register (step 1 of 2): start pending registration ──────────────────────
//
// Stashes the candidate's data in pending_registrations and emails a
// 6-digit code. No users row is created here — that happens in
// verifyRegistration once the candidate proves ownership of the email
// by entering the code. Returns { email } so the client can show
// "we sent a code to X" on its step-2 pane.
//
// Re-registration with the same email invalidates the prior pending
// row before inserting a fresh one, so an old code leaked in a
// previous email can't redeem a brand-new registration.

const register = async (req, res) => {
  const { full_name, email, password, username } = req.body;

  try {
    // Hard stop: a user already owns this email. Same 409 the old
    // direct-to-users register returned, so client error handling
    // doesn't have to change.
    const existing = await pool.query('SELECT id FROM users WHERE email = $1', [email]);
    if (existing.rows.length > 0) {
      return res.status(409).json({ success: false, error: 'Email already in use' });
    }

    // Hash up-front so the verify step is a pure DB move + JWT issue
    // (no bcrypt round on the hot verification path) and the plaintext
    // never sits in memory between the two requests.
    const { hash: password_hash, version: password_hash_version } = await hashPassword(password);

    // Mirror the password-reset pattern: prune already-expired rows,
    // then mark any still-valid prior pending rows used=TRUE before
    // inserting a fresh one. Two reasons:
    //   • prevents the old code in a previously-delivered email from
    //     being usable alongside the new one
    //   • keeps the "latest unused row per email" query a single
    //     ORDER BY created_at DESC LIMIT 1 in verifyRegistration.
    await pool.query(
      'DELETE FROM pending_registrations WHERE email = $1 AND expires_at < NOW()',
      [email]
    );
    await pool.query(
      'UPDATE pending_registrations SET used = TRUE WHERE email = $1 AND used = FALSE',
      [email]
    );

    const code = generateVerificationCode();
    const expiresAt = new Date(Date.now() + REGISTRATION_CODE_TTL_MS);

    await pool.query(
      `INSERT INTO pending_registrations
         (email, full_name, username, password_hash, password_hash_version, code, expires_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [email, full_name, username || null, password_hash, password_hash_version, code, expiresAt]
    );

    await transporter.sendMail({
      from: `"AXON" <${process.env.EMAIL_USER}>`,
      to: email,
      subject: '[AXON] Подтверждение регистрации',
      html: renderVerificationEmail(code),
    });

    return res.status(202).json({ success: true, data: { email } });
  } catch (err) {
    console.error('Register error:', err);
    return res.status(500).json({ success: false, error: 'Server error' });
  }
};

// ── Verify Registration (step 2 of 2): promote pending → users ──────────────
//
// Takes the candidate's email + code, finds the latest unused pending
// row, atomically increments attempts, asks verificationCodes for the
// verdict, and on success copies the row into users + issues the
// session + JWT exactly the way the old /register used to.

const verifyRegistration = async (req, res) => {
  const { email, code } = req.body;

  try {
    const lookup = await pool.query(
      `SELECT id, full_name, username, password_hash, password_hash_version,
              code, expires_at, used, attempts
         FROM pending_registrations
        WHERE email = $1 AND used = FALSE
        ORDER BY created_at DESC LIMIT 1`,
      [email]
    );

    if (lookup.rows.length === 0) {
      return res.status(400).json({ success: false, error: 'Invalid or expired code' });
    }

    const record = lookup.rows[0];

    // Increment attempts BEFORE evaluation so even a wrong guess costs
    // the attacker one slot; matches the verifyCode (password-reset) flow.
    const bump = await pool.query(
      'UPDATE pending_registrations SET attempts = attempts + 1 WHERE id = $1 RETURNING attempts',
      [record.id]
    );
    record.attempts = bump.rows[0].attempts;

    const verdict = evaluateCodeAttempt({
      record,
      candidate: code,
      now: new Date(),
      maxAttempts: MAX_REGISTRATION_CODE_ATTEMPTS,
    });

    if (!verdict.ok) {
      // Terminal verdicts: burn the row so the next attempt short-circuits
      // to already-used and the attacker can't keep tickling attempts.
      const terminal =
        verdict.status === 'expired' ||
        verdict.status === 'too-many-attempts' ||
        (verdict.status === 'wrong-code' && verdict.remainingAttempts === 0);
      if (terminal) {
        await pool.query(
          'UPDATE pending_registrations SET used = TRUE WHERE id = $1',
          [record.id]
        );
      }

      if (verdict.status === 'too-many-attempts' ||
          (verdict.status === 'wrong-code' && verdict.remainingAttempts === 0)) {
        return res.status(429).json({
          success: false,
          error: 'Too many attempts. Please request a new code.',
        });
      }
      if (verdict.status === 'wrong-code') {
        return res.status(400).json({
          success: false,
          error: `Invalid code. ${verdict.remainingAttempts} attempt${
            verdict.remainingAttempts === 1 ? '' : 's'
          } remaining.`,
        });
      }
      // no-record (post-race), already-used, or expired
      return res.status(400).json({ success: false, error: 'Invalid or expired code' });
    }

    // Code OK. Race check: a real users row may have appeared between
    // /register and now (concurrent registration, or admin-created).
    // Both this check AND the DB UNIQUE constraint on users.email back
    // each other up; the app-level check returns a clean 409 in the
    // common race and the constraint catches the still-narrower window
    // between SELECT and INSERT.
    const collision = await pool.query('SELECT id FROM users WHERE email = $1', [email]);
    if (collision.rows.length > 0) {
      await pool.query(
        'UPDATE pending_registrations SET used = TRUE WHERE id = $1',
        [record.id]
      );
      return res.status(409).json({ success: false, error: 'Email already in use' });
    }

    let user;
    try {
      const inserted = await pool.query(
        `INSERT INTO users (full_name, email, password_hash, password_hash_version)
         VALUES ($1, $2, $3, $4)
         RETURNING id, full_name, email, avatar_url, cover_url, role, created_at`,
        [record.full_name, email, record.password_hash, record.password_hash_version]
      );
      user = inserted.rows[0];
    } catch (err) {
      // 23505 = unique_violation. The collision pre-check above almost
      // always catches this, but a parallel INSERT from another
      // verifyRegistration call can still slip in between SELECT and
      // INSERT — return the same 409 instead of a generic 500.
      if (err.code === '23505') {
        await pool.query(
          'UPDATE pending_registrations SET used = TRUE WHERE id = $1',
          [record.id]
        );
        return res.status(409).json({ success: false, error: 'Email already in use' });
      }
      throw err;
    }

    // Done with the pending row — flip used=TRUE so a stale tab can't
    // resubmit the same code to create a duplicate session.
    await pool.query(
      'UPDATE pending_registrations SET used = TRUE WHERE id = $1',
      [record.id]
    );

    const sid = await createSession(user.id, req);
    const accessToken = generateAccessToken(user, sid);
    const refreshToken = generateRefreshToken(user, sid);

    setRefreshCookie(res, refreshToken);

    return res.status(201).json({ success: true, data: { token: accessToken, user } });
  } catch (err) {
    console.error('Verify registration error:', err);
    return res.status(500).json({ success: false, error: 'Server error' });
  }
};

// ── Resend Registration Code ────────────────────────────────────────────────
//
// Rotates the code on the latest pending row for the given email and
// re-sends the email. Reuses the stored full_name / password_hash —
// the candidate already typed those at step 1 and shouldn't have to
// re-type them just to get a fresh code.
//
// Returns a generic success in every case (including "no pending row
// for that email") so probing this endpoint doesn't leak whether a
// pending registration exists for an arbitrary address.

const resendRegistrationCode = async (req, res) => {
  const { email } = req.body;

  try {
    const lookup = await pool.query(
      `SELECT id FROM pending_registrations
        WHERE email = $1 AND used = FALSE
        ORDER BY created_at DESC LIMIT 1`,
      [email]
    );

    if (lookup.rows.length === 0) {
      return res.json({ success: true });
    }

    const code = generateVerificationCode();
    const expiresAt = new Date(Date.now() + REGISTRATION_CODE_TTL_MS);

    await pool.query(
      `UPDATE pending_registrations
          SET code = $1, expires_at = $2, attempts = 0
        WHERE id = $3`,
      [code, expiresAt, lookup.rows[0].id]
    );

    await transporter.sendMail({
      from: `"AXON" <${process.env.EMAIL_USER}>`,
      to: email,
      subject: '[AXON] Подтверждение регистрации',
      html: renderVerificationEmail(code),
    });

    return res.json({ success: true });
  } catch (err) {
    console.error('Resend registration code error:', err);
    return res.status(500).json({ success: false, error: 'Server error' });
  }
};

// ── Login ─────────────────────────────────────────────────────────────────────

const login = async (req, res) => {
  const { email, password } = req.body;

  if (!email || !password) {
    return res.status(400).json({ success: false, error: 'Email and password required' });
  }

  try {
    const result = await pool.query(
      `SELECT id, full_name, email, password_hash, password_hash_version,
              avatar_url, cover_url, role, created_at, is_banned, ban_reason
       FROM users WHERE email = $1`,
      [email]
    );

    if (result.rows.length === 0) {
      return res.status(401).json({ success: false, error: 'Invalid credentials' });
    }

    const user = result.rows[0];
    // verifyAndMaybeUpgrade handles the v0→v1 lazy rehash so legacy users
    // silently migrate to the peppered scheme on first successful login.
    const valid = await verifyAndMaybeUpgrade(password, user, pool);

    if (!valid) {
      return res.status(401).json({ success: false, error: 'Invalid credentials' });
    }

    if (user.is_banned) {
      return res.status(403).json({
        success: false,
        error: 'Your account has been banned',
        data: { ban_reason: user.ban_reason || null },
      });
    }

    const { password_hash, password_hash_version, is_banned, ban_reason, ...safeUser } = user;
    const sid = await createSession(safeUser.id, req);
    const accessToken = generateAccessToken(safeUser, sid);
    const refreshToken = generateRefreshToken(safeUser, sid);

    setRefreshCookie(res, refreshToken);

    return res.json({ success: true, data: { token: accessToken, user: safeUser } });
  } catch (err) {
    console.error('Login error:', err);
    return res.status(500).json({ success: false, error: 'Server error' });
  }
};

// ── Refresh Token ─────────────────────────────────────────────────────────────
// POST /api/auth/refresh
// Reads the HttpOnly cookie, verifies it, issues a new access token, and
// rotates the refresh token (new cookie) to limit the window of theft.

const refreshToken = async (req, res) => {
  const token = req.cookies?.refresh_token;

  if (!token) {
    return res.status(401).json({ success: false, error: 'No refresh token' });
  }

  try {
    const decoded = jwt.verify(token, process.env.JWT_REFRESH_SECRET);

    // Session liveness — a revoked session must also reject refresh,
    // otherwise a kicked device could refresh its way back until the
    // cookie's 7-day expiry. Pre-migration tokens (no sid) skip this check.
    if (decoded.sid) {
      const { rows: sess } = await pool.query(
        'SELECT revoked_at FROM sessions WHERE id = $1 AND user_id = $2',
        [decoded.sid, decoded.id]
      );
      if (!sess.length || sess[0].revoked_at) {
        return res.status(401).json({ success: false, error: 'Session revoked' });
      }
    }

    // Live ban + existence check
    const { rows } = await pool.query(
      'SELECT id, full_name, email, avatar_url, cover_url, role, created_at, is_banned, ban_reason FROM users WHERE id = $1',
      [decoded.id]
    );

    if (!rows.length) {
      return res.status(401).json({ success: false, error: 'User not found' });
    }

    const user = rows[0];

    if (user.is_banned) {
      return res.status(403).json({
        success: false,
        error: 'Your account has been banned',
        data: { ban_reason: user.ban_reason || null },
      });
    }

    const { is_banned, ban_reason, ...safeUser } = user;
    // Legacy tokens without sid get a fresh session row at first refresh
    // so subsequent requests from this client become trackable/revocable.
    const sid = decoded.sid || await createSession(safeUser.id, req);
    const newAccessToken = generateAccessToken(safeUser, sid);
    const newRefreshToken = generateRefreshToken(safeUser, sid);

    setRefreshCookie(res, newRefreshToken);

    return res.json({ success: true, data: { token: newAccessToken, user: safeUser } });
  } catch (err) {
    if (err.name === 'JsonWebTokenError' || err.name === 'TokenExpiredError') {
      return res.status(401).json({ success: false, error: 'Invalid or expired refresh token' });
    }
    console.error('Refresh token error:', err);
    return res.status(500).json({ success: false, error: 'Server error' });
  }
};

// ── Logout ────────────────────────────────────────────────────────────────────
// POST /api/auth/logout
// Clears the refresh token cookie. The client is responsible for discarding
// the access token from localStorage.

const logout = async (req, res) => {
  // Best-effort: revoke the session row tied to this login so its access
  // token is rejected by authMiddleware immediately (no 15-min TTL lag).
  const token = req.cookies?.refresh_token;
  if (token) {
    try {
      const decoded = jwt.verify(token, process.env.JWT_REFRESH_SECRET);
      if (decoded.sid) {
        await pool.query(
          'UPDATE sessions SET revoked_at = NOW() WHERE id = $1 AND revoked_at IS NULL',
          [decoded.sid]
        );
      }
    } catch { /* invalid cookie is fine — still clear it below */ }
  }

  // Cookie attributes MUST match what was set or the browser silently
  // refuses to clear it, leaving stale refresh tokens around. Mirror
  // the same SameSite / Secure rules as setRefreshCookie above.
  const isProd = process.env.NODE_ENV === 'production';
  res.clearCookie('refresh_token', {
    httpOnly: true,
    secure: isProd,
    sameSite: isProd ? 'None' : 'Lax',
    path: '/',
  });
  return res.json({ success: true });
};

const MAX_CODE_ATTEMPTS = 5;

// ── Forgot Password ──────────────────────────────────────────────────────────
const forgotPassword = async (req, res) => {
  const { email } = req.body;
  if (!email) {
    return res.status(400).json({ success: false, error: 'Email is required' });
  }

  try {
    await pool.query(
      'DELETE FROM password_reset_codes WHERE email = $1 AND expires_at < NOW()',
      [email]
    );

    const userResult = await pool.query('SELECT id FROM users WHERE email = $1', [email]);

    if (userResult.rows.length === 0) {
      return res.json({ success: true });
    }

    await pool.query(
      'UPDATE password_reset_codes SET used = TRUE WHERE email = $1 AND used = FALSE',
      [email]
    );

    const code = Math.floor(100000 + Math.random() * 900000).toString();
    const expiresAt = new Date(Date.now() + 10 * 60 * 1000);

    await pool.query(
      'INSERT INTO password_reset_codes (email, code, expires_at) VALUES ($1, $2, $3)',
      [email, code, expiresAt]
    );

    await transporter.sendMail({
      from: `"AXON" <${process.env.EMAIL_USER}>`,
      to: email,
      subject: '[AXON] Ваш код для сброса пароля',
      html: `
        <div style="font-family:sans-serif;max-width:400px;margin:0 auto">
          <h2 style="margin-bottom:8px">Password reset</h2>
          <p style="color:#555">Use the code below to reset your AXON password.
             It expires in <strong>10 minutes</strong>.</p>
          <div style="font-size:36px;font-weight:700;letter-spacing:8px;text-align:center;
                      padding:24px;background:#f4f4f5;border-radius:8px;margin:20px 0">
            ${code}
          </div>
          <p style="color:#999;font-size:13px">If you did not request this, ignore this email.</p>
          <p style="color:#bbb;font-size:11px;text-align:center;margin-top:24px">© 2026 AXON</p>
        </div>
      `,
    });

    return res.json({ success: true });
  } catch (err) {
    console.error('Forgot password error:', err);
    return res.status(500).json({ success: false, error: 'Server error' });
  }
};

// ── Verify Code ──────────────────────────────────────────────────────────────
const verifyCode = async (req, res) => {
  const { email, code } = req.body;
  if (!email || !code) {
    return res.status(400).json({ success: false, error: 'Email and code are required' });
  }

  try {
    const result = await pool.query(
      `SELECT id, code, attempts FROM password_reset_codes
       WHERE email = $1 AND used = FALSE AND expires_at > NOW()
       ORDER BY created_at DESC LIMIT 1`,
      [email]
    );

    if (result.rows.length === 0) {
      return res.status(400).json({ success: false, error: 'Invalid or expired code' });
    }

    const record = result.rows[0];

    const updated = await pool.query(
      'UPDATE password_reset_codes SET attempts = attempts + 1 WHERE id = $1 RETURNING attempts',
      [record.id]
    );
    const attempts = updated.rows[0].attempts;

    if (attempts > MAX_CODE_ATTEMPTS) {
      await pool.query('UPDATE password_reset_codes SET used = TRUE WHERE id = $1', [record.id]);
      return res.status(429).json({
        success: false,
        error: 'Too many attempts. Please request a new code.',
      });
    }

    if (record.code !== code) {
      const remaining = MAX_CODE_ATTEMPTS - attempts;
      if (remaining <= 0) {
        await pool.query('UPDATE password_reset_codes SET used = TRUE WHERE id = $1', [record.id]);
        return res.status(429).json({
          success: false,
          error: 'Too many attempts. Please request a new code.',
        });
      }
      return res.status(400).json({
        success: false,
        error: `Invalid code. ${remaining} attempt${remaining === 1 ? '' : 's'} remaining.`,
      });
    }

    return res.json({ success: true });
  } catch (err) {
    console.error('Verify code error:', err);
    return res.status(500).json({ success: false, error: 'Server error' });
  }
};

// ── Reset Password ───────────────────────────────────────────────────────────
const resetPassword = async (req, res) => {
  const { email, code, password } = req.body;
  if (!email || !code || !password) {
    return res.status(400).json({ success: false, error: 'Email, code, and password are required' });
  }

  try {
    const codeResult = await pool.query(
      `SELECT id FROM password_reset_codes
       WHERE email = $1 AND code = $2 AND used = FALSE AND expires_at > NOW()`,
      [email, code]
    );

    if (codeResult.rows.length === 0) {
      return res.status(400).json({ success: false, error: 'Invalid or expired code' });
    }

    const { hash: password_hash, version: password_hash_version } = await hashPassword(password);
    await pool.query(
      'UPDATE users SET password_hash = $1, password_hash_version = $2 WHERE email = $3',
      [password_hash, password_hash_version, email]
    );

    await pool.query(
      'UPDATE password_reset_codes SET used = TRUE WHERE id = $1',
      [codeResult.rows[0].id]
    );

    return res.json({ success: true });
  } catch (err) {
    console.error('Reset password error:', err);
    return res.status(500).json({ success: false, error: 'Server error' });
  }
};

module.exports = {
  register,
  verifyRegistration,
  resendRegistrationCode,
  login,
  refreshToken,
  logout,
  forgotPassword,
  verifyCode,
  resetPassword,
};
