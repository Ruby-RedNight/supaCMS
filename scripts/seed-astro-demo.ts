import {readFile,writeFile} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import {SupaCMS} from '../src/sdk.js';
const token=(await readFile('.dogfood-admin','utf8')).trim(),cms=new SupaCMS('http://127.0.0.1:4310',token);
const write=(path:string,body:any,method='post')=>cms.raw(method,path,{body,idempotencyKey:randomUUID()});
const exists=async(path:string)=>{try{return await cms.raw('get',path);}catch(e:any){if(e.status!==404)throw e;return null;}};
const models=['fn-story','fn-author','fn-guide','fn-experiment'];
let credentials:any;try{credentials=JSON.parse(await readFile('examples/fieldnotes/.credentials.json','utf8'));}catch{
 const suffix=Date.now().toString(36);credentials={};
 for(const [name,scopes] of Object.entries({editor:['content:read','content:write','content:publish','preview:create','asset:read','asset:write'],reviewer:['content:read','content:approve'],reader:['content:read']}))credentials[name]=(await cms.raw('post','/v1/credentials',{body:{id:`fn-${name}-${suffix}`,scopes,models}})).token;
 await writeFile('examples/fieldnotes/.credentials.json',JSON.stringify(credentials),{mode:0o600});
}
if(!(await exists('/v1/components')).items.some((x:any)=>x.id==='fn-meta'))await write('/v1/components',{id:'fn-meta',version:1,schema:{type:'object',properties:{readingTime:{type:'integer',minimum:1},edition:{type:'string'}},required:['readingTime','edition']}});
const str={type:'string'};
const schemas:any={
 'fn-author':{type:'object',properties:{name:str,bio:str,route:{...str,'x-cms-path':true}},required:['name','bio']},
 'fn-story':{type:'object',properties:{title:{...str,minLength:1,maxLength:120},summary:{...str,maxLength:500},category:{enum:['Practice','Systems','Dispatches']},route:{...str,'x-cms-path':true},author:{...str,'x-cms-reference':'fn-author'},body:{'x-cms-richtext':true},meta:{'x-cms-component':{id:'fn-meta',version:1}},attachment:{...str,'x-cms-asset':true},next:{'x-cms-link':{models:['fn-story']}},blocks:{type:'array','x-cms-keyed':true,items:{type:'object',properties:{_key:str,title:str,text:str},required:['_key','title','text']}}},required:['title','summary','category','route','author','body','meta']},
 'fn-guide':{type:'object',properties:{title:str,summary:str,chapter:str,topic:str,order:{type:'integer'},body:{'x-cms-richtext':true}},required:['title','summary','chapter','topic','body','order']},
 'fn-experiment':{type:'object',properties:{title:str,note:str,route:{...str,'x-cms-path':true}},required:['title']}
};
const current=(await cms.raw('get','/v1/models')).items;for(const name of models)if(!current.some((m:any)=>m.model_id===name))await write('/v1/models',{id:name,schema:schemas[name]});
const editor=new SupaCMS('http://127.0.0.1:4310',credentials.editor), reviewer=new SupaCMS('http://127.0.0.1:4310',credentials.reviewer);
const block=(text:string,i=0)=>({_type:'block',_key:'b'+i,style:'normal',children:[{_type:'span',_key:'s'+i,text,marks:[]}],markDefs:[]});
const records:any[]=[{id:'fn-mara',model:'fn-author',data:{name:'Mara Ellis',bio:'Editor at Fieldnotes. Writing about the systems behind good creative work.',route:'/authors/mara'}}];
const stories=[['fn-design','The quiet craft of a better publishing system','A field guide to drafts, decisions, and the moment your work goes live.','Practice','/journal/the-quiet-craft'],['fn-preview','A preview is a promise','Why seeing the right version matters more than seeing it quickly.','Systems','/journal/a-preview-is-a-promise'],['fn-small','Small pieces, shared meaning','Reusable content gives a publication a vocabulary of its own.','Practice','/journal/small-pieces'],['fn-time','Make room for the next edition','Scheduling turns a release into a plan you can trust.','Dispatches','/journal/next-edition']];
for(const [i,s] of stories.entries())records.push({id:s[0],model:'fn-story',data:{title:s[1],summary:s[2],category:s[3],route:s[4],author:'fn-mara',meta:{readingTime:i+3,edition:'Volume 01'},body:[block(s[2]),block('Every story on this site comes from Supa CMS. The page you are reading uses the same Astro renderer for published content, a live draft, and a frozen release.',1),block('Open the workshop to make a change. Save it as a draft, then open a live preview. The public page stays as it was until you explicitly publish an exact revision.',2)],blocks:[{_key:'practice',title:'Try it in the workshop',text:'Change a sentence. Review the difference. See it in context.'}],...(i===0?{next:{_type:'link',kind:'internal',entry:'fn-preview'}}:{})}});
const guides=[['write','Write & revise','01','Content','Make a precise change, inspect immutable history, and restore a revision.'],['preview','Preview in context','02','Preview','Open a live draft or freeze a release. Watch the actual site update.'],['release','Release together','03','Publishing','Stage exact revisions, check readiness, approve independently, and publish.'],['query','Find & connect','04','Delivery','Run real filters, full-text search, projections, and relationship expansion.'],['model','Model your content','05','Structure','Inspect versioned schemas, reusable components, and generated TypeScript.'],['locale','Speak another language','06','Localization','Read related translations and explicit language fallback.'],['assets','Keep media immutable','07','Assets','Upload a file, finalize it, attach it to a story, and inspect its usage.'],['operations','Operate with confidence','08','Operations','Inspect events, schedules, credentials, and the live publication counter.'],['portability','Move & evolve','09','Portability','Propose a content migration, export drafts, and stage an import.']];
for(const [i,g] of guides.entries())records.push({id:'fn-guide-'+g[0],model:'fn-guide',data:{title:g[1],summary:g[4],chapter:g[2],topic:g[3],order:i,body:[block(g[4]),block('This chapter is stored in Supa CMS too. Use the workshop to inspect real requests and responses. Operations act on Fieldnotes records; shared showcase content is preserved.',1)]}});
const pending=[];const missing=[];for(const r of records){const existing=await exists('/v1/entries/'+r.id);if(!existing)missing.push({action:'entry.create',entry:r.id,model:r.model,data:r.data});}if(missing.length){const change='fn-seed-change-'+Date.now().toString(36);await editor.raw('post','/v1/changesets',{body:{id:change,operations:missing},idempotencyKey:randomUUID()});const receipt=await editor.raw('post','/v1/changesets/{id}/commit',{path:{id:change},body:{},idempotencyKey:randomUUID()});pending.push(...receipt.entries.map((e:any)=>({entry:e.entry,revision:e.revision,expected_published_revision:null})));}
// Add language configuration only when absent; never rewrite an existing fallback.
const locales=(await cms.raw('get','/v1/locales')).items;for(const code of ['en','fr'])if(!locales.some((l:any)=>l.code===code))await write('/v1/locales/'+code,{fallback:null},'put');
for(const [id,locale,title] of [['fn-language-en','en','Content travels well'],['fn-language-fr','fr','Le contenu voyage bien']])if(!await exists('/v1/entries/'+id)){
 await editor.raw('post','/v1/entries',{body:{id,model:'fn-experiment',data:{title,note:'A real translation group.'}},idempotencyKey:randomUUID()});
 await editor.raw('put','/v1/entries/{id}/locale',{path:{id},body:{locale,translation_key:'fn-language',expected_revision:1},idempotencyKey:randomUUID()});pending.push({entry:id,revision:1,expected_published_revision:null});
}
if(pending.length){const id='fn-seed-'+Date.now().toString(36);await editor.raw('post','/v1/releases',{body:{id,entries:pending},idempotencyKey:randomUUID()});await reviewer.raw('post','/v1/releases/{id}/approve',{path:{id},body:{},idempotencyKey:randomUUID()});await editor.raw('post','/v1/releases/{id}/publish',{path:{id},body:{},idempotencyKey:randomUUID()});}
if(!(await cms.raw('get','/v1/preview-targets')).items.some((t:any)=>t.id==='fieldnotes-astro'))await write('/v1/preview-targets',{id:'fieldnotes-astro',url:'http://127.0.0.1:4321/api/preview/enter'});
console.log(`Astro Fieldnotes ready on real Supa CMS. Published ${pending.length} new records; existing records preserved.`);
// Provision a local Auth user once; credentials stay in the ignored server-only file.
if(!credentials.auth){
 process.loadEnvFile('.dogfood.env');
 const {createClient}=await import('@supabase/supabase-js');
 const auth=createClient(process.env.SUPABASE_URL!,process.env.SUPABASE_SERVICE_ROLE_KEY!,{auth:{persistSession:false,autoRefreshToken:false}});
 const email='fieldnotes-'+Date.now().toString(36)+'@local.test',password=randomUUID()+randomUUID();
 const {data,error}=await auth.auth.admin.createUser({email,password,email_confirm:true});if(error||!data.user)throw Error('Local demo Auth provisioning failed');
 await write('/v1/identities',{id:'fn-auth-'+Date.now().toString(36),subject:data.user.id,scopes:['content:read'],models});
 credentials.auth={email,password,url:process.env.SUPABASE_URL,key:process.env.SUPABASE_ANON_KEY};
 await writeFile('examples/fieldnotes/.credentials.json',JSON.stringify(credentials),{mode:0o600});
 console.log('Local Supabase Auth demo identity mapped to read-only Fieldnotes access.');
}
