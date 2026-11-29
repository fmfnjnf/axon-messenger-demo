-- Track which channel post a message was forwarded from,
-- so deleting the original post can cascade to chat copies.
ALTER TABLE messages
  ADD COLUMN IF NOT EXISTS forwarded_from_post_id INTEGER REFERENCES channel_posts(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_messages_fwd_post_id
  ON messages(forwarded_from_post_id) WHERE forwarded_from_post_id IS NOT NULL;
