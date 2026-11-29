-- Migration 021: Waveform data for voice messages
-- Stores a pre-computed amplitude envelope (≤128 points, 0–255) captured
-- on the client when the voice message is recorded. Rendered by the
-- custom VoicePlayer so old-style flat progress bars are replaced by
-- Telegram-like vertical bars without decoding the full audio on scroll.
--
-- Run: psql $DATABASE_URL -f server/db/migrations/021_voice_waveform.sql

ALTER TABLE messages
  ADD COLUMN IF NOT EXISTS waveform_data JSONB;
