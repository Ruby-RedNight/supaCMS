import {mkdirSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
const root=fileURLToPath(new URL('../',import.meta.url));
mkdirSync(new URL('../dist/',import.meta.url),{recursive:true});
const result=spawnSync(process.platform==='win32'?'npm.cmd':'npm',['pack','./packages/client','--pack-destination','./dist'],{cwd:root,stdio:'inherit'});
if(result.error)throw result.error;
process.exitCode=result.status??1;
