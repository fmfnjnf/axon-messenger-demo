-- 025_sessions_tracking.sql
-- Turn the legacy `sessions` stub into a proper device/session registry so
-- users can see and revoke active logins from Settings → Devices. Existing
-- rows (if any) keep working — the new columns are nullable and only get
-- populated on the next login.

ALTER TABLE sessions
  ADD COLUMN IF NOT EXISTS device_label  VARCHAR(120),
  ADD COLUMN IF NOT EXISTS browser       VARCHAR(60),
  ADD COLUMN IF NOT EXISTS os            VARCHAR(60),
  ADD COLUMN IF NOT EXISTS ip_address    VARCHAR(64),
  ADD COLUMN IF NOT EXISTS location      VARCHAR(120),
  ADD COLUMN IF NOT EXISTS user_agent    TEXT,
  ADD COLUMN IF NOT EXISTS last_active   TIMESTAMP DEFAULT NOW(),
  ADD COLUMN IF NOT EXISTS revoked_at    TIMESTAMP;

-- Legacy schema had `token VARCHAR(500) NOT NULL`. We no longer use this
-- column as a liveness key (session id from the JWT 'sid' claim is now the
-- truth), so drop the NOT NULL so new inserts can leave it empty.
ALTER TABLE sessions ALTER COLUMN token DROP NOT NULL;

-- "Active sessions for this user, newest first" is the hot query on the
-- Devices page. Partial index on revoked_at IS NULL keeps it tiny.
CREATE INDEX IF NOT EXISTS idx_sessions_user_active
  ON sessions (user_id, last_active DESC) WHERE revoked_at IS NULL;
