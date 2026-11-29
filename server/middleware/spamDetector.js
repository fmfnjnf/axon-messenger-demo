const pool = require('../db');

/**
 * In-memory per-user message history for spam detection.
 * Structure: Map<userId, { messages: [{ text, ts }] }>
 *
 * In-memory is intentional: we want near-zero latency on every message.
 * Resets on server restart (acceptable — spam state is transient).
 * For multi-instance deployments, replace with Redis.
 */
const userWindows = new Map();

// Clean up entries older than 2 minutes on a 5-minute schedule
setInterval(() => {
  const cutoff = Date.now() - 120_000;
  for (const [uid, state] of userWindows) {
    state.messages = state.messages.filter(m => m.ts > cutoff);
    if (state.messages.length === 0) userWindows.delete(uid);
  }
}, 5 * 60 * 1000);

// ── Detectors ─────────────────────────────────────────────────────────────────

const URL_RE   = /https?:\/\/[^\s]+/gi;
// Unicode emoji property escape — covers all emoji including ZWJ sequences
const EMOJI_RE = /\p{Emoji_Presentation}|\p{Extended_Pictographic}/gu;

function countUrls(text)  { return (text?.match(URL_RE)   ?? []).length; }
function countEmoji(text) { return (text?.match(EMOJI_RE) ?? []).length; }

/**
 * Returns { action, reason, severity } or null if message is clean.
 *
 * action:   'warn'  → block this message, warn the user, do NOT mute yet
 *           'mute'  → block this message, auto-mute for AUTO_MUTE_MINUTES
 *
 * Thresholds (chosen to feel like Discord moderation):
 *   • Flood 10 s  > 6 messages  → warn
 *   • Flood 10 s  > 9 messages  → mute
 *   • Flood 60 s  > 20 messages → mute
 *   • Duplicate text 3× in 60 s → warn
 *   • Duplicate text 5× in 60 s → mute
 *   • > 4 URLs in one message   → mute
 *   • > 25 emoji in one message → warn
 */
function detectSpam(state, text) {
  const now  = Date.now();
  const w10  = state.messages.filter(m => now - m.ts < 10_000);
  const w60  = state.messages; // already pruned to 120 s max; use 60 s below
  const w60s = state.messages.filter(m => now - m.ts < 60_000);

  // ── Flooding ──────────────────────────────────────────────────────────────
  if (w10.length >= 9) {
    return { action: 'mute', severity: 'high', eventType: 'rate_limit',
      reason: 'Message flooding detected (> 9 messages in 10 seconds)' };
  }
  if (w10.length >= 6) {
    return { action: 'warn', severity: 'medium', eventType: 'rate_limit',
      reason: 'Slow down! You are sending messages too fast.' };
  }
  if (w60s.length >= 20) {
    return { action: 'mute', severity: 'high', eventType: 'rate_limit',
      reason: 'Message flooding detected (> 20 messages per minute)' };
  }

  // ── Duplicate messages ────────────────────────────────────────────────────
  if (text) {
    const norm      = text.trim().toLowerCase();
    const sameCount = w60s.filter(m => m.text === norm).length;
    if (sameCount >= 4) {
      return { action: 'mute', severity: 'high', eventType: 'message_spam',
        reason: 'Repeated identical messages detected' };
    }
    if (sameCount >= 2) {
      return { action: 'warn', severity: 'medium', eventType: 'message_spam',
        reason: 'Please avoid sending the same message repeatedly.' };
    }
  }

  // ── Link spam ─────────────────────────────────────────────────────────────
  if (countUrls(text) > 4) {
    return { action: 'mute', severity: 'high', eventType: 'message_spam',
      reason: 'Link spam detected' };
  }

  // ── Emoji spam ────────────────────────────────────────────────────────────
  if (countEmoji(text) > 25) {
    return { action: 'warn', severity: 'low', eventType: 'message_spam',
      reason: 'Please reduce the number of emoji in your messages.' };
  }

  return null;
}

// ── Auto-mute constants ───────────────────────────────────────────────────────

const AUTO_MUTE_MINUTES = 5;

// ── Middleware ────────────────────────────────────────────────────────────────

/**
 * Express middleware that runs spam detection on every message send.
 * Must be placed after authMiddleware (needs req.user) and after checkMuted
 * (no point detecting spam from already-muted users).
 *
 * On spam detected:
 *   1. Logs a spam_event row.
 *   2. If action === 'mute': inserts a user_mutes row.
 *   3. Emits a socket event to the sender's personal room:
 *      • 'spam_warning'  → transient warning toast
 *      • 'user_muted'    → muted toast + input lock
 *   4. Returns 429 with a structured error payload the frontend parses.
 */
const spamDetector = async (req, res, next) => {
  const userId = req.user.id;
  const text   = typeof req.body?.content === 'string' ? req.body.content : '';

  // Initialise or retrieve per-user window
  if (!userWindows.has(userId)) {
    userWindows.set(userId, { messages: [] });
  }
  const state = userWindows.get(userId);

  // Prune entries older than 120 s
  const cutoff = Date.now() - 120_000;
  state.messages = state.messages.filter(m => m.ts > cutoff);

  const result = detectSpam(state, text);

  if (!result) {
    // Clean — record this message in the window and proceed
    state.messages.push({ text: text.trim().toLowerCase(), ts: Date.now() });
    return next();
  }

  const io = req.app.get('io');

  // ── Log spam event ────────────────────────────────────────────────────────
  try {
    const eventType = result.eventType ?? 'message_spam';
    await pool.query(
      'INSERT INTO spam_events (user_id, event_type, reason, severity, action) VALUES ($1, $2, $3, $4, $5)',
      [userId, eventType, result.reason, result.severity, result.action]
    );
  } catch (err) {
    console.error('spamDetector: failed to log spam_event:', err.message);
  }

  // ── Warn only ─────────────────────────────────────────────────────────────
  if (result.action === 'warn') {
    if (io) {
      io.to(`user_${userId}`).emit('spam_warning', {
        message:  result.reason,
        severity: result.severity,
      });
    }

    return res.status(429).json({
      success: false,
      error:   result.reason,
      code:    'SPAM_WARNING',
      data:    { severity: result.severity },
    });
  }

  // ── Auto-mute ─────────────────────────────────────────────────────────────
  const mutedUntil = new Date(Date.now() + AUTO_MUTE_MINUTES * 60_000);

  try {
    await pool.query(
      `INSERT INTO user_mutes (user_id, muted_by, muted_until, reason)
       VALUES ($1, $1, $2, $3)`,
      [userId, mutedUntil, result.reason]  // muted_by = self (system-triggered)
    );
  } catch (err) {
    console.error('spamDetector: failed to insert user_mute:', err.message);
  }

  // Clear the in-memory window so the counter resets after the mute expires
  state.messages = [];

  if (io) {
    io.to(`user_${userId}`).emit('user_muted', {
      muted_until: mutedUntil.toISOString(),
      reason:      result.reason,
      duration_minutes: AUTO_MUTE_MINUTES,
    });
  }

  return res.status(429).json({
    success: false,
    error:   `You have been temporarily muted for ${AUTO_MUTE_MINUTES} minutes.`,
    code:    'USER_MUTED',
    data:    {
      muted_until:      mutedUntil.toISOString(),
      duration_minutes: AUTO_MUTE_MINUTES,
    },
  });
};

module.exports = { spamDetector };
