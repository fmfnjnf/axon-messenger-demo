// password — versioned hash + verify helpers.
//
// Two design goals:
//   1. Defence in depth: even if an attacker exfiltrates the users
//      table, they can't run offline dictionary attacks without also
//      stealing the server-side PASSWORD_PEPPER env var. Bcrypt alone
//      buys time; HMAC pre-hash makes the hashes useless in isolation.
//   2. Zero-disruption rollout: legacy v0 hashes (bare bcrypt) keep
//      verifying during the transition; successful logins rehash
//      silently at the current version.
//
// Version registry:
//   0 — bcrypt(plaintext, 12)                         (legacy)
//   1 — bcrypt(HMAC-SHA256(plaintext, PEPPER), 12)   (current)
//
// Adding a new scheme means bumping CURRENT_VERSION and adding its
// branch to verifyPassword. The users.password_hash_version column
// stamps each row with the scheme used at write time.

const bcrypt = require('bcryptjs');
const crypto = require('crypto');

const CURRENT_VERSION = 1;
const BCRYPT_COST     = 12;

// ── Pepper sourcing ────────────────────────────────────────────────────
//
// In production PASSWORD_PEPPER MUST be set (server/index.js enforces
// this at boot). In development we fall back to a constant so the
// local flow works without env setup, but new hashes still stamp as
// v1 — if someone later sets a real pepper in dev, their local users
// won't verify. That's fine for dev.
//
// The peppered-but-missing-secret case in production is prevented by
// the boot guardrail; this file stays a pure module with no boot-time
// side effects beyond reading env once on first call.

const DEV_PEPPER_FALLBACK = 'max-dev-pepper-not-for-prod';

let cachedPepper = null;
function getPepper() {
  if (cachedPepper !== null) return cachedPepper;
  const envPepper = process.env.PASSWORD_PEPPER;
  if (envPepper && envPepper.length >= 16) {
    cachedPepper = envPepper;
  } else {
    cachedPepper = DEV_PEPPER_FALLBACK;
  }
  return cachedPepper;
}

// Whether the environment actually supplies a real pepper. When false
// (dev without env var set), new hashes are written as v0 so a later
// production rollout with a real pepper doesn't suddenly lose them.
function pepperAvailable() {
  return !!process.env.PASSWORD_PEPPER && process.env.PASSWORD_PEPPER.length >= 16;
}

// ── Hash primitives ────────────────────────────────────────────────────

function applyPepper(plain) {
  // hex-encoded HMAC is 64 chars — well under bcrypt's 72-byte input limit.
  return crypto
    .createHmac('sha256', getPepper())
    .update(plain, 'utf8')
    .digest('hex');
}

/**
 * Hashes a plaintext password at the current scheme version.
 *
 * @param {string} plain
 * @returns {Promise<{ hash: string, version: number }>}
 */
async function hashPassword(plain) {
  if (pepperAvailable()) {
    const hash = await bcrypt.hash(applyPepper(plain), BCRYPT_COST);
    return { hash, version: CURRENT_VERSION };
  }
  // No pepper configured — write as legacy so the rollout can happen
  // later without invalidating these rows.
  const hash = await bcrypt.hash(plain, BCRYPT_COST);
  return { hash, version: 0 };
}

/**
 * Verifies a plaintext password against a stored hash at the recorded
 * scheme version. Handles the pepper-scheme transition transparently.
 *
 * @param {string} plain
 * @param {string} hash
 * @param {number|null|undefined} version
 * @returns {Promise<boolean>}
 */
async function verifyPassword(plain, hash, version) {
  const v = Number(version) || 0;
  if (v >= 1) {
    return bcrypt.compare(applyPepper(plain), hash);
  }
  return bcrypt.compare(plain, hash);
}

/**
 * Verify + upgrade in one call. If the row is on an older scheme AND
 * verification succeeded, rewrites the hash at the current scheme so
 * subsequent logins skip the legacy branch. Always race-safe: the UPDATE
 * runs after successful verification, any concurrent update either
 * wins the race (fine, same plaintext) or loses (still correct hash).
 *
 * @param {string} plain
 * @param {{ id: number|string, password_hash: string, password_hash_version?: number|null }} user
 * @param {import('pg').Pool} pool
 * @returns {Promise<boolean>}
 */
async function verifyAndMaybeUpgrade(plain, user, pool) {
  const currentRowVersion = Number(user.password_hash_version) || 0;
  const valid = await verifyPassword(plain, user.password_hash, currentRowVersion);
  if (!valid) return false;

  // Only upgrade if we have a real pepper and the row is behind. A dev
  // env without pepper should NOT downgrade a v1 row back to v0 (that
  // would require remembering the plaintext at next prod login).
  if (pepperAvailable() && currentRowVersion < CURRENT_VERSION) {
    try {
      const { hash, version } = await hashPassword(plain);
      await pool.query(
        'UPDATE users SET password_hash = $1, password_hash_version = $2 WHERE id = $3',
        [hash, version, user.id]
      );
    } catch (err) {
      // Don't fail the login if the lazy-migration write has trouble —
      // it'll retry on the next successful login anyway.
      console.error('verifyAndMaybeUpgrade rehash error:', err);
    }
  }
  return true;
}

module.exports = {
  CURRENT_VERSION,
  pepperAvailable,
  hashPassword,
  verifyPassword,
  verifyAndMaybeUpgrade,
};
