import {readFile} from 'node:fs/promises';
const corpus=JSON.parse(await readFile(new URL('../evals/agent-scenarios.json',import.meta.url),'utf8'));
const ids=new Set<string>();
if(corpus.scenarios.length<12)throw Error('Expected at least 12 agent scenarios');
for(const scenario of corpus.scenarios){
 if(ids.has(scenario.id))throw Error(`Duplicate scenario ${scenario.id}`);ids.add(scenario.id);
 for(const field of ['prompt','fixture','authority','expected_state','prohibited_side_effects'])if(!scenario[field]?.length)throw Error(`Missing ${field} in ${scenario.id}`);
 const source=await readFile(new URL('../'+scenario.evidence.file,import.meta.url),'utf8');
 if(scenario.evidence.test&&!source.includes(scenario.evidence.test))throw Error(`Missing verifier test for ${scenario.id}`);
}
console.log(`Validated ${ids.size} scenario specifications and evidence references. No actual agent trials executed.`);
