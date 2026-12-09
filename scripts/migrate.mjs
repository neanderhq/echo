import { Client } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';

if (!process.env.DATABASE_URL) throw new Error('Set DATABASE_URL before migrating.');
const client = new Client({ connectionString: process.env.DATABASE_URL, connectionTimeoutMillis: 10000 });
await client.connect();
try {
  await client.query('SELECT pg_advisory_lock(72140301)');
  await migrate(drizzle(client), { migrationsFolder: 'drizzle' });
  console.log('Database migrations complete.');
} finally {
  await client.end();
}
