-- Migration 014: Video Notes support
-- Run: psql $DATABASE_URL -f server/db/migrations/014_video_notes.sql

ALTER TABLE messages
  ADD COLUMN IF NOT EXISTS video_note_url TEXT;

ALTER TABLE channel_posts
  ADD COLUMN IF NOT EXISTS video_note_url TEXT;
