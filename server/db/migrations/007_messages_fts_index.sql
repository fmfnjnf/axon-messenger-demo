-- migrate:no-transaction
-- Migration 007: Full-Text Search GIN index on messages.content
--
-- NOTE: CREATE INDEX CONCURRENTLY cannot run inside a transaction block.
-- The migration runner honors the `migrate:no-transaction` directive above
-- and will execute this file without wrapping it in BEGIN/COMMIT.
--
-- Uses the 'simple' dictionary (lowercases, no language-specific stemming)
-- so it works correctly for any language including Russian and English.
-- COALESCE handles NULL content (voice/image-only messages) safely.

CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_messages_fts
  ON messages
  USING GIN (to_tsvector('simple', coalesce(content, '')));
