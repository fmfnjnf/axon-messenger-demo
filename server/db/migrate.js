const fs = require('fs');
const path = require('path');
const { Pool } = require('pg');
require('dotenv').config();

const pool = new Pool({ connectionString: process.env.DATABASE_URL });

const BASE_FILES = [
  'schema.sql',
  'channels_migration.sql',
  'password_reset_migration.sql',
  'posts_image_migration.sql',
];

async function ensureTracker() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      filename    TEXT PRIMARY KEY,
      applied_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
}

async function applied(filename) {
  const { rows } = await pool.query(
    'SELECT 1 FROM schema_migrations WHERE filename = $1',
    [filename]
  );
  return rows.length > 0;
}

async function apply(filename, fullPath) {
  const sql = fs.readFileSync(fullPath, 'utf8');
  const noTx = /^\s*--\s*migrate:no-transaction\b/im.test(sql);
  const client = await pool.connect();
  try {
    if (noTx) {
      await client.query(sql);
      await client.query(
        'INSERT INTO schema_migrations (filename) VALUES ($1) ON CONFLICT DO NOTHING',
        [filename]
      );
    } else {
      await client.query('BEGIN');
      await client.query(sql);
      await client.query(
        'INSERT INTO schema_migrations (filename) VALUES ($1)',
        [filename]
      );
      await client.query('COMMIT');
    }
    console.log(`  applied  ${filename}`);
  } catch (err) {
    if (!noTx) {
      await client.query('ROLLBACK').catch(() => {});
    }
    throw new Error(`${filename}: ${err.message}`);
  } finally {
    client.release();
  }
}

(async () => {
  try {
    await ensureTracker();

    const dbDir = __dirname;
    const migDir = path.join(dbDir, 'migrations');

    const ordered = [];
    for (const f of BASE_FILES) {
      const p = path.join(dbDir, f);
      if (fs.existsSync(p)) ordered.push({ name: f, path: p });
    }
    const numbered = fs
      .readdirSync(migDir)
      .filter((f) => f.endsWith('.sql'))
      .sort();
    for (const f of numbered) {
      ordered.push({ name: f, path: path.join(migDir, f) });
    }

    let ran = 0;
    for (const m of ordered) {
      if (await applied(m.name)) {
        console.log(`  skip     ${m.name}`);
        continue;
      }
      await apply(m.name, m.path);
      ran++;
    }

    console.log(`\nDone. ${ran} migration(s) applied, ${ordered.length - ran} already present.`);
    await pool.end();
    process.exit(0);
  } catch (err) {
    console.error('\nMigration failed:', err.message);
    await pool.end().catch(() => {});
    process.exit(1);
  }
})();
