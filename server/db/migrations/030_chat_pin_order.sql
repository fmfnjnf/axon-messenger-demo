-- 030_chat_pin_order.sql
-- Per-user custom pin order for chats (Telegram-style).
--
-- 0     — unpinned; row sorts by recency like it always has
-- 1..N  — pinned; higher value = closer to the top. Newly pinned chats
--         get MAX(pin_order) + 1 so they appear above everything else.
-- "Reorder pins" rewrites the sequence in one transaction so gaps can
-- never appear.
--
-- Lives on chat_members because pinning is per-user, not per-chat.

ALTER TABLE chat_members
  ADD COLUMN IF NOT EXISTS pin_order INTEGER NOT NULL DEFAULT 0;

-- Partial index optimises the hot path: "give me this user's pinned
-- chats in their chosen order". Non-pinned rows stay out of the index
-- so it never inflates beyond the working set.
CREATE INDEX IF NOT EXISTS idx_chat_members_user_pin
  ON chat_members (user_id, pin_order DESC)
  WHERE pin_order > 0;
