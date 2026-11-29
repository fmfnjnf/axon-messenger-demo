const pool = require('../db');

// Shared SELECT used by every endpoint that returns a full folder payload.
// ARRAY_AGG + FILTER reliably yields '{}' instead of '{NULL}' for empty
// joins, so the client can rely on chat_ids / channel_ids being clean
// integer arrays.
const FOLDER_WITH_IDS_SQL = `
  SELECT
    f.id,
    f.name,
    f.icon,
    f.color,
    f.sort_order,
    f.created_at,
    f.updated_at,
    COALESCE(ARRAY_AGG(fc.chat_id)    FILTER (WHERE fc.chat_id    IS NOT NULL), '{}') AS chat_ids,
    COALESCE(ARRAY_AGG(fc.channel_id) FILTER (WHERE fc.channel_id IS NOT NULL), '{}') AS channel_ids
  FROM chat_folders f
  LEFT JOIN folder_chats fc ON fc.folder_id = f.id
`;

const MAX_FOLDERS_PER_USER = 20;
const MAX_ITEMS_PER_FOLDER = 200;
const MAX_NAME_LENGTH      = 64;

// Validate + normalize the chat_ids / channel_ids arrays coming from the
// client. Returns a clean int array bounded at MAX_ITEMS_PER_FOLDER, or
// null if the input wasn't an array at all (i.e. the field is omitted).
function normalizeIdList(list) {
  if (!Array.isArray(list)) return null;
  const out = [];
  const seen = new Set();
  for (const v of list) {
    const n = parseInt(v, 10);
    if (!Number.isFinite(n) || n <= 0) continue;
    if (seen.has(n)) continue;
    seen.add(n);
    out.push(n);
    if (out.length >= MAX_ITEMS_PER_FOLDER) break;
  }
  return out;
}

// Insert each id from chat_ids/channel_ids into folder_chats, filtered
// through the membership/subscription tables so a user cannot stash a
// chat or channel they don't actually belong to.
// UNNEST + SELECT does the filter and the insert in one round-trip.
async function attachMembers(client, folderId, userId, chatIds, channelIds) {
  if (chatIds && chatIds.length) {
    await client.query(
      `INSERT INTO folder_chats (folder_id, chat_id)
       SELECT $1, cm.chat_id FROM chat_members cm
       WHERE cm.user_id = $2 AND cm.is_active = TRUE
         AND cm.chat_id = ANY($3::int[])
       ON CONFLICT DO NOTHING`,
      [folderId, userId, chatIds]
    );
  }
  if (channelIds && channelIds.length) {
    await client.query(
      `INSERT INTO folder_chats (folder_id, channel_id)
       SELECT $1, cs.channel_id FROM channel_subscribers cs
       WHERE cs.user_id = $2 AND cs.channel_id = ANY($3::int[])
       ON CONFLICT DO NOTHING`,
      [folderId, userId, channelIds]
    );
  }
}

// GET /api/folders — returns every folder for the current user with its
// associated chat_ids and channel_ids already aggregated.
const getFolders = async (req, res) => {
  const userId = req.user.id;
  try {
    const { rows } = await pool.query(
      `${FOLDER_WITH_IDS_SQL}
       WHERE f.user_id = $1
       GROUP BY f.id
       ORDER BY f.sort_order ASC, f.id ASC`,
      [userId]
    );
    return res.json({ success: true, data: rows });
  } catch (err) {
    console.error('getFolders error:', err);
    return res.status(500).json({ success: false, error: 'Server error' });
  }
};

// POST /api/folders — creates a folder and attaches initial chats/channels
// in one transaction. Rate-limited to MAX_FOLDERS_PER_USER so abuse can't
// turn the tab strip into an attack surface.
const createFolder = async (req, res) => {
  const userId = req.user.id;
  const { name, icon, color } = req.body || {};
  const chatIds    = normalizeIdList(req.body?.chat_ids)    || [];
  const channelIds = normalizeIdList(req.body?.channel_ids) || [];

  if (!name || typeof name !== 'string' || !name.trim()) {
    return res.status(400).json({ success: false, error: 'Folder name required' });
  }
  const cleanName = name.trim();
  if (cleanName.length > MAX_NAME_LENGTH) {
    return res.status(400).json({ success: false, error: 'Folder name too long' });
  }

  try {
    const { rows: countRows } = await pool.query(
      'SELECT COUNT(*)::int AS n FROM chat_folders WHERE user_id = $1',
      [userId]
    );
    if (countRows[0].n >= MAX_FOLDERS_PER_USER) {
      return res.status(429).json({ success: false, error: 'Maximum folders reached' });
    }
  } catch (err) {
    console.error('createFolder count error:', err);
    return res.status(500).json({ success: false, error: 'Server error' });
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    // Append to the end by default — ordering is a client concern via PUT.
    const { rows: ordRows } = await client.query(
      'SELECT COALESCE(MAX(sort_order), -1) + 1 AS next FROM chat_folders WHERE user_id = $1',
      [userId]
    );

    const folderRes = await client.query(
      `INSERT INTO chat_folders (user_id, name, icon, color, sort_order)
       VALUES ($1, $2, $3, $4, $5) RETURNING id`,
      [userId, cleanName, icon || null, color || null, ordRows[0].next]
    );
    const folderId = folderRes.rows[0].id;

    await attachMembers(client, folderId, userId, chatIds, channelIds);
    await client.query('COMMIT');

    const { rows: result } = await pool.query(
      `${FOLDER_WITH_IDS_SQL} WHERE f.id = $1 GROUP BY f.id`,
      [folderId]
    );
    return res.status(201).json({ success: true, data: result[0] });
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    console.error('createFolder error:', err);
    return res.status(500).json({ success: false, error: 'Server error' });
  } finally {
    client.release();
  }
};

// PUT /api/folders/:id — partial update of metadata + optional full
// replacement of chat/channel membership.
//
// Semantics: chat_ids / channel_ids are REPLACED when present (so the
// client sends the intended final state). Omit them to only update
// metadata. This matches the "Manage Folders" modal's bulk-edit UX.
const updateFolder = async (req, res) => {
  const userId = req.user.id;
  const folderId = parseInt(req.params.id, 10);
  if (!Number.isFinite(folderId)) {
    return res.status(400).json({ success: false, error: 'Bad folder id' });
  }

  const { name, icon, color, sort_order } = req.body || {};
  const chatIds    = normalizeIdList(req.body?.chat_ids);
  const channelIds = normalizeIdList(req.body?.channel_ids);

  let cleanName;
  if (name !== undefined) {
    if (typeof name !== 'string' || !name.trim()) {
      return res.status(400).json({ success: false, error: 'Folder name required' });
    }
    cleanName = name.trim();
    if (cleanName.length > MAX_NAME_LENGTH) {
      return res.status(400).json({ success: false, error: 'Folder name too long' });
    }
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const { rows: owner } = await client.query(
      'SELECT id FROM chat_folders WHERE id = $1 AND user_id = $2',
      [folderId, userId]
    );
    if (!owner.length) {
      await client.query('ROLLBACK');
      return res.status(404).json({ success: false, error: 'Folder not found' });
    }

    if (cleanName !== undefined || icon !== undefined || color !== undefined || sort_order !== undefined) {
      await client.query(
        `UPDATE chat_folders
         SET name       = COALESCE($1, name),
             icon       = COALESCE($2, icon),
             color      = COALESCE($3, color),
             sort_order = COALESCE($4, sort_order),
             updated_at = NOW()
         WHERE id = $5`,
        [
          cleanName ?? null,
          icon === undefined ? null : (icon || null),
          color === undefined ? null : (color || null),
          Number.isFinite(parseInt(sort_order, 10)) ? parseInt(sort_order, 10) : null,
          folderId,
        ]
      );
    }

    // Replace membership only if the caller expressed intent by sending
    // at least one of the two arrays.
    if (chatIds !== null || channelIds !== null) {
      await client.query('DELETE FROM folder_chats WHERE folder_id = $1', [folderId]);
      await attachMembers(client, folderId, userId, chatIds || [], channelIds || []);
    }

    await client.query('COMMIT');

    const { rows: result } = await pool.query(
      `${FOLDER_WITH_IDS_SQL} WHERE f.id = $1 GROUP BY f.id`,
      [folderId]
    );
    return res.json({ success: true, data: result[0] });
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    console.error('updateFolder error:', err);
    return res.status(500).json({ success: false, error: 'Server error' });
  } finally {
    client.release();
  }
};

// DELETE /api/folders/:id — ON DELETE CASCADE clears folder_chats rows.
const deleteFolder = async (req, res) => {
  const userId = req.user.id;
  const folderId = parseInt(req.params.id, 10);
  if (!Number.isFinite(folderId)) {
    return res.status(400).json({ success: false, error: 'Bad folder id' });
  }
  try {
    const { rowCount } = await pool.query(
      'DELETE FROM chat_folders WHERE id = $1 AND user_id = $2',
      [folderId, userId]
    );
    if (rowCount === 0) {
      return res.status(404).json({ success: false, error: 'Folder not found' });
    }
    return res.json({ success: true });
  } catch (err) {
    console.error('deleteFolder error:', err);
    return res.status(500).json({ success: false, error: 'Server error' });
  }
};

module.exports = {
  getFolders,
  createFolder,
  updateFolder,
  deleteFolder,
};
