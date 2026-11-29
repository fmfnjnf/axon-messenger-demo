-- Add edit tracking to channel_posts
ALTER TABLE channel_posts ADD COLUMN IF NOT EXISTS is_edited  BOOLEAN     NOT NULL DEFAULT FALSE;
ALTER TABLE channel_posts ADD COLUMN IF NOT EXISTS edited_at  TIMESTAMPTZ;
