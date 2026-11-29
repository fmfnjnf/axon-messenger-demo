const pool = require('../db');
const fs   = require('fs');
const path = require('path');

const UPLOADS_DIR = path.join(__dirname, '..', 'uploads');

// Hourly maintenance — handles unrelated tables/jobs but the lifecycle
// (one-shot at boot + setInterval) is identical, so they share a tick.

// 1. Password reset codes that are no longer useful:
//    - expired codes (expires_at has passed)
//    - used codes older than 24 hours (spent, no reason to keep them)
async function runResetCodeCleanup() {
  try {
    const result = await pool.query(`
      DELETE FROM password_reset_codes
      WHERE expires_at < NOW()
         OR (used = TRUE AND created_at < NOW() - INTERVAL '24 hours')
    `);
    if (result.rowCount > 0) {
      console.log(`[cleanup] Removed ${result.rowCount} stale reset code(s)`);
    }
  } catch (err) {
    console.error('[cleanup] Reset codes error:', err.message);
  }
}

// 2. Stale session rows. Marks sessions revoked when:
//    - they've already passed their expires_at (refresh cookie dead)
//    - last_active hasn't ticked in 30 days (the device hasn't actually
//      hit any authenticated endpoint in a month — keeping them in the
//      Devices list misleads the user into thinking that phone is
//      still logged in)
//
// We mark `revoked_at` rather than DELETE so /api/auth/sessions stays
// consistent: the list always filters revoked_at IS NULL, and audit
// trails (who accessed what, when) keep their context.
async function runSessionCleanup() {
  try {
    const result = await pool.query(`
      UPDATE sessions
      SET revoked_at = NOW()
      WHERE revoked_at IS NULL
        AND (
              expires_at < NOW()
           OR last_active < NOW() - INTERVAL '30 days'
            )
    `);
    if (result.rowCount > 0) {
      console.log(`[cleanup] Revoked ${result.rowCount} stale session(s)`);
    }
  } catch (err) {
    console.error('[cleanup] Sessions error:', err.message);
  }
}

// 3. Orphan media files for soft-deleted messages and channel posts.
//
// Background: when a message / post is removed (`is_deleted = TRUE`),
// the associated bytes on disk (uploads/msg_*, uploads/voice_*,
// uploads/video_notes/vidnote_*, etc.) are intentionally left in place
// so moderators can review reported content for a grace period and so
// users still have the option to restore (the privileged-bypass branch
// in fileController.serveFile depends on this). Without a follow-up
// reaper, the disk grows monotonically and never shrinks even after
// content has been removed for years.
//
// This job hard-deletes message/post rows that have been soft-deleted
// for more than RETENTION_DAYS, AND unlinks their on-disk files. The
// hard-delete uses ON DELETE CASCADE relationships already present
// (reactions, message_hidden_for, etc.), so no extra cleanup is needed
// downstream. Files are unlinked AFTER the row is removed — if disk
// I/O fails, the row is gone but we're left with an unreferenced file,
// which is a smaller leak than the inverse (file gone, row referencing
// it still alive and serving 404s to the user).
const RETENTION_DAYS = 30;
const FILE_FIELDS_MSG  = ['file_url', 'voice_url', 'video_note_url'];
const FILE_FIELDS_POST = ['image_url', 'voice_url', 'video_note_url'];

function unlinkRelativePath(rel) {
  if (!rel || typeof rel !== 'string') return false;
  // Accept both /uploads/foo.jpg and /uploads/video_notes/foo.webm.
  // Reject anything escaping the uploads root via traversal — even
  // though our INSERT paths are constrained, this is the only place
  // the cleanup turns DB strings into filesystem operations and we
  // want the boundary explicit.
  if (!rel.startsWith('/uploads/')) return false;
  const inside = rel.slice('/uploads/'.length);
  const abs    = path.normalize(path.join(UPLOADS_DIR, inside));
  if (!abs.startsWith(UPLOADS_DIR + path.sep) && abs !== UPLOADS_DIR) return false;
  try {
    fs.unlinkSync(abs);
    return true;
  } catch (err) {
    if (err.code === 'ENOENT') return false; // already gone
    console.error('[cleanup] unlink failed:', abs, err.message);
    return false;
  }
}

async function runOrphanFileCleanup() {
  let unlinked = 0;
  try {
    // Messages: load file paths first, then DELETE the rows in one go.
    const { rows: msgRows } = await pool.query(
      `SELECT id, file_url, voice_url, video_note_url
         FROM messages
        WHERE is_deleted = TRUE
          AND deleted_at IS NOT NULL
          AND deleted_at < NOW() - ($1 || ' days')::INTERVAL`,
      [RETENTION_DAYS]
    );
    if (msgRows.length) {
      const ids = msgRows.map(r => r.id);
      await pool.query('DELETE FROM messages WHERE id = ANY($1::int[])', [ids]);
      for (const row of msgRows) {
        for (const f of FILE_FIELDS_MSG) {
          if (unlinkRelativePath(row[f])) unlinked++;
        }
      }
      console.log(`[cleanup] Hard-deleted ${msgRows.length} message(s) past retention; unlinked ${unlinked} file(s)`);
    }
  } catch (err) {
    console.error('[cleanup] Message orphan-file pass error:', err.message);
  }

  let unlinkedPosts = 0;
  try {
    const { rows: postRows } = await pool.query(
      `SELECT id, image_url, voice_url, video_note_url
         FROM channel_posts
        WHERE is_deleted = TRUE
          AND deleted_at IS NOT NULL
          AND deleted_at < NOW() - ($1 || ' days')::INTERVAL`,
      [RETENTION_DAYS]
    );
    if (postRows.length) {
      const ids = postRows.map(r => r.id);
      await pool.query('DELETE FROM channel_posts WHERE id = ANY($1::int[])', [ids]);
      for (const row of postRows) {
        for (const f of FILE_FIELDS_POST) {
          if (unlinkRelativePath(row[f])) unlinkedPosts++;
        }
      }
      console.log(`[cleanup] Hard-deleted ${postRows.length} channel post(s) past retention; unlinked ${unlinkedPosts} file(s)`);
    }
  } catch (err) {
    console.error('[cleanup] Channel-post orphan-file pass error:', err.message);
  }
}

// 4. Stale QR login rows. The qr_login_requests table accumulates one
// row per generated QR code and was never cleaned up — the original
// migration (026) header explicitly flagged "never DELETEd at runtime;
// cleanup job or manual sweep" as a known gap. This is the cleanup job.
//
// Two retention windows:
//   • pending / scanned / approved with expires_at < NOW() - 1h
//     → orphaned handshakes (user closed the tab, network died, mobile
//       confirmed but desktop never claimed). Handshake TTL is 2 min,
//       so a 1h grace is generous.
//   • consumed / rejected with updated_at < NOW() - 7 days
//     → terminal rows. The audit-relevant context (device_label,
//       ip_address, location, user_agent) was copied into `sessions`
//       at claim time, so the QR row itself stops being load-bearing
//       once the session it created is the source of truth.
//
// The DELETE is hard, not soft — there's no consumer that reads
// historical QR rows (verified: no SELECT outside the controller's
// own state-machine reads, all of which target active rows by token).
async function runQrLoginCleanup() {
  try {
    const result = await pool.query(`
      DELETE FROM qr_login_requests
      WHERE (status IN ('pending', 'scanned', 'approved')
             AND expires_at < NOW() - INTERVAL '1 hour')
         OR (status IN ('consumed', 'rejected')
             AND updated_at < NOW() - INTERVAL '7 days')
    `);
    if (result.rowCount > 0) {
      console.log(`[cleanup] Removed ${result.rowCount} stale QR login row(s)`);
    }
  } catch (err) {
    console.error('[cleanup] QR login error:', err.message);
  }
}

async function runCleanup() {
  await Promise.all([
    runResetCodeCleanup(),
    runSessionCleanup(),
    runOrphanFileCleanup(),
    runQrLoginCleanup(),
  ]);
}

function startCleanupJob() {
  runCleanup(); // run immediately on startup
  setInterval(runCleanup, 60 * 60 * 1000); // then every hour
}

module.exports = { startCleanupJob };
