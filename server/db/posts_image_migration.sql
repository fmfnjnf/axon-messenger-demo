-- Run this against your PostgreSQL database to add image support to channel posts

ALTER TABLE channel_posts ADD COLUMN IF NOT EXISTS image_url TEXT;
ALTER TABLE channel_posts ALTER COLUMN content DROP NOT NULL;
