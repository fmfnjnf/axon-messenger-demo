-- 026_qr_login_requests.sql
-- QR-code login flow: desktop generates a short-lived token, mobile scans
-- and approves with password, desktop exchanges a one-shot claim_code for
-- real JWT tokens. Rows move through a small state machine and are kept
-- for audit (never DELETEd at runtime; cleanup job or manual sweep).
--
-- status values:
--   pending   — desktop is waiting
--   scanned   — mobile confirmed identity, UI shows desktop info
--   approved  — mobile entered password; claim_code is now valid
--   consumed  — desktop claimed; terminal success state
--   rejected  — mobile cancelled; terminal failure state
--   (expired rows are recognised by `expires_at < NOW()`; no separate status)

CREATE TABLE IF NOT EXISTS qr_login_requests (
  id                    SERIAL PRIMARY KEY,
  token                 VARCHAR(64)  NOT NULL UNIQUE,
  claim_code            VARCHAR(64)  UNIQUE,
  status                VARCHAR(16)  NOT NULL DEFAULT 'pending',
  approved_user_id      INTEGER      REFERENCES users(id) ON DELETE CASCADE,
  desktop_ip            VARCHAR(64),
  desktop_user_agent    TEXT,
  desktop_device_label  VARCHAR(120),
  desktop_location      VARCHAR(120),
  expires_at            TIMESTAMP    NOT NULL,
  created_at            TIMESTAMP    DEFAULT NOW(),
  updated_at            TIMESTAMP    DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_qr_login_token ON qr_login_requests (token);
CREATE INDEX IF NOT EXISTS idx_qr_login_claim ON qr_login_requests (claim_code) WHERE claim_code IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_qr_login_cleanup ON qr_login_requests (expires_at) WHERE status IN ('pending', 'scanned');
