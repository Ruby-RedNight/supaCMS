export {};
const root=document.getElementById('workshop')!;let entry=JSON.parse(root.dataset.initial!);let busy=false;
const $=(id:string)=>document.getElementById(id) as HTMLInputElement;
const val=(id:string)=>$(id).value;
function setStatus(message:string,error=false){$('status').textContent=message;$('status').classList.toggle('error',error);}
function display(payload:any){$('request-output').textContent=JSON.stringify(payload.trace??[],null,2);$('response-output').textContent=JSON.stringify(payload.result??payload.error??payload,null,2);}
function sync(e:any){entry=e;$('title').value=e.data.title;$('summary').value=e.data.summary??'';$('body').value=(e.data.body??[]).map((b:any)=>(b.children??[]).map((s:any)=>s.text).join('')).join('\n\n');$('route').value=e.data.route??'';$('category').value=e.data.category??'Practice';$('revision').textContent='Draft '+e.revision;$('published').textContent='Published '+(e.published_revision??'—');showStatus(e.status);}
const statusLabels:Record<string,string>={draft:'Draft only',published:'Live',draft_changes:'Unpublished changes',archived:'Archived'};
function showStatus(status:string){const pill=$('entry-status');pill.dataset.status=status;pill.textContent=statusLabels[status]??status;pill.classList.toggle('green',status==='published');}
async function request(action:string,extra:any={},inspect=true){const response=await fetch('/api/workshop/action',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action,entry:entry.id,requestKey:crypto.randomUUID(),...extra})});const payload=await response.json();if(inspect)display(payload);if(!response.ok)throw Error(payload.error?.message??'Request failed');return payload.result;}
async function run(action:string, extra:any={}) {
 if (busy) return;
 busy = true;
 root.querySelectorAll('button').forEach(b => b.disabled = true);
 setStatus('Working…');
 try {
  const result = await request(action, extra);
  if (action === 'publish' || action === 'unpublish') {
   const outcome = action === 'publish' ? 'Release published.' : 'Release unpublished.';
   try {
    // Preserve unsaved fields, the edit's base revision and the release inspector.
    const current = await request('load', {}, false);
    entry.published_revision = current.published_revision;
    entry.status = current.status;
    $('published').textContent = 'Published ' + (current.published_revision ?? '—');
    showStatus(current.status);
    setStatus(outcome);
   } catch {
    setStatus(outcome + ' Could not refresh the story status. Reload to check it.', true);
   }
  } else {
   setStatus('Done. Inspect the actual response on the right.');
  }
  return result;
 } catch (error) {
  setStatus(error instanceof Error ? error.message : 'Operation failed', true);
  throw error;
 } finally {
  busy = false;
  root.querySelectorAll('button').forEach(b => b.disabled = false);
 }
}
const safely=(fn:()=>Promise<unknown>)=>void fn().catch((e:any)=>setStatus(e.message??'Operation failed',true));
function tab(id:string){if(id==='preview')safely(loadVersions);document.querySelectorAll('[data-tab]').forEach(e=>e.classList.toggle('active',(e as HTMLElement).dataset.tab===id));document.querySelectorAll('[data-panel]').forEach(e=>e.classList.toggle('active',(e as HTMLElement).dataset.panel===id));}
document.querySelectorAll<HTMLElement>('[data-tab]').forEach(b=>b.addEventListener('click',()=>tab(b.dataset.tab!)));
const initialTab=new URL(location.href).searchParams.get('tab');if(initialTab)tab(initialTab);
$('entry-select').addEventListener('change',()=>safely(async()=>{const r=await run('load',{entry:val('entry-select')});if(r){sync(r);await loadVersions();}}));
$('new-story').addEventListener('click',()=>safely(async()=>{const r=await run('new');if(r)location.href='/workshop?entry='+r.id;}));
$('save').addEventListener('click',()=>safely(async()=>{const paragraphs=val('body').split(/\n\s*\n/).filter(Boolean);const body=paragraphs.map((text,i)=>{const previous=entry.data.body?.[i];if(previous&&(previous.children??[]).map((s:any)=>s.text).join('')===text)return previous;return {_type:'block',_key:previous?._key??'b'+crypto.randomUUID().slice(0,8),style:previous?.style??'normal',children:[{_type:'span',_key:'text',text,marks:[]}],markDefs:[]};});const r=await run('save',{expected_revision:entry.revision,data:{title:val('title'),summary:val('summary'),body,category:val('category'),route:val('route')}});if(r){sync(r);setStatus('Draft saved. Your live preview will update; public content is unchanged.');}}));
async function openPreview(mode:string,release?:string){const popup=window.open('about:blank','_blank');if(popup)popup.opener=null;try{const r=await run('preview',{mode,release});if(r){if(popup)popup.location.href=r.launch_url;else location.href=r.launch_url;}else popup?.close();}catch{popup?.close();}}
document.querySelectorAll<HTMLElement>('[data-preview]').forEach(b=>b.addEventListener('click',()=>void openPreview(b.dataset.preview!)));
$('public-page').addEventListener('click',()=>window.open(entry.data.route,'_blank','noopener'));
$('release-preview').addEventListener('click',()=>void openPreview('snapshot',val('release-id')));
$('keyed-patch').addEventListener('click',()=>safely(async()=>{const key=entry.data.blocks?.[0]?._key;if(!key){setStatus('This story has no keyed blocks.',true);return;}const r=await run('patch',{expected_revision:entry.revision,operations:[{op:'set',path:'/blocks/@'+key+'/text',value:'A precise keyed edit, saved at '+new Date().toLocaleTimeString()}]});if(r)sync(r);}));
document.querySelectorAll<HTMLElement>('[data-action]').forEach(button=>button.addEventListener('click',()=>safely(async()=>{const action=button.dataset.action!;const extra:any={release:val('release-id'),asset:val('asset-id'),changeset:val('changeset-id'),expected_revision:entry.revision};
 if(['publish','unpublish','commit-change','reject-change','unpublish-entry'].includes(action)&&!confirm(action==='publish'?'Publish this exact release to the local journal?':action==='unpublish'?'Unpublish this release from the local journal?':action==='reject-change'?'Reject this changeset? No content changes.':action==='unpublish-entry'?'Remove this experiment from public delivery? Its draft is kept.':'Commit this changeset as drafts?'))return;
 if(action==='reject-change')extra.reason=val('reject-reason');
 if(action==='unpublish-entry'||action==='stage-experiment'){
  extra.target=val('experiment-id').trim();
  if(!extra.target){setStatus('Create or enter an experiment first.',true);return;}
 }
 if(action==='stage')extra.entries=[...document.querySelectorAll<HTMLInputElement>('input[name="release-member"]:checked')].map(i=>i.value);
 if(action==='query'){extra.query=JSON.parse(val('query-json'));extra.perspective=val('query-perspective');}
 if(action==='restore')extra.source_revision=Number(val('source-revision'));
 if(action==='locale')extra.locale=val('locale-select');
 if(action==='schedule'||action==='expiration'){const value=val(action==='schedule'?'schedule-time':'expiration-time');if(!value){setStatus('Choose a date and time first.',true);return;}extra.scheduled_for=new Date(value).toISOString();}
 if(['archive','unarchive','migrate'].includes(action))extra.entry=val('experiment-id');
 const r=await run(action,extra);if(!r)return;
 if(action==='stage'||action==='stage-experiment')$('release-id').value=r.id;
 if(action==='stage-experiment'){
  tab('release');
  setStatus('Staged only '+extra.target+'. Approve as reviewer, then publish this release.');
 }
 if(action==='scratch')$('experiment-id').value=r.id;
 if(action==='migrate'||action==='import')$('changeset-id').value=r.id;
 if(action==='restore')sync(r);
 if(action==='diff')setStatus(r.changes.length?r.changes.length+' change'+(r.changes.length===1?'':'s')+' between '+(r.from===null?'nothing published':'published revision '+r.from)+' and draft '+r.to+'.':'In sync with published.');
 if(action==='unpublish-entry'){if(r.id===entry.id)sync(r);setStatus('Unpublished '+r.id+'. Its draft revision '+r.revision+' is kept.');}
 if(action==='reject-change')setStatus('Changeset '+r.id+' rejected. No content changed.');
 if(action==='patch-model')setStatus('Metadata updated. Schema version stayed at '+r.schema_version_after+'.');
 if(action==='delivery-policy')setStatus('Anonymous: 401. '+r.authorized.via+': 200.');
})));
async function upload(file:File){setStatus('Uploading to Supabase Storage…');const form=new FormData();form.set('file',file);const response=await fetch('/api/workshop/upload',{method:'POST',body:form});const payload=await response.json();display(payload);if(!response.ok)throw Error(payload.error?.message??'Upload failed');$('asset-id').value=payload.result.id;setStatus('Asset finalized. Attach it to a draft to preview it.');}
$('upload').addEventListener('click',()=>safely(async()=>{const file=$('asset-file').files?.[0];if(!file){setStatus('Choose a file first.',true);return;}try{await upload(file);}catch(e:any){setStatus(e.message,true);}}));
$('sample-upload').addEventListener('click',()=>safely(async()=>{try{await upload(new File(['Fieldnotes / a real Supabase Storage attachment.\n'], 'fieldnote.txt',{type:'text/plain'}));}catch(e:any){setStatus(e.message,true);}}));
$('attach').addEventListener('click',()=>safely(async()=>{const r=await run('save',{expected_revision:entry.revision,data:{attachment:val('asset-id')}});if(r)sync(r);}));
// Optional browser tool surface uses the same visible, read-only workshop action.
const modelContext=(document as any).modelContext;if(modelContext?.registerTool){const lifecycle=new AbortController();void Promise.resolve(modelContext.registerTool({name:'inspect_fieldnote',title:'Inspect selected fieldnote',description:'Read the selected Fieldnotes draft into the visible API inspector without changing content.',inputSchema:{type:'object',properties:{},additionalProperties:false},annotations:{readOnlyHint:true,untrustedContentHint:true},execute:async(input:any)=>{if(!input||Object.keys(input).length)throw Error('No arguments expected');return run('load');}},{signal:lifecycle.signal})).catch(()=>{});window.addEventListener('pagehide',()=>lifecycle.abort(),{once:true});}

let versionHistory:any[]=[];
async function loadVersions(){const r=await request('versions');versionHistory=r.items;const select=$('preview-revision') as unknown as HTMLSelectElement;select.replaceChildren(...r.items.map((v:any)=>{const o=document.createElement('option');o.value=String(v.revision);o.textContent='Revision '+v.revision+(v.revision===r.draft?' · Latest draft':'')+(v.revision===r.published?' · Published':'')+' — '+v.title;return o;}));showVersion();}
function showVersion(){const v=versionHistory.find(v=>String(v.revision)===val('preview-revision'));$('version-summary').textContent=v?new Date(v.created_at).toLocaleString()+' · '+(v.summary??''):'';}
$('preview-revision').addEventListener('change',showVersion);
$('reload-versions').addEventListener('click',()=>safely(loadVersions));
$('open-revision').addEventListener('click',()=>safely(async()=>{const popup=window.open('about:blank','_blank');if(popup)popup.opener=null;try{const r=await run('preview-revision',{revision:Number(val('preview-revision'))});if(r){if(popup)popup.location.href=r.launch_url;else location.href=r.launch_url;}else popup?.close();}catch(e){popup?.close();throw e;}}));
