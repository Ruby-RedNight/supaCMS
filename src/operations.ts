import type { NextKit } from './api-next.js';
import type { Database } from './db.js';
import { ApiError } from './errors.js';
import { hash } from './auth.js';
import { integer } from './validation.js';
export async function consumeRate(db:Database,bucket:string,limit:number){
 const row=(await db.query(`INSERT INTO cms.rate_limits(bucket) VALUES($1) ON CONFLICT(bucket) DO UPDATE SET requests=CASE WHEN cms.rate_limits.window_start<now()-interval '1 minute' THEN 1 ELSE cms.rate_limits.requests+1 END,window_start=CASE WHEN cms.rate_limits.window_start<now()-interval '1 minute' THEN now() ELSE cms.rate_limits.window_start END RETURNING requests`,[bucket])).rows[0];return row.requests<=limit;
}
export type RequestMetrics={requests:number;failures:number;total_ms:number};
export function registerOperations({read,write}:NextKit,metrics:RequestMetrics){
 read('/v1/content-version',undefined,'Get a publication fingerprint for live cache invalidation',async tx=>{
  const row=(await tx.query('SELECT version::text AS version FROM cms.delivery_version WHERE id=true')).rows[0];return {version:hash(row.version)};
 });
 read('/v1/observability','admin','Inspect request counters and worker backlog',async tx=>({requests:{...metrics},queues:(await tx.query("SELECT state,count(*)::integer AS count FROM cms.deliveries GROUP BY state ORDER BY state")).rows,publication:(await tx.query('SELECT status,count(*)::integer AS count FROM cms.release_schedules GROUP BY status ORDER BY status')).rows,expiration:(await tx.query('SELECT status,count(*)::integer AS count FROM cms.release_expirations GROUP BY status ORDER BY status')).rows}));
 write('POST','/v1/maintenance/retention','admin','Expire old idempotency responses and idle rate buckets; audit history remains immutable',{idempotency_days:{type:'integer',minimum:7,maximum:365}},async(tx,b)=>{
  const days=integer(b.idempotency_days,'idempotency_days',7,365);const deleted=await tx.query("DELETE FROM cms.idempotency WHERE created_at<now()-($1::integer*interval '1 day') RETURNING key",[days]);await tx.query("DELETE FROM cms.rate_limits WHERE window_start<now()-interval '1 day'");return {idempotency_deleted:deleted.rows.length,retry_window_days:days};
 });
}
