const { Pool } = require('pg');
require('dotenv').config();

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  max: 25,               // up from the default 10 — handles bursts at 100+ concurrent users
  idleTimeoutMillis: 30000, // release idle clients after 30 s to avoid stale connections
});

pool.on('error', (err) => {
  console.error('Unexpected error on idle client', err);
});

// Auto-migrate: add image_url column and make content nullable
(async () => {
  try {
    await pool.query('ALTER TABLE channel_posts ADD COLUMN IF NOT EXISTS image_url TEXT');
    await pool.query('ALTER TABLE channel_posts ALTER COLUMN content DROP NOT NULL');
  } catch (err) {
    // Table may not exist yet on first run — that's fine
    if (err.code !== '42P01') console.error('Migration error:', err.message);
  }
})();

// Auto-migrate: create reactions table
(async () => {
  try {
    await pool.query(`
      CREATE TABLE IF NOT EXISTS reactions (
        id            SERIAL PRIMARY KEY,
        user_id       INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        message_id    INTEGER REFERENCES messages(id) ON DELETE CASCADE,
        post_id       INTEGER REFERENCES channel_posts(id) ON DELETE CASCADE,
        reaction_type VARCHAR(20) NOT NULL,
        created_at    TIMESTAMP DEFAULT NOW(),
        CONSTRAINT reactions_target_check CHECK (
          (message_id IS NOT NULL AND post_id IS NULL) OR
          (post_id IS NOT NULL AND message_id IS NULL)
        )
      )
    `);
    // One reaction per user per message
    await pool.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS idx_reactions_user_message
        ON reactions(user_id, message_id) WHERE message_id IS NOT NULL
    `);
    // One reaction per user per post
    await pool.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS idx_reactions_user_post
        ON reactions(user_id, post_id) WHERE post_id IS NOT NULL
    `);
    // Fast lookups when aggregating
    await pool.query(`
      CREATE INDEX IF NOT EXISTS idx_reactions_message_id
        ON reactions(message_id) WHERE message_id IS NOT NULL
    `);
    await pool.query(`
      CREATE INDEX IF NOT EXISTS idx_reactions_post_id
        ON reactions(post_id) WHERE post_id IS NOT NULL
    `);
  } catch (err) {
    console.error('Reactions migration error:', err.message);
  }
})();

// Auto-migrate: create password_reset_codes table
(async () => {
  try {
    await pool.query(`
      CREATE TABLE IF NOT EXISTS password_reset_codes (
        id         SERIAL PRIMARY KEY,
        email      VARCHAR(255) NOT NULL,
        code       VARCHAR(6)   NOT NULL,
        expires_at TIMESTAMP    NOT NULL,
        used       BOOLEAN      DEFAULT FALSE,
        attempts   INTEGER      DEFAULT 0,
        created_at TIMESTAMP    DEFAULT NOW()
      )
    `);
    await pool.query(
      'CREATE INDEX IF NOT EXISTS idx_reset_codes_email ON password_reset_codes (email)'
    );
    // Add attempts column to existing tables that were created before this migration
    await pool.query(
      'ALTER TABLE password_reset_codes ADD COLUMN IF NOT EXISTS attempts INTEGER DEFAULT 0'
    );
  } catch (err) {
    console.error('Password reset migration error:', err.message);
  }
})();

// Auto-migrate: add voice message columns to messages table
(async () => {
  try {
    await pool.query('ALTER TABLE messages ADD COLUMN IF NOT EXISTS voice_url      TEXT');
    await pool.query('ALTER TABLE messages ADD COLUMN IF NOT EXISTS voice_duration INTEGER');
  } catch (err) {
    if (err.code !== '42P01') console.error('Voice migration error:', err.message);
  }
})();

// Auto-migrate: message editing support
(async () => {
  try {
    await pool.query('ALTER TABLE messages ADD COLUMN IF NOT EXISTS is_edited BOOLEAN NOT NULL DEFAULT FALSE');
    await pool.query('ALTER TABLE messages ADD COLUMN IF NOT EXISTS edited_at TIMESTAMP');
  } catch (err) {
    if (err.code !== '42P01') console.error('Edit migration error:', err.message);
  }
})();

// Auto-migrate: create polls tables
(async () => {
  try {
    await pool.query(`
      CREATE TABLE IF NOT EXISTS polls (
        id              SERIAL PRIMARY KEY,
        chat_id         INTEGER NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
        creator_id      INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        question        VARCHAR(500) NOT NULL,
        is_anonymous    BOOLEAN DEFAULT FALSE,
        multiple_choice BOOLEAN DEFAULT FALSE,
        created_at      TIMESTAMP DEFAULT NOW()
      )
    `)
    await pool.query(`
      CREATE TABLE IF NOT EXISTS poll_options (
        id        SERIAL PRIMARY KEY,
        poll_id   INTEGER NOT NULL REFERENCES polls(id) ON DELETE CASCADE,
        text      VARCHAR(200) NOT NULL,
        order_num SMALLINT DEFAULT 0
      )
    `)
    await pool.query(`
      CREATE TABLE IF NOT EXISTS poll_votes (
        id         SERIAL PRIMARY KEY,
        poll_id    INTEGER NOT NULL REFERENCES polls(id) ON DELETE CASCADE,
        option_id  INTEGER NOT NULL REFERENCES poll_options(id) ON DELETE CASCADE,
        user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        created_at TIMESTAMP DEFAULT NOW(),
        UNIQUE(poll_id, option_id, user_id)
      )
    `)
    await pool.query(`CREATE INDEX IF NOT EXISTS idx_poll_votes_poll_user ON poll_votes(poll_id, user_id)`)
    await pool.query(`ALTER TABLE messages ADD COLUMN IF NOT EXISTS poll_id INTEGER REFERENCES polls(id) ON DELETE SET NULL`)
    await pool.query(`ALTER TABLE polls ALTER COLUMN chat_id DROP NOT NULL`)
    await pool.query(`ALTER TABLE polls ADD COLUMN IF NOT EXISTS channel_id INTEGER REFERENCES channels(id) ON DELETE CASCADE`)
    await pool.query(`ALTER TABLE channel_posts ADD COLUMN IF NOT EXISTS poll_id INTEGER REFERENCES polls(id) ON DELETE SET NULL`)
  } catch (err) {
    console.error('Polls migration error:', err.message)
  }
})();

// Auto-migrate: add is_private to chats
(async () => {
  try {
    await pool.query('ALTER TABLE chats ADD COLUMN IF NOT EXISTS is_private BOOLEAN NOT NULL DEFAULT FALSE');
  } catch (err) {
    if (err.code !== '42P01') console.error('Privacy migration error:', err.message);
  }
})();

// Auto-migrate: add video_comment type to channel_chat_messages
(async () => {
  try {
    await pool.query(`
      ALTER TABLE channel_chat_messages
        DROP CONSTRAINT IF EXISTS channel_chat_messages_type_check
    `);
    await pool.query(`
      ALTER TABLE channel_chat_messages
        ADD CONSTRAINT channel_chat_messages_type_check
        CHECK (type IN ('text', 'post_forward', 'video_forward', 'video_comment'))
    `);
  } catch (err) {
    if (err.code !== '42P01') console.error('Video comment type migration error:', err.message);
  }
})();

// Auto-migrate: pinned messages tables
(async () => {
  try {
    await pool.query(`
      CREATE TABLE IF NOT EXISTS pinned_messages (
        id         SERIAL PRIMARY KEY,
        chat_id    INTEGER NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
        message_id INTEGER NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
        pinned_by  INTEGER REFERENCES users(id) ON DELETE SET NULL,
        pinned_at  TIMESTAMPTZ DEFAULT NOW(),
        UNIQUE(chat_id, message_id)
      )
    `);
    await pool.query(`
      CREATE INDEX IF NOT EXISTS idx_pinned_messages_chat ON pinned_messages(chat_id)
    `);
    await pool.query(`
      CREATE TABLE IF NOT EXISTS pinned_channel_posts (
        id         SERIAL PRIMARY KEY,
        channel_id INTEGER NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
        post_id    INTEGER NOT NULL REFERENCES channel_posts(id) ON DELETE CASCADE,
        pinned_by  INTEGER REFERENCES users(id) ON DELETE SET NULL,
        pinned_at  TIMESTAMPTZ DEFAULT NOW(),
        UNIQUE(channel_id, post_id)
      )
    `);
    await pool.query(`
      CREATE INDEX IF NOT EXISTS idx_pinned_channel_posts ON pinned_channel_posts(channel_id)
    `);
    await pool.query(`
      CREATE TABLE IF NOT EXISTS pinned_channel_chat_messages (
        id         SERIAL PRIMARY KEY,
        chat_id    INTEGER NOT NULL REFERENCES channel_chats(id) ON DELETE CASCADE,
        message_id INTEGER NOT NULL REFERENCES channel_chat_messages(id) ON DELETE CASCADE,
        pinned_by  INTEGER REFERENCES users(id) ON DELETE SET NULL,
        pinned_at  TIMESTAMPTZ DEFAULT NOW(),
        UNIQUE(chat_id, message_id)
      )
    `);
    await pool.query(`
      CREATE INDEX IF NOT EXISTS idx_pinned_channel_chat_msgs ON pinned_channel_chat_messages(chat_id)
    `);
  } catch (err) {
    console.error('Pinned messages migration error:', err.message);
  }
})();

// Auto-migrate: channel chat member roles and mute
(async () => {
  try {
    await pool.query(`
      ALTER TABLE channel_chat_members
        ADD COLUMN IF NOT EXISTS role VARCHAR(20) NOT NULL DEFAULT 'member'
        CHECK (role IN ('member', 'moderator'))
    `);
    await pool.query(`
      ALTER TABLE channel_chat_members
        ADD COLUMN IF NOT EXISTS muted_until TIMESTAMPTZ
    `);
  } catch (err) {
    if (err.code !== '42P01') console.error('Channel chat roles migration error:', err.message);
  }
})();

// Auto-migrate: track which channel post a forwarded message came from
(async () => {
  try {
    await pool.query(
      'ALTER TABLE messages ADD COLUMN IF NOT EXISTS forwarded_from_post_id INTEGER REFERENCES channel_posts(id) ON DELETE SET NULL'
    );
    await pool.query(
      'CREATE INDEX IF NOT EXISTS idx_messages_fwd_post_id ON messages(forwarded_from_post_id) WHERE forwarded_from_post_id IS NOT NULL'
    );
  } catch (err) {
    if (err.code !== '42P01') console.error('forward_post_id migration error:', err.message);
  }
})();

// Auto-migrate: add bio and last_seen to users table
(async () => {
  try {
    await pool.query('ALTER TABLE users ADD COLUMN IF NOT EXISTS bio TEXT');
    await pool.query('ALTER TABLE users ADD COLUMN IF NOT EXISTS last_seen TIMESTAMPTZ');
  } catch (err) {
    console.error('Profile fields migration error:', err.message);
  }
})();

// Auto-migrate: file metadata on messages. file_url already existed
// for image attachments; these columns extend it with friendly name,
// byte size, and MIME so the message renderer can branch into document
// / audio / video cards instead of always treating file_url as an
// image. See migrations/031_message_file_metadata.sql.
(async () => {
  try {
    await pool.query('ALTER TABLE messages ADD COLUMN IF NOT EXISTS file_name VARCHAR(500)');
    await pool.query('ALTER TABLE messages ADD COLUMN IF NOT EXISTS file_size BIGINT');
    await pool.query('ALTER TABLE messages ADD COLUMN IF NOT EXISTS file_mime VARCHAR(120)');
    // Intrinsic pixel dimensions for image attachments — written once at
    // upload time via sharp metadata. The client uses these to set the
    // bubble's aspect-ratio inline, so the slot reserves the exact final
    // geometry before the blob downloads (eliminates layout shift on
    // photo loads). Nullable: legacy rows stay null and the client falls
    // back to a default ratio; documents / audio / video also leave them
    // null. Plain INTEGER — 8 MP is 3840 wide, fits comfortably.
    await pool.query('ALTER TABLE messages ADD COLUMN IF NOT EXISTS file_width INTEGER');
    await pool.query('ALTER TABLE messages ADD COLUMN IF NOT EXISTS file_height INTEGER');
  } catch (err) {
    if (err.code !== '42P01') console.error('File metadata migration error:', err.message);
  }
})();

// Auto-migrate: per-user chat pin order. chat_members is the right
// home — pinning is personal, not a shared chat attribute. See
// migrations/030_chat_pin_order.sql for the full rationale.
(async () => {
  try {
    await pool.query(
      'ALTER TABLE chat_members ADD COLUMN IF NOT EXISTS pin_order INTEGER NOT NULL DEFAULT 0'
    );
    await pool.query(`
      CREATE INDEX IF NOT EXISTS idx_chat_members_user_pin
        ON chat_members (user_id, pin_order DESC)
        WHERE pin_order > 0
    `);
  } catch (err) {
    if (err.code !== '42P01') console.error('Chat pin_order migration error:', err.message);
  }
})();

// Auto-migrate: link channel_chat_messages rows that were MIRRORED from
// a post comment back to the originating row. commentController's
// addComment creates one post_comments row AND one channel_chat_messages
// row with the same content; without a hard link deletes on either
// side leave an orphan on the other — the symptom the user reported
// ("удалил в чате — комментарий остался под постом").
//
// ON DELETE CASCADE on this FK means deleting the post_comment
// auto-removes the mirror. The reverse direction (chat → comment) is
// handled in deleteChatMessage so we can still emit the
// comment_deleted socket event to post viewers.
//
// Backfill pairs legacy orphans by (post_id, user_id, content). Not
// bulletproof when the same user posted the exact same comment twice,
// but the worst case is slightly wrong pairing inside that ambiguous
// group — still better than permanent orphans.
(async () => {
  try {
    await pool.query(`
      ALTER TABLE channel_chat_messages
        ADD COLUMN IF NOT EXISTS source_comment_id INTEGER
          REFERENCES post_comments(id) ON DELETE CASCADE
    `);
    await pool.query(`
      CREATE INDEX IF NOT EXISTS idx_ccmsg_source_comment
        ON channel_chat_messages(source_comment_id)
        WHERE source_comment_id IS NOT NULL
    `);
    // One-shot backfill — pair legacy orphans.
    await pool.query(`
      UPDATE channel_chat_messages ccm
      SET source_comment_id = pc.id
      FROM post_comments pc
      WHERE ccm.post_id = pc.post_id
        AND ccm.user_id = pc.user_id
        AND ccm.content = pc.content
        AND ccm.source_comment_id IS NULL
        AND ccm.type = 'text'
    `);
  } catch (err) {
    if (err.code !== '42P01') console.error('source_comment_id migration error:', err.message);
  }
})();

// Auto-migrate: channel_chat_messages edit support. Without these
// columns the author-edit endpoint can't stamp edit state so the
// client can't render a "(edited)" marker or keep caches honest.
(async () => {
  try {
    await pool.query(
      'ALTER TABLE channel_chat_messages ADD COLUMN IF NOT EXISTS is_edited BOOLEAN NOT NULL DEFAULT FALSE'
    );
    await pool.query(
      'ALTER TABLE channel_chat_messages ADD COLUMN IF NOT EXISTS edited_at TIMESTAMPTZ'
    );
  } catch (err) {
    if (err.code !== '42P01') console.error('Channel chat edit columns migration error:', err.message);
  }
})();

// Auto-migrate: password_hash_version — stamps each row with the
// hashing scheme used (0 = legacy bare bcrypt, 1 = peppered). Enables
// zero-disruption rollout of HMAC-pepper via lazy rehash on login.
(async () => {
  try {
    await pool.query(
      'ALTER TABLE users ADD COLUMN IF NOT EXISTS password_hash_version SMALLINT NOT NULL DEFAULT 0'
    );
  } catch (err) {
    if (err.code !== '42P01') console.error('Password version migration error:', err.message);
  }
})();

// Auto-migrate: scheduled_messages — queue backing the "Send later"
// long-press gesture. Promoted into messages by an interval worker in
// server/index.js once scheduled_for passes. See migrations/028.
(async () => {
  try {
    await pool.query(`
      CREATE TABLE IF NOT EXISTS scheduled_messages (
        id                  SERIAL      PRIMARY KEY,
        chat_id             INTEGER     NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
        sender_id           INTEGER     NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        content             TEXT,
        file_url            VARCHAR(500),
        reply_to_message_id INTEGER              REFERENCES messages(id) ON DELETE SET NULL,
        scheduled_for       TIMESTAMPTZ NOT NULL,
        created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        CONSTRAINT scheduled_messages_has_payload CHECK (
          content IS NOT NULL OR file_url IS NOT NULL
        )
      )
    `);
    await pool.query(`
      CREATE INDEX IF NOT EXISTS idx_scheduled_due
        ON scheduled_messages (scheduled_for)
    `);
    await pool.query(`
      CREATE INDEX IF NOT EXISTS idx_scheduled_chat
        ON scheduled_messages (chat_id, sender_id)
    `);
  } catch (err) {
    console.error('Scheduled messages migration error:', err.message);
  }
})();

// Auto-migrate: chat folders (Telegram-style custom groupings over chats +
// channels). Full schema lives in migrations/027_chat_folders.sql; this
// IIFE keeps dev installs in sync without a manual migration step.
// folder_chats is polymorphic — each row attaches EITHER a chat or a
// channel, enforced by the CHECK constraint. The two partial unique
// indexes prevent duplicates while tolerating the NULL side.
(async () => {
  try {
    await pool.query(`
      CREATE TABLE IF NOT EXISTS chat_folders (
        id         SERIAL PRIMARY KEY,
        user_id    INTEGER     NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        name       VARCHAR(64) NOT NULL,
        icon       VARCHAR(32),
        color      VARCHAR(16),
        sort_order INTEGER     NOT NULL DEFAULT 0,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `);
    await pool.query(`
      CREATE INDEX IF NOT EXISTS idx_chat_folders_user
        ON chat_folders (user_id, sort_order)
    `);
    await pool.query(`
      CREATE TABLE IF NOT EXISTS folder_chats (
        id         SERIAL PRIMARY KEY,
        folder_id  INTEGER     NOT NULL REFERENCES chat_folders(id) ON DELETE CASCADE,
        chat_id    INTEGER              REFERENCES chats(id)        ON DELETE CASCADE,
        channel_id INTEGER              REFERENCES channels(id)     ON DELETE CASCADE,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        CONSTRAINT folder_chats_target_check CHECK (
          (chat_id IS NOT NULL AND channel_id IS NULL) OR
          (channel_id IS NOT NULL AND chat_id IS NULL)
        )
      )
    `);
    await pool.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS idx_folder_chats_chat
        ON folder_chats (folder_id, chat_id)    WHERE chat_id    IS NOT NULL
    `);
    await pool.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS idx_folder_chats_channel
        ON folder_chats (folder_id, channel_id) WHERE channel_id IS NOT NULL
    `);
    await pool.query(`
      CREATE INDEX IF NOT EXISTS idx_folder_chats_folder
        ON folder_chats (folder_id)
    `);
  } catch (err) {
    console.error('Chat folders migration error:', err.message);
  }
})();

// Auto-migrate: pending_registrations — holds the data submitted at
// /register before email verification lands. Mirrors the
// password_reset_codes shape (code + expires_at + used + attempts)
// plus the user columns we'll promote into users on successful verify.
// Full schema and rationale live in migrations/041_pending_registrations.sql.
(async () => {
  try {
    await pool.query(`
      CREATE TABLE IF NOT EXISTS pending_registrations (
        id                    SERIAL       PRIMARY KEY,
        email                 VARCHAR(255) NOT NULL,
        full_name             VARCHAR(255) NOT NULL,
        username              VARCHAR(64),
        password_hash         TEXT         NOT NULL,
        password_hash_version SMALLINT     NOT NULL DEFAULT 0,
        code                  VARCHAR(6)   NOT NULL,
        expires_at            TIMESTAMP    NOT NULL,
        used                  BOOLEAN      NOT NULL DEFAULT FALSE,
        attempts              INTEGER      NOT NULL DEFAULT 0,
        created_at            TIMESTAMP    NOT NULL DEFAULT NOW()
      )
    `);
    await pool.query(`
      CREATE INDEX IF NOT EXISTS idx_pending_registrations_email
        ON pending_registrations (email)
    `);
  } catch (err) {
    console.error('Pending registrations migration error:', err.message);
  }
})();

module.exports = pool;
