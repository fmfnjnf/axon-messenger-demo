-- ──────────────────────────────────────────────────────────────────────
-- 038 — Content safety infrastructure: pHash + known-bad list
--       + per-message safety verdict
-- ──────────────────────────────────────────────────────────────────────
--
-- Three orthogonal capabilities, one migration because they share the
-- same boundary (incoming media gets analysed once, results recorded
-- in fields adjacent to the source row):
--
-- 1. image_phash on messages and channel_posts. A 64-bit perceptual
--    hash computed from any image attachment. Lets us:
--      • detect re-uploads of previously banned content
--      • cluster visually-similar uploads from a single bad actor
--      • answer "show me everything that looks like this" forensic
--        queries during an investigation
--    Stored as TEXT (hex) for portability across languages and tools.
--
-- 2. known_bad_hashes — append-only list of hashes flagged by
--    moderators or imported from external sources (when industry
--    feeds become available — IWF / NCMEC). Hamming-distance match
--    on upload triggers auto-hide before the message is broadcast.
--
-- 3. safety_verdict — coarse summary on every reviewed message:
--    'clean', 'flagged_review', 'flagged_blocked', or NULL (not yet
--    analysed). Fast filter for the moderator queue and a clean
--    handle for the rerun-classification endpoint.

ALTER TABLE messages
  ADD COLUMN IF NOT EXISTS image_phash      TEXT,
  ADD COLUMN IF NOT EXISTS safety_verdict   TEXT
    CHECK (safety_verdict IS NULL OR safety_verdict IN ('clean', 'flagged_review', 'flagged_blocked')),
  ADD COLUMN IF NOT EXISTS safety_score     JSONB,   -- raw classifier output kept for audit
  ADD COLUMN IF NOT EXISTS safety_checked_at TIMESTAMP;

ALTER TABLE channel_posts
  ADD COLUMN IF NOT EXISTS image_phash      TEXT,
  ADD COLUMN IF NOT EXISTS safety_verdict   TEXT
    CHECK (safety_verdict IS NULL OR safety_verdict IN ('clean', 'flagged_review', 'flagged_blocked')),
  ADD COLUMN IF NOT EXISTS safety_score     JSONB,
  ADD COLUMN IF NOT EXISTS safety_checked_at TIMESTAMP;

-- Hash lookup needs to be fast. A regular B-tree on TEXT works for
-- exact-match (re-upload of byte-identical-or-near-identical content),
-- which is the >95% case. Hamming-distance scans for near-misses are
-- run as a separate query against known_bad_hashes (small table).
CREATE INDEX IF NOT EXISTS idx_messages_phash
  ON messages (image_phash) WHERE image_phash IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_posts_phash
  ON channel_posts (image_phash) WHERE image_phash IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_messages_safety_verdict
  ON messages (safety_verdict) WHERE safety_verdict IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_posts_safety_verdict
  ON channel_posts (safety_verdict) WHERE safety_verdict IS NOT NULL;

-- ── known_bad_hashes ──────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS known_bad_hashes (
  id           SERIAL    PRIMARY KEY,
  phash        TEXT      NOT NULL UNIQUE,
  category     TEXT      NOT NULL
    CHECK (category IN ('csam', 'terrorism', 'extremism', 'drugs', 'violence', 'other')),
  source       TEXT,    -- 'manual', 'iwf', 'ncmec', 'internal_report', etc.
  added_by     INTEGER   REFERENCES users(id) ON DELETE SET NULL,
  reason       TEXT,
  hit_count    INTEGER   NOT NULL DEFAULT 0,
  last_hit_at  TIMESTAMP,
  created_at   TIMESTAMP NOT NULL DEFAULT NOW()
);

COMMENT ON TABLE known_bad_hashes IS
  'Bank of hashes for content we have decided is not allowed. Hamming-distance match on upload triggers auto-block. Append-only via convention; do not delete rows even when content is "rehabilitated" — recreate hashes if needed for accuracy.';

CREATE INDEX IF NOT EXISTS idx_known_bad_category
  ON known_bad_hashes (category, created_at DESC);
