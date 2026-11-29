-- Migration 006: add event_type column to spam_events
-- Run with: psql $DATABASE_URL -f server/db/migrations/006_add_event_type_to_spam_events.sql

ALTER TABLE spam_events
  ADD COLUMN IF NOT EXISTS event_type VARCHAR(30) NOT NULL DEFAULT 'message_spam'
    CHECK (event_type IN ('rate_limit', 'message_spam', 'connection_flood'));

-- Back-fill any rows that predate this column (added via DEFAULT above, but make intent explicit)
UPDATE spam_events SET event_type = 'message_spam' WHERE event_type IS NULL;
