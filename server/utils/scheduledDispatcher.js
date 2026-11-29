// scheduledDispatcher — periodic worker that promotes due rows from
// scheduled_messages into the live messages table.
//
// Exports `startScheduledDispatcher(io, pool)` which returns a stopper
// function (used in tests / graceful shutdown). In production, server/
// index.js calls it once after the HTTP listener is up.
//
// Concurrency: the claim step `DELETE ... RETURNING` is atomic, so even
// if two workers spin up the same row can only be promoted once. No
// advisory locks needed.

const POLL_INTERVAL_MS = 30_000;
const BATCH_SIZE       = 50;

async function promoteDueMessages(io, pool) {
  // Sweep — fetch a small batch of due rows, then try to atomically
  // claim each via delete-returning. Anything already claimed by a
  // sibling worker returns an empty rowcount and we skip.
  const { rows: candidates } = await pool.query(
    `SELECT id FROM scheduled_messages
     WHERE scheduled_for <= NOW()
     ORDER BY scheduled_for ASC
     LIMIT $1`,
    [BATCH_SIZE]
  );
  if (!candidates.length) return;

  for (const cand of candidates) {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');

      // Atomic claim: returns the row if we won the race, nothing if
      // another worker got there first. All subsequent logic operates
      // on `row` so there is no TOCTOU gap.
      const { rows: claimed } = await client.query(
        `DELETE FROM scheduled_messages WHERE id = $1
         RETURNING id, chat_id, sender_id, content, file_url, reply_to_message_id, scheduled_for`,
        [cand.id]
      );
      if (!claimed.length) {
        await client.query('ROLLBACK');
        continue;
      }
      const row = claimed[0];

      // Sender may have lost membership / been muted / banned since
      // queueing. Drop the message silently in those cases — they
      // forfeited the right to post.
      const { rows: guardRows } = await client.query(
        `SELECT cm.is_active, cm.is_chat_muted, u.is_banned
         FROM chat_members cm
         JOIN users u ON u.id = cm.user_id
         WHERE cm.chat_id = $1 AND cm.user_id = $2`,
        [row.chat_id, row.sender_id]
      );
      const guard = guardRows[0];
      if (!guard || !guard.is_active || guard.is_banned || guard.is_chat_muted) {
        await client.query('COMMIT');
        if (io) {
          io.to(`user_${row.sender_id}`).emit('scheduled_message_failed', {
            id: row.id,
            chat_id: row.chat_id,
            reason: 'not_authorized',
          });
        }
        continue;
      }

      // Insert into messages using the same CTE + decoration shape
      // sendMessage uses, so the emitted payload matches byte-for-byte
      // what an online real-time send would produce.
      const { rows: insRows } = await client.query(
        `WITH ins AS (
           INSERT INTO messages (chat_id, sender_id, content, file_url, reply_to_message_id)
           VALUES ($1, $2, $3, $4, $5)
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
        [row.chat_id, row.sender_id, row.content, row.file_url, row.reply_to_message_id]
      );
      if (!insRows.length) {
        await client.query('ROLLBACK');
        continue;
      }
      await client.query('COMMIT');

      // Assemble + decorate into the same shape the REST sendMessage
      // emits, including the `reply_to` nested object.
      const raw = insRows[0];
      const fullMessage = { ...raw, reactions: [] };
      fullMessage.reply_to = raw.reply_to_message_id ? {
        id:          raw.reply_to_message_id,
        content:     raw.reply_content,
        voice_url:   raw.reply_voice_url,
        file_url:    raw.reply_file_url,
        sender_id:   raw.reply_sender_id,
        sender_name: raw.reply_sender_name,
      } : null;
      delete fullMessage.reply_content;
      delete fullMessage.reply_voice_url;
      delete fullMessage.reply_file_url;
      delete fullMessage.reply_sender_id;
      delete fullMessage.reply_sender_name;

      if (io) {
        // Broadcast like a live send — everyone currently joined to the
        // chat_ room gets new_message.
        io.to(`chat_${row.chat_id}`).emit('new_message', {
          message: fullMessage,
          sender: {
            id: fullMessage.sender_id,
            full_name: fullMessage.sender_name,
            avatar_url: fullMessage.sender_avatar,
          },
        });

        // Sidebar updates for every active member so their unread
        // badge + preview refreshes even without the chat room join.
        const { rows: memberRows } = await pool.query(
          'SELECT user_id, muted_until FROM chat_members WHERE chat_id = $1 AND is_active = TRUE',
          [row.chat_id]
        );
        for (const m of memberRows) {
          const memberMuted = m.muted_until && new Date(m.muted_until) > new Date();
          io.to(`user_${m.user_id}`).emit('sidebar_update', {
            chat_id: row.chat_id,
            last_message: fullMessage.content || null,
            last_message_at: fullMessage.created_at,
            sender_id: fullMessage.sender_id,
            silent: !!memberMuted,
          });
        }

        // Personal confirmation for the sender's UI — drops it from
        // the "Scheduled" list + clears the clock icon badge without
        // requiring a refetch.
        io.to(`user_${row.sender_id}`).emit('scheduled_message_sent', {
          id: row.id,
          chat_id: row.chat_id,
          message: fullMessage,
        });
      }
    } catch (err) {
      try { await client.query('ROLLBACK'); } catch { /* swallowed */ }
      console.error('scheduledDispatcher item error:', err);
    } finally {
      client.release();
    }
  }
}

function startScheduledDispatcher(io, pool) {
  let running = false;
  const tick = async () => {
    if (running) return; // re-entrancy guard if a sweep takes > interval
    running = true;
    try { await promoteDueMessages(io, pool); }
    catch (err) { console.error('scheduledDispatcher sweep error:', err); }
    finally { running = false; }
  };

  // First sweep shortly after boot so a just-restarted server catches
  // anything that queued up during downtime, then settle into the
  // regular interval.
  const bootTimer = setTimeout(tick, 4_000);
  const interval  = setInterval(tick, POLL_INTERVAL_MS);

  return () => {
    clearTimeout(bootTimer);
    clearInterval(interval);
  };
}

module.exports = { startScheduledDispatcher };
