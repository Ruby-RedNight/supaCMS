import {test} from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync,sign} from 'node:crypto';
import {verifySupabaseToken} from '../src/auth.js';
test('Supabase adapter verifies signed JWTs with JWKS and rejects tampering, expiry and foreign issuer',async()=>{
 const originalFetch=globalThis.fetch,priorUrl=process.env.SUPABASE_URL,priorKey=process.env.SUPABASE_PUBLISHABLE_KEY;
 const {privateKey,publicKey}=generateKeyPairSync('ec',{namedCurve:'prime256v1'});const jwk={...publicKey.export({format:'jwk'}),kid:'cms-test-key',alg:'ES256',use:'sig'};
 const claims={sub:'11111111-1111-4111-8111-111111111111',iss:'https://auth.example/auth/v1',role:'authenticated',aud:'authenticated',exp:Math.floor(Date.now()/1000)+300};
 const encode=(x:unknown)=>Buffer.from(JSON.stringify(x)).toString('base64url');
 const jwt=(payload:unknown)=>{const unsigned=encode({alg:'ES256',typ:'JWT',kid:jwk.kid})+'.'+encode(payload);return unsigned+'.'+sign('sha256',Buffer.from(unsigned),{key:privateKey,dsaEncoding:'ieee-p1363'}).toString('base64url');};
 process.env.SUPABASE_URL='https://auth.example';process.env.SUPABASE_PUBLISHABLE_KEY='sb_publishable_test';
 globalThis.fetch=async url=>{assert.equal(String(url),'https://auth.example/auth/v1/.well-known/jwks.json');return Response.json({keys:[jwk]});};
 try{assert.equal(await verifySupabaseToken(jwt(claims)),claims.sub);const token=jwt(claims).split('.');token[1]=encode({...claims,sub:'22222222-2222-4222-8222-222222222222'});assert.equal(await verifySupabaseToken(token.join('.')),null);assert.equal(await verifySupabaseToken(jwt({...claims,exp:1})),null);assert.equal(await verifySupabaseToken(jwt({...claims,iss:'https://evil.example/auth/v1'})),null);assert.equal(await verifySupabaseToken(jwt({...claims,role:'service_role'})),null);}
 finally{globalThis.fetch=originalFetch;if(priorUrl===undefined)delete process.env.SUPABASE_URL;else process.env.SUPABASE_URL=priorUrl;if(priorKey===undefined)delete process.env.SUPABASE_PUBLISHABLE_KEY;else process.env.SUPABASE_PUBLISHABLE_KEY=priorKey;}
});
