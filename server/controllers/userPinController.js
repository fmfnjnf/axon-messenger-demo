// userPinController — unified chat+channel pins, backed by user_pins.
//
// The prior chat-only pin model lived in chat_members.pin_order (see
// migration 030). This controller replaces it with a polymorphic table
// (migration 032) so channels participate in the same ordering space
// and drag-reorder across kinds is a single PATCH.
//
// Membership gate:
//   kind='chat'    → row in chat_members, is_active=TRUE
//   kind='channel' → row in channel_subscribers (any state — muted or
//                    not — a subscriber can pin the channel to their
//                    sidebar; non-subscribers cannot).
//
// Cap is global (MAX_PINS across both kinds), matching the chats-only
// behaviour users already had. A separate cap per kind would surprise
// anyone who previously maxed out chat pins and now tries to add a
// channel.

const pool = require('../db');

const MAX_PINS = 10;
const KINDS = new Set(['chat', 'channel']);

// ── helpers ────────────────────────────────────────────────────────────

async function verifyMembership(client, userId, kind, targetId) {
  if (kind === 'chat') {
    const { rows } = await client.query(
      `SELECT 1 FROM chat_members
       WHERE chat_id = $1 AND user_id = $2 AND is_active = TRUE`,
      [targetId, userId]
    );
    return rows.length > 0;
  }
  // kind === 'channel'
  const { rows } = await client.query(
    `SELECT 1 FROM channel_subscribers
     WHERE channel_id = $1 AND user_id = $2`,
    [targetId, userId]
  );
  return rows.length > 0;
}

function parseKind(raw) {
  const k = String(raw || '').toLowerCase();
  return KINDS.has(k) ? k : null;
}

function parseId(raw) {
  const n = parseInt(raw, 10);
  return Number.isFinite(n) && n > 0 ? n : null;
}

// ── handlers ───────────────────────────────────────────────────────────

const pinItem = async (req, res) => {
  const userId = req.user.id;
  const kind   = parseKind(req.params.kind);
  const id     = parseId(req.params.id);
  if (!kind)  return res.status(400).json({ success: false, error: 'kind must be chat or channel' });
  if (!id)    return res.status(400).json({ success: false, error: 'invalid id' });

  const client = await pool.connect();
  try {
    // Membership check — can't pin something you don't belong to.
    const ok = await verifyMembership(client, userId, kind, id);
    if (!ok) {
      return res.status(404).json({ success: false, error: `${kind} not found` });
    }

    // Already pinned? Idempotent success.
    const { rows: existing } = await client.query(
      `SELECT pin_order FROM user_pins
       WHERE user_id = $1 AND kind = $2 AND target_id = $3`,
      [userId, kind, id]
    );
    if (existing.length) {
      return res.json({ success: true, data: { pin_order: existing[0].pin_order } });
    }

    // Enforce the global cap.
    const { rows: countRows } = await client.query(
      'SELECT COUNT(*)::int AS n FROM user_pins WHERE user_id = $1',
      [userId]
    );
    if (countRows[0].n >= MAX_PINS) {
      return res.status(429).json({
        success: false,
        error: `Максимум ${MAX_PINS} закреплённых`,
      });
    }

    // New pin lands above existing ones: MAX(pin_order) + 1.
    const { rows: maxRows } = await client.query(
      'SELECT COALESCE(MAX(pin_order), 0) + 1 AS next FROM user_pins WHERE user_id = $1',
      [userId]
    );
    const next = maxRows[0].next;

    await client.query(
      `INSERT INTO user_pins (user_id, kind, target_id, pin_order)
       VALUES ($1, $2, $3, $4)`,
      [userId, kind, id, next]
    );

    return res.json({ success: true, data: { pin_order: next } });
  } catch (err) {
    console.error('pinItem error:', err);
    return res.status(500).json({ success: false, error: 'Server error' });
  } finally {
    client.release();
  }
};

const unpinItem = async (req, res) => {
  const userId = req.user.id;
  const kind   = parseKind(req.params.kind);
  const id     = parseId(req.params.id);
  if (!kind)  return res.status(400).json({ success: false, error: 'kind must be chat or channel' });
  if (!id)    return res.status(400).json({ success: false, error: 'invalid id' });

  try {
    const { rowCount } = await pool.query(
      `DELETE FROM user_pins
       WHERE user_id = $1 AND kind = $2 AND target_id = $3`,
      [userId, kind, id]
    );
    // Absent-or-already-unpinned is still success — matches the old
    // chats-only controller's idempotent contract.
    return res.json({ success: true, data: { changed: rowCount } });
  } catch (err) {
    console.error('unpinItem error:', err);
    return res.status(500).json({ success: false, error: 'Server error' });
  }
};

// PATCH /api/pins/reorder
// Body: { items: [{ kind, id }, ...] }
//
// Rewrites pin_order so items[0] gets the HIGHEST value and the last
// item gets 1. Runs in a transaction so the list is never observed in
// a half-renumbered state. Items the user isn't a member of (or that
// fail kind validation) are silently dropped — defensive, matches the
// old reorderPins behaviour.
const reorderPins = async (req, res) => {
  const userId = req.user.id;
  const items = Array.isArray(req.body?.items) ? req.body.items : null;
  if (!items) {
    return res.status(400).json({ success: false, error: 'items array required' });
  }

  // Normalise + dedupe. Composite (kind, id) key so the same target id
  // appearing under both kinds doesn't collapse.
  const clean = [];
  const seen = new Set();
  for (const it of items) {
    const kind = parseKind(it?.kind);
    const id   = parseId(it?.id);
    if (!kind || !id) continue;
    const key = `${kind}:${id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    clean.push({ kind, id });
    if (clean.length >= MAX_PINS) break;
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    // Filter to items the user actually belongs to. Done per-kind so
    // the SQL stays clean; the sets are small enough that two queries
    // is cheaper than a UNION + CASE dance.
    const chatIds    = clean.filter(i => i.kind === 'chat').map(i => i.id);
    const channelIds = clean.filter(i => i.kind === 'channel').map(i => i.id);

    const validChatIds = new Set();
    if (chatIds.length) {
      const { rows } = await client.query(
        `SELECT chat_id FROM chat_members
         WHERE user_id = $1 AND is_active = TRUE AND chat_id = ANY($2::int[])`,
        [userId, chatIds]
      );
      for (const r of rows) validChatIds.add(Number(r.chat_id));
    }
    const validChannelIds = new Set();
    if (channelIds.length) {
      const { rows } = await client.query(
        `SELECT channel_id FROM channel_subscribers
         WHERE user_id = $1 AND channel_id = ANY($2::int[])`,
        [userId, channelIds]
      );
      for (const r of rows) validChannelIds.add(Number(r.channel_id));
    }

    const finalOrder = clean.filter(it =>
      it.kind === 'chat' ? validChatIds.has(it.id) : validChannelIds.has(it.id)
    );

    // Wipe all of this user's pins then re-insert in the new order.
    // Simpler (and faster on tiny sets) than computing diffs.
    await client.query('DELETE FROM user_pins WHERE user_id = $1', [userId]);

    const total = finalOrder.length;
    for (let i = 0; i < total; i++) {
      const pinValue = total - i; // [N, N-1, ..., 1]
      await client.query(
        `INSERT INTO user_pins (user_id, kind, target_id, pin_order)
         VALUES ($1, $2, $3, $4)`,
        [userId, finalOrder[i].kind, finalOrder[i].id, pinValue]
      );
    }

    await client.query('COMMIT');
    return res.json({ success: true, data: { order: finalOrder } });
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    console.error('reorderPins error:', err);
    return res.status(500).json({ success: false, error: 'Server error' });
  } finally {
    client.release();
  }
};

module.exports = { pinItem, unpinItem, reorderPins };
