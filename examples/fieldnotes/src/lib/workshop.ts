import {SupaCMS} from '@supacms/client';
import {randomUUID,createHash} from 'node:crypto';
import {client,admin,cmsUrl,workshopCredentials} from './cms';
export const models=['fn-story','fn-author','fn-guide','fn-experiment'];
const scoped=(value:any,prefix='fn-')=>{if(typeof value!=='string'||!value.startsWith(prefix)||!/^[a-zA-Z0-9_-]+$/.test(value))throw Object.assign(new Error('Choose a Fieldnotes resource.'),{status:403});return value;};
async function memberToken(){const config=(await workshopCredentials()).member;if(!config)return null;const {createClient}=await import('@supabase/supabase-js');const supabase=createClient(config.url,config.key,{auth:{persistSession:false,autoRefreshToken:false}});const {data,error}=await supabase.auth.signInWithPassword({email:config.email,password:config.password});if(error||!data.session)throw new Error('Local Auth member login failed');return data.session.access_token;}
function requireExperiment(entry: {model:string; id:string}) {
 if (entry.model !== 'fn-experiment' || entry.id.startsWith('fn-language-')) {
  throw Object.assign(new Error('Choose a scratch experiment. Stories and translation records are protected.'), {status:422});
 }
}
export async function execute(action:string,b:any){
 const editor=await client();const trace:any[]=[];
 const call=async(method:string,path:string,body?:any,role:string|{token:string;label:string}='editor',query?:Record<string,any>)=>{const c=role==='admin'?await admin():role==='editor'||role==='anonymous'||typeof role==='object'?editor:await client(role);const start=Date.now();try{const result=await c.raw(method,path,{...(query?{query}:{}),...(role==='anonymous'?{token:null}:typeof role==='object'?{token:role.token}:{}),...(body===undefined?{}:{body}),...(method==='get'?{}:{idempotencyKey:typeof b.requestKey==='string'&&b.requestKey?createHash('sha256').update(b.requestKey+method+path).digest('hex'):randomUUID()})});trace.push({method:method.toUpperCase(),path,body,query,ms:Date.now()-start,status:200});return result;}catch(e:any){trace.push({method:method.toUpperCase(),path,body,status:e.status??500,ms:Date.now()-start});throw Object.assign(e,{trace});}};
 const id=b.entry?scoped(b.entry):'fn-design';let result:any;
 const current=()=>call('get','/v1/entries/'+id);
 switch(action){
 case 'load':result=await current();break;
 case 'save':{const e=await current();result=await call('put','/v1/entries/'+id,{expected_revision:b.expected_revision,data:{...e.data,...b.data}});break;}
 case 'patch':result=await call('patch','/v1/entries/'+id,{expected_revision:b.expected_revision,operations:b.operations});break;
 case 'new':{const e=await call('get','/v1/entries/fn-design');const name='fn-draft-'+randomUUID().slice(0,8);result=await call('post','/v1/entries',{id:name,model:'fn-story',data:{...e.data,title:'A new fieldnote',route:'/journal/'+name,summary:'A new idea, still in progress.'}});break;}
 case 'history':result=await call('get','/v1/entries/'+id+'/history');break;
 case 'restore':result=await call('post','/v1/entries/'+id+'/restore',{expected_revision:b.expected_revision,source_revision:b.source_revision});break;
 case 'references':result=await call('get','/v1/entries/'+id+'/references');break;
 case 'versions':{const e=await current();const history=await call('get','/v1/entries/'+id+'/history',undefined,'editor',{limit:100});result={draft:e.revision,published:e.published_revision,items:history.items.map((r:any)=>({revision:r.revision,title:r.data.title,summary:r.data.summary,created_at:r.revision_created_at})),next_cursor:history.next_cursor};break;}
 case 'preview-revision':{if(!Number.isSafeInteger(b.revision)||b.revision<1)throw Object.assign(new Error('Choose an existing revision.'),{status:422});const e=await current();await call('get','/v1/entries/'+id+'/revisions/'+b.revision);const release=await call('post','/v1/releases',{id:'fn-preview-'+randomUUID().slice(0,8),entries:[{entry:id,revision:b.revision,expected_published_revision:e.published_revision}]});result=await call('post','/v1/preview-sessions',{target:'fieldnotes-astro',entry:id,release:release.id,mode:'snapshot',expires_in:3600});break;}
 case 'preview':result=await call('post','/v1/preview-sessions',{target:'fieldnotes-astro',entry:id,mode:b.mode==='snapshot'?'snapshot':'live',expires_in:3600,...(b.release?{release:scoped(b.release)}:{})});break;
 case 'submit-proof': {
  const e=await current();
  if(e.model!=='fn-story'||e.revision!==b.expected_revision||e.published_revision!==b.published_revision)
   throw Object.assign(new Error('The story changed. Reload to compare the latest versions.'),{status:409});
  result=await call('post','/v1/releases',{id:'fn-proof-'+randomUUID(),entries:[{entry:id,revision:e.revision,expected_published_revision:e.published_revision}]});
  break;
 }
 case 'stage':
 case 'stage-experiment': {
  const experiment = action === 'stage-experiment';
  const ids = experiment ? [scoped(b.target)] : Array.isArray(b.entries) ? b.entries : [id];
  if (ids.length < 1 || ids.length > 20) throw new Error('Choose 1–20 entries.');
  const entries = [];
  for (const name of ids) {
   const e = await call('get', '/v1/entries/' + scoped(name));
   if (experiment) requireExperiment(e);
   entries.push({entry:name, revision:e.revision, expected_published_revision:e.published_revision});
  }
  result = await call('post', '/v1/releases', {id:'fn-release-'+randomUUID().slice(0,8), entries});
  break;
 }
 case 'readiness':result=await call('get','/v1/releases/'+scoped(b.release)+'/review');break;
 case 'approve':result=await call('post','/v1/releases/'+scoped(b.release)+'/approve',{},'reviewer');break;
 case 'publish':result=await call('post','/v1/releases/'+scoped(b.release)+'/publish',{});break;
 case 'unpublish':result=await call('post','/v1/releases/'+scoped(b.release)+'/unpublish',{});break;
 case 'schedule':case 'expiration':{const path='/v1/releases/'+scoped(b.release)+'/'+(action==='schedule'?'schedule':'expiration');let version=0;try{version=(await call('get',path)).version;}catch(e:any){if(e.status!==404)throw e;}result=await call('post',path,{expected_version:version,scheduled_for:b.scheduled_for});break;}
 case 'cancel':case 'cancel-expiration':{const path='/v1/releases/'+scoped(b.release)+(action==='cancel'?'/schedule':'/expiration');const job=await call('get',path);result=await call('delete',path,{expected_version:job.version});break;}
 case 'schedules':result={publication:await call('get','/v1/release-schedules'),expiration:await call('get','/v1/release-expirations')};break;
 case 'query':if(!models.includes(b.query?.model))throw new Error('Use a Fieldnotes model.');result=await call('post',b.perspective==='draft'?'/v1/query':'/v1/content/query',b.query);break;
 case 'schema':result=await call('get','/v1/models/'+(models.includes(b.model)?b.model:'fn-story')+'/contract');break;
 case 'types':result=await call('get','/v1/models/types');break;
 case 'components':result=(await call('get','/v1/components',undefined,'admin')).items.filter((c:any)=>c.id.startsWith('fn-'));break;
 case 'locale':result=await call('post','/v1/content/query',{model:'fn-experiment',locale:b.locale==='fr'?'fr':'en',fallback:true});break;
 case 'assets':result=(await call('get','/v1/assets')).items.filter((a:any)=>a.id.startsWith('fn-'));break;
 case 'asset-usage':result=await call('get','/v1/assets/'+scoped(b.asset)+'/usage',undefined,'admin');break;
 case 'asset-family':{const family='fn-cover';let v=0;try{v=(await call('get','/v1/asset-families/'+family)).version;}catch(e:any){if(e.status!==404)throw e;}result=await call('put','/v1/asset-families/'+family,{asset:scoped(b.asset),expected_version:v});break;}
 case 'duplicates':result=await call('get','/v1/assets/'+scoped(b.asset)+'/duplicates');break;
 case 'abandon':{const asset=await call('post','/v1/assets',{id:'fn-abandoned-'+randomUUID().slice(0,8),mime_type:'text/plain',size:10});result=await call('delete','/v1/assets/'+asset.id);break;}
 case 'auth':{const config=(await workshopCredentials()).auth;if(!config)throw new Error('Run the Fieldnotes seed to configure its local Auth user.');const {createClient}=await import('@supabase/supabase-js');const supabase=createClient(config.url,config.key,{auth:{persistSession:false,autoRefreshToken:false}});const {data,error}=await supabase.auth.signInWithPassword({email:config.email,password:config.password});if(error||!data.session)throw new Error('Local Auth login failed');const authenticated=new SupaCMS(cmsUrl,data.session.access_token);result={verified_identity:await authenticated.raw('get','/v1/me'),provider:'Supabase Auth',bearer_token:'Kept server-side'};trace.push({method:'POST → GET',path:'Supabase Auth → /v1/me',status:200});break;}
 case 'mcp':{const {Client}=await import('@modelcontextprotocol/sdk/client/index.js');const {StreamableHTTPClientTransport}=await import('@modelcontextprotocol/sdk/client/streamableHttp.js');const credentials=(await workshopCredentials());const endpoint=new URL('/mcp',cmsUrl);const transport=new StreamableHTTPClientTransport(endpoint,{requestInit:{headers:{Authorization:'Bearer '+credentials.editor}}});const consumer=new Client({name:'fieldnotes-demo',version:'1'});const start=Date.now();try{await consumer.connect(transport);const tools=await consumer.listTools();trace.push({method:'MCP tools/list',path:endpoint.pathname,status:200,ms:Date.now()-start});const response=await consumer.callTool({name:'get_agent_context',arguments:{}});if(response.isError)throw Object.assign(new Error('get_agent_context failed over MCP'),{status:502});trace.push({method:'MCP tools/call',path:endpoint.pathname+' → get_agent_context',status:200,ms:Date.now()-start});result={transport:'Streamable HTTP',endpoint:endpoint.href,profile:'editorial',tool_count:tools.tools.length,tools:tools.tools.map(t=>t.name),context:response.structuredContent};}catch(e:any){trace.push({method:'MCP',path:endpoint.pathname,status:e.status??e.code??500,ms:Date.now()-start});throw Object.assign(e,{trace});}finally{await consumer.close();}break;}
 case 'identity':result=await call('get','/v1/me');break;
 case 'permission':try{await call('post','/v1/entries/'+id+'/publish',{revision:1,expected_published_revision:null},'reader');throw new Error('Read-only credential unexpectedly published');}catch(e:any){if(e.status!==403)throw e;result={expected:true,status:403,code:e.code,message:'A real read-only credential was denied publication.'};}break;
 case 'policy':result=await call('get','/v1/policy',undefined,'admin');break;
 case 'observability':result=await call('get','/v1/observability',undefined,'admin');break;
 case 'events':result=await call('get','/v1/events',undefined,'admin');break;
 case 'webhooks':result=await call('get','/v1/webhooks',undefined,'admin');break;
 case 'audit':result=await call('get','/v1/audit',undefined,'admin');break;
 case 'version':result=await call('get','/v1/content-version');break;
 case 'scratch':result=await call('post','/v1/entries',{id:'fn-scratch-'+randomUUID().slice(0,8),model:'fn-experiment',data:{title:'An expendable experiment',note:'Archive, restore, or migrate this record.'}});break;
 case 'archive':case 'unarchive':{const e=await current();if(e.model!=='fn-experiment')throw new Error('Archive exercises use an experiment record.');result=await call('post','/v1/entries/'+id+'/'+action,{expected_revision:e.revision});break;}
 case 'archives':result=await call('get','/v1/archives');break;
 case 'evolve':{const c=await call('get','/v1/models/fn-experiment/contract');const list=await call('get','/v1/models');const schema=list.items.find((m:any)=>m.id==='fn-experiment').schema;result=await call('post','/v1/models/fn-experiment/versions',{expected_version:c.version,schema:{...schema,properties:{...schema.properties,['field'+(c.version+1)]:{type:'string'}}}},'admin');break;}
 case 'migrate':{const e=await current();if(e.model!=='fn-experiment')throw new Error('Select an experiment record first.');result=await call('post','/v1/migrations/propose',{id:'fn-migration-'+randomUUID().slice(0,8),entries:[{entry:id,revision:e.revision}],operations:[{op:'set',path:'/note',value:'Updated by a reviewable content migration.'}]},'admin');break;}
 case 'export':result=await call('post','/v1/environment/export',{entries:[id]},'admin');break;
 case 'import':{const e=await current(),bundle=await call('post','/v1/environment/export',{entries:[id]},'admin');result=await call('post','/v1/environment/import',{id:'fn-import-'+randomUUID().slice(0,8),bundle,expected_revisions:{[id]:e.revision}},'admin');break;}
 case 'review-change':result=await call('get','/v1/changesets/'+scoped(b.changeset)+'/review');break;
 case 'commit-change':result=await call('post','/v1/changesets/'+scoped(b.changeset)+'/commit',{});break;
 case 'diff':result=await call('get','/v1/entries/'+id+'/diff');break;
 case 'unpublish-entry': {
  const target = scoped(b.target);
  const e = await call('get', '/v1/entries/' + target);
  requireExperiment(e);
  if (e.published_revision === null) {
   throw Object.assign(new Error('Stage this experiment, then approve and publish its release first.'), {status:409});
  }
  result = await call('post', '/v1/entries/' + target + '/unpublish', {expected_published_revision:e.published_revision});
  break;
 }
 case 'changesets':{const page=await call('get','/v1/changesets',undefined,'editor',{limit:50});result={...page,items:page.items.filter((c:any)=>c.id.startsWith('fn-'))};break;}
 case 'reject-change':result=await call('post','/v1/changesets/'+scoped(b.changeset)+'/reject',{reason:typeof b.reason==='string'&&b.reason.trim()?b.reason.trim().slice(0,500):'Rejected from the Fieldnotes workshop.'});break;
 case 'releases':{const page=await call('get','/v1/releases',undefined,'editor',{limit:50});result={...page,items:page.items.filter((r:any)=>r.id.startsWith('fn-'))};break;}
 case 'model-versions':result=await call('get','/v1/models/'+(models.includes(b.model)?b.model:'fn-experiment')+'/versions');break;
 case 'patch-model':{const before=(await call('get','/v1/models/fn-experiment/contract')).version;const model=await call('patch','/v1/models/fn-experiment',{title:'Experiment',description:'Disposable records for archive, migration and unpublish exercises. Updated '+new Date().toISOString().slice(0,19)+'Z.',ui:{title_field:'title',subtitle_field:'note'}},'admin');result={schema_version_before:before,schema_version_after:model.version,model};break;}
 case 'singleton':result={draft:await call('get','/v1/singletons/fn-settings',undefined,'admin'),delivered:await call('get','/v1/content/singletons/fn-settings',undefined,'anonymous')};break;
 case 'delivery-policy':{const path='/v1/content/fn-member-note';let anonymous:any;try{await call('get',path,undefined,'anonymous');throw Object.assign(new Error('Anonymous delivery unexpectedly succeeded'),{status:500});}catch(e:any){if(e.status!==401)throw e;anonymous={status:401,code:e.code};}const signedIn=await memberToken();const authorized=await call('get',path,undefined,signedIn?{token:signedIn,label:'Supabase Auth JWT'}:'admin');result={model:'fn-member',delivery:'authenticated',anonymous,authorized:{status:200,via:signedIn?'Supabase Auth JWT (no CMS grant needed)':'Management credential (run the Fieldnotes seed to add a local Auth member)',entry:{id:authorized.id,revision:authorized.revision,data:authorized.data}}};break;}
 case 'credentials':{const page=await call('get','/v1/credentials',undefined,'admin',{limit:100});result={...page,items:page.items.filter((c:any)=>c.id.startsWith('fn-'))};break;}
 case 'preview-sessions':result=await call('get','/v1/preview-sessions',undefined,'editor',{active:true,limit:25});break;
 default:throw Object.assign(new Error('Unknown workshop operation'),{status:404});
 }
 return {result,trace};
}
