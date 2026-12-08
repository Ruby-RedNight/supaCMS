// `npm run dev:supabase`: runs the Node API, scheduler and webhooks against the running local
// `supabase start` stack with no keys or .env. Local development only.
import { LOCAL_RUNTIME_PASSWORD, runtimeDatabaseUrl } from '../src/edge-config.js';
import {
  createRedactor,
  discoverLocalSupabase,
  initSupabase,
  localSupabaseEnv,
  parseArgs,
} from './init-supabase.js';

const LOCAL_ORIGINS = [3000, 4321, 5173].flatMap(port => [
  `http://localhost:${port}`,
  `http://127.0.0.1:${port}`,
]);

const { workdir } = parseArgs(process.argv.slice(2));
const status = await discoverLocalSupabase(workdir);
if (!status) {
  console.error(
    'dev:supabase: no running local Supabase stack found. Run `supabase start` first, or pass --workdir <dir>.',
  );
  process.exit(1);
}

const local = localSupabaseEnv(status);
try {
  await initSupabase({ local: true, localDiscovery: async () => status });
} catch (error) {
  const redact = createRedactor(local);
  console.error(`dev:supabase: ${redact(error instanceof Error ? error.message : String(error))}`);
  process.exit(1);
}

Object.assign(process.env, {
  DATABASE_URL: runtimeDatabaseUrl(local.DATABASE_URL, LOCAL_RUNTIME_PASSWORD),
  SUPABASE_URL: local.SUPABASE_URL,
  SUPABASE_PUBLISHABLE_KEY: status.PUBLISHABLE_KEY || status.ANON_KEY,
  SUPABASE_SERVICE_ROLE_KEY: local.SUPABASE_SERVICE_ROLE_KEY,
  SUPABASE_STORAGE_BUCKET: local.SUPABASE_STORAGE_BUCKET,
  SUPABASE_REALTIME_ENABLED: 'true',
  CORS_ALLOWED_ORIGINS: process.env.CORS_ALLOWED_ORIGINS || LOCAL_ORIGINS.join(','),
});

console.log(`Local Supabase: ${local.SUPABASE_URL} (API connects as supacms_runtime)`);
// Imported only after the environment is set; a static import would boot embedded PGlite.
await import('../src/server.js');
