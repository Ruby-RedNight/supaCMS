import assert from 'node:assert/strict';import {randomUUID} from 'node:crypto';import {readFile} from 'node:fs/promises';
const site=process.env.DOGFOOD_SITE_URL??'http://localhost:3000';
const session=async()=>{const r=await fetch(site+'/api/playground/session',{method:'POST'});assert.equal(r.status,200,await r.clone().text());const data=await r.json() as any;assert.ok(!data.token);const cookie=r.headers.get('set-cookie')!;assert.match(cookie,/HttpOnly/i);return {...data,cookie:cookie.split(';')[0]};};
const a=await session(),b=await session();
const call=async(method:string,path:string,body?:any,cookie=a.cookie,key=randomUUID())=>{const r=await fetch(site+'/api/demo',{method:'POST',headers:{'Content-Type':'application/json',Cookie:cookie},body:JSON.stringify({method,path,body,idempotency_key:key})});return {status:r.status,data:await r.json() as any};};
const entry='/v1/entries/'+a.entry;
assert.equal((await call('POST','/v1/entries',{id:a.entry,model:'playground-page',data:{title:'Dogfood integration draft'}})).status,200);
assert.equal((await call('GET','/v1/content/'+a.entry)).status,404);
assert.equal((await call('GET',entry)).data.data.title,'Dogfood integration draft');
assert.equal((await call('GET',entry,undefined,b.cookie)).status,403);
assert.equal((await call('POST','/v1/entries',{id:b.entry,model:'site-guide',data:{title:'forbidden'}},b.cookie)).status,403);
const key=randomUUID(),patch={expected_revision:1,operations:[{op:'set',path:'/title',value:'Published through the real API'}]};
assert.equal((await call('POST',entry+'/patch',patch,a.cookie,key)).data.revision,2);
assert.equal((await call('POST',entry+'/patch',patch,a.cookie,key)).data.revision,2);
assert.equal((await call('POST',entry+'/patch',patch)).status,409);
assert.equal((await call('POST',entry+'/publish',{revision:2,expected_published_revision:null})).status,200);
assert.equal((await call('GET','/v1/content/'+a.entry)).data.data.title,'Published through the real API');
for(const route of ['/','/docs','/docs/agents','/reference','/playground','/demo','/demo/content-without-the-chrome','/llms.txt','/llms-full.txt','/docs-text/agents.md','/content/published.json']){const r=await fetch(site+route);assert.equal(r.status,200,route+': '+(await r.text()).slice(0,120));}
const seed=JSON.parse(await readFile(new URL('../../supacms-site/content/editorial-seed.json',import.meta.url),'utf8'));
for(const feature of seed.entries.filter((e:any)=>e.model==='site-feature')){const r=await fetch(site+feature.data.route);assert.equal(r.status,200,feature.data.route);assert.ok((await r.text()).includes(feature.data.title));}
console.log('Live Supabase dogfood verified: draft privacy, owner/model isolation, idempotency, stale-write conflict, publication, 12 feature pages, docs, machine docs and Fieldnotes. Retained test entry: '+a.entry);
