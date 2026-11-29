-- 032_user_pins.sql
-- Unified per-user pin table for chats AND channels.
--
-- Prior art: 030_chat_pin_order added pin_order to chat_members, which
-- scoped pins to chats only. This table lifts that model into a single
-- address space so channels (and future kinds — bots, folders, etc.)
-- can participate in the same "closer = higher pin_order" ordering,
-- and drag-reorder across mixed kinds Just Works.
--
-- kind:
--   'chat'    → target_id references chats.id
--   'channel' → target_id references channels.id
-- We don't FK target_id (polymorphic) — integrity is enforced at write
-- time by the controller, which only pins things the user is a member
-- of. Orphan rows (chat deleted / channel deleted) are cheap: the list
-- query LEFT JOINs from the real entity, so dangling pins are invisible.

CREATE TABLE IF NOT EXISTS user_pins (
  user_id    INTEGER     NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind       TEXT        NOT NULL CHECK (kind IN ('chat','channel')),
  target_id  INTEGER     NOT NULL,
  pin_order  INTEGER     NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (user_id, kind, target_id)
);

-- Hot path: "give me this user's pinned items in their chosen order".
-- The list is small (cap: 10 per user) so the index is tiny; keeping it
-- (user_id, pin_order DESC) lets the sidebar load pinned items without
-- a sort step.
CREATE INDEX IF NOT EXISTS idx_user_pins_user_order
  ON user_pins (user_id, pin_order DESC);

-- Backfill existing chat pins so nobody loses their pinned list on
-- deploy. Only copies rows where the user is still an active member
-- (drops dead pins from left chats at the same time).
INSERT INTO user_pins (user_id, kind, target_id, pin_order)
SELECT user_id, 'chat', chat_id, pin_order
FROM chat_members
WHERE pin_order > 0 AND is_active = TRUE
ON CONFLICT (user_id, kind, target_id) DO NOTHING;

-- chat_members.pin_order stays in place as a legacy column (nothing
-- reads it after this migration; kept so a rollback to the prior
-- schema on an emergency revert remains possible). A follow-up
-- migration can drop it once the new code has proven stable.
