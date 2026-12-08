import { readFile, readdir } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import pg from 'pg';

export interface Sql {
  query<T extends pg.QueryResultRow = Record<string, any>>(
    sql: string,
    params?: unknown[],
  ): Promise<{ rows: T[] }>;
  exec(sql: string): Promise<unknown>;
}

export interface Database extends Sql {
  transaction<T>(fn: (sql: Sql) => Promise<T>): Promise<T>;
  readTransaction?<T>(fn: (sql: Sql) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}

export function parsePoolMax(raw = process.env.DATABASE_POOL_MAX, fallback = 10): number {
  if (raw === undefined || raw.trim() === '') {
    return fallback;
  }
  const value = Number(raw);
  if (!Number.isInteger(value) || value < 1 || value > 100) {
    throw new Error('Invalid DATABASE_POOL_MAX: expected an integer between 1 and 100');
  }
  return value;
}

export async function connect(
  url?: string,
  directory?: string,
  options: { poolMax?: number } = {},
): Promise<Database> {
  if (!url) {
    const db = new PGlite(directory);
    await db.waitReady;
    const transaction = <T>(fn: (sql: Sql) => Promise<T>): Promise<T> =>
      db.transaction(tx =>
        fn({
          query: (q, p) => tx.query(q, p),
          exec: q => tx.exec(q),
        }),
      );
    return {
      query: (q, p) => db.query(q, p),
      exec: q => db.exec(q),
      transaction,
      readTransaction: transaction,
      close: () => db.close(),
    };
  }

  // Connection string controls TLS. Never disable certificate verification here.
  const pool = new pg.Pool({
    connectionString: url,
    max: options.poolMax ?? parsePoolMax(),
    connectionTimeoutMillis: 5000,
    query_timeout: 15000,
  });
  pool.on('error', error => {
    console.error('PostgreSQL pool client error', error.message);
  });

  const runTransaction = async <T>(
    beginSql: string,
    setupStatements: string[],
    fn: (sql: Sql) => Promise<T>,
  ): Promise<T> => {
    const client = await pool.connect();
    let destroyClient = false;
    try {
      await client.query(beginSql);
      for (const statement of setupStatements) {
        await client.query(statement);
      }
      const value = await fn({
        query: <R extends pg.QueryResultRow>(q: string, p?: unknown[]) => client.query<R>(q, p),
        exec: q => client.query(q),
      });
      await client.query('COMMIT');
      return value;
    } catch (error) {
      try {
        await client.query('ROLLBACK');
      } catch {
        destroyClient = true;
      }
      throw error;
    } finally {
      client.release(destroyClient);
    }
  };

  return {
    query: <T extends pg.QueryResultRow>(q: string, p?: unknown[]) => pool.query<T>(q, p),
    exec: q => pool.query(q),
    transaction: fn =>
      runTransaction(
        'BEGIN ISOLATION LEVEL SERIALIZABLE',
        ["SET LOCAL statement_timeout='10s'", "SET LOCAL lock_timeout='5s'"],
        fn,
      ),
    readTransaction: fn =>
      runTransaction(
        'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY',
        ["SET LOCAL statement_timeout='10s'"],
        fn,
      ),
    close: () => pool.end(),
  };
}

export async function migrate(db: Database) {
  await db.exec(
    'CREATE TABLE IF NOT EXISTS public.supacms_migrations (version integer PRIMARY KEY)',
  );
  const directory = new URL('../migrations/', import.meta.url);
  const files = (await readdir(directory)).filter(f => /^\d+_.+\.sql$/.test(f)).sort();
  for (const file of files) {
    const version = Number(file.split('_')[0]);
    await db.transaction(async tx => {
      await tx.exec('LOCK TABLE public.supacms_migrations IN EXCLUSIVE MODE');
      const { rows } = await tx.query(
        'SELECT version FROM public.supacms_migrations WHERE version=$1',
        [version],
      );
      if (rows.length) return;
      await tx.exec(await readFile(new URL(file, directory), 'utf8'));
      await tx.query('INSERT INTO public.supacms_migrations(version) VALUES ($1)', [version]);
    });
  }
}
