-- Migration 004: spam event log
-- Run with: psql $DATABASE_URL -f server/db/migrations/004_spam_events.sql

CREATE TABLE IF NOT EXISTS spam_events (
  id         SERIAL   PRIMARY KEY,
  user_id    INTEGER  NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  reason     TEXT     NOT NULL,
  severity   VARCHAR(10) NOT NULL CHECK (severity IN ('low', 'medium', 'high')),
  action     VARCHAR(20) NOT NULL CHECK (action IN ('warn', 'mute')),
  created_at TIMESTAMP DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_spam_events_user ON spam_events(user_id, created_at);
