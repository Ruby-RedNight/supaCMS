import { createClient } from '@supabase/supabase-js';
import type { ContentPolicy } from './policies.js';
import { createHash, randomBytes } from 'node:crypto';
import type { Sql } from './db.js';
import { ApiError } from './errors.js';

export const scopes = ['content:read', 'content:write', 'content:publish', 'content:approve', 'asset:read', 'asset:write', 'schema:write', 'preview:create', 'admin'] as const;
export const hash = (value: string) => createHash('sha256').update(value).digest('hex');
export const secret = () => randomBytes(32).toString('base64url');
export type Principal = { id: string; scopes: string[]; models?: string[] | null; policy?:ContentPolicy };
export async function authenticate(tx: Sql, authorization?: string, verifier:IdentityVerifier = verifySupabaseToken): Promise<Principal> {
  const token = authorization?.match(/^Bearer (\S+)$/)?.[1];
  if (!token) throw new ApiError(401, 'unauthorized', 'A management bearer token is required');
  const result = await tx.query<Principal>('SELECT id, scopes, models, policy FROM cms.credentials WHERE token_hash = $1 AND NOT revoked AND (expires_at IS NULL OR expires_at>now())', [hash(token)]);
  if(result.rows[0])return result.rows[0];
  if(token.split('.').length===3){const subject=await verifier(token);if(subject){const identity=(await tx.query<Principal>('SELECT id,scopes,models,policy FROM cms.credentials WHERE subject=$1::uuid AND NOT revoked AND (expires_at IS NULL OR expires_at>now())',[subject])).rows[0];if(identity)return identity;}}
  throw new ApiError(401,'unauthorized','Invalid token or identity has no CMS grant');
}
export function permit(principal: Principal, scope: string) {
  if (scope === 'identity') return;
  if (!principal.scopes.includes(scope) && !principal.scopes.includes('admin')) throw new ApiError(403, 'forbidden', `Requires ${scope}`);
}
export async function issueToken(tx: Sql, name: string, grants: string[], models: string[] | null = null) {
  if (!Array.isArray(grants) || !grants.length || grants.some(s => !(scopes as readonly string[]).includes(s))) throw new ApiError(422, 'invalid_scopes', 'Choose known non-empty scopes');
  if (models !== null && (!Array.isArray(models) || !models.length || models.some(m => typeof m !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,79}$/.test(m)) || grants.includes('admin'))) throw new ApiError(422, 'invalid_model_scope', 'Use a non-empty model allowlist without admin');
  const token = secret();
  await tx.query('INSERT INTO cms.credentials (id, token_hash, scopes, models) VALUES ($1, $2, $3, $4)', [name, hash(token), grants, models]);
  return token;
}

export type IdentityVerifier=(token:string)=>Promise<string|null>;
let authClient:ReturnType<typeof createClient>|undefined;
export const verifySupabaseToken:IdentityVerifier=async token=>{
 const url=process.env.SUPABASE_URL?.replace(/\/$/,''),key=process.env.SUPABASE_PUBLISHABLE_KEY??process.env.SUPABASE_ANON_KEY;
 if(!url||!key)return null;
 try{
  authClient??=createClient(url,key,{auth:{persistSession:false,autoRefreshToken:false},global:{fetch:(url,init)=>fetch(url,{...init,signal:AbortSignal.timeout(10000)})}});
  const {data,error}=await authClient.auth.getClaims(token);if(error||!data)return null;
  const c=data.claims;
  if(c.iss!==url+'/auth/v1'||c.role!=='authenticated'||!c.sub||!c.exp||c.exp<=Date.now()/1000||!(c.aud==='authenticated'||Array.isArray(c.aud)&&c.aud.includes('authenticated'))||!/^[0-9a-f-]{36}$/i.test(c.sub))return null;
  return c.sub;
 }catch{return null;}
};
