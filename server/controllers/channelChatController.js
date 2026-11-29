const path = require('path');
const pool = require('../db');
const { transcodeVideoNote } = require('../utils/videoNoteTranscoder');
const { generateVideoPoster } = require('../utils/videoNotePoster');

const VIDEO_NOTES_DIR = path.join(__dirname, '..', 'uploads', 'video_notes');

// Idempotently ensure a channel_chats row exists; returns its id
async function ensureChatExists(client_or_pool, channelId) {
  await client_or_pool.query(
    'INSERT INTO channel_chats (channel_id) VALUES ($1) ON CONFLICT DO NOTHING',
    [channelId]
  );
  const { rows } = await client_or_pool.query(
    'SELECT id FROM channel_chats WHERE channel_id = $1',
    [channelId]
  );
  return rows[0]?.id ?? null;
}

const getChatInfo = async (req, res) => {
  const { channelId } = req.params;
  try {
    const { rows } = await pool.query(
      `SELECT cc.id, cc.channel_id,
              COUNT(ccm.id) FILTER (WHERE ccm.left_at IS NULL)::int AS member_count
       FROM channel_chats cc
       LEFT JOIN channel_chat_members ccm ON ccm.chat_id = cc.id
       WHERE cc.channel_id = $1
       GROUP BY cc.id`,
      [channelId]
    );
    if (!rows.length) return res.json({ success: true, data: { id: null, member_count: 0 } });
    return res.json({ success: true, data: rows[0] });
  } catch (err) {
    console.error('getChatInfo error:', err);
    return res.status(500).json({ success: false, error: 'Server error' });
  }
};

const getChatMessages = async (req, res) => {
  const { channelId } = req.params;
  const limit  = Math.min(parseInt(req.query.limit) || 50, 100);
  const before = req.query.before ? parseInt(req.query.before) : null;

  try {
    const chatRes = await pool.query(
      'SELECT id FROM channel_chats WHERE channel_id = $1',
      [channelId]
    );
    if (!chatRes.rows.length) return res.json({ success: true, data: [] });
    const chatId = chatRes.rows[0].id;

    const params = [chatId, limit];
    let cursor = '';
    if (before) {
      params.push(before);
      cursor = `AND m.id < $${params.length}`;
    }

    const { rows } = await pool.query(
      `SELECT m.id, m.chat_id, m.user_id, m.content, m.type, m.post_id, m.created_at,
              m.voice_url, m.voice_duration, m.waveform_data,
              m.video_note_url, m.video_note_poster_url,
              u.full_name, u.avatar_url,
              p.content        AS post_content,
              p.image_url      AS post_image_url,
              p.video_note_url AS post_video_url,
              p.video_note_poster_url AS post_video_poster_url,
              p.voice_url      AS post_voice_url,
              p.voice_duration AS post_voice_duration,
              p.waveform_data  AS post_waveform_data,
              p.created_at     AS post_created_at
       FROM channel_chat_messages m
       LEFT JOIN users         u ON u.id = m.user_id
       LEFT JOIN channel_posts p ON p.id = m.post_id
       WHERE m.chat_id = $1 ${cursor}
       ORDER BY m.id DESC
       LIMIT $2`,
      params
    );
    return res.json({ success: true, data: rows.reverse() });
  } catch (err) {
    console.error('getChatMessages error:', err);
    return res.status(500).json({ success: false, error: 'Server error' });
  }
};

const sendChatMessage = async (req, res) => {
  const { channelId } = req.params;
  const { content } = req.body;
  if (!content?.trim())
    return res.status(400).json({ success: false, error: 'Content is required' });
  if (content.length > 2000)
    return res.status(400).json({ success: false, error: 'Message too long (max 2000 chars)' });

  try {
    // Must be subscriber (active member) OR channel owner
    const [memberRes, ownerRes] = await Promise.all([
      pool.query(
        `SELECT ccm.id, ccm.muted_until FROM channel_chat_members ccm
         JOIN channel_chats cc ON cc.id = ccm.chat_id
         WHERE cc.channel_id = $1 AND ccm.user_id = $2 AND ccm.left_at IS NULL`,
        [channelId, req.user.id]
      ),
      pool.query(
        'SELECT id FROM channels WHERE id = $1 AND created_by = $2',
        [channelId, req.user.id]
      ),
    ]);
    if (!memberRes.rows.length && !ownerRes.rows.length)
      return res.status(403).json({ success: false, error: 'Must be subscribed to chat here' });
    if (memberRes.rows.length) {
      const { muted_until } = memberRes.rows[0];
      if (muted_until && new Date(muted_until) > new Date())
        return res.status(403).json({ success: false, error: 'You are muted in this chat', code: 'CHAT_MUTED' });
    }

    const chatRes = await pool.query(
      'SELECT id FROM channel_chats WHERE channel_id = $1',
      [channelId]
    );
    if (!chatRes.rows.length)
      return res.status(404).json({ success: false, error: 'Chat not found' });
    const chatId = chatRes.rows[0].id;

    const { rows } = await pool.query(
      `INSERT INTO channel_chat_messages (chat_id, user_id, content, type)
       VALUES ($1, $2, $3, 'text')
       RETURNING id, chat_id, user_id, content, type, post_id, created_at`,
      [chatId, req.user.id, content.trim()]
    );
    const msg = rows[0];

    const { rows: userRows } = await pool.query(
      'SELECT full_name, avatar_url FROM users WHERE id = $1',
      [req.user.id]
    );
    const fullMsg = { ...msg, ...userRows[0], post_content: null, post_image_url: null, post_video_url: null };

    const io = req.app.get('io');
    if (io) io.to(`channel_chat_${channelId}`).emit('channel_chat_message', { message: fullMsg });

    return res.status(201).json({ success: true, data: fullMsg });
  } catch (err) {
    console.error('sendChatMessage error:', err);
    return res.status(500).json({ success: false, error: 'Server error' });
  }
};

const getChatMembers = async (req, res) => {
  const { channelId } = req.params;
  try {
    const { rows } = await pool.query(
      `SELECT u.id, u.full_name, u.avatar_url, ccm.joined_at
       FROM channel_chat_members ccm
       JOIN channel_chats cc ON cc.id = ccm.chat_id
       JOIN users u ON u.id = ccm.user_id
       WHERE cc.channel_id = $1 AND ccm.left_at IS NULL
       ORDER BY ccm.joined_at ASC`,
      [channelId]
    );
    return res.json({ success: true, data: rows });
  } catch (err) {
    console.error('getChatMembers error:', err);
    return res.status(500).json({ success: false, error: 'Server error' });
  }
};

const searchChatMessages = async (req, res) => {
  const { channelId } = req.params;
  const q = (req.query.q || '').trim();
  if (!q) return res.json({ success: true, data: [] });

  try {
    const { rows } = await pool.query(
      `SELECT m.id, m.user_id, m.content, m.type, m.created_at,
              u.full_name, u.avatar_url
       FROM channel_chat_messages m
       JOIN channel_chats cc ON cc.id = m.chat_id
       LEFT JOIN users u ON u.id = m.user_id
       WHERE cc.channel_id = $1
         AND m.type = 'text'
         AND m.content ILIKE $2
       ORDER BY m.id DESC
       LIMIT 50`,
      [channelId, `%${q}%`]
    );
    return res.json({ success: true, data: rows });
  } catch (err) {
    console.error('searchChatMessages error:', err);
    return res.status(500).json({ success: false, error: 'Server error' });
  }
};

// ── Voice & video-note posting in channel chats ───────────────────────────
// Helper: checks membership + mute and resolves the channel's chat id.
async function resolveChannelChatFor(channelId, userId) {
  const [memberRes, ownerRes] = await Promise.all([
    pool.query(
      `SELECT ccm.id, ccm.muted_until FROM channel_chat_members ccm
       JOIN channel_chats cc ON cc.id = ccm.chat_id
       WHERE cc.channel_id = $1 AND ccm.user_id = $2 AND ccm.left_at IS NULL`,
      [channelId, userId]
    ),
    pool.query(
      'SELECT id FROM channels WHERE id = $1 AND created_by = $2',
      [channelId, userId]
    ),
  ]);
  if (!memberRes.rows.length && !ownerRes.rows.length) {
    return { error: { status: 403, message: 'Must be subscribed to chat here' } };
  }
  if (memberRes.rows.length) {
    const { muted_until } = memberRes.rows[0];
    if (muted_until && new Date(muted_until) > new Date()) {
      return { error: { status: 403, message: 'You are muted in this chat', code: 'CHAT_MUTED' } };
    }
  }
  const { rows } = await pool.query(
    'SELECT id FROM channel_chats WHERE channel_id = $1',
    [channelId]
  );
  if (!rows.length) return { error: { status: 404, message: 'Chat not found' } };
  return { chatId: rows[0].id };
}

async function finalizeChatMedia(req, res, channelId, chatId, insertQuery, insertParams, stripFile) {
  try {
    const { rows } = await pool.query(insertQuery, insertParams);
    const msg = rows[0];
    const { rows: userRows } = await pool.query(
      'SELECT full_name, avatar_url FROM users WHERE id = $1',
      [req.user.id]
    );
    const fullMsg = {
      ...msg,
      ...userRows[0],
      post_content: null, post_image_url: null, post_video_url: null,
    };
    const io = req.app.get('io');
    if (io) io.to(`channel_chat_${channelId}`).emit('channel_chat_message', { message: fullMsg });
    return res.status(201).json({ success: true, data: fullMsg });
  } catch (err) {
    if (stripFile && req.file?.path) { try { require('fs').unlinkSync(req.file.path); } catch {} }
    console.error('channel chat media insert error:', err);
    return res.status(500).json({ success: false, error: 'Server error' });
  }
}

const sendChannelChatVoice = async (req, res) => {
  const { channelId } = req.params;
  if (!req.file) return res.status(400).json({ success: false, error: 'No audio file provided' });

  const gate = await resolveChannelChatFor(channelId, req.user.id);
  if (gate.error) {
    try { require('fs').unlinkSync(req.file.path); } catch {}
    return res.status(gate.error.status).json({ success: false, error: gate.error.message, code: gate.error.code });
  }

  const duration = Math.max(0, parseInt(req.body.duration, 10) || 0);
  let waveform = null;
  try {
    const raw = typeof req.body.waveform === 'string' ? JSON.parse(req.body.waveform) : req.body.waveform;
    if (Array.isArray(raw) && raw.length <= 256) {
      waveform = raw.slice(0, 128).map(n => {
        const v = Number(n);
        return isFinite(v) ? Math.max(0, Math.min(255, Math.round(v))) : 0;
      });
    }
  } catch {}

  const voice_url = `/uploads/${req.file.filename}`;
  return finalizeChatMedia(
    req, res, channelId, gate.chatId,
    `INSERT INTO channel_chat_messages (chat_id, user_id, voice_url, voice_duration, waveform_data, type)
     VALUES ($1, $2, $3, $4, $5, 'voice')
     RETURNING id, chat_id, user_id, content, type, post_id, created_at,
               voice_url, voice_duration, waveform_data, video_note_url`,
    [gate.chatId, req.user.id, voice_url, duration, waveform ? JSON.stringify(waveform) : null],
    true,
  );
};

const sendChannelChatVideoNote = async (req, res) => {
  const { channelId } = req.params;
  if (!req.file) return res.status(400).json({ success: false, error: 'No video file provided' });

  const gate = await resolveChannelChatFor(channelId, req.user.id);
  if (gate.error) {
    try { require('fs').unlinkSync(req.file.path); } catch {}
    return res.status(gate.error.status).json({ success: false, error: gate.error.message, code: gate.error.code });
  }

  // Transcode to the canonical 320×320 H.264 profile so every member's
  // device plays the same MP4. On failure we keep the raw upload — see
  // transcodeVideoNote docs.
  const transcoded = await transcodeVideoNote(req.file.path, VIDEO_NOTES_DIR);
  req.file.path     = transcoded.path;
  req.file.filename = transcoded.filename;
  const video_note_url = transcoded.url;

  // Best-effort server poster — same rationale as videoNoteController.
  let video_note_poster_url = null;
  try {
    const poster = await generateVideoPoster(transcoded.path, VIDEO_NOTES_DIR);
    video_note_poster_url = `/uploads/video_notes/${poster.filename}`;
  } catch (posterErr) {
    console.error('generateVideoPoster (sendChannelChatVideoNote) non-fatal:', posterErr.message);
  }

  return finalizeChatMedia(
    req, res, channelId, gate.chatId,
    `INSERT INTO channel_chat_messages (chat_id, user_id, video_note_url, video_note_poster_url, type)
     VALUES ($1, $2, $3, $4, 'video_note')
     RETURNING id, chat_id, user_id, content, type, post_id, created_at,
               voice_url, voice_duration, waveform_data, video_note_url, video_note_poster_url`,
    [gate.chatId, req.user.id, video_note_url, video_note_poster_url],
    true,
  );
};

// ── Author-edit (PATCH) ──────────────────────────────────────────────
// Authors edit their own text messages only. Voice / video notes can't
// be edited — their payload IS the content, there's no text layer to
// change — so those return 400 explicitly. Moderators do NOT use this
// path; their editorial control is delete (unified in
// moderationController.deleteChatMessage). Keeps the two privilege
// tiers cleanly separated.
const editChatMessage = async (req, res) => {
  const { channelId, messageId } = req.params;
  const { content } = req.body || {};
  if (typeof content !== 'string' || !content.trim()) {
    return res.status(400).json({ success: false, error: 'Content is required' });
  }
  if (content.length > 2000) {
    return res.status(400).json({ success: false, error: 'Message too long (max 2000 chars)' });
  }

  try {
    // Resolve chat + verify the row is author-owned + text. The JOIN to
    // channel_chats locks the message to this channel so a stray
    // messageId from another channel can't be hijacked.
    const { rows: msgRows } = await pool.query(
      `SELECT m.id, m.user_id, m.type
       FROM channel_chat_messages m
       JOIN channel_chats cc ON cc.id = m.chat_id
       WHERE m.id = $1 AND cc.channel_id = $2`,
      [messageId, channelId]
    );
    if (!msgRows.length) {
      return res.status(404).json({ success: false, error: 'Message not found' });
    }
    const msg = msgRows[0];
    if (Number(msg.user_id) !== Number(req.user.id)) {
      return res.status(403).json({ success: false, error: 'You can only edit your own messages' });
    }
    if (msg.type !== 'text') {
      return res.status(400).json({ success: false, error: 'Only text messages can be edited' });
    }

    const { rows: updated } = await pool.query(
      `UPDATE channel_chat_messages
       SET content = $1, is_edited = TRUE, edited_at = NOW()
       WHERE id = $2
       RETURNING id, chat_id, user_id, content, type, post_id, created_at,
                 voice_url, voice_duration, waveform_data, video_note_url,
                 is_edited, edited_at`,
      [content.trim(), messageId]
    );

    const io = req.app.get('io');
    if (io && updated.length) {
      io.to(`channel_chat_${channelId}`).emit('channel_chat_message_updated', {
        channelId: parseInt(channelId, 10),
        messageId: parseInt(messageId, 10),
        content: updated[0].content,
        is_edited: true,
        edited_at: updated[0].edited_at,
      });
    }

    return res.json({ success: true, data: updated[0] });
  } catch (err) {
    console.error('editChatMessage error:', err);
    return res.status(500).json({ success: false, error: 'Server error' });
  }
};

module.exports = {
  ensureChatExists, getChatInfo, getChatMessages, sendChatMessage,
  getChatMembers, searchChatMessages,
  sendChannelChatVoice, sendChannelChatVideoNote,
  editChatMessage,
};
