-- 031_message_file_metadata.sql
-- Extend messages with rich file metadata so non-image attachments
-- (PDF / Office docs / archives / generic video+audio) can render as
-- document cards with name + size + download, instead of the current
-- image-only file_url + "just show a thumbnail" assumption.
--
-- Existing rows keep file_url populated (image semantics). The new
-- columns default to NULL — UI falls back to "image" for file_url
-- rows without metadata, matching legacy behaviour.

ALTER TABLE messages
  ADD COLUMN IF NOT EXISTS file_name VARCHAR(500),
  ADD COLUMN IF NOT EXISTS file_size BIGINT,
  ADD COLUMN IF NOT EXISTS file_mime VARCHAR(120);
