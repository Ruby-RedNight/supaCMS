import { mkdir,writeFile,readFile,unlink } from 'node:fs/promises';
import { resolve } from 'node:path';
import { connect,migrate } from '../src/db.js';
import { createApp } from '../src/app.js';
import { issueToken,hash,secret } from '../src/auth.js';

// This is a client of the CMS, not a parallel content implementation. Seed only
// missing records, then export the public API. Existing editorial changes survive.
const output=resolve(process.argv[2]??'../supacms-site');
const directory=resolve(process.env.CMS_DEMO_DATA_DIR??'.showcase-data');
const db=await connect(undefined,directory);
try {
 await migrate(db);
 let token:string;
 const credential=(await db.query("SELECT id FROM cms.credentials WHERE id='site-builder'")).rows[0];
 if(credential){token=secret();await db.query("UPDATE cms.credentials SET token_hash=$1,revoked=false WHERE id='site-builder'",[hash(token)]);}
 else token=await issueToken(db,'site-builder',['admin']);
 const app=createApp(db);let sequence=0;
 const request=async(method:string,path:string,body?:unknown,publicRead=false)=>{
  const response=await app.request(path,{method,headers:{...(publicRead?{}:{Authorization:`Bearer ${token}`}),...(body===undefined?{}:{'Content-Type':'application/json','Idempotency-Key':`site-${Date.now()}-${++sequence}`})},...(body===undefined?{}:{body:JSON.stringify(body)})});
  const data=await response.json() as any;if(!response.ok)throw new Error(`${method} ${path}: ${JSON.stringify(data)}`);return data;
 };
 const seeds=JSON.parse(await readFile(new URL('../fixtures/fieldnotes.json',import.meta.url),'utf8'));
 const models=await request('GET','/v1/models');
 for(const model of seeds.models)if(!models.items.some((m:any)=>m.model_id===model.id)){
  if(model.id==='journal-article'){
   const registry=await request('GET','/v1/components');if(!registry.items.some((c:any)=>c.id==='article-blocks'))await request('POST','/v1/components',seeds.component);
  }
  await request('POST','/v1/models',model);
 }
 const created:string[]=[];
 for(const seed of seeds.entries){
  const existing=await app.request(`/v1/entries/${seed.id}`,{headers:{Authorization:`Bearer ${token}`}});
  if(existing.status===404){await request('POST','/v1/entries',seed);created.push(seed.id);}
  else if(!existing.ok)throw new Error(`Cannot inspect ${seed.id}`);
 }
 if(created.length){
  const id=`fieldnotes-seed-${Date.now()}`;
  await request('POST','/v1/releases',{id,entries:created.map(entry=>({entry,revision:1,expected_published_revision:null}))});
  await request('POST',`/v1/releases/${id}/publish`,{});
 }

 // Upgrade the demo through versioned schemas and atomic CMS changesets. Never
 // publish an intervening editorial draft as a side effect of refreshing a site.
 const articleModel=(await request('GET','/v1/models')).items.find((m:any)=>m.model_id==='journal-article');
 if(!articleModel.schema.properties.route){
  const schema=structuredClone(articleModel.schema);
  schema.properties.route={type:'string','x-cms-path':true};
  schema.properties.related={type:'array',maxItems:5,items:{'x-cms-link':{models:['journal-article']}}};
  schema.properties.reading_note={'x-cms-richtext':true};
  await request('POST','/v1/models/journal-article/versions',{expected_version:articleModel.version,schema});
 }
 const articleSeeds=seeds.entries.filter((e:any)=>e.model==='journal-article'),upgrades:any[]=[];
 for(const seed of articleSeeds){
  const current=await request('GET',`/v1/entries/${seed.id}`);
  if(current.data.route||current.revision!==current.published_revision)continue;
  const other=articleSeeds.filter((e:any)=>e.id!==seed.id);
  const related=other.map((e:any)=>({_type:'link',kind:'internal',entry:e.id}));
  const note=[{_type:'block',_key:'reading-note',style:'normal',children:[{_type:'span',_key:'intro',text:'Continue the conversation: ',marks:[]},{_type:'span',_key:'link',text:other[0].data.title,marks:['next-story']}],markDefs:[{_key:'next-story',...related[0]}]}];
  upgrades.push({action:'entry.patch',entry:seed.id,expected_revision:current.revision,operations:[{op:'set',path:'/route',value:'/demo/'+current.data.slug},{op:'set',path:'/related',value:related},{op:'set',path:'/reading_note',value:note}],published:current.published_revision});
 }
 if(upgrades.length){
  const name='fieldnotes-links-'+Date.now();await request('POST','/v1/changesets',{id:name,operations:upgrades.map(({published,...op})=>op)});
  const result=await request('POST',`/v1/changesets/${name}/commit`,{});
  await request('POST','/v1/releases',{id:name,entries:result.entries.map((e:any)=>({entry:e.entry,revision:e.revision,expected_published_revision:upgrades.find(u=>u.entry===e.entry).published}))});
  await request('POST',`/v1/releases/${name}/publish`,{});
 }
 const items:any[]=[];let after='';
 do{const page=await request('GET',`/v1/content?limit=100&after=${after}`,undefined,true);items.push(...page.items);after=page.next_cursor??'';}while(after);
 const allowed=new Set(['journal-site','journal-article','journal-author']);
 const records=items.filter(e=>allowed.has(e.model_id));
 const snapshot={generated_at:new Date().toISOString(),source:'supaCMS published delivery API',mode:'build-time snapshot',records};
 await mkdir(resolve(output,'content'),{recursive:true});await mkdir(resolve(output,'public/content'),{recursive:true});
 const previous=await readFile(resolve(output,'content/published.json'),'utf8').then(JSON.parse).catch(error=>{if(error.code==='ENOENT')return {records:[]};throw error;});
 for(const record of previous.records)if(/^[a-zA-Z0-9_-]+$/.test(record.entry_id)&&!records.some(item=>item.entry_id===record.entry_id))await unlink(resolve(output,`public/content/${record.entry_id}.json`)).catch(error=>{if(error.code!=='ENOENT')throw error;});
 await writeFile(resolve(output,'content/published.json'),JSON.stringify(snapshot,null,2)+'\n');
 await writeFile(resolve(output,'public/content/published.json'),JSON.stringify(snapshot,null,2)+'\n');
 for(const entry of records)await writeFile(resolve(output,`public/content/${entry.entry_id}.json`),JSON.stringify(await request('GET',`/v1/content/${entry.entry_id}`,undefined,true),null,2)+'\n');
 await writeFile(resolve(output,'public/content/links.json'),JSON.stringify(await request('POST','/v1/content/query',{model:'journal-article',expand:1},true),null,2)+'\n');
 await writeFile(resolve(output,'public/openapi.json'),JSON.stringify(await request('GET','/openapi.json',undefined,true),null,2)+'\n');
 console.log(`Exported ${records.length} published CMS records to ${output}`);
} finally {await db.close();}
