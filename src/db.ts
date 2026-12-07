import { readFile, readdir } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import pg from 'pg';

export interface Sql {
  query<T extends pg.QueryResultRow = Record<string, any>>(sql: string, params?: unknown[]): Promise<{ rows: T[] }>;
  exec(sql: string): Promise<unknown>;
}
export interface Database extends Sql {
  transaction<T>(fn: (sql: Sql) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}

export async function connect(url?: string, directory?: string): Promise<Database> {
  if (!url) {
    const db = new PGlite(directory);
    await db.waitReady;
    return {
      query: (q, p) => db.query(q, p), exec: q => db.exec(q),
      transaction: fn => db.transaction(tx => fn({ query: (q, p) => tx.query(q, p), exec: q => tx.exec(q) })),
      close: () => db.close(),
    };
  }
  // Connection string controls TLS. Never disable certificate verification here.
  const pool = new pg.Pool({ connectionString: url, max: 5, connectionTimeoutMillis: 5000, query_timeout: 15000 });
  return {
    query: <T extends pg.QueryResultRow>(q: string, p?: unknown[]) => pool.query<T>(q, p), exec: q => pool.query(q),
    transaction: async fn => {
      const client = await pool.connect();
      try {
        await client.query('BEGIN ISOLATION LEVEL SERIALIZABLE');
        await client.query("SET LOCAL statement_timeout='10s'");
        await client.query("SET LOCAL lock_timeout='5s'");
        const value = await fn({ query: <T extends pg.QueryResultRow>(q: string, p?: unknown[]) => client.query<T>(q, p), exec: q => client.query(q) });
        await client.query('COMMIT');
        return value;
      } catch (error) { await client.query('ROLLBACK'); throw error; }
      finally { client.release(); }
    },
    close: () => pool.end(),
  };
}

export async function migrate(db: Database) {
  await db.exec('CREATE TABLE IF NOT EXISTS public.supacms_migrations (version integer PRIMARY KEY)');
  const directory = new URL('../migrations/', import.meta.url);
  for (const file of (await readdir(directory)).filter(f => /^\d+_.+\.sql$/.test(f)).sort()) {
    const version = Number(file.split('_')[0]);
    await db.transaction(async tx => {
      await tx.exec('LOCK TABLE public.supacms_migrations IN EXCLUSIVE MODE');
      const { rows } = await tx.query('SELECT version FROM public.supacms_migrations WHERE version=$1', [version]);
      if (rows.length) return;
      await tx.exec(await readFile(new URL(file, directory), 'utf8'));
      await tx.query('INSERT INTO public.supacms_migrations(version) VALUES ($1)', [version]);
    });
  }
}
