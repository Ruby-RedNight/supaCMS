import { spawn } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { fileURLToPath } from 'node:url';
import { parseArgs, parseEnv } from 'node:util';
import { createClient } from '@supabase/supabase-js';
import { serve } from '@hono/node-server';
import { createApp } from '../src/app.js';
import { connect, type Sql } from '../src/db.js';
import { runtimeDatabaseUrl } from '../src/edge-config.js';
import { startScheduler } from '../src/scheduling.js';
import {
  confirmedAdmin,
  discoverLocalSupabase,
  initSupabase,
  localSupabaseEnv,
} from './init-supabase.js';
import { setup, SetupError } from './supabase-free.js';

const root = fileURLToPath(new URL('../', import.meta.url));
const userDir = join(homedir(), '.config', 'supacms');
const profileDir = join(
  userDir,
  'workspaces',
  createHash('sha256').update(process.cwd()).digest('hex'),
);
const profilePath = join(profileDir, 'project.json');
type Profile =
  | { target: 'demo' }
  | { target: 'free'; org: string; name: string }
  | {
      target: 'local' | 'existing';
      project: string;
      runtimePassword: string;
      workdir?: string;
      settingsPath?: string;
    };
const help = `supaCMS · The editorial layer for Supabase

  supacms init                           Choose an installation
  supacms init --demo                    Try a disposable Studio workspace
  supacms init --local                   Use a running Supabase CLI stack
  supacms init --existing                Install in an existing Supabase project
  supacms init --free --org SLUG         Create a dedicated Free sandbox
  supacms studio                         Open this directory's configured Studio
  supacms studio --demo                  Try Studio without changing the profile
  supacms studio --env PATH              Connect to an existing CMS API

Supabase plans are read-only until --apply. For local or existing projects,
supply --admin-email EMAIL for a confirmed Supabase user. Local also accepts
--workdir PATH. Free supports --name NAME, --region REGION and --schedule.
Use --env PATH for settings (default .env.supacms). See docs/CLI.md.`;

async function stage(profile: Profile) {
  await mkdir(profileDir, { recursive: true, mode: 0o700 });
  const temp = profilePath + '.' + randomBytes(12).toString('hex');
  await writeFile(temp, JSON.stringify(profile), { flag: 'wx', mode: 0o600 });
  return temp;
}
async function save(profile: Profile, temp?: string) {
  await rename(temp ?? (await stage(profile)), profilePath);
  console.log('Workspace configured. Run npx supacms studio here.');
}
async function settings(path?: string) {
  const file = path ?? '.env.supacms';
  if (!path && !existsSync(file)) return process.env;
  const values = parseEnv(await readFile(file, 'utf8'));
  return path ? values : { ...values, ...process.env };
}

export function projectDatabase(project: string, raw: string) {
  const ref = /^https:\/\/([a-z]{20})\.supabase\.co$/.exec(project)?.[1];
  if (!ref) throw new SetupError('Use the project URL https://<ref>.supabase.co.');
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new SetupError('Set DATABASE_URL to a Supabase owner connection.');
  }
  const direct = url.hostname === 'db.' + ref + '.supabase.co' && url.username === 'postgres';
  const pooled =
    /^[a-z0-9-]+\.pooler\.supabase\.com$/.test(url.hostname) && url.username === 'postgres.' + ref;
  if (
    !['postgresql:', 'postgres:'].includes(url.protocol) ||
    (!direct && !pooled) ||
    !url.password ||
    url.pathname !== '/postgres' ||
    (url.port && url.port !== '5432') ||
    url.hash ||
    [...url.searchParams.keys()].some(k => k !== 'sslmode')
  ) {
    throw new SetupError(
      'Use the matching project owner URL on port 5432 (direct or session pooler).',
    );
  }
  url.search = '?sslmode=verify-full';
  return url;
}

export async function checkNamespace(db: Sql, known: boolean) {
  const {
    rows: [row],
  } = await db.query(`SELECT
    to_regnamespace('cms') IS NOT NULL AS schema_exists,
    to_regclass('public.supacms_migrations') IS NOT NULL AS tracked,
    to_regclass('cms.credentials') IS NOT NULL AS credentials,
    EXISTS(SELECT 1 FROM pg_roles WHERE rolname='supacms_runtime') AS role_exists,
    EXISTS(SELECT 1 FROM pg_roles WHERE rolname='supacms_runtime' AND
      (rolsuper OR rolbypassrls OR rolcreatedb OR rolcreaterole OR rolreplication OR rolinherit)) AS unsafe`);
  if (
    row.unsafe ||
    (known
      ? !(row.schema_exists && row.tracked && row.credentials && row.role_exists)
      : row.schema_exists || row.tracked || row.role_exists)
  )
    throw new SetupError(
      'Conflicting CMS objects or role. No changes applied. Use the manual deployment guide for existing installations.',
    );
}

async function resolveLocal(workdir?: string) {
  const status = await discoverLocalSupabase(workdir);
  if (!status)
    throw new SetupError(
      'Start your local stack with supabase start, then retry. Use --workdir for a different project directory.',
    );
  const env = localSupabaseEnv(status);
  const db = new URL(env.DATABASE_URL);
  if (
    !/^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(env.SUPABASE_URL) ||
    !['localhost', '127.0.0.1'].includes(db.hostname) ||
    db.search
  )
    throw new SetupError('Local mode requires loopback Supabase and Postgres endpoints.');
  return { ...env, SUPABASE_PUBLISHABLE_KEY: status.PUBLISHABLE_KEY || status.ANON_KEY };
}

async function install(
  target: 'existing' | 'local',
  env: NodeJS.ProcessEnv,
  apply: boolean,
  email?: string,
  workdir?: string,
  settingsPath?: string,
) {
  const local = target === 'local';
  const cfg: NodeJS.ProcessEnv = local ? await resolveLocal(workdir) : env;
  const project = cfg.SUPABASE_URL;
  const key = cfg.SUPABASE_SERVICE_ROLE_KEY;
  if (!project || !key || !cfg.SUPABASE_PUBLISHABLE_KEY)
    throw new SetupError(
      'Set SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, SUPABASE_SERVICE_ROLE_KEY and DATABASE_URL. See docs/CLI.md.',
    );
  const owner = local
    ? new URL(cfg.DATABASE_URL!)
    : projectDatabase(project, cfg.DATABASE_URL ?? '');
  const previous: Profile | undefined = existsSync(profilePath)
    ? JSON.parse(await readFile(profilePath, 'utf8'))
    : undefined;
  const known = previous?.target === target && previous.project === project;
  if (previous?.target === 'existing' && !known && apply)
    throw new SetupError(
      'This directory already manages another project. Initialize the new project in a separate directory to preserve runtime credentials.',
    );
  const password = local
    ? cfg.SUPACMS_RUNTIME_PASSWORD!
    : known
      ? previous.runtimePassword
      : randomBytes(32).toString('hex');
  console.log(`Project  ${project}
Install  CMS schema, restricted runtime role and private cms-assets bucket
Studio   Supabase Auth with a loopback API${email ? ' and administrator grant for ' + email : ''}`);
  const db = await connect(owner.href);
  try {
    await checkNamespace(db, known);
    if (!apply) {
      console.log('Plan only. Add --admin-email EMAIL and --apply to install.');
      return;
    }
    if (!email) throw new SetupError('Supply --admin-email for a confirmed Supabase user.');
    const subject = await confirmedAdmin(project, key, email).catch(() => {
      throw new SetupError(
        'Check your server key and select a confirmed editor in Supabase Authentication → Users.',
      );
    });
    if (known) {
      const admin = await db.query(
        "SELECT 1 FROM cms.credentials WHERE id='supabase-admin' AND subject=$1 AND NOT revoked AND 'admin'=ANY(scopes) AND (expires_at IS NULL OR expires_at>now())",
        [subject],
      );
      if (!admin.rows.length)
        throw new SetupError(
          'The existing administrator differs or is inactive. Manage additional users through the CMS identities API.',
        );
    }
    const storage = createClient(project, key, {
      auth: { persistSession: false, autoRefreshToken: false },
    }).storage;
    const { data: buckets, error } = await storage.listBuckets();
    if (error)
      throw new SetupError('Cannot check Storage. Check the server key and Storage access.');
    if (!known && buckets.some(bucket => bucket.name === 'cms-assets'))
      throw new SetupError(
        'The cms-assets bucket already exists. Use the manual deployment guide to avoid taking over existing files.',
      );
    const profile: Profile = {
      target,
      project,
      workdir,
      runtimePassword: password,
      settingsPath: settingsPath && resolve(settingsPath),
    };
    // Write recovery credentials before any mutation. All database changes use
    // one transaction, including the initializer's nested migration steps.
    const pending = await stage(profile);
    try {
      await db.transaction(async tx => {
        await checkNamespace(tx, known);
        await tx.exec(
          'CREATE TABLE IF NOT EXISTS public.supacms_migrations (version integer PRIMARY KEY); REVOKE ALL ON public.supacms_migrations FROM PUBLIC, anon, authenticated;',
        );
        await initSupabase({
          db: { ...tx, transaction: fn => fn(tx), close: async () => {} },
          env: {
            SUPABASE_URL: project,
            SUPABASE_SERVICE_ROLE_KEY: key,
            SUPABASE_STORAGE_BUCKET: 'cms-assets',
            SUPACMS_RUNTIME_PASSWORD: password,
          },
          createBucket: true,
          adminSubject: subject,
          log: () => {},
        });
      });
      await save(profile, pending);
    } catch (error) {
      console.error('Installation interrupted. Recovery profile:', pending);
      throw error;
    }
  } finally {
    await db.close();
  }
}

async function launch(env?: NodeJS.ProcessEnv) {
  const compiled = existsSync(join(root, 'scripts/studio.mjs'));
  if (!existsSync(join(root, 'packages/studio/dist/index.html'))) {
    if (compiled) throw new SetupError('Missing Studio assets. Reinstall the CLI.');
    console.log('Building Studio for the first time…');
    for (const args of [
      ['ci', '--prefer-offline', '--prefix', 'packages/client'],
      ['ci', '--prefer-offline', '--prefix', 'packages/studio'],
      ['run', 'studio:build'],
    ]) {
      await new Promise<void>((ok, fail) => {
        const child = spawn('npm', args, {
          cwd: root,
          stdio: 'inherit',
          env: {
            ...process.env,
            VITE_CMS_URL: '',
            VITE_SUPABASE_URL: '',
            VITE_SUPABASE_PUBLISHABLE_KEY: '',
          },
        });
        child.once('error', fail);
        child.once('exit', code =>
          code === 0
            ? ok()
            : fail(
                new SetupError(
                  'Could not build Studio. Run npm run preview:setup && npm run studio:build.',
                ),
              ),
        );
      });
    }
  }
  const childEnv: NodeJS.ProcessEnv = {
    PATH: process.env.PATH,
    HOME: process.env.HOME,
    STUDIO_PORT: process.env.STUDIO_PORT,
  };
  if (env) {
    if (!env.SUPABASE_URL || !env.CMS_URL || !env.SUPABASE_PUBLISHABLE_KEY)
      throw new SetupError('Studio requires CMS_URL, SUPABASE_URL and SUPABASE_PUBLISHABLE_KEY.');
    Object.assign(childEnv, {
      STUDIO_AUTH: 'supabase',
      CMS_URL: env.CMS_URL,
      SUPABASE_URL: env.SUPABASE_URL,
      SUPABASE_PUBLISHABLE_KEY: env.SUPABASE_PUBLISHABLE_KEY,
    });
  }
  const child = spawn(
    process.execPath,
    compiled ? ['scripts/studio.mjs'] : ['--import', 'tsx', 'scripts/studio.ts'],
    { cwd: root, env: childEnv, stdio: 'inherit' },
  );
  const stop = () => child.kill('SIGTERM');
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
  try {
    await new Promise<void>((resolve, reject) => {
      child.once('error', reject);
      child.once('exit', (code, signal) =>
        code === 0 || signal
          ? resolve()
          : reject(new SetupError('Studio failed to start. Check configuration and STUDIO_PORT.')),
      );
    });
  } finally {
    process.off('SIGINT', stop);
    process.off('SIGTERM', stop);
  }
}

async function studio(profile: Profile) {
  if (profile.target === 'demo') return launch();
  if (profile.target === 'free')
    return launch(await settings(join(userDir, profile.org, profile.name, 'cms.env')));
  const local = profile.target === 'local';
  const cfg: NodeJS.ProcessEnv = local
    ? await resolveLocal(profile.workdir)
    : await settings(profile.settingsPath);
  if (
    profile.project !== cfg.SUPABASE_URL ||
    !cfg.SUPABASE_SERVICE_ROLE_KEY ||
    !cfg.SUPABASE_PUBLISHABLE_KEY
  )
    throw new SetupError('The Supabase settings must match the initialized workspace.');
  const dbUrl = local
    ? new URL(runtimeDatabaseUrl(cfg.DATABASE_URL!, profile.runtimePassword))
    : projectDatabase(profile.project, cfg.DATABASE_URL ?? '');
  dbUrl.username = dbUrl.username.replace(/^postgres(?=\.|$)/, 'supacms_runtime');
  dbUrl.password = profile.runtimePassword;
  Object.assign(process.env, {
    SUPABASE_URL: profile.project,
    SUPABASE_SERVICE_ROLE_KEY: cfg.SUPABASE_SERVICE_ROLE_KEY,
    SUPABASE_PUBLISHABLE_KEY: cfg.SUPABASE_PUBLISHABLE_KEY,
    SUPABASE_STORAGE_BUCKET: 'cms-assets',
  });
  const db = await connect(dbUrl.href);
  try {
    const app = createApp(db, { realtime: false });
    const ready = await app.request('/ready');
    if (!ready.ok) throw new SetupError('CMS database is not ready. Check the runtime connection.');
    const server = serve({ fetch: app.fetch, hostname: '127.0.0.1', port: 0 });
    try {
      const address = server.address();
      if (!address)
        await new Promise<void>((resolve, reject) => {
          server.once('listening', resolve);
          server.once('error', reject);
        });
      const port = (server.address() as { port: number }).port;
      const scheduler = startScheduler(db);
      try {
        await launch({ ...cfg, CMS_URL: 'http://127.0.0.1:' + port });
      } finally {
        await scheduler.stop();
      }
    } finally {
      server.close();
    }
  } finally {
    await db.close();
  }
}

export async function run(args: string[]) {
  const {
    positionals: [command, extra],
    values: v,
  } = parseArgs({
    args,
    allowPositionals: true,
    options: {
      help: { type: 'boolean', short: 'h' },
      local: { type: 'boolean' },
      existing: { type: 'boolean' },
      free: { type: 'boolean' },
      demo: { type: 'boolean' },
      apply: { type: 'boolean' },
      schedule: { type: 'boolean' },
      org: { type: 'string' },
      name: { type: 'string' },
      region: { type: 'string' },
      'admin-email': { type: 'string' },
      workdir: { type: 'string' },
      env: { type: 'string' },
    },
  });
  if (v.help || !command) {
    console.log(help);
    return;
  }
  if (extra || !['init', 'studio'].includes(command)) throw new SetupError(help);
  if (command === 'studio') {
    if (Object.keys(v).some(k => !['demo', 'env'].includes(k)) || (v.demo && v.env))
      throw new SetupError(help);
    if (v.demo) return launch();
    if (v.env) return launch(await settings(v.env));
    if (!existsSync(profilePath))
      throw new SetupError('Run npx supacms init first or choose studio --demo.');
    return studio(JSON.parse(await readFile(profilePath, 'utf8')));
  }
  const modes = (['demo', 'local', 'existing', 'free'] as const).filter(mode => v[mode]);
  if (modes.length > 1) throw new SetupError('Choose one installation target.');
  const guided = !modes.length;
  let target = modes[0];
  if (!target) {
    if (!process.stdin.isTTY) {
      console.log(help);
      return;
    }
    const prompt = createInterface({ input: process.stdin, output: process.stdout });
    try {
      console.log(
        'supaCMS · The editorial layer for Supabase\n\n1  Disposable Studio demo\n2  Local Supabase\n3  Existing Supabase project\n4  New Free sandbox',
      );
      target = (['demo', 'local', 'existing', 'free'] as const)[
        Number(await prompt.question('Choose 1–4  ')) - 1
      ];
      if (!target) throw new SetupError('Choose a number from 1 to 4.');
      if (target === 'free' && !v.org)
        v.org = (await prompt.question('Free organization slug  ')).trim();
      if ((target === 'local' || target === 'existing') && !v['admin-email'])
        v['admin-email'] = (await prompt.question('Confirmed editor email  ')).trim();
    } finally {
      prompt.close();
    }
  }
  if (
    (target !== 'free' && (v.org || v.name || v.region || v.schedule)) ||
    (target !== 'local' && v.workdir)
  )
    throw new SetupError(help);
  if (target === 'demo') {
    if (
      existsSync(profilePath) &&
      (JSON.parse(await readFile(profilePath, 'utf8')) as Profile).target !== 'demo'
    )
      throw new SetupError(
        'This directory already has a project. Use studio --demo for a temporary preview.',
      );
    return save({ target });
  }
  if (target === 'free' && !v.org) throw new SetupError('Supply --org SLUG.');
  if (
    target === 'free' &&
    v.apply &&
    existsSync(profilePath) &&
    (JSON.parse(await readFile(profilePath, 'utf8')) as Profile).target === 'existing'
  )
    throw new SetupError('Use a separate directory for a new sandbox.');
  if (guided && !v.apply) {
    const selection = ['init', '--' + target, ...args.slice(1)];
    if (v.org && !args.includes('--org')) selection.push('--org', v.org);
    if (v['admin-email'] && !args.includes('--admin-email'))
      selection.push('--admin-email', v['admin-email']);
    await run(selection);
    const confirm = createInterface({ input: process.stdin, output: process.stdout });
    try {
      if ((await confirm.question('Apply this installation? [y/N] ')).trim().toLowerCase() !== 'y')
        return;
    } finally {
      confirm.close();
    }
    return run([...selection, '--apply']);
  }
  const env = await settings(v.env);
  if (target === 'free') {
    const flags: string[] = [];
    for (const key of ['org', 'name', 'region', 'admin-email'] as const)
      if (v[key]) flags.push('--' + key, v[key]!);
    if (v.apply) flags.push('--apply');
    if (v.schedule) flags.push('--schedule');
    await setup(flags, env.SUPABASE_ACCESS_TOKEN);
    if (v.apply) await save({ target, org: v.org!, name: v.name ?? 'supacms-staging' });
    return;
  }
  return install(target, env, !!v.apply, v['admin-email'], v.workdir, v.env);
}

export async function main() {
  try {
    await run(process.argv.slice(2));
  } catch (error) {
    console.error(
      error instanceof SetupError
        ? error.message
        : 'supaCMS could not complete the command. Check the options, Auth account and connectivity. See docs/CLI.md.',
    );
    process.exitCode = 1;
  }
}
