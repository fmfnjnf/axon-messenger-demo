-- Migration 023: Voice & video-note support in channel chats
-- Adds media columns to channel_chat_messages and widens the `type`
-- CHECK constraint to allow the new message types.
--
-- Run: psql $DATABASE_URL -f server/db/migrations/023_channel_chat_media.sql

ALTER TABLE channel_chat_messages
  ADD COLUMN IF NOT EXISTS voice_url      TEXT,
  ADD COLUMN IF NOT EXISTS voice_duration INTEGER,
  ADD COLUMN IF NOT EXISTS waveform_data  JSONB,
  ADD COLUMN IF NOT EXISTS video_note_url TEXT;

-- Swap the type CHECK to include voice / video_note.
ALTER TABLE channel_chat_messages
  DROP CONSTRAINT IF EXISTS channel_chat_messages_type_check;

ALTER TABLE channel_chat_messages
  ADD CONSTRAINT channel_chat_messages_type_check
  CHECK (type IN ('text', 'post_forward', 'video_forward', 'voice', 'video_note'));
