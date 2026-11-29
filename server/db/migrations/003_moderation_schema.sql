-- Migration 003: RBAC, reporting, blocking, muting, and soft delete
-- Run with: psql $DATABASE_URL -f server/db/migrations/003_moderation_schema.sql

-- ── 1. Role + ban columns on users ──────────────────────────────────────────
ALTER TABLE users
  ADD COLUMN IF NOT EXISTS role        VARCHAR(20) NOT NULL DEFAULT 'user'
    CHECK (role IN ('user', 'moderator', 'admin')),
  ADD COLUMN IF NOT EXISTS is_banned   BOOLEAN     NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS banned_at   TIMESTAMP,
  ADD COLUMN IF NOT EXISTS banned_by   INTEGER     REFERENCES users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS ban_reason  TEXT;

-- ── 2. Soft delete on messages ───────────────────────────────────────────────
ALTER TABLE messages
  ADD COLUMN IF NOT EXISTS is_deleted  BOOLEAN   NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS deleted_at  TIMESTAMP,
  ADD COLUMN IF NOT EXISTS deleted_by  INTEGER   REFERENCES users(id) ON DELETE SET NULL;

-- ── 3. Soft delete on channel_posts ─────────────────────────────────────────
ALTER TABLE channel_posts
  ADD COLUMN IF NOT EXISTS is_deleted  BOOLEAN   NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS deleted_at  TIMESTAMP,
  ADD COLUMN IF NOT EXISTS deleted_by  INTEGER   REFERENCES users(id) ON DELETE SET NULL;

-- ── 4. User blocks ───────────────────────────────────────────────────────────
-- Symmetric block model: A blocks B means B cannot message or interact with A.
-- Both directions must be checked at query time.
CREATE TABLE IF NOT EXISTS user_blocks (
  id         SERIAL  PRIMARY KEY,
  blocker_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  blocked_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TIMESTAMP DEFAULT NOW(),
  UNIQUE(blocker_id, blocked_id),
  CHECK(blocker_id != blocked_id)
);

-- ── 5. User mutes (time-based) ───────────────────────────────────────────────
-- A user may have multiple mute records; the active one is the latest with
-- muted_until > NOW(). Expired mutes are left in place for audit history.
CREATE TABLE IF NOT EXISTS user_mutes (
  id          SERIAL  PRIMARY KEY,
  user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  muted_by    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  muted_until TIMESTAMP NOT NULL,
  reason      TEXT,
  created_at  TIMESTAMP DEFAULT NOW()
);

-- ── 6. Reports ───────────────────────────────────────────────────────────────
-- target_type identifies what was reported; target_id is the PK of that entity.
-- A reporter can report the same target multiple times (each report is independent).
CREATE TABLE IF NOT EXISTS reports (
  id          SERIAL    PRIMARY KEY,
  reporter_id INTEGER   NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  target_type VARCHAR(20) NOT NULL
    CHECK (target_type IN ('message', 'post', 'chat', 'channel', 'user')),
  target_id   INTEGER   NOT NULL,
  reason      TEXT      NOT NULL,
  status      VARCHAR(20) NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'reviewed', 'rejected')),
  reviewed_by INTEGER   REFERENCES users(id) ON DELETE SET NULL,
  reviewed_at TIMESTAMP,
  action_taken TEXT,
  created_at  TIMESTAMP DEFAULT NOW()
);

-- ── 7. Indexes ───────────────────────────────────────────────────────────────
CREATE INDEX IF NOT EXISTS idx_user_blocks_blocker        ON user_blocks(blocker_id);
CREATE INDEX IF NOT EXISTS idx_user_blocks_blocked        ON user_blocks(blocked_id);
CREATE INDEX IF NOT EXISTS idx_user_mutes_user_until      ON user_mutes(user_id, muted_until);
CREATE INDEX IF NOT EXISTS idx_reports_status             ON reports(status);
CREATE INDEX IF NOT EXISTS idx_reports_target             ON reports(target_type, target_id);
CREATE INDEX IF NOT EXISTS idx_messages_not_deleted       ON messages(chat_id, created_at) WHERE is_deleted = FALSE;
CREATE INDEX IF NOT EXISTS idx_channel_posts_not_deleted  ON channel_posts(channel_id, created_at) WHERE is_deleted = FALSE;
CREATE INDEX IF NOT EXISTS idx_users_role                 ON users(role);
