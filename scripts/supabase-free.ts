import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { cp, mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs, promisify } from 'node:util';
import { connect } from '../src/db.js';
import { confirmedAdmin, initSupabase } from './init-supabase.js';

type Project = { ref: string; organization_slug: string; name: string; status: string };
type State = {
  ref?: string;
  owner: string;
  runtime: string;
  worker: string;
  webhook: string;
  token?: string;
};
const password = () => randomBytes(24).toString('hex');
const validRef = /^[a-z]{20}$/;
export class SetupError extends Error {}

export function connections(ref: string, host: string, state: Pick<State, 'owner' | 'runtime'>) {
  if (!validRef.test(ref) || !/^[a-z0-9-]+\.pooler\.supabase\.com$/.test(host))
    throw new SetupError('Unexpected Supavisor address');
  return {
    owner: `postgresql://postgres.${ref}:${state.owner}@${host}:5432/postgres?sslmode=verify-full`,
    runtime: `postgresql://supacms_runtime.${ref}:${state.runtime}@${host}:6543/postgres?sslmode=verify-full`,
  };
}

async function deployFunction(ref: string, token: string) {
  // Never deploy a different function from the caller's working directory.
  const cwd = await mkdtemp(join(tmpdir(), 'supacms-deploy-'));
  try {
    for (const asset of [
      'config.toml',
      'functions/supacms/index.ts',
      'functions/supacms/app.bundle.js',
      'functions/supacms/deno.json',
    ]) {
      await cp(new URL('../supabase/' + asset, import.meta.url), join(cwd, 'supabase', asset));
    }
    await promisify(execFile)(
      process.execPath,
      [
        fileURLToPath(import.meta.resolve('supabase/dist/supabase.js')),
        'functions',
        'deploy',
        'supacms',
        '--project-ref',
        ref,
        '--no-verify-jwt',
        '--use-api',
      ],
      { cwd, env: { ...process.env, SUPABASE_ACCESS_TOKEN: token }, timeout: 120000 },
    );
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
}

export async function setup(
  argv: string[],
  token: string | undefined,
  transport = fetch,
  root = join(homedir(), '.config', 'supacms'),
  open = connect,
  deploy = deployFunction,
) {
  const {
    values: { org, name, region, apply, schedule, help, 'admin-email': adminEmail },
  } = parseArgs({
    args: argv,
    options: {
      org: { type: 'string' },
      name: { type: 'string', default: 'supacms-staging' },
      region: { type: 'string', default: 'us-east-2' },
      'admin-email': { type: 'string' },
      apply: { type: 'boolean' },
      schedule: { type: 'boolean' },
      help: { type: 'boolean' },
    },
  });
  if (help || !org) {
    console.log(
      'npm run supabase:free -- --org <slug> [--name supacms-staging] [--region us-east-2] [--schedule] [--admin-email <email>] [--apply]\nRead-only unless --apply is supplied. See docs/HOSTED.md.',
    );
    if (!help) throw new SetupError('Provide a Free organization slug with --org');
    return;
  }
  if (
    !/^[a-z0-9-]{1,64}$/.test(org) ||
    !/^[a-z0-9-]{1,48}$/.test(name) ||
    !/^[a-z]+-[a-z]+-\d+$/.test(region)
  )
    throw new SetupError('Invalid organization, project name or region');
  if (!token) throw new SetupError('Set SUPABASE_ACCESS_TOKEN locally. See docs/HOSTED.md.');
  async function api<T>(path: string, body?: unknown): Promise<T> {
    const response = await transport('https://api.supabase.com/v1/' + path, {
      method: body ? 'POST' : 'GET',
      redirect: 'error',
      signal: AbortSignal.timeout(60000),
      headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (!response.ok)
      throw new SetupError(
        `Supabase ${path} returned HTTP ${response.status}. Check permissions, Free quota and dashboard status.`,
      );
    return response.status === 204 || path.endsWith('/secrets')
      ? (undefined as T)
      : await response.json();
  }
  const organization = await api<{ plan?: string; id: string }>('organizations/' + org);
  if (organization.plan !== 'free')
    throw new SetupError('Cannot confirm this organization is on Free. Stopping.');
  const dir = join(root, org, name);
  const file = join(dir, 'state.json');
  let state: State | undefined;
  try {
    state = JSON.parse(await readFile(file, 'utf8'));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
  const projects = (await api<Project[]>('projects')).filter(
    p => p.organization_slug === org && p.name === name,
  );
  if (
    state?.ref
      ? !validRef.test(state.ref) || projects.length !== 1 || projects[0].ref !== state.ref
      : projects.length || state
  )
    throw new SetupError(
      'Project or local state conflict. Check the dashboard before proceeding. Existing projects cannot be adopted.',
    );
  if (adminEmail && !state?.ref)
    throw new SetupError('Create the project and an Auth user before adding --admin-email');
  console.log(
    `Free organization ${org} · ${state ? 'Resume ' + state.ref : 'Create ' + name + ' in ' + region} · private Storage + Edge Function + Realtime${adminEmail ? ' + Auth admin grant' : ''}${schedule ? ' + minute cron' : ''}`,
  );
  if (!apply) {
    console.log(
      'Read-only plan. Add --apply to proceed. Supabase checks available slots at creation.',
    );
    return;
  }
  const save = async () => {
    const temp = file + '.' + password();
    await writeFile(temp, JSON.stringify(state), { mode: 0o600, flag: 'wx' });
    await rename(temp, file);
  };
  if (!state) {
    await mkdir(dir, { recursive: true, mode: 0o700 });
    state = {
      owner: password(),
      runtime: password(),
      worker: password(),
      webhook: randomBytes(32).toString('base64'),
    };
    await writeFile(file, JSON.stringify(state), { mode: 0o600, flag: 'wx' });
    console.log('Creating project. Private recovery file:', file);
    const project = await api<Project>('projects', {
      name,
      organization_slug: org,
      db_pass: state.owner,
      region_selection: { type: 'specific', code: region },
    });
    if (!validRef.test(project.ref) || project.organization_slug !== org || project.name !== name)
      throw new SetupError('Unexpected project response. Check the dashboard.');
    state.ref = project.ref;
    await save();
  }
  const ref = state.ref!;
  if (
    !validRef.test(ref) ||
    ![state.owner, state.runtime, state.worker].every(v => /^[a-f0-9]{48}$/.test(v)) ||
    !/^[a-zA-Z0-9+/]{43}=$/.test(state.webhook)
  )
    throw new SetupError('Invalid local recovery file');
  const path = 'projects/' + ref;
  const url = 'https://' + ref + '.supabase.co';
  const cms = url + '/functions/v1/supacms';
  console.log('Waiting for', ref);
  for (let i = 0; ; i++) {
    const project = await api<Project>(path);
    if (project.ref !== ref || project.organization_slug !== org || project.name !== name)
      throw new SetupError('Unexpected project identity');
    if (project.status === 'ACTIVE_HEALTHY') break;
    if (i >= 60) throw new SetupError('Project still starting. Retry the same command later.');
    await sleep(10000);
  }
  const poolers = await api<{ connection_string: string; database_type: string }[]>(
    path + '/config/database/pooler',
  );
  const pool = poolers.find(p => p.database_type === 'PRIMARY');
  if (!pool) throw new SetupError('Primary pooler unavailable. Retry later.');
  const dbUrls = connections(ref, new URL(pool.connection_string).hostname, state);
  const keys = await api<{ type: string; name: string; api_key: string }[]>(
    path + '/api-keys?reveal=true',
  );
  const key = (kind: string, legacy: string) =>
    keys.find(k => k.type === kind && k.name === 'default')?.api_key ||
    keys.find(k => k.name === legacy)?.api_key;
  const service = key('secret', 'service_role'),
    publicKey = key('publishable', 'anon');
  if (!service || !publicKey) throw new SetupError('Default project keys unavailable');
  console.log('Applying migrations, runtime grants and private bucket');
  const db = await open(dbUrls.owner);
  try {
    await db.exec(
      'CREATE TABLE IF NOT EXISTS public.supacms_migrations (version integer PRIMARY KEY); REVOKE ALL ON public.supacms_migrations FROM PUBLIC, anon, authenticated;',
    );
    const result = await initSupabase({
      db,
      env: {
        DATABASE_URL: dbUrls.owner,
        SUPACMS_RUNTIME_PASSWORD: state.runtime,
        SUPABASE_URL: url,
        SUPABASE_SERVICE_ROLE_KEY: service,
        SUPABASE_STORAGE_BUCKET: 'cms-assets',
      },
      fetch: transport,
      createBucket: true,
      adminSubject: adminEmail
        ? await confirmedAdmin(url, service, adminEmail, transport)
        : undefined,
      issueToken: 'bootstrap-admin',
      log: () => {},
    });
    if (result.token?.token) {
      state.token = result.token.token;
      await save();
    }
    await db.exec(await readFile(new URL('../ops/realtime-delivery.sql', import.meta.url), 'utf8'));
    if (!state.token)
      throw new SetupError('Bootstrap credential unavailable. Check recovery file.');
  } finally {
    await db.close();
  }
  console.log('Setting function secrets and deploying');
  await api(
    path + '/secrets',
    Object.entries({
      DATABASE_URL: dbUrls.runtime,
      DATABASE_POOL_MAX: '2',
      SUPACMS_STORAGE_BUCKET: 'cms-assets',
      SUPACMS_REALTIME_ENABLED: 'false', // Postgres sends the event directly at commit.,
      WORKER_SECRET: state.worker,
      WEBHOOK_ENCRYPTION_KEY: state.webhook,
    }).map(([name, value]) => ({ name, value })),
  );
  await deploy(ref, token);
  for (let i = 0; ; i++) {
    const ready = await transport(cms + '/ready', {
      redirect: 'error',
      signal: AbortSignal.timeout(15000),
    });
    if (ready.ok && (await ready.json()).status === 'ready') break;
    if (i >= 12) throw new SetupError('Function readiness failed with HTTP ' + ready.status);
    await sleep(5000);
  }
  const me = await transport(cms + '/v1/me', {
    headers: { Authorization: 'Bearer ' + state.token },
    redirect: 'error',
    signal: AbortSignal.timeout(15000),
  });
  if (!me.ok || (await me.json()).id !== 'bootstrap-admin')
    throw new SetupError('Bootstrap authentication failed');
  if (schedule) {
    console.log('Configuring Vault and cron');
    const owner = await open(dbUrls.owner);
    try {
      await owner.transaction(async tx => {
        for (const [name, value] of [
          ['supacms_project_url', url],
          ['supacms_worker_secret', state.worker],
        ]) {
          await tx.query(
            'select vault.create_secret($1,$2) where not exists (select 1 from vault.secrets where name=$2)',
            [value, name],
          );
        }
        await tx.exec(await readFile(new URL('../ops/pg-cron-tick.sql', import.meta.url), 'utf8'));
      });
    } finally {
      await owner.close();
    }
  }
  const env = join(dir, 'cms.env');
  const tempEnv = env + '.' + password();
  await writeFile(
    tempEnv,
    `CMS_URL=${cms}\nCMS_TOKEN=${state.token}\nSUPABASE_URL=${url}\nSUPABASE_PUBLISHABLE_KEY=${publicKey}\n`,
    { mode: 0o600, flag: 'wx' },
  );
  await rename(tempEnv, env);
  console.log('Ready:', cms, '\nPrivate environment:', env);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  setup(process.argv.slice(2), process.env.SUPABASE_ACCESS_TOKEN).catch(error => {
    console.error(
      error instanceof SetupError
        ? error.message
        : 'Setup failed during the last step. Check the dashboard and docs/HOSTED.md. Diagnostic details suppressed to protect credentials.',
    );
    process.exitCode = 1;
  });
}
