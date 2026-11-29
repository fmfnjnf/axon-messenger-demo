-- Migration 022: Channel settings overhaul
-- Adds everything required by the new ChannelSettingsModal:
--   • invite_token        — private channels issue share links
--   • comments_enabled    — toggle comments on channel posts
--   • channel_moderators  — owner-delegated moderators
--   • channel_bans        — users blocked from (re-)subscribing
--
-- Run: psql $DATABASE_URL -f server/db/migrations/022_channel_settings.sql

ALTER TABLE channels
  ADD COLUMN IF NOT EXISTS invite_token     TEXT UNIQUE,
  ADD COLUMN IF NOT EXISTS comments_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  ADD COLUMN IF NOT EXISTS is_private       BOOLEAN NOT NULL DEFAULT FALSE;

CREATE TABLE IF NOT EXISTS channel_moderators (
  channel_id INTEGER NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
  user_id    INTEGER NOT NULL REFERENCES users(id)    ON DELETE CASCADE,
  added_by   INTEGER REFERENCES users(id)             ON DELETE SET NULL,
  added_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (channel_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_channel_moderators_user
  ON channel_moderators(user_id);

CREATE TABLE IF NOT EXISTS channel_bans (
  channel_id INTEGER NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
  user_id    INTEGER NOT NULL REFERENCES users(id)    ON DELETE CASCADE,
  banned_by  INTEGER REFERENCES users(id)             ON DELETE SET NULL,
  reason     TEXT,
  banned_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (channel_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_channel_bans_user
  ON channel_bans(user_id);
