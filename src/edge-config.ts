// Import-free so it can be shared by the Deno bundle, the Node scripts and the tests.

// The Supabase CLI's internal Edge Runtime gateway; hosted projects are always HTTPS.
export const LOCAL_SUPABASE_GATEWAY_URL = 'http://kong:8000';

/** LOCAL DEVELOPMENT ONLY: the supacms_runtime password `supabase:init --local` sets on a
 * `supabase start` stack. Never used for hosted projects, which must supply DATABASE_URL. */
export const LOCAL_RUNTIME_PASSWORD = 'supacms_local_dev';

export const LOCAL_STORAGE_BUCKET = 'cms-assets';

export type EdgeEnv = Record<string, string | undefined>;

export type EdgeConfig = {
  databaseUrl: string;
  storageBucket: string | undefined;
  realtimeEnabled: boolean;
  localSupabase: boolean;
};

export function runtimeDatabaseUrl(ownerUrl: string, password = LOCAL_RUNTIME_PASSWORD): string {
  const url = new URL(ownerUrl);
  url.username = 'supacms_runtime';
  url.password = encodeURIComponent(password);
  return url.toString();
}

export function resolveEdgeConfig(env: EdgeEnv): EdgeConfig {
  // Function secrets may not start with SUPABASE_, so SUPACMS_ aliases are read first.
  const setting = (name: string) => env[`SUPACMS_${name}`] || env[`SUPABASE_${name}`] || undefined;
  const localSupabase = env.SUPABASE_URL === LOCAL_SUPABASE_GATEWAY_URL;

  let databaseUrl = env.DATABASE_URL || undefined;
  if (!databaseUrl && localSupabase && env.SUPABASE_DB_URL) {
    // SUPABASE_DB_URL is the owner connection; the API only ever connects as supacms_runtime.
    databaseUrl = runtimeDatabaseUrl(env.SUPABASE_DB_URL);
  }
  if (!databaseUrl) {
    // Without a URL, connect() would boot an embedded database that is lost on every cold start.
    throw new Error('DATABASE_URL is required (Supavisor transaction pooler, port 6543)');
  }

  return {
    databaseUrl,
    storageBucket: setting('STORAGE_BUCKET') ?? (localSupabase ? LOCAL_STORAGE_BUCKET : undefined),
    realtimeEnabled: localSupabase
      ? setting('REALTIME_ENABLED') !== 'false'
      : setting('REALTIME_ENABLED') === 'true',
    localSupabase,
  };
}

// Hosted Edge Functions receive named keys as JSON even when legacy JWT keys are disabled.
export function defaultApiKey(keys?: string): string | undefined {
  if (!keys) return;
  try {
    const key = JSON.parse(keys)?.default;
    if (typeof key === 'string' && key) return key;
  } catch {
    // Keep malformed secrets out of exception messages.
  }
}
