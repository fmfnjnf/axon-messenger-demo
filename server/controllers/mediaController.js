const pool = require('../db');

// Shared regex for plucking URLs out of a message's content.
// Matches the client-side firstUrl() in RichText.jsx so the two layers
// agree on what counts as a link. Used per-row after the SQL filter
// narrows down to messages that actually contain "http".
const URL_RE = /(https?:\/\/[^\s<>"']+)/gi;

// Strip trailing punctuation that Markdown autolink rules wouldn't have
// included anyway — keeps "Look at https://example.com." from leaking
// the period into the surfaced URL.
function trimTrailingPunct(url) {
  return url.replace(/[.,!?;:'")\]>]+$/, '');
}

// Cap on rows per request. The client renders 3-column thumbs / a
// vertical link list, so 60 fills several screens without overpaying
// for results the user may never scroll to. Hard upper bound 100 is
// the same defensive limit used by getMessages.
const DEFAULT_LIMIT = 60;
const MAX_LIMIT     = 100;

function parseLimit(raw) {
  const n = parseInt(raw, 10);
  if (!Number.isFinite(n)) return DEFAULT_LIMIT;
  return Math.max(1, Math.min(MAX_LIMIT, n));
}

// Cursor pagination by created_at — stable across new inserts (unlike
// OFFSET, which would skip a row if a new attachment landed mid-scroll)
// and lets the planner stay on the partial index. The cursor is the
// ISO timestamp of the oldest row in the previous page; the next
// request asks for rows STRICTLY older than that.
function parseBefore(raw) {
  if (!raw) return null;
  const d = new Date(raw);
  return Number.isFinite(d.getTime()) ? d.toISOString() : null;
}

/**
 * GET /api/media/photos?before=<ISO>&limit=60
 *
 * Returns image attachments newest first across two sources:
 *   - `messages` — DM and group chats (chat_members membership)
 *   - `channel_posts` — broadcast posts in channels the user is
 *     subscribed to OR owns (channel_subscribers + channels.created_by)
 *
 * Each row carries a `source` discriminator so the client knows whether
 * to navigate via /chats/:id (regular) or /chats/channel/:id/post/:postId
 * (channel post). Security: each branch's JOINs scope to memberships
 * the user actually has, so there's no cross-chat / cross-channel leak.
 */
const getPhotos = async (req, res) => {
  const userId = req.user.id;
  const limit  = parseLimit(req.query.limit);
  const before = parseBefore(req.query.before);

  try {
    // The is_deleted filter mirrors searchMessages — soft-deleted
    // rows shouldn't surface in the discovery panel. UNION ALL skips
    // de-dup (the two sources have disjoint row keys, dedup would be
    // wasted work) and the outer ORDER BY + LIMIT operates on the
    // merged set so the client gets a properly interleaved feed.
    const params = [userId, limit];
    let beforeClauseChat    = '';
    let beforeClauseChannel = '';
    if (before) {
      params.push(before);
      beforeClauseChat    = `AND m.created_at < $3`;
      beforeClauseChannel = `AND cp.created_at < $3`;
    }

    const { rows } = await pool.query(
      `(
         SELECT
           m.id            AS row_id,
           'chat'          AS source,
           m.chat_id       AS scope_id,
           NULL::int       AS channel_id,
           m.file_url      AS file_url,
           m.file_name     AS file_name,
           m.file_size     AS file_size,
           m.file_mime     AS file_mime,
           m.content       AS content,
           m.created_at    AS created_at,
           m.sender_id     AS sender_id,
           u.full_name     AS sender_name,
           c.name          AS chat_name,
           c.is_dm         AS chat_is_dm
         FROM   messages m
         JOIN   chat_members cm ON cm.chat_id = m.chat_id AND cm.user_id = $1
         JOIN   users u         ON u.id       = m.sender_id
         JOIN   chats c         ON c.id       = m.chat_id
         WHERE  m.is_deleted = FALSE
           AND  m.file_url IS NOT NULL
           AND  (m.file_mime IS NULL OR m.file_mime LIKE 'image/%')
           ${beforeClauseChat}
       )
       UNION ALL
       (
         SELECT
           cp.id           AS row_id,
           'channel_post'  AS source,
           NULL::int       AS scope_id,
           cp.channel_id   AS channel_id,
           cp.image_url    AS file_url,
           NULL::varchar   AS file_name,
           NULL::bigint    AS file_size,
           NULL::varchar   AS file_mime,    -- channel posts predate file_mime; assumed image
           cp.content      AS content,
           cp.created_at   AS created_at,
           cp.author_id    AS sender_id,
           u.full_name     AS sender_name,
           ch.name         AS chat_name,
           FALSE           AS chat_is_dm
         FROM   channel_posts cp
         JOIN   channels      ch ON ch.id = cp.channel_id
         JOIN   users         u  ON u.id  = cp.author_id
         WHERE  cp.is_deleted = FALSE
           AND  cp.image_url IS NOT NULL
           -- Membership: subscriber OR creator. Owners are auto-
           -- subscribed in the bootstrap, but the OR branch also
           -- covers any drift where created_by exists without a
           -- subscriber row, plus future channels where the owner
           -- isn't auto-subscribed.
           AND  (
                  EXISTS (SELECT 1 FROM channel_subscribers cs
                          WHERE cs.channel_id = cp.channel_id AND cs.user_id = $1)
               OR ch.created_by = $1
                )
           ${beforeClauseChannel}
       )
       ORDER BY created_at DESC
       LIMIT $2`,
      params
    );

    return res.json({ success: true, data: rows });
  } catch (err) {
    console.error('getPhotos error:', err);
    return res.status(500).json({ success: false, error: 'Failed to load photos' });
  }
};

/**
 * GET /api/media/links?before=<ISO>&limit=60
 *
 * Returns messages whose body contains at least one URL, newest first.
 * Unions two sources:
 *   - `messages` — DM and group chats
 *   - `channel_chat_messages` — the chat sub-view attached to channels
 * Each row carries a `source` discriminator so the client knows whether
 * to navigate via /chats/:id (regular) or /chats/channel/:id?chat=1
 * (channel chat).
 *
 * Why UNION ALL and not two separate queries?
 *   The combined ORDER BY + LIMIT operates on the merged set, so the
 *   client gets a properly interleaved newest-first feed. Doing it in
 *   two requests would require client-side merge with two paginators,
 *   for a feature that doesn't justify the complexity.
 *
 * The SQL prefilter is a cheap `content LIKE '%http%'` on each branch
 * — selective enough that the row count stays small and the per-row
 * regex extraction runs in JS without measurable cost. A user with
 * 100k messages still finishes this in ~50ms because both branches
 * are gated by membership JOINs.
 */
const getLinks = async (req, res) => {
  const userId = req.user.id;
  const limit  = parseLimit(req.query.limit);
  const before = parseBefore(req.query.before);

  try {
    // Param order: $1 = userId, $2 = limit, $3 = optional before cursor.
    // The cursor is referenced from BOTH UNION branches when present,
    // so the same param slot is reused — no need for $4. UNION ALL
    // (not UNION) skips the de-dup step; the two sources have disjoint
    // row keys, so dedup would be wasted work.
    const params = [userId, limit];
    let beforeClauseChat    = '';
    let beforeClauseChannel = '';
    if (before) {
      params.push(before);
      beforeClauseChat    = `AND m.created_at < $3`;
      beforeClauseChannel = `AND ccm.created_at < $3`;
    }

    const { rows } = await pool.query(
      `(
         SELECT
           m.id            AS row_id,
           'chat'          AS source,
           m.chat_id       AS scope_id,
           NULL::int       AS channel_id,
           m.content       AS content,
           m.created_at    AS created_at,
           m.sender_id     AS sender_id,
           u.full_name     AS sender_name,
           c.name          AS chat_name,
           c.is_dm         AS chat_is_dm
         FROM   messages m
         JOIN   chat_members cm ON cm.chat_id = m.chat_id AND cm.user_id = $1
         JOIN   users u         ON u.id       = m.sender_id
         JOIN   chats c         ON c.id       = m.chat_id
         WHERE  m.is_deleted = FALSE
           AND  m.content IS NOT NULL
           AND  m.content LIKE '%http%'
           ${beforeClauseChat}
       )
       UNION ALL
       (
         SELECT
           ccm.id          AS row_id,
           'channel_chat'  AS source,
           ccm.chat_id     AS scope_id,
           cc.channel_id   AS channel_id,
           ccm.content     AS content,
           ccm.created_at  AS created_at,
           ccm.user_id     AS sender_id,
           u.full_name     AS sender_name,
           ch.name         AS chat_name,
           FALSE           AS chat_is_dm
         FROM   channel_chat_messages ccm
         JOIN   channel_chat_members ccmem
                ON ccmem.chat_id = ccm.chat_id
               AND ccmem.user_id = $1
               AND ccmem.left_at IS NULL
         JOIN   channel_chats cc ON cc.id = ccm.chat_id
         JOIN   channels      ch ON ch.id = cc.channel_id
         JOIN   users         u  ON u.id  = ccm.user_id
         WHERE  ccm.content IS NOT NULL
           AND  ccm.content LIKE '%http%'
           ${beforeClauseChannel}
       )
       ORDER BY created_at DESC
       LIMIT $2`,
      params
    );

    // Expand each row's URLs into individual link entries. We keep at
    // most 3 URLs per message — anything more is almost always a
    // signature spam / scraped Markdown blob that would crowd out the
    // human-relevant links from other messages.
    const out = [];
    for (const row of rows) {
      const matches = row.content.match(URL_RE);
      if (!matches) continue;
      const seen = new Set();
      for (let i = 0; i < matches.length && seen.size < 3; i++) {
        const url = trimTrailingPunct(matches[i]);
        if (!url || seen.has(url)) continue;
        seen.add(url);
        out.push({
          id:          `${row.source}-${row.row_id}-${seen.size - 1}`,
          source:      row.source,                                // 'chat' | 'channel_chat'
          message_id:  row.row_id,
          chat_id:     row.source === 'chat' ? row.scope_id : null,
          channel_id:  row.source === 'channel_chat' ? row.channel_id : null,
          chat_name:   row.chat_is_dm ? null : row.chat_name,
          sender_id:   row.sender_id,
          sender_name: row.sender_name,
          url,
          context:     row.content,
          created_at:  row.created_at,
        });
      }
    }

    return res.json({ success: true, data: out });
  } catch (err) {
    console.error('getLinks error:', err);
    return res.status(500).json({ success: false, error: 'Failed to load links' });
  }
};

module.exports = { getPhotos, getLinks };
