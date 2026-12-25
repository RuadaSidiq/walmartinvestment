// Runs while a hosted build is made: updates the database and, the first time only, adds the sample data.
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { migrate } from './migrate.ts';
import { baseline } from './baseline.ts';
import { one, pool } from './db.ts';
if (!process.env.DATABASE_URL && !process.env.NETLIFY_DB_URL) throw new Error('No database: set DATABASE_URL or use Netlify Database');
await migrate(); await baseline();
if (!await one(pool, 'SELECT 1 FROM admin_users LIMIT 1')) {
  // Output stays hidden, because build logs may be public.
  const r = spawnSync(process.execPath, [fileURLToPath(new URL('./seed.ts', import.meta.url))], { env: { ...process.env, DEMO_CREDENTIALS_FILE: '/tmp/demo-credentials' }, stdio: ['ignore', 'ignore', 'inherit'] });
  if (r.status !== 0) throw new Error('Adding the sample data failed');
  console.log('Sample data added');
}
await pool.end();
