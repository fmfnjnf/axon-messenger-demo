const pool = require('../db');

/**
 * Prevents banned users from sending messages.
 * Placed before muteMiddleware and blockMiddleware in the chain.
 * Keeping this separate from authMiddleware avoids a DB hit on every
 * read request — bans only need to be checked at action time.
 */
const checkBanned = async (req, res, next) => {
  try {
    const { rows } = await pool.query(
      'SELECT is_banned FROM users WHERE id = $1',
      [req.user.id]
    );
    if (rows.length > 0 && rows[0].is_banned) {
      return res.status(403).json({ success: false, error: 'Your account has been banned' });
    }
    next();
  } catch (err) {
    console.error('checkBanned error:', err);
    return res.status(500).json({ success: false, error: 'Server error' });
  }
};

/**
 * Blocks message sending only when the SENDER has blocked a DM recipient.
 *
 * "They blocked me" is NOT rejected here — instead sendMessage applies the
 * ghost-delivery effect: the message is saved and the sender gets 201, but no
 * socket event is emitted to the recipient's room, so they never see it.
 *
 * For group chats outbound blocks are not enforced at send-time at all —
 * blocked senders' messages are filtered at read-time in getMessages.
 */
const checkBlocked = async (req, res, next) => {
  const chatId = req.body?.chat_id;
  if (!chatId) return next();

  try {
    // Only apply to DM chats
    const chatResult = await pool.query(
      'SELECT is_dm FROM chats WHERE id = $1',
      [chatId]
    );

    if (!chatResult.rows.length || !chatResult.rows[0].is_dm) {
      return next();
    }

    // Reject only when the sender themselves has blocked a member of this DM.
    // (The reverse — recipient blocked sender — is handled via ghost delivery.)
    const blockResult = await pool.query(
      `SELECT 1 FROM user_blocks ub
       JOIN chat_members cm ON cm.user_id = ub.blocked_id
         AND cm.chat_id = $1
         AND cm.is_active = TRUE
       WHERE ub.blocker_id = $2
       LIMIT 1`,
      [chatId, req.user.id]
    );

    if (blockResult.rows.length > 0) {
      return res.status(403).json({
        success: false,
        error: 'You have blocked this user',
        code: 'USER_BLOCKED',
      });
    }

    next();
  } catch (err) {
    console.error('checkBlocked error:', err);
    return res.status(500).json({ success: false, error: 'Server error' });
  }
};

module.exports = { checkBanned, checkBlocked };
