import { collectLinks } from './structure.js';
import { createHash } from 'node:crypto';
import type { Sql } from './db.js';
import type { Principal } from './auth.js';
import { ApiError } from './errors.js';
import { object,fields,id,integer } from './validation.js';
import { pointer,valueAt } from './patch.js';
import { readable,permitField,canReadEntry } from './policies.js';
import { routePath } from './links.js';
export type ReadContext={actor?:Principal;manifest?:Record<string,number>};
const hash=(v:unknown)=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
export function compileFilter(raw:unknown,params:unknown[],actor?:Principal){
 let count=0;const add=(v:unknown)=>{params.push(v);return `$${params.length}`;};
 const walk=(value:unknown,depth:number):string=>{
  if(++count>40||depth>6)throw new ApiError(422,'query_too_complex','Filters exceed the query complexity budget');
  const f=object(value);fields(f,['and','or','path','op','value']);
  if(f.and||f.or){if(f.and&&f.or||f.path||f.op)throw new ApiError(422,'invalid_filter','Choose one filter form');const list=f.and??f.or;if(!Array.isArray(list)||!list.length||list.length>20)throw new ApiError(422,'invalid_filter','Use 1–20 predicates');return '('+list.map(x=>walk(x,depth+1)).join(f.and?' AND ':' OR ')+')';}
  const path=pointer(f.path);permitField(actor,f.path);const column=`r.data #> ${add(path)}::text[]`;
  if(f.op==='exists'){if(typeof f.value!=='boolean')throw new ApiError(422,'invalid_filter','exists requires a boolean');return `(${column}) IS ${f.value?'NOT ':''}NULL`;}
  if(!Object.hasOwn(f,'value'))throw new ApiError(422,'invalid_filter','Filter requires a value');
  const ops:Record<string,string>={eq:'=',ne:'<>',gt:'>',gte:'>=',lt:'<',lte:'<=',contains:'@>'};
  if(ops[f.op])return `(${column}) ${ops[f.op]} ${add(JSON.stringify(f.value))}::jsonb`;
  if(f.op==='in'){if(!Array.isArray(f.value)||!f.value.length||f.value.length>100)throw new ApiError(422,'invalid_filter','in requires 1–100 values');return `(${column}) = ANY(${add(f.value.map((v:unknown)=>JSON.stringify(v)))}::jsonb[])`;}
  if(f.op==='text'){if(typeof f.value!=='string'||f.value.length>500)throw new ApiError(422,'invalid_filter','text requires a short string');return `strpos(lower((${column}) #>> '{}'),lower(${add(f.value)}))>0`;}
  throw new ApiError(422,'invalid_filter','Unknown filter operator');
 };
 return raw===undefined?'TRUE':walk(raw,0);
}
function selectedData(data:Record<string,any>,select:unknown,actor?:Principal){
 const visible=readable(actor,data);if(select===undefined)return visible;
 if(!Array.isArray(select)||select.length>100||select.some(p=>typeof p!=='string'))throw new ApiError(422,'invalid_select','select must be an array of JSON pointers');
 const result:Record<string,unknown>={};
 for(const path of select){permitField(actor,path);const parts=pointer(path);const value=valueAt(visible,path);if(value===undefined)continue;let at:any=result;for(const [index,p] of parts.slice(0,-1).entries()){if(at[p]!==undefined&&(typeof at[p]!=='object'||at[p]===null))throw new ApiError(422,'invalid_select','Overlapping projection paths');at=at[p]??=(/^[0-9]+$/.test(parts[index+1]??'')?[]:{});}at[parts.at(-1)!]=value;}
 return result;
}
export async function readEntry(tx:Sql,name:string,context:ReadContext):Promise<Record<string,any>|null>{
 const entry=(await tx.query('SELECT * FROM cms.entries WHERE id=$1',[name])).rows[0];
 if(!entry||!await canReadEntry(tx,context.actor,entry))return null;
 const rev=context.manifest?context.manifest[name]:context.actor?entry.draft_revision:entry.published_revision;
 if(!rev||(!context.manifest&&entry.archived_at))return null;
 const row=(await tx.query('SELECT entry_id,revision,model_id,model_version,data,created_at FROM cms.revisions WHERE entry_id=$1 AND revision=$2',[name,rev])).rows[0];
 if(!row)return null;const route=(await tx.query('SELECT path FROM cms.revision_routes WHERE entry_id=$1 AND revision=$2',[name,rev])).rows[0];
 let url=route?.path??null;if(url&&context.actor?.policy?.read_fields&&!context.actor.scopes.includes('admin')){const model=(await tx.query('SELECT schema FROM cms.model_versions WHERE model_id=$1 AND version=$2',[row.model_id,row.model_version])).rows[0];if(!collectLinks(model.schema,readable(context.actor,row.data)).some(l=>l.route))url=null;}
 return {...row,data:readable(context.actor,row.data),url,locale:entry.locale,translation_key:entry.translation_key,source:{entry:row.entry_id,revision:row.revision,field_base:'/data'}};
}
export async function expandEntries(tx:Sql,rows:Record<string,any>[],context:ReadContext,depth:number,include?:string[]){
 const included:Record<string,any>={},links:Record<string,any>={};const visited=new Set(rows.map(r=>r.entry_id));let examined=0;
 const walk=async(row:Record<string,any>,level:number)=>{
  const refs=(await tx.query('SELECT path,target_id,kind,fragment FROM cms.revision_references WHERE entry_id=$1 AND revision=$2 ORDER BY path',[row.entry_id,row.revision])).rows;
  for(const ref of refs){
   if(include&&!include.some(p=>ref.path===p||ref.path.startsWith(p+'/')))continue;
   if(valueAt(row.data,ref.path)===undefined)continue;
   if(++examined>100)throw new ApiError(422,'expansion_limit','Reference expansion exceeds 100 edges; reduce depth or include paths');
   const target=await readEntry(tx,ref.target_id,context);
   if(ref.kind==='link')((links[row.entry_id]??={})[ref.path])={entry:ref.target_id,href:target?.url?target.url+(ref.fragment?'#'+encodeURIComponent(ref.fragment):''):null,status:target?.url?'resolved':'unavailable'};
   if(target&&level<depth&&!visited.has(target.entry_id)){visited.add(target.entry_id);included[target.entry_id]=target;await walk(target,level+1);}
  }
 };
 for(const row of rows)await walk(row,0);return {included,links};
}
export async function queryContent(tx:Sql,input:unknown,context:ReadContext={}){
 const q=object(input);fields(q,['model','where','search','select','order','limit','after','expand','include','locale','fallback']);id(q.model);
 if(context.actor?.models&&!context.actor.models.includes(q.model))throw new ApiError(403,'model_forbidden','Model is outside this identity grant');
 const limit=integer(q.limit??25,'limit',1,100),depth=integer(q.expand??0,'expand',0,3);
 if(q.include!==undefined&&(!Array.isArray(q.include)||q.include.length>20))throw new ApiError(422,'invalid_include','include must list at most 20 reference paths');q.include?.forEach((p:unknown)=>pointer(p));
 const params:unknown[]=[];const add=(v:unknown)=>{params.push(v);return `$${params.length}`;};
 const predicates=[`e.model_id=${add(q.model)}`,compileFilter(q.where,params,context.actor)];
 if(!context.manifest)predicates.push('e.archived_at IS NULL');
 if(context.actor?.policy?.own_only&&!context.actor.scopes.includes('admin'))predicates.push(`e.owner_actor=${add(context.actor.id)}`);
 if(q.search!==undefined){if(typeof q.search!=='string'||!q.search.trim()||q.search.length>200)throw new ApiError(422,'invalid_search','Use 1–200 search characters');if(context.actor?.policy?.read_fields)throw new ApiError(403,'field_forbidden','Full-text search requires access to every field');predicates.push(`r.search_vector @@ websearch_to_tsquery('simple',${add(q.search)})`);}
 let localeList:string[]|undefined,localeParam:string|undefined;
 if(q.fallback!==undefined&&typeof q.fallback!=='boolean')throw new ApiError(422,'invalid_locale','fallback must be boolean');
 if(q.locale!==undefined){if(typeof q.locale!=='string'||!(await tx.query('SELECT code FROM cms.locales WHERE code=$1',[q.locale])).rows.length)throw new ApiError(422,'invalid_locale','Locale is not configured');localeList=[q.locale];if(q.fallback){for(let i=0;i<8;i++){const next=(await tx.query('SELECT fallback FROM cms.locales WHERE code=$1',[localeList.at(-1)])).rows[0]?.fallback;if(!next||localeList.includes(next))break;localeList.push(next);}}localeParam=add(localeList);predicates.push(`e.locale=ANY(${localeParam}::text[])`);}

 const pointerSQL=context.manifest?`(${add(JSON.stringify(context.manifest))}::jsonb ->> e.id)::integer`:context.actor?'e.draft_revision':'e.published_revision';
 if(localeList&&localeList.length>1){const preferredPointer=context.manifest?`${pointerSQL.replace('e.id','preferred.id')}`:context.actor?'preferred.draft_revision':'preferred.published_revision';const owner=context.actor?.policy?.own_only&&!context.actor.scopes.includes('admin')?` AND preferred.owner_actor=${add(context.actor.id)}`:'';predicates.push(`NOT EXISTS(SELECT 1 FROM cms.entries preferred WHERE preferred.translation_key=e.translation_key AND preferred.model_id=e.model_id AND preferred.archived_at IS NULL AND ${preferredPointer} IS NOT NULL AND array_position(${localeParam}::text[],preferred.locale)<array_position(${localeParam}::text[],e.locale)${owner})`);}
 const from=`FROM cms.entries e JOIN cms.revisions r ON r.entry_id=e.id AND r.revision=${pointerSQL}`;
 const countParamCount=params.length;
 const order=q.order??[];if(!Array.isArray(order)||order.length>3)throw new ApiError(422,'invalid_order','Use up to 3 sort fields');
 const sort=order.map(raw=>{const o=object(raw);fields(o,['path','direction']);const keys=pointer(o.path);permitField(context.actor,o.path);if(!['asc','desc'].includes(o.direction))throw new ApiError(422,'invalid_order','Choose asc or desc');return {column:`NULLIF(r.data #> ${add(keys)}::text[],'null'::jsonb)`,direction:o.direction,path:o.path};});
 sort.push({column:'to_jsonb(e.id)',direction:'asc',path:''});
 const fingerprint=hash({...q,after:undefined,actor:context.actor?.id??null,perspective:context.manifest??null});
 let after='';
 if(q.after){let cursor:any;try{if(typeof q.after!=='string'||q.after.length>5000)throw Error();cursor=JSON.parse(Buffer.from(q.after,'base64url').toString());}catch{throw new ApiError(422,'invalid_cursor','Invalid query cursor');}if(cursor.hash!==fingerprint||!Array.isArray(cursor.values)||cursor.values.length!==sort.length)throw new ApiError(422,'invalid_cursor','Cursor belongs to a different query');
  const values=cursor.values.map((v:unknown)=>v===null?'NULL':`${add(JSON.stringify(v))}::jsonb`);
  const branches=sort.map((o,i)=>`(${sort.slice(0,i).map((p,j)=>`${p.column} IS NOT DISTINCT FROM ${values[j]}`).concat(values[i]==='NULL'?'FALSE':`(${o.column} ${o.direction==='asc'?'>':'<'} ${values[i]} OR ${o.column} IS NULL)`).join(' AND ')})`);
  after=' AND ('+branches.join(' OR ')+')';
 }
 const base=predicates.join(' AND ');const total=(await tx.query(`SELECT count(*)::integer AS total ${from} WHERE ${base}`,params.slice(0,countParamCount))).rows[0].total;
 const pageParams=[...params,limit+1];
 const rows=(await tx.query(`SELECT r.entry_id,r.revision,r.model_id,r.model_version,r.data,r.created_at,e.locale,e.translation_key ${from} WHERE ${base}${after} ORDER BY ${sort.map(s=>`${s.column} ${s.direction.toUpperCase()} NULLS LAST`).join(',')} LIMIT $${pageParams.length}`,pageParams)).rows;
 const page=rows.slice(0,limit),last=page.at(-1);const next=rows.length>limit?Buffer.from(JSON.stringify({hash:fingerprint,values:sort.map(s=>s.path?valueAt(last!.data,s.path)??null:last!.entry_id)})).toString('base64url'):null;
 const items=page.map(r=>({...r,data:selectedData(r.data,q.select,context.actor),source:{entry:r.entry_id,revision:r.revision,field_base:'/data'}}));
 return {items,total,next_cursor:next,...await expandEntries(tx,items,context,depth,q.include)};
}
export async function resolveRoute(tx:Sql,path:unknown,context:ReadContext){
 const normalized=routePath(path);const candidates=(await tx.query('SELECT entry_id,revision FROM cms.revision_routes WHERE path=$1',[normalized])).rows;
 for(const candidate of candidates){const row=await readEntry(tx,candidate.entry_id,context);if(row?.revision===candidate.revision)return {entry:row,redirect:false,path:normalized};}
 if(!context.manifest){const redirect=(await tx.query('SELECT target_id FROM cms.redirects WHERE path=$1',[normalized])).rows[0];if(redirect){const row=await readEntry(tx,redirect.target_id,context);if(row?.url)return {entry:row,redirect:true,path:row.url};}}
 throw new ApiError(404,'not_found','No visible content owns this route');
}
