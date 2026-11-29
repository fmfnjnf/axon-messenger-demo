-- Migration 024: Voice messages for channel posts
-- Adds voice_url + duration + waveform to channel_posts so the unified
-- composer can publish a voice POST (not just a chat voice message).
-- Run: psql $DATABASE_URL -f server/db/migrations/024_channel_post_voice.sql

ALTER TABLE channel_posts
  ADD COLUMN IF NOT EXISTS voice_url      TEXT,
  ADD COLUMN IF NOT EXISTS voice_duration INTEGER,
  ADD COLUMN IF NOT EXISTS waveform_data  JSONB;
