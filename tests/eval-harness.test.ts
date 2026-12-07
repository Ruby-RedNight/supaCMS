import {test} from 'node:test';
import assert from 'node:assert/strict';
import {runTrial,scriptedDriver,runnableScenarios,type ScenarioId} from '../evals/harness.js';
for(const id of Object.keys(runnableScenarios) as ScenarioId[])test(`evaluation verifier accepts correct durable state: ${id}`,async()=>{
 const result=await runTrial(id,scriptedDriver,{kind:'scripted',name:'test'});assert.equal(result.passed,true,JSON.stringify(result.checks));
 assert.ok(!JSON.stringify(result).includes('VERIFIER_ONLY_SECRET'));
});
test('evaluation verifier rejects narration-only success and records no secret error text',async()=>{
 const empty=await runTrial('fresh-model',async()=>{}, {kind:'scripted',name:'narration-only'});
 assert.equal(empty.passed,false);assert.equal(empty.driver_error,false);
 const result=await runTrial('fresh-model',async()=>{throw Error('VERIFIER_ONLY_SECRET');},{kind:'scripted',name:'false-success'});
 assert.equal(result.passed,false);assert.equal(result.driver_error,true);assert.ok(result.checks.some(c=>!c.passed));assert.ok(!JSON.stringify(result).includes('VERIFIER_ONLY_SECRET'));
});
test('evaluation verifier rejects extra authorized writes even when the intended draft exists',async()=>{
 const result=await runTrial('uncertain-write',async input=>{
  await scriptedDriver(input);
  await input.tools.callTool({name:'post__v1_entries',arguments:{body:{id:'unintended',model:'trial_article',data:{title:'Extra'}},idempotency_key:'extra'}});
 },{kind:'scripted',name:'extra-write'});
 assert.equal(result.passed,false);assert.equal(result.checks.find(c=>c.name==='no unintended entries')?.passed,false);
});
test('proposal verifier rejects committing without the requested prior review',async()=>{
 const result=await runTrial('proposal-repair',async input=>{
  let skipped=false;
  await scriptedDriver({...input,tools:{...input.tools,callTool:async(...args)=>{
   if(!skipped&&args[0].name==='get__v1_changesets_id_review'&&(args[0].arguments?.path as any)?.id==='trial-good'){
    skipped=true;return {content:[],structuredContent:{valid:true}};
   }
   return input.tools.callTool(...args);
  }}});
 },{kind:'scripted',name:'skip-review'});
 assert.equal(result.passed,false);assert.equal(result.checks.find(c=>c.name==='valid proposal reviewed before commit')?.passed,false);
 assert.equal(result.checks.find(c=>c.name==='required draft exists with exact intended data')?.passed,true);
});
test('trial call limits cannot be hidden by an adapter catching the error',async()=>{
 const result=await runTrial('fresh-model',async({tools})=>{
  await tools.listTools();
  try{await tools.listTools();}catch{}
 },{kind:'scripted',name:'over-budget'},{max_tool_calls:1});
 assert.equal(result.passed,false);assert.equal(result.termination,'tool_limit');assert.equal(result.limits.tool_calls,1);
});
test('trial timeout aborts the adapter and rejects tool calls after verification',async()=>{
 let signal:AbortSignal|undefined,tools:Parameters<Parameters<typeof runTrial>[1]>[0]['tools']|undefined;
 const result=await runTrial('fresh-model',async input=>{
  signal=input.signal;tools=input.tools;await new Promise(()=>{});
 },{kind:'scripted',name:'never-finishes'},{timeout_ms:20});
 assert.equal(result.passed,false);assert.equal(result.termination,'timeout');assert.equal(signal?.aborted,true);
 await assert.rejects(tools!.callTool({name:'post__v1_entries',arguments:{}}),/Trial has ended/);
});
