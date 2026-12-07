import {before,after,test} from 'node:test';
import assert from 'node:assert/strict';
import {createApp} from '../src/app.js';
import {connect,migrate,type Database} from '../src/db.js';
import {issueToken} from '../src/auth.js';
import {applyPatch,pointer} from '../src/patch.js';
import {safeUrl,routePath,validateLink} from '../src/links.js';
import {validatePortableText} from '../src/richtext.js';
import {compileFilter} from '../src/query.js';
let db:Database,app:ReturnType<typeof createApp>,admin:string,writer:string,other:string;let n=0;
async function req(method:string,path:string,body?:unknown,token:string|null=admin){const r=await app.request(path,{method,headers:{...(token?{Authorization:`Bearer ${token}`} : {}),...(body===undefined?{}:{'Content-Type':'application/json','Idempotency-Key':`next-${++n}`})},...(body===undefined?{}:{body:JSON.stringify(body)})});return {status:r.status,body:await r.json() as any};}
async function ok(method:string,path:string,body?:unknown,token:string|null=admin){const r=await req(method,path,body,token);assert.equal(r.status,200,JSON.stringify(r.body));return r.body;}
const pageSchema={type:'object',properties:{title:{type:'string'},price:{type:'number'},path:{type:'string','x-cms-path':true},link:{'x-cms-link':true},body:{'x-cms-richtext':true},blocks:{type:'array','x-cms-keyed':true,items:{type:'object',properties:{_key:{type:'string'},text:{type:'string'}},required:['_key','text']}}},required:['title']};
const entry=(name:string,data:any,token=admin)=>ok('POST','/v1/entries',{id:name,model:'page',data},token);
const publish=(name:string,revision=1,expected:number|null=null)=>ok('POST',`/v1/entries/${name}/publish`,{revision,expected_published_revision:expected});
before(async()=>{db=await connect();await migrate(db);admin=await issueToken(db,'admin',['admin']);writer=await issueToken(db,'writer',['content:read','content:write','preview:create'],['page']);other=await issueToken(db,'other',['content:read','content:write'],['page']);app=createApp(db,{verifyIdentity:async token=>token==='test.jwt.valid'?'11111111-1111-4111-8111-111111111111':null});await ok('POST','/v1/models',{id:'page',schema:pageSchema});await ok('POST','/v1/preview-targets',{id:'site',url:'http://localhost:4311/preview'});});
after(async()=>db.close());
for(const url of ['javascript:alert(1)','data:text/html,bad','https://user:pass@example.com','https://example.com/\nfoo','//example.com'])test(`reject unsafe external link ${JSON.stringify(url)}`,()=>assert.throws(()=>safeUrl(url)));
for(const url of ['https://example.com/a?b=c#anchor','mailto:editor@example.com','tel:+15555550123'])test(`accept real link ${url}`,()=>assert.ok(safeUrl(url)));
for(const path of ['//evil.com','/a/../b','/%2e%2e/b','/a?secret=x','/a#anchor'])test(`reject unsafe content route ${path}`,()=>assert.throws(()=>routePath(path)));
test('route normalization removes trailing slashes',()=>assert.equal(routePath('/stories/'),'/stories'));
test('internal links carry stable IDs and fragments',()=>assert.deepEqual(validateLink({_type:'link',kind:'internal',entry:'story',fragment:'intro'}),{_type:'link',kind:'internal',entry:'story',fragment:'intro'}));
test('patches target stable keys after block order changes',()=>{
 const data={title:'A',blocks:[{_key:'one',text:'One'},{_key:'two',text:'Two'}]};const result=applyPatch(data,[{op:'move',path:'/blocks',key:'two',before:'one'},{op:'set',path:'/blocks/@one/text',value:'Changed'}]);assert.equal(result.blocks[0]._key,'two');assert.equal(result.blocks[1].text,'Changed');assert.equal(data.blocks[0].text,'One');
});
test('failed patch tests do not mutate the source',()=>{const data={title:'Old'};assert.throws(()=>applyPatch(data,[{op:'set',path:'/title',value:'New'},{op:'test',path:'/title',value:'Wrong'}]));assert.equal(data.title,'Old');});
for(const path of ['/__proto__/polluted','/constructor/name','/a/~3bad','title'])test(`patch rejects unsafe pointer ${path}`,()=>assert.throws(()=>pointer(path)));
test('patch insertion rejects duplicate stable block keys',()=>assert.throws(()=>applyPatch({blocks:[{_key:'a'}]},[{op:'insert',path:'/blocks',value:{_key:'a'}}])));
test('query filters bind values rather than interpolating SQL',()=>{const params:unknown[]=[];const sql=compileFilter({path:'/title',op:'eq',value:"'; DROP TABLE cms.entries;--"},params);assert.ok(!sql.includes('DROP'));assert.ok(params.some(v=>String(v).includes('DROP')));});
test('rich text rejects missing annotation references',()=>assert.throws(()=>validatePortableText([{_type:'block',_key:'b',style:'normal',children:[{_type:'span',_key:'s',text:'Click',marks:['absent']}],markDefs:[]}])));
test('internal links validate targets and protect publication integrity',async()=>{
 assert.equal((await req('POST','/v1/entries',{id:'bad-link',model:'page',data:{title:'Bad',link:{_type:'link',kind:'internal',entry:'missing'}}})).status,422);
 await entry('target',{title:'Target',path:'/target'});await entry('source',{title:'Source',path:'/source',link:{_type:'link',kind:'internal',entry:'target',fragment:'intro'}});
 assert.equal((await req('POST','/v1/entries/source/publish',{revision:1,expected_published_revision:null})).status,422);await publish('target');await publish('source');
 const query=await ok('POST','/v1/content/query',{model:'page',where:{path:'/title',op:'eq',value:'Source'},expand:1},null);assert.equal(query.included.target.data.title,'Target');assert.equal(query.links.source['/link'].href,'/target#intro');
});
test('changing a target route updates resolved links and preserves an old URL redirect',async()=>{
 await ok('POST','/v1/entries/target/patch',{expected_revision:1,operations:[{op:'set',path:'/path',value:'/new-target'}]});await publish('target',2,1);
 const result=await ok('POST','/v1/content/resolve',{path:'/target'},null);assert.equal(result.redirect,true);assert.equal(result.path,'/new-target');
 const query=await ok('POST','/v1/content/query',{model:'page',where:{path:'/title',op:'eq',value:'Source'}},null);assert.equal(query.links.source['/link'].href,'/new-target#intro');
});
test('duplicate public routes are rejected without changing publication',async()=>{await entry('collision',{title:'Collision',path:'/new-target'});assert.equal((await req('POST','/v1/entries/collision/publish',{revision:1,expected_published_revision:null})).body.error.code,'route_conflict');});
test('query sorting, keyset pagination, projections and total counts work together',async()=>{
 for(const [name,price]of [['sort-a',3],['sort-b',1],['sort-c',2]] as const){await entry(name,{title:name,price});await publish(name);}
 const q={model:'page',where:{path:'/price',op:'exists',value:true},order:[{path:'/price',direction:'asc'}],select:['/title'],limit:2};const first=await ok('POST','/v1/content/query',q,null);assert.equal(first.total,3);assert.deepEqual(first.items.map((r:any)=>r.data.title),['sort-b','sort-c']);assert.equal(first.items[0].data.price,undefined);
 const second=await ok('POST','/v1/content/query',{...q,after:first.next_cursor},null);assert.deepEqual(second.items.map((r:any)=>r.data.title),['sort-a']);assert.equal(second.next_cursor,null);
 assert.equal((await req('POST','/v1/content/query',{...q,limit:1,after:first.next_cursor},null)).status,422);
});
test('Postgres full-text search finds published text only',async()=>{await entry('search-live',{title:'Postgres content architecture'});await publish('search-live');await entry('search-private',{title:'Postgres confidential draft'});const r=await ok('POST','/v1/content/query',{model:'page',search:'Postgres'},null);assert.deepEqual(r.items.map((e:any)=>e.entry_id),['search-live']);});
test('preview expansion pins the referenced route and content revision',async()=>{
 const session=await ok('POST','/v1/preview-sessions',{entry:'source',target:'site'});const code=new URL(session.launch_url).searchParams.get('code');const token=(await ok('POST','/v1/preview-exchanges',{code},null)).token;
 await ok('POST','/v1/entries/target/patch',{expected_revision:2,operations:[{op:'set',path:'/path',value:'/third-target'}]});await publish('target',3,2);
 const result=await ok('POST','/v1/preview/query',{model:'page',where:{path:'/title',op:'eq',value:'Source'},expand:1},token);assert.equal(result.included.target.revision,2);assert.equal(result.links.source['/link'].href,'/new-target#intro');
});
test('Portable Text annotations participate in reference indexing',async()=>{
 const body=[{_type:'block',_key:'p1',style:'normal',children:[{_type:'span',_key:'s1',text:'Read more',marks:['link1']}],markDefs:[{_key:'link1',_type:'link',kind:'internal',entry:'target'}]}];await entry('rich',{title:'Rich content',body});await publish('rich');const r=await ok('POST','/v1/content/query',{model:'page',where:{path:'/title',op:'eq',value:'Rich content'}},null);assert.equal(r.links.rich['/body/0/markDefs/0'].href,'/third-target');
});
test('patches create exactly one validated revision and stale versions fail',async()=>{await entry('patch-entry',{title:'Original',blocks:[{_key:'a',text:'A'}]});const r=await ok('POST','/v1/entries/patch-entry/patch',{expected_revision:1,operations:[{op:'set',path:'/title',value:'New'},{op:'insert',path:'/blocks',value:{_key:'b',text:'B'},after:'a'}]});assert.equal(r.revision,2);assert.equal(r.data.blocks.length,2);assert.equal((await req('POST','/v1/entries/patch-entry/patch',{expected_revision:1,operations:[{op:'set',path:'/title',value:'Stale'}]})).status,409);});
test('owner and field grants constrain queries, patches and legacy reads',async()=>{
 await entry('owned',{title:'Owned',price:123},writer);await entry('not-owned',{title:'Someone else'},other);
 await ok('PUT','/v1/credentials/writer/policy',{policy:{own_only:true,read_fields:['title'],write_fields:['title']}});
 assert.equal((await req('GET','/v1/entries/not-owned',undefined,writer)).status,403);
 const own=await ok('GET','/v1/entries/owned',undefined,writer);assert.equal(own.data.price,undefined);assert.equal(own.search_vector,undefined);
 await ok('POST','/v1/entries/owned/patch',{expected_revision:1,operations:[{op:'set',path:'/title',value:'Edited'}]},writer);
 assert.equal((await req('POST','/v1/entries/owned/patch',{expected_revision:2,operations:[{op:'set',path:'/price',value:0}]},writer)).status,403);
 const q=await ok('POST','/v1/query',{model:'page'},writer);assert.deepEqual(q.items.map((r:any)=>r.entry_id),['owned']);assert.equal(q.items[0].data.price,undefined);
 assert.equal((await req('POST','/v1/query',{model:'page',where:{path:'/price',op:'gt',value:0}},writer)).status,403);
});
test('verified Supabase subjects require explicit grants and revocation takes effect',async()=>{
 assert.equal((await req('GET','/v1/me',undefined,'test.jwt.valid')).status,401);
 await ok('POST','/v1/identities',{id:'supabase-user',subject:'11111111-1111-4111-8111-111111111111',scopes:['content:read'],models:['page']});assert.equal((await ok('GET','/v1/me',undefined,'test.jwt.valid')).id,'supabase-user');
 assert.equal((await req('GET','/v1/me',undefined,'test.jwt.forged')).status,401);await ok('POST','/v1/credentials/supabase-user/revoke',{});assert.equal((await req('GET','/v1/me',undefined,'test.jwt.valid')).status,401);
});
test('locales reject fallback cycles and choose the closest published translation',async()=>{
 await ok('PUT','/v1/locales/en',{fallback:null});await ok('PUT','/v1/locales/fr',{fallback:'en'});
 assert.equal((await req('PUT','/v1/locales/en',{fallback:'fr'})).body.error.code,'locale_cycle');
 for(const locale of ['en','fr']){await entry('locale-'+locale,{title:'Translated '+locale});await ok('PUT',`/v1/entries/locale-${locale}/locale`,{locale,translation_key:'story-translations',expected_revision:1});}
 await publish('locale-en');let q=await ok('POST','/v1/content/query',{model:'page',locale:'fr',fallback:true},null);assert.deepEqual(q.items.map((r:any)=>r.entry_id),['locale-en']);
 await publish('locale-fr');q=await ok('POST','/v1/content/query',{model:'page',locale:'fr',fallback:true},null);assert.deepEqual(q.items.map((r:any)=>r.entry_id),['locale-fr']);assert.equal(q.total,1);
 assert.equal((await req('PUT','/v1/entries/locale-fr/locale',{locale:'en',translation_key:'story-translations',expected_revision:1})).status,409);
});
test('archiving protects links, hides discovery, blocks edits and supports restoration',async()=>{
 await entry('archive-target',{title:'Archive target'});await entry('archive-source',{title:'Archive source',link:{_type:'link',kind:'internal',entry:'archive-target'}});
 assert.equal((await req('POST','/v1/entries/archive-target/archive',{expected_revision:1})).body.error.code,'referenced_entry');
 await ok('POST','/v1/entries/archive-source/archive',{expected_revision:1});await ok('POST','/v1/entries/archive-target/archive',{expected_revision:1});
 assert.equal((await req('POST','/v1/entries/archive-target/patch',{expected_revision:1,operations:[{op:'set',path:'/title',value:'No'}]})).body.error.code,'entry_archived');
 const q=await ok('POST','/v1/query',{model:'page',where:{path:'/title',op:'eq',value:'Archive target'}});assert.equal(q.total,0);
 await ok('POST','/v1/entries/archive-target/unarchive',{expected_revision:1});const history=await ok('GET','/v1/entries/archive-target/history');assert.equal(history.items.length,1);
});
test('migration proposals do not change drafts until their changeset commits',async()=>{
 await entry('migrate-me',{title:'Before'});const cs=await ok('POST','/v1/migrations/propose',{id:'migration-one',entries:[{entry:'migrate-me',revision:1}],operations:[{op:'set',path:'/title',value:'After'}]});assert.equal(cs.state,'proposed');assert.equal((await ok('GET','/v1/entries/migrate-me')).data.title,'Before');
 await ok('POST','/v1/changesets/migration-one/commit',{});assert.equal((await ok('GET','/v1/entries/migrate-me')).data.title,'After');
});
test('trusted hooks normalize data and invalid hook output rolls back the revision',async()=>{
 const hooked=createApp(db,{hooks:{page:[({data})=>({...data,title:data.title.trim()})]}});const r=await hooked.request('/v1/entries',{method:'POST',headers:{Authorization:`Bearer ${admin}`,'Content-Type':'application/json','Idempotency-Key':'hook-one'},body:JSON.stringify({id:'hooked',model:'page',data:{title:'  Trimmed  '}})});assert.equal(r.status,200);assert.equal((await r.json() as any).data.title,'Trimmed');
 const invalid=createApp(db,{hooks:{page:[({data})=>({...data,title:42})]}});const bad=await invalid.request('/v1/entries/hooked',{method:'PUT',headers:{Authorization:`Bearer ${admin}`,'Content-Type':'application/json','Idempotency-Key':'hook-bad'},body:JSON.stringify({expected_revision:1,data:{title:'Valid before hook'}})});assert.equal(bad.status,422);assert.equal((await ok('GET','/v1/entries/hooked')).revision,1);
});
test('portable export omits credentials and import stages reviewed updates',async()=>{
 const bundle=await ok('POST','/v1/environment/export',{entries:['migrate-me']});assert.equal(bundle.format,'supacms-content-v1');assert.equal(JSON.stringify(bundle).includes('token_hash'),false);bundle.entries[0].data.title='Promoted';
 await ok('POST','/v1/environment/import',{id:'import-one',bundle,expected_revisions:{'migrate-me':2}});assert.equal((await ok('GET','/v1/entries/migrate-me')).data.title,'After');await ok('POST','/v1/changesets/import-one/commit',{});assert.equal((await ok('GET','/v1/entries/migrate-me')).data.title,'Promoted');
 bundle.models[0].schema.properties.title.type='number';assert.equal((await req('POST','/v1/environment/import',{id:'import-conflict',bundle,expected_revisions:{'migrate-me':3}})).body.error.code,'schema_conflict');
});
test('public ETags revalidate and draft edits do not invalidate published state',async()=>{
 const first=await app.request('/v1/content/target');assert.equal(first.status,200);const etag=first.headers.get('etag')!;assert.ok(etag);
 const unchanged=await app.request('/v1/content/target',{headers:{'If-None-Match':etag}});assert.equal(unchanged.status,304);assert.equal(await unchanged.text(),'');
 const before=await ok('GET','/v1/content-version',undefined,null);await entry('fingerprint-draft',{title:'Draft only'});assert.equal((await ok('GET','/v1/content-version',undefined,null)).version,before.version);await publish('fingerprint-draft');assert.notEqual((await ok('GET','/v1/content-version',undefined,null)).version,before.version);
 const privateRead=await app.request('/v1/entries/target',{headers:{Authorization:`Bearer ${admin}`}});assert.equal(privateRead.headers.get('cache-control'),'no-store');
});
test('rate limits return a retry interval and recover on the next window',async()=>{
 await db.query('DELETE FROM cms.rate_limits');const limited=createApp(db,{rateLimit:1});assert.equal((await limited.request('/v1/content-version')).status,200);const denied=await limited.request('/v1/content-version');assert.equal(denied.status,429);assert.equal(denied.headers.get('retry-after'),'60');await db.query("UPDATE cms.rate_limits SET window_start=now()-interval '2 minutes'");assert.equal((await limited.request('/v1/content-version')).status,200);
});
test('model contracts generate specific TypeScript and agent schemas',async()=>{
 const contract=await ok('GET','/v1/models/page/contract');assert.equal(contract.input_schema.properties.data.properties.title.type,'string');const types=await ok('GET','/v1/models/types');assert.match(types.source,/title: string/);assert.match(types.source,/page:/);
});
test('retention preserves the retry window and requires an admin grant',async()=>{
 assert.equal((await req('POST','/v1/maintenance/retention',{idempotency_days:6})).status,422);assert.equal((await req('POST','/v1/maintenance/retention',{idempotency_days:7},writer)).status,403);await db.query("UPDATE cms.idempotency SET created_at=now()-interval '10 days' WHERE key='hook-one'");const result=await ok('POST','/v1/maintenance/retention',{idempotency_days:7});assert.equal(result.idempotency_deleted,1);const metrics=await ok('GET','/v1/observability');assert.ok(metrics.requests.requests>0);
});
test('archived targets cannot be revived through changeset commits',async()=>{
 await entry('archived-change',{title:'Original'});await ok('POST','/v1/changesets',{id:'archived-cs',operations:[{action:'entry.replace',entry:'archived-change',expected_revision:1,data:{title:'Changed'}}]});await ok('POST','/v1/entries/archived-change/archive',{expected_revision:1});assert.equal((await req('POST','/v1/changesets/archived-cs/commit',{})).body.error.code,'entry_archived');
});
test('reference expansion terminates cycles and filters inaccessible targets',async()=>{
 await entry('cycle-a',{title:'Cycle A'},writer);await entry('cycle-b',{title:'Cycle B',link:{_type:'link',kind:'internal',entry:'cycle-a'}},other);
 await ok('POST','/v1/entries/cycle-a/patch',{expected_revision:1,operations:[{op:'set',path:'/link',value:{_type:'link',kind:'internal',entry:'cycle-b'}}]});
 const all=await ok('POST','/v1/query',{model:'page',where:{path:'/title',op:'eq',value:'Cycle A'},expand:3});assert.deepEqual(Object.keys(all.included),['cycle-b']);
 const limited=await ok('POST','/v1/query',{model:'page',where:{path:'/title',op:'eq',value:'Cycle A'},expand:3},writer);assert.deepEqual(limited.included,{});
});
test('restricted patch tests cannot probe hidden field values',async()=>{
 assert.equal((await req('POST','/v1/entries/cycle-a/patch',{expected_revision:2,operations:[{op:'test',path:'/price',value:100}]},writer)).body.error.code,'field_forbidden');
});
test('owner checks apply to normalized persisted changeset operations',async()=>{
 await ok('POST','/v1/changesets',{id:'foreign-cs',operations:[{action:'entry.replace',entry:'cycle-b',expected_revision:1,data:{title:'Leak'}}]});assert.equal((await req('GET','/v1/changesets/foreign-cs',undefined,writer)).status,403);
});
test('preview field grants are enforced on legacy and query delivery',async()=>{
 const created=await ok('POST','/v1/preview-sessions',{target:'site',entry:'cycle-a',mode:'snapshot'},writer);const code=new URL(created.launch_url).searchParams.get('code');const exchange=await ok('POST','/v1/preview-exchanges',{code},null);const content=await ok('GET','/v1/preview/content/cycle-a',undefined,exchange.token);assert.equal(content.data.link,undefined);assert.equal((await req('POST','/v1/preview/query',{model:'page',where:{path:'/price',op:'eq',value:1}},exchange.token)).status,403);
});
test('reference discovery does not expose hidden fields or foreign records',async()=>{const result=await ok('GET','/v1/entries/cycle-a/references',undefined,writer);assert.deepEqual(result.outgoing,[]);assert.deepEqual(result.incoming,[]);});
test('the invalidation API does not shadow entries named version',async()=>{await entry('version',{title:'A valid content ID'});await publish('version');assert.equal((await ok('GET','/v1/content/version',undefined,null)).data.title,'A valid content ID');});
test('unarchiving cannot reactivate references to archived targets',async()=>{
 await entry('restore-target',{title:'Target'});await entry('restore-source',{title:'Source',link:{_type:'link',kind:'internal',entry:'restore-target'}});await ok('POST','/v1/entries/restore-source/archive',{expected_revision:1});await ok('POST','/v1/entries/restore-target/archive',{expected_revision:1});assert.equal((await req('POST','/v1/entries/restore-source/unarchive',{expected_revision:1})).status,422);await ok('POST','/v1/entries/restore-target/unarchive',{expected_revision:1});await ok('POST','/v1/entries/restore-source/unarchive',{expected_revision:1});
});
