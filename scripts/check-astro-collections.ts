/** Isolated production-build integration test. No saved demo data or credentials are used. */
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {spawn, type ChildProcess} from 'node:child_process';
import {once} from 'node:events';
import {existsSync} from 'node:fs';
import {createServer} from 'node:net';
import {fileURLToPath} from 'node:url';
import {serve} from '@hono/node-server';
import {chromium} from '@playwright/test';
import {createApp} from '../src/app.js';
import {connect,migrate} from '../src/db.js';
import {issueToken} from '../src/auth.js';
import {SupaCMS} from '../src/sdk.js';

const cwd=fileURLToPath(new URL('../examples/fieldnotes/',import.meta.url));
const astro=fileURLToPath(new URL('../examples/fieldnotes/node_modules/astro/bin/astro.mjs',import.meta.url));
const db=await connect();
let server:ReturnType<typeof serve>|undefined, site:ChildProcess|undefined;
let browser:Awaited<ReturnType<typeof chromium.launch>>|undefined;
try {
 await migrate(db);
 const api=createApp(db,{rateLimit:0});
 server=serve({fetch:api.fetch,hostname:'127.0.0.1',port:0});await once(server,'listening');
 const cmsUrl='http://127.0.0.1:'+(server.address() as {port:number}).port;
 const portProbe=createServer();portProbe.listen(0,'127.0.0.1');await once(portProbe,'listening');
 const port=(portProbe.address() as {port:number}).port;await new Promise<void>(resolve=>portProbe.close(()=>resolve()));
 const origin='http://127.0.0.1:'+port;
 const cms=new SupaCMS(cmsUrl,await issueToken(db,'astro-test',['admin']));
 const write=(path:string,body:unknown,method='post')=>cms.raw(method,path,{body,idempotencyKey:randomUUID()});
 const str={type:'string'};
 await write('/v1/models',{id:'fn-author',schema:{type:'object',properties:{name:str,bio:str,route:{...str,'x-cms-path':true}},required:['name','bio','route']}});
 await write('/v1/models',{id:'fn-story',schema:{type:'object',properties:{title:str,summary:str,category:str,route:{...str,'x-cms-path':true},author:{...str,'x-cms-reference':'fn-author'},body:{'x-cms-richtext':true},meta:{type:'object'},next:{'x-cms-link':{models:['fn-story']}}},required:['title','summary','category','route','author','body','meta']}});
 await write('/v1/models',{id:'fn-guide',schema:{type:'object',properties:{title:str,summary:str,chapter:str,topic:str,order:{type:'integer'},body:{'x-cms-richtext':true}},required:['title','summary','chapter','topic','order','body']}});
 const body=[{_type:'block',_key:'body',style:'normal',children:[{_type:'span',_key:'text',text:'A rendered <script> is plain text.',marks:['strong','em']}],markDefs:[]}];
 const base={summary:'Test collection delivery',category:'Practice',author:'fn-author',body,meta:{readingTime:3,edition:'Test'}};
 const story={...base,title:'Published story',route:'/journal/test-story',next:{_type:'link',kind:'internal',entry:'fn-related'}};
 for(const entry of [
  {id:'fn-author',model:'fn-author',data:{name:'Test Author',bio:'An author',route:'/authors/test-author'}},
  {id:'fn-related',model:'fn-story',data:{...base,title:'Related story',route:'/journal/related'}},
  {id:'fn-story',model:'fn-story',data:story},
  {id:'fn-guide-preview',model:'fn-guide',data:{title:'Preview guide',summary:'Guide summary',chapter:'01',topic:'Preview',order:1,body}},
 ]) {
  await write('/v1/entries',entry);
  await write('/v1/entries/'+entry.id+'/publish',{revision:1,expected_published_revision:null});
 }
 await write('/v1/entries/fn-story',{expected_revision:1,data:{...story,title:'First draft'}},'put');
 await write('/v1/preview-targets',{id:'astro',url:origin+'/api/preview/enter'});
 const env={...process.env,FIELDNOTES_CMS_URL:cmsUrl,FIELDNOTES_ORIGIN:origin,HOST:'127.0.0.1',PORT:String(port)};
 async function run(args:string[]) {
  const child=spawn(process.execPath,args,{cwd,env,stdio:'inherit'});
  const [code]=await once(child,'exit');assert.equal(code,0,args.join(' '));
 }
 await run([astro,'check']);
 await run([astro,'build']);
 site=spawn(process.execPath,['dist/server/entry.mjs'],{cwd,env,stdio:['ignore','pipe','pipe']});
 let output='';site.stdout!.on('data',data=>{output=(output+data).slice(-8000);});site.stderr!.on('data',data=>{output=(output+data).slice(-8000);});
 let ready=false;
 for(let i=0;i<100;i++) {
  try {if((await fetch(origin+'/handbook')).ok){ready=true;break;}}catch {}
  if(site.exitCode!==null)break;
  await new Promise(resolve=>setTimeout(resolve,100));
 }
 assert.ok(ready,'Astro server did not start: '+output);
 async function page(path:string,cookie?:string,status=200) {
  const response=await fetch(origin+path,{headers:cookie?{cookie}:{},redirect:'manual'});
  const html=await response.text();assert.equal(response.status,status,path+' '+html.slice(0,250));
  assert.equal(response.headers.get('cache-control'),'no-store');
  if(cookie)assert.equal(response.headers.get('cache-tag'),null);
  return {html,response};
 }
 for(const path of ['/','/authors/test-author','/handbook','/handbook/preview','/sdk'])await page(path);
 const published=await page('/journal/test-story');assert.match(published.html,/<h1[^>]*>Published story<\/h1>/);
 assert.match(published.html,/<em><strong>A rendered &lt;script&gt; is plain text\.<\/strong><\/em>/);
 assert.match(published.html,/data-cms-field="\/body\/@body"/);assert.ok(published.response.headers.get('cache-tag')?.includes('model:fn-story'));
 assert.ok(published.response.headers.get('cache-tag')?.includes('model:fn-author'));
 await page('/handbook/missing',undefined,404);await page('/journal/missing',undefined,404);
 await page('/journal/test-story?_preview=1',undefined,401);
 const empty=await page('/?q=zzzzzzzzzzzz');assert.match(empty.html,/No stories matched/);assert.ok(empty.response.headers.get('cache-tag')?.includes('model:fn-story'));
 async function session(mode:'live'|'snapshot') {
  const created=await write('/v1/preview-sessions',{target:'astro',entry:'fn-story',mode});
  const response=await fetch(created.launch_url,{redirect:'manual'});assert.equal(response.status,303);
  assert.match(response.headers.get('set-cookie')!,/HttpOnly/);
  return {id:created.id,cookie:response.headers.get('set-cookie')!.split(';')[0]};
 }
 const live=await session('live'),frozen=await session('snapshot');
 for(const s of [live,frozen]){const p=await page('/journal/test-story',s.cookie);assert.match(p.html,/<h1[^>]*>First draft<\/h1>/);assert.match(p.html,/data-revision="2"/);assert.ok(!p.html.includes(s.cookie.split('=')[1]));}
 console.log('✓ Typed native collections, route lookups, safe render(), cache dependencies, and missing entries');
 browser=await chromium.launch({headless:true,...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE
  ? {executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE}
  : existsSync(chromium.executablePath()) ? {channel:'chromium'} : {channel:'chrome'})});
 const context=await browser.newContext();
 const [cookieName,...cookieValue]=live.cookie.split('=');
 await context.addCookies([{name:cookieName,value:cookieValue.join('='),url:origin,httpOnly:true,sameSite:'Lax'}]);
 const tab=await context.newPage();const errors:string[]=[];tab.on('pageerror',e=>errors.push(e.message));
 await tab.goto(origin+'/journal/test-story');
 await tab.getByRole('region',{name:'Supa CMS preview'}).waitFor();
 await tab.getByRole('status').filter({hasText:'Live · watching this page'}).waitFor();
 // Establish the dock's initial version before changing the content it watches.
 await tab.waitForResponse(r=>r.url().endsWith('/api/preview/version')&&r.ok());
 await write('/v1/entries/fn-story',{expected_revision:2,data:{...story,title:'Edited live draft'}},'put');
 await tab.getByRole('heading',{name:'Edited live draft',exact:true}).waitFor({timeout:15000});
 await tab.getByRole('button',{name:'Inspect',exact:true}).click();
 await tab.locator('.prose strong').click();
 assert.match(await tab.locator('#supacms-preview-dock .source').innerText(),/fn-story → \/body\/@body/);
 assert.deepEqual(errors,[]);
 const views=await Promise.all([page('/journal/test-story'),page('/journal/test-story',live.cookie),page('/journal/test-story',frozen.cookie)]);
 for(const [i,title] of ['Published story','Edited live draft','First draft'].entries())assert.match(views[i].html,new RegExp('<h1[^>]*>'+title+'</h1>'));
 await page('/',live.cookie);await page('/authors/test-author',live.cookie);await page('/handbook/preview',live.cookie);
 console.log('✓ Browser preview dock auto-refresh and field inspection; concurrent public/live/frozen isolation');
 await write('/v1/entries/fn-story/publish',{revision:3,expected_published_revision:1});
 assert.match((await page('/journal/test-story')).html,/<h1[^>]*>Edited live draft<\/h1>/);
 assert.match((await page('/journal/test-story',frozen.cookie)).html,/<h1[^>]*>First draft<\/h1>/);
 // Native schemas reject valid CMS data with a shape this renderer cannot accept.
 await write('/v1/entries/fn-story',{expected_revision:3,data:{...story,category:'Unsupported category'}},'put');
 await page('/journal/test-story',live.cookie,503);await page('/journal/test-story');
 await write('/v1/preview-sessions/'+live.id+'/revoke',{});
 await page('/journal/test-story',live.cookie,401);await page('/',live.cookie,401);
 const exit=await fetch(origin+'/api/preview/exit',{method:'POST',headers:{origin,cookie:frozen.cookie},redirect:'manual'});
 assert.equal(exit.status,303);assert.match(exit.headers.get('set-cookie')!,/Max-Age=0/);
 console.log('✓ Publishing appears without rebuild; frozen views stay pinned; invalid/revoked previews fail closed; exit works');
} finally {
 await browser?.close();
 if(site&&site.exitCode===null){site.kill('SIGTERM');await once(site,'exit');}
 if(server)await new Promise<void>(resolve=>server!.close(()=>resolve()));
 await db.close();
}
