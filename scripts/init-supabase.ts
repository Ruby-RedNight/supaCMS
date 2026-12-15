import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { issueToken, scopes as knownScopes } from '../src/auth.js';
import { audit } from '../src/content.js';
import { connect, migrate, type Database } from '../src/db.js';
import { LOCAL_RUNTIME_PASSWORD, LOCAL_STORAGE_BUCKET } from '../src/edge-config.js';
import { id as validId } from '../src/validation.js';

export const MAX_BUCKET_BYTES = 52_428_800;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ACTOR = 'supabase:init';
const LOCAL_TOKEN_ID = 'local-admin';

export type SupabaseStatus = Record<string, string>;
export type LocalDiscovery = (workdir?: string) => Promise<SupabaseStatus | null>;

export type InitOptions = {
  env?: Record<string, string | undefined>;
  /** Injected database (tests). Otherwise DATABASE_URL is required. */
  db?: Database;
  createBucket?: boolean;
  adminSubject?: string;
  adminEmail?: string;
  adminId?: string;
  issueToken?: string;
  tokenScopes?: string[];
  fetch?: typeof fetch;
  log?: (line: string) => void;
  local?: boolean;
  workdir?: string;
  /** Without `local`, discovery runs only when DATABASE_URL is unset. */
  localDiscovery?: LocalDiscovery;
};

export type InitSummary = {
  migrations: 'applied';
  runtimeRole: { applied: true; passwordUpdated: boolean };
  bucket: { name: string; status: 'verified' | 'created' } | { status: 'skipped' };
  admin?: { id: string; subject: string; status: 'created' | 'exists' };
  token?: { id: string; status: 'created' | 'exists'; token?: string };
  ready: true;
};

export function parseArgs(argv: string[]): Partial<InitOptions> {
  const options: Partial<InitOptions> = {};
  const value = (flag: string, index: number) => {
    const next = argv[index + 1];
    if (next === undefined || next.startsWith('--')) throw new Error(`${flag} requires a value`);
    return next;
  };
  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i];
    if (flag === '--create-bucket') options.createBucket = true;
    else if (flag === '--local') options.local = true;
    else if (flag === '--workdir') options.workdir = value(flag, i++);
    else if (flag === '--admin-subject') options.adminSubject = value(flag, i++);
    else if (flag === '--admin-email') options.adminEmail = value(flag, i++);
    else if (flag === '--admin-id') options.adminId = value(flag, i++);
    else if (flag === '--issue-token') options.issueToken = value(flag, i++);
    else if (flag === '--token-scopes') options.tokenScopes = value(flag, i++).split(',');
    else throw new Error(`Unknown option ${flag}`);
  }
  return options;
}

export function parseSupabaseStatusEnv(stdout: string): SupabaseStatus {
  const status: SupabaseStatus = {};
  for (const line of stdout.split(/\r?\n/)) {
    const match = line.trim().match(/^([A-Z][A-Z0-9_]*)=(.*)$/);
    if (!match) continue;
    let value = match[2].trim();
    if (value.length >= 2 && (value[0] === '"' || value[0] === "'") && value.at(-1) === value[0]) {
      value = value.slice(1, -1);
    }
    status[match[1]] = value;
  }
  return status;
}

const repoRoot = fileURLToPath(new URL('../', import.meta.url));

function supabaseCli() {
  const local = join(repoRoot, 'node_modules', '.bin', 'supabase');
  return existsSync(local) ? local : 'supabase';
}

export async function discoverLocalSupabase(workdir?: string): Promise<SupabaseStatus | null> {
  const candidates: (string | undefined)[] = workdir ? [workdir] : [undefined];
  if (!workdir && existsSync(join('local-stack', 'supabase', 'config.toml'))) {
    candidates.push('local-stack');
  }
  for (const dir of candidates) {
    try {
      const args = ['status', '-o', 'env', ...(dir ? ['--workdir', dir] : [])];
      const { stdout } = await promisify(execFile)(supabaseCli(), args, { timeout: 30_000 });
      const status = parseSupabaseStatusEnv(stdout);
      if (status.DB_URL && status.API_URL) return status;
    } catch {
      /* Not a running stack here; try the next candidate. */
    }
  }
  return null;
}

export function localSupabaseEnv(status: SupabaseStatus): Record<string, string> {
  const serviceKey = status.SERVICE_ROLE_KEY || status.SECRET_KEY;
  if (!status.DB_URL || !status.API_URL || !serviceKey) {
    throw new Error('supabase status did not report DB_URL, API_URL and a service role key');
  }
  return {
    DATABASE_URL: status.DB_URL,
    SUPABASE_URL: status.API_URL,
    SUPABASE_SERVICE_ROLE_KEY: serviceKey,
    SUPABASE_STORAGE_BUCKET: LOCAL_STORAGE_BUCKET,
    SUPACMS_RUNTIME_PASSWORD: LOCAL_RUNTIME_PASSWORD,
  };
}

/** Scrubs every configured secret, including the password embedded in DATABASE_URL. */
export function createRedactor(env: Record<string, string | undefined>) {
  const secrets = new Set<string>();
  for (const name of ['SUPACMS_RUNTIME_PASSWORD', 'SUPABASE_SERVICE_ROLE_KEY', 'DATABASE_URL']) {
    if (env[name]) secrets.add(env[name]!);
  }
  try {
    const url = new URL(env.DATABASE_URL ?? '');
    if (url.password) {
      secrets.add(url.password);
      secrets.add(decodeURIComponent(url.password));
    }
  } catch {
    /* Not a URL; the raw value above is still scrubbed. */
  }
  const ordered = [...secrets].filter(s => s.length >= 4).sort((a, b) => b.length - a.length);
  return (text: string) =>
    ordered.reduce((out, secret) => out.split(secret).join('[redacted]'), text);
}

function supabaseApi(env: Record<string, string | undefined>, transport: typeof fetch) {
  const url = env.SUPABASE_URL?.replace(/\/+$/, '');
  const key = env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return undefined;
  return async (method: string, path: string, body?: unknown) => {
    const response = await transport(`${url}${path}`, {
      method,
      redirect: 'error',
      headers: {
        apikey: key,
        ...(key.startsWith('sb_secret_') ? {} : { Authorization: `Bearer ${key}` }),
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      signal: AbortSignal.timeout(15_000),
    });
    let json: any = null;
    try {
      json = await response.json();
    } catch {
      /* Non-JSON bodies are treated as empty. */
    }
    return { status: response.status, ok: response.ok, json };
  };
}

type Api = NonNullable<ReturnType<typeof supabaseApi>>;

function bucketMissing(result: { status: number; json: any }) {
  // Storage has answered a missing bucket with 404, and with 400 + statusCode "404".
  if (result.status === 404) return true;
  const code = String(result.json?.statusCode ?? '');
  return result.status === 400 && (code === '404' || /not found/i.test(result.json?.error ?? ''));
}

function checkBucket(bucket: any, name: string) {
  if (bucket?.public !== false) {
    throw new Error(`Storage bucket ${name} must be private (public: false)`);
  }
  const limit = bucket.file_size_limit;
  if (!Number.isInteger(limit) || limit <= 0 || limit > MAX_BUCKET_BYTES) {
    throw new Error(
      `Storage bucket ${name} needs a file_size_limit between 1 and ${MAX_BUCKET_BYTES} bytes`,
    );
  }
}

async function ensureBucket(api: Api, name: string, create: boolean) {
  const path = `/storage/v1/bucket/${encodeURIComponent(name)}`;
  const existing = await api('GET', path);
  if (existing.ok) {
    checkBucket(existing.json, name);
    return 'verified' as const;
  }
  if (!bucketMissing(existing)) {
    throw new Error(`Could not read storage bucket ${name} (HTTP ${existing.status})`);
  }
  if (!create) {
    throw new Error(`Storage bucket ${name} does not exist; rerun with --create-bucket`);
  }
  const created = await api('POST', '/storage/v1/bucket', {
    id: name,
    name,
    public: false,
    file_size_limit: MAX_BUCKET_BYTES,
  });
  if (!created.ok) {
    throw new Error(`Could not create storage bucket ${name} (HTTP ${created.status})`);
  }
  const verified = await api('GET', path);
  if (!verified.ok) {
    throw new Error(`Created storage bucket ${name} is not readable (HTTP ${verified.status})`);
  }
  checkBucket(verified.json, name);
  return 'created' as const;
}

export async function confirmedAdmin(
  project: string,
  key: string,
  email: string,
  transport = fetch,
) {
  const api = supabaseApi({ SUPABASE_URL: project, SUPABASE_SERVICE_ROLE_KEY: key }, transport)!;
  return lookupUserByEmail(api, email, true);
}

async function lookupUserByEmail(
  api: Api,
  email: string,
  requireConfirmation = false,
): Promise<string> {
  const wanted = email.trim().toLowerCase();
  const matches: string[] = [];
  for (let page = 1; page <= 100; page++) {
    const result = await api('GET', `/auth/v1/admin/users?page=${page}&per_page=1000`);
    if (!result.ok) throw new Error(`Supabase Auth user lookup failed (HTTP ${result.status})`);
    const users: any[] = Array.isArray(result.json?.users) ? result.json.users : [];
    for (const user of users) {
      if (typeof user?.email === 'string' && user.email.toLowerCase() === wanted) {
        if (requireConfirmation && !user.email_confirmed_at)
          throw new Error('Unconfirmed Supabase Auth user');
        matches.push(user.id);
      }
    }
    if (users.length < 1000) break;
  }
  if (matches.length !== 1 || !UUID_RE.test(matches[0])) {
    throw new Error(
      matches.length
        ? `Multiple Supabase Auth users match ${email}`
        : `No Supabase Auth user matches ${email}`,
    );
  }
  return matches[0];
}

async function grantAdmin(db: Database, credential: string, subject: string) {
  return db.transaction(async tx => {
    const bySubject = (
      await tx.query<{ id: string }>('SELECT id FROM cms.credentials WHERE subject=$1', [subject])
    ).rows[0];
    if (bySubject) return { id: bySubject.id, subject, status: 'exists' as const };
    const byId = (await tx.query('SELECT 1 FROM cms.credentials WHERE id=$1', [credential])).rows;
    if (byId.length) {
      throw new Error(`Credential ${credential} already belongs to another identity or token`);
    }
    await issueToken(tx, credential, ['admin']);
    await tx.query('UPDATE cms.credentials SET subject=$2 WHERE id=$1', [credential, subject]);
    await audit(tx, ACTOR, 'identity.grant', credential, { subject, scopes: ['admin'] });
    return { id: credential, subject, status: 'created' as const };
  });
}

async function ensureToken(db: Database, credential: string, grants: string[]) {
  return db.transaction(async tx => {
    const existing = (await tx.query('SELECT 1 FROM cms.credentials WHERE id=$1', [credential]))
      .rows;
    if (existing.length) return { id: credential, status: 'exists' as const };
    const token = await issueToken(tx, credential, grants);
    await audit(tx, ACTOR, 'token.issue', credential, { scopes: grants });
    return { id: credential, status: 'created' as const, token };
  });
}

async function setRuntimePassword(db: Database, password: string) {
  await db.transaction(async tx => {
    // The value travels as a bind parameter and is quoted by format('%L'); the dynamic
    // ALTER ROLE inside DO is not echoed by statement logging, unlike a literal ALTER ROLE.
    await tx.query("SELECT set_config('supacms.runtime_password', $1, true)", [password]);
    await tx.exec(`DO $$ BEGIN
      EXECUTE format('ALTER ROLE supacms_runtime PASSWORD %L', current_setting('supacms.runtime_password'));
    END $$`);
    await tx.query("SELECT set_config('supacms.runtime_password', '', true)");
  });
}

async function checkReady(db: Database) {
  const version = await db.query('SELECT version FROM cms.delivery_version WHERE id=true');
  if (version.rows.length !== 1) throw new Error('Readiness failed: missing delivery version');
  await db.query('SELECT 1 FROM cms.publication_history LIMIT 1');
  await db.query('SELECT kind, delivery FROM cms.models LIMIT 1');
  await db.query('SELECT updated_at, published_at FROM cms.entries LIMIT 1');
  await db.query(
    'SELECT d.id, d.field, m.version, p.expires_at FROM cms.discussions d JOIN cms.discussion_messages m ON m.thread_id=d.id JOIN cms.entry_presence p ON p.entry_id=d.entry_id LIMIT 0',
  );
  const role = await db.query("SELECT 1 FROM pg_roles WHERE rolname='supacms_runtime'");
  if (!role.rows.length) throw new Error('Readiness failed: supacms_runtime role is missing');
}

export async function initSupabase(options: InitOptions = {}): Promise<InitSummary> {
  let env = options.env ?? process.env;
  let createBucket = !!options.createBucket;
  let tokenId = options.issueToken;
  let localApiUrl: string | undefined;
  if (options.local || (options.localDiscovery && !env.DATABASE_URL)) {
    const status = await (options.localDiscovery ?? discoverLocalSupabase)(options.workdir);
    if (status) {
      // The discovered stack wins over ambient settings so a hosted .env is never mixed in.
      env = { ...env, ...localSupabaseEnv(status) };
      createBucket = true;
      tokenId ??= LOCAL_TOKEN_ID;
      localApiUrl = status.API_URL;
    } else if (options.local) {
      throw new Error(
        'No running local Supabase stack found; run `supabase start` (or pass --workdir <dir>)',
      );
    }
  }
  const redact = createRedactor(env);
  const log = (line: string) => (options.log ?? console.log)(redact(line));
  const transport = options.fetch ?? fetch;
  const api = supabaseApi(env, transport);

  if (options.adminSubject && options.adminEmail) {
    throw new Error('Use either --admin-subject or --admin-email, not both');
  }
  if (options.adminSubject && !UUID_RE.test(options.adminSubject)) {
    throw new Error('--admin-subject must be a Supabase Auth user UUID');
  }
  if (options.adminEmail && !api) {
    throw new Error('--admin-email needs SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY');
  }
  const adminId = options.adminId ?? 'supabase-admin';
  validId(adminId);
  if (tokenId) validId(tokenId);
  const grants = options.tokenScopes ?? ['admin'];
  if (!grants.length || grants.some(s => !(knownScopes as readonly string[]).includes(s))) {
    throw new Error(`--token-scopes must be drawn from ${knownScopes.join(', ')}`);
  }

  let db = options.db;
  const owned = !db;
  if (!db) {
    if (!env.DATABASE_URL) {
      throw new Error(
        'DATABASE_URL (the owner/migration connection) is required, or run `supabase start` and pass --local',
      );
    }
    db = await connect(env.DATABASE_URL, undefined, { poolMax: 2 });
  }
  try {
    if (localApiUrl) log(`✓ Local Supabase stack found at ${localApiUrl}`);
    await migrate(db);
    log('✓ Migrations applied');

    await db.exec(await readFile(new URL('../ops/runtime-role.sql', import.meta.url), 'utf8'));
    const password = env.SUPACMS_RUNTIME_PASSWORD;
    if (password) await setRuntimePassword(db, password);
    log(
      password
        ? '✓ Runtime role supacms_runtime applied; password updated from SUPACMS_RUNTIME_PASSWORD'
        : '✓ Runtime role supacms_runtime applied (password unchanged; set SUPACMS_RUNTIME_PASSWORD to rotate)',
    );

    let bucket: InitSummary['bucket'] = { status: 'skipped' };
    const bucketName = env.SUPABASE_STORAGE_BUCKET;
    if (api && bucketName) {
      bucket = {
        name: bucketName,
        status: await ensureBucket(api, bucketName, createBucket),
      };
      log(`✓ Storage bucket ${bucketName} ${bucket.status}: private, <= 50 MiB uploads`);
    } else {
      log(
        '• Storage check skipped (set SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, SUPABASE_STORAGE_BUCKET)',
      );
    }

    let admin: InitSummary['admin'];
    const subject = options.adminEmail
      ? await lookupUserByEmail(api!, options.adminEmail)
      : options.adminSubject;
    if (subject) {
      admin = await grantAdmin(db, adminId, subject);
      log(
        admin.status === 'created'
          ? `✓ Granted admin to Supabase Auth user ${subject} as ${admin.id}`
          : `• Supabase Auth user ${subject} already mapped to ${admin.id}; unchanged`,
      );
    }

    let token: InitSummary['token'];
    if (tokenId) {
      token = await ensureToken(db, tokenId, grants);
      if (token.status === 'created') {
        log(`✓ Issued ${token.id} (${grants.join(', ')}). Store this token now; it is shown once:`);
        (options.log ?? console.log)(token.token!);
      } else {
        log(`• Credential ${token.id} already exists; its token is never shown again`);
      }
    }

    await checkReady(db);
    log(
      '✓ Readiness: delivery_version, publication_history, models, entries, discussions, runtime role',
    );
    log('supaCMS is ready. Point the API at supacms_runtime (never the owner URL).');
    return {
      migrations: 'applied',
      runtimeRole: { applied: true, passwordUpdated: !!password },
      bucket,
      admin,
      token,
      ready: true,
    };
  } finally {
    if (owned) await db.close();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (existsSync('.env')) process.loadEnvFile('.env');
  const redact = createRedactor(process.env);
  try {
    await initSupabase({
      ...parseArgs(process.argv.slice(2)),
      localDiscovery: discoverLocalSupabase,
    });
  } catch (error) {
    console.error(
      `supabase:init failed: ${redact(error instanceof Error ? error.message : String(error))}`,
    );
    process.exitCode = 1;
  }
}
