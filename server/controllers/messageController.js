const path = require('path');
const sharp = require('sharp');
const pool = require('../db');
const { sendPushToUser } = require('../utils/webpush');
const { isUserWatchingRoom } = require('../utils/pushHelpers');
const { recoverUtf8Filename } = require('../utils/filename');
const { isHeic, convertHeicToJpeg } = require('../utils/heicConverter');

const UPLOADS_DIR = path.join(__dirname, '..', 'uploads');

// ── Helpers ──────────────────────────────────────────────────────────────────

function assembleMessage(row) {
  const msg = { ...row }
  msg.reply_to = row.reply_to_message_id ? {
    id:          row.reply_to_message_id,
    content:     row.reply_content,
    voice_url:   row.reply_voice_url,
    file_url:    row.reply_file_url,
    sender_id:   row.reply_sender_id,
    sender_name: row.reply_sender_name,
  } : null
  delete msg.reply_content
  delete msg.reply_voice_url
  delete msg.reply_file_url
  delete msg.reply_sender_id
  delete msg.reply_sender_name
  if (!msg.reactions) msg.reactions = []
  return msg
}

async function decorateMessage(msgId) {
  const { rows } = await pool.query(
    `SELECT m.*,
            u.full_name       AS sender_name,
            u.avatar_url      AS sender_avatar,
            rm.content        AS reply_content,
            rm.voice_url      AS reply_voice_url,
            rm.file_url       AS reply_file_url,
            ru.id             AS reply_sender_id,
            ru.full_name      AS reply_sender_name,
            fu.full_name      AS forwarded_from_user_name,
            fc.name           AS forwarded_from_channel_name
     FROM messages m
     JOIN users u  ON u.id  = m.sender_id
     LEFT JOIN messages rm ON rm.id  = m.reply_to_message_id AND rm.is_deleted = FALSE
     LEFT JOIN users    ru ON ru.id  = rm.sender_id
     LEFT JOIN users    fu ON fu.id  = m.forwarded_from_user_id
     LEFT JOIN channels fc ON fc.id  = m.forwarded_from_channel_id
     WHERE m.id = $1`,
    [msgId]
  )
  if (!rows.length) return null
  return assembleMessage(rows[0])
}

// ── Controllers ───────────────────────────────────────────────────────────────

const getMessages = async (req, res) => {
  const { chatId } = req.params;
  // Clamp limit to protect the DB from a hostile client requesting 10_000
  // rows per page. 30 is the default page size tuned for the column-reverse
  // infinite-scroll UX on the client — small enough to keep the initial
  // paint cheap, large enough that a typical viewport doesn't trigger a
  // load-more immediately after opening the chat.
  const page = parseInt(req.query.page) || 1;
  const limit = Math.max(1, Math.min(100, parseInt(req.query.limit) || 30));
  const offset = (page - 1) * limit;
  const anchorId = req.query.anchor_id ? parseInt(req.query.anchor_id) : null;
  // Cursor-based "load older" pagination: callers pass the id of the
  // oldest message currently in their list and get the next page of
  // strictly-older messages. Preferred over page/offset for chat
  // because (a) it's stable when a new message is inserted between
  // loads, and (b) the query stays O(log N) via the PK index
  // regardless of how deep the user has scrolled.
  const beforeId = req.query.before_id ? parseInt(req.query.before_id) : null;
  // Symmetric "load newer" cursor — the callers pass the id of the
  // newest message they currently have and we return the next strictly-
  // newer page. Required after an anchor / search jump: the anchored
  // window only contains 24 newer messages, and without this cursor
  // the user hits a wall when scrolling back down toward the live tail.
  const afterId = req.query.after_id ? parseInt(req.query.after_id) : null;

  try {
    const memberCheck = await pool.query(
      'SELECT id FROM chat_members WHERE chat_id = $1 AND user_id = $2',
      [chatId, req.user.id]
    );
    if (memberCheck.rows.length === 0) {
      return res.status(403).json({ success: false, error: 'Not a member of this chat' });
    }

    const selectCols = `m.id, m.chat_id, m.content, m.file_url, m.file_name, m.file_size, m.file_mime, m.file_width, m.file_height,
              m.voice_url, m.voice_duration, m.waveform_data,
              m.created_at, m.is_deleted, m.deleted_at, m.is_read, m.read_at,
              m.reply_to_message_id,
              m.forwarded_from_user_id,
              m.forwarded_from_channel_id,
              m.poll_id,
              m.video_note_url,
              m.video_note_poster_url,
              u.id AS sender_id, u.full_name AS sender_name, u.avatar_url AS sender_avatar,
              rm.content     AS reply_content,
              rm.voice_url   AS reply_voice_url,
              rm.file_url    AS reply_file_url,
              ru.id          AS reply_sender_id,
              ru.full_name   AS reply_sender_name,
              fu.full_name   AS forwarded_from_user_name,
              fc.name        AS forwarded_from_channel_name`;

    const joins = `JOIN users u ON u.id = m.sender_id
       LEFT JOIN messages rm ON rm.id = m.reply_to_message_id AND rm.is_deleted = FALSE
       LEFT JOIN users    ru ON ru.id = rm.sender_id
       LEFT JOIN users    fu ON fu.id = m.forwarded_from_user_id
       LEFT JOIN channels fc ON fc.id = m.forwarded_from_channel_id`;

    const securityFilter = `m.is_deleted = FALSE
         AND m.id NOT IN (SELECT message_id FROM message_hidden_for WHERE user_id = $2)
         AND (m.sender_id = $2 OR m.sender_id NOT IN (SELECT blocked_id FROM user_blocks WHERE blocker_id = $2))`;

    let result;
    // Two-direction "more" signal so the client can independently decide
    // whether to keep paginating in either direction. For single-direction
    // queries (before_id / after_id) only the matching slot is filled;
    // the other is left null so the client can fall back to its prior
    // belief instead of clobbering it.
    let hasMoreOlderOverride = null;
    let hasMoreNewerOverride = null;
    if (beforeId) {
      // Fetch `limit + 1` to peek past the page end — if we got one extra,
      // there's more history to load; we slice it off before sending so
      // the client always sees a clean `limit`-sized batch.
      result = await pool.query(
        `SELECT ${selectCols}
       FROM messages m ${joins}
       WHERE m.chat_id = $1
         AND ${securityFilter}
         AND m.id < $3
       ORDER BY m.created_at DESC
       LIMIT $4`,
        [chatId, req.user.id, beforeId, limit + 1]
      );
      hasMoreOlderOverride = result.rows.length > limit;
      if (hasMoreOlderOverride) result.rows = result.rows.slice(0, limit);
    } else if (afterId) {
      // Mirror of the before_id branch: rows come back in ASC order
      // (oldest-of-newer first) so the client can append them to the
      // tail of its existing list without further reordering.
      result = await pool.query(
        `SELECT ${selectCols}
       FROM messages m ${joins}
       WHERE m.chat_id = $1
         AND ${securityFilter}
         AND m.id > $3
       ORDER BY m.created_at ASC
       LIMIT $4`,
        [chatId, req.user.id, afterId, limit + 1]
      );
      hasMoreNewerOverride = result.rows.length > limit;
      if (hasMoreNewerOverride) result.rows = result.rows.slice(0, limit);
    } else if (anchorId) {
      // Fetch 25 messages before (older than) the anchor + anchor + 24 after (newer)
      result = await pool.query(
        `WITH anchor_ts AS (
           SELECT created_at FROM messages WHERE id = $3 AND chat_id = $1
         ),
         before_msgs AS (
           SELECT ${selectCols} FROM messages m ${joins}
           WHERE m.chat_id = $1 AND ${securityFilter}
             AND m.created_at <= (SELECT created_at FROM anchor_ts)
           ORDER BY m.created_at DESC LIMIT 26
         ),
         after_msgs AS (
           SELECT ${selectCols} FROM messages m ${joins}
           WHERE m.chat_id = $1 AND ${securityFilter}
             AND m.created_at > (SELECT created_at FROM anchor_ts)
           ORDER BY m.created_at ASC LIMIT 24
         )
         SELECT * FROM before_msgs UNION ALL SELECT * FROM after_msgs
         ORDER BY created_at ASC`,
        [chatId, req.user.id, anchorId]
      );
    } else {
      result = await pool.query(
        `SELECT ${selectCols}
       FROM messages m ${joins}
       WHERE m.chat_id = $1
         AND ${securityFilter}
       ORDER BY m.created_at DESC
       LIMIT $3 OFFSET $4`,
        [chatId, req.user.id, limit, offset]
      );
    }

    const countResult = await pool.query(
      'SELECT COUNT(*) FROM messages WHERE chat_id = $1 AND is_deleted = FALSE',
      [chatId]
    );

    const total = parseInt(countResult.rows[0].count);
    // ASC-final order is what the client expects. anchor and after_id
    // queries already select rows in ASC; before_id and the default
    // initial-load query select DESC for cursor / latest-window
    // behaviour and need a final reverse to land back in ASC.
    const alreadyAsc = !!anchorId || !!afterId;
    const messages = alreadyAsc
      ? result.rows.map(assembleMessage)
      : result.rows.reverse().map(assembleMessage);

    if (messages.length > 0) {
      const ids = messages.map(m => m.id);
      const rxResult = await pool.query(
        `SELECT reaction_type AS type, message_id, COUNT(*)::int AS count,
                BOOL_OR(user_id = $2) AS mine
         FROM reactions
         WHERE message_id = ANY($1)
         GROUP BY reaction_type, message_id`,
        [ids, req.user.id]
      );
      const byMessage = {};
      for (const row of rxResult.rows) {
        if (!byMessage[row.message_id]) byMessage[row.message_id] = [];
        byMessage[row.message_id].push({ type: row.type, count: row.count, mine: row.mine });
      }
      messages.forEach(m => { m.reactions = byMessage[m.id] || []; });
    }

    // Decorate with poll data
    const pollMsgIds = messages.filter(m => m.poll_id).map(m => m.poll_id)
    if (pollMsgIds.length > 0) {
      const { rows: pollRows } = await pool.query(
        `SELECT id, question, is_anonymous, multiple_choice FROM polls WHERE id = ANY($1)`,
        [pollMsgIds]
      )
      const { rows: optRows } = await pool.query(
        `SELECT po.id, po.poll_id, po.text, po.order_num, COUNT(pv.id)::int AS vote_count
         FROM poll_options po LEFT JOIN poll_votes pv ON pv.option_id = po.id
         WHERE po.poll_id = ANY($1) GROUP BY po.id ORDER BY po.order_num, po.id`,
        [pollMsgIds]
      )
      const { rows: myVoteRows } = await pool.query(
        `SELECT poll_id, option_id FROM poll_votes WHERE poll_id = ANY($1) AND user_id = $2`,
        [pollMsgIds, req.user.id]
      )
      const myVotedSet = new Set(myVoteRows.map(r => r.option_id))

      const publicPollIds = pollRows.filter(p => !p.is_anonymous).map(p => p.id)
      let votersByOption = {}
      if (publicPollIds.length > 0) {
        const { rows: voterRows } = await pool.query(
          `SELECT pv.option_id, u.id, u.full_name, u.avatar_url
           FROM poll_votes pv JOIN users u ON u.id = pv.user_id
           WHERE pv.poll_id = ANY($1)`,
          [publicPollIds]
        )
        for (const v of voterRows) {
          if (!votersByOption[v.option_id]) votersByOption[v.option_id] = []
          votersByOption[v.option_id].push({ id: v.id, full_name: v.full_name, avatar_url: v.avatar_url })
        }
      }

      const optsByPoll = {}
      for (const opt of optRows) {
        if (!optsByPoll[opt.poll_id]) optsByPoll[opt.poll_id] = []
        const pollMeta = pollRows.find(p => p.id === opt.poll_id)
        optsByPoll[opt.poll_id].push({
          id: opt.id,
          text: opt.text,
          vote_count: opt.vote_count,
          voted: myVotedSet.has(opt.id),
          voters: (pollMeta && !pollMeta.is_anonymous) ? (votersByOption[opt.id] || []) : [],
        })
      }

      const pollMap = {}
      for (const poll of pollRows) {
        pollMap[poll.id] = { ...poll, options: optsByPoll[poll.id] || [] }
      }

      messages.forEach(m => { if (m.poll_id) m.poll = pollMap[m.poll_id] || null })
    }

    // hasMore contract — split into two independent directional signals
    // so the client can paginate older and newer separately:
    //
    //   • hasMoreOlder — true if any non-deleted message exists with id
    //     strictly less than the first id in this response.
    //   • hasMoreNewer — true if any non-deleted message exists with id
    //     strictly greater than the last id in this response.
    //
    // For the directional cursor queries (before_id / after_id) the
    // `limit + 1` peek already gave us the relevant signal; we trust
    // that and report `null` for the unreplied direction so the client
    // doesn't disturb its current belief about the other side.
    //
    // For anchor and initial-load queries we compute both signals from
    // the chat's id bounds — a cheap O(log N) lookup against the PK
    // index. The legacy `hasMore` field is preserved as the OR of the
    // two for backward compatibility with consumers that haven't
    // migrated yet.
    let hasMoreOlder = hasMoreOlderOverride;
    let hasMoreNewer = hasMoreNewerOverride;
    if (hasMoreOlder === null || hasMoreNewer === null) {
      const firstId = messages[0]?.id ?? null;
      const lastId  = messages[messages.length - 1]?.id ?? null;
      if (firstId === null || lastId === null) {
        // Empty result — the chat is either empty or this slice was
        // filtered out entirely; nothing more to fetch in either dir.
        if (hasMoreOlder === null) hasMoreOlder = false;
        if (hasMoreNewer === null) hasMoreNewer = false;
      } else {
        const { rows: boundsRows } = await pool.query(
          `SELECT MIN(id) AS min_id, MAX(id) AS max_id
             FROM messages
            WHERE chat_id = $1 AND is_deleted = FALSE
              AND (sender_id = $2 OR sender_id NOT IN (SELECT blocked_id FROM user_blocks WHERE blocker_id = $2))`,
          [chatId, req.user.id]
        );
        const minId = boundsRows[0].min_id;
        const maxId = boundsRows[0].max_id;
        if (hasMoreOlder === null) hasMoreOlder = minId !== null && firstId > minId;
        if (hasMoreNewer === null) hasMoreNewer = maxId !== null && lastId  < maxId;
      }
    }
    const hasMore = hasMoreOlder || hasMoreNewer;

    return res.json({
      success: true,
      data: { messages, hasMore, hasMoreOlder, hasMoreNewer, pagination: { page, limit, total, pages: Math.ceil(total / limit) } }
    });
  } catch (err) {
    console.error('getMessages error:', err);
    return res.status(500).json({ success: false, error: 'Server error' });
  }
};

const sendMessage = async (req, res) => {
  const { chat_id, content } = req.body;
  let { reply_to_message_id } = req.body;

  // iPhone Photos defaults to HEIC — a format Android / Chrome / Firefox
  // can't render. Transcode to JPEG here so the stored file_url works
  // everywhere. Runs AFTER multer + fileSignature (so we already know
  // the bytes are a real HEIF container) but BEFORE the image size cap
  // and DB insert, so file_size/file_mime reflect the canonical JPEG.
  if (req.file && isHeic(req.file)) {
    const converted = await convertHeicToJpeg(req.file, UPLOADS_DIR);
    if (!converted) {
      const fs = require('fs');
      try { fs.unlinkSync(req.file.path); } catch { /* best-effort */ }
      return res.status(415).json({
        success: false,
        error: 'HEIC фото не удалось обработать. Попробуйте отправить ещё раз или переключите формат камеры iPhone на «Наиболее совместимый».',
      });
    }
    // Mutate req.file in place so downstream code (size cap, DB insert,
    // error-path unlink) sees the JPEG as if multer had written it.
    req.file.filename  = converted.filename;
    req.file.path      = converted.path;
    req.file.size      = converted.size;
    req.file.mimetype  = converted.mime;
    // Preserve the user's original filename's stem but swap .heic → .jpg
    // so the download button surfaces a sensible name.
    const origStem = path.basename(req.file.originalname || 'photo', path.extname(req.file.originalname || ''));
    req.file.originalname = `${origStem}.jpg`;
  }

  const file_url  = req.file ? `/uploads/${req.file.filename}` : null;
  // req.file.originalname is busboy's latin1-decoded multipart header —
  // fine for ASCII, mojibake for Cyrillic/emoji. recoverUtf8Filename
  // restores the bytes to UTF-8 so "отчёт.pdf" stays readable in the
  // chat bubble, download prompt, and media list. See utils/filename.js.
  const file_name = req.file ? recoverUtf8Filename(req.file.originalname) : null;
  const file_size = req.file ? req.file.size                   : null;
  const file_mime = req.file ? (req.file.mimetype || '')       : null;

  // Category-specific size cap — multer limit is 100 MB globally to
  // cover documents/media, but images shouldn't need more than 15 MB.
  // Oversized images waste bandwidth and rarely fit on a phone screen.
  if (file_url && file_mime && file_mime.startsWith('image/') && file_size > 15 * 1024 * 1024) {
    const fs = require('fs');
    try { fs.unlinkSync(req.file.path); } catch { /* best-effort */ }
    return res.status(413).json({ success: false, error: 'Image exceeds the 15 MB limit' });
  }

  // Intrinsic dimensions for image attachments — stored alongside the
  // URL so the client can reserve the exact aspect-ratio slot before
  // downloading the blob (kills layout shift on photo bubbles).
  // EXIF orientation 5-8 rotates the image 90°; the raw width/height
  // in metadata describe the un-rotated buffer, so we swap them to
  // reflect what the browser will actually paint. Best-effort: any
  // sharp failure (corrupt bytes, unsupported codec) falls through
  // with null dims and the client uses its default ratio.
  let file_width  = null;
  let file_height = null;
  if (file_url && file_mime && file_mime.startsWith('image/')) {
    try {
      const meta = await sharp(req.file.path).metadata();
      if (meta.width && meta.height) {
        const orient = meta.orientation || 1;
        const swap = orient >= 5 && orient <= 8;
        file_width  = swap ? meta.height : meta.width;
        file_height = swap ? meta.width  : meta.height;
      }
    } catch { /* non-fatal — leave dims null */ }
  }

  if (!chat_id || (!content?.trim() && !file_url)) {
    return res.status(400).json({ success: false, error: 'Content or attachment is required' });
  }

  if (content && content.length > 2000) {
    return res.status(400).json({ success: false, error: 'Message exceeds the 2000 character limit' });
  }

  try {
    const memberCheck = await pool.query(
      'SELECT id, is_chat_muted FROM chat_members WHERE chat_id = $1 AND user_id = $2 AND is_active = TRUE',
      [chat_id, req.user.id]
    );
    if (memberCheck.rows.length === 0) {
      return res.status(403).json({ success: false, error: 'Not a member of this chat' });
    }
    if (memberCheck.rows[0].is_chat_muted) {
      return res.status(403).json({ success: false, error: 'You are muted in this chat', code: 'CHAT_MUTED' });
    }

    // Validate reply_to belongs to the same chat
    if (reply_to_message_id) {
      const replyCheck = await pool.query(
        'SELECT id FROM messages WHERE id = $1 AND chat_id = $2 AND is_deleted = FALSE',
        [reply_to_message_id, chat_id]
      );
      if (!replyCheck.rows.length) reply_to_message_id = null;
    }

    // Single CTE: INSERT + full decoration in one round-trip.
    // Eliminates the separate decorateMessage SELECT that previously held
    // a pool connection for an extra DB round-trip on every send.
    const { rows: insRows } = await pool.query(
      `WITH ins AS (
         INSERT INTO messages
           (chat_id, sender_id, content, file_url, file_name, file_size, file_mime, file_width, file_height, reply_to_message_id)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
         RETURNING *
       )
       SELECT ins.*,
              u.full_name       AS sender_name,
              u.avatar_url      AS sender_avatar,
              rm.content        AS reply_content,
              rm.voice_url      AS reply_voice_url,
              rm.file_url       AS reply_file_url,
              ru.id             AS reply_sender_id,
              ru.full_name      AS reply_sender_name,
              fu.full_name      AS forwarded_from_user_name,
              fc.name           AS forwarded_from_channel_name
       FROM ins
       JOIN users u  ON u.id = ins.sender_id
       LEFT JOIN messages rm ON rm.id = ins.reply_to_message_id AND rm.is_deleted = FALSE
       LEFT JOIN users    ru ON ru.id = rm.sender_id
       LEFT JOIN users    fu ON fu.id = ins.forwarded_from_user_id
       LEFT JOIN channels fc ON fc.id = ins.forwarded_from_channel_id`,
      [chat_id, req.user.id, content?.trim() || null, file_url, file_name, file_size, file_mime, file_width, file_height, reply_to_message_id || null]
    );

    if (!insRows.length) throw new Error('Failed to insert message');
    const fullMessage = assembleMessage(insRows[0]);

    const io = req.app.get('io');
    if (io) {
      // Ghost-delivery check: if the recipient has blocked the sender in a DM,
      // emit only to the sender's own socket room so they see "sent" (one tick),
      // but the recipient receives no new_message or sidebar_update notification.
      const { rows: memberRows } = await pool.query(
        'SELECT user_id, muted_until FROM chat_members WHERE chat_id = $1 AND is_active = TRUE',
        [chat_id]
      );

      // Find members who have blocked the sender
      const blockerIds = new Set();
      if (memberRows.length > 1) {
        const otherIds = memberRows.map(r => r.user_id).filter(uid => uid !== req.user.id);
        if (otherIds.length > 0) {
          const { rows: blockRows } = await pool.query(
            `SELECT blocker_id FROM user_blocks
             WHERE blocker_id = ANY($1) AND blocked_id = $2`,
            [otherIds, req.user.id]
          );
          blockRows.forEach(r => blockerIds.add(r.blocker_id));
        }
      }

      const ghostDelivery = blockerIds.size > 0;

      if (ghostDelivery) {
        // Only broadcast back to the sender's room so they see the message
        io.to(`user_${req.user.id}`).emit('new_message', {
          message: fullMessage,
          sender: { id: fullMessage.sender_id, full_name: fullMessage.sender_name, avatar_url: fullMessage.sender_avatar },
        });
        // Sidebar update only for the sender
        io.to(`user_${req.user.id}`).emit('sidebar_update', {
          chat_id,
          last_message: fullMessage.content || null,
          last_message_at: fullMessage.created_at,
          sender_id: fullMessage.sender_id,
        });
      } else {
        io.to(`chat_${chat_id}`).emit('new_message', { message: fullMessage, sender: { id: fullMessage.sender_id, full_name: fullMessage.sender_name, avatar_url: fullMessage.sender_avatar } });

        for (const member of memberRows) {
          const memberMuted = member.muted_until && new Date(member.muted_until) > new Date();
          io.to(`user_${member.user_id}`).emit('sidebar_update', {
            chat_id,
            last_message: fullMessage.content || null,
            last_message_at: fullMessage.created_at,
            sender_id: fullMessage.sender_id,
            silent: !!memberMuted,
          });
        }
      }

      // ── Web Push — notify offline devices (works when app is closed) ─────
      // Load chat context once so the push title can distinguish DM vs group.
      // DM:   title = sender name, body = text          (Telegram-style)
      // Group: title = chat name,  body = "Sender: text"
      const { rows: chatInfoRows } = await pool.query(
        'SELECT name, is_dm FROM chats WHERE id = $1',
        [chat_id]
      )
      const chatInfo    = chatInfoRows[0] || { name: null, is_dm: false }
      const isDm        = !!chatInfo.is_dm
      const chatRoom    = `chat_${chat_id}`
      const onlineUsers = req.app.get('onlineUsers')
      const senderName  = fullMessage.sender_name || 'Someone'
      const preview     = fullMessage.content || '📎 Attachment'
      const pushTitle   = isDm ? senderName : (chatInfo.name || 'Group chat')
      const pushBody    = isDm ? preview : `${senderName}: ${preview}`

      for (const member of memberRows) {
        if (member.user_id === req.user.id) continue
        const memberMuted = member.muted_until && new Date(member.muted_until) > new Date()
        if (memberMuted) continue
        if (blockerIds.has(member.user_id)) continue
        // Skip push if this recipient is currently in the chat room on any
        // of their devices — they're seeing the message in real time, an
        // OS banner would just compete with the in-app notification.
        if (isUserWatchingRoom(io, onlineUsers, member.user_id, chatRoom)) continue

        sendPushToUser(member.user_id, {
          type:    'new_message',
          title:   pushTitle,
          body:    pushBody,
          tag:     `chat-${chat_id}`,  // iOS: same tag → replaces old banner
          chat_id: String(chat_id),
        })
      }
    }

    // ── Async content-safety pass ─────────────────────────────────
    // Runs after the response so the sender doesn't pay for pHash
    // compute / NSFW classification / pattern matching in the
    // round-trip latency. If anything trips the BLOCK threshold the
    // message is soft-deleted and a moderation_log row is written;
    // the sender's clients pick up the change via the existing
    // message_deleted socket event. REVIEW-level findings stay
    // visible but populate the moderator queue via safety_verdict.
    setImmediate(() => runMessageSafetyCheck(fullMessage, req.app).catch(err => {
      console.error('safety check failed:', err && err.message);
    }));

    return res.status(201).json({ success: true, data: fullMessage });
  } catch (err) {
    console.error('sendMessage error:', err);
    return res.status(500).json({ success: false, error: 'Server error' });
  }
};

// Background safety pipeline. Mounted as a free function so the
// channel-post controller can call the same function (DRY) once we
// wire the post path next.
const { runFullSafety }       = require('../utils/contentSafety');
const { writeModLog }         = require('../utils/modlog');
const safetyUploadsDir        = path.join(__dirname, '..', 'uploads');

async function runMessageSafetyCheck(msg, app) {
  if (!msg || !msg.id) return;
  const text = msg.content || '';
  let filePath = null;
  // Only image attachments are worth running through pHash + NSFW;
  // voice / docs / video notes have separate moderation workflows.
  if (msg.file_url && /\.(jpe?g|png|webp|gif)$/i.test(msg.file_url)) {
    const inside = msg.file_url.startsWith('/uploads/')
      ? msg.file_url.slice('/uploads/'.length)
      : null;
    if (inside) filePath = path.join(safetyUploadsDir, inside);
  }
  // Skip entirely when there's nothing to inspect — most chat
  // messages are short text without any media or pattern hits.
  if (!filePath && !text.trim()) return;

  const result = await runFullSafety({ filePath, text });

  await pool.query(
    `UPDATE messages
        SET image_phash       = COALESCE($1, image_phash),
            safety_verdict    = $2,
            safety_score      = $3,
            safety_checked_at = NOW()
      WHERE id = $4`,
    [result.phash, result.verdict, JSON.stringify(result), msg.id]
  );

  if (result.verdict === 'flagged_blocked') {
    const { rowCount } = await pool.query(
      'UPDATE messages SET is_deleted = TRUE, deleted_at = NOW() WHERE id = $1 AND is_deleted = FALSE',
      [msg.id]
    );
    if (rowCount > 0) {
      await writeModLog({
        actor_id: null,
        action: 'auto_block_message',
        target_type: 'message',
        target_id: msg.id,
        reason: `Auto-blocked by safety pipeline (${result.reasons.map(r => r.source).join(', ')})`,
        metadata: { verdict: result.verdict, reasons: result.reasons, hits: result.hits },
      });
      const io = app.get('io');
      if (io) {
        io.to(`chat_${msg.chat_id}`).emit('message_deleted', {
          messageId: msg.id,
          chatId: msg.chat_id,
        });
        // Notify the sender so they understand why their message
        // disappeared. A separate event channel keeps it from being
        // confused with peer-initiated deletes.
        io.to(`user_${msg.sender_id}`).emit('safety_blocked', {
          messageId: msg.id,
          chatId: msg.chat_id,
          reasons: result.reasons,
        });
      }
    }
  }
}

const forwardMessages = async (req, res) => {
  const { message_ids, post_ids, source_channel_id, target_chat_id } = req.body;

  if (!target_chat_id) {
    return res.status(400).json({ success: false, error: 'target_chat_id is required' });
  }
  if (!message_ids?.length && !post_ids?.length) {
    return res.status(400).json({ success: false, error: 'message_ids or post_ids are required' });
  }

  try {
    // Verify user is an active, non-muted member of the target chat
    const targetCheck = await pool.query(
      'SELECT id, is_chat_muted FROM chat_members WHERE chat_id = $1 AND user_id = $2 AND is_active = TRUE',
      [target_chat_id, req.user.id]
    );
    if (!targetCheck.rows.length) {
      return res.status(403).json({ success: false, error: 'Not a member of target chat' });
    }
    if (targetCheck.rows[0].is_chat_muted) {
      return res.status(403).json({ success: false, error: 'You are muted in target chat' });
    }

    // Atomic forward: every requested message/post either lands as a
    // new row in the target chat, or none do. Without a transaction,
    // a partial failure (broken connection mid-batch, FK violation on
    // one row, statement_timeout) used to leave the receiver staring
    // at a half-forwarded thread with the rest silently lost; the
    // sender never saw an error past the first successful insert.
    const createdIds = [];
    const client = await pool.connect();
    try {
      await client.query('BEGIN');

      // Forward chat messages
      if (message_ids?.length) {
        for (const msgId of message_ids) {
          const srcCheck = await client.query(
            `SELECT m.content, m.file_url, m.voice_url, m.voice_duration, m.video_note_url, m.sender_id, m.poll_id
             FROM messages m
             JOIN chat_members cm ON cm.chat_id = m.chat_id AND cm.user_id = $2
             WHERE m.id = $1 AND m.is_deleted = FALSE`,
            [msgId, req.user.id]
          );
          if (!srcCheck.rows.length) continue;
          const src = srcCheck.rows[0];

          const ins = await client.query(
            `INSERT INTO messages
               (chat_id, sender_id, content, file_url, voice_url, voice_duration, video_note_url, forwarded_from_user_id, poll_id)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
             RETURNING id`,
            [target_chat_id, req.user.id, src.content, src.file_url, src.voice_url, src.voice_duration, src.video_note_url || null, src.sender_id, src.poll_id || null]
          );
          createdIds.push(ins.rows[0].id);
        }
      }

      // Forward channel posts
      if (post_ids?.length && source_channel_id) {
        // Allow channel owner OR active subscriber
        const accessCheck = await client.query(
          `SELECT 1 FROM channels WHERE id = $1 AND created_by = $2
           UNION ALL
           SELECT 1 FROM channel_subscribers WHERE channel_id = $1 AND user_id = $2`,
          [source_channel_id, req.user.id]
        );
        if (accessCheck.rows.length) {
          for (const postId of post_ids) {
            const postCheck = await client.query(
              'SELECT content, poll_id, video_note_url, image_url FROM channel_posts WHERE id = $1 AND channel_id = $2 AND is_deleted = FALSE',
              [postId, source_channel_id]
            );
            if (!postCheck.rows.length) continue;
            const p = postCheck.rows[0];

            const ins = await client.query(
              `INSERT INTO messages (chat_id, sender_id, content, file_url, video_note_url, forwarded_from_channel_id, forwarded_from_post_id, poll_id)
               VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
               RETURNING id`,
              [target_chat_id, req.user.id, p.content, p.image_url || null, p.video_note_url || null, source_channel_id, postId, p.poll_id || null]
            );
            createdIds.push(ins.rows[0].id);
          }
        }
      }

      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }

    // Decorate every created message. decorateMessage is called once per
    // id (one SQL each) — this loop is left intentionally sequential to
    // stay inside the scope of this perf change. The wins below come
    // from collapsing the post-decorate work, not from parallelising
    // decorate itself.
    const io = req.app.get('io');
    const fullMessages = [];
    for (const id of createdIds) {
      const full = await decorateMessage(id);
      if (full) fullMessages.push(full);
    }

    // ── Batch poll lookups ────────────────────────────────────────────────
    // Forwarding N messages with polls used to fire 3 SELECTs per message
    // (poll meta, options-with-counts, my votes) — sequentially, inside
    // the emit loop. Replaced by three batched queries that resolve all
    // distinct poll IDs at once. For a typical bulk-forward of 5 polls,
    // round trips drop from 15 to 3, regardless of how many messages
    // share the same poll.
    //
    // Behaviour preserved exactly:
    //   • Messages whose poll_id has been deleted skip the .poll
    //     assignment, same as the per-message `if (pRows.length)` did.
    //   • Per-poll option order is preserved by `ORDER BY order_num, id`.
    //   • Each message gets a fresh `poll.options[].voted` flag computed
    //     from the requesting user's votes — same shape as before.
    const distinctPollIds = [
      ...new Set(fullMessages.map(m => m.poll_id).filter(Boolean)),
    ];
    const pollMetaById    = new Map();
    const pollOptionsById = new Map();
    const myVotedByPoll   = new Map();

    if (distinctPollIds.length) {
      const [
        { rows: metaRows },
        { rows: optRows },
        { rows: voteRows },
      ] = await Promise.all([
        pool.query(
          `SELECT id, question, is_anonymous, multiple_choice
             FROM polls
            WHERE id = ANY($1::int[])`,
          [distinctPollIds]
        ),
        pool.query(
          `SELECT po.poll_id, po.id, po.text, po.order_num,
                  COUNT(pv.id)::int AS vote_count
             FROM poll_options po
             LEFT JOIN poll_votes pv ON pv.option_id = po.id
            WHERE po.poll_id = ANY($1::int[])
         GROUP BY po.poll_id, po.id
         ORDER BY po.order_num, po.id`,
          [distinctPollIds]
        ),
        pool.query(
          `SELECT poll_id, option_id
             FROM poll_votes
            WHERE poll_id = ANY($1::int[]) AND user_id = $2`,
          [distinctPollIds, req.user.id]
        ),
      ]);

      for (const m of metaRows) pollMetaById.set(m.id, m);
      for (const o of optRows) {
        let arr = pollOptionsById.get(o.poll_id);
        if (!arr) { arr = []; pollOptionsById.set(o.poll_id, arr); }
        arr.push(o);
      }
      for (const v of voteRows) {
        let set = myVotedByPoll.get(v.poll_id);
        if (!set) { set = new Set(); myVotedByPoll.set(v.poll_id, set); }
        set.add(v.option_id);
      }
    }

    // Hoist fwdMembers out of the emit loop. target_chat_id is constant
    // per request, so the active-member list was redundantly re-fetched
    // for every forwarded message — N queries collapsed to 1. Skipped
    // entirely when there is no `io` (server bootstrapped without
    // socket.io) or no successfully-created messages to emit for.
    let fwdMembers = [];
    if (io && fullMessages.length) {
      const r = await pool.query(
        'SELECT user_id FROM chat_members WHERE chat_id = $1 AND is_active = TRUE',
        [target_chat_id]
      );
      fwdMembers = r.rows;
    }

    const results = [];
    for (const full of fullMessages) {
      // Attach poll data so the forwarded bubble renders immediately.
      if (full.poll_id && pollMetaById.has(full.poll_id)) {
        const pollMeta = pollMetaById.get(full.poll_id);
        const opts     = pollOptionsById.get(full.poll_id) || [];
        const myVoted  = myVotedByPoll.get(full.poll_id)   || new Set();
        full.poll = {
          ...pollMeta,
          options: opts.map(o => ({
            id: o.id, text: o.text, vote_count: o.vote_count,
            voted: myVoted.has(o.id), voters: [],
          })),
        };
      }

      results.push(full);
      if (io) {
        io.to(`chat_${target_chat_id}`).emit('new_message', {
          message: full,
          sender: { id: full.sender_id, full_name: full.sender_name, avatar_url: full.sender_avatar }
        });
        const sidebarLastMessage = full.poll_id
          ? `📊 ${full.poll?.question || 'Poll'}`
          : full.video_note_url
          ? '🎥 Видео'
          : (full.content || null);
        for (const member of fwdMembers) {
          io.to(`user_${member.user_id}`).emit('sidebar_update', {
            chat_id: target_chat_id,
            last_message: sidebarLastMessage,
            last_message_at: full.created_at,
            sender_id: full.sender_id,
          });
        }
      }
    }

    return res.status(201).json({ success: true, data: results });
  } catch (err) {
    console.error('forwardMessages error:', err);
    return res.status(500).json({ success: false, error: 'Server error' });
  }
};

const deleteMessage = async (req, res) => {
  const messageId = Number(req.params.id);
  // forEveryone=true  → hard soft-delete visible to no one (sender only)
  // forEveryone=false → hide for the requesting user only (any participant)
  const forEveryone = req.query.forEveryone === 'true';

  try {
    if (forEveryone) {
      // ── Delete for everyone ──────────────────────────────────────────────
      // Only the original sender may delete for everyone.
      const { rows } = await pool.query(
        `UPDATE messages
         SET is_deleted = TRUE, deleted_at = NOW(), deleted_by = $1
         WHERE id = $2 AND sender_id = $1 AND is_deleted = FALSE
         RETURNING id, chat_id`,
        [req.user.id, messageId]
      );
      if (!rows.length) {
        return res.status(404).json({ success: false, error: 'Message not found or not yours' });
      }
      const chatId = rows[0].chat_id;

      const { rows: lastRows } = await pool.query(
        `SELECT content, created_at FROM messages
         WHERE chat_id = $1 AND is_deleted = FALSE
         ORDER BY created_at DESC LIMIT 1`,
        [chatId]
      );
      const newLastMessage = lastRows.length ? lastRows[0] : null;

      const io = req.app.get('io');
      if (io) {
        io.to(`chat_${chatId}`).emit('message_deleted', { messageId, chatId, newLastMessage });
      }
      return res.json({ success: true });
    } else {
      // ── Delete for me only ───────────────────────────────────────────────
      // Verify the message exists and the user is a member of its chat.
      const { rows: msgRows } = await pool.query(
        `SELECT m.chat_id FROM messages m
         JOIN chat_members cm ON cm.chat_id = m.chat_id AND cm.user_id = $2
         WHERE m.id = $1 AND m.is_deleted = FALSE`,
        [messageId, req.user.id]
      );
      if (!msgRows.length) {
        return res.status(404).json({ success: false, error: 'Message not found' });
      }
      // Insert into hidden table (ignore if already hidden)
      await pool.query(
        `INSERT INTO message_hidden_for (message_id, user_id)
         VALUES ($1, $2)
         ON CONFLICT DO NOTHING`,
        [messageId, req.user.id]
      );
      return res.json({ success: true });
    }
  } catch (err) {
    console.error('deleteMessage error:', err);
    return res.status(500).json({ success: false, error: 'Server error' });
  }
};

const searchChatMessages = async (req, res) => {
  const chatId = parseInt(req.params.chatId, 10);
  const q      = (req.query.q || '').trim();
  const userId = req.user.id;

  if (!q) return res.json({ success: true, data: [] });

  try {
    const member = await pool.query(
      'SELECT 1 FROM chat_members WHERE chat_id=$1 AND user_id=$2',
      [chatId, userId]
    );
    if (!member.rows.length) return res.status(403).json({ success: false, error: 'Not a member' });

    const { rows } = await pool.query(
      `SELECT m.id, m.chat_id, m.content, m.created_at,
              u.id AS sender_id, u.full_name AS sender_name
       FROM messages m
       JOIN users u ON u.id = m.sender_id
       WHERE m.chat_id = $1
         AND m.is_deleted = FALSE
         AND m.content IS NOT NULL AND m.content <> ''
         AND m.content ILIKE $2
         AND m.id NOT IN (SELECT message_id FROM message_hidden_for WHERE user_id = $3)
       ORDER BY m.created_at DESC
       LIMIT 50`,
      [chatId, `%${q}%`, userId]
    );
    return res.json({ success: true, data: rows });
  } catch (err) {
    console.error('searchChatMessages error:', err);
    return res.status(500).json({ success: false, error: 'Server error' });
  }
};

const editMessage = async (req, res) => {
  const { messageId } = req.params;
  const { content } = req.body;
  if (!content?.trim()) return res.status(400).json({ success: false, error: 'Content is required' });
  if (content.length > 2000) return res.status(400).json({ success: false, error: 'Message exceeds 2000 character limit' });

  try {
    const msgCheck = await pool.query(
      'SELECT id, chat_id, sender_id, is_deleted, voice_url, video_note_url, poll_id FROM messages WHERE id = $1',
      [messageId]
    );
    if (!msgCheck.rows.length) return res.status(404).json({ success: false, error: 'Message not found' });
    const msg = msgCheck.rows[0];
    if (String(msg.sender_id) !== String(req.user.id)) return res.status(403).json({ success: false, error: 'Cannot edit this message' });
    if (msg.is_deleted) return res.status(400).json({ success: false, error: 'Cannot edit a deleted message' });
    if (msg.voice_url || msg.video_note_url || msg.poll_id) return res.status(400).json({ success: false, error: 'Cannot edit this message type' });

    const { rows } = await pool.query(
      `UPDATE messages SET content = $1, is_edited = TRUE, edited_at = NOW()
       WHERE id = $2 RETURNING id, chat_id, content, is_edited, edited_at`,
      [content.trim(), messageId]
    );
    const updated = rows[0];

    const io = req.app.get('io');
    if (io) {
      io.to(`chat_${updated.chat_id}`).emit('message_updated', {
        messageId: updated.id,
        content: updated.content,
        is_edited: true,
      });
    }

    return res.json({ success: true, data: updated });
  } catch (err) {
    console.error('editMessage error:', err);
    return res.status(500).json({ success: false, error: 'Server error' });
  }
};

// Distinct date keys (YYYY-MM-DD) for every visible message in `chatId`,
// bucketed by the requesting user's local timezone so the calendar's
// "has messages" markers line up with their day boundaries instead of
// UTC's. Same auth/security filter as getMessages: blocked-sender +
// per-user-hidden + soft-delete are all applied so the calendar can't
// reveal days that the user wouldn't see in the message list.
const getActiveDays = async (req, res) => {
  const { chatId } = req.params;
  // IANA name from the client (`Intl.DateTimeFormat().resolvedOptions().timeZone`).
  // Fall back to UTC if missing or rejected by Postgres' AT TIME ZONE.
  const tzRaw = (req.query.tz || 'UTC').toString();
  // Allowlist: IANA tz names are letters/digits/_/+/-/. and a single slash;
  // anything else is rejected to keep the param away from SQL surprises.
  const tz = /^[A-Za-z0-9_+\-./]{1,64}$/.test(tzRaw) ? tzRaw : 'UTC';

  try {
    const memberCheck = await pool.query(
      'SELECT id FROM chat_members WHERE chat_id = $1 AND user_id = $2',
      [chatId, req.user.id]
    );
    if (memberCheck.rows.length === 0) {
      return res.status(403).json({ success: false, error: 'Not a member of this chat' });
    }

    // GROUP BY date + MIN(id) gives the chronological first message id of
    // each day in one round trip — the calendar uses it as the anchor for
    // jumpToMessage when the user taps a day cell, so days outside the
    // loaded slice still scroll there correctly.
    const result = await pool.query(
      `SELECT TO_CHAR(m.created_at AT TIME ZONE $3, 'YYYY-MM-DD') AS date_key,
              MIN(m.id) AS first_id
         FROM messages m
        WHERE m.chat_id = $1
          AND m.is_deleted = FALSE
          AND m.id NOT IN (SELECT message_id FROM message_hidden_for WHERE user_id = $2)
          AND (m.sender_id = $2 OR m.sender_id NOT IN (SELECT blocked_id FROM user_blocks WHERE blocker_id = $2))
        GROUP BY date_key
        ORDER BY date_key`,
      [chatId, req.user.id, tz]
    );

    res.json({
      success: true,
      data: {
        days: result.rows.map(r => ({ day: r.date_key, first_id: r.first_id })),
      },
    });
  } catch (err) {
    console.error('getActiveDays error:', err);
    res.status(500).json({ success: false, error: 'Failed to load active days' });
  }
};

module.exports = { getMessages, getActiveDays, sendMessage, deleteMessage, forwardMessages, searchChatMessages, editMessage };
