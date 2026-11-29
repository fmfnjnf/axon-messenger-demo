const pool = require('../db');
const { writeModLog } = require('../utils/modlog');

// Categories that mirror the most common Russian-law touchpoints. The
// HIGH_PRIORITY subset is what triggers fast-path treatment in the
// review queue and counts toward the auto-hide threshold with a lower
// bar — these are the buckets where a delay measured in hours is the
// difference between "we acted" and "you didn't act, here's a fine".
const VALID_CATEGORIES = [
  'spam', 'harassment', 'inappropriate', 'misinformation', 'violence',
  'csam', 'terrorism', 'drugs', 'extremism', 'doxxing', 'other',
];
const HIGH_PRIORITY = new Set(['csam', 'terrorism', 'drugs', 'extremism', 'doxxing']);

// Auto-hide thresholds: how many *distinct* reports against the same
// target must accumulate within the last hour before we hide it
// pending review. High-priority categories get a much lower bar.
const AUTO_HIDE_THRESHOLD          = 5;
const AUTO_HIDE_THRESHOLD_PRIORITY = 2;

// ── Reports ───────────────────────────────────────────────────────────────────

/**
 * POST /api/reports
 * Any authenticated user can file a report.
 */
const createReport = async (req, res) => {
  const { target_type, target_id, reason, category } = req.body;

  const VALID_TYPES = ['message', 'post', 'chat', 'channel', 'user'];
  if (!target_type || !VALID_TYPES.includes(target_type)) {
    return res.status(400).json({ success: false, error: `target_type must be one of: ${VALID_TYPES.join(', ')}` });
  }
  if (!target_id || !Number.isInteger(Number(target_id))) {
    return res.status(400).json({ success: false, error: 'target_id must be a valid integer' });
  }
  if (!reason?.trim()) {
    return res.status(400).json({ success: false, error: 'reason is required' });
  }
  // Category is optional for backward compat with old clients, but if
  // provided it has to be in the canonical list.
  const normalisedCategory = category && VALID_CATEGORIES.includes(category) ? category : null;

  // Prevent users from reporting themselves
  if (target_type === 'user' && Number(target_id) === req.user.id) {
    return res.status(400).json({ success: false, error: 'Cannot report yourself' });
  }

  const userId = req.user.id;

  try {
    // Daily quota: max 15 reports per 24 hours
    const { rows: dailyRows } = await pool.query(
      `SELECT COUNT(*) FROM reports WHERE reporter_id = $1 AND created_at > NOW() - INTERVAL '24 hours'`,
      [userId]
    );
    if (parseInt(dailyRows[0].count) >= 15) {
      console.warn(`User ${userId} hit report limit`);
      return res.status(429).json({ success: false, error: 'Лимит жалоб исчерпан (макс. 15 в сутки). Попробуйте завтра.' });
    }

    // Cooldown: must wait 60 seconds between reports
    const { rows: lastRows } = await pool.query(
      `SELECT created_at FROM reports WHERE reporter_id = $1 ORDER BY created_at DESC LIMIT 1`,
      [userId]
    );
    if (lastRows.length > 0) {
      const secondsSinceLast = (Date.now() - new Date(lastRows[0].created_at).getTime()) / 1000;
      if (secondsSinceLast < 60) {
        console.warn(`User ${userId} hit report limit`);
        return res.status(429).json({ success: false, error: 'Слишком часто! Подождите минуту перед следующей жалобой.' });
      }
    }

    // Unique constraint: prevent duplicate reports on the same target
    const { rows: dupRows } = await pool.query(
      `SELECT id FROM reports WHERE reporter_id = $1 AND target_type = $2 AND target_id = $3`,
      [userId, target_type, Number(target_id)]
    );
    if (dupRows.length > 0) {
      return res.status(409).json({ success: false, error: 'Вы уже отправляли жалобу на этот объект.' });
    }

    const { rows } = await pool.query(
      `INSERT INTO reports (reporter_id, target_type, target_id, reason, category)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING *`,
      [userId, target_type, Number(target_id), reason.trim(), normalisedCategory]
    );
    const report = rows[0];

    // ── Auto-hide on report-volume threshold ──────────────────────
    // Count distinct reporters in the last hour against this target.
    // If the bar is crossed (lower bar for high-priority categories),
    // soft-delete the message/post and write an audit row attributing
    // the action to "system" with the triggering report id. The
    // moderator queue still sees the report, so a human can review
    // and either confirm or restore.
    try {
      const isPriority = normalisedCategory && HIGH_PRIORITY.has(normalisedCategory);
      const threshold  = isPriority ? AUTO_HIDE_THRESHOLD_PRIORITY : AUTO_HIDE_THRESHOLD;
      const { rows: countRows } = await pool.query(
        `SELECT COUNT(DISTINCT reporter_id)::int AS c
           FROM reports
          WHERE target_type = $1 AND target_id = $2
            AND created_at > NOW() - INTERVAL '1 hour'`,
        [target_type, Number(target_id)]
      );
      if (countRows[0].c >= threshold) {
        if (target_type === 'message') {
          const { rowCount } = await pool.query(
            `UPDATE messages SET is_deleted = TRUE, deleted_at = NOW()
              WHERE id = $1 AND is_deleted = FALSE`,
            [Number(target_id)]
          );
          if (rowCount > 0) {
            await writeModLog({
              actor_id: null,
              action: 'auto_hide_message',
              target_type: 'message',
              target_id: Number(target_id),
              reason: `Auto-hidden after ${countRows[0].c} report(s) within 1h${isPriority ? ` [priority: ${normalisedCategory}]` : ''}`,
              source_report_id: report.id,
              metadata: { distinct_reports: countRows[0].c, threshold, category: normalisedCategory },
            });
            const io = req.app.get('io');
            if (io) {
              const { rows: msgRows } = await pool.query('SELECT chat_id FROM messages WHERE id = $1', [Number(target_id)]);
              if (msgRows.length) {
                io.to(`chat_${msgRows[0].chat_id}`).emit('message_deleted', {
                  messageId: Number(target_id),
                  chatId: msgRows[0].chat_id,
                });
              }
            }
          }
        } else if (target_type === 'post') {
          const { rowCount, rows: postRows } = await pool.query(
            `UPDATE channel_posts SET is_deleted = TRUE, deleted_at = NOW()
              WHERE id = $1 AND is_deleted = FALSE
              RETURNING channel_id`,
            [Number(target_id)]
          );
          if (rowCount > 0) {
            await writeModLog({
              actor_id: null,
              action: 'auto_hide_post',
              target_type: 'post',
              target_id: Number(target_id),
              reason: `Auto-hidden after ${countRows[0].c} report(s) within 1h${isPriority ? ` [priority: ${normalisedCategory}]` : ''}`,
              source_report_id: report.id,
              metadata: { distinct_reports: countRows[0].c, threshold, category: normalisedCategory },
            });
            const io = req.app.get('io');
            if (io && postRows[0]) {
              io.to(`channel_${postRows[0].channel_id}`).emit('post_deleted', { postId: Number(target_id) });
            }
          }
        }
      }
    } catch (autoErr) {
      // Auto-hide must NOT fail the original report submission. We
      // already saved the report row; the worst case is a moderator
      // hides it manually a few minutes later.
      console.error('createReport auto-hide path error:', autoErr.message);
    }

    return res.status(201).json({ success: true, data: report });
  } catch (err) {
    console.error('createReport error:', err);
    return res.status(500).json({ success: false, error: 'Server error' });
  }
};

/**
 * GET /api/moderation/reports
 * Moderators and admins only. Supports ?status=pending|reviewed|rejected and pagination.
 */
const getReports = async (req, res) => {
  const { status, page = 1, limit = 50 } = req.query;
  const offset = (Number(page) - 1) * Number(limit);

  const VALID_STATUSES = ['pending', 'reviewed', 'rejected'];
  if (status && !VALID_STATUSES.includes(status)) {
    return res.status(400).json({ success: false, error: 'Invalid status filter' });
  }

  try {
    const params = [Number(limit), offset];
    const statusClause = status ? `WHERE r.status = $3` : '';
    if (status) params.push(status);

    const { rows } = await pool.query(
      `SELECT
         r.*,
         u.full_name  AS reporter_name,
         u.email      AS reporter_email,
         rv.full_name AS reviewer_name,
         m.content                       AS message_content,
         m.file_url                      AS message_file_url,
         m.file_url IS NOT NULL          AS message_is_photo,
         m.voice_url                     AS message_voice_url,
         m.video_note_url                AS message_video_note_url,
         m.is_deleted                    AS message_is_deleted,
         cp.content                      AS post_content,
         cp.image_url                    AS post_image_url,
         cp.is_deleted                   AS post_is_deleted,
         ms.id        AS accused_id,
         COALESCE(ms.full_name, pa.full_name, tu.full_name) AS accused_name,
         COALESCE(ms.email,     pa.email,     tu.email)     AS accused_email
       FROM reports r
       JOIN users u  ON u.id  = r.reporter_id
       LEFT JOIN users rv  ON rv.id  = r.reviewed_by
       LEFT JOIN messages m      ON r.target_type = 'message' AND m.id  = r.target_id
       LEFT JOIN channel_posts cp ON r.target_type = 'post'   AND cp.id = r.target_id
       LEFT JOIN users ms ON r.target_type = 'message' AND ms.id = m.sender_id
       LEFT JOIN users pa ON r.target_type = 'post'    AND pa.id = cp.author_id
       LEFT JOIN users tu ON r.target_type = 'user'    AND tu.id = r.target_id
       ${statusClause}
       ORDER BY
         CASE r.status WHEN 'pending' THEN 0 ELSE 1 END,
         r.created_at DESC
       LIMIT $1 OFFSET $2`,
      params
    );

    const countParams = status ? [status] : [];
    const countClause = status ? 'WHERE status = $1' : '';
    const countResult = await pool.query(
      `SELECT COUNT(*)::int FROM reports ${countClause}`,
      countParams
    );

    return res.json({
      success: true,
      data: {
        reports: rows,
        pagination: {
          page: Number(page),
          limit: Number(limit),
          total: countResult.rows[0].count,
        },
      },
    });
  } catch (err) {
    console.error('getReports error:', err);
    return res.status(500).json({ success: false, error: 'Server error' });
  }
};

/**
 * PUT /api/moderation/reports/:id
 * Moderators/admins review a report and optionally record what action was taken.
 * Body: { status: 'reviewed'|'rejected', action_taken?: string }
 */
const reviewReport = async (req, res) => {
  const { id } = req.params;
  const { status, action_taken } = req.body;

  if (!['reviewed', 'rejected'].includes(status)) {
    return res.status(400).json({ success: false, error: 'status must be reviewed or rejected' });
  }

  try {
    const { rows } = await pool.query(
      `UPDATE reports
       SET status      = $1,
           reviewed_by = $2,
           reviewed_at = NOW(),
           action_taken = $3
       WHERE id = $4
       RETURNING *`,
      [status, req.user.id, action_taken?.trim() || null, id]
    );

    if (!rows.length) {
      return res.status(404).json({ success: false, error: 'Report not found' });
    }

    await writeModLog({
      actor_id: req.user.id,
      action: status === 'reviewed' ? 'review_report_resolved' : 'review_report_rejected',
      target_type: 'report',
      target_id: Number(id),
      reason: action_taken?.trim() || null,
      source_report_id: Number(id),
    });

    return res.json({ success: true, data: rows[0] });
  } catch (err) {
    console.error('reviewReport error:', err);
    return res.status(500).json({ success: false, error: 'Server error' });
  }
};

// ── Muting ────────────────────────────────────────────────────────────────────

/**
 * POST /api/moderation/users/:id/mute
 * Body: { duration_minutes: number, reason?: string }
 * Moderators/admins only. Admins can mute moderators; moderators cannot mute admins.
 */
const muteUser = async (req, res) => {
  const targetId = Number(req.params.id);
  const { duration_minutes, reason } = req.body;

  if (!duration_minutes || duration_minutes < 1 || duration_minutes > 43200) {
    return res.status(400).json({ success: false, error: 'duration_minutes must be between 1 and 43200 (30 days)' });
  }
  if (targetId === req.user.id) {
    return res.status(400).json({ success: false, error: 'Cannot mute yourself' });
  }

  try {
    // Moderators cannot mute other moderators or admins
    if (req.user.role === 'moderator') {
      const { rows } = await pool.query('SELECT role FROM users WHERE id = $1', [targetId]);
      if (rows.length && rows[0].role !== 'user') {
        return res.status(403).json({ success: false, error: 'Moderators can only mute regular users' });
      }
    }

    const mutedUntil = new Date(Date.now() + duration_minutes * 60 * 1000);
    const { rows } = await pool.query(
      `INSERT INTO user_mutes (user_id, muted_by, muted_until, reason)
       VALUES ($1, $2, $3, $4)
       RETURNING *`,
      [targetId, req.user.id, mutedUntil, reason?.trim() || null]
    );

    await writeModLog({
      actor_id: req.user.id,
      action: 'mute_user',
      target_type: 'user',
      target_id: targetId,
      reason: reason?.trim() || null,
      metadata: { duration_minutes, muted_until: mutedUntil.toISOString() },
    });

    return res.status(201).json({ success: true, data: rows[0] });
  } catch (err) {
    console.error('muteUser error:', err);
    return res.status(500).json({ success: false, error: 'Server error' });
  }
};

/**
 * DELETE /api/moderation/users/:id/mute
 * Expires all active mutes for a user immediately.
 */
const unmuteUser = async (req, res) => {
  const targetId = Number(req.params.id);

  try {
    const { rowCount } = await pool.query(
      `UPDATE user_mutes
       SET muted_until = NOW()
       WHERE user_id = $1 AND muted_until > NOW()`,
      [targetId]
    );
    if (rowCount > 0) {
      await writeModLog({
        actor_id: req.user.id,
        action: 'unmute_user',
        target_type: 'user',
        target_id: targetId,
      });
    }
    return res.json({ success: true });
  } catch (err) {
    console.error('unmuteUser error:', err);
    return res.status(500).json({ success: false, error: 'Server error' });
  }
};

// ── Content moderation ────────────────────────────────────────────────────────

/**
 * DELETE /api/moderation/messages/:id
 * Soft-deletes a message. Moderators can delete any message; admins can too.
 */
const moderateMessage = async (req, res) => {
  const messageId = Number(req.params.id);

  try {
    const { rows } = await pool.query(
      `UPDATE messages
       SET is_deleted = TRUE,
           deleted_at = NOW(),
           deleted_by = $1
       WHERE id = $2 AND is_deleted = FALSE
       RETURNING id`,
      [req.user.id, messageId]
    );

    if (!rows.length) {
      return res.status(404).json({ success: false, error: 'Message not found or already deleted' });
    }

    await writeModLog({
      actor_id: req.user.id,
      action: 'moderate_message',
      target_type: 'message',
      target_id: messageId,
    });

    const io = req.app.get('io');
    if (io) {
      const msgResult = await pool.query('SELECT chat_id FROM messages WHERE id = $1', [messageId]);
      if (msgResult.rows.length) {
        const chatId = msgResult.rows[0].chat_id;
        const { rows: lastRows } = await pool.query(
          `SELECT content, created_at FROM messages
           WHERE chat_id = $1 AND is_deleted = FALSE
           ORDER BY created_at DESC LIMIT 1`,
          [chatId]
        );
        const newLastMessage = lastRows.length ? lastRows[0] : null;
        io.to(`chat_${chatId}`).emit('message_deleted', { messageId, chatId, newLastMessage });
      }
    }

    return res.json({ success: true });
  } catch (err) {
    console.error('moderateMessage error:', err);
    return res.status(500).json({ success: false, error: 'Server error' });
  }
};

/**
 * DELETE /api/moderation/posts/:id
 * Soft-deletes a channel post.
 */
const moderatePost = async (req, res) => {
  const postId = Number(req.params.id);

  try {
    const { rows } = await pool.query(
      `UPDATE channel_posts
       SET is_deleted = TRUE,
           deleted_at = NOW(),
           deleted_by = $1
       WHERE id = $2 AND is_deleted = FALSE
       RETURNING id, channel_id`,
      [req.user.id, postId]
    );

    if (!rows.length) {
      return res.status(404).json({ success: false, error: 'Post not found or already deleted' });
    }

    await writeModLog({
      actor_id: req.user.id,
      action: 'moderate_post',
      target_type: 'post',
      target_id: postId,
      metadata: { channel_id: rows[0].channel_id },
    });

    const io = req.app.get('io');
    if (io) {
      io.to(`channel_${rows[0].channel_id}`).emit('post_deleted', { postId });
    }

    return res.json({ success: true });
  } catch (err) {
    console.error('moderatePost error:', err);
    return res.status(500).json({ success: false, error: 'Server error' });
  }
};

/**
 * POST /api/moderation/hash-as-bad
 * Body: { messageId? | postId?, category, reason?, source? }
 *
 * Reads the perceptual hash already computed by the safety pipeline
 * for the supplied target, persists it into known_bad_hashes, and —
 * because the moderator's intent here is unambiguously "this content
 * is prohibited" — also soft-deletes the source message/post if it
 * isn't already deleted. Subsequent uploads with a near-identical
 * hash (Hamming distance ≤ 8 bits) get auto-blocked at runFullSafety.
 *
 * If the hash is already on the list, the call is treated as a
 * success (idempotent) so a moderator clicking twice doesn't get a
 * cryptic "duplicate key" error.
 */
const KNOWN_BAD_CATEGORIES = ['csam', 'terrorism', 'extremism', 'drugs', 'violence', 'other'];

const hashAsBad = async (req, res) => {
  const { messageId, postId, category, reason, source } = req.body || {};

  if ((!messageId && !postId) || (messageId && postId)) {
    return res.status(400).json({ success: false, error: 'Provide either messageId or postId, not both' });
  }
  if (!category || !KNOWN_BAD_CATEGORIES.includes(category)) {
    return res.status(400).json({ success: false, error: `category must be one of: ${KNOWN_BAD_CATEGORIES.join(', ')}` });
  }

  const targetType = messageId ? 'message' : 'post';
  const targetId   = Number(messageId || postId);

  try {
    // 1. Resolve the target's pHash. If the row never had an image
    //    (text-only message) or the safety pipeline hasn't run yet,
    //    the column is NULL and there's nothing to bank.
    let phash = null;
    let alreadyDeleted = false;
    if (targetType === 'message') {
      const { rows } = await pool.query(
        'SELECT image_phash, is_deleted FROM messages WHERE id = $1',
        [targetId]
      );
      if (!rows.length) return res.status(404).json({ success: false, error: 'Message not found' });
      phash = rows[0].image_phash;
      alreadyDeleted = rows[0].is_deleted;
    } else {
      const { rows } = await pool.query(
        'SELECT image_phash, is_deleted FROM channel_posts WHERE id = $1',
        [targetId]
      );
      if (!rows.length) return res.status(404).json({ success: false, error: 'Post not found' });
      phash = rows[0].image_phash;
      alreadyDeleted = rows[0].is_deleted;
    }
    if (!phash) {
      return res.status(400).json({
        success: false,
        error: 'Target has no image_phash — either it has no image attachment, or the safety pipeline has not run yet.',
      });
    }

    // 2. Insert into known_bad_hashes. ON CONFLICT (phash) lets the
    //    same moderator click "ban this hash" twice in a row without
    //    seeing an error — the first insert wins, the second is a
    //    no-op. RETURNING populates `inserted` only when a new row
    //    was created so we can log accurately.
    const { rows: bankRows } = await pool.query(
      `INSERT INTO known_bad_hashes (phash, category, source, added_by, reason)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (phash) DO NOTHING
       RETURNING id`,
      [phash, category, source || 'manual', req.user.id, reason?.trim() || null]
    );
    const newlyBanned = bankRows.length > 0;

    // 3. Soft-delete the source if not already gone — this is the
    //    "ban + hide now" workflow that's almost always what the
    //    moderator wanted when they clicked.
    let hidden = false;
    if (!alreadyDeleted) {
      const tableName = targetType === 'message' ? 'messages' : 'channel_posts';
      const { rowCount } = await pool.query(
        `UPDATE ${tableName} SET is_deleted = TRUE, deleted_at = NOW() WHERE id = $1 AND is_deleted = FALSE`,
        [targetId]
      );
      hidden = rowCount > 0;

      // Broadcast the deletion so live clients drop the bubble.
      const io = req.app.get('io');
      if (io && hidden) {
        if (targetType === 'message') {
          const { rows: chatRows } = await pool.query('SELECT chat_id FROM messages WHERE id = $1', [targetId]);
          if (chatRows.length) io.to(`chat_${chatRows[0].chat_id}`).emit('message_deleted', { messageId: targetId, chatId: chatRows[0].chat_id });
        } else {
          const { rows: chRows } = await pool.query('SELECT channel_id FROM channel_posts WHERE id = $1', [targetId]);
          if (chRows.length) io.to(`channel_${chRows[0].channel_id}`).emit('post_deleted', { postId: targetId });
        }
      }
    }

    // 4. Audit row regardless of newlyBanned vs duplicate — even a
    //    duplicate click is moderator intent worth logging.
    await writeModLog({
      actor_id: req.user.id,
      action: 'hash_as_bad',
      target_type: targetType,
      target_id: targetId,
      reason: reason?.trim() || null,
      metadata: { phash, category, source: source || 'manual', newly_banned: newlyBanned, hidden },
    });

    return res.json({
      success: true,
      data: { phash, category, newly_banned: newlyBanned, hidden },
    });
  } catch (err) {
    console.error('hashAsBad error:', err);
    return res.status(500).json({ success: false, error: 'Server error' });
  }
};

module.exports = {
  createReport,
  getReports,
  reviewReport,
  muteUser,
  unmuteUser,
  moderateMessage,
  moderatePost,
  hashAsBad,
};
