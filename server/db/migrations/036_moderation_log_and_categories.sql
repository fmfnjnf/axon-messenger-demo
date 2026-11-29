-- ──────────────────────────────────────────────────────────────────────
-- 036 — Append-only moderation audit log + report categories + auto-hide
-- ──────────────────────────────────────────────────────────────────────
--
-- Two related changes that together let us answer the question
-- "what did we do, when did we know, who decided?" — the question that
-- comes up when (not if) a complaint reaches a regulator.
--
-- 1. moderation_log — append-only history of every moderation action.
--    A trigger blocks UPDATE/DELETE so even an admin with full DB
--    privileges can't quietly rewrite history. Keep it simple:
--    actor, action verb, target identity, free-form reason, optional
--    JSONB metadata for context that doesn't fit the columns.
--
-- 2. reports.category — high-priority structured taxonomy. Existing
--    `reason` stays as user-supplied free text; `category` is the
--    enum we sort and route by. Categories deliberately match common
--    Russian-law touchpoints (CSAM / terrorism / drugs / extremism)
--    so the prioritised queue maps directly to the buckets that
--    require a fast response.
--
-- Forward-only: no DOWN migration. Removing the audit trail isn't
-- something we want to make a one-button undo for.

-- ── moderation_log ────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS moderation_log (
  id               BIGSERIAL  PRIMARY KEY,
  actor_id         INTEGER    REFERENCES users(id) ON DELETE SET NULL,
  -- Stringly-typed but constrained at the application layer; a CHECK
  -- here would force a migration every time we add a new action verb.
  action           TEXT       NOT NULL,
  target_type      TEXT       NOT NULL
    CHECK (target_type IN ('message', 'post', 'user', 'channel', 'chat', 'report')),
  target_id        BIGINT     NOT NULL,
  reason           TEXT,
  source_report_id INTEGER    REFERENCES reports(id) ON DELETE SET NULL,
  metadata         JSONB,
  created_at       TIMESTAMP  NOT NULL DEFAULT NOW()
);

COMMENT ON TABLE moderation_log IS
  'Append-only audit trail of moderation actions. UPDATE and DELETE blocked by trigger; do NOT remove the trigger.';

CREATE INDEX IF NOT EXISTS idx_modlog_target_time
  ON moderation_log (target_type, target_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_modlog_actor_time
  ON moderation_log (actor_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_modlog_action_time
  ON moderation_log (action, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_modlog_report
  ON moderation_log (source_report_id)
  WHERE source_report_id IS NOT NULL;

-- ── Append-only enforcement ───────────────────────────────────────
-- Postgres trigger that raises on UPDATE / DELETE / TRUNCATE. Even a
-- DB user with normal privileges can't bypass this without explicitly
-- dropping the trigger — which itself shows up in pg_event_trigger
-- logs if you want to wire that further.
CREATE OR REPLACE FUNCTION moderation_log_block_mutation()
RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'moderation_log is append-only (% blocked)', TG_OP;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS moderation_log_no_update ON moderation_log;
CREATE TRIGGER moderation_log_no_update
  BEFORE UPDATE OR DELETE ON moderation_log
  FOR EACH ROW EXECUTE FUNCTION moderation_log_block_mutation();

DROP TRIGGER IF EXISTS moderation_log_no_truncate ON moderation_log;
CREATE TRIGGER moderation_log_no_truncate
  BEFORE TRUNCATE ON moderation_log
  FOR EACH STATEMENT EXECUTE FUNCTION moderation_log_block_mutation();

-- ── reports.category ──────────────────────────────────────────────
ALTER TABLE reports
  ADD COLUMN IF NOT EXISTS category TEXT
    CHECK (category IS NULL OR category IN (
      'spam', 'harassment', 'inappropriate', 'misinformation', 'violence',
      'csam', 'terrorism', 'drugs', 'extremism', 'doxxing', 'other'
    ));

-- Faster queries for the prioritised review queue and the auto-hide
-- threshold check (counts pending reports per target).
CREATE INDEX IF NOT EXISTS idx_reports_category
  ON reports (category, status, created_at DESC)
  WHERE category IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_reports_target_recent
  ON reports (target_type, target_id, created_at DESC);
