import { before,after,test } from 'node:test';
import assert from 'node:assert/strict';
import { Ajv2020 } from 'ajv/dist/2020.js';
import { createApp } from '../src/app.js';
import { connect,migrate,type Database } from '../src/db.js';
import { issueToken } from '../src/auth.js';
import { type StorageDriver,type Transform } from '../src/assets.js';
import { deliverOne,verifySignature } from '../src/webhooks.js';
import { processExpiration } from '../src/expiration.js';
import { processDueRelease } from '../src/scheduling.js';
let db:Database,app:ReturnType<typeof createApp>,admin:string,writer:string,reviewer:string,limited:string,spec:any;
let sequence=0,info={size:10,mime:'image/png',etag:'etag-v1'};
const downloads:{path:string;ttl:number;transform?:Transform}[]=[];
const storage:StorageDriver={bucket:'private-cms',async upload(path){return {path,token:'upload-token',signedUrl:'https://storage.example/upload'};},async info(){return info;},async download(path,ttl,transform){downloads.push({path,ttl,transform});return 'https://storage.example/signed';}};
const schema={type:'object',additionalProperties:false,properties:{title:{type:'string'}},required:['title']};
const key=Buffer.alloc(32,7).toString('base64');
const validators=new Map<string,any>();
async function req(method:string,path:string,body?:unknown,token:string|null=admin,idempotency?:string){
 const response=await app.request(path,{method,headers:{...(token?{Authorization:`Bearer ${token}`} : {}),...(body===undefined?{}:{'Content-Type':'application/json','Idempotency-Key':idempotency??`platform-${++sequence}`})},...(body===undefined?{}:{body:JSON.stringify(body)})});
 const value=await response.json() as any;
 const route=Object.keys(spec.paths).find(p=>new RegExp(`^${p.replace(/\{[^}]+\}/g,'[^/]+')}$`).test(path.split('?')[0])&&spec.paths[p][method.toLowerCase()]);
 assert.ok(route,`Contract missing ${method} ${path}`);
 const id=`${method}:${route}:${response.ok}`;
 if(!validators.has(id))validators.set(id,new Ajv2020({strict:false}).compile({...spec.paths[route][method.toLowerCase()].responses[response.ok?'200':'default'].content['application/json'].schema,components:spec.components}));
 assert.ok(validators.get(id)(value),`${id}: ${JSON.stringify(validators.get(id).errors)} ${JSON.stringify(value)}`);
 return {status:response.status,body:value};
}
async function ok(method:string,path:string,body?:unknown,token=admin){const r=await req(method,path,body,token);assert.equal(r.status,200,JSON.stringify(r.body));return r.body;}
async function entry(id:string,model='page',data:unknown={title:id},token=admin){return ok('POST','/v1/entries',{id,model,data},token);}
async function release(id:string,ids=[id],token=admin){return ok('POST','/v1/releases',{id,entries:ids.map(entry=>({entry,revision:1,expected_published_revision:null}))},token);}
async function published(id:string){await entry(id);await release(id);await ok('POST',`/v1/releases/${id}/publish`,{});}
const future=()=>new Date(Date.now()+3600000).toISOString();
async function expire(id:string,token=admin){return ok('POST',`/v1/releases/${id}/expiration`,{scheduled_for:future(),expected_version:0},token);}
async function due(id:string){await db.query("UPDATE cms.release_expirations SET scheduled_for=now()-interval '1 second',next_attempt_at=now()-interval '1 second' WHERE release_id=$1",[id]);}
async function asset(id:string){info={size:10,mime:'image/png',etag:'etag-v1'};await ok('POST','/v1/assets',{id,size:10,mime_type:'image/png',metadata:{alt:'Test image'}});return ok('POST',`/v1/assets/${id}/finalize`,{});}
before(async()=>{
 process.env.WEBHOOK_ENCRYPTION_KEY=key;process.env.WEBHOOK_ALLOWED_HOSTS='hooks.example.com';
 db=await connect();await migrate(db);admin=await issueToken(db,'admin',['admin']);writer=await issueToken(db,'writer',['content:write','content:read']);reviewer=await issueToken(db,'reviewer',['content:approve','content:read']);limited=await issueToken(db,'limited',['content:read','content:write','content:publish','preview:create'],['page']);
 app=createApp(db,{storage});spec=await(await app.request('/openapi.json')).json();
 await ok('POST','/v1/models',{id:'page',schema});await ok('POST','/v1/models',{id:'author',schema});
 await ok('POST','/v1/preview-targets',{id:'site',url:'http://localhost:4311/preview'});
});
after(async()=>{await db.close();delete process.env.WEBHOOK_ENCRYPTION_KEY;delete process.env.WEBHOOK_ALLOWED_HOSTS;});
test('components expand into immutable pinned model schemas',async()=>{
 await ok('POST','/v1/components',{id:'hero',version:1,schema});
 const page={type:'object',properties:{hero:{'x-cms-component':{id:'hero',version:1}}},required:['hero']};
 await ok('POST','/v1/models',{id:'component-page',schema:page});
 await ok('POST','/v1/components',{id:'hero',version:2,schema:{type:'object',properties:{title:{type:'number'}},required:['title']}});
 await entry('pinned-component','component-page',{hero:{title:'Still text'}});
 assert.equal((await req('POST','/v1/entries',{id:'bad-component',model:'component-page',data:{hero:{title:12}}})).status,422);
 const versions=await ok('GET','/v1/components');assert.equal(versions.items.length,2);
 await assert.rejects(db.query("UPDATE cms.components SET schema='{}' WHERE id='hero'"),/immutable/);
});
test('components reject missing versions, skipped versions and malformed placeholders',async()=>{
 assert.equal((await req('POST','/v1/components',{id:'hero',version:4,schema})).status,409);
 for(const placeholder of [{'x-cms-component':{id:'missing',version:1}},{'x-cms-component':{id:'hero',version:99}},{'x-cms-component':{id:'hero',version:1},type:'object'}])assert.equal((await req('POST','/v1/models',{id:`bad-placeholder-${++sequence}`,schema:{type:'object',properties:{hero:placeholder}}})).status,422);
});
test('nested local definitions expand without losing content validation',async()=>{
 await ok('POST','/v1/models',{id:'local-defs',schema:{type:'object',$defs:{text:{type:'string',minLength:2}},properties:{title:{$ref:'#/$defs/text'}}}});
 assert.equal((await req('POST','/v1/entries',{id:'bad-local-def',model:'local-defs',data:{title:'x'}})).status,422);
 await entry('good-local-def','local-defs',{title:'okay'});
});
test('references reject missing and wrong-model targets before a revision is saved',async()=>{
 await ok('POST','/v1/models',{id:'article',schema:{type:'object',properties:{author:{type:'string','x-cms-reference':'author'}},required:['author']}});
 await entry('wrong-reference');await entry('real-author','author');
 for(const author of ['missing','wrong-reference'])assert.equal((await req('POST','/v1/entries',{id:'invalid-ref',model:'article',data:{author}})).status,422);
 assert.equal((await req('GET','/v1/entries/invalid-ref')).status,404);
 await entry('valid-ref','article',{author:'real-author'});
 assert.deepEqual((await ok('GET','/v1/entries/valid-ref/references')).outgoing,[{path:'/author',entry:'real-author'}]);
});
test('references cannot go live with unpublished targets but can publish together',async()=>{
 assert.equal((await req('POST','/v1/entries/valid-ref/publish',{revision:1,expected_published_revision:null})).status,422);
 await release('reference-launch',['valid-ref','real-author']);await ok('POST','/v1/releases/reference-launch/publish',{});
 assert.deepEqual((await ok('GET','/v1/entries/real-author/references')).incoming,[{entry:'valid-ref',path:'/author'}]);
});
test('forward references in an atomic changeset validate and commit successfully',async()=>{
 await ok('POST','/v1/changesets',{id:'forward-ref',operations:[{action:'entry.create',entry:'forward-article',model:'article',data:{author:'forward-author'}},{action:'entry.create',entry:'forward-author',model:'author',data:{title:'Created together'}}]});
 assert.equal((await ok('GET','/v1/changesets/forward-ref/review')).valid,true);
 await ok('POST','/v1/changesets/forward-ref/commit',{});
 assert.equal((await ok('GET','/v1/entries/forward-article/references')).outgoing[0].entry,'forward-author');
});
test('failed reference validation leaves every changeset operation unapplied',async()=>{
 await ok('POST','/v1/changesets',{id:'bad-ref-batch',operations:[{action:'entry.create',entry:'ref-rollback',model:'page',data:{title:'Cannot persist'}},{action:'entry.create',entry:'missing-author-article',model:'article',data:{author:'no-such-author'}}]});
 assert.equal((await ok('GET','/v1/changesets/bad-ref-batch/review')).valid,false);
 assert.equal((await req('POST','/v1/changesets/bad-ref-batch/commit',{})).status,422);
 assert.equal((await req('GET','/v1/entries/ref-rollback')).status,404);
});
test('conditional and dependent reference annotations cannot bypass link validation',async()=>{
 await ok('POST','/v1/models',{id:'conditional',schema:{type:'object',properties:{enabled:{type:'boolean'},author:{type:'string'}},if:{properties:{enabled:{const:true}},required:['enabled']},then:{properties:{author:{type:'string','x-cms-reference':'author'}}}}});
 assert.equal((await req('POST','/v1/entries',{id:'conditional-bad',model:'conditional',data:{enabled:true,author:'absent'}})).status,422);
 await entry('conditional-disabled','conditional',{enabled:false,author:'plain text'});
});
test('model grants filter lists and forbid direct cross-model access',async()=>{
 await entry('private-author','author');
 assert.deepEqual((await ok('GET','/v1/models',undefined,limited)).items.map((m:any)=>m.id),['page']);
 assert.ok((await ok('GET','/v1/entries',undefined,limited)).items.every((e:any)=>e.model==='page'));
 for(const [method,path,body] of [['GET','/v1/entries/private-author',undefined],['PUT','/v1/entries/private-author',{expected_revision:1,data:{title:'Forbidden'}}],['POST','/v1/entries',{id:'scope-bypass',model:'author',data:{title:'Forbidden'}}]] as const)assert.equal((await req(method,path,body,limited)).status,403);
 assert.equal((await req('GET','/v1/components',undefined,limited)).status,403);
});
test('model grants reject mixed releases and mixed changesets atomically',async()=>{
 await entry('allowed-page');
 assert.equal((await req('POST','/v1/releases',{id:'mixed',entries:['allowed-page','private-author'].map(entry=>({entry,revision:1,expected_published_revision:null}))},limited)).status,403);
 assert.equal((await req('POST','/v1/changesets',{id:'mixed',operations:[{action:'entry.replace',entry:'allowed-page',expected_revision:1,data:{title:'No'}},{action:'entry.replace',entry:'private-author',expected_revision:1,data:{title:'No'}}]},limited)).status,403);
 assert.equal((await req('GET','/v1/releases/mixed')).status,404);
});
test('scoped preview sessions do not grant reads outside their model allowlist',async()=>{
 await ok('POST','/v1/entries/private-author/publish',{revision:1,expected_published_revision:null});
 const preview=await ok('POST','/v1/preview-sessions',{target:'site',entry:'allowed-page'},limited);
 const code=new URL(preview.launch_url).searchParams.get('code');const exchanged=await ok('POST','/v1/preview-exchanges',{code});
 assert.equal((await req('GET','/v1/preview/content/private-author',undefined,exchanged.token)).status,404);
 assert.equal((await req('GET','/v1/preview/content/allowed-page',undefined,exchanged.token)).status,200);
});
test('credential API issues model grants, refuses invalid grants, and revokes immediately',async()=>{
 const credential=await ok('POST','/v1/credentials',{id:'new-agent',scopes:['content:read'],models:['page']});
 assert.equal((await ok('GET','/v1/me',undefined,credential.token)).id,'new-agent');
 assert.equal((await req('GET','/v1/entries/private-author',undefined,credential.token)).status,403);
 for(const grants of [[],['unknown'],'admin',null])assert.equal((await req('POST','/v1/credentials',{id:`bad-grants-${++sequence}`,scopes:grants})).status,422);
 assert.equal((await req('POST','/v1/credentials',{id:'scoped-admin',scopes:['admin'],models:['page']})).status,422);
 await ok('DELETE','/v1/credentials/new-agent',{});
 assert.equal((await req('GET','/v1/me',undefined,credential.token)).status,401);
 assert.equal((await req('POST','/v1/credentials',{id:'writer-created',scopes:['admin']},writer)).status,403);
});
test('independent approvals gate single and batch publication with exact revision review',async()=>{
 const policy=await ok('GET','/v1/policy');await ok('PUT','/v1/policy',{require_approval:true,expected_version:policy.version});
 try{
  await entry('reviewed','page',{title:'Reviewed'},writer);await release('reviewed',['reviewed'],writer);
  assert.equal((await req('POST','/v1/entries/reviewed/publish',{revision:1,expected_published_revision:null})).status,409);
  assert.equal((await req('POST','/v1/releases/reviewed/publish',{})).status,409);
  const authorReviewer=await issueToken(db,'author-reviewer',['content:write','content:approve']);await entry('self-authored','page',{title:'Self'},authorReviewer);await release('self-authored',['self-authored']);
  assert.equal((await req('POST','/v1/releases/self-authored/approve',{},authorReviewer)).status,403);
  await ok('POST','/v1/releases/reviewed/approve',{},reviewer);
  await ok('PUT','/v1/entries/reviewed',{expected_revision:1,data:{title:'Unreviewed'}},writer);
  await ok('POST','/v1/releases/reviewed/publish',{});
  assert.equal((await ok('GET','/v1/content/reviewed')).data.title,'Reviewed');
 }finally{const p=await ok('GET','/v1/policy');await ok('PUT','/v1/policy',{require_approval:false,expected_version:p.version});}
});
test('revoked approvals and revoked reviewer credentials block publication',async()=>{
 const p=await ok('GET','/v1/policy');await ok('PUT','/v1/policy',{require_approval:true,expected_version:p.version});
 try{
  await entry('revoke-review');await release('revoke-review');await ok('POST','/v1/releases/revoke-review/approve',{},reviewer);
  await ok('DELETE','/v1/releases/revoke-review/approval',{},reviewer);
  assert.equal((await req('POST','/v1/releases/revoke-review/publish',{})).status,409);
  const temp=await issueToken(db,'temp-reviewer',['content:approve']);await ok('POST','/v1/releases/revoke-review/approve',{},temp);await ok('DELETE','/v1/credentials/temp-reviewer',{});
  assert.equal((await req('POST','/v1/releases/revoke-review/publish',{})).status,409);
 }finally{const p=await ok('GET','/v1/policy');await ok('PUT','/v1/policy',{require_approval:false,expected_version:p.version});}
});
test('scheduled publication rechecks approval at execution',async()=>{
 await entry('scheduled-review');await release('scheduled-review');await ok('POST','/v1/releases/scheduled-review/approve',{},reviewer);await ok('POST','/v1/releases/scheduled-review/schedule',{scheduled_for:future(),expected_version:0});
 const p=await ok('GET','/v1/policy');await ok('PUT','/v1/policy',{require_approval:true,expected_version:p.version});
 try{
  await ok('DELETE','/v1/releases/scheduled-review/approval',{},reviewer);
  await db.query("UPDATE cms.release_schedules SET scheduled_for=now()-interval '1 second',next_attempt_at=now()-interval '1 second' WHERE release_id='scheduled-review'");
  const result=await processDueRelease(db);assert.equal(result?.status,'failed');assert.equal(result?.last_error.code,'approval_required');
 }finally{const p=await ok('GET','/v1/policy');await ok('PUT','/v1/policy',{require_approval:false,expected_version:p.version});}
});
test('policy edits use optimistic concurrency',async()=>{
 const p=await ok('GET','/v1/policy');assert.equal((await req('PUT','/v1/policy',{require_approval:false,expected_version:p.version-1})).status,409);
});
test('asset upload reservation and finalization enforce file size and MIME declarations',async()=>{
 const reserved=await ok('POST','/v1/assets',{id:'image-upload',size:10,mime_type:'image/png',metadata:{alt:'Picture'}});
 assert.equal(reserved.state,'pending');assert.ok(reserved.path.startsWith('cms/image-upload/'));
 const upload=await ok('POST','/v1/assets/image-upload/upload-url',{});assert.equal(upload.path,reserved.path);
 info={size:11,mime:'image/png',etag:'etag-v1'};assert.equal((await req('POST','/v1/assets/image-upload/finalize',{})).status,422);
 info={size:10,mime:'image/jpeg',etag:'etag-v1'};assert.equal((await req('POST','/v1/assets/image-upload/finalize',{})).status,422);
 info={size:10,mime:'image/png',etag:'etag-v1'};const ready=await ok('POST','/v1/assets/image-upload/finalize',{});assert.equal(ready.state,'ready');
 assert.deepEqual(await ok('POST','/v1/assets/image-upload/finalize',{}),ready);
 assert.equal((await req('POST','/v1/assets/image-upload/upload-url',{})).status,409);
 await assert.rejects(db.query("UPDATE cms.assets SET metadata='{}' WHERE id='image-upload'"),/immutable/);
});
test('assets require grants and configured Storage and reject oversize uploads',async()=>{
 assert.equal((await req('POST','/v1/assets',{id:'no-grant',size:10,mime_type:'image/png'},writer)).status,403);
 assert.equal((await req('POST','/v1/assets',{id:'too-big',size:52428801,mime_type:'image/png'})).status,422);
 const unconfigured=createApp(db);const r=await unconfigured.request('/v1/assets',{method:'POST',headers:{Authorization:`Bearer ${admin}`,'Content-Type':'application/json','Idempotency-Key':'unconfigured'},body:JSON.stringify({id:'unconfigured',size:1,mime_type:'image/png'})});assert.equal(r.status,503);
});
test('draft assets stay private and public asset URLs follow publication pointers',async()=>{
 await ok('POST','/v1/models',{id:'illustrated',schema:{type:'object',properties:{image:{type:'string','x-cms-asset':true}},required:['image']}});
 await asset('private-image');await entry('illustrated-page','illustrated',{image:'private-image'});
 assert.equal((await req('GET','/v1/content/assets/private-image/url',undefined,null)).status,404);
 await release('illustrated-page');await ok('POST','/v1/releases/illustrated-page/publish',{});
 const url=await ok('GET','/v1/content/assets/private-image/url?width=320&resize=contain');assert.equal(url.expires_in,60);assert.deepEqual(downloads.at(-1)?.transform,{width:320,resize:'contain'});
 await ok('POST','/v1/releases/illustrated-page/unpublish',{});
 assert.equal((await req('GET','/v1/content/assets/private-image/url',undefined,null)).status,404);
});
test('asset references reject missing or pending uploads',async()=>{
 await ok('POST','/v1/assets',{id:'pending-image',size:10,mime_type:'image/png'});
 for(const image of ['missing-image','pending-image'])assert.equal((await req('POST','/v1/entries',{id:'bad-image-content',model:'illustrated',data:{image}})).status,422);
});
test('preview image signing honors session scope and revocation',async()=>{
 await asset('outside-image');
 const preview=await ok('POST','/v1/preview-sessions',{target:'site',entry:'illustrated-page'});
 const code=new URL(preview.launch_url).searchParams.get('code'),session=await ok('POST','/v1/preview-exchanges',{code});
 assert.equal((await req('GET','/v1/preview/assets/private-image/url',undefined,session.token)).status,200);
 assert.equal((await req('GET','/v1/preview/assets/outside-image/url',undefined,session.token)).status,404);
 await ok('DELETE',`/v1/preview-sessions/${preview.id}`,{});
 assert.equal((await req('GET','/v1/preview/assets/private-image/url',undefined,session.token)).status,401);
});
test('signed webhooks create durable events once and deliver with verifiable signatures',async()=>{
 const hook=await ok('POST','/v1/webhooks',{id:'success-hook',url:'https://hooks.example.com/events',topics:['release.publish']});
 const stored=(await db.query("SELECT secret_encrypted FROM cms.webhooks WHERE id='success-hook'")).rows[0];assert.ok(!stored.secret_encrypted.includes(hook.secret));
 await published('webhook-publication');await ok('POST','/v1/releases/webhook-publication/publish',{});
 assert.equal((await db.query("SELECT * FROM cms.events WHERE type='release.publish' AND resource='webhook-publication'")).rows.length,1);
 const calls:any[]=[];const result=await deliverOne(db,key,['hooks.example.com'],async(url,body,headers)=>{calls.push({url,body,headers});assert.equal(verifySignature(body,hook.secret,headers['X-SupaCMS-Signature']),true);return 204;});
 assert.equal(result?.state,'delivered');assert.equal(calls.length,1);assert.equal(await deliverOne(db,key,['hooks.example.com'],async()=>{throw Error('Unexpected second delivery');}),null);
 assert.equal((await ok('GET','/v1/webhooks/success-hook/deliveries')).items[0].state,'delivered');
 await ok('DELETE','/v1/webhooks/success-hook',{});
});
test('webhook retries back off, preserve event IDs and stop after eight attempts',async()=>{
 await ok('POST','/v1/webhooks',{id:'retry-hook',url:'https://hooks.example.com/events',topics:['release.publish']});await published('retry-publication');
 const ids:string[]=[];
 for(let attempt=1;attempt<=8;attempt++){
  await db.query("UPDATE cms.deliveries SET next_attempt_at=now()-interval '1 second' WHERE webhook_id='retry-hook'");
  const result=await deliverOne(db,key,['hooks.example.com'],async(_url,_body,headers)=>{ids.push(headers['X-SupaCMS-Event']);return 503;});assert.equal(result?.attempts,attempt);assert.equal(result?.state,attempt===8?'failed':'pending');
  assert.equal(await deliverOne(db,key,['hooks.example.com'],async()=>204),null);
 }
 assert.equal(new Set(ids).size,1);assert.equal((await ok('POST','/v1/webhooks/retry-hook/retry',{})).requeued,1);
 assert.equal((await deliverOne(db,key,['hooks.example.com'],async()=>204))?.state,'delivered');await ok('DELETE','/v1/webhooks/retry-hook',{});
});
test('delivery leases prevent concurrent workers from sending the same pending event',async()=>{
 await ok('POST','/v1/webhooks',{id:'lease-hook',url:'https://hooks.example.com/events',topics:['release.publish']});await published('lease-publication');let calls=0;
 const result=await Promise.all([1,2].map(()=>deliverOne(db,key,['hooks.example.com'],async()=>{calls++;await new Promise(r=>setTimeout(r,20));return 200;})));
 assert.equal(calls,1);assert.equal(result.filter(Boolean).length,1);await ok('DELETE','/v1/webhooks/lease-hook',{});
});
test('a crashed delivery lease can be reclaimed and disabled hooks do not send',async()=>{
 await ok('POST','/v1/webhooks',{id:'crash-hook',url:'https://hooks.example.com/events',topics:['release.publish']});await published('crash-publication');
 await db.query("UPDATE cms.deliveries SET lease_token='old',lease_until=now()-interval '1 second' WHERE webhook_id='crash-hook'");assert.equal((await deliverOne(db,key,['hooks.example.com'],async()=>204))?.state,'delivered');
 await published('disabled-publication');await ok('DELETE','/v1/webhooks/crash-hook',{});
 assert.equal(await deliverOne(db,key,['hooks.example.com'],async()=>{throw Error('Disabled should not send');}),null);
});
test('events and delivery status paginate without leaking signing secrets',async()=>{
 const first=await ok('GET','/v1/events?limit=2');assert.equal(first.items.length,2);assert.ok(first.next_cursor);
 const second=await ok('GET',`/v1/events?after=${first.next_cursor}&limit=2`);assert.ok(second.items.every((e:any)=>Number(e.id)>Number(first.next_cursor)));
 assert.equal(JSON.stringify(await ok('GET','/v1/webhooks/retry-hook/deliveries')).includes('secret'),false);
 assert.equal((await req('GET','/v1/events',undefined,writer)).status,403);
});
test('publication rollback also rolls back event outbox records',async()=>{
 await entry('outbox-a');await entry('outbox-b');await release('outbox-rollback',['outbox-a','outbox-b']);
 await db.exec(`CREATE FUNCTION cms.reject_outbox() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.id='outbox-b' AND NEW.published_revision=1 THEN RAISE EXCEPTION 'outbox_test_failure'; END IF; RETURN NEW; END; $$; CREATE TRIGGER reject_outbox BEFORE UPDATE ON cms.entries FOR EACH ROW EXECUTE FUNCTION cms.reject_outbox();`);
 try{assert.equal((await req('POST','/v1/releases/outbox-rollback/publish',{})).status,500);assert.equal((await db.query("SELECT * FROM cms.events WHERE resource IN ('outbox-a','outbox-b','outbox-rollback')")).rows.length,0);}finally{await db.exec('DROP TRIGGER reject_outbox ON cms.entries; DROP FUNCTION cms.reject_outbox();');}
});
test('scheduled unpublishing never runs early and removes exact revisions once',async()=>{
 await published('expire-once');const scheduled=await expire('expire-once');assert.equal(scheduled.version,1);assert.equal(await processExpiration(db),null);
 await due('expire-once');const results=await Promise.all([processExpiration(db),processExpiration(db)]);assert.equal(results.filter(Boolean).length,1);assert.equal(results.find(Boolean)?.status,'unpublished');
 assert.equal((await req('GET','/v1/content/expire-once',undefined,null)).status,404);assert.equal((await ok('GET','/v1/entries/expire-once')).revision,1);
 assert.equal((await db.query("SELECT * FROM cms.events WHERE type='release.unpublish' AND resource='expire-once'")).rows.length,1);
});
test('unpublishing protects newer publications and fails with a visible conflict',async()=>{
 await published('expire-newer');await expire('expire-newer');await ok('PUT','/v1/entries/expire-newer',{expected_revision:1,data:{title:'Newer'}});await ok('POST','/v1/entries/expire-newer/publish',{revision:2,expected_published_revision:1});await due('expire-newer');
 const result=await processExpiration(db);assert.equal(result?.status,'failed');assert.equal(result?.last_error.code,'unpublish_conflict');assert.equal((await ok('GET','/v1/content/expire-newer')).revision,2);
});
test('unpublishing refuses to break incoming published references',async()=>{
 await entry('protected-author','author');await release('protected-author');await ok('POST','/v1/releases/protected-author/publish',{});await entry('dependent-article','article',{author:'protected-author'});await release('dependent-article');await ok('POST','/v1/releases/dependent-article/publish',{});
 assert.equal((await req('POST','/v1/releases/protected-author/unpublish',{})).body.error.code,'published_dependency');assert.equal((await req('GET','/v1/content/protected-author')).status,200);
});
test('expiration rescheduling and cancellation use version checks',async()=>{
 await published('expire-cancel');await expire('expire-cancel');assert.equal((await req('POST','/v1/releases/expire-cancel/expiration',{scheduled_for:future(),expected_version:0})).status,409);
 assert.equal((await ok('POST','/v1/releases/expire-cancel/expiration',{scheduled_for:future(),expected_version:1})).version,2);
 assert.equal((await req('DELETE','/v1/releases/expire-cancel/expiration',{expected_version:1})).status,409);
 assert.equal((await ok('DELETE','/v1/releases/expire-cancel/expiration',{expected_version:2})).status,'cancelled');await due('expire-cancel');assert.equal(await processExpiration(db),null);
});
test('expiration must follow scheduled publication in both scheduling directions',async()=>{
 await entry('window');await release('window');const start=Date.now()+3600000,end=new Date(start+3600000).toISOString();
 await ok('POST','/v1/releases/window/schedule',{scheduled_for:new Date(start).toISOString(),expected_version:0});
 assert.equal((await req('POST','/v1/releases/window/expiration',{scheduled_for:new Date(start).toISOString(),expected_version:0})).status,422);
 await ok('POST','/v1/releases/window/expiration',{scheduled_for:end,expected_version:0});
 assert.equal((await req('POST','/v1/releases/window/schedule',{scheduled_for:end,expected_version:1})).status,422);
});
test('revoked expiration authority prevents automatic removal',async()=>{
 await published('expire-revoked');const token=await issueToken(db,'expiring-publisher',['content:publish']);await expire('expire-revoked',token);await ok('DELETE','/v1/credentials/expiring-publisher',{});await due('expire-revoked');
 assert.equal((await processExpiration(db))?.last_error.code,'publication_authority_revoked');assert.equal((await req('GET','/v1/content/expire-revoked')).status,200);
});
test('expiration never removes content for a release that never published',async()=>{
 await entry('expire-staged');await release('expire-staged');await expire('expire-staged');await due('expire-staged');assert.equal((await processExpiration(db))?.last_error.code,'release_not_published');
});
test('overdue publication never launches a release after its expiration window',async()=>{
 await entry('missed-window');await release('missed-window');await ok('POST','/v1/releases/missed-window/schedule',{scheduled_for:future(),expected_version:0});await ok('POST','/v1/releases/missed-window/expiration',{scheduled_for:new Date(Date.now()+7200000).toISOString(),expected_version:0});
 await db.query("UPDATE cms.release_schedules SET scheduled_for=now()-interval '2 seconds',next_attempt_at=now()-interval '2 seconds' WHERE release_id='missed-window'");await due('missed-window');
 assert.equal((await processDueRelease(db))?.last_error.code,'publication_window_expired');assert.equal((await req('GET','/v1/content/missed-window')).status,404);
 assert.equal((await db.query("SELECT * FROM cms.events WHERE type='entry.publish' AND resource='missed-window'")).rows.length,0);await processExpiration(db);
});
test('expiration running first still blocks review, manual and scheduled publication', async () => {
  const id = 'expiration-first';
  const path = '/v1/releases/' + id;
  await entry(id);
  await release(id);
  await ok('POST', path + '/schedule', { scheduled_for: future(), expected_version: 0 });
  await ok('POST', path + '/expiration', {
    scheduled_for: new Date(Date.now() + 7200000).toISOString(),
    expected_version: 0,
  });
  await db.query(
    "UPDATE cms.release_schedules SET scheduled_for=now()-interval '2 seconds',next_attempt_at=now()-interval '2 seconds' WHERE release_id=$1",
    [id],
  );
  await due(id);
  assert.equal((await processExpiration(db))?.last_error.code, 'release_not_published');
  const review = await ok('GET', path + '/review');
  assert.equal(review.ready, false);
  assert.ok(review.blockers.some((b: any) => b.code === 'publication_window_expired'));
  assert.equal((await req('POST', path + '/publish', {})).body.error.code, 'publication_window_expired');
  assert.equal((await processDueRelease(db))?.last_error.code, 'publication_window_expired');
  assert.equal((await req('GET', '/v1/content/' + id)).status, 404);
});

test('a cancelled deadline does not block publication', async () => {
  const id = 'cancelled-window';
  await entry(id);
  await release(id);
  await expire(id);
  await ok('DELETE', '/v1/releases/' + id + '/expiration', { expected_version: 1 });
  await due(id);
  await ok('POST', '/v1/releases/' + id + '/publish', {});
  assert.equal((await req('GET', '/v1/content/' + id)).status, 200);
});

test('expiration rolls back every pointer on database failure and retries successfully',async()=>{
 await entry('expire-atomic-a');await entry('expire-atomic-b');await release('expire-atomic',['expire-atomic-a','expire-atomic-b']);await ok('POST','/v1/releases/expire-atomic/publish',{});await expire('expire-atomic');
 await db.exec(`CREATE FUNCTION cms.reject_expiration() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.id='expire-atomic-b' AND NEW.published_revision IS NULL THEN RAISE EXCEPTION 'expiration_test_failure'; END IF; RETURN NEW; END; $$; CREATE TRIGGER reject_expiration BEFORE UPDATE ON cms.entries FOR EACH ROW EXECUTE FUNCTION cms.reject_expiration();`);
 try{
  await due('expire-atomic');const result=await processExpiration(db);assert.equal(result?.status,'scheduled');assert.equal(result?.attempts,1);assert.equal(await processExpiration(db),null);
  for(const id of ['expire-atomic-a','expire-atomic-b'])assert.equal((await req('GET',`/v1/content/${id}`)).status,200);
  assert.equal((await db.query("SELECT * FROM cms.events WHERE type='entry.unpublish' AND resource='expire-atomic-a'")).rows.length,0);
 }finally{await db.exec('DROP TRIGGER reject_expiration ON cms.entries; DROP FUNCTION cms.reject_expiration();');}
 await due('expire-atomic');assert.equal((await processExpiration(db))?.status,'unpublished');
});
test('model grant changes are rechecked before scheduled expiration',async()=>{
 await published('expire-scope');const t=await issueToken(db,'scope-publisher',['content:publish'],['page']);await expire('expire-scope',t);await db.query("UPDATE cms.credentials SET models=ARRAY['author'] WHERE id='scope-publisher'");await due('expire-scope');
 assert.equal((await processExpiration(db))?.last_error.code,'model_forbidden');assert.equal((await req('GET','/v1/content/expire-scope')).status,200);
});
test('malformed mixed resources fail validation for restricted identities',async()=>{
 assert.equal((await req('POST','/v1/releases',{id:'malformed',entries:[null]},limited)).status,422);
 assert.equal((await req('POST','/v1/changesets',{id:'malformed',operations:[null]},limited)).status,422);
});
test('asset and webhook discovery paginates and omits signing credentials',async()=>{
 const a=await ok('GET','/v1/assets?limit=1');assert.equal(a.items.length,1);assert.ok(a.next_cursor);const b=await ok('GET',`/v1/assets?after=${a.next_cursor}&limit=1`);assert.notEqual(b.items[0].id,a.items[0].id);
 const h=await ok('GET','/v1/webhooks?limit=2');assert.equal(h.items.length,2);assert.equal(JSON.stringify(h).includes('secret'),false);
});
test('expiration failure discovery respects model grants and validates filters',async()=>{
 await entry('author-expiry','author');await release('author-expiry');await ok('POST','/v1/releases/author-expiry/publish',{});await expire('author-expiry');
 const all=await ok('GET','/v1/release-expirations');assert.ok(all.items.some((e:any)=>e.release_id==='author-expiry'));
 const scoped=await ok('GET','/v1/release-expirations',undefined,limited);assert.ok(scoped.items.every((e:any)=>e.release_id!=='author-expiry'));
 const failed=await ok('GET','/v1/release-expirations?status=failed');assert.ok(failed.items.length>0);assert.ok(failed.items.every((e:any)=>e.status==='failed'));
 assert.equal((await req('GET','/v1/release-expirations?status=oops')).status,422);
});
