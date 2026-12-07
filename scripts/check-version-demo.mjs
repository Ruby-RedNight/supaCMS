import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
const origin='http://127.0.0.1:4321',entry='fn-versions';
async function action(action,extra={},status=200){const r=await fetch(origin+'/api/workshop/action',{method:'POST',headers:{origin,'content-type':'application/json'},body:JSON.stringify({action,entry,requestKey:randomUUID(),...extra})});const b=await r.json();assert.equal(r.status,status,JSON.stringify(b));return b.result;}
const before=await action('load'),versions=await action('versions');assert.ok(versions.items.length>=3);
const cookies=[];
for(const revision of [1,2,3]){const expected=versions.items.find(v=>v.revision===revision);const preview=await action('preview-revision',{revision});const exchange=await fetch(preview.launch_url,{redirect:'manual'});assert.equal(exchange.status,303);const cookie=exchange.headers.get('set-cookie').split(';')[0];cookies.push(cookie);const r=await fetch(exchange.headers.get('location'),{headers:{cookie}});assert.equal(r.status,200);const html=await r.text();assert.ok(html.includes(expected.title));assert.ok(html.includes('data-revision="'+revision+'"'));console.log('✓ Frozen revision '+revision+' renders its own story');}
const after=await action('load');assert.equal(after.revision,before.revision);assert.equal(after.published_revision,before.published_revision);assert.deepEqual(after.data,before.data);
const publicPage=await fetch(origin+before.data.route);assert.ok((await publicPage.text()).includes(versions.items.find(v=>v.revision===before.published_revision).title));
await action('preview-revision',{revision:0},422);await action('preview-revision',{revision:999999},404);
const live=await action('preview',{mode:'live'});assert.equal(live.mode,'live');
console.log('✓ Switching versions leaves draft/publication untouched; invalid revisions rejected; live mode available');
