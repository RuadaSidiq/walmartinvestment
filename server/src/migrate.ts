import { readdirSync, readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { pool, tx, one, lock } from './db.ts';
const dir = new URL('../migrations/', import.meta.url);
export async function migrate() {
  await pool.query('CREATE TABLE IF NOT EXISTS schema_migrations (name text PRIMARY KEY, applied_at timestamptz DEFAULT now())');
  for (const f of readdirSync(dir).filter(f => f.endsWith('.sql')).sort()) {
    await tx(async c => {
      await lock(c, 'migrate', 'all');
      if (await one(c, 'SELECT 1 FROM schema_migrations WHERE name=$1', [f])) return;
      await c.query(readFileSync(new URL(f, dir), 'utf8'));
      await c.query('INSERT INTO schema_migrations(name) VALUES ($1)', [f]);
      console.log('applied', f);
    });
  }
}
if (import.meta.url === pathToFileURL(process.argv[1]).href) { await migrate(); await pool.end(); }
