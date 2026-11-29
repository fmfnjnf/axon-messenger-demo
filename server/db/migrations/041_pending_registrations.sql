-- Pending registrations — holds the data a user submitted at /register
-- BEFORE they prove ownership of the email address.
--
-- Flow:
--   1. POST /api/auth/register inserts a row here (NOT in users) and
--      emails a 6-digit code to the candidate's address.
--   2. POST /api/auth/verify-registration looks up the latest unused
--      row by email, validates the code, and promotes it: the columns
--      below are copied into users, this row is marked used.
--
-- Why store password_hash here instead of re-hashing at verify time:
--   The candidate's plaintext never sits server-side between the two
--   requests. Hashing at insert means the verify step is a pure SQL
--   move + JWT issue — no bcrypt round on the hot verification path.
--
-- Row lifecycle:
--   • used=TRUE        — already consumed (success) OR superseded by a
--                        re-request from the same email (see below)
--   • expires_at past  — code rotted, controller treats as invalid
--   • attempts >= MAX  — controller marks used=TRUE to lock further tries
--
-- A re-request from the same email marks any prior pending row as
-- used=TRUE before inserting a fresh one, so an old leaked code from
-- a previous attempt can't be redeemed alongside the new one.

CREATE TABLE IF NOT EXISTS pending_registrations (
  id                    SERIAL       PRIMARY KEY,
  email                 VARCHAR(255) NOT NULL,
  full_name             VARCHAR(255) NOT NULL,
  username              VARCHAR(64),
  password_hash         TEXT         NOT NULL,
  password_hash_version SMALLINT     NOT NULL DEFAULT 0,
  code                  VARCHAR(6)   NOT NULL,
  expires_at            TIMESTAMP    NOT NULL,
  used                  BOOLEAN      NOT NULL DEFAULT FALSE,
  attempts              INTEGER      NOT NULL DEFAULT 0,
  created_at            TIMESTAMP    NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_pending_registrations_email
  ON pending_registrations (email);
