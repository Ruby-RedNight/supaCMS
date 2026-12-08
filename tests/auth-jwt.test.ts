import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, sign } from 'node:crypto';
import { verifySupabaseToken } from '../src/auth.js';
test('Supabase adapter verifies signed JWTs with JWKS and rejects tampering, expiry and foreign issuer', async () => {
  const originalFetch = globalThis.fetch,
    priorUrl = process.env.SUPABASE_URL,
    priorKey = process.env.SUPABASE_PUBLISHABLE_KEY;
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const jwk = {
    ...publicKey.export({ format: 'jwk' }),
    kid: 'cms-test-key',
    alg: 'ES256',
    use: 'sig',
  };
  const claims = {
    sub: '11111111-1111-4111-8111-111111111111',
    iss: 'https://auth.example/auth/v1',
    role: 'authenticated',
    aud: 'authenticated',
    exp: Math.floor(Date.now() / 1000) + 300,
  };
  const encode = (x: unknown) => Buffer.from(JSON.stringify(x)).toString('base64url');
  const jwt = (payload: unknown) => {
    const unsigned = encode({ alg: 'ES256', typ: 'JWT', kid: jwk.kid }) + '.' + encode(payload);
    return (
      unsigned +
      '.' +
      sign('sha256', Buffer.from(unsigned), {
        key: privateKey,
        dsaEncoding: 'ieee-p1363',
      }).toString('base64url')
    );
  };
  process.env.SUPABASE_URL = 'https://auth.example';
  process.env.SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_test';
  globalThis.fetch = async url => {
    assert.equal(String(url), 'https://auth.example/auth/v1/.well-known/jwks.json');
    return Response.json({ keys: [jwk] });
  };
  try {
    assert.equal(await verifySupabaseToken(jwt(claims)), claims.sub);
    const token = jwt(claims).split('.');
    token[1] = encode({ ...claims, sub: '22222222-2222-4222-8222-222222222222' });
    assert.equal(await verifySupabaseToken(token.join('.')), null);
    assert.equal(await verifySupabaseToken(jwt({ ...claims, exp: 1 })), null);
    assert.equal(
      await verifySupabaseToken(jwt({ ...claims, iss: 'https://evil.example/auth/v1' })),
      null,
    );
    assert.equal(await verifySupabaseToken(jwt({ ...claims, role: 'service_role' })), null);
  } finally {
    globalThis.fetch = originalFetch;
    if (priorUrl === undefined) delete process.env.SUPABASE_URL;
    else process.env.SUPABASE_URL = priorUrl;
    if (priorKey === undefined) delete process.env.SUPABASE_PUBLISHABLE_KEY;
    else process.env.SUPABASE_PUBLISHABLE_KEY = priorKey;
  }
});

const issuerKeys = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
const issuerJwk = {
  ...issuerKeys.publicKey.export({ format: 'jwk' }),
  kid: 'cms-issuer-test-key',
  alg: 'ES256',
  use: 'sig',
};
const SUBJECT = '33333333-3333-4333-8333-333333333333';

function signedJwt(iss: string) {
  const encode = (x: unknown) => Buffer.from(JSON.stringify(x)).toString('base64url');
  const payload = {
    sub: SUBJECT,
    iss,
    role: 'authenticated',
    aud: 'authenticated',
    exp: Math.floor(Date.now() / 1000) + 300,
  };
  const unsigned = `${encode({ alg: 'ES256', typ: 'JWT', kid: issuerJwk.kid })}.${encode(payload)}`;
  const signature = sign('sha256', Buffer.from(unsigned), {
    key: issuerKeys.privateKey,
    dsaEncoding: 'ieee-p1363',
  });
  return `${unsigned}.${signature.toString('base64url')}`;
}

async function withSupabase(
  env: { SUPABASE_URL: string; SUPACMS_AUTH_ISSUER?: string },
  run: () => Promise<void>,
) {
  const names = ['SUPABASE_URL', 'SUPABASE_PUBLISHABLE_KEY', 'SUPACMS_AUTH_ISSUER'] as const;
  const prior = Object.fromEntries(names.map(name => [name, process.env[name]]));
  const originalFetch = globalThis.fetch;
  const jwksUrl = `${env.SUPABASE_URL}/auth/v1/.well-known/jwks.json`;
  process.env.SUPABASE_URL = env.SUPABASE_URL;
  process.env.SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_issuer_test';
  if (env.SUPACMS_AUTH_ISSUER === undefined) delete process.env.SUPACMS_AUTH_ISSUER;
  else process.env.SUPACMS_AUTH_ISSUER = env.SUPACMS_AUTH_ISSUER;
  globalThis.fetch = async url => {
    assert.equal(String(url), jwksUrl);
    return Response.json({ keys: [issuerJwk] });
  };
  try {
    await run();
  } finally {
    globalThis.fetch = originalFetch;
    for (const name of names) {
      if (prior[name] === undefined) delete process.env[name];
      else process.env[name] = prior[name];
    }
  }
}

test('local Supabase CLI gateway accepts verified local Auth issuers only', async () => {
  await withSupabase({ SUPABASE_URL: 'http://kong:8000' }, async () => {
    for (const iss of [
      'http://127.0.0.1:54321/auth/v1',
      'http://localhost:54321/auth/v1',
      'http://kong:8000/auth/v1',
    ]) {
      assert.equal(await verifySupabaseToken(signedJwt(iss)), SUBJECT, iss);
    }
    for (const iss of [
      'https://evil.example/auth/v1',
      'http://127.0.0.1:54321/auth/v1/',
      'http://127.0.0.1/auth/v1',
      'https://127.0.0.1:54321/auth/v1',
      'http://127.0.0.1.evil.example:54321/auth/v1',
    ]) {
      assert.equal(await verifySupabaseToken(signedJwt(iss)), null, iss);
    }
    const forged = signedJwt('http://127.0.0.1:54321/auth/v1').split('.');
    forged[2] = signedJwt('http://localhost:54321/auth/v1').split('.')[2];
    assert.equal(await verifySupabaseToken(forged.join('.')), null);
  });
});

test('hosted Supabase keeps the issuer strictly equal to SUPABASE_URL/auth/v1', async () => {
  await withSupabase({ SUPABASE_URL: 'https://proj.supabase.co' }, async () => {
    assert.equal(await verifySupabaseToken(signedJwt('https://proj.supabase.co/auth/v1')), SUBJECT);
    assert.equal(await verifySupabaseToken(signedJwt('http://127.0.0.1:54321/auth/v1')), null);
    assert.equal(await verifySupabaseToken(signedJwt('http://kong:8000/auth/v1')), null);
    assert.equal(await verifySupabaseToken(signedJwt('https://other.supabase.co/auth/v1')), null);
  });
});

test('SUPACMS_AUTH_ISSUER requires an exact issuer match, even on the local gateway', async () => {
  await withSupabase(
    { SUPABASE_URL: 'http://kong:8000', SUPACMS_AUTH_ISSUER: 'https://auth.example.com/auth/v1/' },
    async () => {
      assert.equal(
        await verifySupabaseToken(signedJwt('https://auth.example.com/auth/v1')),
        SUBJECT,
      );
      assert.equal(await verifySupabaseToken(signedJwt('http://127.0.0.1:54321/auth/v1')), null);
      assert.equal(await verifySupabaseToken(signedJwt('https://auth.example.com/auth/v2')), null);
    },
  );
  await withSupabase(
    {
      SUPABASE_URL: 'https://proj2.supabase.co',
      SUPACMS_AUTH_ISSUER: 'https://auth.example.com/auth/v1',
    },
    async () => {
      assert.equal(
        await verifySupabaseToken(signedJwt('https://auth.example.com/auth/v1')),
        SUBJECT,
      );
      assert.equal(await verifySupabaseToken(signedJwt('https://proj2.supabase.co/auth/v1')), null);
    },
  );
});
