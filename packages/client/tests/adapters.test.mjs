import {test} from 'node:test';
import assert from 'node:assert/strict';
import {QueryClient} from '@tanstack/query-core';
import {createClient,CMSApiError} from '../dist/sdk.js';
import {cmsQueryOptions,cmsEntryOptions} from '../dist/tanstack.js';
import {supaLoader,supaLiveLoader} from '../dist/astro.js';
import {createNextPreview} from '../dist/next.js';
const entry=(id,model='story')=>({id,model,model_version:1,revision:1,status:'published',locale:'und',translation_key:null,url:null,data:{title:id},created_at:'2026-09-10',updated_at:'2026-09-10',published_at:'2026-09-10',source:{entry:id,revision:1,field_base:'/data'}});
const response=x=>Response.json(x);
test('public credentials, cache policy and cancellation survive framework adapters',async()=>{
 let auth,cache,signal;
 const client=createClient({url:'https://cms.test',token:'management-secret',fetch:async(url,init)=>{auth=init.headers.Authorization;cache=init.cache;signal=init.signal;return response(entry('a'));}});
 const query=new QueryClient();const r=await query.fetchQuery(cmsEntryOptions(client.content(),'a'));assert.equal(r.data.title,'a');assert.equal(auth,undefined);assert.equal(cache,'no-store');assert.ok(signal instanceof AbortSignal);query.clear();
 const preview=client.preview('preview-secret');assert.throws(()=>cmsEntryOptions(preview,'a'),/scope/);const opts=cmsEntryOptions(preview,'a',{scope:'session-1'});assert.ok(!JSON.stringify(opts.queryKey).includes('preview-secret'));assert.notDeepEqual(opts.queryKey,cmsEntryOptions(client.content(),'a',{scope:'session-1'}).queryKey);
 const member=client.content({token:'user.jwt'});assert.throws(()=>cmsEntryOptions(member,'a'),/scope/);const memberKey=cmsEntryOptions(member,'a',{scope:'user-1'}).queryKey;assert.ok(!JSON.stringify(memberKey).includes('user.jwt'));assert.equal(memberKey[2],'authenticated');
});
test('TanStack cancellation reaches the fetch and query body is captured',async()=>{
 let aborted=false;
 const client=createClient({url:'https://cms.test',fetch:(_u,init)=>new Promise((_resolve,reject)=>{init.signal.addEventListener('abort',()=>{aborted=true;reject(init.signal.reason);});})});
 const input={model:'story',limit:3};const options=cmsQueryOptions(client.content(),input);input.limit=9;assert.equal(options.queryKey.at(-1).limit,3);
 const qc=new QueryClient();const promise=qc.fetchQuery(options);await qc.cancelQueries({queryKey:options.queryKey});await assert.rejects(promise);assert.equal(aborted,true);qc.clear();
});
test('Astro build loader pages, parses and replaces only after successful loading',async()=>{
 let calls=0;const options={url:'https://cms.test',model:'story',fetch:async(_url,init)=>{const body=JSON.parse(init.body);calls++;assert.equal(body.model,'story');return response(body.after?{items:[entry('b')],next_cursor:null}:{items:[entry('a')],next_cursor:'page2'});}};
 const store=new Map([['old',{data:{title:'old'}}]]);await supaLoader(options).load({store:{clear:()=>store.clear(),set:e=>store.set(e.id,e)},parseData:async({data})=>({...data,parsed:true}),generateDigest:JSON.stringify});assert.equal(calls,2);assert.deepEqual([...store.keys()],['a','b']);assert.equal(store.get('a').data.parsed,true);
 await assert.rejects(supaLoader({...options,fetch:async()=>{throw Error('offline');}}).load({store:{clear:()=>store.clear()}}),/offline/);assert.equal(store.size,2);
});
test('Astro live collections handle missing/wrong models and API errors explicitly',async()=>{
 const loader=supaLiveLoader({url:'https://cms.test',model:'story',fetch:async()=>response(entry('a','author'))});assert.equal(await loader.loadEntry({filter:{id:'a'}}),undefined);
 const denied=supaLiveLoader({url:'https://cms.test',model:'story',fetch:async()=>Response.json({error:{code:'denied',message:'Denied'}},{status:403})});assert.ok((await denied.loadCollection({})).error instanceof CMSApiError);
});
test('Next App Router bridge uses async cookie headers and never falls back after invalid preview',async()=>{
 let cookie='';let sawAuth;
 const client=createClient({url:'https://cms.test',fetch:async(_url,init)=>{sawAuth=init.headers.Authorization;if(sawAuth)return Response.json({error:{code:'preview_expired',message:'Expired'}},{status:401});return response(entry('a'));}});
 const next=createNextPreview(client,{origin:'https://site.test',headers:async()=>new Headers({cookie})});await(await next.content()).get('a');assert.equal(sawAuth,undefined);
 cookie='supacms_preview=expired';await assert.rejects((await next.content()).get('a'),e=>e.status===401);
 assert.equal((await next.GET(new Request('https://site.test/api/preview/context'))).status,401);
 assert.equal((await next.POST(new Request('https://site.test/api/preview/exit',{method:'POST',headers:{origin:'https://evil.test'}}))).status,403);
 const exit=await next.POST(new Request('https://site.test/api/preview/exit',{method:'POST',headers:{origin:'https://site.test'}}));assert.equal(exit.status,303);assert.match(exit.headers.get('set-cookie'),/Max-Age=0/);
});
