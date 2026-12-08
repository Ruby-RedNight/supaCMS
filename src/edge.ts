// Entry point bundled into supabase/functions/supacms/app.bundle.js by `npm run edge:build`.
export { createApp } from './app.js';
export { supabaseStorage } from './assets.js';
export { verifySupabaseToken } from './auth.js';
export { connect, parsePoolMax } from './db.js';
export {
  LOCAL_RUNTIME_PASSWORD,
  LOCAL_SUPABASE_GATEWAY_URL,
  resolveEdgeConfig,
  runtimeDatabaseUrl,
} from './edge-config.js';
export { createRealtimeNotifier } from './realtime.js';

const FUNCTION_PREFIXES = ['/functions/v1/supacms', '/supacms'];

/** Maps a Supabase Edge Function path (`/supacms/v1/...` or `/functions/v1/supacms/v1/...`)
 * onto the API's own routes. Only whole path segments are stripped; the query is preserved. */
export function stripFunctionPrefix(request: Request): Request {
  const url = new URL(request.url);
  for (const prefix of FUNCTION_PREFIXES) {
    if (url.pathname === prefix || url.pathname.startsWith(`${prefix}/`)) {
      url.pathname = url.pathname.slice(prefix.length) || '/';
      return new Request(url, request);
    }
  }
  return request;
}
