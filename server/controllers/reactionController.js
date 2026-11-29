const pool = require('../db');

const ALLOWED_TYPES = ['like', 'love', 'laugh', 'wow', 'sad', 'fire'];

/**
 * Authorization gate for reaction endpoints. A reaction is allowed only
 * when the requesting user has standing access to the artefact being
 * reacted to:
 *
 *   • messageId — must belong to a non-deleted message in a chat where
 *     the user is an active member.
 *   • postId    — must belong to a non-deleted channel post where the
 *     user is either a subscriber or the channel owner.
 *
 * Returns true if access is granted, false otherwise. Without this gate
 * any authenticated user could react to any message/post by guessing or
 * sniffing its id (e.g. from a forwarded message preview, a server log,
 * an OG-tag), producing reactions in chats they were never part of and
 * leaking aggregate read receipts via the broadcast `reaction_updated`
 * event back to the legitimate room.
 */
async function userCanReact(userId, { messageId, postId }) {
  if (messageId) {
    const { rows } = await pool.query(
      `SELECT 1
         FROM messages m
         JOIN chat_members cm ON cm.chat_id = m.chat_id
                              AND cm.user_id = $2
                              AND cm.is_active = TRUE
        WHERE m.id = $1 AND m.is_deleted = FALSE
        LIMIT 1`,
      [messageId, userId]
    );
    return rows.length > 0;
  }
  if (postId) {
    const { rows } = await pool.query(
      `SELECT 1 FROM channel_posts cp
         JOIN channel_subscribers cs ON cs.channel_id = cp.channel_id AND cs.user_id = $2
        WHERE cp.id = $1 AND cp.is_deleted = FALSE
       UNION
       SELECT 1 FROM channel_posts cp
         JOIN channels ch ON ch.id = cp.channel_id AND ch.created_by = $2
        WHERE cp.id = $1 AND cp.is_deleted = FALSE
       LIMIT 1`,
      [postId, userId]
    );
    return rows.length > 0;
  }
  return false;
}

// Shared helper: aggregate reactions for a single target, with the current
// user's "mine" flag. Returns [{ type, count, mine }, ...] ordered by count.
async function fetchReactions(targetColumn, targetId, userId) {
  const result = await pool.query(
    `SELECT reaction_type AS type,
            COUNT(*)::int  AS count,
            BOOL_OR(user_id = $2) AS mine
     FROM reactions
     WHERE ${targetColumn} = $1
     GROUP BY reaction_type
     ORDER BY count DESC`,
    [targetId, userId]
  );
  return result.rows;
}

// POST /api/reactions
// Body: { messageId?, postId?, type }
// Toggle logic:
//   same type already set  → remove (toggle off)
//   different type set      → update
//   nothing set             → add
const addOrToggleReaction = async (req, res) => {
  const { messageId, postId, type } = req.body;
  const userId = req.user.id;

  if (!ALLOWED_TYPES.includes(type)) {
    return res.status(400).json({ success: false, error: 'Invalid reaction type' });
  }
  if ((!messageId && !postId) || (messageId && postId)) {
    return res.status(400).json({ success: false, error: 'Provide either messageId or postId, not both' });
  }

  const targetColumn = messageId ? 'message_id' : 'post_id';
  const targetId     = messageId || postId;

  try {
    if (!(await userCanReact(userId, { messageId, postId }))) {
      return res.status(403).json({ success: false, error: 'Access denied' });
    }

    const existing = await pool.query(
      `SELECT id, reaction_type FROM reactions
       WHERE user_id = $1 AND ${targetColumn} = $2`,
      [userId, targetId]
    );

    if (existing.rows.length > 0) {
      const current = existing.rows[0];
      if (current.reaction_type === type) {
        // Same reaction clicked again → remove
        await pool.query('DELETE FROM reactions WHERE id = $1', [current.id]);
      } else {
        // Different reaction → replace
        await pool.query('UPDATE reactions SET reaction_type = $1 WHERE id = $2', [type, current.id]);
      }
    } else {
      // No prior reaction → insert
      await pool.query(
        `INSERT INTO reactions (user_id, ${targetColumn}, reaction_type) VALUES ($1, $2, $3)`,
        [userId, targetId, type]
      );
    }

    const reactions = await fetchReactions(targetColumn, targetId, userId);

    // Real-time: emit updated counts to everyone in the room.
    // We broadcast counts only (no mine flag) — each client preserves its own
    // mine state by merging the broadcast with its local knowledge.
    const io = req.app.get('io');
    if (io) {
      const payload = reactions.map(r => ({ type: r.type, count: r.count }));

      if (messageId) {
        const row = await pool.query('SELECT chat_id FROM messages WHERE id = $1', [messageId]);
        if (row.rows.length > 0) {
          io.to(`chat_${row.rows[0].chat_id}`).emit('reaction_updated', {
            messageId: parseInt(messageId),
            reactions: payload,
          });
        }
      } else {
        const row = await pool.query('SELECT channel_id FROM channel_posts WHERE id = $1', [postId]);
        if (row.rows.length > 0) {
          io.to(`channel_${row.rows[0].channel_id}`).emit('reaction_updated', {
            postId: parseInt(postId),
            reactions: payload,
          });
        }
      }
    }

    return res.json({ success: true, data: reactions });
  } catch (err) {
    console.error('addOrToggleReaction error:', err);
    return res.status(500).json({ success: false, error: 'Server error' });
  }
};

// GET /api/reactions?messageId=X  or  ?postId=X
const getReactions = async (req, res) => {
  const { messageId, postId } = req.query;
  if (!messageId && !postId) {
    return res.status(400).json({ success: false, error: 'Provide messageId or postId' });
  }

  const targetColumn = messageId ? 'message_id' : 'post_id';
  const targetId     = messageId || postId;

  try {
    if (!(await userCanReact(req.user.id, { messageId, postId }))) {
      return res.status(403).json({ success: false, error: 'Access denied' });
    }
    const reactions = await fetchReactions(targetColumn, targetId, req.user.id);
    return res.json({ success: true, data: reactions });
  } catch (err) {
    console.error('getReactions error:', err);
    return res.status(500).json({ success: false, error: 'Server error' });
  }
};

module.exports = { addOrToggleReaction, getReactions, fetchReactions };
