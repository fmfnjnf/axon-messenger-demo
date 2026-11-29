-- Migration 011: Per-user message hiding ("Delete for me")
-- Run with: psql $DATABASE_URL -f server/db/migrations/011_message_hidden_for.sql
--
-- Adds a table that records when a user hides a message from their own view
-- without affecting other participants.  "Delete for everyone" continues to use
-- the existing is_deleted flag on the messages row.

CREATE TABLE IF NOT EXISTS message_hidden_for (
  message_id  INT         NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
  user_id     INT         NOT NULL REFERENCES users(id)    ON DELETE CASCADE,
  hidden_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (message_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_message_hidden_for_user
  ON message_hidden_for (user_id);
