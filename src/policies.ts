import { isDeepStrictEqual } from 'node:util';
import type { Sql } from './db.js';
import type { Principal } from './auth.js';
import { ApiError } from './errors.js';
import { object,fields } from './validation.js';
export type ContentPolicy={own_only?:boolean;read_fields?:string[];write_fields?:string[]};
export function validatePolicy(input:unknown):ContentPolicy{
 const p=object(input);fields(p,['own_only','read_fields','write_fields']);
 if(p.own_only!==undefined&&typeof p.own_only!=='boolean')throw new ApiError(422,'invalid_policy','own_only must be boolean');
 for(const key of ['read_fields','write_fields'])if(p[key]!==undefined&&(!Array.isArray(p[key])||p[key].length>100||p[key].some((s:unknown)=>typeof s!=='string'||!s||s.length>100||['__proto__','constructor','prototype'].includes(s))))throw new ApiError(422,'invalid_policy','Field grants must be arrays of top-level field names');
 return p;
}
export function readable(actor:Principal|undefined,data:Record<string,any>){
 const keys=actor?.policy?.read_fields;if(!keys||actor?.scopes.includes('admin'))return data;
 return Object.fromEntries(Object.entries(data).filter(([key])=>keys.includes(key)));
}
export function permitField(actor:Principal|undefined,path:string){const key=path.slice(1).split('/')[0].replace(/~1/g,'/').replace(/~0/g,'~');if(actor?.policy?.read_fields&&!actor.scopes.includes('admin')&&!actor.policy.read_fields.includes(key))throw new ApiError(403,'field_forbidden','Cannot query a restricted field');}
export async function canReadEntry(tx:Sql,actor:Principal|undefined,entry:Record<string,any>){return !actor||actor.scopes.includes('admin')||(!actor.models||actor.models.includes(entry.model_id))&&(!actor.policy?.own_only||entry.owner_actor===actor.id);}
export async function enforceWritePolicy(tx:Sql,actorId:string,entry:Record<string,any>,data:Record<string,any>){
 const actor=(await tx.query('SELECT id,scopes,models,policy FROM cms.credentials WHERE id=$1 AND NOT revoked AND (expires_at IS NULL OR expires_at>now())',[actorId])).rows[0] as Principal|undefined;
 if(!actor)throw new ApiError(403,'authority_revoked','Write identity is no longer active');
 if(actor.scopes.includes('admin'))return;
 if(actor.models&&!actor.models.includes(entry.model_id))throw new ApiError(403,'model_forbidden','Model is outside this identity grant');
 if(actor.policy?.own_only&&entry.owner_actor&&entry.owner_actor!==actor.id)throw new ApiError(403,'record_forbidden','This identity may only edit its own entries');
 if(actor.policy?.write_fields){
  const previous=entry.draft_revision?(await tx.query('SELECT data FROM cms.revisions WHERE entry_id=$1 AND revision=$2',[entry.id,entry.draft_revision])).rows[0]?.data??{}:{};
  const changed=[...new Set([...Object.keys(previous),...Object.keys(data)])].filter(k=>!isDeepStrictEqual(previous[k],data[k]));
  if(changed.some(k=>!actor.policy!.write_fields!.includes(k)))throw new ApiError(403,'field_forbidden','Write changes a field outside this identity grant');
 }
}
export function redactResult(value:any,actor:Principal):any{
 if(!actor.policy?.read_fields||actor.scopes.includes('admin'))return value;
 if(Array.isArray(value))return value.map(v=>redactResult(v,actor));
 if(!value||typeof value!=='object')return value;
 const result={...value};
 if(result.data&&typeof result.data==='object'&&(result.model_id||result.model))result.data=readable(actor,result.data);
 if(result.before&&typeof result.before==='object'&&result.model)result.before=readable(actor,result.before);
 if(Array.isArray(result.changes))result.changes=result.changes.filter((c:any)=>{try{permitField(actor,c.path);return true;}catch{return false;}});
 for(const key of ['items','entries','operations','result','included'])if(result[key])result[key]=redactResult(result[key],actor);
 return result;
}

export function permitPatch(actor:Principal,operations:unknown){
 if(!Array.isArray(operations))return;
 for(const op of operations){if(!op||typeof op.path!=='string')continue;
  if(op.op==='test')permitField(actor,op.path);
  else if(actor.policy?.write_fields&&!actor.scopes.includes('admin')){const key=op.path.slice(1).split('/')[0].replace(/~1/g,'/').replace(/~0/g,'~');if(!actor.policy.write_fields.includes(key))throw new ApiError(403,'field_forbidden','Cannot patch a restricted field');}
 }
}
