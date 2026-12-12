/**
 * The Postgres connection, used only when DATABASE_URL is set (Render: the database's Internal URL).
 * Without it, the app works exactly as before: records stay in each browser only.
 */
import { Pool } from 'pg';
export interface Queryable {
  query(text: string, values?: unknown[]): Promise<{ rows: unknown[] }>;
}

/** Render's internal address needs no TLS; any other host gets TLS, as hosted databases require. */
export function needsTls(url: string): boolean {
  try {
    const u = new URL(url);
    if (/^(true|1|require|verify-full|verify-ca)$/i.test(u.searchParams.get('sslmode') ?? '')) return true;
    if (u.searchParams.get('sslmode') === 'disable') return false;
    return u.hostname.includes('.') && u.hostname !== '127.0.0.1';
  } catch {
    return true;
  }
}

export function databaseUrl(env: Record<string, string | undefined>): string | null {
  const url = env.DATABASE_URL?.trim();
  return url && /^postgres(ql)?:\/\//.test(url) ? url : null;
}

/**
 * A small connection pool when DATABASE_URL is set, otherwise null. A wrong or unreachable URL does
 * not stop the server: each query fails on its own and the app falls back to the browser copy.
 */
export function connectDatabase(env: Record<string, string | undefined>): Queryable | null {
  const url = databaseUrl(env);
  if (!url) {
    if (env.DATABASE_URL?.trim()) console.warn('DATABASE_URL is set but is not a postgres:// address, so the database is off. Use the full Internal Database URL.');
    return null;
  }
  const pool = new Pool({ connectionString: url, max: 4, idleTimeoutMillis: 30_000, connectionTimeoutMillis: 10_000, ...(needsTls(url) ? { ssl: { rejectUnauthorized: false } } : {}) });
  // An idle connection dropped by the database must not crash the server.
  pool.on('error', (e) => console.warn('Database connection error:', e.message));
  return pool;
}
