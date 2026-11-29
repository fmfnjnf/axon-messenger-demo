// verificationCodes — pure helpers for the email-verification flow.
//
// Split out so the controller stays a thin orchestrator over SQL +
// transporter calls, and the verdict logic (no-record / expired /
// already-used / too-many-attempts / wrong-code / ok) is unit-testable
// without booting Postgres or the mailer.
//
// Used by:
//   • authController.register             — issues a fresh code
//   • authController.verifyRegistration   — evaluates a candidate code
//   • authController.resendRegistrationCode — issues a fresh code

const crypto = require('crypto');

// ── Code generation ──────────────────────────────────────────────────
//
// crypto.randomInt is the CSPRNG path. Math.random would be predictable
// and unsuited for a credential. randomInt's upper bound is exclusive,
// so [0, 1_000_000) gives the full 000000–999999 space; padStart fills
// the leading zeros that Number→String would otherwise drop.
function generateVerificationCode() {
  return crypto.randomInt(0, 1_000_000).toString().padStart(6, '0');
}

// ── Attempt evaluation ───────────────────────────────────────────────
//
// Pure verdict over a (post-increment) DB record + candidate string.
// Caller flow:
//   1. SELECT latest pending row for the email
//   2. UPDATE attempts = attempts + 1 RETURNING attempts
//   3. pass the row (with the new attempts value) into this function
//   4. on certain failure verdicts (expired, too-many-attempts,
//      last-wrong-try), mark the row used=TRUE so the next try short-circuits
//
// Precedence is deliberate:
//   no-record > already-used > expired > too-many-attempts > wrong-code > ok
// — i.e. a correct code on an expired or locked-out row still fails.
function evaluateCodeAttempt({ record, candidate, now, maxAttempts }) {
  if (!record) return { ok: false, status: 'no-record' };
  if (record.used) return { ok: false, status: 'already-used' };

  // expires_at may arrive as Date (pg-mapped TIMESTAMP) or string —
  // wrap to Date to keep comparison correct either way.
  const expiresAt = record.expires_at instanceof Date
    ? record.expires_at
    : new Date(record.expires_at);
  if (now > expiresAt) return { ok: false, status: 'expired' };

  if (record.attempts > maxAttempts) {
    return { ok: false, status: 'too-many-attempts' };
  }

  if (record.code !== candidate) {
    const remainingAttempts = Math.max(0, maxAttempts - record.attempts);
    return { ok: false, status: 'wrong-code', remainingAttempts };
  }

  return { ok: true, status: 'ok' };
}

module.exports = { generateVerificationCode, evaluateCodeAttempt };
