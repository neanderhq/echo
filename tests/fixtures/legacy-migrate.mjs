import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { Client } from 'pg';

const directory = new URL('../db/migrations/', import.meta.url);
const names = (await readdir(directory)).filter(name => /^\d+-[\w-]+\.sql$/.test(name)).sort();
if (!process.env.DATABASE_URL) throw new Error('Set DATABASE_URL before migrating.');
const db = new Client({ connectionString: process.env.DATABASE_URL });
await db.connect();
try {
  await db.query('BEGIN');
  await db.query('SELECT pg_advisory_xact_lock(72140301)');
  await db.query('CREATE TABLE IF NOT EXISTS echo_migrations (name text PRIMARY KEY, sha256 text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now())');
  const recorded = new Map((await db.query('SELECT name, sha256 FROM echo_migrations')).rows.map(row => [row.name, row.sha256]));
  for (const name of recorded.keys()) {
    if (!names.includes(name)) throw new Error(`Missing applied migration: ${name}`);
  }
  for (const name of names) {
    const sql = await readFile(new URL(name, directory), 'utf8');
    const sha = createHash('sha256').update(sql).digest('hex');
    if (recorded.has(name)) {
      if (recorded.get(name) !== sha) throw new Error(`Applied migration changed: ${name}`);
      continue;
    }
    await db.query(sql);
    await db.query('INSERT INTO echo_migrations VALUES ($1,$2)', [name, sha]);
    console.log(`Applied ${name}`);
  }
  await db.query('COMMIT');
} catch (error) {
  await db.query('ROLLBACK');
  throw error;
} finally {
  await db.end();
}
