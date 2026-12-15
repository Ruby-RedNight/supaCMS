// A disposable publication. Build and serve Astro against this process's in-memory CMS.
import { spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import { serve } from '@hono/node-server';
import { createApp } from '../src/app.js';
import { issueToken } from '../src/auth.js';
import { connect, migrate } from '../src/db.js';
import { startScheduler } from '../src/scheduling.js';
import { seedFieldnotes } from './seed-astro-demo.js';
import { seedVersions } from './seed-version-demo.js';

// Do not connect disposable content to any ambient Auth, Storage or webhook settings.
for (const key of Object.keys(process.env)) {
  if (/^(SUPABASE_|SUPACMS_|WEBHOOK_|WORKER_SECRET$|FIELDNOTES_(SESSION|FORM_TOKEN)$)/.test(key)) {
    delete process.env[key];
  }
}

const port = Number(process.env.FIELDNOTES_PORT ?? 4321);
if (!Number.isInteger(port) || port < 1024 || port > 65535) throw Error('Invalid FIELDNOTES_PORT');
const origin = 'http://127.0.0.1:' + port;
const cwd = fileURLToPath(new URL('../examples/fieldnotes/', import.meta.url));
const db = await connect();
let api: ReturnType<typeof serve> | undefined;
let worker: ReturnType<typeof startScheduler> | undefined;
let child: ChildProcess | undefined;
let stopping = false;
const stop = () => {
  stopping = true;
  child?.kill('SIGTERM');
};
process.once('SIGTERM', stop);
process.once('SIGINT', stop);
try {
  await migrate(db);
  const app = createApp(db, { realtime: false });
  api = serve({ fetch: app.fetch, hostname: '127.0.0.1', port: 0 });
  await once(api, 'listening');
  const url = 'http://127.0.0.1:' + (api.address() as { port: number }).port;
  const admin = await issueToken(db, 'fieldnotes-admin', ['admin']);
  const credentials = await seedFieldnotes(url, admin, origin, true);
  await seedVersions(url, credentials);
  await db.query('UPDATE cms.policy SET require_approval=true');
  worker = startScheduler(db);
  const env = {
    ...process.env,
    FIELDNOTES_CMS_URL: url,
    FIELDNOTES_ORIGIN: origin,
    HOST: '127.0.0.1',
    PORT: String(port),
  };
  if (!stopping) {
    child = spawn(process.execPath, ['node_modules/astro/bin/astro.mjs', 'build'], {
      cwd,
      env,
      stdio: 'inherit',
    });
    const [code] = await once(child, 'exit');
    if (code !== 0 && !stopping) throw Error('Astro build failed');
  }
  if (!stopping) {
    child = spawn(process.execPath, ['dist/server/entry.mjs'], {
      cwd,
      env: { ...env, FIELDNOTES_SESSION: JSON.stringify({ ...credentials, admin }) },
      stdio: 'inherit',
    });
    console.log(
      'Open the editor’s desk at ' +
        origin +
        '/desk\nThis loopback demo uses temporary content. Stop with Ctrl+C to discard it.',
    );
    const [code] = await once(child, 'exit');
    if (code !== 0 && !stopping)
      throw Error('Astro exited. Try another FIELDNOTES_PORT if this port is occupied.');
  }
} finally {
  await worker?.stop();
  api?.close();
  await db.close();
}
