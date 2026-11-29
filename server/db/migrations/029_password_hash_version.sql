-- 029_password_hash_version.sql
-- Supports a progressive rollout of peppered password hashes without
-- invalidating existing user records.
--
-- version 0 = legacy bcrypt(plaintext, 12)                      — what this table held pre-rollout
-- version 1 = bcrypt(HMAC-SHA256(plaintext, $PASSWORD_PEPPER), 12)  — pepper requires server-side secret
--
-- Legacy users stay on v0 until they next log in successfully, at
-- which point server/utils/password.js rehashes them with the current
-- version transparently (lazy migration).

ALTER TABLE users
  ADD COLUMN IF NOT EXISTS password_hash_version SMALLINT NOT NULL DEFAULT 0;
