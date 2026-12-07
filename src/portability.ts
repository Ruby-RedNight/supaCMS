import { isDeepStrictEqual } from 'node:util';
import type { NextKit } from './api-next.js';
import { one,audit } from './content.js';
import { id,object,fields,integer } from './validation.js';
import { ApiError } from './errors.js';
import { propose } from './workflows.js';
import { resolveSchema } from './structure.js';
const str={type:'string'},obj={type:'object',additionalProperties:true};
export function registerPortability({query,write}:NextKit){
 query('/v1/environment/export','admin','Export up to 50 selected current drafts and their resolved models',{entries:{type:'array',items:str,minItems:1,maxItems:50}},async(tx,b)=>{
  if(!Array.isArray(b.entries)||!b.entries.length||b.entries.length>50)throw new ApiError(422,'invalid_batch','Select 1–50 entry IDs');const entries=[],models=new Map();
  for(const name of [...new Set(b.entries)]){const e=await one(tx,'SELECT e.id,e.model_id,e.draft_revision,r.data FROM cms.entries e JOIN cms.revisions r ON r.entry_id=e.id AND r.revision=e.draft_revision WHERE e.id=$1 AND e.archived_at IS NULL',[id(name)]);entries.push({id:e.id,model:e.model_id,data:e.data,source_revision:e.draft_revision});if(!models.has(e.model_id))models.set(e.model_id,await one(tx,'SELECT v.model_id AS id,v.schema FROM cms.models m JOIN cms.model_versions v ON v.model_id=m.id AND v.version=m.current_version WHERE m.id=$1',[e.model_id]));}
  return {format:'supacms-content-v1',models:[...models.values()],entries};
 });
 write('POST','/v1/environment/import','admin','Stage portable content as drafts for review; publishing is a separate release',{id:str,bundle:obj,expected_revisions:obj},async(tx,b,a)=>{
  const bundle=object(b.bundle);fields(bundle,['format','models','entries']);if(bundle.format!=='supacms-content-v1'||!Array.isArray(bundle.models)||bundle.models.length>50||!Array.isArray(bundle.entries)||!bundle.entries.length||bundle.entries.length>50)throw new ApiError(422,'invalid_bundle','Unsupported or oversized content bundle');
  const models=new Set();for(const raw of bundle.models){const m=object(raw);fields(m,['id','schema']);id(m.id);if(models.has(m.id))throw new ApiError(422,'duplicate_model','Model repeated');models.add(m.id);const schema=await resolveSchema(tx,m.schema);const existing=(await tx.query('SELECT v.schema FROM cms.models m JOIN cms.model_versions v ON v.model_id=m.id AND v.version=m.current_version WHERE m.id=$1',[m.id])).rows[0];if(existing){if(!isDeepStrictEqual(existing.schema,schema))throw new ApiError(409,'schema_conflict','Destination schema differs; migrate it explicitly before import');}else{await tx.query('INSERT INTO cms.models(id,current_version) VALUES($1,1)',[m.id]);await tx.query('INSERT INTO cms.model_versions(model_id,version,schema) VALUES($1,1,$2)',[m.id,JSON.stringify(schema)]);await audit(tx,a.id,'model.create',m.id);}}
  const expected=object(b.expected_revisions),operations=[];for(const raw of bundle.entries){const e=object(raw);fields(e,['id','model','data','source_revision']);id(e.id);id(e.model);if(!models.has(e.model))throw new ApiError(422,'missing_model','Bundle must include every model');const current=(await tx.query('SELECT * FROM cms.entries WHERE id=$1',[e.id])).rows[0];if(current){if(current.model_id!==e.model)throw new ApiError(409,'model_conflict','Destination entry has a different model');operations.push({action:'entry.replace',entry:e.id,expected_revision:integer(expected[e.id],'expected_revision'),data:object(e.data)});}else{if(Object.hasOwn(expected,e.id)&&expected[e.id]!==null)throw new ApiError(409,'revision_conflict','Destination entry is missing');operations.push({action:'entry.create',entry:e.id,model:e.model,data:object(e.data)});}}
  return propose(tx,id(b.id),operations,a.id);
 });
}
