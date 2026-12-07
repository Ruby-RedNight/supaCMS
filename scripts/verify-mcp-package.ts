import assert from 'node:assert/strict';
import {mkdtemp,writeFile,readFile,rm,lstat} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {serve} from '@hono/node-server';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StdioClientTransport} from '@modelcontextprotocol/sdk/client/stdio.js';
import {connect,migrate} from '../src/db.js';
import {createApp} from '../src/app.js';
import {issueToken} from '../src/auth.js';
import {SupaCMS} from '../src/sdk.js';

const root=fileURLToPath(new URL('../',import.meta.url));
const pkg=JSON.parse(await readFile(new URL('../packages/mcp/package.json',import.meta.url),'utf8'));
const artifact=process.argv[2]??join(root,'dist',`supacms-mcp-${pkg.version}.tgz`);
const work=await mkdtemp(join(tmpdir(),'supacms-mcp-consumer-'));
// Explicit environment allowlist: no inherited project credentials, NODE_OPTIONS or API target.
const env:Record<string,string>={};
for(const name of ['PATH','HOME','SystemRoot','TMPDIR','TEMP','TMP'])if(process.env[name])env[name]=process.env[name]!;
const npm=process.platform==='win32'?'npm.cmd':'npm';
function run(command:string,args:string[],environment=env){
 return new Promise<{code:number|null;stdout:string;stderr:string}>((resolve,reject)=>{
  const child=spawn(command,args,{cwd:work,env:environment,stdio:['ignore','pipe','pipe']});let stdout='',stderr='';
  const timer=setTimeout(()=>{child.kill('SIGKILL');},90000);
  child.stdout.on('data',data=>{stdout+=data;});child.stderr.on('data',data=>{stderr+=data;});
  child.on('error',error=>{clearTimeout(timer);reject(error);});
  child.on('close',code=>{clearTimeout(timer);resolve({code,stdout,stderr});});
 });
}
const db=await connect();let http:ReturnType<typeof serve>|undefined;
let client:Client|undefined,transport:StdioClientTransport|undefined;
try{
 await writeFile(join(work,'package.json'),JSON.stringify({name:'mcp-clean-consumer',version:'1.0.0',private:true}));
 const installed=await run(npm,['install','--prefer-offline','--ignore-scripts','--no-audit','--no-fund',artifact]);
 assert.equal(installed.code,0,'Clean installation failed: '+installed.stderr);
 const packageDir=join(work,'node_modules','@supacms','mcp');
 assert.equal((await lstat(packageDir)).isSymbolicLink(),false,'Must be an installed artifact, not a source symlink');
 const bin=join(work,'node_modules','.bin',process.platform==='win32'?'supacms-mcp.cmd':'supacms-mcp');
 const cli=join(packageDir,pkg.bin['supacms-mcp']);
 await writeFile(join(work,'.env'),'CMS_URL=http://should-not-be-used.invalid\nCMS_TOKEN=must-not-be-loaded\n');
 const missing=await run(process.execPath,[cli]);assert.equal(missing.code,1);assert.equal(missing.stdout,'');assert.match(missing.stderr,/Set CMS_URL/);
 const invalid=await run(process.execPath,[cli],{...env,CMS_URL:'https://cms.invalid',CMS_TOKEN:'secret-marker',CMS_MCP_PROFILE:'typo'});
 assert.equal(invalid.code,1);assert.equal(invalid.stdout,'');assert.ok(!invalid.stderr.includes('secret-marker'));assert.match(invalid.stderr,/CMS_MCP_PROFILE must/);
 const malformed=await run(process.execPath,[cli],{...env,CMS_URL:'https://secret-marker:password@cms.invalid',CMS_TOKEN:'secret-marker'});
 assert.equal(malformed.code,1);assert.ok(!malformed.stderr.includes('secret-marker'));
 await migrate(db);const app=createApp(db,{rateLimit:0});
 http=serve({fetch:app.fetch,hostname:'127.0.0.1',port:0});await once(http,'listening');
 const url='http://127.0.0.1:'+(http.address() as {port:number}).port;
 const admin=await issueToken(db,'package-admin',['admin']);
 const scoped=await issueToken(db,'package-drafter',['content:read','content:write'],['package_article']);
 const api=new SupaCMS(url,admin);
 async function open(token:string){
  transport=new StdioClientTransport({command:process.platform==='win32'?process.execPath:bin,args:process.platform==='win32'?[cli]:[],cwd:work,env:{...env,CMS_URL:url,CMS_TOKEN:token},stderr:'pipe'});
  let errors='';transport.stderr?.on('data',data=>{errors+=data;});
  client=new Client({name:'clean-package-consumer',version:'1'});await client.connect(transport);
  return ()=>errors;
 }
 const errors=await open(admin);
 assert.equal((await client!.listTools()).tools.length,26);
 assert.notEqual((await client!.callTool({name:'discover_cms_tools',arguments:{group:'modeling'}})).isError,true);
 assert.ok((await client!.listTools()).tools.some(t=>t.name==='post__v1_models'));
 const model=await client!.callTool({name:'post__v1_models',arguments:{body:{id:'package_article',schema:{type:'object',properties:{title:{type:'string'}},required:['title']}},idempotency_key:'package-model'}});
 assert.notEqual(model.isError,true);
 const refresh=await client!.callTool({name:'refresh_cms_schema',arguments:{}});assert.equal((refresh.structuredContent as any).models[0].model,'package_article');
 await client!.callTool({name:'discover_cms_tools',arguments:{group:'editing'}});
 const draft=await client!.callTool({name:'post__v1_entries',arguments:{body:{id:'package-entry',model:'package_article',data:{title:'Installed package'}},idempotency_key:'package-entry'}});
 assert.notEqual(draft.isError,true);assert.equal((await api.raw('get','/v1/entries/package-entry')).data.title,'Installed package');
 await assert.rejects(api.raw('get','/v1/content/package-entry',{token:null}),(e:any)=>e.status===404);
 assert.equal(errors(),'');await client!.close();client=undefined;
 const scopedErrors=await open(scoped);
 await client!.callTool({name:'discover_cms_tools',arguments:{group:'modeling'}});
 const forbidden=await client!.callTool({name:'post__v1_models',arguments:{body:{id:'forbidden_model',schema:{type:'object'}},idempotency_key:'forbidden'}});
 assert.equal((forbidden.structuredContent as any).error.status,403);assert.equal(scopedErrors(),'');
 console.log('Clean artifact install and real stdio passed: configuration, group discovery, model refresh, draft state, public isolation and grant enforcement.');
}finally{
 await client?.close();await transport?.close();
 if(http)await new Promise<void>((resolve,reject)=>http!.close(error=>error?reject(error):resolve()));
 await db.close();await rm(work,{recursive:true,force:true});
}
