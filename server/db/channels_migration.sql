-- Run this against your PostgreSQL database to enable channels

CREATE TABLE IF NOT EXISTS channels (
  id          SERIAL PRIMARY KEY,
  name        VARCHAR(255) NOT NULL,
  username    VARCHAR(64)  NOT NULL UNIQUE,
  description TEXT,
  avatar_url  TEXT,
  created_by  INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at  TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS channel_subscribers (
  id          SERIAL PRIMARY KEY,
  channel_id  INTEGER REFERENCES channels(id) ON DELETE CASCADE,
  user_id     INTEGER REFERENCES users(id)    ON DELETE CASCADE,
  created_at  TIMESTAMPTZ DEFAULT NOW(),
  UNIQUE(channel_id, user_id)
);

CREATE TABLE IF NOT EXISTS channel_posts (
  id          SERIAL PRIMARY KEY,
  channel_id  INTEGER REFERENCES channels(id) ON DELETE CASCADE,
  author_id   INTEGER REFERENCES users(id)    ON DELETE SET NULL,
  content     TEXT NOT NULL,
  created_at  TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_channel_subscribers_user    ON channel_subscribers(user_id);
CREATE INDEX IF NOT EXISTS idx_channel_subscribers_channel ON channel_subscribers(channel_id);
CREATE INDEX IF NOT EXISTS idx_channel_posts_channel       ON channel_posts(channel_id);
