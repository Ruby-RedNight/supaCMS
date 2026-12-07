import {createHash} from 'node:crypto';
import {mkdir,writeFile,readFile} from 'node:fs/promises';
import {runTrial,runnableScenarios,scriptedDriver,type ScenarioId} from '../evals/harness.js';
const harnessSha256=createHash('sha256').update(await readFile(new URL('../evals/harness.ts',import.meta.url))).digest('hex');
const trials=[];
for(const id of Object.keys(runnableScenarios) as ScenarioId[]){
 const result=await runTrial(id,scriptedDriver,{kind:'scripted',name:'deterministic-mcp-driver-v1'});trials.push(result);
 console.log(`${result.passed?'PASS':'FAIL'} ${id}: ${result.checks.filter(c=>c.passed).length}/${result.checks.length} state/trace checks`);
}
const directory=new URL('../dist/evals/',import.meta.url);await mkdir(directory,{recursive:true});
await writeFile(new URL('local-baseline.json',directory),JSON.stringify({generated_at:new Date().toISOString(),kind:'scripted protocol baseline; not actual agent trials',harness_sha256:harnessSha256,runtime:process.version,profile:'editorial',cost:null,trials},null,2)+'\n');
console.log('Saved dist/evals/local-baseline.json. Actual-agent success rate and costs remain unmeasured.');
if(trials.some(t=>!t.passed))process.exitCode=1;
