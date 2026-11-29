-- migrate:no-transaction
-- Migration 035: Partial index for media aggregation across the user's chats.
--
-- Powers the global-search discovery panel (/api/media/photos and
-- /api/media/links) so the Photos and Links tabs can pull every
-- attachment / URL the user has access to without scanning the whole
-- messages table per request.
--
-- Why partial?
--   `file_url IS NOT NULL` is highly selective — chat history is
--   dominated by text. Building a full BTREE on `(created_at)` for the
--   media query would carry every text row's pointer for nothing. The
--   partial index only stores rows that satisfy the predicate, so it
--   stays small (one entry per attachment, not per message) and the
--   "ORDER BY created_at DESC LIMIT 50" path becomes an index-only
--   range scan.
--
-- Why image-mime in the predicate?
--   Photos tab specifically wants images; the controller filters by
--   the same predicate so the planner can match the partial index. A
--   second tab (e.g. "Files") could add another partial index later
--   without touching this one.
--
-- The links tab does NOT get its own index here — `content LIKE
-- '%http%'` runs on top of the existing FTS-relevant rows and is
-- cheap enough at small/medium scale. If link aggregation ever shows
-- up in slow-query logs, the right fix is a generated `has_link`
-- boolean column populated by trigger; partial-indexing on a regex
-- expression is brittle.
--
-- CONCURRENTLY keeps live INSERTs working through the build. Cannot
-- run inside a transaction (hence migrate:no-transaction at the top).

CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_messages_media_photos
  ON messages (chat_id, created_at DESC)
  WHERE file_url IS NOT NULL
    AND (file_mime IS NULL OR file_mime LIKE 'image/%');
