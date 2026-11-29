const crypto = require('node:crypto');
const { Client } = require('pg');
require('dotenv').config({ quiet: true });
const { hashPassword } = require('../utils/password');

const accounts = [
  { name: 'Mira Demo', username: 'mira_demo', email: 'mira@example.test' },
  { name: 'Lev Demo', username: 'lev_demo', email: 'lev@example.test' },
];

async function seed() {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString || process.env.NODE_ENV === 'production') {
    throw new Error('Set DATABASE_URL to a local axon_demo development database.');
  }

  const database = new URL(connectionString);
  const localHosts = ['localhost', '127.0.0.1', '[::1]'];
  if (!localHosts.includes(database.hostname) || database.pathname !== '/axon_demo') {
    throw new Error('The demo seed only runs on a local database named axon_demo.');
  }

  const password = crypto.randomBytes(16).toString('base64url');
  const { hash, version } = await hashPassword(password);
  const client = new Client({ connectionString, connectionTimeoutMillis: 5000 });
  await client.connect();
  try {
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock(713014, 1)');

    const userIds = [];
    for (const account of accounts) {
      const { rows: [user] } = await client.query(
        `INSERT INTO users (full_name, username, email, password_hash, password_hash_version)
         VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (email) DO UPDATE SET
           password_hash = EXCLUDED.password_hash,
           password_hash_version = EXCLUDED.password_hash_version
         RETURNING id`,
        [account.name, account.username, account.email, hash, version],
      );
      userIds.push(user.id);
    }
    const [miraId, levId] = userIds;

    const chatName = 'AXON demo chat';
    const existingChat = await client.query(
      'SELECT id FROM chats WHERE name = $1 AND created_by = $2', [chatName, miraId],
    );
    if (!existingChat.rowCount) {
      const { rows: [chat] } = await client.query(
        'INSERT INTO chats (name, created_by) VALUES ($1, $2) RETURNING id', [chatName, miraId],
      );
      await client.query(
        'INSERT INTO chat_members (chat_id, user_id) VALUES ($1, $2), ($1, $3)',
        [chat.id, miraId, levId],
      );
      await client.query(
        `INSERT INTO messages (chat_id, sender_id, content)
         VALUES ($1, $2, $4), ($1, $3, $5), ($1, $2, $6)`,
        [chat.id, miraId, levId,
          'Welcome to the AXON demo chat.',
          'I opened a second browser session to try live messaging.',
          'Try replying to this message or adding a reaction.'],
      );
    }

    const { rows: [channel] } = await client.query(
      `INSERT INTO channels (name, username, description, created_by)
       VALUES ($1, $2, $3, $4) ON CONFLICT (username) DO NOTHING RETURNING id`,
      ['Demo updates', 'axon_demo_updates', 'Sample posts for the AXON demo.', miraId],
    );
    if (channel) {
      await client.query(
        'INSERT INTO channel_subscribers (channel_id, user_id) VALUES ($1, $2), ($1, $3)',
        [channel.id, miraId, levId],
      );
      await client.query(
        `INSERT INTO channel_posts (channel_id, author_id, content)
         VALUES ($1, $2, $3), ($1, $2, $4)`,
        [channel.id, miraId,
          'This channel contains sample announcements.',
          'Open the demo group to try messaging with another account.'],
      );
    }

    await client.query('COMMIT');
    console.log('Demo logins:', accounts.map(account => account.email).join(', '));
    console.log('Password for both demo accounts:', password);
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    await client.end();
  }
}

seed().catch((error) => {
  console.error('Demo seed failed:', error.message);
  process.exitCode = 1;
});
