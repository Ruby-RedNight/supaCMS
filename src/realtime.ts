import { defaultApiKey } from './edge-config.js';
import { hash } from './pure.js';
import type { Sql } from './db.js';

export const REALTIME_TOPIC = 'supacms:delivery';
export const REALTIME_EVENT = 'delivery_version';

export type RealtimeNotifier = {
  /** Resolves once the broadcast attempt settles. Never rejects. */
  broadcast(version: string): Promise<void>;
};

export type RealtimeOptions = {
  enabled?: boolean;
  url?: string;
  serviceRoleKey?: string;
  fetch?: typeof fetch;
  timeoutMs?: number;
  log?: (message: string) => void;
};

/** The same opaque fingerprint `GET /v1/content-version` returns, so both channels agree. */
export async function readDeliveryVersion(db: Sql): Promise<string> {
  const row = (
    await db.query<{ version: string }>(
      'SELECT version::text AS version FROM cms.delivery_version WHERE id=true',
    )
  ).rows[0];
  if (!row) throw new Error('Missing delivery version');
  return hash(row.version);
}

/**
 * Sends only the delivery fingerprint, never entry or draft data. Failures are logged and
 * swallowed: polling `/v1/content-version` remains the authoritative fallback.
 */
export async function broadcastDeliveryVersion(
  options: { url: string; serviceRoleKey: string; fetch?: typeof fetch; timeoutMs?: number },
  version: string,
  log: (message: string) => void = message => console.error(message),
): Promise<void> {
  try {
    const response = await (options.fetch ?? fetch)(
      `${options.url.replace(/\/+$/, '')}/realtime/v1/api/broadcast`,
      {
        method: 'POST',
        headers: {
          apikey: options.serviceRoleKey,
          ...(options.serviceRoleKey.startsWith('sb_secret_')
            ? {}
            : { Authorization: `Bearer ${options.serviceRoleKey}` }),
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          messages: [{ topic: REALTIME_TOPIC, event: REALTIME_EVENT, payload: { version } }],
        }),
        signal: AbortSignal.timeout(options.timeoutMs ?? 3000),
      },
    );
    if (!response.ok) {
      log(`Realtime broadcast failed with HTTP ${response.status}`);
    }
  } catch (error) {
    log(`Realtime broadcast failed: ${error instanceof Error ? error.name : 'unknown error'}`);
  }
}

/** Returns undefined unless explicitly enabled and fully configured. */
export function createRealtimeNotifier(
  options: RealtimeOptions = {},
): RealtimeNotifier | undefined {
  const enabled = options.enabled ?? process.env.SUPABASE_REALTIME_ENABLED === 'true';
  const url = options.url ?? process.env.SUPABASE_URL;
  const serviceRoleKey =
    options.serviceRoleKey ??
    process.env.SUPABASE_SERVICE_ROLE_KEY ??
    defaultApiKey(process.env.SUPABASE_SECRET_KEYS);
  if (!enabled || !url || !serviceRoleKey) {
    return undefined;
  }
  const target = { url, serviceRoleKey, fetch: options.fetch, timeoutMs: options.timeoutMs };
  return { broadcast: version => broadcastDeliveryVersion(target, version, options.log) };
}
