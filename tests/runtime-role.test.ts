import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {connect,migrate} from '../src/db.js';
import {issueToken} from '../src/auth.js';
import {createApp} from '../src/app.js';
test('the runtime role supports the API without DDL or cross-schema authority',async()=>{
 const db=await connect();try{await migrate(db);const token=await issueToken(db,'runtime-admin',['admin']);await db.exec(await readFile(new URL('../ops/runtime-role.sql',import.meta.url),'utf8'));await db.exec('CREATE TABLE public.owner_only(value text)');await db.exec('SET ROLE supacms_runtime');
  const app=createApp(db);const response=await app.request('/v1/models',{method:'POST',headers:{Authorization:`Bearer ${token}`,'Content-Type':'application/json','Idempotency-Key':'runtime-model'},body:JSON.stringify({id:'runtime-page',schema:{type:'object',properties:{title:{type:'string'}}}})});assert.equal(response.status,200,await response.text());
  for(const [path,body] of [['/v1/entries',{id:'runtime-entry',model:'runtime-page',data:{title:'Runtime'}}],['/v1/entries/runtime-entry/publish',{revision:1,expected_published_revision:null}]] as const){
   const r=await app.request(path,{method:'POST',headers:{Authorization:`Bearer ${token}`,'Content-Type':'application/json','Idempotency-Key':path},body:JSON.stringify(body)});assert.equal(r.status,200,await r.text());
  }
  assert.equal((await app.request('/v1/content-version')).status,200);
  await assert.rejects(db.exec('CREATE TABLE cms.forbidden(value text)'));await assert.rejects(db.exec('SELECT * FROM public.owner_only'));await assert.rejects(db.exec('UPDATE cms.model_versions SET schema=\'{}\''));
 }finally{await db.exec('RESET ROLE');await db.close();}
});
