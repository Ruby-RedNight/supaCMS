import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp,readFile,rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { connect } from '../src/db.js';
import { createApp } from '../src/app.js';
import { issueToken } from '../src/auth.js';

test('website export uses real published revisions and preserves intervening drafts',async()=>{
 const root=await mkdtemp(join(tmpdir(),'supacms-export-test-')),data=join(root,'db'),output=join(root,'site');
 const run=()=>promisify(execFile)(process.execPath,['--import','tsx',fileURLToPath(new URL('../scripts/export-site.ts',import.meta.url)),output],{env:{...process.env,CMS_DEMO_DATA_DIR:data},cwd:fileURLToPath(new URL('../',import.meta.url))});
 const read=async()=>JSON.parse(await readFile(join(output,'content/published.json'),'utf8'));
 try{
  await run();const first=await read();assert.equal(first.records.length,5);
  const original=first.records.find((r:any)=>r.entry_id==='agents-need-contracts');
  const db=await connect(undefined,data);
  try{
   const token=await issueToken(db,'export-test',['admin']);const app=createApp(db);
   const response=await app.request('/v1/entries/agents-need-contracts',{method:'PUT',headers:{Authorization:`Bearer ${token}`,'Content-Type':'application/json','Idempotency-Key':'draft-change'},body:JSON.stringify({expected_revision:original.revision,data:{...original.data,title:'This is a private draft'}})});
   assert.equal(response.status,200);
  }finally{await db.close();}
  await run();const second=await read();assert.equal(second.records.find((r:any)=>r.entry_id===original.entry_id).data.title,original.data.title);
  const reopened=await connect(undefined,data);
  try{const draft=(await reopened.query("SELECT data FROM cms.revisions WHERE entry_id='agents-need-contracts' AND revision=$1",[original.revision+1])).rows[0];assert.equal(draft.data.title,'This is a private draft');}finally{await reopened.close();}
  assert.ok(!JSON.stringify(second).includes('token_hash'));assert.ok(!JSON.stringify(second).includes('This is a private draft'));
 }finally{await rm(root,{recursive:true,force:true});}
});
