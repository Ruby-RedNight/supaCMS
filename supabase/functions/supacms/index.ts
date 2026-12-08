// Supabase Edge Function entrypoint. Deploy with:
//   supabase functions deploy supacms --no-verify-jwt
// supaCMS verifies Supabase Auth JWTs and its own scoped bearer tokens itself.
// app.bundle.js is generated from src/edge.ts by `npm run edge:build`.
import {
  connect,
  createApp,
  createRealtimeNotifier,
  parsePoolMax,
  resolveEdgeConfig,
  stripFunctionPrefix,
  supabaseStorage,
  verifySupabaseToken,
} from './app.bundle.js';

declare const EdgeRuntime: { waitUntil(promise: Promise<unknown>): void } | undefined;

// Hosted projects must set DATABASE_URL. Under local `supabase functions serve` only, a
// supacms_runtime URL is derived from the injected SUPABASE_DB_URL (see src/edge-config.ts).
const config = resolveEdgeConfig(Deno.env.toObject());

// Edge isolates are many and short-lived; keep each pool small for the transaction pooler.
const db = await connect(config.databaseUrl, undefined, {
  poolMax: parsePoolMax(Deno.env.get('DATABASE_POOL_MAX'), 3),
});

const app = createApp(db, {
  rateLimitStore: 'memory',
  verifyIdentity: verifySupabaseToken,
  storage: supabaseStorage({ bucket: config.storageBucket }),
  realtime: createRealtimeNotifier({ enabled: config.realtimeEnabled }) ?? false,
  waitUntil:
    typeof EdgeRuntime === 'undefined'
      ? undefined
      : (promise: Promise<unknown>) => EdgeRuntime!.waitUntil(promise),
});

Deno.serve((request: Request) => app.fetch(stripFunctionPrefix(request)));
