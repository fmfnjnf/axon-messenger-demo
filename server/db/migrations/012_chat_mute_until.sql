-- Smart per-chat notification mute (self-service, user-facing)
-- Distinct from is_chat_muted (admin-imposed send block)
ALTER TABLE chat_members
  ADD COLUMN IF NOT EXISTS muted_until TIMESTAMPTZ;
