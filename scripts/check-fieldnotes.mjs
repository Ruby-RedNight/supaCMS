import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
const origin='http://127.0.0.1:4321';
let entry;
async function action(action,extra={}){const r=await fetch(origin+'/api/workshop/action',{method:'POST',headers:{origin,'content-type':'application/json'},body:JSON.stringify({action,entry,requestKey:randomUUID(),...extra})});const p=await r.json();assert.equal(r.status,200,action+': '+JSON.stringify(p));console.log('✓ '+action);return p.result;}
async function page(path,cookie,expected=200){const r=await fetch(origin+path,{headers:cookie?{cookie}:{},redirect:'manual'});assert.equal(r.status,expected,path);return r.text();}
for(const path of ['/','/workshop','/handbook','/handbook/preview','/coverage','/journal/the-quiet-craft','/authors/mara'])await page(path);
assert.equal((await fetch(origin+'/api/workshop/action',{method:'POST',headers:{origin:'https://foreign.test','content-type':'application/json'},body:'{}'})).status,403);
assert.equal((await fetch(origin+'/api/preview/context')).status,401);
await page('/journal/the-quiet-craft?_preview=1',null,401);
for(const a of ['identity','auth','mcp','permission','schema','types','components','observability','events','webhooks','audit','version','schedules','releases','changesets','credentials','preview-sessions','singleton','model-versions','patch-model'])await action(a);
const approvalRequired=(await action('policy')).require_approval;
const policyCheck=await action('delivery-policy');assert.equal(policyCheck.anonymous.status,401);assert.equal(policyCheck.authorized.status,200);
await action('query',{query:{model:'fn-story',limit:2},perspective:'published'});
await action('locale',{locale:'fr'});
const draft=await action('new');entry=draft.id;
const saved=await action('save',{expected_revision:draft.revision,data:{title:'  Integration fieldnote  ',summary:'A real draft for integration checks.'}});assert.equal(saved.data.title,'Integration fieldnote');
assert.equal(saved.status,'draft');assert.ok((await action('diff')).changes.some(c=>c.path==='/title'));
async function session(mode){const p=await action('preview',{mode});const r=await fetch(p.launch_url,{redirect:'manual'});assert.equal(r.status,303);assert.match(r.headers.get('set-cookie'),/HttpOnly/);return r.headers.get('set-cookie').split(';')[0];}
const live=await session('live'),frozen=await session('snapshot');
assert.match(await page(saved.data.route,live),/Integration fieldnote/);
await page(saved.data.route,null,404);
const version=async cookie=>{const r=await fetch(origin+'/api/preview/version',{method:'POST',headers:{origin,cookie,'content-type':'application/json'},body:JSON.stringify({entries:[entry]})});assert.equal(r.status,200);return r.json();};
const before=await version(live);const next=await action('save',{expected_revision:saved.revision,data:{title:'Changed live fieldnote'}});const after=await version(live);assert.notDeepEqual(before,after);
assert.match(await page(saved.data.route,live),/Changed live fieldnote/);assert.doesNotMatch(await page(saved.data.route,frozen),/Changed live fieldnote/);
await action('history');await action('references');
const form=new FormData();form.set('file',new File(['Fieldnotes integration attachment\n'],'integration.txt',{type:'text/plain'}));const upload=await fetch(origin+'/api/workshop/upload',{method:'POST',headers:{origin},body:form});const uploaded=await upload.json();assert.equal(upload.status,200,JSON.stringify(uploaded));const asset=uploaded.result.id;console.log('✓ Supabase Storage upload');
await action('save',{expected_revision:next.revision,data:{attachment:asset}});
for(const a of ['assets','asset-usage','asset-family','duplicates','abandon'])await action(a,{asset});
const release=(await action('stage',{entries:[entry]})).id;
await action('readiness',{release});await action('approve',{release});
await action('schedule',{release,scheduled_for:new Date(Date.now()+3600000).toISOString()});await action('cancel',{release});await action('publish',{release});
assert.match(await page(saved.data.route),/Changed live fieldnote/);
await action('expiration',{release,scheduled_for:new Date(Date.now()+3600000).toISOString()});await action('cancel-expiration',{release});
const scratch=await action('scratch');
await action('archive',{entry:scratch.id});await action('archives');await action('unarchive',{entry:scratch.id});
const migration=await action('migrate',{entry:scratch.id});await action('review-change',{changeset:migration.id});await action('commit-change',{changeset:migration.id});
await action('export');const imported=await action('import');await action('review-change',{changeset:imported.id});
assert.equal((await action('reject-change',{changeset:imported.id,reason:'Integration check'})).state,'rejected');
for (const operation of ['stage-experiment', 'unpublish-entry']) {
 const response = await fetch(origin+'/api/workshop/action', {
  method:'POST', headers:{origin,'content-type':'application/json'},
  body:JSON.stringify({action:operation,entry,target:entry,requestKey:randomUUID()}),
 });
 assert.equal(response.status,422);
 assert.match((await response.json()).error.message,/scratch experiment/);
}
assert.equal((await action('load')).status,'published');
const scratchRelease=(await action('stage-experiment',{target:scratch.id})).id;await action('approve',{release:scratchRelease});await action('publish',{release:scratchRelease});
if(approvalRequired)await action('unpublish',{release:scratchRelease});
else assert.equal((await action('unpublish-entry',{target:scratch.id})).status,'draft');
await action('unpublish',{release});await page(saved.data.route,null,404);
const exit=await fetch(origin+'/api/preview/exit',{method:'POST',headers:{origin,cookie:live},redirect:'manual'});assert.equal(exit.status,303);assert.match(exit.headers.get('set-cookie'),/Max-Age=0/);
console.log('All Fieldnotes HTTP integration checks passed. Test story remains unpublished: '+entry);
