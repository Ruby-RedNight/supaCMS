import {spawn} from 'node:child_process';
import {mkdirSync,openSync,closeSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {resolve} from 'node:path';
const root=fileURLToPath(new URL('../',import.meta.url));
const logs=resolve(root,'.local-logs');mkdirSync(logs,{recursive:true,mode:0o700});
async function healthy(url){try{return (await fetch(url,{signal:AbortSignal.timeout(2000)})).ok;}catch{return false;}}
async function launch(name,url,cmd,args,cwd=root){if(await healthy(url)){console.log(`${name}: ${url} (already running)`);return;}const fd=openSync(resolve(logs,name+'.log'),'a',0o600);const child=spawn(cmd,args,{cwd,detached:true,stdio:['ignore',fd,fd]});closeSync(fd);child.unref();let error;child.on('error',e=>{error=e;});for(let i=0;i<40;i++){if(error)throw error;if(await healthy(url)){console.log(`${name}: ${url}`);return;}await new Promise(r=>setTimeout(r,500));}throw Error(`${name} did not start. See .local-logs/${name}.log; an unhealthy existing listener may need a restart.`);}
await launch('cms','http://127.0.0.1:4310/health',process.execPath,['--import','tsx','scripts/dogfood-server.ts']);
await launch('preview-lab','http://127.0.0.1:4311',process.execPath,['--import','tsx','scripts/demo.ts']);
await launch('website','http://localhost:3000','npm',['run','dev','--','--host','localhost','--port','3000'],resolve(root,'../supacms-site'));
await launch('fieldnotes','http://127.0.0.1:4321/workshop','npm',['run','dev'],resolve(root,'examples/fieldnotes'));
console.log('Open http://127.0.0.1:4321/workshop for the Astro editor and preview demo.');
