-- Migration 009: Reply and Forward support on messages
-- Run: psql $DATABASE_URL -f server/db/migrations/009_reply_forward.sql

ALTER TABLE messages
  ADD COLUMN IF NOT EXISTS reply_to_message_id       INTEGER REFERENCES messages(id)  ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS forwarded_from_user_id    INTEGER REFERENCES users(id)     ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS forwarded_from_channel_id INTEGER REFERENCES channels(id)  ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_messages_reply_to
  ON messages(reply_to_message_id) WHERE reply_to_message_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_messages_fwd_channel
  ON messages(forwarded_from_channel_id) WHERE forwarded_from_channel_id IS NOT NULL;
