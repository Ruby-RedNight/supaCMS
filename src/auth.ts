import { createClient } from '@supabase/supabase-js';
import { randomBytes } from 'node:crypto';
import type { ContentPolicy } from './policies.js';
import type { Sql } from './db.js';
import { defaultApiKey, LOCAL_SUPABASE_GATEWAY_URL } from './edge-config.js';
import { ApiError } from './errors.js';
import { hash } from './pure.js';

export { hash };

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const scopes = [
  'content:read',
  'content:write',
  'content:publish',
  'content:approve',
  'asset:read',
  'asset:write',
  'schema:write',
  'preview:create',
  'admin',
] as const;

export const secret = () => randomBytes(32).toString('base64url');

export type Principal = {
  id: string;
  scopes: string[];
  models?: string[] | null;
  policy?: ContentPolicy;
};

export type IdentityVerifier = (token: string) => Promise<string | null>;

function extractBearerToken(authorization?: string): string | undefined {
  return authorization?.match(/^Bearer (\S+)$/)?.[1];
}

function isJwtFormat(token: string): boolean {
  return token.split('.').length === 3;
}

export async function resolveJwtSubject(
  authorization?: string,
  verifier: IdentityVerifier = verifySupabaseToken,
): Promise<string | null> {
  const token = extractBearerToken(authorization);
  if (!token || !isJwtFormat(token)) {
    return null;
  }
  return verifier(token);
}

export async function authenticate(
  tx: Sql,
  authorization?: string,
  verifier: IdentityVerifier = verifySupabaseToken,
  preVerifiedSubject?: string | null,
): Promise<Principal> {
  const token = extractBearerToken(authorization);
  if (!token) {
    throw new ApiError(401, 'unauthorized', 'A management bearer token is required');
  }

  const result = await tx.query<Principal>(
    'SELECT id, scopes, models, policy FROM cms.credentials WHERE token_hash = $1 AND NOT revoked AND (expires_at IS NULL OR expires_at > now())',
    [hash(token)],
  );
  if (result.rows[0]) {
    return result.rows[0];
  }

  if (isJwtFormat(token)) {
    const subject = preVerifiedSubject !== undefined ? preVerifiedSubject : await verifier(token);
    if (subject && UUID_RE.test(subject)) {
      const identity = (
        await tx.query<Principal>(
          'SELECT id, scopes, models, policy FROM cms.credentials WHERE subject = $1::uuid AND NOT revoked AND (expires_at IS NULL OR expires_at > now())',
          [subject],
        )
      ).rows[0];
      if (identity) {
        return identity;
      }
    }
  }

  throw new ApiError(401, 'unauthorized', 'Invalid token or identity has no CMS grant');
}

export type DeliveryCaller =
  | { kind: 'anonymous' }
  | { kind: 'authenticated'; subject: string }
  | { kind: 'management'; principal: Principal };

const canReadContent = (principal: Principal) =>
  principal.scopes.includes('content:read') || principal.scopes.includes('admin');

// A supplied but unusable Authorization header fails closed rather than downgrading to anonymous.
export async function resolveDeliveryCaller(
  tx: Sql,
  authorization: string | undefined,
  verifiedSubject: string | null,
): Promise<DeliveryCaller> {
  if (authorization === undefined) {
    return { kind: 'anonymous' };
  }
  const token = extractBearerToken(authorization);
  if (!token) {
    throw new ApiError(401, 'unauthorized', 'Malformed Authorization header');
  }
  const credential = (
    await tx.query<Principal>(
      'SELECT id, scopes, models, policy FROM cms.credentials WHERE token_hash = $1 AND NOT revoked AND (expires_at IS NULL OR expires_at > now())',
      [hash(token)],
    )
  ).rows[0];
  if (credential) {
    if (!canReadContent(credential)) {
      throw new ApiError(403, 'forbidden', 'Requires content:read');
    }
    return { kind: 'management', principal: credential };
  }
  if (isJwtFormat(token) && verifiedSubject && UUID_RE.test(verifiedSubject)) {
    const identity = (
      await tx.query<Principal>(
        'SELECT id, scopes, models, policy FROM cms.credentials WHERE subject = $1::uuid AND NOT revoked AND (expires_at IS NULL OR expires_at > now())',
        [verifiedSubject],
      )
    ).rows[0];
    if (identity && canReadContent(identity)) {
      return { kind: 'management', principal: identity };
    }
    return { kind: 'authenticated', subject: verifiedSubject };
  }
  throw new ApiError(401, 'unauthorized', 'Invalid or expired bearer token');
}

export function permit(principal: Principal, scope: string) {
  if (scope === 'identity') {
    return;
  }
  const accepted = scope.split('|');
  if (!accepted.some(s => principal.scopes.includes(s)) && !principal.scopes.includes('admin')) {
    throw new ApiError(403, 'forbidden', `Requires ${accepted.join(' or ')}`);
  }
}

export async function issueToken(
  tx: Sql,
  name: string,
  grants: string[],
  models: string[] | null = null,
) {
  if (
    !Array.isArray(grants) ||
    !grants.length ||
    grants.some(s => !(scopes as readonly string[]).includes(s))
  ) {
    throw new ApiError(422, 'invalid_scopes', 'Choose known non-empty scopes');
  }
  if (
    models !== null &&
    (!Array.isArray(models) ||
      !models.length ||
      models.some(m => typeof m !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,79}$/.test(m)) ||
      grants.includes('admin'))
  ) {
    throw new ApiError(422, 'invalid_model_scope', 'Use a non-empty model allowlist without admin');
  }
  const token = secret();
  await tx.query(
    'INSERT INTO cms.credentials (id, token_hash, scopes, models) VALUES ($1, $2, $3, $4)',
    [name, hash(token), grants, models],
  );
  return token;
}

const LOCAL_AUTH_ISSUER_RE = /^http:\/\/(127\.0\.0\.1|localhost|kong):\d+\/auth\/v1$/;

// Call only after the JWT signature is verified against the project's own Auth keys.
export function isAcceptedIssuer(
  issuer: unknown,
  supabaseUrl: string,
  explicitIssuer?: string,
): boolean {
  if (typeof issuer !== 'string') return false;
  const expected = explicitIssuer?.replace(/\/$/, '');
  if (expected) return issuer === expected;
  // `supabase functions serve` reaches Auth through kong, but local tokens name the host port.
  if (supabaseUrl === LOCAL_SUPABASE_GATEWAY_URL) return LOCAL_AUTH_ISSUER_RE.test(issuer);
  return issuer === `${supabaseUrl}/auth/v1`;
}

let authClient: ReturnType<typeof createClient> | undefined;
let authClientKey: string | undefined;

export const verifySupabaseToken: IdentityVerifier = async token => {
  const url = process.env.SUPABASE_URL?.replace(/\/$/, '');
  const key =
    process.env.SUPABASE_PUBLISHABLE_KEY ??
    defaultApiKey(process.env.SUPABASE_PUBLISHABLE_KEYS) ??
    process.env.SUPABASE_ANON_KEY;
  if (!url || !key) {
    return null;
  }
  try {
    const cacheKey = `${url}\0${key}`;
    if (!authClient || authClientKey !== cacheKey) {
      authClient = createClient(url, key, {
        auth: { persistSession: false, autoRefreshToken: false },
        global: {
          fetch: (input, init) => fetch(input, { ...init, signal: AbortSignal.timeout(10000) }),
        },
      });
      authClientKey = cacheKey;
    }

    const { data, error } = await authClient.auth.getClaims(token);
    if (error || !data) {
      return null;
    }

    const c = data.claims;
    if (
      !isAcceptedIssuer(c.iss, url, process.env.SUPACMS_AUTH_ISSUER) ||
      c.role !== 'authenticated' ||
      !c.sub ||
      !c.exp ||
      c.exp <= Date.now() / 1000 ||
      !(c.aud === 'authenticated' || (Array.isArray(c.aud) && c.aud.includes('authenticated'))) ||
      !UUID_RE.test(c.sub)
    ) {
      return null;
    }
    return c.sub;
  } catch {
    return null;
  }
};
