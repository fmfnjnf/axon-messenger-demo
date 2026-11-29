-- Migration 010: Per-user chat read watermark
-- Run with: psql $DATABASE_URL -f server/db/migrations/010_chat_member_last_read.sql
--
-- Problem: unread_count was computed from MAX(created_at of user's sent messages)
-- which never cleared when the user *read* without *sending*.  This adds a proper
-- per-user read watermark so the badge clears correctly for all chat types.

ALTER TABLE chat_members
  ADD COLUMN IF NOT EXISTS last_read_at TIMESTAMPTZ NOT NULL DEFAULT NOW();

-- Backfill: give all existing members a watermark that covers their history so
-- a fresh migration doesn't flood everyone with phantom "unread" messages.
-- Use the latest message time in each chat as the initial watermark, falling
-- back to NOW() for empty chats.
UPDATE chat_members cm
SET last_read_at = COALESCE(
  (SELECT MAX(created_at) FROM messages WHERE chat_id = cm.chat_id),
  NOW()
)
WHERE last_read_at <= '1970-01-02 00:00:00+00';  -- only rows that got the bare default

-- Index: speeds up the unread_count subquery that filters on (chat_id, sender_id, created_at)
CREATE INDEX IF NOT EXISTS idx_messages_chat_created
  ON messages (chat_id, created_at);
