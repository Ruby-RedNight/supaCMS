import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createClient,CMSApiError} from '../dist/sdk.js';
import {createCollection,renderRichText} from '../dist/delivery.js';
import {supaLiveLoader} from '../dist/astro.js';
import {createPreviewSession} from '../dist/preview-session.js';
const row=(id='one',data={title:id})=>({id,model:'story',model_version:2,revision:3,status:'published',locale:'und',translation_key:null,url:null,data,created_at:'2026-09-01T00:00:00Z',updated_at:'2026-09-18T00:00:00Z',published_at:'2026-09-18T00:00:01Z',source:{entry:id,revision:3,field_base:'/data'}});
const client=fetch=>createClient({url:'https://cms.test',fetch});

test('neutral delivery validates before rendering and preserves route/revision metadata',async()=>{
 const cms=client(async()=>Response.json({entry:row(),path:'/canonical',redirect:true}));
 const collection=createCollection(cms.content(),{model:'story',parse:d=>({...d,title:d.title.toUpperCase()}),render:d=>'<p>'+d.title+'</p>'});
 const entry=await collection.get({path:'/old'});
 assert.equal(entry.data.title,'ONE');assert.equal(entry.rendered.html,'<p>ONE</p>');
 assert.deepEqual(entry.source,{entry:'one',model:'story',modelVersion:2,revision:3,createdAt:'2026-09-01T00:00:00Z',updatedAt:'2026-09-18T00:00:00Z',publishedAt:'2026-09-18T00:00:01Z',path:'/canonical',redirect:true});
 assert.equal(entry.cache.visibility,'public');assert.equal(entry.cache.maxAge,0);assert.equal(entry.cache.tags.length,2);
 const broken=createCollection(cms.content(),{model:'story',parse:()=>{throw Error('invalid shape');},render:()=>{assert.fail('Invalid data must not render');}});
 await assert.rejects(broken.get({path:'/old'}),/invalid shape/);
});
test('collections paginate, fix the model, propagate filters and cancellation, and reject cursor loops',async()=>{
 const calls=[];const controller=new AbortController();
 const cms=client(async(_url,init)=>{const q=JSON.parse(init.body);calls.push(q);assert.equal(init.signal,controller.signal);return Response.json({items:[row(q.after?'two':'one')],next_cursor:q.after?null:'next'});});
 const result=await createCollection(cms.content(),{model:'story',query:{locale:'en'}}).query({search:'hello',model:'evil'}, {signal:controller.signal});
 assert.equal(result.entries.length,2);assert.equal(calls[1].after,'next');assert.equal(calls[1].locale,'en');assert.equal(calls[0].model,'story');assert.equal(calls[0].search,'hello');
 const looping=client(async()=>Response.json({items:[],next_cursor:'same'}));
 await assert.rejects(createCollection(looping.content(),{model:'story'}).query(),/repeated/);
 controller.abort();await assert.rejects(createCollection(cms.content(),{model:'story'}).query({}, {signal:controller.signal}),e=>e.name==='AbortError');
});
test('missing records and wrong models are absent, auth failures never become public reads',async()=>{
 const missing=client(async()=>Response.json({error:{code:'not_found',message:'Missing'}},{status:404}));
 assert.equal(await createCollection(missing.content(),{model:'story'}).get({id:'one'}),undefined);
 const wrong=client(async()=>Response.json({...row(),model:'author'}));
 assert.equal(await createCollection(wrong.content(),{model:'story'}).get({id:'one'}),undefined);
 let calls=0;const denied=client(async()=>{calls++;return Response.json({error:{code:'preview_expired',message:'Expired'}},{status:401});});
 await assert.rejects(createCollection(denied.preview('expired'),{model:'story'}).get({id:'one'}),e=>e instanceof CMSApiError&&e.status===401);assert.equal(calls,1);
});
test('empty public collections retain model dependencies; previews emit no cache tags',async()=>{
 const cms=client(async()=>Response.json({items:[],next_cursor:null}));
 assert.equal((await createCollection(cms.content(),{model:'story'}).query()).cache.tags.length,1);
 assert.deepEqual((await createCollection(cms.preview('secret'),{model:'story'}).query()).cache,{visibility:'private',maxAge:0,tags:[]});
});
test('Astro resolves simultaneous request perspectives without cross-talk or credential serialization',async()=>{
 const seen=[];const cms=client(async(_url,init)=>{const auth=init.headers.Authorization;seen.push(auth);await new Promise(r=>setTimeout(r,auth?5:1));return Response.json(row('one',{title:auth??'Public'}));});
 const session=createPreviewSession(cms,{origin:'https://site.test'});
 const loader=supaLiveLoader({url:'https://cms.test',model:'story',content:r=>session.content(r),render:d=>d.title});
 const requests=[new Request('https://site.test'),new Request('https://site.test',{headers:{cookie:'supacms_preview=live'}}),new Request('https://site.test',{headers:{cookie:'supacms_preview=frozen'}})];
 const results=await Promise.all(requests.map(request=>loader.loadEntry({filter:{id:'one',request}})));
 assert.deepEqual(results.map(r=>r.data.title),['Public','Bearer live','Bearer frozen']);
 assert.ok(results[0].cacheHint.tags.length);assert.equal(results[1].cacheHint,undefined);assert.equal(results[2].cacheHint,undefined);
 assert.equal(results[0].data._cms.revision,3);assert.equal(results[0].rendered.html,'Public');
 assert.ok((await loader.loadEntry({filter:{id:'one'}})).error);assert.equal(seen.length,3);
});
test('Astro forwards request signal but never request cookies in public queries',async()=>{
 const request=new Request('https://site.test',{headers:{cookie:'private=value'}});
 const loader=supaLiveLoader({url:'https://cms.test',model:'story',fetch:async(_url,init)=>{assert.equal(init.signal,request.signal);assert.equal(init.headers.Authorization,undefined);assert.equal(JSON.parse(init.body).request,undefined);return Response.json({items:[row()],next_cursor:null});}});
 const result=await loader.loadCollection({filter:{request,search:'one'}});assert.equal(result.entries[0].id,'one');
});
const block=(text,extra={})=>({_type:'block',_key:'b',style:'normal',children:[{_type:'span',_key:'s',text,marks:[]}],markDefs:[],...extra});
test('rich text escapes content, supports nested marks/lists, and rejects unsafe links',()=>{
 const marked=block('<script>alert(1)</script>',{children:[{text:'<&',marks:['strong','em','bad']}],markDefs:[{_key:'bad',kind:'external',href:'javascript:alert(1)'}]});
 const html=renderRichText([marked,block('first',{listItem:'bullet'}),block('nested',{listItem:'bullet',level:2}),block('next',{listItem:'bullet'})],{source:{entry:'a"',field:'/body'}});
 assert.match(html,/<em><strong>&lt;&amp;<\/strong><\/em>/);assert.doesNotMatch(html,/javascript:|<script/);
 assert.match(html,/data-cms-entry="a&quot;"/);assert.match(html,/<ul><li[^>]*>first<ul><li[^>]*>nested<\/li><\/ul><\/li><li[^>]*>next<\/li><\/ul>/);
 const linked=block('link',{children:[{text:'link',marks:['ref']}],markDefs:[{_key:'ref',kind:'internal',entry:'target',fragment:'one two'}]});
 assert.equal(renderRichText([linked],{resolveLink:()=>'/target'}),'<p><a href="/target#one%20two">link</a></p>');
 assert.equal(renderRichText([linked],{resolveLink:()=>'//evil.test'}),'<p>link</p>');
});
test('content() is anonymous by default and forwards only an explicit delivery token',async()=>{
 const seen=[];const cms=createClient({url:'https://cms.test',token:'management-secret',fetch:async(url,init)=>{seen.push([new URL(url).pathname,init.headers.Authorization]);return Response.json({items:[row()],next_cursor:null});}});
 const anonymous=cms.content();assert.equal(anonymous.isAuthenticated,false);assert.equal(anonymous.isPreview,false);
 await anonymous.query({model:'story'});
 const member=cms.content({token:'user.jwt'});assert.equal(member.isAuthenticated,true);
 await member.query({model:'story'});
 assert.deepEqual(seen,[['/v1/content/query',undefined],['/v1/content/query','Bearer user.jwt']]);
 assert.throws(()=>cms.content({token:' '}),/non-empty/);
 assert.equal(cms.preview('p').isAuthenticated,false);
});
test('authenticated delivery is private and untagged like previews',async()=>{
 const cms=client(async()=>Response.json({items:[row()],next_cursor:null}));
 const result=await createCollection(cms.content({token:'user.jwt'}),{model:'story'}).query();
 assert.deepEqual(result.cache,{visibility:'private',maxAge:0,tags:[]});
 assert.deepEqual(result.entries[0].cache,{visibility:'private',maxAge:0,tags:[]});
 assert.equal((await createCollection(cms.content(),{model:'story'}).query()).cache.visibility,'public');
});
test('singleton reads the delivery route, or a one-item preview query that 404s when empty',async()=>{
 const calls=[];
 const cms=client(async(url,init)=>{const path=new URL(url).pathname;calls.push([init.method,path,init.body&&JSON.parse(init.body),init.headers.Authorization]);
  if(path==='/v1/content/singletons/settings')return Response.json(row('settings'));
  return Response.json({items:JSON.parse(init.body).model==='settings'?[row('settings')]:[],next_cursor:null});});
 assert.equal((await cms.content().singleton('settings')).id,'settings');
 assert.equal((await cms.preview('pv').singleton('settings')).id,'settings');
 await assert.rejects(cms.preview('pv').singleton('missing'),e=>e instanceof CMSApiError&&e.status===404&&e.code==='not_found');
 assert.deepEqual(calls[0],['GET','/v1/content/singletons/settings',undefined,undefined]);
 assert.deepEqual(calls[1],['POST','/v1/preview/query',{model:'settings',limit:1},'Bearer pv']);
 const missing=client(async()=>Response.json({error:{code:'not_found',message:'Missing'}},{status:404}));
 await assert.rejects(missing.content().singleton('settings'),e=>e.status===404);
});
