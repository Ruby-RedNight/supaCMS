import {mcpGroups,mcpOperation} from '../src/mcp-groups.js';
import {readFile,writeFile} from 'node:fs/promises';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {InMemoryTransport} from '@modelcontextprotocol/sdk/inMemory.js';
import {createMcpServer} from '../src/mcp.js';
import type {SupaCMS} from '../src/sdk.js';
const spec=JSON.parse(await readFile(new URL('../openapi.json',import.meta.url),'utf8'));
const sdkTypes=await readFile(new URL('../packages/client/src/generated-api.ts',import.meta.url),'utf8');
async function names(profile:'full'|'editorial'){
 const server=createMcpServer(spec,{raw:async()=>({items:[]})} as unknown as Pick<SupaCMS,'raw'>,[],{profile});
 const client=new Client({name:'capability-inventory',version:'1'});const [a,b]=InMemoryTransport.createLinkedPair();
 try{
  await server.connect(a);await client.connect(b);
  const base=new Set((await client.listTools()).tools.map(t=>t.name));
  if(profile==='editorial')for(const group of Object.keys(mcpGroups)){
   await client.callTool({name:'discover_cms_tools',arguments:{group}});
   const loaded=new Set((await client.listTools()).tools.map(t=>t.name));
   for(const [path,methods] of Object.entries(spec.paths) as [string,any][])for(const method of Object.keys(methods)){
    const tool=mcpOperation(method,path);
    if(tool.group===group&&!loaded.has(tool.name))throw Error(`Group ${group} omits ${tool.name}`);
    if(tool.group!==group&&!base.has(tool.name)&&loaded.has(tool.name))throw Error(`Group ${group} leaked an inactive tool`);
   }
  }
  return base;
 }
 finally{await client.close();await server.close();}
}
const full=await names('full'),editorial=await names('editorial');
const rows:string[]=[];
for(const [path,methods] of Object.entries(spec.paths) as [string,any][]){
 for(const [method,op] of Object.entries(methods) as [string,any][]){
  if(!['get','post','put','patch','delete'].includes(method))continue;
  const tool=mcpOperation(method,path);
  if(!full.has(tool.name))throw Error(`Missing full MCP operation ${tool.name}`);
  if(!sdkTypes.includes(`"${path}":`))throw Error(`Missing SDK path ${path}`);
  const scope=op['x-required-scope']??(op.security?.length===0?'public':op.security?.some((s:any)=>s.previewToken)?'preview token':'authenticated');
  rows.push(`| ${tool.group} | \`${method.toUpperCase()} ${path}\` | \`${tool.name}\` | ${scope} | ${op.parameters.some((p:any)=>p.name==='Idempotency-Key')?'HTTP required; MCP optional':'—'} | ${editorial.has(tool.name)?'base':'load group'} |`);
 }
}
const output=`# Generated operation coverage\n\nRegenerate with \`npm run capabilities:generate\`; verify drift with \`npm run capabilities:check\`. Generated from OpenAPI and the actual connected MCP catalogs. Every row is available through HTTP, the generated SDK path surface, and full MCP. Scope is the declared minimum; model grants, ownership, field policies, preview scope and independent approval still apply. Generic tool visibility does not confer authority. Workflow validation, tests and remaining gaps are in [the baseline](AGENT-BASELINE.md).\n\n${rows.length} HTTP operations; ${full.size} full MCP tools and ${editorial.size} editorial tools with no models. Full MCP additionally generates one \`create_content_<model>\` tool per authorized model. MCP tools without an \`idempotency_key\` get a fresh key per call; supply one to make retries deterministic. The same catalog is served over stdio (\`@supacms/mcp\`) and stateless Streamable HTTP at \`/mcp?profile=editorial|full\`, where discovery returns full tool definitions to call directly. Both profiles include \`refresh_cms_schema\` and \`discover_cms_tools\`, MCP-only discovery operations. Editorial agents can load any group without restarting; selecting another replaces the extra group while preserving base tools. This inventory proves surface coverage, not successful agent completion.\n\n| Workflow | HTTP / SDK path | Full MCP tool | Authority | Idempotency key | Editorial |\n| --- | --- | --- | --- | --- | --- |\n${rows.join('\n')}\n`;
const target=new URL('../docs/OPERATION-COVERAGE.md',import.meta.url);
if(process.argv.includes('--check')){if(await readFile(target,'utf8')!==output)throw Error('Capability inventory drift; run npm run capabilities:generate');}
else await writeFile(target,output);
console.log(`Verified ${rows.length} operations; full=${full.size}, editorial=${editorial.size}`);
