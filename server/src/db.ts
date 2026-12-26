import pg from 'pg';
import { config } from './config.ts';
pg.types.setTypeParser(20, v => {            // bigint: all amounts stay well below 2^53
  const n = Number(v);
  if (!Number.isSafeInteger(n)) throw new Error('bigint out of safe range');
  return n;
});
pg.types.setTypeParser(1700, v => Number(v)); // numeric (sum of bigint)
pg.types.setTypeParser(1082, v => v);         // date stays YYYY-MM-DD
export const pool = new pg.Pool({ connectionString: config.databaseUrl, max: Number(process.env.DB_POOL ?? 15), idleTimeoutMillis: 5000 });
// Free databases close idle connections. The pool replaces them; without this the process would exit.
pool.on('error', e => console.error('Database connection closed:', e.message));
export type Db = pg.Pool | pg.PoolClient;
export type Tx = pg.PoolClient;
export async function tx<T>(fn: (c: Tx) => Promise<T>): Promise<T> {
  const c = await pool.connect();
  try {
    await c.query('BEGIN');
    const r = await fn(c);
    await c.query('COMMIT');
    return r;
  } catch (e) {
    await c.query('ROLLBACK').catch(() => {});
    throw e;
  } finally { c.release(); }
}
export const many = async (c: Db, sql: string, p: unknown[] = []): Promise<any[]> => (await c.query(sql, p)).rows;
export const one = async (c: Db, sql: string, p: unknown[] = []): Promise<any> => (await c.query(sql, p)).rows[0];
/** Serialises work per key for the length of the transaction. */
export const lock = (c: Tx, ns: string, key: string) => c.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [ns + ':' + key]);
