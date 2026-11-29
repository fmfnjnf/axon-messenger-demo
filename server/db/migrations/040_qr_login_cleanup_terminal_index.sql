-- 040_qr_login_cleanup_terminal_index.sql
-- Partial index supporting the QR login cleanup job (config/cleanup.js,
-- runQrLoginCleanup). 026 already indexed (expires_at) WHERE status IN
-- ('pending','scanned') for the still-active rows; this complements it
-- by indexing (updated_at) for terminal rows that the cleanup job
-- removes after the audit retention window.
--
-- Without this, the hourly DELETE has to seq-scan the full table to
-- find consumed/rejected rows older than 7 days. Fine at small volume,
-- expensive once the table accumulates real production traffic — and
-- the original 026 author flagged the missing cleanup job in their
-- migration header, so this closes that loop.

CREATE INDEX IF NOT EXISTS idx_qr_login_cleanup_terminal
  ON qr_login_requests (updated_at)
  WHERE status IN ('consumed', 'rejected');
