const pool = require('../db');

/**
 * GET /api/search/messages?q=...&chatId=...
 *
 * Full-text search across all message content the requesting user can see.
 * Security: the JOIN on chat_members guarantees results are limited to chats
 * the user belongs to — there is no way to read messages from other chats.
 *
 * Ordering:
 *  1. Messages from the active chat (chatId param) float to the top.
 *  2. Then by ts_rank (relevance) descending.
 *  3. Then by created_at descending (most recent first within same rank).
 *
 * Returns at most 30 results.
 */
const searchMessages = async (req, res) => {
  const userId = req.user.id;
  const q      = (req.query.q || '').trim();
  const chatId = req.query.chatId ? parseInt(req.query.chatId, 10) : null;

  if (q.length < 2) {
    return res.json({ success: true, data: [] });
  }

  try {
    const { rows } = await pool.query(
      `SELECT
         m.id,
         m.chat_id,
         m.content,
         m.created_at,
         u.id          AS sender_id,
         u.full_name   AS sender_name,
         u.avatar_url  AS sender_avatar,
         c.name        AS chat_name,
         ts_rank(
           to_tsvector('simple', m.content),
           plainto_tsquery('simple', $2)
         ) AS rank
       FROM   messages m
       JOIN   users        u  ON u.id          = m.sender_id
       JOIN   chats        c  ON c.id          = m.chat_id
       JOIN   chat_members cm ON cm.chat_id    = m.chat_id
                              AND cm.user_id   = $1
       WHERE  m.is_deleted = FALSE
         AND  m.content IS NOT NULL
         AND  m.content <> ''
         AND  to_tsvector('simple', m.content) @@ plainto_tsquery('simple', $2)
       ORDER BY
         -- Active-chat results bubble to the top
         CASE WHEN $3::integer IS NOT NULL AND m.chat_id = $3 THEN 0 ELSE 1 END,
         rank DESC,
         m.created_at DESC
       LIMIT 30`,
      [userId, q, chatId]
    );

    return res.json({ success: true, data: rows });
  } catch (err) {
    console.error('searchMessages error:', err);
    return res.status(500).json({ success: false, error: 'Server error' });
  }
};

module.exports = { searchMessages };
