-- 033_link_previews.sql
-- Cache for Open Graph previews fetched by GET /api/link-preview.
--
-- We don't want to hit remote servers every time a user scrolls a
-- message containing a URL — one query per unique URL with a TTL is
-- enough. Failures are also cached (null title/description/image,
-- fetched_at set) so a broken site doesn't trigger a retry storm when
-- many users view the same chat.
--
-- The TTL is enforced in-controller (see linkPreviewController.js) —
-- keeping it at the app layer means we can bump the window without a
-- migration when we rev the scraper.

CREATE TABLE IF NOT EXISTS link_previews (
  url          TEXT        PRIMARY KEY,
  title        TEXT,
  description  TEXT,
  image        TEXT,
  site_name    TEXT,
  -- error records let us distinguish "not fetched yet" from "we tried
  -- and got 404/timeout". Store the reason for observability.
  error        TEXT,
  fetched_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Used by the TTL sweep: find entries older than X and refresh.
CREATE INDEX IF NOT EXISTS idx_link_previews_fetched_at
  ON link_previews (fetched_at);
