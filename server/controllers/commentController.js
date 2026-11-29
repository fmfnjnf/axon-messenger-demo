const pool = require('../db');

const getComments = async (req, res) => {
  const { postId } = req.params;
  try {
    const { rows } = await pool.query(
      `SELECT c.id, c.post_id, c.user_id, c.content, c.created_at,
              u.full_name, u.avatar_url
       FROM post_comments c
       JOIN users u ON u.id = c.user_id
       WHERE c.post_id = $1
       ORDER BY c.created_at ASC`,
      [postId]
    );
    return res.json({ success: true, data: rows });
  } catch (err) {
    console.error('getComments error:', err);
    return res.status(500).json({ success: false, error: 'Server error' });
  }
};

const addComment = async (req, res) => {
  const { postId } = req.params;
  const { content } = req.body;
  if (!content?.trim())
    return res.status(400).json({ success: false, error: 'Content is required' });
  if (content.length > 1000)
    return res.status(400).json({ success: false, error: 'Comment too long (max 1000 chars)' });

  try {
    const postCheck = await pool.query(
      'SELECT id, channel_id, video_note_url, content AS post_content, image_url AS post_image_url, created_at AS post_created_at FROM channel_posts WHERE id = $1 AND is_deleted = FALSE',
      [postId]
    );
    if (!postCheck.rows.length)
      return res.status(404).json({ success: false, error: 'Post not found' });

    const { rows } = await pool.query(
      `INSERT INTO post_comments (post_id, user_id, content)
       VALUES ($1, $2, $3)
       RETURNING id, post_id, user_id, content, created_at`,
      [postId, req.user.id, content.trim()]
    );
    const comment = rows[0];

    const { rows: userRows } = await pool.query(
      'SELECT full_name, avatar_url FROM users WHERE id = $1',
      [req.user.id]
    );
    const fullComment = { ...comment, ...userRows[0] };

    const io = req.app.get('io');
    const channelId = postCheck.rows[0].channel_id;

    if (io) {
      io.to(`channel_${channelId}`).emit('new_comment', { comment: fullComment });
    }

    // Mirror every comment into the channel chat as a reply-to-post message.
    // source_comment_id wires the mirror back to the original row so that
    // cascading deletes (via FK) and targeted deletes (via controller) can
    // keep both sides in sync. Without it, deleting on either side leaves
    // an orphan on the other — which is the bug this link repairs.
    try {
      const chatRes = await pool.query(
        'SELECT id FROM channel_chats WHERE channel_id = $1',
        [channelId]
      );
      if (chatRes.rows.length) {
        const chatId = chatRes.rows[0].id;
        const { rows: msgRows } = await pool.query(
          `INSERT INTO channel_chat_messages
             (chat_id, user_id, content, type, post_id, source_comment_id)
           VALUES ($1, $2, $3, 'text', $4, $5)
           RETURNING id, chat_id, user_id, content, type, post_id, source_comment_id, created_at`,
          [chatId, req.user.id, content.trim(), postId, comment.id]
        );
        const chatMsg = {
          ...msgRows[0],
          ...userRows[0],
          post_content: postCheck.rows[0].post_content,
          post_image_url: postCheck.rows[0].post_image_url,
          post_video_url: postCheck.rows[0].video_note_url,
          post_created_at: postCheck.rows[0].post_created_at,
        };
        if (io) {
          io.to(`channel_chat_${channelId}`).emit('channel_chat_message', { message: chatMsg });
        }
      }
    } catch (mirrorErr) {
      console.error('Mirror to channel chat error:', mirrorErr.message);
    }

    return res.status(201).json({ success: true, data: fullComment });
  } catch (err) {
    console.error('addComment error:', err);
    return res.status(500).json({ success: false, error: 'Server error' });
  }
};

const deleteComment = async (req, res) => {
  const { commentId } = req.params;
  try {
    // Capture the mirrored channel-chat rows BEFORE the CASCADE fires —
    // once post_comments is deleted, the FK removes them too and we
    // can't enumerate their ids for the socket emit below.
    const { rows: mirrorRows } = await pool.query(
      `SELECT ccm.id AS message_id, cc.channel_id
       FROM channel_chat_messages ccm
       JOIN channel_chats cc ON cc.id = ccm.chat_id
       WHERE ccm.source_comment_id = $1`,
      [commentId]
    );

    const { rows } = await pool.query(
      `DELETE FROM post_comments
       WHERE id = $1 AND user_id = $2
       RETURNING id, post_id`,
      [commentId, req.user.id]
    );
    if (!rows.length)
      return res.status(403).json({ success: false, error: 'Not found or not your comment' });

    const io = req.app.get('io');
    if (io) {
      const { rows: postRows } = await pool.query(
        'SELECT channel_id FROM channel_posts WHERE id = $1',
        [rows[0].post_id]
      );
      if (postRows.length) {
        io.to(`channel_${postRows[0].channel_id}`).emit('comment_deleted', {
          commentId: parseInt(commentId),
          postId: rows[0].post_id,
        });
      }
      // Notify the channel chat room so ChannelChatView strips the
      // mirror row in real time. CASCADE already removed the DB rows;
      // this just pushes the UI update.
      for (const m of mirrorRows) {
        io.to(`channel_chat_${m.channel_id}`).emit('channel_chat_message_deleted', {
          channelId: m.channel_id,
          messageId: m.message_id,
        });
      }
    }

    return res.json({ success: true });
  } catch (err) {
    console.error('deleteComment error:', err);
    return res.status(500).json({ success: false, error: 'Server error' });
  }
};

module.exports = { getComments, addComment, deleteComment };
