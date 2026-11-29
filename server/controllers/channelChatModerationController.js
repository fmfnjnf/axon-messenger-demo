const pool = require('../db');

async function isChannelOwner(channelId, userId) {
  const { rows } = await pool.query(
    'SELECT id FROM channels WHERE id = $1 AND created_by = $2',
    [channelId, userId]
  );
  return rows.length > 0;
}

async function getChannelChatRole(channelId, userId) {
  if (await isChannelOwner(channelId, userId)) return 'owner';
  const { rows } = await pool.query(
    `SELECT ccm.role FROM channel_chat_members ccm
     JOIN channel_chats cc ON cc.id = ccm.chat_id
     WHERE cc.channel_id = $1 AND ccm.user_id = $2 AND ccm.left_at IS NULL`,
    [channelId, userId]
  );
  if (!rows.length) return null;
  return rows[0].role;
}

// PATCH /api/channels/:channelId/chat/members/:userId/role  — owner only
const setModeratorRole = async (req, res) => {
  const { channelId, userId: targetId } = req.params;
  const { role } = req.body;
  if (!['member', 'moderator'].includes(role)) {
    return res.status(400).json({ success: false, error: 'Role must be "member" or "moderator"' });
  }
  try {
    if (!await isChannelOwner(channelId, req.user.id)) {
      return res.status(403).json({ success: false, error: 'Only the channel owner can manage roles' });
    }
    if (parseInt(targetId) === req.user.id) {
      return res.status(400).json({ success: false, error: 'Cannot change your own role' });
    }
    const { rows } = await pool.query(
      `UPDATE channel_chat_members ccm
       SET role = $1
       FROM channel_chats cc
       WHERE cc.id = ccm.chat_id AND cc.channel_id = $2 AND ccm.user_id = $3 AND ccm.left_at IS NULL
       RETURNING ccm.user_id`,
      [role, channelId, targetId]
    );
    if (!rows.length) return res.status(404).json({ success: false, error: 'Member not found' });

    const io = req.app.get('io');
    if (io) {
      io.to(`channel_chat_${channelId}`).emit('channel_chat_role_updated', {
        channelId: parseInt(channelId), userId: parseInt(targetId), role,
      });
    }
    return res.json({ success: true, data: { userId: parseInt(targetId), role } });
  } catch (err) {
    console.error('setModeratorRole error:', err);
    return res.status(500).json({ success: false, error: 'Server error' });
  }
};

// DELETE /api/channels/:channelId/chat/members/:userId  — kick from channel chat
const kickFromChannelChat = async (req, res) => {
  const { channelId, userId: targetId } = req.params;
  try {
    const myRole = await getChannelChatRole(channelId, req.user.id);
    if (!myRole || (myRole !== 'owner' && myRole !== 'moderator')) {
      return res.status(403).json({ success: false, error: 'Insufficient permissions' });
    }
    if (await isChannelOwner(channelId, parseInt(targetId))) {
      return res.status(403).json({ success: false, error: 'Cannot kick the channel owner' });
    }
    if (myRole === 'moderator') {
      const { rows: targetRows } = await pool.query(
        `SELECT ccm.role FROM channel_chat_members ccm
         JOIN channel_chats cc ON cc.id = ccm.chat_id
         WHERE cc.channel_id = $1 AND ccm.user_id = $2 AND ccm.left_at IS NULL`,
        [channelId, targetId]
      );
      if (targetRows.length && targetRows[0].role === 'moderator') {
        return res.status(403).json({ success: false, error: 'Moderators cannot kick other moderators' });
      }
    }

    await pool.query(
      `UPDATE channel_chat_members ccm SET left_at = NOW()
       FROM channel_chats cc
       WHERE cc.id = ccm.chat_id AND cc.channel_id = $1 AND ccm.user_id = $2 AND ccm.left_at IS NULL`,
      [channelId, targetId]
    );

    const io = req.app.get('io');
    if (io) {
      io.to(`channel_chat_${channelId}`).emit('channel_chat_member_kicked', {
        channelId: parseInt(channelId), userId: parseInt(targetId),
      });
      io.to(`user_${targetId}`).emit('channel_chat_member_kicked', {
        channelId: parseInt(channelId), userId: parseInt(targetId),
      });
    }
    return res.json({ success: true });
  } catch (err) {
    console.error('kickFromChannelChat error:', err);
    return res.status(500).json({ success: false, error: 'Server error' });
  }
};

// DELETE /api/channels/:channelId/subscribers/:userId  — remove from channel entirely
const removeFromChannel = async (req, res) => {
  const { channelId, userId: targetId } = req.params;
  try {
    const myRole = await getChannelChatRole(channelId, req.user.id);
    if (!myRole || (myRole !== 'owner' && myRole !== 'moderator')) {
      return res.status(403).json({ success: false, error: 'Insufficient permissions' });
    }
    if (await isChannelOwner(channelId, parseInt(targetId))) {
      return res.status(403).json({ success: false, error: 'Cannot remove the channel owner' });
    }

    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(
        'DELETE FROM channel_subscribers WHERE channel_id = $1 AND user_id = $2',
        [channelId, targetId]
      );
      await client.query(
        `UPDATE channel_chat_members ccm SET left_at = NOW()
         FROM channel_chats cc
         WHERE cc.id = ccm.chat_id AND cc.channel_id = $1 AND ccm.user_id = $2 AND ccm.left_at IS NULL`,
        [channelId, targetId]
      );
      await client.query('COMMIT');
    } catch (e) {
      await client.query('ROLLBACK');
      throw e;
    } finally {
      client.release();
    }

    const io = req.app.get('io');
    if (io) {
      io.to(`user_${targetId}`).emit('removed_from_channel', { channelId: parseInt(channelId) });
    }
    return res.json({ success: true });
  } catch (err) {
    console.error('removeFromChannel error:', err);
    return res.status(500).json({ success: false, error: 'Server error' });
  }
};

// PATCH /api/channels/:channelId/chat/members/:userId/mute
// Body: { minutes: 30 | 60 | 480 | 1440 | -1 (permanent) | 0 (unmute) }
const muteInChannelChat = async (req, res) => {
  const { channelId, userId: targetId } = req.params;
  const { minutes } = req.body;
  if (minutes === undefined) return res.status(400).json({ success: false, error: 'minutes is required' });
  try {
    const myRole = await getChannelChatRole(channelId, req.user.id);
    if (!myRole || (myRole !== 'owner' && myRole !== 'moderator')) {
      return res.status(403).json({ success: false, error: 'Insufficient permissions' });
    }
    if (await isChannelOwner(channelId, parseInt(targetId))) {
      return res.status(403).json({ success: false, error: 'Cannot mute the channel owner' });
    }

    let muteUntil = null;
    if (Number(minutes) === -1) {
      muteUntil = '2099-01-01T00:00:00Z';
    } else if (Number(minutes) > 0) {
      muteUntil = new Date(Date.now() + Number(minutes) * 60 * 1000).toISOString();
    }

    const { rows } = await pool.query(
      `UPDATE channel_chat_members ccm
       SET muted_until = $1
       FROM channel_chats cc
       WHERE cc.id = ccm.chat_id AND cc.channel_id = $2 AND ccm.user_id = $3 AND ccm.left_at IS NULL
       RETURNING ccm.user_id`,
      [muteUntil, channelId, targetId]
    );
    if (!rows.length) return res.status(404).json({ success: false, error: 'Member not found' });

    const io = req.app.get('io');
    if (io) {
      io.to(`user_${targetId}`).emit('channel_chat_muted', {
        channelId: parseInt(channelId), muted_until: muteUntil,
      });
    }
    return res.json({ success: true, data: { muted_until: muteUntil } });
  } catch (err) {
    console.error('muteInChannelChat error:', err);
    return res.status(500).json({ success: false, error: 'Server error' });
  }
};

// DELETE /api/channels/:channelId/chat/messages/:messageId
//
// Unified delete: the author of a message can remove their own row,
// AND channel owners / moderators can remove ANY row for moderation.
// Historically this endpoint was moderator-only, which meant regular
// users had no way to delete their own typos — the original bug the
// user reported. Kept the function name for backward compat with
// existing route wiring and frontend API client.
const moderatorDeleteMessage = async (req, res) => {
  const { channelId, messageId } = req.params;
  try {
    // Resolve chat + fetch the message's author + its source comment
    // in one query. source_comment_id is set when this chat row was a
    // mirror of a post comment (see commentController.addComment) —
    // deleting the chat row here must also remove the post comment
    // so the two views stay in sync.
    const { rows: msgRows } = await pool.query(
      `SELECT m.id, m.chat_id, m.user_id, m.source_comment_id, m.post_id
       FROM channel_chat_messages m
       JOIN channel_chats cc ON cc.id = m.chat_id
       WHERE m.id = $1 AND cc.channel_id = $2`,
      [messageId, channelId]
    );
    if (!msgRows.length) {
      return res.status(404).json({ success: false, error: 'Message not found' });
    }
    const msg = msgRows[0];
    const isAuthor = Number(msg.user_id) === Number(req.user.id);

    // Skip the role lookup when the caller is the author — saves a
    // round-trip for the common case (user deleting own message).
    if (!isAuthor) {
      const myRole = await getChannelChatRole(channelId, req.user.id);
      if (!myRole || (myRole !== 'owner' && myRole !== 'moderator')) {
        return res.status(403).json({ success: false, error: 'Insufficient permissions' });
      }
    }

    const { rows } = await pool.query(
      'DELETE FROM channel_chat_messages WHERE id = $1 AND chat_id = $2 RETURNING id',
      [messageId, msg.chat_id]
    );
    if (!rows.length) return res.status(404).json({ success: false, error: 'Message not found' });

    // If this row was mirrored from a post comment, remove the comment
    // too. CASCADE goes the OTHER direction (comment→mirror), so we
    // have to do this leg explicitly. Authorisation here is the same
    // as the chat-row delete: author drops their own comment; a mod
    // may drop anyone's.
    let deletedCommentId = null;
    if (msg.source_comment_id) {
      const { rows: cRows } = await pool.query(
        'DELETE FROM post_comments WHERE id = $1 RETURNING id',
        [msg.source_comment_id]
      );
      if (cRows.length) deletedCommentId = cRows[0].id;
    }

    const io = req.app.get('io');
    if (io) {
      io.to(`channel_chat_${channelId}`).emit('channel_chat_message_deleted', {
        channelId: parseInt(channelId), messageId: parseInt(messageId),
      });
      // Notify post viewers that the comment disappeared too, so the
      // ChannelView comments pane can strip the row without a refetch.
      if (deletedCommentId != null && msg.post_id) {
        io.to(`channel_${channelId}`).emit('comment_deleted', {
          commentId: deletedCommentId,
          postId: msg.post_id,
        });
      }
    }
    return res.json({ success: true });
  } catch (err) {
    console.error('deleteChatMessage error:', err);
    return res.status(500).json({ success: false, error: 'Server error' });
  }
};

// GET /api/channels/:channelId/chat/members  — extended with roles
const getChatMembersWithRoles = async (req, res) => {
  const { channelId } = req.params;
  try {
    const { rows: channelRows } = await pool.query(
      'SELECT created_by FROM channels WHERE id = $1',
      [channelId]
    );
    if (!channelRows.length) return res.status(404).json({ success: false, error: 'Channel not found' });
    const ownerId = channelRows[0].created_by;

    const { rows } = await pool.query(
      `SELECT u.id, u.full_name, u.avatar_url, ccm.joined_at, ccm.role, ccm.muted_until
       FROM channel_chat_members ccm
       JOIN channel_chats cc ON cc.id = ccm.chat_id
       JOIN users u ON u.id = ccm.user_id
       WHERE cc.channel_id = $1 AND ccm.left_at IS NULL
       ORDER BY ccm.joined_at ASC`,
      [channelId]
    );

    const members = rows.map(m => ({
      ...m,
      role: m.id === ownerId ? 'owner' : (m.role || 'member'),
    }));

    return res.json({ success: true, data: members, is_owner: req.user.id === ownerId });
  } catch (err) {
    console.error('getChatMembersWithRoles error:', err);
    return res.status(500).json({ success: false, error: 'Server error' });
  }
};

module.exports = {
  setModeratorRole, kickFromChannelChat, removeFromChannel,
  muteInChannelChat, moderatorDeleteMessage, getChatMembersWithRoles,
};
