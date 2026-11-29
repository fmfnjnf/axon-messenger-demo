-- Migration 005: Read receipts for DM messages
-- Adds is_read / read_at to messages.
-- Only populated for DM chats (is_dm = TRUE); group chats and channels are unaffected.

ALTER TABLE messages
  ADD COLUMN IF NOT EXISTS is_read BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS read_at TIMESTAMPTZ;

-- Index on (chat_id, sender_id, is_read) so the batch UPDATE in the
-- message_read socket handler (WHERE chat_id=? AND sender_id!=? AND is_read=FALSE)
-- does an index scan instead of a seq scan on large message tables.
CREATE INDEX IF NOT EXISTS idx_messages_read_receipt
  ON messages (chat_id, sender_id, is_read)
  WHERE is_read = FALSE;
