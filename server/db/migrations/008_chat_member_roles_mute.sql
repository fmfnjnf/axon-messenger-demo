-- Migration 008: Per-chat member roles and chat-level mute
-- Run with: psql $DATABASE_URL -f server/db/migrations/008_chat_member_roles_mute.sql

-- ── 1. Role column on chat_members ──────────────────────────────────────────
-- 'owner' is NOT stored here — owner is derived from chats.created_by.
-- This column tracks members promoted to 'admin' within the chat.
ALTER TABLE chat_members
  ADD COLUMN IF NOT EXISTS role VARCHAR(20) NOT NULL DEFAULT 'member'
    CHECK (role IN ('member', 'admin'));

-- ── 2. Per-chat mute flag ────────────────────────────────────────────────────
-- When TRUE, the user cannot send messages in this specific chat.
-- Independent of the global user_mutes (spam-based) system.
ALTER TABLE chat_members
  ADD COLUMN IF NOT EXISTS is_chat_muted BOOLEAN NOT NULL DEFAULT FALSE;

-- ── 3. Index for fast mute lookups ───────────────────────────────────────────
CREATE INDEX IF NOT EXISTS idx_chat_members_muted
  ON chat_members(chat_id, user_id)
  WHERE is_chat_muted = TRUE;
