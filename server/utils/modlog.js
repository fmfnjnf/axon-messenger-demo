// Centralised writer for the append-only moderation_log table. Every
// moderation action — manual takedown, ban, mute, role change, the
// auto-hide-at-threshold path — must funnel through here. The DB
// trigger blocks UPDATE/DELETE on this table, so once a row lands
// nothing can rewrite history without first dropping the trigger
// (which is itself a visible administrative action).
//
// Failures are logged but never thrown: the moderation action that
// triggered the log is always more important than the audit row, and
// we'd rather have a missing audit entry (with a paper trail in
// stderr) than a 500 returned to the moderator. If you actually want
// the action to fail when audit fails, call writeModLog directly and
// catch yourself.

const pool   = require('../db')
const logger = require('./logger')

/**
 * Insert one immutable row.
 *
 * @param {{
 *   actor_id?:         number | null,    // user id; null for system actions
 *   action:            string,            // verb, e.g. 'ban_user', 'auto_hide_message'
 *   target_type:       'message'|'post'|'user'|'channel'|'chat'|'report',
 *   target_id:         number | string,
 *   reason?:           string | null,
 *   source_report_id?: number | null,     // FK to reports.id when triggered by a report
 *   metadata?:         object | null,
 * }} entry
 */
async function writeModLog(entry) {
  try {
    await pool.query(
      `INSERT INTO moderation_log
         (actor_id, action, target_type, target_id, reason, source_report_id, metadata)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [
        entry.actor_id ?? null,
        entry.action,
        entry.target_type,
        entry.target_id,
        entry.reason ?? null,
        entry.source_report_id ?? null,
        entry.metadata ? JSON.stringify(entry.metadata) : null,
      ]
    )
  } catch (err) {
    logger.error({ err: { message: err.message }, entry }, 'modlog write failed')
  }
}

module.exports = { writeModLog }
