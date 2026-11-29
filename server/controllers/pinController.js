const pool = require('../db');

// ── Helpers ────────────────────────────────────────────────────────────────

async function canPinInChat(chatId, userId) {
  const { rows } = await pool.query(
    `SELECT cm.role, c.created_by, c.is_dm FROM chat_members cm
     JOIN chats c ON c.id = cm.chat_id
     WHERE cm.chat_id = $1 AND cm.user_id = $2 AND cm.is_active = TRUE`,
    [chatId, userId]
  );
  if (!rows.length) return false;
  const { role, created_by, is_dm } = rows[0];
  if (is_dm) return true; // both DM participants can pin
  const effectiveRole = created_by === userId ? 'owner' : role;
  return effectiveRole === 'owner' || effectiveRole === 'admin';
}

async function canPinInChannelChat(channelId, userId) {
  const { rows: ownerRows } = await pool.query(
    'SELECT id FROM channels WHERE id = $1 AND created_by = $2',
    [channelId, userId]
  );
  if (ownerRows.length) return true;
  const { rows: modRows } = await pool.query(
    `SELECT ccm.role FROM channel_chat_members ccm
     JOIN channel_chats cc ON cc.id = ccm.chat_id
     WHERE cc.channel_id = $1 AND ccm.user_id = $2 AND ccm.left_at IS NULL`,
    [channelId, userId]
  );
  return modRows.length > 0 && modRows[0].role === 'moderator';
}

// ── Chat / Group messages ──────────────────────────────────────────────────

const pinMessage = async (req, res) => {
  const { chatId, messageId } = req.params;
  try {
    if (!await canPinInChat(parseInt(chatId), req.user.id)) {
      return res.status(403).json({ success: false, error: 'Insufficient permissions' });
    }
    const { rows: msgRows } = await pool.query(
      'SELECT id FROM messages WHERE id = $1 AND chat_id = $2 AND is_deleted = FALSE',
      [messageId, chatId]
    );
    if (!msgRows.length) return res.status(404).json({ success: false, error: 'Message not found' });

    await pool.query(
      `INSERT INTO pinned_messages (chat_id, message_id, pinned_by)
       VALUES ($1, $2, $3) ON CONFLICT DO NOTHING`,
      [chatId, messageId, req.user.id]
    );
    const io = req.app.get('io');
    if (io) io.to(`chat_${chatId}`).emit('message_pinned', { chatId: parseInt(chatId), messageId: parseInt(messageId) });
    return res.json({ success: true });
  } catch (err) {
    console.error('pinMessage error:', err);
    return res.status(500).json({ success: false, error: 'Server error' });
  }
};

const unpinMessage = async (req, res) => {
  const { chatId, messageId } = req.params;
  try {
    if (!await canPinInChat(parseInt(chatId), req.user.id)) {
      return res.status(403).json({ success: false, error: 'Insufficient permissions' });
    }
    await pool.query(
      'DELETE FROM pinned_messages WHERE chat_id = $1 AND message_id = $2',
      [chatId, messageId]
    );
    const io = req.app.get('io');
    if (io) io.to(`chat_${chatId}`).emit('message_unpinned', { chatId: parseInt(chatId), messageId: parseInt(messageId) });
    return res.json({ success: true });
  } catch (err) {
    console.error('unpinMessage error:', err);
    return res.status(500).json({ success: false, error: 'Server error' });
  }
};

const getPinnedMessages = async (req, res) => {
  const { chatId } = req.params;
  try {
    const { rows: memberRows } = await pool.query(
      'SELECT id FROM chat_members WHERE chat_id = $1 AND user_id = $2 AND is_active = TRUE',
      [chatId, req.user.id]
    );
    if (!memberRows.length) return res.status(403).json({ success: false, error: 'Not a member' });

    const { rows } = await pool.query(
      `SELECT pm.message_id, pm.pinned_at,
              m.content, m.file_url, m.voice_url, m.video_note_url, m.created_at AS message_created_at,
              u.full_name AS sender_name, u.avatar_url AS sender_avatar,
              pb.full_name AS pinned_by_name
       FROM pinned_messages pm
       JOIN messages m ON m.id = pm.message_id
       JOIN users u ON u.id = m.sender_id
       LEFT JOIN users pb ON pb.id = pm.pinned_by
       WHERE pm.chat_id = $1 AND m.is_deleted = FALSE
       ORDER BY pm.pinned_at DESC`,
      [chatId]
    );
    return res.json({ success: true, data: rows });
  } catch (err) {
    console.error('getPinnedMessages error:', err);
    return res.status(500).json({ success: false, error: 'Server error' });
  }
};

// ── Channel posts ──────────────────────────────────────────────────────────

const pinPost = async (req, res) => {
  const { channelId, postId } = req.params;
  try {
    const { rows } = await pool.query(
      'SELECT id FROM channels WHERE id = $1 AND created_by = $2',
      [channelId, req.user.id]
    );
    if (!rows.length) return res.status(403).json({ success: false, error: 'Only the channel owner can pin posts' });

    const { rows: postRows } = await pool.query(
      'SELECT id FROM channel_posts WHERE id = $1 AND channel_id = $2 AND is_deleted = FALSE',
      [postId, channelId]
    );
    if (!postRows.length) return res.status(404).json({ success: false, error: 'Post not found' });

    await pool.query(
      `INSERT INTO pinned_channel_posts (channel_id, post_id, pinned_by)
       VALUES ($1, $2, $3) ON CONFLICT DO NOTHING`,
      [channelId, postId, req.user.id]
    );
    const io = req.app.get('io');
    if (io) io.to(`channel_${channelId}`).emit('post_pinned', { channelId: parseInt(channelId), postId: parseInt(postId) });
    return res.json({ success: true });
  } catch (err) {
    console.error('pinPost error:', err);
    return res.status(500).json({ success: false, error: 'Server error' });
  }
};

const unpinPost = async (req, res) => {
  const { channelId, postId } = req.params;
  try {
    const { rows } = await pool.query(
      'SELECT id FROM channels WHERE id = $1 AND created_by = $2',
      [channelId, req.user.id]
    );
    if (!rows.length) return res.status(403).json({ success: false, error: 'Only the channel owner can unpin posts' });

    await pool.query(
      'DELETE FROM pinned_channel_posts WHERE channel_id = $1 AND post_id = $2',
      [channelId, postId]
    );
    const io = req.app.get('io');
    if (io) io.to(`channel_${channelId}`).emit('post_unpinned', { channelId: parseInt(channelId), postId: parseInt(postId) });
    return res.json({ success: true });
  } catch (err) {
    console.error('unpinPost error:', err);
    return res.status(500).json({ success: false, error: 'Server error' });
  }
};

const getPinnedPosts = async (req, res) => {
  const { channelId } = req.params;
  try {
    const { rows } = await pool.query(
      `SELECT pp.post_id, pp.pinned_at,
              p.content, p.image_url, p.created_at AS post_created_at,
              u.full_name AS author_name,
              pb.full_name AS pinned_by_name
       FROM pinned_channel_posts pp
       JOIN channel_posts p ON p.id = pp.post_id
       JOIN users u ON u.id = p.author_id
       LEFT JOIN users pb ON pb.id = pp.pinned_by
       WHERE pp.channel_id = $1 AND p.is_deleted = FALSE
       ORDER BY pp.pinned_at DESC`,
      [channelId]
    );
    return res.json({ success: true, data: rows });
  } catch (err) {
    console.error('getPinnedPosts error:', err);
    return res.status(500).json({ success: false, error: 'Server error' });
  }
};

// ── Channel chat messages ──────────────────────────────────────────────────

const pinChannelChatMessage = async (req, res) => {
  const { channelId, messageId } = req.params;
  try {
    if (!await canPinInChannelChat(parseInt(channelId), req.user.id)) {
      return res.status(403).json({ success: false, error: 'Insufficient permissions' });
    }
    const { rows: chatRows } = await pool.query(
      'SELECT id FROM channel_chats WHERE channel_id = $1',
      [channelId]
    );
    if (!chatRows.length) return res.status(404).json({ success: false, error: 'Chat not found' });
    const chatId = chatRows[0].id;

    const { rows: msgRows } = await pool.query(
      "SELECT id FROM channel_chat_messages WHERE id = $1 AND chat_id = $2 AND type = 'text'",
      [messageId, chatId]
    );
    if (!msgRows.length) return res.status(404).json({ success: false, error: 'Message not found' });

    await pool.query(
      `INSERT INTO pinned_channel_chat_messages (chat_id, message_id, pinned_by)
       VALUES ($1, $2, $3) ON CONFLICT DO NOTHING`,
      [chatId, messageId, req.user.id]
    );
    const io = req.app.get('io');
    if (io) io.to(`channel_chat_${channelId}`).emit('channel_chat_message_pinned', { channelId: parseInt(channelId), messageId: parseInt(messageId) });
    return res.json({ success: true });
  } catch (err) {
    console.error('pinChannelChatMessage error:', err);
    return res.status(500).json({ success: false, error: 'Server error' });
  }
};

const unpinChannelChatMessage = async (req, res) => {
  const { channelId, messageId } = req.params;
  try {
    if (!await canPinInChannelChat(parseInt(channelId), req.user.id)) {
      return res.status(403).json({ success: false, error: 'Insufficient permissions' });
    }
    const { rows: chatRows } = await pool.query(
      'SELECT id FROM channel_chats WHERE channel_id = $1',
      [channelId]
    );
    if (!chatRows.length) return res.status(404).json({ success: false, error: 'Chat not found' });
    const chatId = chatRows[0].id;

    await pool.query(
      'DELETE FROM pinned_channel_chat_messages WHERE chat_id = $1 AND message_id = $2',
      [chatId, messageId]
    );
    const io = req.app.get('io');
    if (io) io.to(`channel_chat_${channelId}`).emit('channel_chat_message_unpinned', { channelId: parseInt(channelId), messageId: parseInt(messageId) });
    return res.json({ success: true });
  } catch (err) {
    console.error('unpinChannelChatMessage error:', err);
    return res.status(500).json({ success: false, error: 'Server error' });
  }
};

const getPinnedChannelChatMessages = async (req, res) => {
  const { channelId } = req.params;
  try {
    const { rows: chatRows } = await pool.query(
      'SELECT id FROM channel_chats WHERE channel_id = $1',
      [channelId]
    );
    if (!chatRows.length) return res.json({ success: true, data: [] });
    const chatId = chatRows[0].id;

    const { rows } = await pool.query(
      `SELECT pcm.message_id, pcm.pinned_at,
              m.content, m.created_at AS message_created_at,
              u.full_name AS sender_name, u.avatar_url AS sender_avatar,
              pb.full_name AS pinned_by_name
       FROM pinned_channel_chat_messages pcm
       JOIN channel_chat_messages m ON m.id = pcm.message_id
       LEFT JOIN users u ON u.id = m.user_id
       LEFT JOIN users pb ON pb.id = pcm.pinned_by
       WHERE pcm.chat_id = $1
       ORDER BY pcm.pinned_at DESC`,
      [chatId]
    );
    return res.json({ success: true, data: rows });
  } catch (err) {
    console.error('getPinnedChannelChatMessages error:', err);
    return res.status(500).json({ success: false, error: 'Server error' });
  }
};

const unpinAllPosts = async (req, res) => {
  const { channelId } = req.params;
  try {
    const { rows } = await pool.query(
      'SELECT id FROM channels WHERE id = $1 AND created_by = $2',
      [channelId, req.user.id]
    );
    if (!rows.length) return res.status(403).json({ success: false, error: 'Only the channel owner can unpin posts' });

    await pool.query('DELETE FROM pinned_channel_posts WHERE channel_id = $1', [channelId]);
    const io = req.app.get('io');
    if (io) io.to(`channel_${channelId}`).emit('posts_all_unpinned', { channelId: parseInt(channelId) });
    return res.json({ success: true });
  } catch (err) {
    console.error('unpinAllPosts error:', err);
    return res.status(500).json({ success: false, error: 'Server error' });
  }
};

const unpinAllMessages = async (req, res) => {
  const { chatId } = req.params;
  try {
    if (!await canPinInChat(parseInt(chatId), req.user.id)) {
      return res.status(403).json({ success: false, error: 'Insufficient permissions' });
    }
    await pool.query('DELETE FROM pinned_messages WHERE chat_id = $1', [chatId]);
    const io = req.app.get('io');
    if (io) io.to(`chat_${chatId}`).emit('messages_all_unpinned', { chatId: parseInt(chatId) });
    return res.json({ success: true });
  } catch (err) {
    console.error('unpinAllMessages error:', err);
    return res.status(500).json({ success: false, error: 'Server error' });
  }
};

const unpinAllChannelChatMessages = async (req, res) => {
  const { channelId } = req.params;
  try {
    if (!await canPinInChannelChat(parseInt(channelId), req.user.id)) {
      return res.status(403).json({ success: false, error: 'Insufficient permissions' });
    }
    const { rows: chatRows } = await pool.query('SELECT id FROM channel_chats WHERE channel_id = $1', [channelId]);
    if (!chatRows.length) return res.status(404).json({ success: false, error: 'Chat not found' });
    const chatId = chatRows[0].id;
    await pool.query('DELETE FROM pinned_channel_chat_messages WHERE chat_id = $1', [chatId]);
    const io = req.app.get('io');
    if (io) io.to(`channel_chat_${channelId}`).emit('channel_chat_messages_all_unpinned', { channelId: parseInt(channelId) });
    return res.json({ success: true });
  } catch (err) {
    console.error('unpinAllChannelChatMessages error:', err);
    return res.status(500).json({ success: false, error: 'Server error' });
  }
};

module.exports = {
  pinMessage, unpinMessage, getPinnedMessages, unpinAllMessages,
  pinPost, unpinPost, getPinnedPosts, unpinAllPosts,
  pinChannelChatMessage, unpinChannelChatMessage, getPinnedChannelChatMessages, unpinAllChannelChatMessages,
};
