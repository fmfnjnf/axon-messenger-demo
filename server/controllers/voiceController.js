const fs = require('fs');
const path = require('path');
const pool = require('../db');
const { ensureChatExists } = require('./channelChatController');

// fluent-ffmpeg опционален
let ffmpeg = null;
try {
  ffmpeg = require('fluent-ffmpeg');
} catch (_) {
  console.log('FFmpeg module not found, using fallbacks');
}

const MAX_DURATION_S = 1800; // 30 min
const MAX_SIZE_BYTES = 8 * 1024 * 1024; // 8 MB
const UPLOADS_DIR = path.join(__dirname, '..', 'uploads');

// ── Помощники ────────────────────────────────────────────────────────────

/** Возвращает длительность в секундах с защитой от NaN */
function probeAudioDuration(filePath) {
  return new Promise((resolve, reject) => {
    if (!ffmpeg) return reject(new Error('ffmpeg not configured'));
    ffmpeg.ffprobe(filePath, (err, meta) => {
      if (err) return reject(err);

      const rawDuration = meta.format?.duration;
      const parsed = parseFloat(rawDuration);

      // Если ffprobe вернул не число, выкидываем ошибку для catch
      if (isNaN(parsed)) {
        return reject(new Error('Duration is NaN'));
      }
      resolve(Math.round(parsed));
    });
  });
}

function convertToOpus(inputPath, outputPath) {
  return new Promise((resolve, reject) => {
    if (!ffmpeg) return reject(new Error('ffmpeg not configured'));
    ffmpeg(inputPath)
      .audioCodec('libopus')
      .audioBitrate('24k')
      .audioChannels(1)
      .format('ogg')
      .on('end', resolve)
      .on('error', reject)
      .save(outputPath);
  });
}

// ── Основной Контроллер ─────────────────────────────────────────────────────

const sendVoiceMessage = async (req, res) => {
  if (!req.file) {
    return res.status(400).json({ success: false, error: 'No audio file provided' });
  }

  const { chat_id, duration: clientDuration, waveform: clientWaveform } = req.body;

  // ГАРАНТИЯ: превращаем длительность от клиента в число сразу
  let duration = parseInt(clientDuration, 10) || 0;

  // Parse & sanitize the client-supplied waveform envelope. We accept:
  //   • an array of small integers (0–255), or
  //   • a JSON string of the same.
  // Anything malformed is silently dropped — VoicePlayer falls back to
  // a flat placeholder when waveform_data is null.
  let waveform = null;
  try {
    const raw = typeof clientWaveform === 'string' ? JSON.parse(clientWaveform) : clientWaveform;
    if (Array.isArray(raw) && raw.length > 0 && raw.length <= 256) {
      waveform = raw
        .slice(0, 128)
        .map(n => {
          const v = Number(n);
          if (!isFinite(v)) return 0;
          return Math.max(0, Math.min(255, Math.round(v)));
        });
    }
  } catch (_) { /* malformed → skip */ }

  if (!chat_id) {
    fs.unlink(req.file.path, () => {});
    return res.status(400).json({ success: false, error: 'chat_id is required' });
  }

  if (req.file.size > MAX_SIZE_BYTES) {
    fs.unlink(req.file.path, () => {});
    return res.status(400).json({ success: false, error: 'Voice file too large' });
  }

  // Проверка через ffprobe
  try {
    const probed = await probeAudioDuration(req.file.path);
    duration = probed;
  } catch (_) {
    // Если ошибка или NaN — оставляем duration (0 или то, что прислал клиент)
  }

  // ФИНАЛЬНЫЙ ПРЕДОХРАНИТЕЛЬ: если после всего duration всё еще NaN
  const finalDuration = isNaN(duration) ? 0 : Math.max(0, duration);

  if (finalDuration > MAX_DURATION_S) {
    fs.unlink(req.file.path, () => {});
    return res.status(400).json({ success: false, error: 'Voice message too long' });
  }

  let voiceFilename = req.file.filename;
  const baseMime = (req.file.mimetype || '').split(';')[0].trim();
  const isAlreadyOgg = baseMime === 'audio/ogg';

  if (!isAlreadyOgg && ffmpeg) {
    const outName = `voice_${Date.now()}_${Math.random().toString(36).slice(2)}.ogg`;
    const outPath = path.join(UPLOADS_DIR, outName);
    try {
      await convertToOpus(req.file.path, outPath);
      fs.unlink(req.file.path, () => {});
      voiceFilename = outName;
    } catch (_) {
      // Ошибка конвертации — оставляем оригинал
    }
  }

  const voice_url = `/uploads/${voiceFilename}`;

  try {
    // Проверка участия в чате
    const { rows: memberRows } = await pool.query(
      'SELECT id FROM chat_members WHERE chat_id = $1 AND user_id = $2',
      [chat_id, req.user.id],
    );

    if (!memberRows.length) {
      fs.unlink(path.join(UPLOADS_DIR, voiceFilename), () => {});
      return res.status(403).json({ success: false, error: 'Not a member' });
    }

    // ЗАПИСЬ В БД: используем finalDuration, который гарантированно INTEGER
    const { rows } = await pool.query(
      `INSERT INTO messages (chat_id, sender_id, voice_url, voice_duration, waveform_data)
             VALUES ($1, $2, $3, $4, $5)
             RETURNING *`,
      [chat_id, req.user.id, voice_url, finalDuration, waveform ? JSON.stringify(waveform) : null],
    );

    const { rows: userRows } = await pool.query(
      'SELECT id, full_name, avatar_url FROM users WHERE id = $1',
      [req.user.id],
    );

    const sender = userRows[0];
    const fullMessage = {
      ...rows[0],
      sender_name: sender.full_name,
      sender_avatar: sender.avatar_url,
      reactions: [],
    };

    const io = req.app.get('io');
    if (io) {
      io.to(`chat_${chat_id}`).emit('new_message', { message: fullMessage, sender });

      const { rows: voiceMembers } = await pool.query(
        'SELECT user_id FROM chat_members WHERE chat_id = $1 AND is_active = TRUE',
        [chat_id]
      );
      for (const member of voiceMembers) {
        io.to(`user_${member.user_id}`).emit('sidebar_update', {
          chat_id,
          last_message: null,
          last_message_at: fullMessage.created_at,
          sender_id: fullMessage.sender_id,
        });
      }
    }

    return res.status(201).json({ success: true, data: fullMessage });
  } catch (err) {
    console.error('DATABASE ERROR:', err); // Смотрим в консоль если БД ругнется
    return res.status(500).json({ success: false, error: 'Server error during save' });
  }
};

// ── Channel POST voice ──────────────────────────────────────────────────────
//
// Mirrors createChannelVideoNote in videoNoteController.js but stores the
// blob into channel_posts.voice_url. Owner OR moderator may publish.
// Auto-forwards into the channel chat as a post_forward so subscribers see
// the new voice post in their discussion timeline.
const createChannelVoice = async (req, res) => {
  if (!req.file) return res.status(400).json({ success: false, error: 'No audio file provided' });

  const { id: channel_id } = req.params;
  const { duration: clientDuration, waveform: clientWaveform } = req.body;

  if (req.file.size > MAX_SIZE_BYTES) {
    fs.unlink(req.file.path, () => {});
    return res.status(400).json({ success: false, error: 'Voice file too large' });
  }

  // Same waveform sanitization rule as the chat path: silently drop malformed
  // input — VoicePlayer falls back to a flat envelope when null.
  let waveform = null;
  try {
    const raw = typeof clientWaveform === 'string' ? JSON.parse(clientWaveform) : clientWaveform;
    if (Array.isArray(raw) && raw.length > 0 && raw.length <= 256) {
      waveform = raw.slice(0, 128).map(n => {
        const v = Number(n);
        if (!isFinite(v)) return 0;
        return Math.max(0, Math.min(255, Math.round(v)));
      });
    }
  } catch (_) { /* malformed → null */ }

  let duration = parseInt(clientDuration, 10) || 0;
  try {
    const probed = await probeAudioDuration(req.file.path);
    duration = probed;
  } catch (_) { /* keep client value */ }
  const finalDuration = isNaN(duration) ? 0 : Math.max(0, duration);

  if (finalDuration > MAX_DURATION_S) {
    fs.unlink(req.file.path, () => {});
    return res.status(400).json({ success: false, error: 'Voice message too long' });
  }

  // Re-encode webm/mp4 → ogg/opus when ffmpeg is available so all browsers
  // (including Safari) play the post inline. Same trade-off as sendVoiceMessage.
  let voiceFilename = req.file.filename;
  const baseMime = (req.file.mimetype || '').split(';')[0].trim();
  if (baseMime !== 'audio/ogg' && ffmpeg) {
    const outName = `voice_${Date.now()}_${Math.random().toString(36).slice(2)}.ogg`;
    const outPath = path.join(UPLOADS_DIR, outName);
    try {
      await convertToOpus(req.file.path, outPath);
      fs.unlink(req.file.path, () => {});
      voiceFilename = outName;
    } catch (_) { /* keep original */ }
  }
  const voice_url = `/uploads/${voiceFilename}`;

  try {
    const permCheck = await pool.query(
      `SELECT c.id, c.name,
              (c.created_by = $2
                OR EXISTS(SELECT 1 FROM channel_moderators
                          WHERE channel_id = c.id AND user_id = $2)) AS can_post
       FROM channels c WHERE c.id = $1`,
      [channel_id, req.user.id],
    );
    if (permCheck.rows.length === 0) {
      fs.unlink(path.join(UPLOADS_DIR, voiceFilename), () => {});
      return res.status(404).json({ success: false, error: 'Channel not found' });
    }
    if (!permCheck.rows[0].can_post) {
      fs.unlink(path.join(UPLOADS_DIR, voiceFilename), () => {});
      return res.status(403).json({ success: false, error: 'Only the channel owner or a moderator can post' });
    }
    const channelName = permCheck.rows[0].name;

    const { rows: postRows } = await pool.query(
      `WITH ins AS (
         INSERT INTO channel_posts (channel_id, author_id, voice_url, voice_duration, waveform_data, content)
         VALUES ($1, $2, $3, $4, $5, '')
         RETURNING *
       )
       SELECT ins.*, u.full_name AS author_name, u.avatar_url AS author_avatar
       FROM ins JOIN users u ON u.id = ins.author_id`,
      [channel_id, req.user.id, voice_url, finalDuration, waveform ? JSON.stringify(waveform) : null],
    );
    const post = { ...postRows[0], reactions: [] };

    const io = req.app.get('io');
    if (io) {
      io.to(`channel_${channel_id}`).emit('new_post', { post });
      const { rows: subs } = await pool.query(
        'SELECT user_id, muted_until FROM channel_subscribers WHERE channel_id = $1',
        [channel_id],
      );
      for (const sub of subs) {
        const subMuted = sub.muted_until && new Date(sub.muted_until) > new Date();
        io.to(`user_${sub.user_id}`).emit('channel_post_notify', {
          channel_id: parseInt(channel_id),
          silent: !!subMuted,
        });
      }
    }

    // Auto-forward as post_forward. ensureChatExists covers legacy channels
    // where the channel_chats bootstrap row was never created — without this
    // the forward INSERT is silently skipped and the voice post never shows
    // up in the discussion.
    try {
      const chatId = await ensureChatExists(pool, channel_id);
      if (chatId) {
        await pool.query(
          `INSERT INTO channel_chat_messages (chat_id, user_id, content, type, post_id)
           VALUES ($1, NULL, NULL, 'post_forward', $2)`,
          [chatId, post.id],
        );
        if (io) {
          const { rows: fwdRows } = await pool.query(
            `SELECT m.id, m.chat_id, m.user_id, m.content, m.type, m.post_id, m.created_at,
                    p.voice_url AS post_voice_url, p.voice_duration AS post_voice_duration,
                    p.waveform_data AS post_waveform_data,
                    p.content AS post_content, p.image_url AS post_image_url,
                    p.video_note_url AS post_video_url
             FROM channel_chat_messages m
             LEFT JOIN channel_posts p ON p.id = m.post_id
             WHERE m.post_id = $1 AND m.chat_id = $2
             ORDER BY m.id DESC LIMIT 1`,
            [post.id, chatId],
          );
          if (fwdRows.length) {
            io.to(`channel_chat_${channel_id}`).emit('channel_chat_message', { message: fwdRows[0] });
          }
        }
      }
    } catch (fwdErr) {
      console.error('createChannelVoice chat forward error (non-fatal):', fwdErr);
    }

    return res.status(201).json({ success: true, data: post });
  } catch (err) {
    console.error('createChannelVoice error:', err);
    return res.status(500).json({ success: false, error: 'Server error' });
  }
};

module.exports = { sendVoiceMessage, createChannelVoice };
