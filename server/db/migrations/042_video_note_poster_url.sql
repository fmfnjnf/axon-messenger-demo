-- Migration 042: Video Note poster URLs (server-generated thumbnails)
-- Run: psql $DATABASE_URL -f server/db/migrations/042_video_note_poster_url.sql
--
-- Stores the URL of a server-side-generated JPEG poster (first frame
-- extracted via ffmpeg at upload time) so the client can render the
-- thumbnail as a tiny <img> instead of downloading the full ~5 MB video
-- and capturing the frame in-browser. New uploads populate this; rows
-- with NULL fall back to the client-side capture pipeline so existing
-- video notes keep working.

ALTER TABLE messages
  ADD COLUMN IF NOT EXISTS video_note_poster_url TEXT;

ALTER TABLE channel_posts
  ADD COLUMN IF NOT EXISTS video_note_poster_url TEXT;

ALTER TABLE channel_chat_messages
  ADD COLUMN IF NOT EXISTS video_note_poster_url TEXT;
