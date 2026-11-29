CREATE TABLE IF NOT EXISTS channel_chats (
  id         SERIAL PRIMARY KEY,
  channel_id INTEGER NOT NULL UNIQUE REFERENCES channels(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS channel_chat_members (
  id        SERIAL PRIMARY KEY,
  chat_id   INTEGER NOT NULL REFERENCES channel_chats(id) ON DELETE CASCADE,
  user_id   INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  joined_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  left_at   TIMESTAMPTZ,
  UNIQUE (chat_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_ccm_chat_id ON channel_chat_members(chat_id);
CREATE INDEX IF NOT EXISTS idx_ccm_user_id ON channel_chat_members(user_id);

CREATE TABLE IF NOT EXISTS channel_chat_messages (
  id         SERIAL PRIMARY KEY,
  chat_id    INTEGER NOT NULL REFERENCES channel_chats(id) ON DELETE CASCADE,
  user_id    INTEGER          REFERENCES users(id) ON DELETE SET NULL,
  content    TEXT,
  type       VARCHAR(20) NOT NULL DEFAULT 'text'
             CHECK (type IN ('text', 'post_forward', 'video_forward')),
  post_id    INTEGER      REFERENCES channel_posts(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_ccmsg_chat_id ON channel_chat_messages(chat_id);
CREATE INDEX IF NOT EXISTS idx_ccmsg_chat_created ON channel_chat_messages(chat_id, created_at);

-- Bootstrap: create chats for all existing channels
INSERT INTO channel_chats (channel_id)
SELECT id FROM channels
ON CONFLICT DO NOTHING;

-- Bootstrap: add all existing subscribers as chat members
INSERT INTO channel_chat_members (chat_id, user_id)
SELECT cc.id, cs.user_id
FROM channel_subscribers cs
JOIN channel_chats cc ON cc.channel_id = cs.channel_id
ON CONFLICT DO NOTHING;
