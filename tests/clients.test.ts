import { before,after,test } from 'node:test';
import assert from 'node:assert/strict';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { SupaCMS,CMSApiError } from '../src/sdk.js';
import { createMcpServer } from '../src/mcp.js';
import { connect,migrate,type Database } from '../src/db.js';
import { issueToken } from '../src/auth.js';
import { createApp } from '../src/app.js';
let db:Database,app:ReturnType<typeof createApp>,sdk:SupaCMS,client:Client,server:ReturnType<typeof createMcpServer>,token:string;
const schema={type:'object',properties:{title:{type:'string'}},required:['title']};
before(async()=>{
 db=await connect();await migrate(db);token=await issueToken(db,'admin',['admin']);const scoped=await issueToken(db,'agent',['content:read','content:write'],['page']);app=createApp(db);
 const transport:typeof fetch=async(url,init)=>app.request(String(url),init);
 sdk=new SupaCMS('http://cms.local',token,transport);
 await sdk.request('post','/v1/models',{body:{id:'page',schema},idempotencyKey:'sdk-model'});
 server=createMcpServer(await(await app.request('/openapi.json')).json(),new SupaCMS('http://cms.local',scoped,transport));
 client=new Client({name:'test-agent',version:'1.0.0'});const [a,b]=InMemoryTransport.createLinkedPair();await server.connect(a);await client.connect(b);
});
after(async()=>{await client.close();await server.close();await db.close();});
test('typed SDK creates, reads and retries with explicit idempotency keys',async()=>{
 const options={body:{id:'sdk-entry',model:'page',data:{title:'SDK'}},idempotencyKey:'sdk-entry'};
 const first=await sdk.request('post','/v1/entries',options);const again=await sdk.request('post','/v1/entries',options);assert.deepEqual(first,again);
 const read=await sdk.request('get','/v1/entries/{id}',{path:{id:'sdk-entry'}});assert.equal(read.revision,1);
});
test('SDK exposes machine-readable status, code and validation details',async()=>{
 await assert.rejects(sdk.request('put','/v1/entries/{id}',{path:{id:'sdk-entry'},body:{expected_revision:1,data:{title:123}},idempotencyKey:'sdk-invalid'}),(error:any)=>error instanceof CMSApiError&&error.status===422&&error.code==='validation_failed'&&Array.isArray(error.details));
});
test('SDK public reads can explicitly omit management credentials',async()=>{
 await sdk.request('post','/v1/entries/{id}/publish',{path:{id:'sdk-entry'},body:{revision:1,expected_published_revision:null},idempotencyKey:'sdk-publish'});
 assert.equal((await sdk.request('get','/v1/content/{id}',{path:{id:'sdk-entry'},token:null})).revision,1);
 await assert.rejects(sdk.request('get','/v1/me',{token:null}),(e:any)=>e.status===401);
});
test('SDK encodes query parameters and preserves the configured base path',async()=>{
 let seen:URL|undefined,headers:Headers|undefined;
 const recording=new SupaCMS('https://cms.example/api','secret',async(url,init)=>{seen=new URL(String(url));headers=new Headers(init?.headers);assert.equal(init?.redirect,'error');return Response.json({items:[],next_cursor:null});});
 await recording.request('get','/v1/content',{query:{model:'page',after:'some value',limit:2},token:null});
 assert.equal(seen?.pathname,'/api/v1/content');assert.equal(seen?.searchParams.get('after'),'some value');assert.equal(headers?.has('Authorization'),false);
});
for(const path of ['https://evil.example/v1/entries','//evil.example/v1/entries','/v1/../credentials','/v1/entries?redirect=evil','/v1/entries\\evil'])test(`SDK rejects credential redirection through ${path}`,async()=>{
 const safe=new SupaCMS('https://cms.example','secret',async()=>{throw Error('Network must not run');});await assert.rejects(safe.raw('get',path));
});
test('SDK rejects path traversal parameter values',async()=>{
 for(const id of ['..','.','a/b','a\\b',''])await assert.rejects(sdk.request('get','/v1/entries/{id}',{path:{id}}));
});
test('SDK treats non-JSON server responses as structured transport failures',async()=>{
 const bad=new SupaCMS('https://cms.example',undefined,async()=>new Response('gateway unavailable',{status:502}));await assert.rejects(bad.request('get','/v1/me',{}),(e:any)=>e.code==='invalid_response'&&e.status===502);
});
test('MCP discovers the full contract with write preconditions and scope descriptions',async()=>{
 const tools=(await client.listTools()).tools;
 assert.ok(tools.length>40);const create=tools.find(t=>t.name==='create_entry')!;assert.ok(create.inputSchema.properties?.idempotency_key);assert.ok(!create.inputSchema.required?.includes('idempotency_key'));assert.match(create.description!,/content:write/);
 assert.ok(tools.some(t=>t.name==='schedule_release_expiration'));assert.ok(tools.some(t=>t.name==='finalize_asset'));
 assert.equal(tools.find(t=>t.name==='get_entry')?.annotations?.readOnlyHint,true);
});
test('MCP creates structured content and idempotent retries do not create revisions',async()=>{
 const args={body:{id:'mcp-entry',model:'page',data:{title:'Agent content'}},idempotency_key:'mcp-create'};
 const result=await client.callTool({name:'create_entry',arguments:args});assert.ok(!result.isError);assert.equal((result.structuredContent as any).revision,1);
 const again=await client.callTool({name:'create_entry',arguments:args});assert.deepEqual(again.structuredContent,result.structuredContent);
});
test('MCP reports API permission errors and cannot publish with a drafting token',async()=>{
 const result=await client.callTool({name:'publish_entry',arguments:{path:{id:'mcp-entry'},body:{revision:1,expected_published_revision:null},idempotency_key:'mcp-publish'}});
 assert.equal(result.isError,true);assert.equal((result.structuredContent as any).error.code,'forbidden');
});
test('MCP rejects malformed idempotency keys and unexpected arguments before calling API',async()=>{
 const body={id:'mcp-bad',model:'page',data:{title:'Bad'}};
 for(const args of [{body,idempotency_key:''},{body,idempotency_key:' padded'},{body,idempotency_key:'trailing '},{body,idempotency_key:'caf\u00e9'},{body,idempotency_key:'line\nbreak'},{body,idempotency_key:'k'.repeat(121)},{body,idempotency_key:'bad',url:'https://evil.example'}]){
  const result=await client.callTool({name:'create_entry',arguments:args});assert.equal(result.isError,true);assert.equal((result.structuredContent as any).error.code,'invalid_arguments');
 }
 await assert.rejects(sdk.raw('get','/v1/entries/mcp-bad'),(e:any)=>e.status===404);
});
test('MCP generates a fresh idempotency key per call when one is omitted',async()=>{
 const body={model:'page',data:{title:'Generated key'}};
 const first=await client.callTool({name:'create_entry',arguments:{body}});const second=await client.callTool({name:'create_entry',arguments:{body}});
 assert.notEqual(first.isError,true);assert.notEqual(second.isError,true);assert.notEqual((first.structuredContent as any).id,(second.structuredContent as any).id);
 const explicit={body:{id:'mcp-keyed',model:'page',data:{title:'Keyed'}},idempotency_key:'k'.repeat(120)};
 assert.deepEqual((await client.callTool({name:'create_entry',arguments:explicit})).structuredContent,(await client.callTool({name:'create_entry',arguments:explicit})).structuredContent);
});
test('MCP returns a structured unknown tool error',async()=>{
 const result=await client.callTool({name:'unknown_cms_tool',arguments:{}});assert.equal(result.isError,true);assert.equal((result.structuredContent as any).error.code,'unknown_tool');
});
// These compile-only checks guard the generated request surface as the API grows.
function typingOnly(){
 // @ts-expect-error write must include its documented body
 sdk.request('post','/v1/entries',{idempotencyKey:'x'});
 // @ts-expect-error mutation requires a stable idempotency key
 sdk.request('post','/v1/entries',{body:{id:'x',model:'page',data:{}}});
 // @ts-expect-error path params are mandatory
 sdk.request('get','/v1/entries/{id}',{});
 // @ts-expect-error unknown method for this route
 sdk.request('put','/v1/me',{});
}
test('model-derived MCP tools reject bad data before invoking the API',async()=>{
 const typedServer=createMcpServer(await(await app.request('/openapi.json')).json(),sdk,[{model_id:'page',version:1,schema}]);const typedClient=new Client({name:'model-agent',version:'1'});const [a,b]=InMemoryTransport.createLinkedPair();await typedServer.connect(a);await typedClient.connect(b);
 try{const tools=await typedClient.listTools();assert.ok(tools.tools.some(t=>t.name==='create_content_page'));const bad=await typedClient.callTool({name:'create_content_page',arguments:{body:{id:'typed-bad',data:{title:42}},idempotency_key:'typed-bad'}});assert.equal(bad.isError,true);const good=await typedClient.callTool({name:'create_content_page',arguments:{body:{id:'typed-good',data:{title:'Typed'}},idempotency_key:'typed-good'}});assert.notEqual(good.isError,true);assert.equal((await sdk.raw('get','/v1/entries/typed-good')).data.title,'Typed');}finally{await typedClient.close();await typedServer.close();}
});
