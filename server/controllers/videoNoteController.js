const fs   = require('fs')
const path = require('path')
const pool = require('../db')
const { ensureChatExists } = require('./channelChatController')
const { transcodeVideoNote } = require('../utils/videoNoteTranscoder')
const { generateVideoPoster } = require('../utils/videoNotePoster')

// Upper bound on the RAW upload before server-side transcoding. iOS Safari
// ignores the client's videoBitsPerSecond hint and can emit 50–80 MB for a
// 60-second recording; 100 MB absorbs that without losing legitimate notes.
// After transcodeVideoNote runs, the stored MP4 is always ~5 MB regardless
// of source. Must stay in sync with multer `limits.fileSize` in routes/*.
const MAX_SIZE_BYTES = 100 * 1024 * 1024

const UPLOADS_DIR = path.join(__dirname, '..', 'uploads', 'video_notes')

const sendVideoNote = async (req, res) => {
  if (!req.file) return res.status(400).json({ success: false, error: 'No video file provided' })

  const { chat_id } = req.body
  if (!chat_id) {
    fs.unlink(req.file.path, () => {})
    return res.status(400).json({ success: false, error: 'chat_id is required' })
  }

  if (req.file.size > MAX_SIZE_BYTES) {
    fs.unlink(req.file.path, () => {})
    return res.status(400).json({ success: false, error: 'Видео слишком большое (макс. 100 МБ)' })
  }

  // Membership / mute check comes BEFORE transcoding — no reason to spend
  // ~1-3s of ffmpeg CPU re-encoding a note we're about to reject anyway.
  try {
    const { rows: memberRows } = await pool.query(
      'SELECT id, is_chat_muted FROM chat_members WHERE chat_id = $1 AND user_id = $2 AND is_active = TRUE',
      [chat_id, req.user.id]
    )
    if (!memberRows.length) {
      fs.unlink(req.file.path, () => {})
      return res.status(403).json({ success: false, error: 'Not a member of this chat' })
    }
    if (memberRows[0].is_chat_muted) {
      fs.unlink(req.file.path, () => {})
      return res.status(403).json({ success: false, error: 'You are muted in this chat', code: 'CHAT_MUTED' })
    }

    // Unify format so every phone produces the same ~5 MB MP4. On failure
    // we fall through to the original file — delivery > fidelity.
    const transcoded = await transcodeVideoNote(req.file.path, UPLOADS_DIR)
    req.file.path     = transcoded.path
    req.file.filename = transcoded.filename
    const video_note_url = transcoded.url

    // Best-effort server-side poster (~10-30 KB JPEG of the first frame).
    // When present, the client renders the thumbnail as a tiny <img>
    // instead of downloading the whole 5 MB video to capture the frame
    // in-browser — what previously made scrolled-into-view kruzhki sit on
    // a spinner for 10-20 s on cellular. NULL → client falls back to its
    // existing capture pipeline (no regression for old rows or for envs
    // without ffmpeg).
    let video_note_poster_url = null
    try {
      const poster = await generateVideoPoster(transcoded.path, UPLOADS_DIR)
      video_note_poster_url = `/uploads/video_notes/${poster.filename}`
    } catch (posterErr) {
      console.error('generateVideoPoster (sendVideoNote) non-fatal:', posterErr.message)
    }

    const { rows } = await pool.query(
      `INSERT INTO messages (chat_id, sender_id, video_note_url, video_note_poster_url) VALUES ($1, $2, $3, $4) RETURNING *`,
      [chat_id, req.user.id, video_note_url, video_note_poster_url]
    )

    const { rows: userRows } = await pool.query(
      'SELECT id, full_name, avatar_url FROM users WHERE id = $1',
      [req.user.id]
    )
    const sender = userRows[0]
    const fullMessage = { ...rows[0], sender_name: sender.full_name, sender_avatar: sender.avatar_url, reactions: [] }

    const io = req.app.get('io')
    if (io) {
      io.to(`chat_${chat_id}`).emit('new_message', { message: fullMessage, sender })
      const { rows: members } = await pool.query(
        'SELECT user_id, muted_until FROM chat_members WHERE chat_id = $1 AND is_active = TRUE',
        [chat_id]
      )
      for (const member of members) {
        const muted = member.muted_until && new Date(member.muted_until) > new Date()
        io.to(`user_${member.user_id}`).emit('sidebar_update', {
          chat_id,
          last_message: '🎥 Видео',
          last_message_at: fullMessage.created_at,
          sender_id: fullMessage.sender_id,
          silent: !!muted,
        })
      }
    }

    return res.status(201).json({ success: true, data: fullMessage })
  } catch (err) {
    console.error('sendVideoNote error:', err)
    return res.status(500).json({ success: false, error: 'Server error' })
  }
}

const createChannelVideoNote = async (req, res) => {
  if (!req.file) return res.status(400).json({ success: false, error: 'No video file provided' })

  const { id: channel_id } = req.params

  if (req.file.size > MAX_SIZE_BYTES) {
    fs.unlink(req.file.path, () => {})
    return res.status(400).json({ success: false, error: 'Видео слишком большое (макс. 100 МБ)' })
  }

  try {
    // Owner OR moderator may publish — same rule as createPost / createChannelVoice.
    const { rows: permRows } = await pool.query(
      `SELECT c.id,
              (c.created_by = $2
                OR EXISTS(SELECT 1 FROM channel_moderators
                          WHERE channel_id = c.id AND user_id = $2)) AS can_post
       FROM channels c WHERE c.id = $1`,
      [channel_id, req.user.id]
    )
    if (!permRows.length) {
      fs.unlink(req.file.path, () => {})
      return res.status(404).json({ success: false, error: 'Channel not found' })
    }
    if (!permRows[0].can_post) {
      fs.unlink(req.file.path, () => {})
      return res.status(403).json({ success: false, error: 'Only the channel owner or a moderator can post video notes' })
    }

    // Same canonical transcode as sendVideoNote — channel posts need to play
    // on every subscriber's device, so we normalize here too.
    const transcoded = await transcodeVideoNote(req.file.path, UPLOADS_DIR)
    req.file.path     = transcoded.path
    req.file.filename = transcoded.filename
    const video_note_url = transcoded.url

    // Same best-effort poster as sendVideoNote — see the comment block there
    // for the full rationale (client thumbnail without 5 MB video download).
    let video_note_poster_url = null
    try {
      const poster = await generateVideoPoster(transcoded.path, UPLOADS_DIR)
      video_note_poster_url = `/uploads/video_notes/${poster.filename}`
    } catch (posterErr) {
      console.error('generateVideoPoster (createChannelVideoNote) non-fatal:', posterErr.message)
    }

    const { rows: postRows } = await pool.query(
      `WITH ins AS (
         INSERT INTO channel_posts (channel_id, author_id, video_note_url, video_note_poster_url, content)
         VALUES ($1, $2, $3, $4, '')
         RETURNING *
       )
       SELECT ins.*, u.full_name AS author_name, u.avatar_url AS author_avatar
       FROM ins JOIN users u ON u.id = ins.author_id`,
      [channel_id, req.user.id, video_note_url, video_note_poster_url]
    )

    const post = { ...postRows[0], reactions: [] }

    const io = req.app.get('io')
    if (io) {
      io.to(`channel_${channel_id}`).emit('new_post', { post })
      const { rows: subs } = await pool.query(
        'SELECT user_id, muted_until FROM channel_subscribers WHERE channel_id = $1',
        [channel_id]
      )
      for (const sub of subs) {
        const subMuted = sub.muted_until && new Date(sub.muted_until) > new Date()
        io.to(`user_${sub.user_id}`).emit('channel_post_notify', {
          channel_id: parseInt(channel_id),
          silent: !!subMuted,
        })
      }
    }

    // Auto-forward video note into the channel chat. ensureChatExists so
    // legacy channels without a chat row still surface the video in the
    // discussion timeline.
    try {
      const chatId = await ensureChatExists(pool, channel_id)
      if (chatId) {
        await pool.query(
          `INSERT INTO channel_chat_messages (chat_id, user_id, content, type, post_id)
           VALUES ($1, NULL, NULL, 'video_forward', $2)`,
          [chatId, post.id]
        )
        if (io) {
          const { rows: fwdRows } = await pool.query(
            `SELECT m.id, m.chat_id, m.user_id, m.content, m.type, m.post_id, m.created_at,
                    p.video_note_url AS post_video_url, p.content AS post_content, p.image_url AS post_image_url
             FROM channel_chat_messages m
             LEFT JOIN channel_posts p ON p.id = m.post_id
             WHERE m.post_id = $1 AND m.chat_id = $2
             ORDER BY m.id DESC LIMIT 1`,
            [post.id, chatId]
          )
          if (fwdRows.length) {
            io.to(`channel_chat_${channel_id}`).emit('channel_chat_message', { message: fwdRows[0] })
          }
        }
      }
    } catch (fwdErr) {
      console.error('createChannelVideoNote chat forward error (non-fatal):', fwdErr)
    }

    return res.status(201).json({ success: true, data: post })
  } catch (err) {
    console.error('createChannelVideoNote error:', err)
    return res.status(500).json({ success: false, error: 'Server error' })
  }
}

module.exports = { sendVideoNote, createChannelVideoNote }
