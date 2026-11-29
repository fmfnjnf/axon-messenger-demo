-- Migration 001: username support + saved messages + DM chats
-- Run with: psql $DATABASE_URL -f server/db/migrations/001_add_username_saved_messages.sql

-- Optional @username for users
ALTER TABLE users ADD COLUMN IF NOT EXISTS username VARCHAR(32) UNIQUE;

-- Saved Messages and DM support on chats
ALTER TABLE chats
  ADD COLUMN IF NOT EXISTS is_self_chat BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS is_dm        BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS owner_user_id INTEGER REFERENCES users(id) ON DELETE CASCADE;

-- One Saved Messages chat per user at most
CREATE UNIQUE INDEX IF NOT EXISTS idx_chats_self_chat_owner
  ON chats(owner_user_id) WHERE is_self_chat = TRUE;
