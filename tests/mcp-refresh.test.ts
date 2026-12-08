import {test} from 'node:test';
import assert from 'node:assert/strict';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {InMemoryTransport} from '@modelcontextprotocol/sdk/inMemory.js';
import {ToolListChangedNotificationSchema} from '@modelcontextprotocol/sdk/types.js';
import {createMcpServer} from '../src/mcp.js';
import {SupaCMS,CMSApiError} from '../src/sdk.js';
import {connect,migrate} from '../src/db.js';
import {issueToken} from '../src/auth.js';
import {createApp} from '../src/app.js';
import {readFile} from 'node:fs/promises';
const schema={type:'object',properties:{title:{type:'string'}},required:['title']};
async function session(api:Pick<SupaCMS,'raw'>,spec:any,profile:'full'|'editorial'='full'){
 const server=createMcpServer(spec,api,[],{profile});
 const client=new Client({name:'refresh-test',version:'1'});
 let notifications=0;client.setNotificationHandler(ToolListChangedNotificationSchema,async()=>{notifications++;});
 const [a,b]=InMemoryTransport.createLinkedPair();await server.connect(a);await client.connect(b);
 return {server,client,notifications:()=>notifications,close:async()=>{await client.close();await server.close();}};
}
test('same MCP connection discovers new models, refreshes evolved schemas, and drops revoked grants',async()=>{
 const db=await connect();await migrate(db);
 const admin=await issueToken(db,'refresh-admin',['admin']);
 const scoped=await issueToken(db,'refresh-agent',['content:read','content:write']);
 const app=createApp(db,{rateLimit:0});const transport:typeof fetch=async(url,init)=>app.request(String(url),init);
 const sdk=new SupaCMS('http://cms',admin,transport),agentSdk=new SupaCMS('http://cms',scoped,transport);
 const spec=await(await app.request('/openapi.json')).json();const s=await session(sdk,spec),agent=await session(agentSdk,spec),compact=await session(agentSdk,spec,'editorial');
 try{
  const beforeGroup=await compact.client.callTool({name:'create_model',arguments:{body:{id:'forbidden_model',schema},idempotency_key:'forbidden-model'}});
  assert.equal((beforeGroup.structuredContent as any).error.code,'unknown_tool');
  const discovered=await compact.client.callTool({name:'discover_cms_tools',arguments:{group:'modeling'}});
  assert.notEqual(discovered.isError,true);
  assert.ok((await compact.client.listTools()).tools.some(t=>t.name==='create_model'));
  const permission=await compact.client.callTool({name:'create_model',arguments:{body:{id:'forbidden_model',schema},idempotency_key:'forbidden-model'}});
  assert.equal((permission.structuredContent as any).error.status,403);
  await assert.rejects(sdk.raw('get','/v1/models/forbidden_model/contract'),(e:any)=>e.status===404);
  await compact.client.callTool({name:'discover_cms_tools',arguments:{group:'assets'}});
  const assetTools=(await compact.client.listTools()).tools;
  assert.ok(assetTools.some(t=>t.name==='create_asset'));assert.ok(!assetTools.some(t=>t.name==='create_model'));
  assert.ok(assetTools.some(t=>t.name==='get_agent_context'));
  assert.equal(s.client.getServerCapabilities()?.tools?.listChanged,true);
  await s.client.listTools();const before=s.notifications();
  const created=await s.client.callTool({name:'create_model',arguments:{body:{id:'article',schema},idempotency_key:'refresh-model'}});
  assert.notEqual(created.isError,true);assert.ok(s.notifications()>before);
  const tool=(await agent.client.listTools()).tools.find(t=>t.name==='create_content_article')!;
  assert.equal(tool._meta?.version,1);const fingerprint=tool._meta?.schema_fingerprint;assert.match(String(fingerprint),/^[a-f0-9]{64}$/);
  const args={body:{id:'fresh-entry',data:{title:'Same session'}},idempotency_key:'fresh-entry'};
  assert.notEqual((await s.client.callTool({name:'create_content_article',arguments:args})).isError,true);
  await sdk.raw('post','/v1/models/article/versions',{body:{expected_version:1,schema:{...schema,properties:{...schema.properties,summary:{type:'string'}},required:['title','summary']}},idempotencyKey:'evolve'});
  const stale=await agent.client.callTool({name:'create_content_article',arguments:{...args,body:{...args.body,id:'stale'},idempotency_key:'stale'}});
  assert.equal((stale.structuredContent as any).error.code,'invalid_arguments');
  await assert.rejects(sdk.raw('get','/v1/entries/stale'),(e:any)=>e.status===404);
  const current=(await agent.client.listTools()).tools.find(t=>t.name==='create_content_article')!;
  assert.equal(current._meta?.version,2);assert.notEqual(current._meta?.schema_fingerprint,fingerprint);
  assert.notEqual((await agent.client.callTool({name:'create_content_article',arguments:{body:{id:'evolved',data:{title:'Current',summary:'Required now'}},idempotency_key:'evolved'}})).isError,true);
  await sdk.raw('post','/v1/models',{body:{id:'new_model',schema},idempotencyKey:'external-model'});
  // No list request between an external model creation and calling its tool.
  assert.notEqual((await agent.client.callTool({name:'create_content_new_model',arguments:{body:{id:'external-entry',data:{title:'New'}},idempotency_key:'external-entry'}})).isError,true);
  await db.query("UPDATE cms.credentials SET models=$1 WHERE id='refresh-agent'",[['new_model']]);
  const narrowed=await agent.client.listTools();assert.ok(!narrowed.tools.some(t=>t.name==='create_content_article'));
  assert.equal((await agent.client.callTool({name:'create_content_article',arguments:args})).isError,true);
  await db.query("UPDATE cms.credentials SET revoked=true WHERE id='refresh-agent'");
  const revoked=await agent.client.listTools();assert.ok(!revoked.tools.some(t=>t.name.startsWith('create_content_')));
  assert.equal((revoked._meta?.schema_refresh_error as any).status,401);
  const denied=await agent.client.callTool({name:'create_content_new_model',arguments:args});assert.equal((denied.structuredContent as any).error.status,401);
  await db.query("UPDATE cms.credentials SET revoked=false WHERE id='refresh-agent'");
  const recovered=await agent.client.callTool({name:'refresh_cms_schema',arguments:{}});
  assert.deepEqual((recovered.structuredContent as any).models.map((m:any)=>m.model),['new_model']);
 }finally{await s.close();await agent.close();await compact.close();await db.close();}
});
test('failed refresh clears stale schemas, recovers, and preserves successful mutation receipts',async()=>{
 const spec=JSON.parse(await readFile(new URL('../openapi.json',import.meta.url),'utf8'));
 let fail=false,writes=0;
 const api={raw:async(method:string,path:string)=>{
  if(path==='/v1/models'&&method==='get'){if(fail)throw new CMSApiError(503,'unavailable','Try later');return {items:[{id:'page',version:1,schema}]};}
  writes++;fail=true;return {id:'page',version:2};
 }};
 const s=await session(api as any,spec);
 try{
  assert.ok((await s.client.listTools()).tools.some(t=>t.name==='create_content_page'));
  fail=true;assert.equal((await s.client.callTool({name:'refresh_cms_schema',arguments:{}})).isError,true);
  assert.ok(!(await s.client.listTools()).tools.some(t=>t.name==='create_content_page'));
  assert.equal((await s.client.callTool({name:'create_content_page',arguments:{body:{id:'blocked',data:{title:'No'}},idempotency_key:'blocked'}})).isError,true);assert.equal(writes,0);
  fail=false;assert.ok((await s.client.listTools()).tools.some(t=>t.name==='create_content_page'));
  const result=await s.client.callTool({name:'create_model_version',arguments:{path:{id:'page'},body:{expected_version:1,schema},idempotency_key:'receipt'}});
  assert.notEqual(result.isError,true);assert.equal((result.structuredContent as any).version,2);assert.equal((result._meta?.schema_refresh_error as any).status,503);assert.equal(writes,1);
  fail=false;s.server.sendToolListChanged=async()=>{throw new Error('notification unavailable');};
  assert.notEqual((await s.client.callTool({name:'refresh_cms_schema',arguments:{}})).isError,true);
 }finally{await s.close();}
});
test('editorial refresh returns fingerprints without expanding its compact model catalog',async()=>{
 const spec=JSON.parse(await readFile(new URL('../openapi.json',import.meta.url),'utf8'));
 const s=await session({raw:async()=>({items:[{id:'page',version:1,schema}]})} as any,spec,'editorial');
 try{
  const tools=(await s.client.listTools()).tools;assert.ok(!tools.some(t=>t.name==='create_content_page'));
  const result=await s.client.callTool({name:'refresh_cms_schema',arguments:{}});assert.equal((result.structuredContent as any).models[0].version,1);
  assert.equal((result.structuredContent as any).model_tools,false);
 }finally{await s.close();}
});
test('concurrent discovery is serialized and denied schema reads retain generic tools',async()=>{
 const spec=JSON.parse(await readFile(new URL('../openapi.json',import.meta.url),'utf8'));
 let active=0,maximum=0,version=0,denied=false;
 const s=await session({raw:async()=>{
  active++;maximum=Math.max(maximum,active);
  try{await new Promise(resolve=>setImmediate(resolve));if(denied)throw new CMSApiError(403,'forbidden','Requires content:read');return {items:[{id:'page',version:++version,schema}]};}finally{active--;}
 }} as any,spec);
 try{
  const results=await Promise.all([s.client.listTools(),s.client.listTools()]);
  assert.equal(maximum,1);assert.equal(results[0].tools.find(t=>t.name==='create_content_page')?._meta?.version,1);assert.equal(results[1].tools.find(t=>t.name==='create_content_page')?._meta?.version,2);
  denied=true;const tools=await s.client.listTools();assert.ok(tools.tools.some(t=>t.name==='create_asset'));assert.ok(!tools.tools.some(t=>t.name==='create_content_page'));assert.equal((tools._meta?.schema_refresh_error as any).status,403);
 }finally{await s.close();}
});
test('editorial tools/list skips the model refresh while refresh_cms_schema and full profile still fetch',async()=>{
 const db=await connect();await migrate(db);
 const admin=await issueToken(db,'list-admin',['admin']);
 const app=createApp(db,{rateLimit:0});
 const modelReads:string[]=[];
 const transport:typeof fetch=async(url,init)=>{if(new URL(String(url)).pathname==='/v1/models'&&(init?.method??'GET')==='GET')modelReads.push(String(url));return app.request(String(url),init);};
 const sdk=new SupaCMS('http://cms',admin,transport);
 const spec=await(await app.request('/openapi.json')).json();
 const editorial=await session(sdk,spec,'editorial'),full=await session(sdk,spec,'full');
 try{
  await editorial.client.listTools();await editorial.client.listTools();
  assert.equal(modelReads.length,0);
  const refreshed=await editorial.client.callTool({name:'refresh_cms_schema',arguments:{}});
  assert.notEqual(refreshed.isError,true);assert.equal(modelReads.length,1);
  await full.client.listTools();assert.equal(modelReads.length,2);
 }finally{await editorial.close();await full.close();await db.close();}
});
