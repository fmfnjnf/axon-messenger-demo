-- Adds an optional cover-photo URL to user profiles. Mirrors avatar_url:
-- nullable text path, populated by the same /api/files/upload endpoint
-- that already handles avatar uploads. Wide rather than long because the
-- cover is rendered as a 16:9 strip at the top of the Settings hero card.

ALTER TABLE users ADD COLUMN IF NOT EXISTS cover_url VARCHAR(500);
