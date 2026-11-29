-- 028_scheduled_messages.sql
-- Long-press "Send later" queue. Rows park here until scheduled_for
-- passes; the in-process scheduler (see server/index.js) claims due
-- rows, inserts the real messages row, and emits new_message via
-- Socket.io so online recipients see the message immediately.
--
-- Reply support is preserved via reply_to_message_id — if the replied
-- message is later deleted, ON DELETE SET NULL lets the scheduled row
-- still send (just without the reply context).

CREATE TABLE IF NOT EXISTS scheduled_messages (
  id                  SERIAL      PRIMARY KEY,
  chat_id             INTEGER     NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
  sender_id           INTEGER     NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  content             TEXT,
  file_url            VARCHAR(500),
  reply_to_message_id INTEGER              REFERENCES messages(id) ON DELETE SET NULL,
  scheduled_for       TIMESTAMPTZ NOT NULL,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT scheduled_messages_has_payload CHECK (
    content IS NOT NULL OR file_url IS NOT NULL
  )
);

-- Scheduler scans by due time; this covers 99% of its workload.
CREATE INDEX IF NOT EXISTS idx_scheduled_due
  ON scheduled_messages (scheduled_for);

-- UI list endpoints (per chat + per sender).
CREATE INDEX IF NOT EXISTS idx_scheduled_chat
  ON scheduled_messages (chat_id, sender_id);
