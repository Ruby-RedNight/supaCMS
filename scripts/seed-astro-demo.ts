import {readFile,writeFile} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import {existsSync} from 'node:fs';
import {siteBlockRegistry,SupaCMS} from '../src/sdk.js';
import {discoverLocalSupabase} from './init-supabase.js';
import {pathToFileURL} from 'node:url';

export async function seedFieldnotes(url:string, token:string, origin:string, ephemeral=false){
const cms=new SupaCMS(url,token);
const write=(path:string,body:any,method='post')=>cms.raw(method,path,{body,idempotencyKey:randomUUID()});
const exists=async(path:string)=>{try{return await cms.raw('get',path);}catch(e:any){if(e.status!==404)throw e;return null;}};
const models=['fn-story','fn-author','fn-guide','fn-experiment'];
const path='examples/fieldnotes/.credentials.json';
let credentials:any = ephemeral || !existsSync(path) ? null : JSON.parse(await readFile(path,'utf8'));
if(!credentials){
 const suffix=Date.now().toString(36);credentials={};
 for(const [name,scopes] of Object.entries({editor:['content:read','content:write','content:publish','preview:create','asset:read','asset:write'],reviewer:['content:read','content:approve'],reader:['content:read']}))credentials[name]=(await cms.raw('post','/v1/credentials',{body:{id:`fn-${name}-${suffix}`,scopes,models}})).token;
 if(!ephemeral) await writeFile(path,JSON.stringify(credentials),{mode:0o600});
}
if(!(await exists('/v1/components')).items.some((x:any)=>x.id==='fn-meta'))await write('/v1/components',{id:'fn-meta',version:1,schema:{type:'object',properties:{readingTime:{type:'integer',minimum:1},edition:{type:'string'}},required:['readingTime','edition']}});
const str={type:'string'};
const schemas:any={
 'fn-author':{type:'object',properties:{name:str,bio:str,route:{...str,'x-cms-path':true}},required:['name','bio']},
 'fn-story':{type:'object',properties:{components:siteBlockRegistry.container(),title:{...str,minLength:1,maxLength:120},summary:{...str,maxLength:500},category:{enum:['Practice','Systems','Dispatches']},route:{...str,'x-cms-path':true},author:{...str,'x-cms-reference':'fn-author'},body:{'x-cms-richtext':true},meta:{'x-cms-component':{id:'fn-meta',version:1}},attachment:{...str,'x-cms-asset':true},next:{'x-cms-link':{models:['fn-story']}},blocks:{type:'array','x-cms-keyed':true,items:{type:'object',properties:{_key:str,title:str,text:str},required:['_key','title','text']}}},required:['title','summary','category','route','author','body','meta']},
 'fn-guide':{type:'object',properties:{title:str,summary:str,chapter:str,topic:str,order:{type:'integer'},body:{'x-cms-richtext':true}},required:['title','summary','chapter','topic','body','order']},
 'fn-experiment':{type:'object',properties:{title:str,note:str,route:{...str,'x-cms-path':true}},required:['title']}
};
const current=(await cms.raw('get','/v1/models')).items;for(const name of models)if(!current.some((m:any)=>m.id===name))await write('/v1/models',{id:name,schema:schemas[name]});
const editor=new SupaCMS(url,credentials.editor), reviewer=new SupaCMS(url,credentials.reviewer);
const block=(text:string,i=0)=>({_type:'block',_key:'b'+i,style:'normal',children:[{_type:'span',_key:'s'+i,text,marks:[]}],markDefs:[]});
const records:any[]=[{id:'fn-mara',model:'fn-author',data:{name:'Mara Ellis',bio:'Editor at Fieldnotes. Writing about the systems behind good creative work.',route:'/authors/mara'}}];
const readingBlocks = [
  {_key:'about', kind:'faq', heading:'How this story works', questions:[
    {_key:'draft', kind:'question', question:'Can readers see an unfinished edit?',answer:'Readers see the published revision. Open a live preview in the workshop to see your draft.'},
    {_key:'links', kind:'question', question:'What happens when a story moves?',answer:'The link below stores a story ID. The renderer looks up the current public path when it builds this page.'}
  ]},
  {_key:'read-next',kind:'cta',heading:'Inside a live preview',label:'Read the proofreader’s notes',href:{_type:'link',kind:'internal',entry:'fn-preview'}}
];
const supportsBlocks = !current.some((m:any)=>m.id==='fn-story' && !m.schema?.properties?.components);
const stories = [
  {
    id: 'fn-design', route: '/journal/the-quiet-craft', category: 'Practice',
    title: 'The day we moved a mountain',
    summary: 'A lookout, two peaks, and the pencil mark that held up our autumn issue.',
    paragraphs: [
      'At four on a Thursday, our fact-checker drew a circle around the smallest word on the map. East.',
      'The drawing showed the view from the lookout. You could pick out the sawmill, the bend in the river and, off to the right, a pair of peaks so similar that the illustrator had given one a little extra snow. We’d put East Peak on the left.',
      '“Which way are we facing?” she asked.',
      'We spread the survey sheet on the floor and turned it until the river lined up. South. East really was on the left. For about ten seconds we were very pleased with ourselves.',
      'Then we saw the caption. Someone had flipped the drawing to make room for the fold. On the page going to press, the sawmill stood on the wrong bank and the trail led straight off a cliff.',
      'We turned the drawing back, moved the caption into the margin and sent the whole spread out for one more look. The pencilled circle is still on the proof above my desk.',
    ],
    exercise: 'Change the caption in a draft. Open a frozen preview, then change it again. Which version would you send to the illustrator?',
  },
  {
    id: 'fn-preview', route: '/journal/a-preview-is-a-promise', category: 'Systems',
    title: 'Which proof did you see?',
    summary: 'Two editors signed off on the same link. They’d read different endings.',
    paragraphs: [
      'At 9.12 I sent Jo a link to our lighthouse piece. At 9.18 she wrote back, “Keep that last line.” By then I’d cut it.',
      'The link showed my latest draft. I’d been using it all morning to check the line breaks on my phone. Jo assumed she was looking at the copy I’d sent six minutes earlier.',
      'We still use that moving link when we’re sitting together. For a sign-off we freeze a copy and put its revision number in the subject line. It makes a very dull email. I can tell you exactly which sentence Jo wanted to keep.',
      '“From shore, the keeper’s kitchen window was the brighter of the two lights.”',
    ],
    exercise: 'Open a live preview and a frozen copy in separate browser profiles. Cut the last line and save the draft. Compare the two endings.',
  },
  {
    id: 'fn-small', route: '/journal/small-pieces', category: 'Practice',
    title: 'One key, six cabins',
    summary: 'How a change of address taught us which parts of a guide to reuse.',
    paragraphs: [
      'For years, the last sentence of every cabin listing was the same. Pick up the key at the store.',
      'When the store closed, we changed five listings. The sixth sent a tired family down a gravel road to a building with a perfectly legible sign and a very empty parking lot.',
      'The pickup instructions now live in one place. Each cabin links to them. We tried doing the same thing with the directions, until the caretaker reminded us that only one of the six has a driveway you can find after dark.',
      'That listing still says, “When you see the blue bathtub full of geraniums, turn around. You’ve just missed it.”',
    ],
    exercise: 'Open Query & references and inspect the links to the author. Find the stories that would change if you edited the author’s name.',
  },
  {
    id: 'fn-time', route: '/journal/next-edition', category: 'Dispatches',
    title: 'The last boat leaves at six',
    summary: 'A dispatch from the island on the evening the ferry timetable changed.',
    paragraphs: [
      'The harbour office sent the new timetable on Friday. The last boat would leave an hour earlier, starting Monday. We had a weekend guide ready to run and a Sunday supper that ended at half past six.',
      'I changed the timetable, saved it and went for coffee. On the way back I passed a stack of our guides in the window of the bakery. “Stay for dessert,” said the cover.',
      'We put the Monday timetable and the revised guide in the same scheduled release. For the copies in the bakery, the owner lent me a red pen.',
      'There were forty-three of them. I counted.',
    ],
    exercise: 'In Releases, stage two stories together and inspect the revisions before scheduling them.',
  },
];
for (const [i, story] of stories.entries()) {
  const {id, route, title, summary, category, paragraphs, exercise} = story;
  records.push({id, model:'fn-story', data:{
    title, summary, category, route, author:'fn-mara',
    meta:{readingTime:Math.max(1,Math.ceil(paragraphs.join(' ').split(/\s+/).length / 160)),edition:'Volume 01'},
    body:paragraphs.map(block),
    blocks:[{_key:'practice',title:'Try it in the workshop',text:exercise}],
    ...(i===0 && supportsBlocks ? {components:readingBlocks}:{}),
    ...(i===0 ? {next:{_type:'link',kind:'internal',entry:'fn-preview'}}:{}),
  }});
}
const guides=[['write','Write & revise','01','Content','Make a precise change, inspect immutable history, and restore a revision.'],['preview','Preview in context','02','Preview','Open a live draft or freeze a release. Watch the actual site update.'],['release','Release together','03','Publishing','Stage exact revisions, check readiness, approve independently, and publish.'],['query','Find & connect','04','Delivery','Run real filters, full-text search, projections, and relationship expansion.'],['model','Model your content','05','Structure','Inspect versioned schemas, reusable components, and generated TypeScript.'],['locale','Speak another language','06','Localization','Read related translations and explicit language fallback.'],['assets','Keep media immutable','07','Assets','Upload a file, finalize it, attach it to a story, and inspect its usage.'],['operations','Operate with confidence','08','Operations','Inspect events, schedules, credentials, and the live publication counter.'],['portability','Move & evolve','09','Portability','Propose a content migration, export drafts, and stage an import.']];
guides.push(
 ['studio','Build a shared header','10','Navigation','In the Ridgeline demo, open Navigation and choose Main navigation. Add a dropdown and choose published pages by title. Save a draft, then publish Site settings and use View published site.'],
 ['review','Review edits on the page','11','Reviews','Run scripts/compose-demo.ts with --propose against the Studio demo. Open Reviews, compare the proposed page with the original and decide each change. Save review writes drafts. Publication stays separate.']
);
for(const [i,g] of guides.entries())records.push({id:'fn-guide-'+g[0],model:'fn-guide',data:{title:g[1],summary:g[4],chapter:g[2],topic:g[3],order:i,body:[block(g[4]),block('This chapter is stored in Supa CMS too. Use the workshop to inspect real requests and responses. Operations act on Fieldnotes records; shared showcase content is preserved.',1)]}});
const pending=[];const missing=[];for(const r of records){const existing=await exists('/v1/entries/'+r.id);if(!existing)missing.push({action:'entry.create',entry:r.id,model:r.model,data:r.data});}if(missing.length){const change='fn-seed-change-'+Date.now().toString(36);await editor.raw('post','/v1/changesets',{body:{id:change,operations:missing},idempotencyKey:randomUUID()});const receipt=await editor.raw('post','/v1/changesets/{id}/commit',{path:{id:change},body:{},idempotencyKey:randomUUID()});pending.push(...receipt.entries.map((e:any)=>({entry:e.entry,revision:e.revision,expected_published_revision:null})));}
// Add language configuration only when absent; never rewrite an existing fallback.
const locales=(await cms.raw('get','/v1/locales')).items;for(const code of ['en','fr'])if(!locales.some((l:any)=>l.code===code))await write('/v1/locales/'+code,{fallback:null},'put');
for(const [id,locale,title] of [['fn-language-en','en','Content travels well'],['fn-language-fr','fr','Le contenu voyage bien']])if(!await exists('/v1/entries/'+id)){
 await editor.raw('post','/v1/entries',{body:{id,model:'fn-experiment',data:{title,note:'A real translation group.'}},idempotencyKey:randomUUID()});
 await editor.raw('put','/v1/entries/{id}/locale',{path:{id},body:{locale,translation_key:'fn-language',expected_revision:1},idempotencyKey:randomUUID()});pending.push({entry:id,revision:1,expected_published_revision:null});
}
if(pending.length){const id='fn-seed-'+Date.now().toString(36);await editor.raw('post','/v1/releases',{body:{id,entries:pending},idempotencyKey:randomUUID()});await reviewer.raw('post','/v1/releases/{id}/approve',{path:{id},body:{},idempotencyKey:randomUUID()});await editor.raw('post','/v1/releases/{id}/publish',{path:{id},body:{},idempotencyKey:randomUUID()});}
if(!(await cms.raw('get','/v1/preview-targets')).items.some((t:any)=>t.id==='fieldnotes-astro'))await write('/v1/preview-targets',{id:'fieldnotes-astro',url:origin+'/api/preview/enter'});
console.log(`Astro Fieldnotes ready on real Supa CMS. Published ${pending.length} new records; existing records preserved.`);
// v1.0: a public singleton and an authenticated-only model, managed with the admin credential.
const v1Models=[
 {id:'fn-settings',kind:'singleton',title:'Fieldnotes settings',description:'Site-wide labels for the Fieldnotes journal.',delivery:'public',ui:{title_field:'label'},schema:{type:'object',properties:{label:{...str,minLength:1,maxLength:60},edition:{...str,maxLength:20}},required:['label']}},
 {id:'fn-member',title:'Member note',description:'Notes delivered only to signed-in Supabase Auth users.',delivery:'authenticated',ui:{title_field:'title'},schema:{type:'object',properties:{title:{...str,minLength:1,maxLength:120},body:str},required:['title','body']}},
];
for(const model of v1Models)if(!current.some((m:any)=>m.id===model.id))await write('/v1/models',model);
const v1Pending:any[]=[];
for(const [id,model,data] of [['fn-settings','fn-settings',{label:'FIELDNOTES',edition:'v1.0'}],['fn-member-note','fn-member',{title:'For members only',body:'This note is delivered only to callers with a Supabase Auth session. Anonymous requests receive 401.'}]] as const){
 const existing=await exists('/v1/entries/'+id)??(await write('/v1/entries',{...(model==='fn-settings'?{}:{id}),model,data}));
 if(existing.published_revision===null)v1Pending.push({entry:existing.id,revision:existing.revision,expected_published_revision:null});
}
if(v1Pending.length){
 const id='fn-seed-v1-'+Date.now().toString(36);await write('/v1/releases',{id,entries:v1Pending});
 // Approval must come from a different identity than the release author, still active at publish.
 const approver=(await cms.raw('get','/v1/policy')).require_approval?await cms.raw('post','/v1/credentials',{body:{id:'fn-v1-approver-'+Date.now().toString(36),scopes:['content:read','content:approve'],models:['fn-settings','fn-member']},idempotencyKey:randomUUID()}):null;
 try{
  if(approver)await new SupaCMS(url,approver.token).raw('post','/v1/releases/{id}/approve',{path:{id},body:{},idempotencyKey:randomUUID()});
  await cms.raw('post','/v1/releases/{id}/publish',{path:{id},body:{},idempotencyKey:randomUUID()});
 }finally{if(approver)await cms.raw('delete','/v1/credentials/{id}',{path:{id:approver.id},idempotencyKey:randomUUID()});}
 console.log(`Published ${v1Pending.length} v1.0 records (fn-settings singleton, fn-member-note).`);
}

async function supabaseEnv(){
 if(existsSync('.dogfood.env')){process.loadEnvFile('.dogfood.env');return {url:process.env.SUPABASE_URL,anon:process.env.SUPABASE_ANON_KEY,service:process.env.SUPABASE_SERVICE_ROLE_KEY};}
 const status=await discoverLocalSupabase();
 return status?{url:status.API_URL,anon:status.ANON_KEY||status.PUBLISHABLE_KEY,service:status.SERVICE_ROLE_KEY||status.SECRET_KEY}:null;
}
async function createAuthUser(prefix:string,env:{url:string;anon:string;service:string}){
 const {createClient}=await import('@supabase/supabase-js');
 const auth=createClient(env.url,env.service,{auth:{persistSession:false,autoRefreshToken:false}});
 const email=prefix+'-'+Date.now().toString(36)+'@local.test',password=randomUUID()+randomUUID();
 const {data,error}=await auth.auth.admin.createUser({email,password,email_confirm:true});if(error||!data.user)throw Error('Local demo Auth provisioning failed');
 return {user:data.user,config:{email,password,url:env.url,key:env.anon}};
}
// Provision local Auth users once; credentials stay in the ignored server-only file.
if(!ephemeral&&(!credentials.auth||!credentials.member)){
 const env=await supabaseEnv();
 if(!env?.url||!env.anon||!env.service)console.log('No local Supabase Auth found (.dogfood.env or `supabase status`); skipping Auth demo users.');
 else{
  if(!credentials.auth){
   const {user,config}=await createAuthUser('fieldnotes',env as any);
   await write('/v1/identities',{id:'fn-auth-'+Date.now().toString(36),subject:user.id,scopes:['content:read'],models});
   credentials.auth=config;
   console.log('Local Supabase Auth demo identity mapped to read-only Fieldnotes access.');
  }
  if(!credentials.member){
   // Deliberately unmapped: any signed-in Supabase user may read authenticated-delivery models.
   credentials.member=(await createAuthUser('fieldnotes-member',env as any)).config;
   console.log('Local Supabase Auth member (no CMS grant) provisioned for the delivery-policy check.');
  }
  if(!ephemeral) await writeFile(path,JSON.stringify(credentials),{mode:0o600});
 }
}

return credentials;
}

if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href){
 await seedFieldnotes('http://127.0.0.1:4310',(await readFile('.dogfood-admin','utf8')).trim(),'http://127.0.0.1:4321');
}
