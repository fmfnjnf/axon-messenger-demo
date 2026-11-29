-- Add is_private flag to group chats (default: public)
ALTER TABLE chats ADD COLUMN IF NOT EXISTS is_private BOOLEAN NOT NULL DEFAULT FALSE;
