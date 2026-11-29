const path = require('path');
const pool = require('../db');
const { fetchReactions } = require('./reactionController');
const { sendPushToUser } = require('../utils/webpush');
const { ensureChatExists } = require('./channelChatController');
const { runFullSafety } = require('../utils/contentSafety');
const { writeModLog }   = require('../utils/modlog');

// ── Visibility helper ──────────────────────────────────────────────────
// Shared gate for read-only channel endpoints. For public channels this
// short-circuits (visible=true). For private channels the caller must
// be the owner, a moderator, or an active subscriber — otherwise we
// return { visible: false } and the endpoint responds 404 (deliberately
// indistinguishable from a non-existent channel to avoid leaking IDs).
async function loadChannelAccess(channelId, userId) {
  const { rows } = await pool.query(
    `SELECT c.is_private, c.created_by,
            EXISTS(SELECT 1 FROM channel_subscribers
                   WHERE channel_id = c.id AND user_id = $2) AS is_subscriber,
            EXISTS(SELECT 1 FROM channel_moderators
                   WHERE channel_id = c.id AND user_id = $2) AS is_moderator
     FROM channels c
     WHERE c.id = $1`,
    [channelId, userId]
  );
  if (!rows.length) return { exists: false, visible: false };
  const r = rows[0];
  const is_owner = Number(r.created_by) === Number(userId);
  const visible  = !r.is_private || is_owner || r.is_subscriber || r.is_moderator;
  return {
    exists: true,
    visible,
    is_owner,
    is_subscriber: !!r.is_subscriber,
    is_moderator:  !!r.is_moderator,
    is_private:    !!r.is_private,
  };
}

const createChannel = async (req, res) => {
  const { name, username, description } = req.body;
  if (!name || !username)
    return res.status(400).json({ success: false, error: 'name and username are required' });
  if (!/^[a-z0-9_]{3,32}$/.test(username))
    return res.status(400).json({ success: false, error: 'Username: 3–32 chars, lowercase letters, numbers, underscores only' });

  // Rate limit: max 3 channels per 24 hours per user
  try {
    const countResult = await pool.query(
      `SELECT COUNT(*) FROM channels WHERE created_by = $1 AND created_at > NOW() - INTERVAL '24 hours'`,
      [req.user.id]
    );
    if (parseInt(countResult.rows[0].count) >= 3) {
      return res.status(429).json({ success: false, error: 'Too many channels. Please wait.' });
    }

    // Cooldown: min 5 minutes between channel creations
    const lastResult = await pool.query(
      `SELECT created_at FROM channels WHERE created_by = $1 ORDER BY created_at DESC LIMIT 1`,
      [req.user.id]
    );
    if (lastResult.rows.length > 0) {
      const elapsedSec = (Date.now() - new Date(lastResult.rows[0].created_at).getTime()) / 1000;
      if (elapsedSec < 300) {
        return res.status(429).json({ success: false, error: 'Too many channels. Please wait.' });
      }
    }
  } catch (err) {
    console.error('createChannel rate-limit check error:', err);
    return res.status(500).json({ success: false, error: 'Server error' });
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const channelResult = await client.query(
      'INSERT INTO channels (name, username, description, created_by) VALUES ($1, $2, $3, $4) RETURNING *',
      [name.trim(), username, description?.trim() || null, req.user.id]
    );
    const channel = channelResult.rows[0];
    await client.query(
      'INSERT INTO channel_subscribers (channel_id, user_id) VALUES ($1, $2)',
      [channel.id, req.user.id]
    );
    // Create associated channel chat and add owner as first member
    await client.query(
      'INSERT INTO channel_chats (channel_id) VALUES ($1) ON CONFLICT DO NOTHING',
      [channel.id]
    );
    const chatRes = await client.query(
      'SELECT id FROM channel_chats WHERE channel_id = $1',
      [channel.id]
    );
    if (chatRes.rows.length) {
      await client.query(
        'INSERT INTO channel_chat_members (chat_id, user_id) VALUES ($1, $2) ON CONFLICT DO NOTHING',
        [chatRes.rows[0].id, req.user.id]
      );
    }
    await client.query('COMMIT');
    return res.status(201).json({ success: true, data: { ...channel, subscriber_count: 1, is_subscribed: true } });
  } catch (err) {
    await client.query('ROLLBACK');
    if (err.code === '23505')
      return res.status(400).json({ success: false, error: 'Username already taken' });
    console.error('createChannel error:', err);
    return res.status(500).json({ success: false, error: 'Server error' });
  } finally {
    client.release();
  }
};

// Returns every channel the current user subscribes to, plus the
// last post's timestamp and preview so the unified dialog list on the
// client can sort and render without a second round-trip.
//
// The LATERAL subquery pulls the single newest non-deleted post; the
// outer ORDER BY falls back to the channel's created_at for channels
// with no posts yet so they don't sink to the bottom of the list.
const getMyChannels = async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT c.*,
              COUNT(cs2.user_id)::int       AS subscriber_count,
              true                          AS is_subscribed,
              cs.muted_until                AS my_muted_until,
              lp.content                    AS last_post_content,
              lp.created_at                 AS last_post_at,
              lp.image_url                  AS last_post_image_url,
              lp.voice_url                  AS last_post_voice_url,
              -- pin_order comes from the unified user_pins table
              -- (migration 032). 0 = unpinned. Client merges chats and
              -- channels into one sidebar stream sorted by pin_order
              -- DESC so pinned items of either kind sit at the top
              -- together.
              COALESCE(up.pin_order, 0)     AS pin_order
       FROM channels c
       JOIN channel_subscribers cs  ON cs.channel_id  = c.id AND cs.user_id = $1
       LEFT JOIN channel_subscribers cs2 ON cs2.channel_id = c.id
       LEFT JOIN user_pins up
         ON up.user_id = $1 AND up.kind = 'channel' AND up.target_id = c.id
       LEFT JOIN LATERAL (
         SELECT content, created_at, image_url, voice_url
         FROM channel_posts
         WHERE channel_id = c.id AND is_deleted = FALSE
         ORDER BY created_at DESC
         LIMIT 1
       ) lp ON TRUE
       GROUP BY c.id, cs.muted_until, up.pin_order,
                lp.content, lp.created_at, lp.image_url, lp.voice_url
       ORDER BY COALESCE(up.pin_order, 0) DESC,
                COALESCE(lp.created_at, c.created_at) DESC`,
      [req.user.id]
    );
    return res.json({ success: true, data: result.rows });
  } catch (err) {
    console.error('getMyChannels error:', err);
    return res.status(500).json({ success: false, error: 'Server error' });
  }
};

const searchChannels = async (req, res) => {
  const { q } = req.query;
  if (!q?.trim()) return res.json({ success: true, data: [] });
  try {
    const result = await pool.query(
      `SELECT c.*,
              COUNT(cs.user_id)::int AS subscriber_count,
              EXISTS(
                SELECT 1 FROM channel_subscribers
                WHERE channel_id = c.id AND user_id = $2
              ) AS is_subscribed
       FROM channels c
       LEFT JOIN channel_subscribers cs ON cs.channel_id = c.id
       WHERE c.name ILIKE $1 OR c.username ILIKE $1
       GROUP BY c.id
       ORDER BY subscriber_count DESC
       LIMIT 20`,
      [`%${q.trim()}%`, req.user.id]
    );
    return res.json({ success: true, data: result.rows });
  } catch (err) {
    console.error('searchChannels error:', err);
    return res.status(500).json({ success: false, error: 'Server error' });
  }
};

const getChannel = async (req, res) => {
  const { id } = req.params;
  try {
    const access = await loadChannelAccess(id, req.user.id);
    if (!access.exists || !access.visible) {
      return res.status(404).json({ success: false, error: 'Channel not found' });
    }
    const result = await pool.query(
      `SELECT c.*,
              COUNT(cs.user_id)::int AS subscriber_count,
              EXISTS(
                SELECT 1 FROM channel_subscribers
                WHERE channel_id = c.id AND user_id = $2
              ) AS is_subscribed,
              EXISTS(
                SELECT 1 FROM channel_moderators
                WHERE channel_id = c.id AND user_id = $2
              ) AS is_moderator,
              (SELECT muted_until FROM channel_subscribers
                WHERE channel_id = c.id AND user_id = $2 LIMIT 1) AS my_muted_until
       FROM channels c
       LEFT JOIN channel_subscribers cs ON cs.channel_id = c.id
       WHERE c.id = $1
       GROUP BY c.id`,
      [id, req.user.id]
    );
    if (result.rows.length === 0)
      return res.status(404).json({ success: false, error: 'Channel not found' });
    return res.json({ success: true, data: result.rows[0] });
  } catch (err) {
    console.error('getChannel error:', err);
    return res.status(500).json({ success: false, error: 'Server error' });
  }
};

const subscribe = async (req, res) => {
  const { id } = req.params;
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(
      'INSERT INTO channel_subscribers (channel_id, user_id) VALUES ($1, $2) ON CONFLICT DO NOTHING',
      [id, req.user.id]
    );
    // Ensure chat exists, then join (or rejoin if previously left)
    const chatId = await ensureChatExists(client, id);
    if (chatId) {
      await client.query(
        `INSERT INTO channel_chat_members (chat_id, user_id, joined_at, left_at)
         VALUES ($1, $2, NOW(), NULL)
         ON CONFLICT (chat_id, user_id) DO UPDATE SET left_at = NULL, joined_at = NOW()`,
        [chatId, req.user.id]
      );
    }
    await client.query('COMMIT');
    const countResult = await client.query(
      'SELECT COUNT(*)::int AS subscriber_count FROM channel_subscribers WHERE channel_id = $1',
      [id]
    );
    return res.json({ success: true, data: countResult.rows[0] });
  } catch (err) {
    await client.query('ROLLBACK');
    console.error('subscribe error:', err);
    return res.status(500).json({ success: false, error: 'Server error' });
  } finally {
    client.release();
  }
};

const unsubscribe = async (req, res) => {
  const { id } = req.params;
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(
      'DELETE FROM channel_subscribers WHERE channel_id = $1 AND user_id = $2',
      [id, req.user.id]
    );
    // Mark chat member as left
    await client.query(
      `UPDATE channel_chat_members ccm
       SET left_at = NOW()
       FROM channel_chats cc
       WHERE cc.id = ccm.chat_id AND cc.channel_id = $1 AND ccm.user_id = $2`,
      [id, req.user.id]
    );
    await client.query('COMMIT');
    const countResult = await client.query(
      'SELECT COUNT(*)::int AS subscriber_count FROM channel_subscribers WHERE channel_id = $1',
      [id]
    );
    return res.json({ success: true, data: countResult.rows[0] });
  } catch (err) {
    await client.query('ROLLBACK');
    console.error('unsubscribe error:', err);
    return res.status(500).json({ success: false, error: 'Server error' });
  } finally {
    client.release();
  }
};

const createPost = async (req, res) => {
  const { id } = req.params;
  const { content } = req.body;
  const imageUrl = req.file ? `/uploads/${req.file.filename}` : null;

  if (!content?.trim() && !imageUrl)
    return res.status(400).json({ success: false, error: 'Content or image is required' });

  try {
    // Owner OR moderator may post. Single query so we don't pay two round-trips
    // on the hot path. created_by is already in the channels row, and the LEFT
    // JOIN against channel_moderators surfaces moderator membership.
    const permCheck = await pool.query(
      `SELECT c.id, c.name,
              (c.created_by = $2
                OR EXISTS(SELECT 1 FROM channel_moderators
                          WHERE channel_id = c.id AND user_id = $2)) AS can_post
       FROM channels c
       WHERE c.id = $1`,
      [id, req.user.id]
    );
    if (permCheck.rows.length === 0)
      return res.status(404).json({ success: false, error: 'Channel not found' });
    if (!permCheck.rows[0].can_post)
      return res.status(403).json({ success: false, error: 'Only the channel owner or a moderator can post' });
    const channelName = permCheck.rows[0].name;

    const result = await pool.query(
      'INSERT INTO channel_posts (channel_id, author_id, content, image_url) VALUES ($1, $2, $3, $4) RETURNING *',
      [id, req.user.id, content?.trim() || null, imageUrl]
    );
    const post = result.rows[0];

    const io = req.app.get('io');
    if (io) {
      io.to(`channel_${id}`).emit('new_post', { post });
      // Per-subscriber notification so useNotifications can play sound selectively
      const { rows: subs } = await pool.query(
        'SELECT user_id, muted_until FROM channel_subscribers WHERE channel_id = $1',
        [id]
      );
      for (const sub of subs) {
        const subMuted = sub.muted_until && new Date(sub.muted_until) > new Date();
        io.to(`user_${sub.user_id}`).emit('channel_post_notify', {
          channel_id: parseInt(id),
          silent: !!subMuted,
        });
        // Web Push — reaches devices even when app is fully closed
        if (!subMuted && sub.user_id !== req.user.id) {
          sendPushToUser(sub.user_id, {
            type:       'channel_post',
            title:      `AXON — #${channelName || 'channel'}`,
            body:       post.content ? post.content.slice(0, 100) : '📸 New post',
            tag:        `channel-${id}`,
            channel_id: String(id),
          })
        }
      }
    }

    // Auto-forward post into the channel chat. Use ensureChatExists so
    // legacy channels created before migration 019's bootstrap (or where
    // the bootstrap row was somehow deleted) always have a chat to post
    // the forward into — otherwise the forward is silently dropped and
    // subscribers never see the post in the discussion.
    try {
      const chatId = await ensureChatExists(pool, id);
      if (chatId) {
        const msgType = post.video_note_url ? 'video_forward' : 'post_forward';
        await pool.query(
          `INSERT INTO channel_chat_messages (chat_id, user_id, content, type, post_id)
           VALUES ($1, NULL, NULL, $2, $3)`,
          [chatId, msgType, post.id]
        );
        // Notify chat subscribers of the forwarded post
        if (io) {
          const { rows: fwdRows } = await pool.query(
            `SELECT m.id, m.chat_id, m.user_id, m.content, m.type, m.post_id, m.created_at,
                    p.content AS post_content, p.image_url AS post_image_url, p.video_note_url AS post_video_url
             FROM channel_chat_messages m
             LEFT JOIN channel_posts p ON p.id = m.post_id
             WHERE m.post_id = $1 AND m.chat_id = $2
             ORDER BY m.id DESC LIMIT 1`,
            [post.id, chatId]
          );
          if (fwdRows.length) {
            io.to(`channel_chat_${id}`).emit('channel_chat_message', { message: fwdRows[0] });
          }
        }
      }
    } catch (fwdErr) {
      console.error('createPost chat forward error (non-fatal):', fwdErr);
    }

    // Background safety pass — same shape as the message path. Runs
    // after the response so author latency isn't hit by pHash / NSFW
    // / pattern-matching. Channel posts are higher-stakes than chat
    // messages because they reach all subscribers, so blocking here
    // matters even more — just don't block on the request itself.
    setImmediate(() => runChannelPostSafetyCheck(post, req.app).catch(err => {
      console.error('channel post safety check failed:', err && err.message);
    }));

    return res.status(201).json({ success: true, data: post });
  } catch (err) {
    console.error('createPost error:', err);
    return res.status(500).json({ success: false, error: 'Server error' });
  }
};

// Mirror of runMessageSafetyCheck for channel posts. Keeps the
// safety pipeline in one place — pHash, NSFW, pattern matcher — and
// applies the verdict by soft-deleting + emitting `post_deleted` on
// block. The author is notified via `safety_blocked` so the bubble
// vanishing isn't unexplained.
async function runChannelPostSafetyCheck(post, app) {
  if (!post || !post.id) return;
  const text = post.content || '';
  let filePath = null;
  if (post.image_url && /\.(jpe?g|png|webp|gif)$/i.test(post.image_url)) {
    const inside = post.image_url.startsWith('/uploads/')
      ? post.image_url.slice('/uploads/'.length)
      : null;
    if (inside) filePath = path.join(__dirname, '..', 'uploads', inside);
  }
  if (!filePath && !text.trim()) return;

  const result = await runFullSafety({ filePath, text });

  await pool.query(
    `UPDATE channel_posts
        SET image_phash       = COALESCE($1, image_phash),
            safety_verdict    = $2,
            safety_score      = $3,
            safety_checked_at = NOW()
      WHERE id = $4`,
    [result.phash, result.verdict, JSON.stringify(result), post.id]
  );

  if (result.verdict === 'flagged_blocked') {
    const { rowCount } = await pool.query(
      'UPDATE channel_posts SET is_deleted = TRUE, deleted_at = NOW() WHERE id = $1 AND is_deleted = FALSE',
      [post.id]
    );
    if (rowCount > 0) {
      await writeModLog({
        actor_id: null,
        action: 'auto_block_post',
        target_type: 'post',
        target_id: post.id,
        reason: `Auto-blocked by safety pipeline (${result.reasons.map(r => r.source).join(', ')})`,
        metadata: { verdict: result.verdict, reasons: result.reasons, hits: result.hits },
      });
      const io = app.get('io');
      if (io) {
        io.to(`channel_${post.channel_id}`).emit('post_deleted', { postId: post.id });
        io.to(`user_${post.author_id}`).emit('safety_blocked', {
          postId: post.id,
          channelId: post.channel_id,
          reasons: result.reasons,
        });
      }
    }
  }
}

const deletePost = async (req, res) => {
  const { channelId, postId } = req.params;

  try {
    const ownerCheck = await pool.query(
      'SELECT id FROM channels WHERE id = $1 AND created_by = $2',
      [channelId, req.user.id]
    );
    if (ownerCheck.rows.length === 0)
      return res.status(403).json({ success: false, error: 'Only the channel owner can delete posts' });

    // Soft delete — preserves content for moderation audit
    const result = await pool.query(
      `UPDATE channel_posts
       SET is_deleted = TRUE, deleted_at = NOW(), deleted_by = $1
       WHERE id = $2 AND channel_id = $3 AND is_deleted = FALSE
       RETURNING id`,
      [req.user.id, postId, channelId]
    );
    if (result.rows.length === 0)
      return res.status(404).json({ success: false, error: 'Post not found or already deleted' });

    const io = req.app.get('io');
    if (io) io.to(`channel_${channelId}`).emit('post_deleted', { postId: parseInt(postId) });

    // Remove auto-forwarded bubbles from the channel's own discussion chat
    const ccmRes = await pool.query(
      `DELETE FROM channel_chat_messages WHERE post_id = $1 RETURNING id, chat_id`,
      [postId]
    );
    if (io) {
      for (const row of ccmRes.rows) {
        io.to(`channel_chat_${channelId}`).emit('channel_chat_message_deleted', { messageId: row.id });
      }
    }

    // Soft-delete forwarded copies in regular chats
    const fwdRes = await pool.query(
      `UPDATE messages
       SET is_deleted = TRUE, deleted_at = NOW(), deleted_by = $1
       WHERE forwarded_from_post_id = $2 AND is_deleted = FALSE
       RETURNING id, chat_id`,
      [req.user.id, postId]
    );
    if (io && fwdRes.rows.length) {
      // Group by chat so we only query newLastMessage once per chat
      const chatMap = {};
      for (const row of fwdRes.rows) {
        if (!chatMap[row.chat_id]) chatMap[row.chat_id] = [];
        chatMap[row.chat_id].push(row.id);
      }
      for (const [chatId, messageIds] of Object.entries(chatMap)) {
        const { rows: lastRows } = await pool.query(
          `SELECT id, content, voice_url, video_note_url, poll_id, created_at
           FROM messages
           WHERE chat_id = $1 AND is_deleted = FALSE
           ORDER BY created_at DESC LIMIT 1`,
          [chatId]
        );
        const newLastMessage = lastRows[0] || null;
        for (const messageId of messageIds) {
          io.to(`chat_${chatId}`).emit('message_deleted', { messageId, chatId: parseInt(chatId), newLastMessage });
        }
      }
    }

    return res.json({ success: true });
  } catch (err) {
    console.error('deletePost error:', err);
    return res.status(500).json({ success: false, error: 'Server error' });
  }
};

const getPosts = async (req, res) => {
  const { id } = req.params;
  const page  = parseInt(req.query.page)  || 1;
  const limit = parseInt(req.query.limit) || 50;
  const offset = (page - 1) * limit;

  try {
    // Private-channel gate — non-subscribers get the same 404 a
    // non-existent channel would, so the existence of private channels
    // isn't leaked via this endpoint.
    const access = await loadChannelAccess(id, req.user.id);
    if (!access.exists || !access.visible) {
      return res.status(404).json({ success: false, error: 'Channel not found' });
    }

    const result = await pool.query(
      `SELECT p.*, u.full_name AS author_name, u.avatar_url AS author_avatar,
              (SELECT COUNT(*)::int FROM post_comments pc WHERE pc.post_id = p.id) AS comment_count
       FROM channel_posts p
       JOIN users u ON u.id = p.author_id
       WHERE p.channel_id = $1 AND p.is_deleted = FALSE
       ORDER BY p.created_at DESC
       LIMIT $2 OFFSET $3`,
      [id, limit, offset]
    );
    const posts = result.rows.reverse();

    // Fetch reactions for all posts in one query (no N+1)
    if (posts.length > 0) {
      const ids = posts.map(p => p.id);
      const rxResult = await pool.query(
        `SELECT reaction_type AS type, post_id, COUNT(*)::int AS count,
                BOOL_OR(user_id = $2) AS mine
         FROM reactions
         WHERE post_id = ANY($1)
         GROUP BY reaction_type, post_id`,
        [ids, req.user.id]
      );
      const byPost = {};
      for (const row of rxResult.rows) {
        if (!byPost[row.post_id]) byPost[row.post_id] = [];
        byPost[row.post_id].push({ type: row.type, count: row.count, mine: row.mine });
      }
      posts.forEach(p => { p.reactions = byPost[p.id] || []; });
    }

    // Decorate with poll data
    const pollPostIds = posts.filter(p => p.poll_id).map(p => p.poll_id)
    if (pollPostIds.length > 0) {
      const { rows: pollRows } = await pool.query(
        `SELECT id, question, is_anonymous, multiple_choice FROM polls WHERE id = ANY($1)`, [pollPostIds]
      )
      const { rows: optRows } = await pool.query(
        `SELECT po.id, po.poll_id, po.text, po.order_num, COUNT(pv.id)::int AS vote_count
         FROM poll_options po LEFT JOIN poll_votes pv ON pv.option_id = po.id
         WHERE po.poll_id = ANY($1) GROUP BY po.id ORDER BY po.order_num, po.id`, [pollPostIds]
      )
      const { rows: myVoteRows } = await pool.query(
        `SELECT poll_id, option_id FROM poll_votes WHERE poll_id = ANY($1) AND user_id = $2`,
        [pollPostIds, req.user.id]
      )
      const myVotedSet = new Set(myVoteRows.map(r => r.option_id))
      const publicPollIds = pollRows.filter(p => !p.is_anonymous).map(p => p.id)
      let votersByOption = {}
      if (publicPollIds.length > 0) {
        const { rows: voterRows } = await pool.query(
          `SELECT pv.option_id, u.id, u.full_name FROM poll_votes pv JOIN users u ON u.id = pv.user_id WHERE pv.poll_id = ANY($1)`,
          [publicPollIds]
        )
        for (const v of voterRows) {
          if (!votersByOption[v.option_id]) votersByOption[v.option_id] = []
          votersByOption[v.option_id].push({ id: v.id, full_name: v.full_name })
        }
      }
      const optsByPoll = {}
      for (const opt of optRows) {
        if (!optsByPoll[opt.poll_id]) optsByPoll[opt.poll_id] = []
        const pm = pollRows.find(p => p.id === opt.poll_id)
        optsByPoll[opt.poll_id].push({
          id: opt.id, text: opt.text, vote_count: opt.vote_count,
          voted: myVotedSet.has(opt.id),
          voters: (pm && !pm.is_anonymous) ? (votersByOption[opt.id] || []) : [],
        })
      }
      const pollMap = {}
      for (const poll of pollRows) pollMap[poll.id] = { ...poll, options: optsByPoll[poll.id] || [] }
      posts.forEach(p => { if (p.poll_id) p.poll = pollMap[p.poll_id] || null })
    }

    return res.json({ success: true, data: posts });
  } catch (err) {
    console.error('getPosts error:', err);
    return res.status(500).json({ success: false, error: 'Server error' });
  }
};

const editPost = async (req, res) => {
  const { channelId, postId } = req.params;
  const { content } = req.body;
  if (!content?.trim()) return res.status(400).json({ success: false, error: 'Content is required' });
  if (content.length > 4000) return res.status(400).json({ success: false, error: 'Post exceeds 4000 character limit' });

  try {
    const ownerCheck = await pool.query(
      'SELECT id FROM channels WHERE id = $1 AND created_by = $2',
      [channelId, req.user.id]
    );
    if (ownerCheck.rows.length === 0)
      return res.status(403).json({ success: false, error: 'Only the channel owner can edit posts' });

    const { rows } = await pool.query(
      `UPDATE channel_posts
       SET content = $1, is_edited = TRUE, edited_at = NOW()
       WHERE id = $2 AND channel_id = $3 AND is_deleted = FALSE
       RETURNING id, channel_id, content, is_edited, edited_at`,
      [content.trim(), postId, channelId]
    );
    if (!rows.length)
      return res.status(404).json({ success: false, error: 'Post not found or already deleted' });

    const updated = rows[0];
    const io = req.app.get('io');
    if (io) {
      io.to(`channel_${channelId}`).emit('post_updated', {
        postId: updated.id,
        content: updated.content,
        is_edited: true,
      });
    }

    return res.json({ success: true, data: updated });
  } catch (err) {
    console.error('editPost error:', err);
    return res.status(500).json({ success: false, error: 'Server error' });
  }
};

// DELETE /api/channels/:id  — creator only; CASCADE handles posts/subscribers/reactions
const deleteChannel = async (req, res) => {
  const { id } = req.params;
  try {
    const { rows } = await pool.query(
      'DELETE FROM channels WHERE id = $1 AND created_by = $2 RETURNING id',
      [id, req.user.id]
    );
    if (!rows.length) {
      return res.status(403).json({ success: false, error: 'Not found or not the owner' });
    }
    const io = req.app.get('io');
    if (io) {
      io.to(`channel_${id}`).emit('channel_deleted', { channelId: parseInt(id) });
    }
    return res.json({ success: true });
  } catch (err) {
    console.error('deleteChannel error:', err);
    return res.status(500).json({ success: false, error: 'Server error' });
  }
};

// POST /api/channels/:id/mute  — subscriber self-mute
// Body: { minutes: 30 | 60 | 480 | 1440 | -1 (permanent) | 0 (unmute) }
const muteChannel = async (req, res) => {
  const { id } = req.params;
  const { minutes } = req.body;
  if (minutes === undefined) {
    return res.status(400).json({ success: false, error: 'minutes is required' });
  }
  try {
    const check = await pool.query(
      'SELECT id FROM channel_subscribers WHERE channel_id = $1 AND user_id = $2',
      [id, req.user.id]
    );
    if (!check.rows.length) {
      return res.status(403).json({ success: false, error: 'Not subscribed to this channel' });
    }

    let muteUntil = null;
    if (Number(minutes) === -1) {
      muteUntil = '2099-01-01T00:00:00Z';
    } else if (Number(minutes) > 0) {
      muteUntil = new Date(Date.now() + Number(minutes) * 60 * 1000).toISOString();
    }

    await pool.query(
      'UPDATE channel_subscribers SET muted_until = $1 WHERE channel_id = $2 AND user_id = $3',
      [muteUntil, id, req.user.id]
    );

    const io = req.app.get('io');
    if (io) {
      io.to(`user_${req.user.id}`).emit('channel_mute_until_updated', {
        channelId: parseInt(id),
        muted_until: muteUntil,
      });
    }

    return res.json({ success: true, data: { muted_until: muteUntil } });
  } catch (err) {
    console.error('muteChannel error:', err);
    return res.status(500).json({ success: false, error: 'Server error' });
  }
};

const getPost = async (req, res) => {
  const { channelId, postId } = req.params;
  try {
    const access = await loadChannelAccess(channelId, req.user.id);
    if (!access.exists || !access.visible) {
      return res.status(404).json({ success: false, error: 'Post not found' });
    }
    const { rows } = await pool.query(
      `SELECT p.*, u.full_name AS author_name, u.avatar_url AS author_avatar,
              (SELECT COUNT(*)::int FROM post_comments pc WHERE pc.post_id = p.id) AS comment_count
       FROM channel_posts p
       JOIN users u ON u.id = p.author_id
       WHERE p.channel_id = $1 AND p.id = $2 AND p.is_deleted = FALSE`,
      [channelId, postId]
    );
    if (!rows.length) return res.status(404).json({ success: false, error: 'Post not found' });
    return res.json({ success: true, data: rows[0] });
  } catch (err) {
    console.error('getPost error:', err);
    return res.status(500).json({ success: false, error: 'Server error' });
  }
};

// ── Shared Media — /api/channels/:id/media?type=photo|file|link ─────────────
// Powers the "Shared Media" tabs in ChannelInfoModal. Cursor is the id of the
// last row from the previous page (newest-first); pagination is stable even
// under concurrent post deletion because we key on id, not offset.
//
// `file` currently returns an empty page — channel_posts has no document
// attachment column yet. Keep the route so the UI can render its zero-state
// and so this contract doesn't need to change when file attachments land.
const URL_REGEX = /(https?:\/\/[^\s<>"']+)/gi;

const getChannelMedia = async (req, res) => {
  const { id } = req.params;
  const type   = (req.query.type || 'photo').toString().toLowerCase();
  const limit  = Math.min(Math.max(parseInt(req.query.limit, 10) || 30, 1), 60);
  const cursor = req.query.cursor ? parseInt(req.query.cursor, 10) : null;

  if (!['photo', 'file', 'link'].includes(type)) {
    return res.status(400).json({ success: false, error: 'Invalid type (photo|file|link)' });
  }
  if (type === 'file') {
    return res.json({ success: true, data: [], nextCursor: null });
  }

  try {
    const access = await loadChannelAccess(id, req.user.id);
    if (!access.exists || !access.visible) {
      return res.status(404).json({ success: false, error: 'Channel not found' });
    }

    const params = [id];
    let where = 'WHERE channel_id = $1 AND is_deleted = FALSE';
    if (type === 'photo') {
      where += ' AND (image_url IS NOT NULL OR video_note_url IS NOT NULL)';
    } else {
      // Rough URL gate on content — the JS-side regex does the precise extract
      // so the SQL only needs to cheaply prune rows without URLs.
      where += " AND content ~* 'https?://'";
    }
    if (cursor) {
      params.push(cursor);
      where += ` AND id < $${params.length}`;
    }
    params.push(limit + 1);

    const { rows } = await pool.query(
      `SELECT id, created_at, content, image_url, video_note_url, video_note_poster_url
       FROM channel_posts
       ${where}
       ORDER BY id DESC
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
        const matches = row.content.match(URL_REGEX) || [];
        for (const raw of matches) {
          const url = raw.replace(/[.,!?;:'")\]>]+$/, '');
          out.push({
            id:         `${row.id}-${out.length}`,
            post_id:    row.id,
            created_at: row.created_at,
            url,
          });
        }
      }
      return res.json({ success: true, data: out, nextCursor });
    }

    return res.json({
      success: true,
      data: page.map(r => ({
        id:                    r.id,
        post_id:               r.id,
        created_at:            r.created_at,
        image_url:             r.image_url,
        video_note_url:        r.video_note_url,
        video_note_poster_url: r.video_note_poster_url,
      })),
      nextCursor,
    });
  } catch (err) {
    console.error('getChannelMedia error:', err);
    return res.status(500).json({ success: false, error: 'Server error' });
  }
};

module.exports = { createChannel, getMyChannels, searchChannels, getChannel, subscribe, unsubscribe, createPost, getPosts, getPost, deletePost, editPost, deleteChannel, muteChannel, getChannelMedia };
