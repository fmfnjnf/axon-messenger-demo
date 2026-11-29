const pool = require('../db');

// Returns all chats for the current user.
// Side-effect: idempotently creates the Saved Messages self-chat on first call.
// Saved Messages is always first (ORDER BY is_self_chat DESC).
// DM chats show the other member's name/avatar as display_name/display_photo.
const getChats = async (req, res) => {
  const userId = req.user.id;

  try {
    // Idempotent upsert: ensure Saved Messages exists for this user
    const savedIns = await pool.query(
      `INSERT INTO chats (name, is_self_chat, owner_user_id, created_by)
       SELECT 'Saved Messages', TRUE, $1, $1
       WHERE NOT EXISTS (
         SELECT 1 FROM chats WHERE is_self_chat = TRUE AND owner_user_id = $1
       )
       RETURNING id`,
      [userId]
    );
    if (savedIns.rows.length > 0) {
      await pool.query(
        'INSERT INTO chat_members (chat_id, user_id) VALUES ($1, $2) ON CONFLICT DO NOTHING',
        [savedIns.rows[0].id, userId]
      );
    }

    const result = await pool.query(
      `SELECT
         c.id,
         c.name,
         c.description,
         c.photo_url,
         c.created_at,
         c.created_by,
         c.is_self_chat,
         c.is_dm,
         c.is_private,
         c.owner_user_id,
         CASE
           WHEN c.is_self_chat THEN 'Saved Messages'
           WHEN c.is_dm        THEN COALESCE(dm.full_name, c.name)
           ELSE c.name
         END AS display_name,
         CASE
           WHEN c.is_dm THEN dm.avatar_url
           ELSE c.photo_url
         END AS display_photo,
         dm.username AS dm_partner_username,
         COALESCE(m.content, CASE WHEN m.video_note_url IS NOT NULL THEN '🎥 Видео' END, CASE WHEN m.poll_id IS NOT NULL THEN '📊 Опрос' END, CASE WHEN m.voice_url IS NOT NULL THEN '🎙 Голосовое' END) AS last_message,
         m.created_at AS last_message_at,
         (SELECT COUNT(*) FROM messages msg
          WHERE msg.chat_id = c.id
            AND msg.sender_id != $1
            AND msg.created_at > cm.last_read_at
         ) AS unread_count,
         (SELECT COUNT(*)::int FROM chat_members cm2
          WHERE cm2.chat_id = c.id AND cm2.is_active = TRUE
         ) AS member_count,
         cm.is_chat_muted  AS my_is_chat_muted,
         cm.muted_until    AS my_muted_until,
         -- pin_order now lives in the polymorphic user_pins table
         -- (migration 032) so chats and channels share one ordering
         -- space. A missing row means "unpinned" → COALESCE to 0.
         COALESCE(up.pin_order, 0) AS pin_order
       FROM chats c
       -- Only show chats where the current user has an ACTIVE membership
       JOIN chat_members cm ON cm.chat_id = c.id AND cm.user_id = $1 AND cm.is_active = TRUE
       LEFT JOIN user_pins up
         ON up.user_id = $1 AND up.kind = 'chat' AND up.target_id = c.id
       LEFT JOIN LATERAL (
         SELECT content, created_at, poll_id, video_note_url, voice_url FROM messages
         WHERE chat_id = c.id AND is_deleted = FALSE
         ORDER BY created_at DESC LIMIT 1
       ) m ON true
       LEFT JOIN polls lp ON lp.id = m.poll_id
       LEFT JOIN LATERAL (
         -- For DMs, surface the other person regardless of their active status
         SELECT u.full_name, u.avatar_url, u.username
         FROM chat_members cm2
         JOIN users u ON u.id = cm2.user_id
         WHERE cm2.chat_id = c.id AND cm2.user_id != $1
         LIMIT 1
       ) dm ON c.is_dm = TRUE
       -- Ordering layers:
       --   1. Saved Messages is always on top (implicit user-pin).
       --   2. Pinned chats come next, sorted by pin_order DESC so the
       --      most recently pinned sits highest.
       --   3. Everything else falls back to last-activity DESC.
       ORDER BY c.is_self_chat DESC,
                COALESCE(up.pin_order, 0) DESC,
                COALESCE(m.created_at, c.created_at) DESC`,
      [userId]
    );

    return res.json({ success: true, data: result.rows });
  } catch (err) {
    console.error('getChats error:', err);
    return res.status(500).json({ success: false, error: 'Server error' });
  }
};

const createChat = async (req, res) => {
  const { name, description, member_ids, is_private } = req.body;

  if (!name) {
    return res.status(400).json({ success: false, error: 'Chat name is required' });
  }

  // Rate limit: max 5 groups per 24 hours per user
  try {
    const countResult = await pool.query(
      `SELECT COUNT(*) FROM chats
       WHERE created_by = $1 AND is_dm = FALSE AND is_self_chat = FALSE
         AND created_at > NOW() - INTERVAL '24 hours'`,
      [req.user.id]
    );
    if (parseInt(countResult.rows[0].count) >= 5) {
      return res.status(429).json({ success: false, error: 'Слишком много групп. Отдохните!' });
    }

    // Cooldown: min 2 minutes between group creations
    const lastResult = await pool.query(
      `SELECT created_at FROM chats
       WHERE created_by = $1 AND is_dm = FALSE AND is_self_chat = FALSE
       ORDER BY created_at DESC LIMIT 1`,
      [req.user.id]
    );
    if (lastResult.rows.length > 0) {
      const elapsedSec = (Date.now() - new Date(lastResult.rows[0].created_at).getTime()) / 1000;
      if (elapsedSec < 120) {
        return res.status(429).json({ success: false, error: 'Слишком много групп. Отдохните!' });
      }
    }
  } catch (err) {
    console.error('createChat rate-limit check error:', err);
    return res.status(500).json({ success: false, error: 'Server error' });
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const chatResult = await client.query(
      'INSERT INTO chats (name, description, created_by, is_private) VALUES ($1, $2, $3, $4) RETURNING *',
      [name, description || null, req.user.id, is_private === true]
    );
    const chat = chatResult.rows[0];

    await client.query(
      'INSERT INTO chat_members (chat_id, user_id) VALUES ($1, $2)',
      [chat.id, req.user.id]
    );

    if (member_ids && member_ids.length > 0) {
      for (const uid of member_ids) {
        if (uid !== req.user.id) {
          await client.query(
            'INSERT INTO chat_members (chat_id, user_id) VALUES ($1, $2) ON CONFLICT DO NOTHING',
            [chat.id, uid]
          );
        }
      }
    }

    await client.query('COMMIT');
    return res.status(201).json({ success: true, data: chat });
  } catch (err) {
    await client.query('ROLLBACK');
    console.error('createChat error:', err);
    return res.status(500).json({ success: false, error: 'Server error' });
  } finally {
    client.release();
  }
};

const getChatById = async (req, res) => {
  const { id } = req.params;

  try {
    // Require an ACTIVE membership so a user who soft-left a DM cannot
    // re-enter the chat via a direct URL without going through startDm first.
    const chatResult = await pool.query(
      `SELECT c.* FROM chats c
       JOIN chat_members cm ON cm.chat_id = c.id
         AND cm.user_id = $1
         AND cm.is_active = TRUE
       WHERE c.id = $2`,
      [req.user.id, id]
    );

    if (chatResult.rows.length === 0) {
      return res.status(404).json({ success: false, error: 'Chat not found' });
    }

    // Return only active members so the UI member list stays accurate.
    const membersResult = await pool.query(
      `SELECT u.id, u.full_name, u.email, u.avatar_url, u.username
       FROM users u
       JOIN chat_members cm ON cm.user_id = u.id
       WHERE cm.chat_id = $1 AND cm.is_active = TRUE`,
      [id]
    );

    const chat = chatResult.rows[0];
    chat.members = membersResult.rows;

    return res.json({ success: true, data: chat });
  } catch (err) {
    console.error('getChatById error:', err);
    return res.status(500).json({ success: false, error: 'Server error' });
  }
};

const updateChat = async (req, res) => {
  const { id } = req.params;
  const { name, description, photo_url, is_private } = req.body;

  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    // Fetch current state to detect privacy change
    const current = await client.query(
      'SELECT is_private FROM chats WHERE id = $1 AND created_by = $2',
      [id, req.user.id]
    );
    if (current.rows.length === 0) {
      await client.query('ROLLBACK');
      return res.status(404).json({ success: false, error: 'Chat not found or unauthorized' });
    }

    const privacyChanged = is_private !== undefined && current.rows[0].is_private !== is_private;

    let result;
    if (is_private !== undefined) {
      result = await client.query(
        `UPDATE chats
         SET name        = COALESCE($1, name),
             description = COALESCE($2, description),
             photo_url   = COALESCE($3, photo_url),
             is_private  = $6
         WHERE id = $4 AND created_by = $5
         RETURNING *`,
        [name, description, photo_url, id, req.user.id, is_private]
      );
    } else {
      result = await client.query(
        `UPDATE chats
         SET name        = COALESCE($1, name),
             description = COALESCE($2, description),
             photo_url   = COALESCE($3, photo_url)
         WHERE id = $4 AND created_by = $5
         RETURNING *`,
        [name, description, photo_url, id, req.user.id]
      );
    }

    if (result.rows.length === 0) {
      await client.query('ROLLBACK');
      return res.status(404).json({ success: false, error: 'Chat not found or unauthorized' });
    }

    // Insert a system message when privacy setting changes
    if (privacyChanged) {
      const content = is_private
        ? '🔒 Группа стала приватной — добавлять участников может только администратор.'
        : '🔓 Группа стала публичной — добавлять участников могут все.';
      const msgResult = await client.query(
        'INSERT INTO messages (chat_id, sender_id, content) VALUES ($1, $2, $3) RETURNING id',
        [id, req.user.id, content]
      );

      // Emit the system message so online members see it instantly
      const io = req.app.get('io');
      if (io) {
        const msgRow = await client.query(
          `SELECT m.*, u.full_name AS sender_name, u.avatar_url AS sender_avatar
           FROM messages m JOIN users u ON u.id = m.sender_id
           WHERE m.id = $1`,
          [msgResult.rows[0].id]
        );
        if (msgRow.rows.length) {
          io.to(`chat_${id}`).emit('new_message', { ...msgRow.rows[0], reactions: [] });
        }
        io.to(`chat_${id}`).emit('privacy_changed', { chatId: id, is_private });
      }
    }

    await client.query('COMMIT');
    return res.json({ success: true, data: result.rows[0] });
  } catch (err) {
    await client.query('ROLLBACK');
    console.error('updateChat error:', err);
    return res.status(500).json({ success: false, error: 'Server error' });
  } finally {
    client.release();
  }
};

const addMember = async (req, res) => {
  const { id } = req.params;
  const { user_id } = req.body;

  try {
    // Verify requester is an active member
    const memberCheck = await pool.query(
      'SELECT 1 FROM chat_members WHERE chat_id = $1 AND user_id = $2 AND is_active = TRUE',
      [id, req.user.id]
    );
    if (!memberCheck.rows.length) {
      return res.status(403).json({ success: false, error: 'Not a member of this chat' });
    }

    // Enforce privacy: only owner can add in private groups
    const chatResult = await pool.query(
      'SELECT created_by, is_private FROM chats WHERE id = $1',
      [id]
    );
    if (!chatResult.rows.length) {
      return res.status(404).json({ success: false, error: 'Chat not found' });
    }
    const chat = chatResult.rows[0];
    if (chat.is_private && chat.created_by !== req.user.id) {
      return res.status(403).json({ success: false, error: 'Only the owner can add members to a private group' });
    }

    await pool.query(
      'INSERT INTO chat_members (chat_id, user_id) VALUES ($1, $2) ON CONFLICT DO NOTHING',
      [id, user_id]
    );

    const io = req.app.get('io');
    if (io) io.to(`chat_${id}`).emit('member_added', { chatId: id, userId: user_id });

    return res.json({ success: true, data: { message: 'Member added' } });
  } catch (err) {
    console.error('addMember error:', err);
    return res.status(500).json({ success: false, error: 'Server error' });
  }
};

const leaveChat = async (req, res) => {
  const { id } = req.params;
  const userId = req.user.id;

  try {
    const chatResult = await pool.query(
      'SELECT is_self_chat, is_dm FROM chats WHERE id = $1',
      [id]
    );
    if (chatResult.rows[0]?.is_self_chat) {
      return res.status(403).json({ success: false, error: 'Cannot leave Saved Messages' });
    }

    const membership = await pool.query(
      'SELECT 1 FROM chat_members WHERE chat_id = $1 AND user_id = $2 AND is_active = TRUE',
      [id, userId]
    );
    if (membership.rows.length === 0) {
      return res.status(403).json({ success: false, error: 'Not a member of this chat' });
    }

    if (chatResult.rows[0]?.is_dm) {
      // DM chats: soft-delete so the conversation persists and can be rejoined.
      await pool.query(
        'UPDATE chat_members SET is_active = FALSE, left_at = NOW() WHERE chat_id = $1 AND user_id = $2',
        [id, userId]
      );
    } else {
      // Group chats: hard-delete membership, notify remaining members
      await pool.query(
        'DELETE FROM chat_members WHERE chat_id = $1 AND user_id = $2',
        [id, userId]
      );
      const io = req.app.get('io');
      io.to(`chat_${id}`).emit('user_left', { chatId: id, userId });
    }

    return res.json({ success: true });
  } catch (err) {
    console.error('leaveChat error:', err);
    return res.status(500).json({ success: false, error: 'Server error' });
  }
};

const deleteChat = async (req, res) => {
  const { id } = req.params;
  const userId = req.user.id;

  const client = await pool.connect();
  try {
    const chatResult = await client.query(
      'SELECT created_by, is_self_chat, is_dm FROM chats WHERE id = $1',
      [id]
    );
    if (chatResult.rows.length === 0) {
      return res.status(404).json({ success: false, error: 'Chat not found' });
    }
    if (chatResult.rows[0].is_self_chat) {
      return res.status(403).json({ success: false, error: 'Cannot delete Saved Messages' });
    }
    const memberCheck = await client.query(
      'SELECT id FROM chat_members WHERE chat_id = $1 AND user_id = $2',
      [id, userId]
    );
    if (memberCheck.rows.length === 0) {
      return res.status(403).json({ success: false, error: 'Not a member of this chat' });
    }
    if (!chatResult.rows[0].is_dm && Number(chatResult.rows[0].created_by) !== Number(userId)) {
      return res.status(403).json({ success: false, error: 'Only the owner can delete this chat' });
    }

    // Capture member list BEFORE deleting so we can notify each device personally
    const { rows: memberRows } = await client.query(
      'SELECT user_id FROM chat_members WHERE chat_id = $1',
      [id]
    );

    const io = req.app.get('io');
    // Emit to the chat room AND each member's personal room so background/
    // non-joined sockets still receive the event before records are purged.
    io.to(`chat_${id}`).emit('chat_deleted', { chatId: id });
    for (const member of memberRows) {
      io.to(`user_${member.user_id}`).emit('chat_deleted', { chatId: id });
    }

    await client.query('BEGIN');
    await client.query('DELETE FROM messages      WHERE chat_id = $1', [id]);
    await client.query('DELETE FROM chat_members  WHERE chat_id = $1', [id]);
    await client.query('DELETE FROM chats         WHERE id      = $1', [id]);
    await client.query('COMMIT');

    return res.json({ success: true });
  } catch (err) {
    await client.query('ROLLBACK');
    console.error('deleteChat error:', err);
    return res.status(500).json({ success: false, error: 'Server error' });
  } finally {
    client.release();
  }
};

// GET /api/chats/saved  — get (or create) the Saved Messages self-chat
const getSavedMessages = async (req, res) => {
  const userId = req.user.id;
  const client = await pool.connect();
  try {
    const existing = await client.query(
      'SELECT * FROM chats WHERE is_self_chat = TRUE AND owner_user_id = $1',
      [userId]
    );
    if (existing.rows.length > 0) {
      return res.json({ success: true, data: existing.rows[0] });
    }

    await client.query('BEGIN');
    const ins = await client.query(
      `INSERT INTO chats (name, is_self_chat, owner_user_id, created_by)
       VALUES ('Saved Messages', TRUE, $1, $1) RETURNING *`,
      [userId]
    );
    const chat = ins.rows[0];
    await client.query(
      'INSERT INTO chat_members (chat_id, user_id) VALUES ($1, $2)',
      [chat.id, userId]
    );
    await client.query('COMMIT');
    return res.status(201).json({ success: true, data: chat });
  } catch (err) {
    await client.query('ROLLBACK');
    console.error('getSavedMessages error:', err);
    return res.status(500).json({ success: false, error: 'Server error' });
  } finally {
    client.release();
  }
};

// POST /api/chats/dm/:userId  — find or create a 2-person DM chat
//
// Telegram/Discord semantics:
//   • ONE persistent DM per user pair, forever.
//   • If the current user previously left (soft-deleted), their membership is
//     reactivated so they rejoin the same chat without losing history.
//   • A DB-level unique index on (dm_user1_id, dm_user2_id) is the final
//     safeguard against duplicates (see migration 002).
const startDm = async (req, res) => {
  const targetId = parseInt(req.params.userId, 10);
  const myId = req.user.id;

  if (targetId === myId) {
    return res.status(400).json({ success: false, error: 'Use Saved Messages to message yourself' });
  }

  // Deterministic ordering: smaller id is always user1, larger is user2.
  // This makes the lookup and the unique constraint order-independent.
  const uid1 = Math.min(myId, targetId);
  const uid2 = Math.max(myId, targetId);

  const client = await pool.connect();
  try {
    const targetResult = await client.query(
      'SELECT id, full_name FROM users WHERE id = $1',
      [targetId]
    );
    if (targetResult.rows.length === 0) {
      return res.status(404).json({ success: false, error: 'User not found' });
    }

    // ── Look up the one canonical DM for this pair ──────────────────────────
    // Uses the deterministic dm_user1_id / dm_user2_id columns populated by
    // migration 002, so membership state is irrelevant for the lookup itself.
    const existing = await client.query(
      'SELECT id FROM chats WHERE is_dm = TRUE AND dm_user1_id = $1 AND dm_user2_id = $2',
      [uid1, uid2]
    );

    if (existing.rows.length > 0) {
      const chatId = existing.rows[0].id;

      // Reactivate the current user's membership if they had previously left.
      // ON CONFLICT handles the case where they are already an active member.
      await client.query(
        `INSERT INTO chat_members (chat_id, user_id, is_active)
         VALUES ($1, $2, TRUE)
         ON CONFLICT (chat_id, user_id)
         DO UPDATE SET is_active = TRUE, left_at = NULL`,
        [chatId, myId]
      );

      return res.json({ success: true, data: { id: chatId } });
    }

    // ── No DM exists yet — create one ──────────────────────────────────────
    await client.query('BEGIN');
    const chatResult = await client.query(
      `INSERT INTO chats (name, is_dm, created_by, dm_user1_id, dm_user2_id)
       VALUES ($1, TRUE, $2, $3, $4)
       RETURNING *`,
      [targetResult.rows[0].full_name, myId, uid1, uid2]
    );
    const chat = chatResult.rows[0];

    await client.query(
      'INSERT INTO chat_members (chat_id, user_id, is_active) VALUES ($1, $2, TRUE)',
      [chat.id, myId]
    );
    await client.query(
      'INSERT INTO chat_members (chat_id, user_id, is_active) VALUES ($1, $2, TRUE)',
      [chat.id, targetId]
    );
    await client.query('COMMIT');

    return res.status(201).json({ success: true, data: chat });
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    console.error('startDm error:', err);
    return res.status(500).json({ success: false, error: 'Server error' });
  } finally {
    client.release();
  }
};

/**
 * GET /api/chats/:id/block-status
 * Returns the mutual block state between the current user and the DM partner.
 * Only meaningful for DM chats; returns false/false for group chats.
 */
const getBlockStatus = async (req, res) => {
  const { id } = req.params;
  const myId = req.user.id;

  try {
    // Verify membership
    const chatResult = await pool.query(
      `SELECT c.is_dm FROM chats c
       JOIN chat_members cm ON cm.chat_id = c.id AND cm.user_id = $1
       WHERE c.id = $2`,
      [myId, id]
    );
    if (!chatResult.rows.length) {
      return res.status(404).json({ success: false, error: 'Chat not found' });
    }

    if (!chatResult.rows[0].is_dm) {
      return res.json({ success: true, data: { i_blocked_them: false, they_blocked_me: false, other_user_id: null } });
    }

    // Get the other user in this DM
    const otherResult = await pool.query(
      `SELECT user_id FROM chat_members WHERE chat_id = $1 AND user_id != $2 LIMIT 1`,
      [id, myId]
    );
    if (!otherResult.rows.length) {
      return res.json({ success: true, data: { i_blocked_them: false, they_blocked_me: false, other_user_id: null } });
    }
    const otherId = otherResult.rows[0].user_id;

    // Check both directions
    const { rows: blockRows } = await pool.query(
      `SELECT blocker_id, blocked_id FROM user_blocks
       WHERE (blocker_id = $1 AND blocked_id = $2)
          OR (blocker_id = $2 AND blocked_id = $1)`,
      [myId, otherId]
    );

    let iBlockedThem  = false;
    let theyBlockedMe = false;
    for (const row of blockRows) {
      if (row.blocker_id === myId)    iBlockedThem  = true;
      if (row.blocker_id === otherId) theyBlockedMe = true;
    }

    return res.json({ success: true, data: { i_blocked_them: iBlockedThem, they_blocked_me: theyBlockedMe, other_user_id: otherId } });
  } catch (err) {
    console.error('getBlockStatus error:', err);
    return res.status(500).json({ success: false, error: 'Server error' });
  }
};

// ── Shared Media — /api/chats/:id/media?type=photo|file|link ────────────────
// Mirrors getChannelMedia's response shape so the client MediaGrid/LinksList
// components can render both sources without branching. Results are filtered
// through message_hidden_for so "Delete for me" stays hidden here too.
//
// `photo` — images + videos + video notes. file_mime gates the split so
//           an .xlsx or .pdf can't leak into the media grid.
// `file`  — every NON-media attachment (docs, archives, audio uploads).
//           Legacy rows with null mime are treated as images (back-compat
//           with pre-file_mime uploads) and stay in the photo tab.
// `link`  — scraped URLs from message content.
const CHAT_URL_REGEX = /(https?:\/\/[^\s<>"']+)/gi;

const getChatMedia = async (req, res) => {
  const { id } = req.params;
  const userId = req.user.id;
  const type   = (req.query.type || 'photo').toString().toLowerCase();
  const limit  = Math.min(Math.max(parseInt(req.query.limit, 10) || 30, 1), 60);
  const cursor = req.query.cursor ? parseInt(req.query.cursor, 10) : null;

  if (!['photo', 'file', 'link'].includes(type)) {
    return res.status(400).json({ success: false, error: 'Invalid type (photo|file|link)' });
  }

  try {
    const memberCheck = await pool.query(
      'SELECT 1 FROM chat_members WHERE chat_id = $1 AND user_id = $2',
      [id, userId]
    );
    if (!memberCheck.rows.length) {
      return res.status(403).json({ success: false, error: 'Not a member of this chat' });
    }

    const params = [id, userId];
    let where = `WHERE m.chat_id = $1 AND m.is_deleted = FALSE
                 AND NOT EXISTS (
                   SELECT 1 FROM message_hidden_for
                   WHERE message_id = m.id AND user_id = $2
                 )`;
    let selectCols;

    if (type === 'photo') {
      // Image OR video upload OR video-note circle. Null-mime legacy
      // rows stay here (they predate file_mime and were image-only).
      where += ` AND (
        m.video_note_url IS NOT NULL
        OR (m.file_url IS NOT NULL AND (
          m.file_mime ILIKE 'image/%'
          OR m.file_mime ILIKE 'video/%'
          OR m.file_mime IS NULL
        ))
      )`;
      selectCols = 'm.id, m.created_at, m.file_url, m.file_mime, m.file_width, m.file_height, m.video_note_url';
    } else if (type === 'file') {
      // Anything attached that ISN'T image / video / video-note —
      // documents, archives, audio uploads, etc. Null-mime intentionally
      // excluded: those are legacy image-only rows, pinned to photo tab.
      where += ` AND m.file_url IS NOT NULL
                 AND m.file_mime IS NOT NULL
                 AND m.file_mime NOT ILIKE 'image/%'
                 AND m.file_mime NOT ILIKE 'video/%'`;
      selectCols = 'm.id, m.created_at, m.file_url, m.file_name, m.file_size, m.file_mime';
    } else {
      where += " AND m.content ~* 'https?://'";
      selectCols = 'm.id, m.created_at, m.content';
    }

    if (cursor) {
      params.push(cursor);
      where += ` AND m.id < $${params.length}`;
    }
    params.push(limit + 1);

    const { rows } = await pool.query(
      `SELECT ${selectCols}
       FROM messages m
       ${where}
       ORDER BY m.id DESC
       LIMIT $${params.length}`,
      params
    );
    const hasMore    = rows.length > limit;
    const page       = hasMore ? rows.slice(0, limit) : rows;
    const nextCursor = hasMore && page.length ? page[page.length - 1].id : null;

    if (type === 'link') {
      const out = [];
      for (const row of page) {
        if (!row.content) continue;
        CHAT_URL_REGEX.lastIndex = 0;
        const matches = row.content.match(CHAT_URL_REGEX) || [];
        for (const raw of matches) {
          const url = raw.replace(/[.,!?;:'")\]>]+$/, '');
          out.push({
            id:         `${row.id}-${out.length}`,
            message_id: row.id,
            created_at: row.created_at,
            url,
          });
        }
      }
      return res.json({ success: true, data: out, nextCursor });
    }

    if (type === 'file') {
      return res.json({
        success: true,
        data: page.map(r => ({
          id:         r.id,
          message_id: r.id,
          created_at: r.created_at,
          // Field names match mediaModalShared FilesList render contract
          // (`file.name`, `file.size_bytes`). `url` is the auth-gated
          // relative path — the client routes it through /api/files for
          // a proper Content-Disposition download.
          name:       r.file_name,
          size_bytes: r.file_size,
          mime:       r.file_mime,
          url:        r.file_url,
        })),
        nextCursor,
      });
    }

    // type === 'photo'
    return res.json({
      success: true,
      data: page.map(r => ({
        id:             r.id,
        message_id:     r.id,
        created_at:     r.created_at,
        // messages.file_url is aliased to image_url so the shared client
        // component can read the same field name it uses for channel media.
        image_url:      r.file_url,
        video_note_url: r.video_note_url,
        // Passing file_mime through lets the client distinguish a video
        // upload (poster + play button) from a still image in the grid.
        file_mime:      r.file_mime,
        file_width:     r.file_width,
        file_height:    r.file_height,
      })),
      nextCursor,
    });
  } catch (err) {
    console.error('getChatMedia error:', err);
    return res.status(500).json({ success: false, error: 'Server error' });
  }
};

// ── Clear chat history — per-user hide via message_hidden_for ──────────────
// Telegram-style semantics: only the acting user loses their view of the
// history. Other participants still see their copies. Future messages keep
// flowing in because we only hide rows that exist now.
const clearChatHistory = async (req, res) => {
  const { id } = req.params;
  const userId = req.user.id;
  try {
    const memberCheck = await pool.query(
      'SELECT 1 FROM chat_members WHERE chat_id = $1 AND user_id = $2',
      [id, userId]
    );
    if (!memberCheck.rows.length) {
      return res.status(403).json({ success: false, error: 'Not a member of this chat' });
    }

    await pool.query(
      `INSERT INTO message_hidden_for (message_id, user_id)
         SELECT id, $2 FROM messages
         WHERE chat_id = $1 AND is_deleted = FALSE
       ON CONFLICT DO NOTHING`,
      [id, userId]
    );
    return res.json({ success: true });
  } catch (err) {
    console.error('clearChatHistory error:', err);
    return res.status(500).json({ success: false, error: 'Server error' });
  }
};

// Pin management moved to controllers/userPinController.js as part of
// migration 032 (unified chat+channel pins via user_pins). This file
// used to define pinChat/unpinChat/reorderPins here; the polymorphic
// endpoints live at /api/pins/* now.

module.exports = {
  getChats,
  createChat,
  getChatById,
  updateChat,
  addMember,
  leaveChat,
  deleteChat,
  getSavedMessages,
  startDm,
  getBlockStatus,
  getChatMedia,
  clearChatHistory,
};
