-- 027_chat_folders.sql
-- Telegram-style custom folders: user-defined groupings of chats and channels
-- that surface as swipeable tabs above the chat list.
--
--   chat_folders   — one row per folder owned by a user
--   folder_chats   — polymorphic junction: a row points at EITHER a chat
--                    or a channel, never both (enforced by the CHECK).
--
-- The two partial unique indexes (one per branch) prevent duplicate
-- entries within a folder while ignoring the NULL side, which the default
-- UNIQUE(folder_id, chat_id, channel_id) would not because NULLs are
-- considered distinct.
--
-- The schema is additionally created at boot by an IIFE in db/index.js so
-- fresh dev installs get the tables without running this file manually.

CREATE TABLE IF NOT EXISTS chat_folders (
  id          SERIAL PRIMARY KEY,
  user_id     INTEGER     NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name        VARCHAR(64) NOT NULL,
  icon        VARCHAR(32),
  color       VARCHAR(16),
  sort_order  INTEGER     NOT NULL DEFAULT 0,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_chat_folders_user
  ON chat_folders (user_id, sort_order);

CREATE TABLE IF NOT EXISTS folder_chats (
  id          SERIAL PRIMARY KEY,
  folder_id   INTEGER     NOT NULL REFERENCES chat_folders(id) ON DELETE CASCADE,
  chat_id     INTEGER              REFERENCES chats(id)        ON DELETE CASCADE,
  channel_id  INTEGER              REFERENCES channels(id)     ON DELETE CASCADE,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT  folder_chats_target_check CHECK (
    (chat_id IS NOT NULL AND channel_id IS NULL) OR
    (channel_id IS NOT NULL AND chat_id IS NULL)
  )
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_folder_chats_chat
  ON folder_chats (folder_id, chat_id)    WHERE chat_id    IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS idx_folder_chats_channel
  ON folder_chats (folder_id, channel_id) WHERE channel_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_folder_chats_folder
  ON folder_chats (folder_id);
