import {before,after,test} from 'node:test';
import assert from 'node:assert/strict';
import {connect,migrate,type Database} from '../src/db.js';
import {createApp} from '../src/app.js';
import {issueToken} from '../src/auth.js';
import {SupaCMS} from '../src/sdk.js';
let db:Database,app:ReturnType<typeof createApp>,token:string,n=0;const removed:string[]=[];
async function call(path:string,body?:unknown,method=body===undefined?'GET':'POST'){const r=await app.request(path,{method,headers:{Authorization:`Bearer ${token}`,'Content-Type':'application/json','Idempotency-Key':`library-${++n}`},...(body===undefined?{}:{body:JSON.stringify(body)})});return {status:r.status,body:await r.json() as any};}
async function ok(path:string,body?:unknown,method?:string){const r=await call(path,body,method);assert.equal(r.status,200,JSON.stringify(r.body));return r.body;}
before(async()=>{db=await connect();await migrate(db);token=await issueToken(db,'admin',['admin']);app=createApp(db,{storage:{bucket:'private',upload:async path=>({path,signedUrl:'https://storage.example/upload',token:'upload-token'}),info:async()=>({size:10,mime:'image/png',etag:'same-etag'}),download:async()=> 'https://storage.example/download',remove:async path=>{removed.push(path);}}});});
after(async()=>db.close());
test('asset families preserve immutable version IDs and use concurrency checks',async()=>{
 for(const id of ['picture-v1','picture-v2']){await ok('/v1/assets',{id,mime_type:'image/png',size:10});await ok(`/v1/assets/${id}/finalize`,{});}
 assert.equal((await ok('/v1/asset-families/hero',{asset:'picture-v1',expected_version:0},'PUT')).version,1);assert.equal((await call('/v1/asset-families/hero',{asset:'picture-v2',expected_version:0},'PUT')).status,409);await ok('/v1/asset-families/hero',{asset:'picture-v2',expected_version:1},'PUT');assert.equal((await ok('/v1/asset-families/hero')).items.length,2);
});
test('duplicate candidates report verified metadata without claiming content hashes',async()=>{const result=await ok('/v1/assets/picture-v1/duplicates');assert.equal(result.exact,false);assert.equal(result.items[0].id,'picture-v2');});
test('abandoned uploads cannot be signed or finalized and cleanup waits for upload expiry',async()=>{
 await ok('/v1/assets',{id:'abandoned',mime_type:'image/png',size:10});await ok('/v1/assets/abandoned',{},'DELETE');assert.equal((await call('/v1/assets/abandoned/upload-url',{})).body.error.code,'asset_abandoned');assert.equal((await call('/v1/assets/abandoned/finalize',{})).body.error.code,'asset_abandoned');assert.equal((await ok('/v1/maintenance/assets',{})).removed.length,0);
 await db.query("UPDATE cms.asset_cleanup SET remove_after=now()-interval '1 minute'");assert.deepEqual((await ok('/v1/maintenance/assets',{})).removed,['abandoned']);assert.equal(removed.length,1);assert.equal((await ok('/v1/maintenance/assets',{})).removed.length,0);
 assert.equal((await call('/v1/assets/picture-v1',{},'DELETE')).status,409);
});
test('SDK subscription emits state changes and supports cancellation',async()=>{
 const controller=new AbortController(),seen:string[]=[];let reads=0;
 const sdk=new SupaCMS('https://cms.example','must-not-send',async(_url,init)=>{assert.equal(new Headers(init?.headers).has('Authorization'),false);return Response.json({version:++reads<3?'first':'second'});});
 await sdk.subscribe(version=>{seen.push(version);if(version==='second')controller.abort();},{signal:controller.signal,intervalMs:250});assert.deepEqual(seen,['first','second']);
});
