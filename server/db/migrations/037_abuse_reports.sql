-- ──────────────────────────────────────────────────────────────────────
-- 037 — Public abuse reports (separate table from in-app `reports`)
-- ──────────────────────────────────────────────────────────────────────
--
-- A separate, public-facing intake table so anyone — law enforcement,
-- journalists, NGOs, anonymous tipsters — can file a complaint without
-- holding an account on the platform. Keeping it apart from the
-- authenticated `reports` table avoids polluting the moderator queue
-- with duplicates and makes the legal-response paperwork easier to
-- audit (every public submission has its own ticket id).
--
-- Categories include `legal_request` (for formal data-disclosure
-- requests from authorities) and `copyright` (DMCA-style takedown
-- notices), which don't fit the in-app report taxonomy.
--
-- IP / user-agent are captured for abuse prevention (rate-limiting
-- and detecting automated submissions). They live in the same row as
-- the report itself so a single SELECT gives an operator the full
-- picture without joining against access logs.

CREATE TABLE IF NOT EXISTS abuse_reports (
  id                    SERIAL    PRIMARY KEY,
  ticket_id             TEXT      NOT NULL UNIQUE,
  reporter_email        TEXT      NOT NULL,
  reporter_name         TEXT,
  reporter_organization TEXT,
  category              TEXT      NOT NULL
    CHECK (category IN (
      'csam', 'terrorism', 'drugs', 'extremism', 'doxxing',
      'harassment', 'copyright', 'legal_request', 'other'
    )),
  target_url            TEXT,
  description           TEXT      NOT NULL,
  evidence_url          TEXT,
  status                TEXT      NOT NULL DEFAULT 'received'
    CHECK (status IN ('received', 'triaged', 'resolved', 'dismissed')),
  ip_address            INET,
  user_agent            TEXT,
  reviewed_by           INTEGER   REFERENCES users(id) ON DELETE SET NULL,
  reviewed_at           TIMESTAMP,
  notes                 TEXT,
  created_at            TIMESTAMP NOT NULL DEFAULT NOW()
);

COMMENT ON TABLE abuse_reports IS
  'Public abuse intake — accessible without authentication. Rate-limited per IP. Tickets are append-only as far as the public is concerned; status/notes are operator-side fields.';

CREATE INDEX IF NOT EXISTS idx_abuse_status_created
  ON abuse_reports (status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_abuse_category_created
  ON abuse_reports (category, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_abuse_ip_recent
  ON abuse_reports (ip_address, created_at DESC);
