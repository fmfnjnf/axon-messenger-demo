-- Migration 002: DM soft-delete + unique DM pair constraint
-- Run with: psql $DATABASE_URL -f server/db/migrations/002_dm_soft_delete.sql
--
-- Why:
--   Previously, leaveChat did a hard DELETE from chat_members. The startDm
--   lookup required COUNT(*) = 2, so after a user left the count became 1,
--   the chat wasn't found, and a new duplicate DM was created.
--   This migration introduces soft-delete on chat_members for DMs and adds
--   a DB-level unique constraint to guarantee one DM per user pair.

-- ── 1. Soft-delete columns on chat_members ───────────────────────────────────
ALTER TABLE chat_members
  ADD COLUMN IF NOT EXISTS is_active BOOLEAN NOT NULL DEFAULT TRUE,
  ADD COLUMN IF NOT EXISTS left_at   TIMESTAMP;

-- ── 2. Canonical (sorted) user-pair columns on chats ────────────────────────
--   dm_user1_id is always the smaller user id, dm_user2_id the larger.
--   Enforced deterministically in the application layer before every INSERT.
ALTER TABLE chats
  ADD COLUMN IF NOT EXISTS dm_user1_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
  ADD COLUMN IF NOT EXISTS dm_user2_id INTEGER REFERENCES users(id) ON DELETE CASCADE;

-- ── 3. Unique index: one DM per ordered user pair ────────────────────────────
CREATE UNIQUE INDEX IF NOT EXISTS idx_chats_dm_pair
  ON chats(dm_user1_id, dm_user2_id)
  WHERE is_dm = TRUE;

-- ── 4. Back-fill existing DM chats ───────────────────────────────────────────
--   For each DM chat with exactly 2 members, populate dm_user1_id/dm_user2_id.
--   If duplicate DM chats exist for the same pair (the original bug), keep the
--   newest one (set its pair columns) and leave older duplicates with NULLs so
--   the unique index isn't violated.
WITH ranked AS (
  SELECT
    c.id                                                              AS chat_id,
    MIN(cm.user_id)                                                   AS uid1,
    MAX(cm.user_id)                                                   AS uid2,
    ROW_NUMBER() OVER (
      PARTITION BY MIN(cm.user_id), MAX(cm.user_id)
      ORDER BY c.created_at DESC
    )                                                                  AS rn
  FROM chats c
  JOIN chat_members cm ON cm.chat_id = c.id
  WHERE c.is_dm = TRUE
  GROUP BY c.id
  HAVING COUNT(cm.user_id) = 2
)
UPDATE chats
SET
  dm_user1_id = CASE WHEN ranked.rn = 1 THEN ranked.uid1 ELSE NULL END,
  dm_user2_id = CASE WHEN ranked.rn = 1 THEN ranked.uid2 ELSE NULL END
FROM ranked
WHERE chats.id = ranked.chat_id;
