-- Password reset codes table
-- Run this once, or let db/index.js auto-apply it on server start.

CREATE TABLE IF NOT EXISTS password_reset_codes (
  id         SERIAL PRIMARY KEY,
  email      VARCHAR(255) NOT NULL,
  code       VARCHAR(6)   NOT NULL,
  expires_at TIMESTAMP    NOT NULL,
  used       BOOLEAN      DEFAULT FALSE,
  created_at TIMESTAMP    DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_reset_codes_email ON password_reset_codes (email);
