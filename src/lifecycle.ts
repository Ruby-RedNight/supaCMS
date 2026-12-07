import { validateLinks } from './structure.js';
import type { NextKit } from './api-next.js';
import { one,audit } from './content.js';
import { id,integer } from './validation.js';
import { ApiError } from './errors.js';
import { propose } from './workflows.js';
import { applyPatch } from './patch.js';
import { patchSchema } from './api-next.js';
const str={type:'string'},num={type:'integer',minimum:1};
export function localeCode(value:unknown){if(typeof value!=='string'||!/^[a-z]{2,3}(?:-[A-Za-z0-9]{2,8}){0,3}$/.test(value))throw new ApiError(422,'invalid_locale','Use a BCP 47 language tag, for example en or pt-BR');return value;}
export function registerLifecycle({read,write,paths}:NextKit){
 read('/v1/locales','content:read','List configured languages and fallbacks',async tx=>({items:(await tx.query('SELECT * FROM cms.locales ORDER BY code')).rows}));
 write('PUT','/v1/locales/:id','admin','Configure a language with an acyclic fallback',{fallback:{type:['string','null']}},async(tx,b,a,c)=>{
  const code=localeCode(c.req.param('id'));let next=b.fallback===null?null:localeCode(b.fallback);const seen=new Set([code]);
  for(let i=0;next;i++){if(seen.has(next)||i>=8)throw new ApiError(422,'locale_cycle','Fallbacks must be acyclic and at most eight languages');seen.add(next);next=(await one(tx,'SELECT fallback FROM cms.locales WHERE code=$1',[next])).fallback;}
  await tx.query('INSERT INTO cms.locales(code,fallback) VALUES($1,$2) ON CONFLICT(code) DO UPDATE SET fallback=$2',[code,b.fallback]);await audit(tx,a.id,'locale.configure',code);return {code,fallback:b.fallback};
 });
 write('PUT','/v1/entries/:id/locale','content:write','Assign an unpublished entry to a translation group',{locale:str,translation_key:str,expected_revision:num},async(tx,b,a,c)=>{
  const e=await one(tx,'SELECT * FROM cms.entries WHERE id=$1 FOR UPDATE',[id(c.req.param('id'))]);if(e.draft_revision!==integer(b.expected_revision,'expected_revision'))throw new ApiError(409,'revision_conflict','Draft changed');
  if(e.published_revision||e.archived_at)throw new ApiError(409,'locale_locked','Only active unpublished entries can change language');localeCode(b.locale);id(b.translation_key);
  if(e.translation_key||e.locale!=='und')throw new ApiError(409,'locale_locked','Language assignment is immutable; create a separate translation entry');
  if((await tx.query('SELECT 1 FROM cms.preview_sessions WHERE NOT revoked AND expires_at>now() AND (entry_id=$1 OR manifest ? $1)',[e.id])).rows.length)throw new ApiError(409,'preview_active','Assign language before creating previews');
  await one(tx,'SELECT code FROM cms.locales WHERE code=$1',[b.locale]);
  const siblings=(await tx.query('SELECT model_id FROM cms.entries WHERE translation_key=$1',[b.translation_key])).rows;if(siblings.some(s=>s.model_id!==e.model_id))throw new ApiError(422,'translation_model','Translations must share a model');
  await tx.query('UPDATE cms.entries SET locale=$2,translation_key=$3 WHERE id=$1',[e.id,b.locale,b.translation_key]);await audit(tx,a.id,'entry.locale',e.id,{locale:b.locale});return {id:e.id,locale:b.locale,translation_key:b.translation_key};
 });
 for(const action of ['archive','unarchive'])write('POST',`/v1/entries/:id/${action}`,'content:write',`${action==='archive'?'Archive':'Restore archived'} content without destroying history`,{expected_revision:num},async(tx,b,a,c)=>{
  const e=await one(tx,'SELECT * FROM cms.entries WHERE id=$1 FOR UPDATE',[id(c.req.param('id'))]);if(e.draft_revision!==integer(b.expected_revision,'expected_revision'))throw new ApiError(409,'revision_conflict','Draft changed');
  if(action==='archive'){
   if(e.published_revision)throw new ApiError(409,'still_published','Unpublish before archiving');
   const incoming=(await tx.query('SELECT r.entry_id FROM cms.revision_references r JOIN cms.entries e ON e.id=r.entry_id AND (e.draft_revision=r.revision OR e.published_revision=r.revision) WHERE r.target_id=$1 AND e.archived_at IS NULL AND e.id<>$1 LIMIT 1',[e.id])).rows[0];if(incoming)throw new ApiError(409,'referenced_entry','Active content still references this entry');
  }
  await tx.query(`UPDATE cms.entries SET archived_at=${action==='archive'?'now()':'NULL'} WHERE id=$1`,[e.id]);if(action==='unarchive'){const current=await one(tx,'SELECT r.data,v.schema FROM cms.revisions r JOIN cms.model_versions v ON v.model_id=r.model_id AND v.version=r.model_version WHERE r.entry_id=$1 AND r.revision=$2',[e.id,e.draft_revision]);await validateLinks(tx,current.schema,current.data);}await audit(tx,a.id,`entry.${action}`,e.id);return {id:e.id,archived:action==='archive'};
 });
 read('/v1/entries/:id/history','content:read','Page immutable revision history',async(tx,c)=>{
  const before=integer(Number(c.req.query('before')??2147483647),'before'),limit=integer(Number(c.req.query('limit')??25),'limit',1,100);const rows=(await tx.query('SELECT entry_id,revision,model_id,model_version,data,actor,created_at FROM cms.revisions WHERE entry_id=$1 AND revision<$2 ORDER BY revision DESC LIMIT $3',[id(c.req.param('id')),before,limit+1])).rows;return {items:rows.slice(0,limit),next_cursor:rows.length>limit?rows[limit-1].revision:null};
 });
 read('/v1/archives','content:read','Discover archived records within identity grants',async(tx,c,a)=>{
  const after=c.req.query('after')??'',limit=integer(Number(c.req.query('limit')??25),'limit',1,100);const rows=(await tx.query('SELECT id,model_id,archived_at,draft_revision FROM cms.entries WHERE archived_at IS NOT NULL AND id>$1 AND ($2::text[] IS NULL OR model_id=ANY($2)) AND ($3::text IS NULL OR owner_actor=$3) ORDER BY id LIMIT $4',[after,a?.models??null,a?.policy?.own_only&&!a.scopes.includes('admin')?a.id:null,limit+1])).rows;return {items:rows.slice(0,limit),next_cursor:rows.length>limit?rows[limit-1].id:null};
 });
 for(const table of ['audit','releases'])read(`/v1/${table}`,'admin',`Page project ${table} history`,async(tx,c)=>{
  const limit=integer(Number(c.req.query('limit')??25),'limit',1,100),after=c.req.query('after')??(table==='audit'?'0':'');if(table==='audit'&&!/^\d{1,18}$/.test(after))throw new ApiError(422,'invalid_cursor','Use an audit event ID');
  const rows=(await tx.query(`SELECT * FROM cms.${table} WHERE id>$1 ORDER BY id LIMIT $2`,[after,limit+1])).rows;return {items:rows.slice(0,limit),next_cursor:rows.length>limit?String(rows[limit-1].id):null};
 });
 write('POST','/v1/migrations/propose','admin','Apply a deterministic patch to explicit revisions as a reviewable changeset',{id:str,entries:{type:'array',minItems:1,maxItems:50,items:{type:'object',properties:{entry:str,revision:num},required:['entry','revision'],additionalProperties:false}},operations:patchSchema},async(tx,b,a)=>{
  if(!Array.isArray(b.entries)||!b.entries.length||b.entries.length>50)throw new ApiError(422,'invalid_batch','Select 1–50 revisions');const operations=[];
  for(const item of b.entries){const r=await one(tx,'SELECT data FROM cms.revisions WHERE entry_id=$1 AND revision=$2',[id(item.entry),integer(item.revision,'revision')]);operations.push({action:'entry.replace',entry:item.entry,expected_revision:item.revision,data:applyPatch(r.data,b.operations)});}
  return propose(tx,id(b.id),operations,a.id);
 });
 for(const route of ['/v1/archives','/v1/audit','/v1/releases','/v1/entries/{id}/history'])paths[route].get.parameters.push({name:route.endsWith('/history')?'before':'after',in:'query',schema:{type:route.endsWith('/history')?'integer':'string'}},{name:'limit',in:'query',schema:{type:'integer',minimum:1,maximum:100,default:25}});
}
