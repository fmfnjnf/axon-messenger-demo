const pool = require('../db');

// Minimum future lead time so a scheduled message is distinguishable
// from a normal send. Anything closer just becomes "send now" in
// practice and also creates flaky tests against the 30s scheduler tick.
const MIN_LEAD_SECONDS = 30;

// Upper bound to avoid abuse (messages scheduled 2 years out, etc.)
// and to bound the scheduler's forward-scan cost.
const MAX_LEAD_DAYS = 365;

// Max concurrent pending scheduled messages per user (across all chats).
// Plays the same role as the 5-groups-per-24h cap in chats: a dumb
// throttle that blocks the accidental-script abuse case.
const MAX_PENDING_PER_USER = 100;

const MAX_CONTENT_LENGTH = 2000;

// ── POST /api/messages/scheduled ───────────────────────────────────────
// Queues a message for later delivery. Accepts the same text/image/
// reply fields as sendMessage, plus scheduled_for (ISO timestamp).
// file_url is populated by the upload middleware when present.
const createScheduledMessage = async (req, res) => {
  const userId = req.user.id;
  const { chat_id, content, scheduled_for } = req.body || {};
  let { reply_to_message_id } = req.body || {};
  const file_url = req.file ? `/uploads/${req.file.filename}` : null;

  const chatId = parseInt(chat_id, 10);
  if (!Number.isFinite(chatId)) {
    return res.status(400).json({ success: false, error: 'chat_id is required' });
  }

  const cleanContent = typeof content === 'string' ? content.trim() : '';
  if (!cleanContent && !file_url) {
    return res.status(400).json({ success: false, error: 'Content or attachment is required' });
  }
  if (cleanContent.length > MAX_CONTENT_LENGTH) {
    return res.status(400).json({ success: false, error: `Message exceeds ${MAX_CONTENT_LENGTH} characters` });
  }

  // Parse + validate scheduled_for. Require it to land at least
  // MIN_LEAD_SECONDS into the future and at most MAX_LEAD_DAYS out.
  if (!scheduled_for) {
    return res.status(400).json({ success: false, error: 'scheduled_for is required' });
  }
  const when = new Date(scheduled_for);
  if (Number.isNaN(when.getTime())) {
    return res.status(400).json({ success: false, error: 'scheduled_for must be a valid ISO timestamp' });
  }
  const now = new Date();
  const leadMs = when.getTime() - now.getTime();
  if (leadMs < MIN_LEAD_SECONDS * 1000) {
    return res.status(400).json({ success: false, error: `Scheduled time must be at least ${MIN_LEAD_SECONDS}s in the future` });
  }
  if (leadMs > MAX_LEAD_DAYS * 24 * 60 * 60 * 1000) {
    return res.status(400).json({ success: false, error: `Scheduled time too far in the future` });
  }

  try {
    // Membership check — a scheduled message from a non-member would
    // either fail on promotion or leak a message into a chat they no
    // longer belong to. Reject at queue time.
    const { rows: memberRows } = await pool.query(
      'SELECT is_chat_muted FROM chat_members WHERE chat_id = $1 AND user_id = $2 AND is_active = TRUE',
      [chatId, userId]
    );
    if (!memberRows.length) {
      return res.status(403).json({ success: false, error: 'Not a member of this chat' });
    }
    if (memberRows[0].is_chat_muted) {
      return res.status(403).json({ success: false, error: 'You are muted in this chat', code: 'CHAT_MUTED' });
    }

    // Per-user cap.
    const { rows: countRows } = await pool.query(
      'SELECT COUNT(*)::int AS n FROM scheduled_messages WHERE sender_id = $1',
      [userId]
    );
    if (countRows[0].n >= MAX_PENDING_PER_USER) {
      return res.status(429).json({ success: false, error: 'Too many pending scheduled messages' });
    }

    // Validate reply_to belongs to same chat; fall through to null otherwise.
    const replyId = parseInt(reply_to_message_id, 10);
    if (Number.isFinite(replyId)) {
      const { rows: replyRows } = await pool.query(
        'SELECT id FROM messages WHERE id = $1 AND chat_id = $2 AND is_deleted = FALSE',
        [replyId, chatId]
      );
      reply_to_message_id = replyRows.length ? replyId : null;
    } else {
      reply_to_message_id = null;
    }

    const { rows } = await pool.query(
      `INSERT INTO scheduled_messages
         (chat_id, sender_id, content, file_url, reply_to_message_id, scheduled_for)
       VALUES ($1, $2, $3, $4, $5, $6)
       RETURNING id, chat_id, sender_id, content, file_url, reply_to_message_id,
                 scheduled_for, created_at`,
      [chatId, userId, cleanContent || null, file_url, reply_to_message_id, when.toISOString()]
    );

    return res.status(201).json({ success: true, data: rows[0] });
  } catch (err) {
    console.error('createScheduledMessage error:', err);
    return res.status(500).json({ success: false, error: 'Server error' });
  }
};

// ── GET /api/messages/scheduled?chat_id=X ──────────────────────────────
// Lists the caller's pending scheduled messages, optionally scoped to a
// chat. Kept ordered by due time so the UI can render them like a
// Telegram "Scheduled" pane.
const listScheduledMessages = async (req, res) => {
  const userId = req.user.id;
  const chatId = req.query.chat_id ? parseInt(req.query.chat_id, 10) : null;
  if (req.query.chat_id && !Number.isFinite(chatId)) {
    return res.status(400).json({ success: false, error: 'Bad chat_id' });
  }

  try {
    const params = [userId];
    let where = 'WHERE sm.sender_id = $1';
    if (chatId) {
      params.push(chatId);
      where += ` AND sm.chat_id = $${params.length}`;
    }
    const { rows } = await pool.query(
      `SELECT sm.id, sm.chat_id, sm.sender_id, sm.content, sm.file_url,
              sm.reply_to_message_id, sm.scheduled_for, sm.created_at,
              rm.content    AS reply_content,
              ru.full_name  AS reply_sender_name
       FROM scheduled_messages sm
       LEFT JOIN messages rm ON rm.id = sm.reply_to_message_id
       LEFT JOIN users    ru ON ru.id = rm.sender_id
       ${where}
       ORDER BY sm.scheduled_for ASC`,
      params
    );
    return res.json({ success: true, data: rows });
  } catch (err) {
    console.error('listScheduledMessages error:', err);
    return res.status(500).json({ success: false, error: 'Server error' });
  }
};

// ── DELETE /api/messages/scheduled/:id ────────────────────────────────
// Cancels a pending scheduled message. Ownership is enforced — a user
// can never delete someone else's queued message.
const deleteScheduledMessage = async (req, res) => {
  const userId = req.user.id;
  const id = parseInt(req.params.id, 10);
  if (!Number.isFinite(id)) {
    return res.status(400).json({ success: false, error: 'Bad id' });
  }
  try {
    const { rowCount } = await pool.query(
      'DELETE FROM scheduled_messages WHERE id = $1 AND sender_id = $2',
      [id, userId]
    );
    if (rowCount === 0) {
      return res.status(404).json({ success: false, error: 'Scheduled message not found' });
    }

    // Notify any other tabs / devices the user is logged in on so their
    // UI list + clock-icon badge update in real time.
    const io = req.app.get('io');
    if (io) {
      io.to(`user_${userId}`).emit('scheduled_message_cancelled', { id });
    }
    return res.json({ success: true });
  } catch (err) {
    console.error('deleteScheduledMessage error:', err);
    return res.status(500).json({ success: false, error: 'Server error' });
  }
};

module.exports = {
  createScheduledMessage,
  listScheduledMessages,
  deleteScheduledMessage,
};
