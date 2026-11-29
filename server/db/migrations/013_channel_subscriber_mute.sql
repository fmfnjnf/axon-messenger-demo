-- Per-subscriber notification mute for channels (self-service)
ALTER TABLE channel_subscribers
  ADD COLUMN IF NOT EXISTS muted_until TIMESTAMPTZ;
